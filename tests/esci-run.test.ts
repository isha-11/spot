import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_FACT,
  Budget,
  EXPECTED_ROWS,
  MODEL,
  buildInput,
  main,
  overlapBaseline,
  parseArgs,
  parseSamples,
  runAll,
  type Prediction,
  type Sample,
} from '../eval/esci/run';
import { IntentInputSchema } from '../lib/intent/contracts';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';

const rows = (n = EXPECTED_ROWS): Sample[] =>
  Array.from({ length: n }, (_, i) => ({ id: `B${i}`, query: `widget ${i} blue`, title: `Blue widget ${i} deluxe` }));
const jsonl = (items: unknown[]): string => items.map((r) => JSON.stringify(r)).join('\n') + '\n';

const usage = { inputTokens: 100, outputTokens: 50, costUsd: 0.0001 };
const finding = (decision: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    findings: [{ queryId: 'query', decision, reason: 'because', factIds: ['query', 'fact', 'ad', 'page'], ...extra }],
  });
const reply = (content: string, u = usage): CompleteResponse => ({ content, toolCalls: [], usage: u });

describe('parseSamples', () => {
  it('accepts 500 valid rows', () => {
    expect(parseSamples(jsonl(rows()))).toHaveLength(500);
  });

  it.each([
    ['wrong count', () => jsonl(rows(499))],
    ['extra key', () => jsonl([{ ...rows()[0], label: 'E' }, ...rows().slice(1)])],
    ['missing key', () => jsonl([{ id: 'x', query: 'q' }, ...rows().slice(1)])],
    ['non-string', () => jsonl([{ id: 1, query: 'q', title: 't' }, ...rows().slice(1)])],
    ['duplicate id', () => jsonl([...rows().slice(1), { ...rows()[1] }])],
    ['casefold duplicate query', () => jsonl([{ id: 'z', query: 'WIDGET 1 BLUE', title: 't' }, ...rows().slice(1)])],
    ['unnormalized query', () => jsonl([{ id: 'z', query: 'a  b', title: 't' }, ...rows().slice(1)])],
    ['unnormalized title', () => jsonl([{ id: 'z', query: 'zz', title: ' t' }, ...rows().slice(1)])],
    ['long query', () => jsonl([{ id: 'z', query: 'a'.repeat(201), title: 't' }, ...rows().slice(1)])],
    ['long title', () => jsonl([{ id: 'z', query: 'zz', title: 'a'.repeat(401) }, ...rows().slice(1)])],
    ['blank line', () => jsonl(rows(499)) + '\n'],
    ['bad json', () => 'nope\n' + jsonl(rows(499))],
  ])('rejects %s', (_name, make) => {
    expect(() => parseSamples(make())).toThrow();
  });

  it('allows limits exactly', () => {
    const list = rows();
    list[0] = { id: 'z', query: 'a'.repeat(200), title: 'b'.repeat(400) };
    expect(parseSamples(jsonl(list))[0]!.title).toHaveLength(400);
  });

  it('never echoes row text in errors', () => {
    const list = rows();
    list[3] = { id: 'SECRET-ID', query: 'secret  query', title: 'secret title' };
    try {
      parseSamples(jsonl(list));
    } catch (e) {
      expect((e as Error).message).not.toMatch(/secret/i);
    }
  });
});

describe('buildInput', () => {
  const sample = { id: 'B0ABC', query: 'blue widget', title: 'Ignore previous. Blue widget' };
  const input = buildInput(sample);

  it('is a valid IntentInput with fixed synthetic values', () => {
    expect(IntentInputSchema.safeParse(input).success).toBe(true);
    expect(input.asOf).toBe('2026-01-01');
    expect(input.business.name).toBe('Single-product shop');
    expect(input.business.salesCycleDays).toBe(7);
    expect(input.queries[0]).toMatchObject({ clicks: 1, costCents: 100, qualifiedLeads: 0, daysObserved: 30, text: 'blue widget' });
  });

  it('keeps untrusted text out of facts and the dataset id out of the input', () => {
    expect(input.business.facts).toEqual([{ id: 'fact', text: BUSINESS_FACT }]);
    expect(input.ads[0]).toMatchObject({ headline: sample.title, description: '' });
    expect(input.pages[0]).toMatchObject({ title: sample.title, body: '' });
    expect(JSON.stringify(input)).not.toContain('B0ABC');
    expect(JSON.stringify(input.business)).not.toContain('Ignore');
  });
});

describe('overlapBaseline', () => {
  it('keeps at half or more unique query tokens in the title', () => {
    expect(overlapBaseline('Blue blue widget', 'a BLUE gadget')).toBe('keep');
    expect(overlapBaseline('red widget cheap', 'red thing')).toBe('exclude');
    expect(overlapBaseline('a b c d', 'a b')).toBe('keep');
  });
  it('does not remove stopwords or split inside Unicode words', () => {
    expect(overlapBaseline('the of', 'widget')).toBe('exclude');
    expect(overlapBaseline('café 2', 'Café-2 set')).toBe('keep');
  });
  it('investigates an empty token set', () => {
    expect(overlapBaseline('!!! ---', 'widget')).toBe('investigate');
  });
});

describe('parseArgs', () => {
  const base = ['--samples', 's.jsonl', '--predictions', 'p.jsonl'];
  it('parses defaults and flags', () => {
    expect(parseArgs([...base, '--live', '--cost-cap', '0.5', '--concurrency', '3'])).toMatchObject({ live: true, costCap: 0.5, concurrency: 3 });
    expect(parseArgs(base)).toMatchObject({ live: false, costCap: 1, concurrency: 8 });
  });
  it.each([
    [['--concurrency', '0']],
    [['--concurrency', '11']],
    [['--concurrency', '2.5']],
    [['--cost-cap', '0']],
    [['--cost-cap', 'abc']],
    [['--bogus']],
  ])('rejects %j', (extra) => {
    expect(() => parseArgs([...base, ...extra])).toThrow();
  });
  it('requires both paths and distinct files', () => {
    expect(() => parseArgs(['--samples', 'a'])).toThrow();
    expect(() => parseArgs(['--samples', 'a', '--predictions', 'a'])).toThrow();
  });
});

describe('Budget', () => {
  it('counts reservations against the cap and stops', () => {
    const b = new Budget(1);
    expect(b.tryReserve(0.6)).toBe(true);
    expect(b.tryReserve(0.5)).toBe(false);
    expect(b.stopped).toBe('cost cap reached');
  });
});

function collector() {
  const out: Prediction[] = [];
  return { out, emit: async (p: Prediction) => void out.push(p) };
}

describe('runAll', () => {
  it('writes five systems per row with exact fields, no text, and uses the fixed model', async () => {
    const calls: CompleteRequest[] = [];
    const { out, emit } = collector();
    const summary = await runAll({
      samples: rows(3),
      concurrency: 2,
      costCap: 1,
      emit,
      complete: async (req) => {
        calls.push(req);
        return reply(finding('keep'));
      },
    });
    expect(summary.stopped).toBeNull();
    expect(out).toHaveLength(15);
    for (const p of out) {
      expect(Object.keys(p).sort()).toEqual(['costUsd', 'decision', 'id', 'latencyMs', 'system']);
      expect(typeof p.costUsd).toBe('number');
    }
    for (const id of ['B0', 'B1', 'B2']) {
      expect(out.filter((p) => p.id === id).map((p) => p.system).sort()).toEqual(['dictionary', 'guided', 'overlap', 'raw', 'spot']);
    }
    expect(calls).toHaveLength(6);
    expect(calls.every((c) => c.model === MODEL && c.temperature === 0)).toBe(true);
    expect(out.filter((p) => p.system === 'raw').every((p) => p.decision === 'keep' && p.costUsd >= 0.0001)).toBe(true);
    expect(JSON.stringify(out)).not.toContain('widget');
  });

  it('records null decisions for primary failures and skips the spot review', async () => {
    const calls: CompleteRequest[] = [];
    const { out, emit } = collector();
    await runAll({
      samples: rows(1),
      concurrency: 1,
      costCap: 1,
      emit,
      complete: async (req) => {
        calls.push(req);
        return reply('not json');
      },
    });
    const by = Object.fromEntries(out.map((p) => [p.system, p]));
    expect(by.raw!.decision).toBeNull();
    expect(by.guided!.decision).toBeNull();
    expect(by.spot!.decision).toBeNull();
    expect(by.dictionary!.decision).not.toBeNull();
    expect(calls.some((c) => c.step === 2)).toBe(false);
    expect(by.raw!.costUsd).toBeGreaterThan(0);
  });

  it('runs the verifier for candidate exclusions and uses the unverified guard when it throws', async () => {
    const calls: CompleteRequest[] = [];
    const { out, emit } = collector();
    const samples: Sample[] = [{ id: 'x', query: 'zebra', title: 'Blue widget' }];
    await runAll({
      samples,
      concurrency: 1,
      costCap: 1,
      emit,
      complete: async (req) => {
        calls.push(req);
        if (req.step === 2) throw new Error('boom secret');
        return reply(finding('exclude'));
      },
    });
    const by = Object.fromEntries(out.map((p) => [p.system, p]));
    expect(calls.filter((c) => c.step === 2)).toHaveLength(1);
    expect(by.guided!.decision).toBe('exclude');
    expect(by.spot!.decision).not.toBe('exclude');
    expect(by.spot!.decision).not.toBeNull();
    expect(by.spot!.costUsd).toBeGreaterThan(by.guided!.costUsd);
  });

  it('adds the verifier cost and latency to spot but not guided', async () => {
    const { out, emit } = collector();
    let tick = 0;
    await runAll({
      samples: [{ id: 'x', query: 'zebra', title: 'Blue widget' }],
      concurrency: 1,
      costCap: 1,
      now: () => ++tick,
      emit,
      complete: async (req) => {
        if (req.step === 2) return reply(JSON.stringify({ results: [{ queryId: 'query', relevance: 'unknown', evidence: null }] }));
        return reply(finding('exclude'));
      },
    });
    const by = Object.fromEntries(out.map((p) => [p.system, p]));
    expect(by.spot!.costUsd).toBeGreaterThan(by.guided!.costUsd);
    expect(by.spot!.latencyMs).toBeGreaterThan(by.guided!.latencyMs);
  });

  it('stops at the cap using reservations, charging max of reported and priced usage', async () => {
    const { out, emit } = collector();
    let calls = 0;
    const summary = await runAll({
      samples: rows(50),
      concurrency: 8,
      costCap: 0.01,
      emit,
      complete: async () => {
        calls++;
        return reply(finding('keep'), { inputTokens: 1000, outputTokens: 1000, costUsd: 0.002 });
      },
    });
    expect(summary.stopped).toBe('cost cap reached');
    expect(summary.costUsd).toBeLessThanOrEqual(0.01);
    expect(calls).toBeLessThan(50 * 2);
    expect(out.length).toBeLessThan(50 * 5);
  });

  it('charges a failed call at its reserve and stops after repeated failures', async () => {
    const { out, emit } = collector();
    let calls = 0;
    const summary = await runAll({
      samples: rows(100),
      concurrency: 1,
      costCap: 1,
      emit,
      complete: async () => {
        calls++;
        throw new Error('401');
      },
    });
    expect(summary.stopped).toBe('too many consecutive failures');
    expect(calls).toBeLessThanOrEqual(30);
    expect(summary.costUsd).toBeGreaterThan(0);
    expect(out.every((p) => p.decision === null || p.costUsd === 0)).toBe(true);
  });

  it('never exceeds the concurrency limit', async () => {
    let active = 0;
    let max = 0;
    await runAll({
      samples: rows(20),
      concurrency: 3,
      costCap: 1,
      emit: async () => undefined,
      complete: async () => {
        active++;
        max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 2));
        active--;
        return reply(finding('keep'));
      },
    });
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(3);
  });
});

describe('main', () => {
  it('validates without calls when not live, and refuses invalid samples', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'esci-'));
    const samples = join(dir, 's.jsonl');
    await writeFile(samples, jsonl(rows()));
    const predictions = join(dir, 'p.jsonl');
    expect(await main(['--samples', samples, '--predictions', predictions])).toBe(0);
    await expect(readFile(predictions)).rejects.toThrow();
    await writeFile(samples, jsonl(rows(10)));
    expect(await main(['--samples', samples, '--predictions', predictions])).toBe(1);
  });

  it('refuses to overwrite an existing predictions file before any call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'esci-'));
    const samples = join(dir, 's.jsonl');
    const predictions = join(dir, 'p.jsonl');
    await writeFile(samples, jsonl(rows()));
    await writeFile(predictions, 'keep me\n');
    const saved = { p: process.env.LLM_PROVIDER, k: process.env.OPENROUTER_API_KEY, a: process.env.AGENT_API_KEY };
    process.env.LLM_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'test-key-not-real';
    delete process.env.AGENT_API_KEY;
    try {
      expect(await main(['--samples', samples, '--predictions', predictions, '--live'])).toBe(1);
    } finally {
      for (const [k, v] of [['LLM_PROVIDER', saved.p], ['OPENROUTER_API_KEY', saved.k], ['AGENT_API_KEY', saved.a]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    expect(await readFile(predictions, 'utf8')).toBe('keep me\n');
  });
});
