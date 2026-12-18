import type { ScoreDetail } from './score';
import type { EvalScores, TrapCategory } from './types';

export type RunRecord = {
  id: string;
  caseId: string;
  suite: 'dev' | 'heldout';
  agentVersion: 'v0' | 'v1';
  model: string;
  runIndex: number;
  traps: TrapCategory[];
  scores: EvalScores;
  detail: ScoreDetail | null;
  cost: number;
  latencyMs: number;
  tracePath: string | null;
};

export type Aggregate = {
  suite: string;
  agentVersion: string;
  model: string;
  runs: number;
  cases: number;
  proposals: number;
  /** Pooled over all runs: correct proposals / all proposals. null when nothing was proposed. */
  precision: number | null;
  /** Pooled over all runs: required proposals made / required proposals. */
  recall: number | null;
  trapPass: Record<string, { passed: number; total: number; rate: number }>;
  trapPassRate: number | null;
  evidenceAccuracy: number | null;
  /** Share of cases whose runs gave identical normalized proposal sets (needs >= 2 runs per case). */
  consistency: number | null;
  judge: number | null;
  judgeAgreement: number | null;
  costTotalUsd: number;
  costPerRunUsd: number;
  latencyMeanMs: number;
  failedRuns: number;
};

function ratio(n: number, d: number): number | null {
  return d > 0 ? n / d : null;
}

function mean(values: Array<number | null>): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length > 0 ? present.reduce((a, b) => a + b, 0) / present.length : null;
}

export function aggregate(records: RunRecord[]): Aggregate[] {
  const groups = new Map<string, RunRecord[]>();
  for (const r of records) {
    const key = `${r.suite}|${r.agentVersion}|${r.model}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()].map(([key, rows]) => {
    const [suite, agentVersion, model] = key.split('|') as [string, string, string];
    const details = rows.map((r) => r.detail).filter((d): d is ScoreDetail => d !== null);
    const sum = (f: (d: ScoreDetail) => number) => details.reduce((a, d) => a + f(d), 0);

    const trapPass: Aggregate['trapPass'] = {};
    for (const r of rows) {
      for (const trap of r.traps) {
        const entry = (trapPass[trap] ??= { passed: 0, total: 0, rate: 0 });
        entry.total += 1;
        if (r.scores.trapResults?.[trap]) entry.passed += 1;
      }
    }
    for (const entry of Object.values(trapPass)) entry.rate = entry.passed / entry.total;
    const trapTotals = Object.values(trapPass).reduce(
      (acc, e) => ({ passed: acc.passed + e.passed, total: acc.total + e.total }),
      { passed: 0, total: 0 },
    );

    const byCase = new Map<string, number | null>();
    for (const r of rows) byCase.set(r.caseId, r.scores.consistency);
    const total = rows.reduce((a, r) => a + r.cost, 0);

    return {
      suite,
      agentVersion,
      model,
      runs: rows.length,
      cases: new Set(rows.map((r) => r.caseId)).size,
      proposals: sum((d) => d.proposalCount),
      precision: ratio(sum((d) => d.correct), sum((d) => d.proposalCount)),
      recall: ratio(sum((d) => d.mustProposeHit), sum((d) => d.mustProposeTotal)),
      trapPass,
      trapPassRate: ratio(trapTotals.passed, trapTotals.total),
      evidenceAccuracy: ratio(sum((d) => d.evidenceAccurate), sum((d) => d.evidenceChecked)),
      consistency: mean([...byCase.values()]),
      judge: mean(rows.map((r) => r.scores.judge)),
      judgeAgreement: mean(rows.map((r) => r.scores.judgeAgreement)),
      costTotalUsd: total,
      costPerRunUsd: rows.length > 0 ? total / rows.length : 0,
      latencyMeanMs: rows.length > 0 ? rows.reduce((a, r) => a + r.latencyMs, 0) / rows.length : 0,
      failedRuns: rows.filter((r) => r.scores.failures.some((f) => f.startsWith('turn_'))).length,
    };
  });
}

export function formatAggregate(a: Aggregate): string {
  const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(0)}%`);
  const traps = Object.entries(a.trapPass)
    .map(([k, v]) => `${k} ${v.passed}/${v.total}`)
    .join(', ');
  return [
    `${a.suite} ${a.agentVersion} ${a.model}: ${a.runs} runs over ${a.cases} cases`,
    `  precision ${pct(a.precision)} (${a.proposals} proposals)  recall ${pct(a.recall)}  trap pass ${pct(a.trapPassRate)}  evidence ${pct(a.evidenceAccuracy)}  consistency ${pct(a.consistency)}`,
    `  traps: ${traps || 'none'}`,
    `  judge ${a.judge === null ? 'null' : a.judge.toFixed(2)}  agreement ${pct(a.judgeAgreement)}  cost $${a.costTotalUsd.toFixed(4)}  mean latency ${(a.latencyMeanMs / 1000).toFixed(1)}s  failed turns ${a.failedRuns}`,
  ].join('\n');
}
