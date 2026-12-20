// Full-agent eval suite snapshot, read from eval/results/latest.json.
// Source: summary[0] of the run that finished 2026-12-18T22:41:00.088Z (gitignored), plus
// counts from its `runs` array (correct proposals, required proposals, evidence checks,
// consistent cases, judge-scored runs).
// Regenerate with:
//   npm run eval -- --suite dev --version v1 --runs 3 --model nvidia/nemotron-3-ultra-550b-a55b
// then update this file from summary[0] and runs in eval/results/latest.json.
// Development cases only: there is no held-out set for this suite. Metric definitions and
// claim limits are in docs/eval-protocol.md; the judge scores each explanation 1 to 5.

export const AGENT_SUITE = {
  suite: 'dev',
  agentVersion: 'v1',
  model: 'nvidia/nemotron-3-ultra-550b-a55b',
  finishedAt: '2026-12-18T22:41:00.088Z',
  runs: 45,
  cases: 15,
  runsPerCase: 3,
  proposals: 42,
  precision: 1,
  correctProposals: 42,
  recall: 1,
  mustProposeTotal: 39,
  mustProposeHit: 39,
  trapPass: {
    low_volume_dip: { passed: 6, total: 6 },
    low_quality_leads: { passed: 6, total: 6 },
    brand_term: { passed: 6, total: 6 },
    conversion_lag: { passed: 6, total: 6 },
    high_value: { passed: 6, total: 6 },
  },
  trapPassRate: 1,
  evidenceAccuracy: 1,
  evidenceChecked: 42,
  evidenceAccurate: 42,
  consistency: 1,
  consistentCases: 15,
  judge: 4.231481481481481,
  judgeMax: 5,
  judgeScoredRuns: 36,
  judgeAgreement: null,
  costTotalUsd: 0.28184999999999993,
  costPerRunUsd: 0.006263333333333332,
  latencyMeanMs: 6622.022222222222,
  failedRuns: 0,
} as const;

export type AgentSuite = typeof AGENT_SUITE;
