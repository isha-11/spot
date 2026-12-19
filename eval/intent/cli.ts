import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardFindings } from '../../lib/intent/guard';
import { reviewFindings } from '../../lib/intent/review';
import { interpret } from '../../lib/intent/interpret';
import { IntentCaseSchema, type Decision, type Finding, type IntentCase } from '../../lib/intent/contracts';
import { complete as providerComplete, computeCostUsd, defaultModelForProvider, getProvider, priceForModel } from '../../lib/llm';
import type { CompleteRequest, CompleteResponse } from '../../lib/llm/types';
import { dictionaryBaseline, thresholdBaseline } from './baselines';
import { runChanges, summarizeIntent, type Intervention, type IntentRun, type IntentSummary } from './score';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Sealed challenge split, fixed by eval/intent/README.md. Never tune on it. */
export const SEALED_IDS = [
  'c004', 'c033', 'c007', 'c012', 'c015', 'c028', 'c005', 'c006', 'c025', 'c010', 'c020', 'c034', 'c013', 'c027',
] as const;

export const DEV_IDS = [
  'c001', 'c002', 'c003', 'c008', 'c009', 'c011', 'c014', 'c016', 'c017', 'c018',
  'c019', 'c021', 'c022', 'c023', 'c024', 'c026', 'c029', 'c030', 'c031', 'c032',
] as const;

/** Separately authored probe cases. Fixed location, never the sealed split. */
export const PROBES_DIR = join(HERE, 'probes', 'cases');
const PROBE_ID = /^(?:probe|p)-[a-z0-9][a-z0-9-]{0,62}$/;

export type Suite = 'dev' | 'sealed' | 'probes';
export type SystemKind = 'baseline' | 'llm' | 'guarded-llm';

export const SYSTEMS: Array<{ name: string; kind: SystemKind; description: string; live: boolean }> = [
  { name: 'threshold', kind: 'baseline', live: false, description: 'Legacy-style rule: 14 days and 30 clicks with no qualified leads.' },
  { name: 'dictionary', kind: 'baseline', live: false, description: 'Lexical overlap with business facts, no model.' },
  { name: 'llm-raw', kind: 'llm', live: true, description: 'Plain model prompt. Raw output is the final output.' },
  { name: 'spot', kind: 'guarded-llm', live: true, description: 'Spot prompt, then code guard, then one optional model check of uncertain exclusions and a second guard pass. Raw is the first model output, final is after review.' },
];

export const LIMITATIONS = [
  'Labels are synthetic and written by one author, not by domain experts. Several are debatable at the edges.',
  'Dev cases were visible while the system was built, so dev scores are optimistic. The sealed set is run once and is not shown here.',
  'Small sample: 20 cases, 40 or so labelled queries. Differences of a few queries are not significant.',
  'Exact-match negatives are simulated, not applied to a real Google Ads account.',
  'Offline baselines call no model, so their cost and latency are not measured.',
];

export const VERIFICATION_LIMITATION =
  'In live runs the spot system may make a second, independent model call to check uncertain exclusions. That call is a model judgement, is counted in cost and latency, and when it fails the guard result without it is used.';

export const PROBE_LIMITATIONS = [
  'Probes are synthetic, separately authored stress cases. They are not a representative sample and are not scored against the dev or sealed sets.',
  'Per-query content is omitted from this report; see the gitignored trace directory.',
  'Offline baselines call no model, so their cost and latency are not measured.',
];

export type VerificationTelemetry = {
  /** calls made to the optional verification step */
  attempts: number;
  /** exclusions the guard offered for verification, summed over spot runs */
  candidates: number;
  /** exclusions the verifier confirmed */
  verified: number;
  /** attempts that failed (provider error, cap, or a fixed verifier error code) */
  failures: number;
  /** fixed, non-model strings only, with counts */
  failureReasons: Record<string, number>;
  /** explanations rewritten by the guard without changing a decision */
  redactedExplanations: number;
};

export type CliOptions = {
  suite: Suite;
  live: boolean;
  runs: number;
  model: string | null;
  costCapUsd: number;
  out: string | null;
  traceDir: string | null;
  casesDir: string;
  resultsDir: string;
  confirmSealedOnce: boolean;
  /** Programmatic only (tests). There is no CLI flag; the command line cannot redirect the probes suite. */
  probesDir?: string;
  /** allow a live dev run to replace an existing report file */
  overwrite?: boolean;
};

export const DEFAULT_COST_CAP_USD = 1;
const MAX_RUNS = 10;
const ASSUMED_OUTPUT_TOKENS = 4096;

export class UsageError extends Error {}

function takeValue(argv: string[], i: number, flag: string): string {
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new UsageError(`${flag} needs a value`);
  return v;
}

export function parseArgs(argv: string[]): CliOptions {
  const o: CliOptions = {
    suite: 'dev',
    live: false,
    runs: 1,
    model: null,
    costCapUsd: DEFAULT_COST_CAP_USD,
    out: null,
    traceDir: null,
    casesDir: join(HERE, 'cases'),
    resultsDir: join(HERE, 'results'),
    confirmSealedOnce: false,
  };
  let casesDirGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--live':
        o.live = true;
        break;
      case '--overwrite':
        o.overwrite = true;
        break;
      case '--confirm-sealed-once':
        o.confirmSealedOnce = true;
        break;
      case '--suite': {
        const v = takeValue(argv, i++, a);
        if (v !== 'dev' && v !== 'sealed' && v !== 'probes') throw new UsageError('--suite must be dev, sealed or probes');
        o.suite = v;
        break;
      }
      case '--runs': {
        const n = Number(takeValue(argv, i++, a));
        if (!Number.isInteger(n) || n < 1 || n > MAX_RUNS) throw new UsageError(`--runs must be an integer from 1 to ${MAX_RUNS}`);
        o.runs = n;
        break;
      }
      case '--model':
        o.model = takeValue(argv, i++, a);
        break;
      case '--cost-cap': {
        const n = Number(takeValue(argv, i++, a));
        if (!Number.isFinite(n) || n <= 0) throw new UsageError('--cost-cap must be a positive number of USD');
        o.costCapUsd = n;
        break;
      }
      case '--out':
        o.out = resolve(takeValue(argv, i++, a));
        break;
      case '--trace-dir':
        o.traceDir = resolve(takeValue(argv, i++, a));
        break;
      case '--cases-dir':
        o.casesDir = resolve(takeValue(argv, i++, a));
        casesDirGiven = true;
        break;
      case '--results-dir':
        o.resultsDir = resolve(takeValue(argv, i++, a));
        break;
      default:
        throw new UsageError(`unknown argument ${String(a)}`);
    }
  }
  if (o.suite === 'sealed') {
    if (!o.live) throw new UsageError('the sealed suite only runs with --live');
    if (!o.confirmSealedOnce) throw new UsageError('the sealed suite is once-only: pass --confirm-sealed-once to run it');
    if (o.runs !== 1) throw new UsageError('the sealed suite runs exactly once: --runs must be 1');
  }
  if (o.suite === 'probes' && casesDirGiven) throw new UsageError('--cases-dir cannot be used with the probes suite; probes load only from their fixed directory');
  return o;
}

/**
 * Loads every case in the fixed probes directory. Fails closed on any entry
 * that is not a regular `probe-*.json` / `p-*.json` file whose id matches its
 * file name, so a sealed or dev case can never be loaded as a probe.
 */
export function loadProbeCases(dir: string = PROBES_DIR): { cases: IntentCase[]; sha256: string } {
  if (!existsSync(dir)) throw new UsageError(`probes directory not found: ${dir}`);
  const names = readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  const hash = createHash('sha256');
  const cases: IntentCase[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const m = /^(.+)\.json$/.exec(name);
    if (!m || !PROBE_ID.test(m[1])) throw new UsageError(`probes directory holds ${name}; probe files must be named probe-<id>.json or p-<id>.json`);
    const id = m[1];
    const path = join(dir, name);
    if (!lstatSync(path).isFile()) throw new UsageError(`probe ${name} is not a regular file`);
    const text = readFileSync(path, 'utf8');
    const parsed = IntentCaseSchema.parse(JSON.parse(text));
    if (parsed.id !== id) throw new UsageError(`probe file ${id} holds id ${parsed.id}`);
    if (seen.has(parsed.id)) throw new UsageError(`duplicate probe id ${parsed.id}`);
    seen.add(parsed.id);
    hash.update(id).update('\0').update(text).update('\0');
    cases.push(parsed);
  }
  if (cases.length === 0) throw new UsageError(`no probe cases in ${dir}`);
  return { cases, sha256: hash.digest('hex') };
}

export function loadCases(suite: Suite, casesDir: string): { cases: IntentCase[]; sha256: string } {
  if (suite === 'probes') return loadProbeCases(casesDir);
  const ids = suite === 'dev' ? DEV_IDS : SEALED_IDS;
  const hash = createHash('sha256');
  const cases: IntentCase[] = [];
  for (const id of [...ids].sort()) {
    const text = readFileSync(join(casesDir, `${id}.json`), 'utf8');
    hash.update(id).update('\0').update(text).update('\0');
    const parsed = IntentCaseSchema.parse(JSON.parse(text));
    if (parsed.id !== id) throw new Error(`case file ${id} holds id ${parsed.id}`);
    cases.push(parsed);
  }
  return { cases, sha256: hash.digest('hex') };
}

export type ReportQuery = {
  id: string;
  text: string;
  expected: Decision;
  costCents: number;
  qualifiedLeads: number;
  predictions: Record<string, Array<{ raw: Decision | null; final: Decision | null; codes?: string[] }>>;
};

export type ReportCase = {
  id: string;
  category: IntentCase['category'];
  pairId?: string;
  queries: ReportQuery[];
};

export type IntentReport = {
  schema: 1;
  suite: Suite;
  live: boolean;
  model: string | null;
  runs: number;
  command: string;
  generatedAt: string | null;
  benchmarkSha256: string;
  caseCount: number;
  systems: Array<{ name: string; kind: SystemKind; description: string }>;
  spend: { capUsd: number | null; spentUsd: number; capHit: boolean };
  summary: IntentSummary;
  /** Optional-verification telemetry for the spot system. Null offline. */
  verification: VerificationTelemetry | null;
  /** Per-query decisions. Omitted for the sealed and probes suites so no held-out content is written. */
  cases: ReportCase[] | null;
  limitations: string[];
};

export type RunDeps = {
  complete?: (req: CompleteRequest) => Promise<CompleteResponse>;
  now?: () => number;
  clock?: () => string;
};

type TraceEntry = {
  system: string;
  caseId: string;
  runIndex: number;
  request?: CompleteRequest;
  response?: { content: string; usage: CompleteResponse['usage'] };
  raw: Finding[];
  final: Finding[];
  blocked?: Array<{ queryId: string; reason: string }>;
  interventions?: Intervention[];
  /** Query ids confirmed by the optional verification step. */
  verified?: string[];
  redactedQueryIds?: string[];
  error?: string;
  costUsd: number;
  /** Covers the primary call and the verification call. */
  latencyMs: number;
};

/** The verification call, kept apart so request/response above stay the primary call and replay stays possible. */
type VerifyTraceEntry = {
  system: string;
  caseId: string;
  runIndex: number;
  candidateQueryIds: string[];
  request?: CompleteRequest;
  response?: { content: string; usage: CompleteResponse['usage'] };
  verified: string[];
  failure?: string;
  costUsd: number;
};

function commandFor(o: CliOptions, model: string | null): string {
  const parts = ['npx tsx eval/intent/cli.ts'];
  if (o.suite !== 'dev') parts.push(`--suite ${o.suite}`);
  if (o.live) parts.push('--live');
  if (o.live) parts.push(`--runs ${o.runs}`);
  if (o.live && model) parts.push(`--model ${model}`);
  if (o.live) parts.push(`--cost-cap ${o.costCapUsd}`);
  return parts.join(' ');
}

export function defaultOutPath(o: Pick<CliOptions, 'suite' | 'live' | 'resultsDir'>): string {
  const name = o.suite === 'sealed' ? 'sealed.json' : o.suite === 'probes' ? (o.live ? 'probes-live.json' : 'probes.json') : o.live ? 'dev-live.json' : 'dev.json';
  return join(o.resultsDir, name);
}

function estimateInputTokens(req: CompleteRequest): number {
  let chars = 0;
  for (const m of req.messages) chars += m.content.length;
  return Math.ceil(chars / 3);
}

function writeJson(path: string, value: unknown, flag: 'w' | 'wx' = 'w'): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag });
}

export async function runIntentEval(o: CliOptions, deps: RunDeps = {}): Promise<IntentReport> {
  const now = deps.now ?? (() => performance.now());
  const sealed = o.suite === 'sealed';
  const probes = o.suite === 'probes';
  let model: string | null = null;

  if (o.live) {
    model = o.model ?? defaultModelForProvider();
    if (!priceForModel(model)) throw new UsageError(`no known price for model ${model}; refusing to spend`);
    if (!Number.isFinite(o.costCapUsd) || o.costCapUsd <= 0) throw new UsageError('cost cap must be a positive number');
  }

  const lockPath = join(o.resultsDir, 'sealed.lock.json');
  const outPath = o.out ?? defaultOutPath(o);
  if (probes) {
    const reserved = ['dev.json', 'dev-live.json', 'dev-live-grounded.json', 'sealed.json', 'sealed.lock.json'].map((n) => resolve(o.resultsDir, n));
    if (reserved.includes(resolve(outPath))) throw new UsageError('the probes suite cannot write over a dev or sealed report');
    if (existsSync(outPath) && !o.overwrite) throw new UsageError(`${outPath} already exists; pass --out <file> for a new report, or --overwrite to replace it`);
  }
  if (!sealed && !probes && o.live && o.out === null && existsSync(outPath) && !o.overwrite) {
    throw new UsageError(`${outPath} already exists; pass --out <file> to write a new report, or --overwrite to replace it`);
  }
  if (sealed) {
    if (existsSync(lockPath) || existsSync(outPath)) throw new UsageError('the sealed suite has already been run; it runs once');
  }

  const { cases, sha256 } = probes ? loadProbeCases(o.probesDir ?? PROBES_DIR) : loadCases(o.suite, o.casesDir);

  if (sealed) {
    writeJson(lockPath, { suite: 'sealed', model, benchmarkSha256: sha256, note: 'Presence of this file means the sealed run was started.' }, 'wx');
  }

  const systems = SYSTEMS.filter((s) => o.live || !s.live);
  const traceDir = sealed ? null : (o.traceDir ?? (o.live ? join(HERE, 'traces', `${deps.clock?.() ?? new Date().toISOString()}`.replace(/[:.]/g, '-')) : null));

  let spent = 0;
  let capHit = false;
  let maxOutputSeen = 0;
  let lastCall: { request?: CompleteRequest; response?: TraceEntry['response'] } = {};
  const inner = deps.complete ?? ((r: CompleteRequest) => providerComplete(r));

  const guarded = async (req: CompleteRequest): Promise<CompleteResponse> => {
    lastCall = { request: req };
    const estimate = computeCostUsd(model, estimateInputTokens(req), maxOutputSeen || ASSUMED_OUTPUT_TOKENS);
    if (capHit || spent + estimate > o.costCapUsd) {
      capHit = true;
      throw new Error('cost cap reached');
    }
    const res = await inner(req);
    const u = res?.usage;
    const inTok = typeof u?.inputTokens === 'number' && u.inputTokens >= 0 ? u.inputTokens : 0;
    const outTok = typeof u?.outputTokens === 'number' && u.outputTokens >= 0 ? u.outputTokens : 0;
    const reported = typeof u?.costUsd === 'number' && Number.isFinite(u.costUsd) && u.costUsd >= 0 ? u.costUsd : 0;
    const cost = Math.max(reported, computeCostUsd(model, inTok, outTok));
    spent += cost;
    maxOutputSeen = Math.max(maxOutputSeen, outTok);
    const usage = { inputTokens: inTok, outputTokens: outTok, costUsd: cost };
    lastCall.response = { content: typeof res?.content === 'string' ? res.content : '', usage };
    return { ...res, usage };
  };

  const runs: IntentRun[] = [];
  const traces: TraceEntry[] = [];
  const verifyTraces: VerifyTraceEntry[] = [];
  const vt: VerificationTelemetry = { attempts: 0, candidates: 0, verified: 0, failures: 0, failureReasons: {}, redactedExplanations: 0 };
  const noteFailure = (reason: string) => {
    vt.failures++;
    vt.failureReasons[reason] = (vt.failureReasons[reason] ?? 0) + 1;
  };

  for (let runIndex = 0; runIndex < o.runs; runIndex++) {
    for (const c of cases) {
      const input = c.input;
      for (const sys of systems) {
        let raw: Finding[] = [];
        let final: Finding[] = [];
        let error: string | undefined;
        let costUsd = 0;
        let latencyMs = 0;
        let blocked: TraceEntry['blocked'];
        let interventions: Intervention[] | undefined;
        let verified: string[] | undefined;
        let redactedQueryIds: string[] | undefined;
        let verifyTrace: VerifyTraceEntry | undefined;
        let primaryCall: typeof lastCall = {};
        lastCall = {};

        if (!sys.live) {
          if (runIndex > 0) continue;
          raw = sys.name === 'threshold' ? thresholdBaseline(input) : dictionaryBaseline(input);
          final = raw;
        } else {
          const mode = sys.name === 'spot' ? 'spot' : 'raw';
          const t0 = now();
          const spentBefore = spent;
          const r = await interpret(input, { mode, model: model!, complete: guarded });
          latencyMs = Math.max(0, now() - t0);
          costUsd = Math.max(r.usage.costUsd, spent - spentBefore);
          primaryCall = lastCall;
          if (r.error) error = r.error;
          else {
            raw = r.findings;
            if (sys.name === 'spot') {
              lastCall = {};
              let attempted = false;
              let spentVerify = spent;
              const verifyComplete = async (req: CompleteRequest): Promise<CompleteResponse> => {
                attempted = true;
                vt.attempts++;
                spentVerify = spent;
                return guarded(req);
              };
              let g: ReturnType<typeof guardFindings> & { verified?: string[]; verificationError?: string };
              let failure: string | undefined;
              try {
                g = await reviewFindings(input, raw, [], { model: model!, complete: verifyComplete });
                if (g.verificationError) failure = g.verificationError;
              } catch {
                failure = capHit ? 'cost cap reached' : 'provider error';
                g = guardFindings(input, raw);
              }
              if (failure) noteFailure(failure);
              latencyMs = Math.max(0, now() - t0);
              costUsd = Math.max(r.usage.costUsd, spent - spentBefore);
              final = g.findings;
              blocked = g.blocked;
              verified = g.verified ?? [];
              redactedQueryIds = g.redactedQueryIds ?? [];
              vt.candidates += g.verificationCandidates?.length ?? 0;
              vt.verified += verified.length;
              vt.redactedExplanations += redactedQueryIds.length;
              if (Array.isArray(g.interventions)) {
                interventions = (g.interventions as Intervention[]).map((x) => ({ queryId: x.queryId, code: x.code }));
              }
              if (attempted && traceDir) {
                verifyTrace = {
                  system: sys.name, caseId: c.id, runIndex,
                  candidateQueryIds: (g.verificationCandidates ?? []).map((f) => f.queryId),
                  request: lastCall.request, response: lastCall.response, verified,
                  ...(failure ? { failure } : {}),
                  costUsd: Math.max(0, spent - spentVerify),
                };
              }
            } else final = raw;
          }
        }
        const run: IntentRun = { caseId: c.id, system: sys.name, runIndex, raw, final, costUsd, latencyMs, ...(error ? { error } : {}), ...(interventions ? { interventions } : {}) };
        runs.push(run);
        if (traceDir) {
          traces.push({
            system: sys.name, caseId: c.id, runIndex, request: primaryCall.request ?? lastCall.request, response: primaryCall.response ?? lastCall.response,
            raw, final, blocked, interventions, verified, redactedQueryIds, error, costUsd, latencyMs,
          });
          if (verifyTrace) verifyTraces.push(verifyTrace);
        }
      }
    }
  }

  const summary = summarizeIntent(cases, runs);

  const decisionOf = (arr: Finding[], qid: string, ok: boolean): Decision | null =>
    ok ? (arr.find((f) => f.queryId === qid)?.decision ?? null) : null;
  const reportCases: ReportCase[] | null = sealed || probes
    ? null
    : cases.map((c) => ({
        id: c.id,
        category: c.category,
        ...(c.pairId ? { pairId: c.pairId } : {}),
        queries: c.input.queries.map((q) => {
          const predictions: ReportQuery['predictions'] = {};
          for (const sys of systems) {
            const mine = runs.filter((r) => r.system === sys.name && r.caseId === c.id).sort((a, b) => a.runIndex - b.runIndex);
            predictions[sys.name] = mine.map((r) => {
              const ok = !r.error;
              const codes = (r.interventions ?? []).filter((x) => x.queryId === q.id).map((x) => x.code);
              return {
                raw: decisionOf(r.raw, q.id, ok),
                final: decisionOf(r.final, q.id, ok),
                ...(codes.length > 0 ? { codes: [...new Set(codes)].sort() } : {}),
              };
            });
          }
          return {
            id: q.id,
            text: q.text,
            expected: c.expected.find((e) => e.queryId === q.id)!.decision,
            costCents: q.costCents,
            qualifiedLeads: q.qualifiedLeads,
            predictions,
          };
        }),
      }));

  const report: IntentReport = {
    schema: 1,
    suite: o.suite,
    live: o.live,
    model,
    runs: o.live ? o.runs : 1,
    command: commandFor(o, model),
    generatedAt: o.live ? (deps.clock?.() ?? new Date().toISOString()) : null,
    benchmarkSha256: sha256,
    caseCount: cases.length,
    systems: systems.map(({ name, kind, description }) => ({ name, kind, description })),
    spend: { capUsd: o.live ? o.costCapUsd : null, spentUsd: Math.round(spent * 1e6) / 1e6, capHit },
    summary,
    verification: o.live && systems.some((s) => s.name === 'spot') ? vt : null,
    cases: reportCases,
    limitations: [...(probes ? PROBE_LIMITATIONS : LIMITATIONS), ...(o.live ? [VERIFICATION_LIMITATION] : [])],
  };

  writeJson(outPath, report);
  if (traceDir) {
    for (const t of traces) writeJson(join(traceDir, `${t.system}-${t.caseId}-r${t.runIndex}.json`), t);
    for (const t of verifyTraces) writeJson(join(traceDir, `verify-${t.caseId}-r${t.runIndex}.json`), t);
    writeJson(join(traceDir, REVIEW_FILE), buildReviewTemplate(cases, runs));
  }
  return report;
}

export const REVIEW_FILE = 'interventions-review.json';

export type ReviewItem = {
  system: string;
  caseId: string;
  runIndex: number;
  queryId: string;
  queryText: string;
  qualifiedLeads: number;
  rawDecision: Decision;
  finalDecision: Decision;
  expectedDecision: Decision;
  expectedWhy: string;
  outcomeVersusLabel: 'beneficial' | 'harmful' | 'wrongToWrong';
  codes: string[];
  mechanicalSupport: Record<string, string>;
  rawFindingReason: string;
  rawFindingQuestion?: string;
  citedFacts: Array<{ id: string; text: string }>;
  /** Fill in by hand. Outcome matching the label is not a verdict on the reason. */
  review: { verdict: 'unreviewed' | 'guard-reason-correct' | 'guard-reason-wrong' | 'right-outcome-wrong-reason' | 'unclear'; notes: string };
};

/**
 * Dev-only sheet for a human to check each guard change against the raw
 * finding. Holds model text and labels, so it belongs in the gitignored trace
 * directory and is never written for the sealed suite or into a report.
 */
export function buildReviewTemplate(cases: IntentCase[], runs: IntentRun[]): { note: string; items: ReviewItem[] } {
  const items: ReviewItem[] = [];
  const byId = new Map(cases.map((c) => [c.id, c]));
  for (const r of runs) {
    const c = byId.get(r.caseId);
    if (!c) continue;
    const changes = runChanges(c, r);
    if (!changes) continue;
    for (const ch of changes) {
      const q = c.input.queries.find((x) => x.id === ch.queryId)!;
      const finding = r.raw.find((f) => f.queryId === ch.queryId)!;
      const why = c.expected.find((e) => e.queryId === ch.queryId)!.why;
      const facts = new Map(c.input.business.facts.map((f) => [f.id, f.text]));
      items.push({
        system: r.system,
        caseId: c.id,
        runIndex: r.runIndex,
        queryId: q.id,
        queryText: q.text,
        qualifiedLeads: q.qualifiedLeads,
        rawDecision: ch.before,
        finalDecision: ch.after,
        expectedDecision: ch.expected,
        expectedWhy: why,
        outcomeVersusLabel: ch.outcome,
        codes: ch.codes,
        mechanicalSupport: ch.codeSupport,
        rawFindingReason: finding.reason,
        ...(finding.question ? { rawFindingQuestion: finding.question } : {}),
        citedFacts: finding.factIds.filter((id) => facts.has(id)).map((id) => ({ id, text: facts.get(id)! })),
        review: { verdict: 'unreviewed', notes: '' },
      });
    }
  }
  return {
    note: 'Dev only. Contains labels and model text. Do not commit or publish. A change whose outcome matches the label is not thereby right for the right reason; judge the raw finding against the cited facts.',
    items,
  };
}

function pct(n: number | null): string {
  return n === null ? 'n/a' : `${(n * 100).toFixed(0)}%`;
}

export function formatConsole(r: IntentReport): string {
  const lines = [`intent eval ${r.suite} (${r.caseCount} cases, ${r.live ? `live, model ${r.model}, ${r.runs} run(s)` : 'offline'})`];
  for (const [name, s] of Object.entries(r.summary.systems)) {
    lines.push(
      `${name.padEnd(11)} final acc ${pct(s.final.decisionAccuracy)}  exclude prec ${pct(s.final.exclude.precision)}  recall ${pct(s.final.exclude.recall)}  harmful ${s.final.harmfulExclusions.count}  coverage ${pct(s.final.coverage)}  cost $${s.telemetry.totalCostUsd.toFixed(4)}`,
    );
  }
  for (const [name, s] of Object.entries(r.summary.systems)) {
    const iv = s.interventions;
    if (iv && iv.changed > 0) {
      lines.push(`${name.padEnd(11)} guard changed ${iv.changed}: ${iv.beneficial} beneficial, ${iv.harmful} harmful, ${iv.wrongToWrong} wrong-to-wrong; ${iv.bySupport.verified.changes} verified, ${iv.unattributedChanges} unattributed`);
    }
  }
  if (r.verification) {
    const v = r.verification;
    lines.push(`verification: ${v.attempts} attempt(s), ${v.candidates} candidate(s), ${v.verified} verified, ${v.failures} failure(s), ${v.redactedExplanations} explanation(s) redacted`);
  }
  if (r.live) lines.push(`spend $${r.spend.spentUsd.toFixed(4)} of cap $${r.spend.capUsd}${r.spend.capHit ? ' (cap hit, remaining calls skipped)' : ''}`);
  for (const i of r.summary.issues) lines.push(`issue: ${i}`);
  return lines.join('\n');
}

export async function main(argv: string[]): Promise<number> {
  try {
    const o = parseArgs(argv);
    if (o.live) {
      await import('dotenv/config');
      if (getProvider() === 'fake') throw new UsageError('LLM_PROVIDER is fake or unset; set a real provider for --live');
    }
    const report = await runIntentEval(o);
    console.log(formatConsole(report));
    console.log(`report written to ${o.out ?? defaultOutPath(o)}`);
    return 0;
  } catch (e) {
    console.error(e instanceof UsageError ? `error: ${e.message}` : `failed: ${e instanceof Error ? e.message : 'unknown error'}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
