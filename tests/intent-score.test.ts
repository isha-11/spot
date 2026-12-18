import { describe, expect, it } from 'vitest';
import type { Decision, Finding, IntentCase } from '../lib/intent/contracts';
import { summarizeIntent, type IntentRun } from '../eval/intent/score';

type Q = [id: string, text: string, cost: number, leads: number, expected: Decision];

function mk(id: string, qs: Q[], pairId?: string): IntentCase {
  return {
    id,
    category: 'context',
    ...(pairId ? { pairId } : {}),
    input: {
      business: { id: 'b', version: 1, name: 'Acme', salesCycleDays: 30, facts: [{ id: 'f1', text: 'fact' }] },
      asOf: '2026-01-31',
      queries: qs.map(([qid, text, costCents, qualifiedLeads]) => ({
        id: qid, text, adGroupId: 'g', adId: 'a1', clicks: 1, costCents, qualifiedLeads, daysObserved: 7,
      })),
      ads: [{ id: 'a1', headline: 'h', description: 'd', pageId: 'pg1' }],
      pages: [{ id: 'pg1', title: 't', body: 'b' }],
    },
    expected: qs.map(([qid, , , , decision]) => ({ queryId: qid, decision, why: 'w' })),
  };
}

const fd = (queryId: string, decision: Decision, factIds: string[] = ['f1']): Finding => ({
  queryId,
  decision,
  reason: 'r',
  factIds,
  ...(decision === 'investigate' ? { question: 'why?' } : {}),
});
const perfect = (c: IntentCase): Finding[] => c.expected.map((e) => fd(e.queryId, e.decision));
const run = (c: IntentCase, o: Partial<IntentRun> = {}): IntentRun => ({
  caseId: c.id, system: 's', runIndex: 0, raw: perfect(c), final: perfect(c), costUsd: 0.5, latencyMs: 100, ...o,
});

const A = mk('A', [
  ['a1', 'cheap x', 300, 0, 'exclude'],
  ['a2', 'cheap x', 100, 2, 'keep'],
  ['a3', 'later', 50, 0, 'wait'],
  ['a4', 'maybe', 70, 0, 'investigate'],
  ['a5', 'wrong thing', 200, 0, 'mismatch'],
  ['a6', 'free x', 100, 0, 'exclude'],
]);

describe('summarizeIntent', () => {
  it('perfect run scores perfectly and is JSON serializable without undefined', () => {
    const s = summarizeIntent([A], [run(A)]);
    const v = s.systems.s.final;
    expect(v.decisionAccuracy).toBe(1);
    expect(v.exclude).toMatchObject({ tp: 2, fp: 0, fn: 0, precision: 1, recall: 1 });
    expect(v.wasteRecall).toMatchObject({ blockedCostCents: 400, expectedWasteCostCents: 400, recall: 1 });
    expect(v.mismatch.recall).toBe(1);
    expect(v.investigate).toMatchObject({ expected: 1, correct: 1 });
    expect(v.wait).toMatchObject({ expected: 1, correct: 1 });
    // exact negative on "cheap x" also hits a2 (expected keep, 2 leads): collateral by simulation
    expect(v.collateral).toMatchObject({ affectedQueries: 1, lostLeads: 2, lostCostCents: 100, queriesWithLostLeads: 1 });
    expect(v.harmfulExclusions.count).toBe(0);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(JSON.stringify(s)).not.toContain('undefined');
  });

  it('counts harmful exclusions on any expected non-exclude and spend-weighted recall', () => {
    const final = [fd('a1', 'exclude'), fd('a2', 'keep'), fd('a3', 'exclude'), fd('a4', 'exclude'), fd('a5', 'keep'), fd('a6', 'keep')];
    const s = summarizeIntent([A], [run(A, { final })]);
    const v = s.systems.s.final;
    expect(v.harmfulExclusions).toMatchObject({ count: 2, expectedNonExclude: 4, rate: 0.5, casesWithHarm: 1 });
    expect(v.exclude).toMatchObject({ tp: 1, fp: 2, fn: 1 });
    expect(v.exclude.precision).toBeCloseTo(1 / 3);
    expect(v.wasteRecall.recall).toBe(300 / 400);
    expect(v.mismatch).toMatchObject({ tp: 0, fn: 1, fp: 0, precision: null, recall: 0 });
    expect(v.decisionAccuracy).toBe(2 / 6);
    expect(v.caseAccuracy).toBe(0);
  });

  it('computes delta of prevented harms between raw and final', () => {
    const raw = [fd('a1', 'exclude'), fd('a2', 'exclude'), fd('a3', 'wait'), fd('a4', 'investigate'), fd('a5', 'mismatch'), fd('a6', 'exclude')];
    const s = summarizeIntent([A], [run(A, { raw })]);
    const { delta, raw: r, final } = s.systems.s;
    expect(r.harmfulExclusions.count).toBe(1);
    expect(r.collateral.lostLeads).toBe(2);
    expect(final.collateral.lostLeads).toBe(2);
    expect(delta.preventedHarmfulExclusions).toBe(1);
    expect(delta.introducedHarmfulExclusions).toBe(0);

    const raw2 = [fd('a1', 'exclude'), fd('a2', 'exclude'), fd('a3', 'wait'), fd('a4', 'investigate'), fd('a5', 'mismatch'), fd('a6', 'exclude')];
    const final2 = [fd('a1', 'investigate'), fd('a2', 'keep'), fd('a3', 'wait'), fd('a4', 'investigate'), fd('a5', 'mismatch'), fd('a6', 'exclude')];
    const d = summarizeIntent([A], [run(A, { raw: raw2, final: final2 })]).systems.s.delta;
    expect(d.preventedHarmfulExclusions).toBe(1);
    expect(d.netPreventedHarmfulExclusions).toBe(1);
    expect(d.preventedLostLeads).toBe(2);
    expect(d.harmfulExclusionCountChange).toBe(-1);
  });

  it('fails closed: errored, malformed, incomplete and missing runs never count as success', () => {
    const B = mk('B', [['b1', 'z', 100, 0, 'exclude']]);
    const runs = [
      run(A, { error: 'timeout', runIndex: 0 }),
      run(B, { final: [], runIndex: 0 }),
      run(A, { runIndex: 1 }),
    ];
    const s = summarizeIntent([A, B], runs).systems.s;
    expect(s.final.expectedRuns).toBe(4);
    expect(s.final.scoredRuns).toBe(1);
    expect(s.final.failedRuns).toBe(3);
    expect(s.final.coverage).toBe(0.25);
    expect(s.final.expectedQueries).toBe(14);
    expect(s.final.decisionAccuracy).toBe(6 / 14);
    expect(s.final.exclude).toMatchObject({ tp: 2, fn: 4, fp: 0 });
    expect(s.raw.scoredRuns).toBe(2);
  });

  it('rejects unknown citations, duplicate findings and invalid findings; handles duplicate runs', () => {
    const bad = perfect(A);
    bad[0] = fd('a1', 'exclude', ['nope']);
    const s = summarizeIntent([A], [run(A, { final: bad })]).systems.s;
    expect(s.final.scoredRuns).toBe(0);
    expect(s.raw.scoredRuns).toBe(1);
    expect(s.final.citations).toMatchObject({ total: 6, valid: 5 });
    expect(s.final.citations.validRate).toBeCloseTo(5 / 6);

    const noQuestion = perfect(A).map((f) => (f.decision === 'investigate' ? { ...f, question: undefined } : f));
    expect(summarizeIntent([A], [run(A, { raw: noQuestion })]).systems.s.raw.scoredRuns).toBe(0);

    const dup = summarizeIntent([A], [run(A), run(A)]);
    expect(dup.systems.s.final.scoredRuns).toBe(0);
    expect(dup.issues.length).toBeGreaterThan(0);

    const nanCost = summarizeIntent([A], [run(A, { costUsd: NaN })]).systems.s;
    expect(nanCost.final.scoredRuns).toBe(0);
    expect(nanCost.telemetry.invalidTelemetryRuns).toBe(1);
  });

  it('null rates when denominators are zero', () => {
    const K = mk('K', [['k1', 'x', 10, 0, 'keep']]);
    const v = summarizeIntent([K], [run(K)]).systems.s.final;
    expect(v.exclude.precision).toBeNull();
    expect(v.exclude.recall).toBeNull();
    expect(v.wasteRecall.recall).toBeNull();
    expect(v.mismatch.recall).toBeNull();
    expect(v.paired.accuracy).toBeNull();
    expect(v.repeatConsistency.rate).toBeNull();
    expect(v.citations.validRate).not.toBeNull();
    const empty = summarizeIntent([K], [run(K, { error: 'x' })]).systems.s.final;
    expect(empty.coverage).toBe(0);
    expect(empty.citations.validRate).toBeNull();
  });

  it('paired correctness requires both cases correct at the same runIndex', () => {
    const P1 = mk('P1', [['x1', 'one', 100, 0, 'exclude']], 'p');
    const P2 = mk('P2', [['y1', 'two', 100, 0, 'keep']], 'p');
    const wrong = [fd('y1', 'exclude')];
    const runs = [
      run(P1, { runIndex: 0 }), run(P2, { runIndex: 0 }),
      run(P1, { runIndex: 1 }), run(P2, { runIndex: 1, final: wrong }),
    ];
    const v = summarizeIntent([P1, P2], runs).systems.s.final;
    expect(v.paired).toMatchObject({ pairs: 1, expected: 2, correct: 1, accuracy: 0.5, incompletePairs: 0 });
    // P2 correct at run 0 but P1 correct at run 1 only never combine across indexes
    const cross = [
      run(P1, { runIndex: 0, final: [fd('x1', 'keep')] }), run(P2, { runIndex: 0 }),
      run(P1, { runIndex: 1 }), run(P2, { runIndex: 1, final: wrong }),
    ];
    expect(summarizeIntent([P1, P2], cross).systems.s.final.paired.correct).toBe(0);
    const lone = summarizeIntent([P1], [run(P1)]).systems.s.final.paired;
    expect(lone).toMatchObject({ incompletePairs: 1, correct: 0, expected: 1 });
  });

  it('repeat consistency needs all repeats valid and identical', () => {
    const runs = [run(A, { runIndex: 0 }), run(A, { runIndex: 1 })];
    expect(summarizeIntent([A], runs).systems.s.final.repeatConsistency).toMatchObject({ eligible: 6, consistent: 6, rate: 1 });
    const changed = perfect(A).map((f) => (f.queryId === 'a3' ? fd('a3', 'keep') : f));
    const v = summarizeIntent([A], [run(A, { runIndex: 0 }), run(A, { runIndex: 1, final: changed })]).systems.s.final;
    expect(v.repeatConsistency).toMatchObject({ eligible: 6, consistent: 5 });
    const failed = summarizeIntent([A], [run(A, { runIndex: 0 }), run(A, { runIndex: 1, error: 'x' })]).systems.s.final;
    expect(failed.repeatConsistency.consistent).toBe(0);
  });

  it('groups by system and reports latency and cost over all runs including failures', () => {
    const runs = [
      run(A, { system: 'x', latencyMs: 100, costUsd: 1 }),
      run(A, { system: 'x', runIndex: 1, latencyMs: 300, costUsd: 3, error: 'boom' }),
      run(A, { system: 'y', latencyMs: 50, costUsd: 0.25 }),
    ];
    const s = summarizeIntent([A], runs);
    expect(Object.keys(s.systems)).toEqual(['x', 'y']);
    expect(s.systems.x.telemetry).toMatchObject({ runs: 2, totalCostUsd: 4, meanCostUsd: 2, meanLatencyMs: 200, p50LatencyMs: 100, p95LatencyMs: 300, maxLatencyMs: 300 });
    expect(s.systems.y.final.coverage).toBe(1);
    expect(s.systems.x.final.coverage).toBe(0.5);
  });

  it('structural citation validity is not semantic and flags empty or malformed citations', () => {
    const f = perfect(A);
    f[0] = fd('a1', 'exclude', []);
    f[1] = fd('a2', 'keep', ['a3', 'pg1', 'f1']);
    const c = summarizeIntent([A], [run(A, { final: f })]).systems.s.final.citations;
    expect(c).toMatchObject({ findings: 6, findingsWithoutCitation: 1, total: 7, valid: 7, validRate: 1 });
  });

  it('ignores runs for unknown cases and reports them', () => {
    const r = summarizeIntent([A], [run(A), { ...run(A), caseId: 'zzz' }]);
    expect(r.issues.some((i) => i.includes('zzz'))).toBe(true);
    expect(r.systems.s.runs).toBe(1);
  });
});
