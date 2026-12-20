import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BEHAVIOR_DEFS, ESCI, buildBehaviors, buildTrace } from '../components/evals-data';
import { AGENT_SUITE } from '../components/agent-suite-data';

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
    for (const f of ['app/evals/page.tsx', 'components/BehaviorGrid.tsx', 'components/FailureTrace.tsx', 'components/evals-data.ts', 'components/agent-suite-data.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toContain('\u2014');
      expect(src, f).not.toMatch(/!<\//);
      expect(src, f).not.toMatch(/>[^<>{}]*! /);
    }
  });
});

describe('full-agent eval suite', () => {
  it('reports the saved dev-suite summary', () => {
    expect(AGENT_SUITE).toMatchObject({
      suite: 'dev',
      agentVersion: 'v1',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      runs: 45,
      cases: 15,
      proposals: 42,
      precision: 1,
      recall: 1,
      trapPassRate: 1,
      evidenceAccuracy: 1,
      consistency: 1,
      judgeAgreement: null,
      failedRuns: 0,
    });
    expect(AGENT_SUITE.judge).toBeCloseTo(4.23, 2);
    expect(AGENT_SUITE.costPerRunUsd).toBeCloseTo(0.0063, 4);
    expect(AGENT_SUITE.costTotalUsd).toBeCloseTo(0.28, 2);
    expect(AGENT_SUITE.latencyMeanMs).toBeCloseTo(6622, 0);
    expect(AGENT_SUITE.correctProposals).toBe(42);
    expect(AGENT_SUITE.mustProposeHit).toBe(AGENT_SUITE.mustProposeTotal);
    expect(AGENT_SUITE.evidenceAccurate).toBe(AGENT_SUITE.evidenceChecked);
    expect(Object.values(AGENT_SUITE.trapPass).map((t) => [t.passed, t.total])).toEqual([
      [6, 6],
      [6, 6],
      [6, 6],
      [6, 6],
      [6, 6],
    ]);
  });

  it('shows the numbers with the source, caveats and code links', () => {
    const page = readFileSync('app/evals/page.tsx', 'utf8');
    for (const label of ['Precision', 'Recall', 'Trap pass rate', 'Evidence accuracy', 'Consistency', 'Judge score', 'Cost and latency']) {
      expect(page, label).toContain(`label: '${label}'`);
    }
    expect(page).toContain('AGENT_ROWS.map');
    expect(page).toContain('Development suite only');
    expect(page).toContain('no held-out set');
    expect(page).toContain('different model from the intent benchmark');
    expect(page).toContain('agreement with hand labels not measured');
    expect(page).toContain('eval/results/latest.json');
    expect(page).toContain('styles.agentValue');
    expect(page).toContain('<SourceLink to="agentCli" />');
    expect(page).toContain('<SourceLink to="agentScore" />');
    expect(page).toContain('<SourceLink to="agentProtocol" />');
    expect(page).not.toContain('reported once labels are added');
    expect(readFileSync('ui/styles/evals.module.css', 'utf8')).toMatch(/\.sysRows dd\.agentValue \{ white-space: normal; \}/);
  });
});
