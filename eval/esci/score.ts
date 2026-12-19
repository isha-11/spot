import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DECISIONS } from '../../lib/intent/contracts';

export const LABELS = ['E', 'S', 'C', 'I'] as const;
export const SYSTEMS = ['dictionary', 'overlap', 'raw', 'guided', 'spot'] as const;
export const CLI_PER_LABEL = 125;
export const REPORT_VERSION = 1;

export type Label = (typeof LABELS)[number];
export type System = (typeof SYSTEMS)[number];
export type Outcome = (typeof DECISIONS)[number] | 'failure';

const OUTCOMES: readonly Outcome[] = [...DECISIONS, 'failure'];

const LabelRow = z.strictObject({ id: z.string().min(1), label: z.enum(LABELS) });
const PredictionRow = z.strictObject({
  id: z.string().min(1),
  system: z.enum(SYSTEMS),
  decision: z.enum(DECISIONS).nullable(),
  costUsd: z.number().finite().nonnegative(),
  latencyMs: z.number().finite().nonnegative(),
});

export const SCOPE_LIMITS = [
  'Diagnostic on a balanced 500-row proxy sample from the Amazon ESCI train split (125 each of E, S, C, I). Scoring is offline; this is not a sealed evaluation or a live advertising experiment.',
  'Each row is framed as a forced single-product shop, and systems see the product title only, so results do not reflect real catalogs, multi-product shops, or richer product data.',
  'The ESCI train split may overlap with model pretraining data, so model results (raw, guided, spot) may be inflated by contamination.',
  'The proxy maps E (exact) to keep and I (irrelevant) to exclude; it is not Spot ad-account audit performance.',
  'Strict E/I accuracy counts only keep on E and exclude on I as correct; abstentions (mismatch, investigate, wait) and failures (null) are never correct and stay in the denominator.',
  'S (substitute) and C (complement) have no defined correct decision here; their results are descriptive counts and exclusion rates only.',
  'Wilson 95% intervals are unadjusted for multiple comparisons; with 125 rows per label they are wide, and paired gains/losses are counts, not significance tests.',
  'The spot system includes the primary pass and the optional verifier; guided is the Spot primary pass before review. Costs are never summed across systems; spot cost already includes guided.',
  'The overlap system is a direct lexical title baseline (50% token overlap); it is scored with the same metrics but is not part of the paired comparisons.',
  'The report contains aggregates only: no ids, queries, products, or raw rows. Inputs are identified by sha256.',
] as const;

export type Interval = { lower: number; upper: number };
export type Proportion = { k: number; n: number; rate: number | null; wilson95: Interval | null };

const Z = 1.959963984540054;

export function proportion(k: number, n: number): Proportion {
  if (n === 0) return { k, n, rate: null, wilson95: null };
  const p = k / n;
  const z2 = Z * Z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    k,
    n,
    rate: p,
    wilson95: { lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) },
  };
}

export function percentile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1]!;
}

function splitLines(text: string, what: string): string[] {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0) throw new Error(`${what}: file is empty`);
  return lines;
}

function parseJsonl<T>(text: string, what: string, schema: z.ZodType<T>): T[] {
  return splitLines(text, what).map((line, i) => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`${what}: line ${i + 1} is not valid JSON`);
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const where = parsed.error.issues.map((issue) => issue.path.join('.') || '(row)').join(', ');
      throw new Error(`${what}: line ${i + 1} violates the schema at ${where}`);
    }
    return parsed.data;
  });
}

const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

type Row = { outcome: Outcome; costUsd: number; latencyMs: number };

function emptyCounts(): Record<Outcome, number> {
  return Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>;
}

function isCorrect(label: Label, outcome: Outcome): boolean {
  return (label === 'E' && outcome === 'keep') || (label === 'I' && outcome === 'exclude');
}

export type ScoreInput = {
  labelsText: string;
  predictionsText: string;
  perLabel: number;
  labelsSha256?: string;
  predictionsSha256?: string;
};

export function scoreEsci(input: ScoreInput) {
  const labelRows = parseJsonl(input.labelsText, 'labels', LabelRow);
  const predRows = parseJsonl(input.predictionsText, 'predictions', PredictionRow);

  const labelOf = new Map<string, Label>();
  for (const row of labelRows) {
    if (labelOf.has(row.id)) throw new Error('labels: duplicate id');
    labelOf.set(row.id, row.label);
  }
  const labelCounts = Object.fromEntries(LABELS.map((l) => [l, 0])) as Record<Label, number>;
  for (const label of labelOf.values()) labelCounts[label] += 1;
  for (const label of LABELS) {
    if (labelCounts[label] !== input.perLabel) {
      throw new Error(`labels: expected ${input.perLabel} rows for label ${label}, found ${labelCounts[label]}`);
    }
  }

  const bySystem = new Map<System, Map<string, Row>>(SYSTEMS.map((s) => [s, new Map()]));
  for (const row of predRows) {
    if (!labelOf.has(row.id)) throw new Error('predictions: id not present in labels');
    const rows = bySystem.get(row.system)!;
    if (rows.has(row.id)) throw new Error(`predictions: duplicate id for system ${row.system}`);
    rows.set(row.id, { outcome: row.decision ?? 'failure', costUsd: row.costUsd, latencyMs: row.latencyMs });
  }
  for (const system of SYSTEMS) {
    const size = bySystem.get(system)!.size;
    if (size !== labelOf.size) {
      throw new Error(`predictions: system ${system} has ${size} rows, expected ${labelOf.size}`);
    }
  }

  const systems: Record<string, unknown> = {};
  for (const system of SYSTEMS) {
    const rows = bySystem.get(system)!;
    const counts = Object.fromEntries(LABELS.map((l) => [l, emptyCounts()])) as Record<Label, Record<Outcome, number>>;
    const costs: number[] = [];
    const latencies: number[] = [];
    for (const [id, row] of rows) {
      counts[labelOf.get(id)!][row.outcome] += 1;
      costs.push(row.costUsd);
      latencies.push(row.latencyMs);
    }
    const eN = labelCounts.E;
    const iN = labelCounts.I;
    const abstain = (c: Record<Outcome, number>) => c.mismatch + c.investigate + c.wait;
    const eiN = eN + iN;
    const eiCounts = (l: 'E' | 'I') => ({
      correct: l === 'E' ? counts.E.keep : counts.I.exclude,
      wrongDecision: l === 'E' ? counts.E.exclude : counts.I.keep,
      abstention: abstain(counts[l]),
      error: counts[l].failure,
    });
    const perLabelOut = Object.fromEntries(
      LABELS.map((l) => [
        l,
        {
          n: labelCounts[l],
          decisions: counts[l],
          keep: proportion(counts[l].keep, labelCounts[l]),
          exclude: proportion(counts[l].exclude, labelCounts[l]),
        },
      ]),
    );
    const sum = costs.reduce((a, b) => a + b, 0);
    systems[system] = {
      perLabel: perLabelOut,
      primary: {
        eFalseExclusionRate: proportion(counts.E.exclude, eN),
        iExclusionRecall: proportion(counts.I.exclude, iN),
        strictEiAccuracy: proportion(counts.E.keep + counts.I.exclude, eiN),
      },
      eiOutcomes: { E: eiCounts('E'), I: eiCounts('I') },
      coverage: {
        eiKeep: proportion(counts.E.keep + counts.I.keep, eiN),
        eiExclude: proportion(counts.E.exclude + counts.I.exclude, eiN),
      },
      descriptive: {
        S: { n: labelCounts.S, exclusionRate: proportion(counts.S.exclude, labelCounts.S) },
        C: { n: labelCounts.C, exclusionRate: proportion(counts.C.exclude, labelCounts.C) },
      },
      cost: { rows: costs.length, totalUsd: sum, p50Usd: percentile(costs, 0.5), p95Usd: percentile(costs, 0.95) },
      latencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
    };
  }

  const paired = (base: System) => {
    const a = bySystem.get(base)!;
    const b = bySystem.get('spot')!;
    let gains = 0;
    let losses = 0;
    let bothCorrect = 0;
    let bothWrong = 0;
    let n = 0;
    for (const [id, label] of labelOf) {
      if (label !== 'E' && label !== 'I') continue;
      n += 1;
      const baseOk = isCorrect(label, a.get(id)!.outcome);
      const spotOk = isCorrect(label, b.get(id)!.outcome);
      if (spotOk && !baseOk) gains += 1;
      else if (baseOk && !spotOk) losses += 1;
      else if (baseOk) bothCorrect += 1;
      else bothWrong += 1;
    }
    return { n, gains, losses, net: gains - losses, bothCorrect, bothWrong };
  };

  return {
    reportVersion: REPORT_VERSION,
    scope: [...SCOPE_LIMITS],
    inputs: {
      labelsSha256: input.labelsSha256 ?? sha256(input.labelsText),
      predictionsSha256: input.predictionsSha256 ?? sha256(input.predictionsText),
      labelRows: labelOf.size,
      perLabel: labelCounts,
      predictionRows: predRows.length,
    },
    systems,
    paired: {
      definition: 'Strict E/I correctness on E and I rows; gains = baseline wrong and spot correct, losses = baseline correct and spot wrong.',
      rawVsSpot: paired('raw'),
      guidedVsSpot: paired('guided'),
    },
  };
}

export type CliArgs = { labels: string; predictions: string; out: string };

export function parseArgs(argv: string[]): CliArgs {
  const found: Partial<CliArgs> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!;
    const key = flag.startsWith('--') ? flag.slice(2) : '';
    if (key !== 'labels' && key !== 'predictions' && key !== 'out') throw new Error(`unknown argument ${flag}`);
    if (found[key] !== undefined) throw new Error(`${flag} given twice`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--') || value === '') throw new Error(`${flag} needs a value`);
    found[key] = value;
  }
  for (const key of ['labels', 'predictions', 'out'] as const) {
    if (found[key] === undefined) throw new Error(`--${key} is required`);
  }
  return found as CliArgs;
}

async function readUtf8(file: string) {
  const buf = await readFile(file);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    throw new Error(`${path.basename(file)} is not valid UTF-8`);
  }
  return { text, hash: sha256(buf) };
}

export async function runCli(argv: string[]): Promise<string> {
  const args = parseArgs(argv);
  const out = path.resolve(args.out);
  if (out === path.resolve(args.labels) || out === path.resolve(args.predictions)) {
    throw new Error('--out must not be an input file');
  }
  const labels = await readUtf8(args.labels);
  const predictions = await readUtf8(args.predictions);
  const report = scoreEsci({
    labelsText: labels.text,
    predictionsText: predictions.text,
    perLabel: CLI_PER_LABEL,
    labelsSha256: labels.hash,
    predictionsSha256: predictions.hash,
  });
  await mkdir(path.dirname(out), { recursive: true });
  try {
    await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('--out already exists; refusing to overwrite');
    throw error;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).then(
    (out) => console.log(`wrote ${out}`),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : 'failed');
      process.exitCode = 1;
    },
  );
}
