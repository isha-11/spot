import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs, percentile, proportion, runCli, scoreEsci, SYSTEMS } from '../eval/esci/score';

type Decision = 'exclude' | 'keep' | 'mismatch' | 'investigate' | 'wait' | null;
const jsonl = (rows: unknown[]) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

function fixture(perLabel: number, decide: (system: string, label: string, i: number) => Decision) {
  const labels: unknown[] = [];
  const preds: unknown[] = [];
  for (const label of ['E', 'S', 'C', 'I']) {
    for (let i = 0; i < perLabel; i += 1) {
      const id = `${label}-${i}`;
      labels.push({ id, label });
      for (const system of SYSTEMS) {
        preds.push({ id, system, decision: decide(system, label, i), costUsd: 0.01, latencyMs: 100 + i });
      }
    }
  }
  return { labels, preds };
}

const perfect = (_s: string, label: string): Decision => (label === 'E' ? 'keep' : label === 'I' ? 'exclude' : 'keep');
const run = (labels: unknown[], preds: unknown[], perLabel: number) =>
  scoreEsci({ labelsText: jsonl(labels), predictionsText: jsonl(preds), perLabel });

describe('esci score', () => {
  it('computes metrics, counts and pairing', () => {
    const { labels, preds } = fixture(10, (system, label, i) => {
      if (system === 'raw') return label === 'E' ? (i < 2 ? 'exclude' : 'keep') : label === 'I' ? (i < 5 ? 'exclude' : 'wait') : 'exclude';
      if (system === 'guided' && label === 'I') return i === 0 ? null : 'exclude';
      return perfect(system, label);
    });
    const r = run(labels, preds, 10) as any;
    const raw = r.systems.raw;
    expect(raw.primary.eFalseExclusionRate).toMatchObject({ k: 2, n: 10, rate: 0.2 });
    expect(raw.primary.iExclusionRecall).toMatchObject({ k: 5, n: 10 });
    expect(raw.primary.strictEiAccuracy).toMatchObject({ k: 13, n: 20 });
    expect(raw.eiOutcomes.I).toEqual({ correct: 5, wrongDecision: 0, abstention: 5, error: 0 });
    expect(raw.perLabel.S.decisions.exclude).toBe(10);
    expect(raw.descriptive.S.exclusionRate.k).toBe(10);
    expect(r.systems.guided.perLabel.I.decisions.failure).toBe(1);
    expect(r.systems.guided.eiOutcomes.I.error).toBe(1);
    expect(r.systems.spot.primary.strictEiAccuracy.rate).toBe(1);
    expect(r.paired.rawVsSpot).toEqual({ n: 20, gains: 7, losses: 0, net: 7, bothCorrect: 13, bothWrong: 0 });
    expect(r.paired.guidedVsSpot).toMatchObject({ gains: 1, losses: 0 });
    expect(r.systems.spot.cost.totalUsd).toBeCloseTo(0.4);
    expect(r.systems.spot.latencyMs).toEqual({ p50: 104, p95: 109 });
    expect(JSON.stringify(r)).not.toContain('E-0');
    const scope = r.scope.join('\n');
    expect(scope).toContain('Scoring is offline; this is not a sealed evaluation or a live advertising experiment.');
    expect(scope).not.toContain('not live inference');
    expect(scope).toContain('forced single-product shop');
    expect(scope).toContain('title only');
    expect(scope).toContain('pretraining');
    expect(r.inputs.labelsSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('scores the overlap baseline like other systems but leaves it out of pairing', () => {
    const { labels, preds } = fixture(10, (system, label, i) => {
      if (system === 'overlap') return label === 'E' ? 'keep' : label === 'I' ? (i < 3 ? 'exclude' : 'keep') : 'keep';
      return perfect(system, label);
    });
    const r = run(labels, preds, 10) as any;
    expect(Object.keys(r.systems)).toEqual(['dictionary', 'overlap', 'raw', 'guided', 'spot']);
    expect(r.systems.overlap.primary.iExclusionRecall).toMatchObject({ k: 3, n: 10 });
    expect(r.systems.overlap.primary.eFalseExclusionRate).toMatchObject({ k: 0, n: 10 });
    expect(r.systems.overlap.primary.strictEiAccuracy).toMatchObject({ k: 13, n: 20 });
    expect(r.systems.overlap.eiOutcomes.I).toEqual({ correct: 3, wrongDecision: 7, abstention: 0, error: 0 });
    expect(r.systems.overlap.cost.p50Usd).toBe(0.01);
    expect(Object.keys(r.paired).sort()).toEqual(['definition', 'guidedVsSpot', 'rawVsSpot']);
    expect(r.inputs.predictionRows).toBe(200);
  });

  it('requires overlap rows for every id', () => {
    const { labels, preds } = fixture(2, perfect);
    const without = preds.filter((p: any) => p.system !== 'overlap');
    expect(() => run(labels, without, 2)).toThrow(/overlap/);
    const dup = [...preds, preds.find((p: any) => p.system === 'overlap')!];
    expect(() => run(labels, dup, 2)).toThrow(/duplicate/);
  });

  it('wilson interval and percentile', () => {
    const p = proportion(5, 10);
    expect(p.wilson95!.lower).toBeCloseTo(0.2366, 3);
    expect(p.wilson95!.upper).toBeCloseTo(0.7634, 3);
    expect(proportion(0, 0).rate).toBeNull();
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
  });

  const base = () => fixture(2, perfect);
  const rejects = (labels: unknown[], preds: unknown[], text?: { l?: string; p?: string }) =>
    expect(() =>
      scoreEsci({ labelsText: text?.l ?? jsonl(labels), predictionsText: text?.p ?? jsonl(preds), perLabel: 2 }),
    ).toThrow();

  it('rejects invalid inputs', () => {
    const { labels, preds } = base();
    expect(() => run(labels, preds, 2)).not.toThrow();
    rejects(labels.slice(1), preds);
    rejects([...labels, { id: 'E-0', label: 'E' }], preds);
    rejects([...labels, { id: 'X', label: 'E' }], preds);
    rejects([{ id: '', label: 'E' }, ...labels.slice(1)], preds);
    rejects([{ id: 'E-0', label: 'Z' }, ...labels.slice(1)], preds);
    rejects([{ id: 'E-0', label: 'E', extra: 1 }, ...labels.slice(1)], preds);
    rejects(labels, preds.slice(1));
    rejects(labels, [...preds, preds[0]]);
    rejects(labels, [{ ...(preds[0] as object), id: 'unknown' }, ...preds.slice(1)]);
    rejects(labels, [{ ...(preds[0] as object), system: 'other' }, ...preds.slice(1)]);
    rejects(labels, [{ ...(preds[0] as object), decision: 'maybe' }, ...preds.slice(1)]);
    rejects(labels, [{ ...(preds[0] as object), extra: 1 }, ...preds.slice(1)]);
    rejects(labels, [{ ...(preds[0] as object), costUsd: -1 }, ...preds.slice(1)]);
    rejects(labels, [], { p: '' });
    rejects(labels, [], { p: `${JSON.stringify(preds[0])}\n\n${jsonl(preds.slice(1))}` });
    rejects(labels, [], { p: jsonl(preds).replace('"costUsd":0.01', '"costUsd":1e999') });
    rejects(labels, [], { p: jsonl(preds).replace('"latencyMs":100', '"latencyMs":null') });
    rejects(labels, [], { p: jsonl(preds).replace('"decision":"keep"', '"decision":undefined') });
    const { labels: l3 } = fixture(3, perfect);
    rejects(l3, fixture(3, perfect).preds);
  });

  it('errors never leak ids', () => {
    const { labels, preds } = base();
    const bad = [{ ...(preds[0] as object), id: 'SECRET-ID' }, ...preds.slice(1)];
    expect(() => run(labels, bad, 2)).toThrow(/^(?!.*SECRET-ID)/);
  });

  it('parses cli args strictly', () => {
    expect(parseArgs(['--labels', 'a', '--predictions', 'b', '--out', 'c'])).toEqual({ labels: 'a', predictions: 'b', out: 'c' });
    expect(() => parseArgs(['--labels', 'a', '--predictions', 'b'])).toThrow();
    expect(() => parseArgs(['--labels', 'a', '--labels', 'a', '--predictions', 'b', '--out', 'c'])).toThrow();
    expect(() => parseArgs(['--labels', 'a', '--predictions', 'b', '--out', 'c', '--x', 'y'])).toThrow();
  });

  it('cli requires 125 per label and never overwrites', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'esci-'));
    const small = fixture(2, perfect);
    const lp = path.join(dir, 'l.jsonl');
    const pp = path.join(dir, 'p.jsonl');
    const out = path.join(dir, 'r.json');
    await writeFile(lp, jsonl(small.labels));
    await writeFile(pp, jsonl(small.preds));
    await expect(runCli(['--labels', lp, '--predictions', pp, '--out', out])).rejects.toThrow(/125/);

    const full = fixture(125, perfect);
    await writeFile(lp, jsonl(full.labels));
    await writeFile(pp, jsonl(full.preds));
    await runCli(['--labels', lp, '--predictions', pp, '--out', out]);
    const report = JSON.parse(await readFile(out, 'utf8'));
    expect(report.inputs.labelRows).toBe(500);
    expect(report.systems.spot.primary.strictEiAccuracy).toMatchObject({ k: 250, n: 250 });
    await expect(runCli(['--labels', lp, '--predictions', pp, '--out', out])).rejects.toThrow(/overwrite/);
    await expect(runCli(['--labels', lp, '--predictions', pp, '--out', lp])).rejects.toThrow();
  });
});
