import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardFindings } from '../../lib/intent/guard';
import { interpret } from '../../lib/intent/interpret';
import { IntentCaseSchema, type Decision, type Finding, type IntentCase } from '../../lib/intent/contracts';
import { complete as providerComplete, computeCostUsd, defaultModelForProvider, getProvider, priceForModel } from '../../lib/llm';
import type { CompleteRequest, CompleteResponse } from '../../lib/llm/types';
import { dictionaryBaseline, thresholdBaseline } from './baselines';
import { summarizeIntent, type IntentRun, type IntentSummary } from './score';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Sealed challenge split, fixed by eval/intent/README.md. Never tune on it. */
export const SEALED_IDS = [
  'c004', 'c033', 'c007', 'c012', 'c015', 'c028', 'c005', 'c006', 'c025', 'c010', 'c020', 'c034', 'c013', 'c027',
] as const;

export const DEV_IDS = [
  'c001', 'c002', 'c003', 'c008', 'c009', 'c011', 'c014', 'c016', 'c017', 'c018',
  'c019', 'c021', 'c022', 'c023', 'c024', 'c026', 'c029', 'c030', 'c031', 'c032',
] as const;

export type Suite = 'dev' | 'sealed';
export type SystemKind = 'baseline' | 'llm' | 'guarded-llm';

export const SYSTEMS: Array<{ name: string; kind: SystemKind; description: string; live: boolean }> = [
  { name: 'threshold', kind: 'baseline', live: false, description: 'Legacy-style rule: 14 days and 30 clicks with no qualified leads.' },
  { name: 'dictionary', kind: 'baseline', live: false, description: 'Lexical overlap with business facts, no model.' },
  { name: 'llm-raw', kind: 'llm', live: true, description: 'Plain model prompt. Raw output is the final output.' },
  { name: 'spot', kind: 'guarded-llm', live: true, description: 'Spot prompt, then code guard. Raw is the model output, final is after the guard.' },
];

export const LIMITATIONS = [
  'Labels are synthetic and written by one author, not by domain experts. Several are debatable at the edges.',
  'Dev cases were visible while the system was built, so dev scores are optimistic. The sealed set is run once and is not shown here.',
  'Small sample: 20 cases, 40 or so labelled queries. Differences of a few queries are not significant.',
  'Exact-match negatives are simulated, not applied to a real Google Ads account.',
  'Offline baselines call no model, so their cost and latency are not measured.',
];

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
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--live':
        o.live = true;
        break;
      case '--confirm-sealed-once':
        o.confirmSealedOnce = true;
        break;
      case '--suite': {
        const v = takeValue(argv, i++, a);
        if (v !== 'dev' && v !== 'sealed') throw new UsageError('--suite must be dev or sealed');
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
  return o;
}

export function loadCases(suite: Suite, casesDir: string): { cases: IntentCase[]; sha256: string } {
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
  predictions: Record<string, Array<{ raw: Decision | null; final: Decision | null }>>;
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
  /** Per-query decisions. Omitted for the sealed suite so no held-out content is written. */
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
  error?: string;
  costUsd: number;
  latencyMs: number;
};

function commandFor(o: CliOptions): string {
  const parts = ['npx tsx eval/intent/cli.ts'];
  if (o.suite !== 'dev') parts.push(`--suite ${o.suite}`);
  if (o.live) parts.push('--live');
  if (o.live) parts.push(`--runs ${o.runs}`);
  if (o.live && o.model) parts.push(`--model ${o.model}`);
  if (o.live) parts.push(`--cost-cap ${o.costCapUsd}`);
  return parts.join(' ');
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
  let model: string | null = null;

  if (o.live) {
    model = o.model ?? defaultModelForProvider();
    if (!priceForModel(model)) throw new UsageError(`no known price for model ${model}; refusing to spend`);
    if (!Number.isFinite(o.costCapUsd) || o.costCapUsd <= 0) throw new UsageError('cost cap must be a positive number');
  }

  const lockPath = join(o.resultsDir, 'sealed.lock.json');
  const outPath = o.out ?? join(o.resultsDir, sealed ? 'sealed.json' : o.live ? 'dev-live.json' : 'dev.json');
  if (sealed) {
    if (existsSync(lockPath) || existsSync(outPath)) throw new UsageError('the sealed suite has already been run; it runs once');
  }

  const { cases, sha256 } = loadCases(o.suite, o.casesDir);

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
          if (r.error) error = r.error;
          else {
            raw = r.findings;
            if (sys.name === 'spot') {
              const g = guardFindings(input, raw);
              final = g.findings;
              blocked = g.blocked;
            } else final = raw;
          }
        }
        const run: IntentRun = { caseId: c.id, system: sys.name, runIndex, raw, final, costUsd, latencyMs, ...(error ? { error } : {}) };
        runs.push(run);
        if (traceDir) {
          traces.push({
            system: sys.name, caseId: c.id, runIndex, request: lastCall.request, response: lastCall.response,
            raw, final, blocked, error, costUsd, latencyMs,
          });
        }
      }
    }
  }

  const summary = summarizeIntent(cases, runs);

  const decisionOf = (arr: Finding[], qid: string, ok: boolean): Decision | null =>
    ok ? (arr.find((f) => f.queryId === qid)?.decision ?? null) : null;
  const reportCases: ReportCase[] | null = sealed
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
              return { raw: decisionOf(r.raw, q.id, ok), final: decisionOf(r.final, q.id, ok) };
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
    command: commandFor(o),
    generatedAt: o.live ? (deps.clock?.() ?? new Date().toISOString()) : null,
    benchmarkSha256: sha256,
    caseCount: cases.length,
    systems: systems.map(({ name, kind, description }) => ({ name, kind, description })),
    spend: { capUsd: o.live ? o.costCapUsd : null, spentUsd: Math.round(spent * 1e6) / 1e6, capHit },
    summary,
    cases: reportCases,
    limitations: LIMITATIONS,
  };

  writeJson(outPath, report);
  if (traceDir) for (const t of traces) writeJson(join(traceDir, `${t.system}-${t.caseId}-r${t.runIndex}.json`), t);
  return report;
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
    console.log(`report written to ${o.out ?? join(o.resultsDir, o.suite === 'sealed' ? 'sealed.json' : o.live ? 'dev-live.json' : 'dev.json')}`);
    return 0;
  } catch (e) {
    console.error(e instanceof UsageError ? `error: ${e.message}` : `failed: ${e instanceof Error ? e.message : 'unknown error'}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
