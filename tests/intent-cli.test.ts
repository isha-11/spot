import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEV_IDS,
  SEALED_IDS,
  UsageError,
  loadCases,
  parseArgs,
  runIntentEval,
  type CliOptions,
} from '../eval/intent/cli';
import type { Decision, Finding, IntentCase } from '../lib/intent/contracts';
import { summarizeIntent, type IntentRun } from '../eval/intent/score';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';

const CASES = join(__dirname, '..', 'eval', 'intent', 'cases');
const MODEL = 'openai/gpt-4o-mini';

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'intent-cli-'));
}

function devOnlyDir(): string {
  const d = tmp();
  for (const id of DEV_IDS) copyFileSync(join(CASES, `${id}.json`), join(d, `${id}.json`));
  return d;
}

function opts(over: Partial<CliOptions> = {}): CliOptions {
  const results = tmp();
  return {
    suite: 'dev', live: false, runs: 1, model: null, costCapUsd: 1, out: join(results, 'out.json'),
    traceDir: null, casesDir: devOnlyDir(), resultsDir: results, confirmSealedOnce: false, ...over,
  };
}

type Mock = { calls: CompleteRequest[]; fn: (r: CompleteRequest) => Promise<CompleteResponse> };

/** Excludes every query, citing the query and the first business fact. */
function excludeAll(usage = { inputTokens: 1000, outputTokens: 500, costUsd: 0.001 }): Mock {
  const calls: CompleteRequest[] = [];
  return {
    calls,
    fn: async (req) => {
      calls.push(req);
      const payload = JSON.parse(String(req.messages[1].content)) as {
        trusted: { business: { facts: Array<{ id: string }> } };
        untrusted: { queries: Array<{ id: string; adId: string; pageId: string }> };
      };
      const fact = payload.trusted.business.facts[0]?.id;
      const findings = payload.untrusted.queries.map((q) => ({
        queryId: q.id,
        decision: 'exclude',
        reason: 'Not something the business offers.',
        factIds: [q.id, ...(fact ? [fact] : []), q.adId, q.pageId],
      }));
      return { content: JSON.stringify({ findings }), toolCalls: [], usage };
    },
  };
}

describe('split', () => {
  it('has 20 dev and 14 sealed ids, disjoint, matching the case files', () => {
    expect(DEV_IDS).toHaveLength(20);
    expect(SEALED_IDS).toHaveLength(14);
    expect(DEV_IDS.filter((x) => (SEALED_IDS as readonly string[]).includes(x))).toEqual([]);
    const files = readdirSync(CASES).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
    expect([...DEV_IDS, ...SEALED_IDS].sort()).toEqual(files);
  });

  it('keeps pairs together', () => {
    const pairOf = new Map<string, string | undefined>();
    for (const id of [...DEV_IDS, ...SEALED_IDS]) {
      pairOf.set(id, (JSON.parse(readFileSync(join(CASES, `${id}.json`), 'utf8')) as { pairId?: string }).pairId);
    }
    const side = (id: string) => ((SEALED_IDS as readonly string[]).includes(id) ? 'sealed' : 'dev');
    const bySide = new Map<string, Set<string>>();
    for (const [id, p] of pairOf) if (p) bySide.set(p, (bySide.get(p) ?? new Set()).add(side(id)));
    for (const sides of bySide.values()) expect(sides.size).toBe(1);
  });

  it('dev loading works from a directory that holds no sealed files', () => {
    const dir = devOnlyDir();
    expect(readdirSync(dir)).toHaveLength(20);
    expect(loadCases('dev', dir).cases.map((c) => c.id).sort()).toEqual([...DEV_IDS].sort());
  });
});

describe('parseArgs', () => {
  it('defaults to offline dev', () => {
    expect(parseArgs([])).toMatchObject({ suite: 'dev', live: false, runs: 1, costCapUsd: 1 });
  });
  it('validates flags', () => {
    expect(() => parseArgs(['--runs', '0'])).toThrow(UsageError);
    expect(() => parseArgs(['--runs', 'x'])).toThrow(UsageError);
    expect(() => parseArgs(['--cost-cap', '-1'])).toThrow(UsageError);
    expect(() => parseArgs(['--model'])).toThrow(UsageError);
    expect(() => parseArgs(['--bogus'])).toThrow(UsageError);
    expect(parseArgs(['--live', '--runs', '3', '--model', MODEL, '--cost-cap', '0.5'])).toMatchObject({
      live: true, runs: 3, model: MODEL, costCapUsd: 0.5,
    });
  });
  it('gates sealed behind live, the confirm flag and a single run', () => {
    expect(() => parseArgs(['--suite', 'sealed'])).toThrow(/--live/);
    expect(() => parseArgs(['--suite', 'sealed', '--live'])).toThrow(/confirm-sealed-once/);
    expect(() => parseArgs(['--suite', 'sealed', '--live', '--confirm-sealed-once', '--runs', '2'])).toThrow(/exactly once/);
    expect(parseArgs(['--suite', 'sealed', '--live', '--confirm-sealed-once']).suite).toBe('sealed');
  });
});

describe('offline dev run', () => {
  it('scores both baselines with raw equal to final, deterministically, with no model call', async () => {
    const o = opts();
    const a = await runIntentEval(o, { complete: async () => { throw new Error('no model calls offline'); } });
    expect(Object.keys(a.summary.systems).sort()).toEqual(['dictionary', 'threshold']);
    for (const s of Object.values(a.summary.systems)) {
      expect(s.raw).toEqual(s.final);
      expect(s.telemetry.totalCostUsd).toBe(0);
      expect(s.final.coverage).toBe(1);
    }
    expect(a.generatedAt).toBeNull();
    expect(a.command).toBe('npx tsx eval/intent/cli.ts');
    const b = await runIntentEval({ ...o, out: join(o.resultsDir, 'b.json') });
    expect(JSON.parse(readFileSync(o.out!, 'utf8'))).toEqual(JSON.parse(readFileSync(join(o.resultsDir, 'b.json'), 'utf8')));
    expect(b.summary).toEqual(a.summary);
  });

  it('report carries decisions, never reasons or why text', async () => {
    const r = await runIntentEval(opts());
    const text = JSON.stringify(r);
    expect(text).not.toContain('"why"');
    expect(text).not.toContain('"reason"');
    expect(r.cases).toHaveLength(20);
  });
});

describe('live run with a mocked provider', () => {
  it('sends only input, never labels, and splits raw from final for spot', async () => {
    const m = excludeAll();
    const o = opts({ live: true, model: MODEL, traceDir: join(tmp(), 'tr') });
    const r = await runIntentEval(o, { complete: m.fn, clock: () => '2026-01-01T00:00:00.000Z' });
    expect(m.calls.filter((c) => c.step !== 2)).toHaveLength(40);
    const forbidden = ['"expected"', '"why"', '"category"', '"pairId"'];
    for (const call of m.calls) for (const msg of call.messages) for (const f of forbidden) expect(msg.content).not.toContain(f);

    const raw = r.summary.systems['llm-raw'];
    const spot = r.summary.systems.spot;
    expect(raw.raw).toEqual(raw.final);
    expect(spot.raw.harmfulExclusions.count).toBeGreaterThan(0);
    expect(spot.final.harmfulExclusions.count).toBeLessThan(spot.raw.harmfulExclusions.count);
    expect(spot.final.coverage).toBe(1);
    expect(spot.delta.preventedHarmfulExclusions).toBeGreaterThan(0);
    expect(r.model).toBe(MODEL);
    expect(r.spend.spentUsd).toBeGreaterThan(0);
    expect(spot.telemetry.totalCostUsd).toBeGreaterThan(0);

    const traces = readdirSync(o.traceDir!);
    expect(traces).toContain('spot-c001-r0.json');
    expect(JSON.parse(readFileSync(join(o.traceDir!, 'spot-c001-r0.json'), 'utf8')).request.messages).toHaveLength(2);
  });

  it('supports repeated runs', async () => {
    const m = excludeAll({ inputTokens: 10, outputTokens: 10, costUsd: 0 });
    const r = await runIntentEval(opts({ live: true, model: MODEL, runs: 2 }), { complete: m.fn });
    expect(r.summary.systems.spot.runIndexes).toEqual([0, 1]);
    expect(r.summary.systems.threshold.runIndexes).toEqual([0]);
    expect(m.calls.filter((c) => c.step !== 2)).toHaveLength(80);
  });

  it('refuses unknown model prices before any call', async () => {
    const m = excludeAll();
    await expect(runIntentEval(opts({ live: true, model: 'nobody/unpriced' }), { complete: m.fn })).rejects.toThrow(/no known price/);
    expect(m.calls).toHaveLength(0);
  });

  it('stops at the cost cap and fails the remaining slots closed', async () => {
    const m = excludeAll({ inputTokens: 100_000, outputTokens: 50_000, costUsd: 0 });
    const r = await runIntentEval(opts({ live: true, model: MODEL, costCapUsd: 0.05 }), { complete: m.fn });
    expect(r.spend.capHit).toBe(true);
    expect(r.spend.spentUsd).toBeLessThanOrEqual(0.05);
    expect(m.calls.length).toBeLessThan(40);
    expect(r.summary.systems.spot.final.coverage).toBeLessThan(1);
    expect(r.summary.systems.spot.final.failedRuns).toBeGreaterThan(0);
  });

  it('records provider failures as failed runs', async () => {
    const r = await runIntentEval(opts({ live: true, model: MODEL }), {
      complete: async () => { throw new Error('boom'); },
    });
    expect(r.summary.systems['llm-raw'].final.coverage).toBe(0);
    expect(r.summary.systems.spot.final.scoredRuns).toBe(0);
  });
});

describe('sealed gate', () => {
  function sealedDir(): string {
    const d = tmp();
    const src = JSON.parse(readFileSync(join(CASES, 'c001.json'), 'utf8')) as IntentCase;
    for (const id of SEALED_IDS) {
      const { pairId: _p, ...rest } = src;
      writeFileSync(join(d, `${id}.json`), JSON.stringify({ ...rest, id }));
    }
    return d;
  }

  it('runs once, writes a lock first, and writes no per-query content', async () => {
    const m = excludeAll();
    const results = tmp();
    const o = opts({ suite: 'sealed', live: true, model: MODEL, confirmSealedOnce: true, casesDir: sealedDir(), resultsDir: results, out: null });
    const r = await runIntentEval(o, { complete: m.fn });
    expect(r.cases).toBeNull();
    expect(r.caseCount).toBe(14);
    expect(existsSync(join(results, 'sealed.lock.json'))).toBe(true);
    expect(existsSync(join(results, 'sealed.json'))).toBe(true);
    await expect(runIntentEval(o, { complete: m.fn })).rejects.toThrow(/already been run/);
  });

  it('a lock alone blocks a rerun even if the run crashed', async () => {
    const results = tmp();
    mkdirSync(results, { recursive: true });
    writeFileSync(join(results, 'sealed.lock.json'), '{}');
    const m = excludeAll();
    await expect(
      runIntentEval(opts({ suite: 'sealed', live: true, model: MODEL, confirmSealedOnce: true, casesDir: sealedDir(), resultsDir: results, out: null }), { complete: m.fn }),
    ).rejects.toThrow(/already been run/);
    expect(m.calls).toHaveLength(0);
  });
});

describe('scorer delta ignores invalid finals', () => {
  const c: IntentCase = {
    id: 'A',
    category: 'context',
    input: {
      business: { id: 'b', version: 1, name: 'Acme', salesCycleDays: 30, facts: [{ id: 'f1', text: 'fact' }] },
      asOf: '2026-01-31',
      queries: [{ id: 'q1', text: 'good thing', adGroupId: 'g', adId: 'a1', clicks: 5, costCents: 400, qualifiedLeads: 3, daysObserved: 20 }],
      ads: [{ id: 'a1', headline: 'h', description: 'd', pageId: 'pg1' }],
      pages: [{ id: 'pg1', title: 't', body: 'b' }],
    },
    expected: [{ queryId: 'q1', decision: 'keep', why: 'w' }],
  };
  const f = (decision: Decision): Finding[] => [{ queryId: 'q1', decision, reason: 'r', factIds: ['f1'] }];
  const base: IntentRun = { caseId: 'A', system: 's', runIndex: 0, raw: f('exclude'), final: f('keep'), costUsd: 0, latencyMs: 1 };

  it('credits a valid final that avoids the loss', () => {
    const d = summarizeIntent([c], [base]).systems.s.delta;
    expect(d).toMatchObject({ preventedHarmfulExclusions: 1, preventedLostLeads: 3, preventedLostCostCents: 400 });
  });

  it('gives no credit when the final is empty, malformed or errored', () => {
    for (const bad of [{ final: [] }, { final: [{ queryId: 'q1' }] as unknown as Finding[] }, { error: 'x' }, { latencyMs: -1 }]) {
      const d = summarizeIntent([c], [{ ...base, ...bad }]).systems.s.delta;
      expect(d.preventedHarmfulExclusions).toBe(0);
      expect(d.preventedLostLeads).toBe(0);
      expect(d.preventedLostCostCents).toBe(0);
    }
  });

  it('gives no credit when the raw view is invalid either', () => {
    const d = summarizeIntent([c], [{ ...base, raw: [] }]).systems.s.delta;
    expect(d.preventedLostLeads).toBe(0);
  });
});
