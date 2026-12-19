import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BEHAVIOR_DEFS, ESCI, buildBehaviors, buildTrace } from '../components/evals-data';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const report = read('eval/intent/results/dev-live-verified.json');

describe('evaluations page data', () => {
  it('matches the committed ESCI results', () => {
    const esci = read('eval/esci/results/train-v1.json').systems;
    for (const sk of ['raw', 'guided', 'spot'] as const) {
      const p = esci[sk].primary;
      expect(ESCI.accuracy[sk]).toEqual({ k: p.strictEiAccuracy.k, n: p.strictEiAccuracy.n });
      expect(ESCI.wrongBlocks[sk]).toEqual({ k: p.eFalseExclusionRate.k, n: p.eFalseExclusionRate.n });
      expect(ESCI.irrelevantBlocked[sk]).toEqual({ k: p.iExclusionRecall.k, n: p.iExclusionRecall.n });
    }
  });

  it('finds every behavior case and query in the saved report', () => {
    expect(BEHAVIOR_DEFS).toHaveLength(9);
    for (const def of BEHAVIOR_DEFS) {
      for (const half of def.halves) {
        const c = report.cases.find((x: { id: string }) => x.id === half.caseId);
        expect(c, `${half.caseId}`).toBeDefined();
        expect(c.queries.some((q: { id: string }) => q.id === half.queryId), `${half.caseId}/${half.queryId}`).toBe(true);
      }
    }
    expect(buildBehaviors().every((b) => b.halves.every((h) => h.spot.length === report.runs))).toBe(true);
  });

  it('traces c029 q2 run 2 to unsupported_exclusion', () => {
    const trace = buildTrace();
    expect(trace.query).toBe('angle grinder burr bit');
    expect(trace.runs[1]).toEqual({ raw: 'exclude', final: 'investigate', codes: ['unsupported_exclusion'] });
  });

  it('keeps dashes and exclamation marks out of visible copy', () => {
    for (const f of ['app/evals/page.tsx', 'components/BehaviorGrid.tsx', 'components/FailureTrace.tsx', 'components/evals-data.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toContain('\u2014');
      expect(src, f).not.toMatch(/!<\//);
      expect(src, f).not.toMatch(/>[^<>{}]*! /);
    }
  });
});
