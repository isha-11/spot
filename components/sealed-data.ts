import sealed from '../eval/intent/results/sealed.json';

export type SealedColumn = {
  key: 'dictionary' | 'threshold' | 'llm-raw' | 'spot';
  name: string;
  sub: string;
  correct: number;
  total: number;
  caught: number;
  caughtOf: number;
  wrong: number;
  wrongOf: number;
};

const ORDER = [
  ['dictionary', 'Dictionary rule', 'Word overlap with business facts, no model'],
  ['threshold', 'Click-threshold rule', '14 days and 30 clicks with no leads, no model'],
  ['llm-raw', 'Unguided model', 'Plain prompt'],
  ['spot', 'Spot', 'Guided prompt, code checks and a verifier'],
] as const;

type Stats = {
  correctDecisions: number;
  expectedQueries: number;
  exclude: { tp: number; fn: number };
  harmfulExclusions: { count: number; expectedNonExclude: number };
};

/** Final-output counts for all four systems, read straight from the one-pass sealed report. */
export function buildSealed() {
  const systems = sealed.summary.systems as unknown as Record<string, { final: Stats }>;
  const columns: SealedColumn[] = ORDER.map(([key, name, sub]) => {
    const f = systems[key].final;
    return {
      key,
      name,
      sub,
      correct: f.correctDecisions,
      total: f.expectedQueries,
      caught: f.exclude.tp,
      caughtOf: f.exclude.tp + f.exclude.fn,
      wrong: f.harmfulExclusions.count,
      wrongOf: f.harmfulExclusions.expectedNonExclude,
    };
  });
  const by = (k: string) => columns.find((c) => c.key === k)!;
  return {
    columns,
    cases: sealed.caseCount,
    queries: by('spot').total,
    runs: sealed.runs,
    model: sealed.model,
    spentUsd: sealed.spend.spentUsd,
    capUsd: sealed.spend.capUsd,
    hash: sealed.benchmarkSha256,
    spot: by('spot'),
    unguided: by('llm-raw'),
    spotLead: by('spot').correct - by('llm-raw').correct,
  };
}
