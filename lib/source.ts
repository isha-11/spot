export const REPO_URL = 'https://github.com/isha-11/spot';
export const LINKEDIN_URL = 'https://www.linkedin.com/in/isha-pachkawade/';

export type SourceRef = {
  path: string;
  /** First line to highlight. Tests check that `marker` still appears on this line. */
  line?: number;
  endLine?: number;
  marker?: string;
};

export function sourceUrl(ref: SourceRef): string {
  const kind = ref.path.endsWith('/') ? 'tree' : 'blob';
  const path = ref.path.replace(/\/$/, '');
  const anchor = ref.line ? `#L${ref.line}${ref.endLine ? `-L${ref.endLine}` : ''}` : '';
  return `${REPO_URL}/${kind}/main/${path}${anchor}`;
}

/** Every repository link the site renders. Keyed so pages and tests share one list. */
export const SOURCE = {
  cases: { path: 'eval/intent/cases/' },
  runner: { path: 'eval/intent/cli.ts', line: 364, marker: "throw new Error('cost cap reached')" },
  sealedLock: { path: 'eval/intent/cli.ts', line: 347, marker: "'wx'" },
  baselines: { path: 'eval/intent/baselines.ts', line: 13, marker: 'export function thresholdBaseline' },
  interpret: { path: 'lib/intent/interpret.ts', line: 115, marker: 'export async function interpret' },
  guard: { path: 'lib/intent/guard.ts', line: 117, marker: 'export function guardFindings' },
  guardSupport: { path: 'lib/intent/guard.ts', line: 194, endLine: 204, marker: 'const support = exclusionSupport(input, f);' },
  unsupportedExclusion: { path: 'lib/intent/guard.ts', line: 199, marker: "block('unsupported_exclusion'" },
  support: { path: 'lib/intent/support.ts', line: 304, marker: 'export function exclusionSupport' },
  review: { path: 'lib/intent/review.ts', line: 18, marker: 'export async function reviewFindings' },
  score: { path: 'eval/intent/score.ts', line: 572, marker: 'export function summarizeIntent' },
  results: { path: 'eval/intent/results/' },
  report: { path: 'eval/intent/results/dev-live-verified.json' },
  sealedReport: { path: 'eval/intent/results/sealed.json' },
  replay: { path: 'eval/intent/replay-dev.ts' },
  esciReadme: { path: 'eval/esci/README.md' },
  esciReport: { path: 'eval/esci/results/train-v1.json' },
  esciReview: { path: 'eval/esci/failure-review.md' },
  agentCli: { path: 'eval/cli.ts' },
  agentScore: { path: 'eval/score.ts' },
  agentProtocol: { path: 'docs/eval-protocol.md' },
  lease: { path: 'worker/runner.ts', line: 166, endLine: 172, marker: 'const found = await tx.query' },
  revalidate: { path: 'lib/intent/revalidate.ts', line: 133, endLine: 140, marker: "if (!q) return stale('approved query is not part of the audit')" },
} satisfies Record<string, SourceRef>;

export type SourceKey = keyof typeof SOURCE;
