import { num } from './format';

export type EvalScoresIn = {
  precision?: unknown;
  recall?: unknown;
  trapPassRate?: unknown;
  evidenceAccuracy?: unknown;
  consistency?: unknown;
  judge?: unknown;
  judgeAgreement?: unknown;
  failures?: unknown;
};

export type EvalRunIn = {
  id?: unknown;
  agentVersion?: unknown;
  model?: unknown;
  caseId?: unknown;
  suite?: unknown;
  runIndex?: unknown;
  scores?: EvalScoresIn | null;
  cost?: unknown;
  latencyMs?: unknown;
  tracePath?: unknown;
  createdAt?: unknown;
};

export type NormalRun = {
  id: string;
  agentVersion: string;
  model: string;
  caseId: string;
  suite: string;
  runIndex: number;
  precision: number | null;
  recall: number | null;
  trapPassRate: number | null;
  evidenceAccuracy: number | null;
  consistency: number | null;
  judge: number | null;
  judgeAgreement: number | null;
  failures: string[];
  cost: number | null;
  latencyMs: number | null;
  tracePath: string | null;
};

export type Aggregate = {
  key: string;
  suite: string;
  agentVersion: string;
  model: string;
  runs: number;
  cases: number;
  precision: number | null;
  recall: number | null;
  trapPassRate: number | null;
  evidenceAccuracy: number | null;
  consistency: number | null;
  cost: number | null;
  totalCost: number | null;
  latencyMs: number | null;
  failingRuns: number;
};

export function mean(values: Array<number | null>): number | null {
  const xs = values.filter((v): v is number => v !== null);
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v ? v : v === null || v === undefined ? fallback : String(v);
}

export function normalizeRun(run: EvalRunIn, index = 0): NormalRun {
  const s = run.scores ?? {};
  return {
    id: str(run.id, `run-${index}`),
    agentVersion: str(run.agentVersion, 'unknown'),
    model: str(run.model, 'unknown'),
    caseId: str(run.caseId, 'unknown'),
    suite: str(run.suite, 'unknown'),
    runIndex: num(run.runIndex) ?? 0,
    precision: num(s.precision),
    recall: num(s.recall),
    trapPassRate: num(s.trapPassRate),
    evidenceAccuracy: num(s.evidenceAccuracy),
    consistency: num(s.consistency),
    judge: num(s.judge),
    judgeAgreement: num(s.judgeAgreement),
    failures: Array.isArray(s.failures) ? s.failures.map(String) : [],
    cost: num(run.cost),
    latencyMs: num(run.latencyMs),
    tracePath: typeof run.tracePath === 'string' && run.tracePath ? run.tracePath : null,
  };
}

export function aggregateRuns(runs: NormalRun[]): Aggregate[] {
  const groups = new Map<string, NormalRun[]>();
  for (const r of runs) {
    const key = `${r.suite}|${r.agentVersion}|${r.model}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const out: Aggregate[] = [];
  for (const [key, list] of groups) {
    const costs = list.map((r) => r.cost);
    const known = costs.filter((c): c is number => c !== null);
    out.push({
      key,
      suite: list[0].suite,
      agentVersion: list[0].agentVersion,
      model: list[0].model,
      runs: list.length,
      cases: new Set(list.map((r) => r.caseId)).size,
      precision: mean(list.map((r) => r.precision)),
      recall: mean(list.map((r) => r.recall)),
      trapPassRate: mean(list.map((r) => r.trapPassRate)),
      evidenceAccuracy: mean(list.map((r) => r.evidenceAccuracy)),
      consistency: mean(list.map((r) => r.consistency)),
      cost: mean(costs),
      totalCost: known.length ? known.reduce((a, b) => a + b, 0) : null,
      latencyMs: mean(list.map((r) => r.latencyMs)),
      failingRuns: list.filter((r) => r.failures.length > 0).length,
    });
  }
  out.sort(
    (a, b) =>
      a.suite.localeCompare(b.suite) ||
      a.agentVersion.localeCompare(b.agentVersion) ||
      a.model.localeCompare(b.model),
  );
  return out;
}

export function failingRuns(runs: NormalRun[]): NormalRun[] {
  return runs.filter((r) => r.failures.length > 0);
}
