/**
 * Offline, dev-only guard regression replay. Reads the committed dev-live report and a saved trace
 * directory, re-runs only the current guard on each recorded Spot raw finding list, and compares the
 * result with the original final decisions. No model call, no network, no sealed suite, writes nothing.
 *
 *   npx tsx eval/intent/replay-dev.ts <trace-dir> [--report <file>] [--cases-dir <dir>] [--json]
 *
 * Fails closed (exit 2) on a missing trace, a wrong suite, or any mismatch between the report, the
 * traces and the case files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardFindings } from '../../lib/intent/guard';
import { FindingSchema, type Decision, type Finding, type IntentCase } from '../../lib/intent/contracts';
import { DEV_IDS, loadCases } from './cli';
import { runChanges, summarizeIntent, type Intervention, type IntentRun } from './score';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPORT = join(HERE, 'results', 'dev-live.json');
const SYSTEM = 'spot';

export class ReplayError extends Error {}

export type ReplayOptions = { traceDir: string; reportPath: string; casesDir: string; json: boolean };

export type SlotChange = {
  caseId: string;
  queryId: string;
  query: string;
  runIndex: number;
  raw: Decision;
  original: Decision;
  replayed: Decision;
  expected: Decision;
  /** replayed vs expected, relative to the original final */
  verdict: 'correct' | 'harmful' | 'wrongToWrong';
  /** guard codes reported by the replayed guard, empty when it reports none */
  codes: string[];
};

export type Tally = { changed: number; correct: number; harmful: number; wrongToWrong: number };

export type ReplayResult = {
  traceDir: string;
  slots: number;
  /** slots whose raw findings were replayed (original run did not error) */
  replayedSlots: number;
  erroredSlots: number;
  changes: SlotChange[];
  all: Tally;
  /** changes where the original or replayed decision is exclude */
  exclusions: Tally;
  accuracy: { original: number | null; replayed: number | null };
  harmfulExclusions: { original: number; replayed: number };
  /** guard-attributed changes (raw to final) as the existing scorer sees them */
  guardChanges: { original: Tally; replayed: Tally; codesReported: boolean };
};

function fail(msg: string): never {
  throw new ReplayError(msg);
}

function readJson(path: string, what: string): unknown {
  if (!existsSync(path)) fail(`missing ${what}: ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fail(`${what} is not valid JSON: ${path}`);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type ReportPred = { raw: Decision | null; final: Decision | null };
type ReportCaseLike = { id: string; queries: Array<{ id: string; expected: Decision; predictions: Record<string, ReportPred[]> }> };

type TraceLike = { system: string; caseId: string; runIndex: number; request?: { messages?: Array<{ role: string; content: string }> }; raw: unknown; final: unknown; error?: unknown };

function decisions(findings: Finding[]): Map<string, Decision> {
  return new Map(findings.map((f) => [f.queryId, f.decision]));
}

function parseFindings(v: unknown, label: string): Finding[] {
  if (!Array.isArray(v)) fail(`${label}: findings missing`);
  return v.map((x) => {
    const r = FindingSchema.safeParse(x);
    if (!r.success) fail(`${label}: malformed finding`);
    return r.data;
  });
}

/** The trace stores the model request, not the case, so check the request payload against the case file. */
function checkInput(t: TraceLike, c: IntentCase, label: string): void {
  const user = t.request?.messages?.find((m) => m.role === 'user')?.content;
  if (typeof user !== 'string') fail(`${label}: trace has no request payload to verify input`);
  let p: unknown;
  try {
    p = JSON.parse(user);
  } catch {
    return fail(`${label}: request payload is not JSON`);
  }
  const trusted = isObj(p) && isObj(p.trusted) ? p.trusted : null;
  const untrusted = isObj(p) && isObj(p.untrusted) ? p.untrusted : null;
  const queries = untrusted && Array.isArray(untrusted.queries) ? untrusted.queries : null;
  if (!trusted || !queries) fail(`${label}: request payload has unexpected shape`);
  const business = isObj(trusted.business) ? trusted.business : {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (trusted.asOf !== c.input.asOf || business.name !== c.input.business.name || !same(business.facts, c.input.business.facts)) {
    fail(`${label}: trace business input differs from case ${c.id}`);
  }
  const want = c.input.queries.map((q) => ({ id: q.id, text: q.text, adId: q.adId, clicks: q.clicks, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads, daysObserved: q.daysObserved }));
  const got = queries.map((q) => {
    const o = isObj(q) ? q : {};
    return { id: o.id, text: o.text, adId: o.adId, clicks: o.clicks, costCents: o.costCents, qualifiedLeads: o.qualifiedLeads, daysObserved: o.daysObserved };
  });
  if (!same(want, got)) fail(`${label}: trace query input differs from case ${c.id}`);
}

function emptyTally(): Tally {
  return { changed: 0, correct: 0, harmful: 0, wrongToWrong: 0 };
}

function runTally(cases: IntentCase[], runs: IntentRun[]): Tally {
  const t = emptyTally();
  const byId = new Map(cases.map((c) => [c.id, c]));
  for (const r of runs) {
    const ch = runChanges(byId.get(r.caseId)!, r);
    for (const x of ch ?? []) {
      t.changed++;
      if (x.outcome === 'beneficial') t.correct++;
      else if (x.outcome === 'harmful') t.harmful++;
      else t.wrongToWrong++;
    }
  }
  return t;
}

export function replay(o: ReplayOptions): ReplayResult {
  const report = readJson(o.reportPath, 'report');
  if (!isObj(report)) return fail('report is not an object');
  if (report.suite !== 'dev') fail(`wrong suite: report suite is ${String(report.suite)}, expected dev`);
  if (report.live !== true) fail('report is not a live run');
  const runsN = report.runs;
  if (typeof runsN !== 'number' || !Number.isInteger(runsN) || runsN < 1) fail('report has no valid run count');
  const reportCases = report.cases;
  if (!Array.isArray(reportCases)) fail('report has no per-query decisions');

  const { cases, sha256 } = loadCases('dev', o.casesDir);
  if (report.benchmarkSha256 !== sha256) fail('case files differ from the benchmark the report was run on');
  const reportIds = (reportCases as ReportCaseLike[]).map((c) => c.id).sort();
  const wantIds = [...DEV_IDS].sort();
  if (JSON.stringify(reportIds) !== JSON.stringify(wantIds)) fail('report case ids are not exactly the dev ids');
  if (!existsSync(o.traceDir)) fail(`missing trace directory: ${o.traceDir}`);

  const changes: SlotChange[] = [];
  const origRuns: IntentRun[] = [];
  const newRuns: IntentRun[] = [];
  let slots = 0;
  let errored = 0;
  let codesReported = false;

  for (const c of cases) {
    const rc = (reportCases as ReportCaseLike[]).find((x) => x.id === c.id)!;
    if (rc.queries.length !== c.input.queries.length) fail(`${c.id}: report query count differs from case`);
    for (let ri = 0; ri < runsN; ri++) {
      slots++;
      const label = `${SYSTEM}/${c.id}#${ri}`;
      const t = readJson(join(o.traceDir, `${SYSTEM}-${c.id}-r${ri}.json`), `trace ${label}`) as TraceLike;
      if (!isObj(t) || t.system !== SYSTEM || t.caseId !== c.id || t.runIndex !== ri) fail(`${label}: trace identity does not match`);

      const preds = new Map<string, ReportPred>();
      for (const q of rc.queries) {
        const p = q.predictions?.[SYSTEM]?.[ri];
        if (!p) fail(`${label}: report has no ${SYSTEM} prediction for ${q.id}`);
        preds.set(q.id, p);
      }
      const wasError = [...preds.values()].every((p) => p.raw === null && p.final === null);
      if (wasError || t.error) {
        if (!(wasError && t.error)) fail(`${label}: trace error state differs from report`);
        errored++;
        continue;
      }

      checkInput(t, c, label);
      const raw = parseFindings(t.raw, `${label} raw`);
      const origFinal = parseFindings(t.final, `${label} final`);
      const rawD = decisions(raw);
      const finD = decisions(origFinal);
      for (const q of c.input.queries) {
        const p = preds.get(q.id)!;
        if (rawD.get(q.id) !== p.raw || finD.get(q.id) !== p.final) fail(`${label}/${q.id}: trace decisions differ from report`);
      }

      const g = guardFindings(c.input, raw);
      const newFinal = g.findings;
      const ivs = (g as { interventions?: Intervention[] }).interventions;
      if (Array.isArray(ivs)) codesReported = true;
      const newInterventions = Array.isArray(ivs) ? ivs.map((x) => ({ queryId: x.queryId, code: x.code })) : undefined;
      const newD = decisions(newFinal);
      if (newD.size !== c.input.queries.length) fail(`${label}: replayed guard did not return one finding per query`);

      const base = { caseId: c.id, system: SYSTEM, runIndex: ri, raw, costUsd: 0, latencyMs: 0 };
      origRuns.push({ ...base, final: origFinal });
      newRuns.push({ ...base, final: newFinal, ...(newInterventions ? { interventions: newInterventions } : {}) });

      for (const q of c.input.queries) {
        const before = finD.get(q.id)!;
        const after = newD.get(q.id)!;
        if (before === after) continue;
        const expected = c.expected.find((e) => e.queryId === q.id)!.decision;
        const verdict: SlotChange['verdict'] = after === expected ? 'correct' : before === expected ? 'harmful' : 'wrongToWrong';
        const codes = [...new Set((newInterventions ?? []).filter((x) => x.queryId === q.id).map((x) => x.code))].sort();
        changes.push({ caseId: c.id, queryId: q.id, query: q.text, runIndex: ri, raw: rawD.get(q.id)!, original: before, replayed: after, expected, verdict, codes });
      }
    }
  }

  const tally = (list: SlotChange[]): Tally => ({
    changed: list.length,
    correct: list.filter((x) => x.verdict === 'correct').length,
    harmful: list.filter((x) => x.verdict === 'harmful').length,
    wrongToWrong: list.filter((x) => x.verdict === 'wrongToWrong').length,
  });

  const so = summarizeIntent(cases, origRuns).systems[SYSTEM]?.final;
  const sn = summarizeIntent(cases, newRuns).systems[SYSTEM]?.final;

  return {
    traceDir: o.traceDir,
    slots,
    replayedSlots: slots - errored,
    erroredSlots: errored,
    changes,
    all: tally(changes),
    exclusions: tally(changes.filter((x) => x.original === 'exclude' || x.replayed === 'exclude')),
    accuracy: { original: so?.decisionAccuracy ?? null, replayed: sn?.decisionAccuracy ?? null },
    harmfulExclusions: { original: so?.harmfulExclusions.count ?? 0, replayed: sn?.harmfulExclusions.count ?? 0 },
    guardChanges: { original: runTally(cases, origRuns), replayed: runTally(cases, newRuns), codesReported },
  };
}

const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(1)}%`);
const row = (label: string, t: Tally) => `${label}: changed ${t.changed}, correct ${t.correct}, harmful ${t.harmful}, wrong-to-wrong ${t.wrongToWrong}`;

export function formatReplay(r: ReplayResult): string {
  const lines = [
    `guard replay (dev, spot raw findings) from ${r.traceDir}`,
    `slots ${r.slots}, replayed ${r.replayedSlots}, errored in original ${r.erroredSlots}`,
    row('decisions changed vs original', r.all),
    row('exclusion changes', r.exclusions),
    `decision accuracy (final): original ${pct(r.accuracy.original)}, replayed ${pct(r.accuracy.replayed)}`,
    `harmful exclusions (final): original ${r.harmfulExclusions.original}, replayed ${r.harmfulExclusions.replayed}`,
    row('guard changes raw to final, original', r.guardChanges.original),
    row('guard changes raw to final, replayed', r.guardChanges.replayed),
    `guard codes reported by current guard: ${r.guardChanges.codesReported ? 'yes' : 'no'}`,
  ];
  if (r.changes.length > 0) {
    lines.push('', 'changed decisions (case / query / run: original -> replayed, expected, codes):');
    for (const c of r.changes) {
      lines.push(`  ${c.caseId} / ${c.queryId} "${c.query}" / r${c.runIndex}: ${c.original} -> ${c.replayed}, expected ${c.expected}, raw ${c.raw}, ${c.verdict}, codes [${c.codes.join(', ')}]`);
    }
  }
  return lines.join('\n');
}

export function parseReplayArgs(argv: string[]): ReplayOptions {
  const o: ReplayOptions = { traceDir: '', reportPath: DEFAULT_REPORT, casesDir: join(HERE, 'cases'), json: false };
  const value = (i: number, flag: string) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new ReplayError(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--report') o.reportPath = resolve(value(i++, a));
    else if (a === '--cases-dir') o.casesDir = resolve(value(i++, a));
    else if (a.startsWith('--')) throw new ReplayError(`unknown argument ${a}`);
    else if (o.traceDir) throw new ReplayError('only one trace directory is accepted');
    else o.traceDir = resolve(a);
  }
  if (!o.traceDir) throw new ReplayError('usage: replay-dev.ts <trace-dir> [--report f] [--cases-dir d] [--json]');
  return o;
}

export function main(argv: string[]): number {
  try {
    const o = parseReplayArgs(argv);
    const r = replay(o);
    console.log(o.json ? JSON.stringify(r, null, 2) : formatReplay(r));
    return 0;
  } catch (e) {
    if (e instanceof ReplayError) {
      console.error(`replay failed: ${e.message}`);
      return 2;
    }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
