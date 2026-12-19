import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query, withTransaction } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { newTurnId } from '../lib/ids';
import type { Finding, IntentInput } from '../lib/intent/contracts';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { insertAudit, loadAudit } from '../lib/intent/store';
import type { CompleteRequest, CompleteResponse } from '../lib/llm';
import { MockAdsClient } from '../lib/mock-ads-client';
import { claimNextTurn, processTurn } from '../worker/runner';
import { dbAvailable, TEST_DATABASE_URL, withDatabase } from './helpers/db';

const WORKER = 'worker-intent-test';
const USAGE = { inputTokens: 120, outputTokens: 30, costUsd: 0.01 };

describe.runIf(dbAvailable)('intent runner', () => {
  let input: IntentInput;
  let zero: IntentInput['queries'][number];
  let lead: IntentInput['queries'][number];
  let fact: string;

  const dbName = `spot_intent_runner_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
  const savedUrl = process.env.DATABASE_URL;

  const decide = (pick: (q: IntentInput['queries'][number]) => Finding['decision']): Finding[] =>
    input.queries.map((q) => {
      const decision = pick(q);
      return {
        queryId: q.id,
        decision,
        reason: 'because of the stated business',
        factIds: decision === 'exclude' ? [q.id, fact] : [],
        ...(decision === 'investigate' ? { question: 'what is missing?' } : {}),
      };
    });
  const respond = (findings: unknown, usage = USAGE): CompleteResponse => ({
    content: JSON.stringify({ findings }),
    toolCalls: [],
    usage,
  });
  const excludeZero = () => decide((q) => (q.id === zero.id ? 'exclude' : 'keep'));

  async function claimed(inp: IntentInput = input): Promise<{ id: string; turn: Awaited<ReturnType<typeof claimNextTurn>> }> {
    const id = newTurnId();
    await query(
      `INSERT INTO turns (id, account_id, status, agent_version, model) VALUES ($1, 'acct_intent', 'queued', 'v1', 'deepseek/deepseek-v4.1-flash')`,
      [id],
    );
    await withTransaction((c) => insertAudit(c, id, inp, [], 'fp'));
    const turn = await claimNextTurn({ workerId: WORKER });
    expect(turn?.id).toBe(id);
    return { id, turn };
  }

  const run = (
    turn: NonNullable<Awaited<ReturnType<typeof claimNextTurn>>>,
    complete: (r: CompleteRequest) => Promise<CompleteResponse>,
    extra: Record<string, unknown> = {},
  ) => processTurn(turn, { workerId: WORKER, mockAds: new MockAdsClient(), complete, logger: () => {}, ...extra });

  const turnRow = async (id: string) =>
    (await query('SELECT * FROM turns WHERE id = $1', [id])).rows[0];
  const proposals = async (id: string) =>
    (await query('SELECT * FROM proposals WHERE turn_id = $1', [id])).rows;

  beforeAll(async () => {
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
    await runMigrations();
    input = showcaseInput();
    const supported = showcaseFindings().find((f) => f.decision === 'exclude')!;
    zero = input.queries.find((q) => q.id === supported.queryId)!;
    lead = input.queries.find((q) => q.qualifiedLeads > 0)!;
    fact = supported.factIds.find((id) => input.business.facts.some((x) => x.id === id))!;
  });

  afterAll(async () => {
    await closeDb();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it('completes an audit turn: proposal, events, usage, status, spot prompt and model', async () => {
    const { id, turn } = await claimed();
    const requests: CompleteRequest[] = [];
    const result = await run(turn!, async (r) => {
      requests.push(r);
      return respond(excludeZero());
    });
    expect(result.status).toBe('completed');
    expect(result.proposals).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.model).toBe('deepseek/deepseek-v4.1-flash');
    expect(requests[0]!.messages[0]!.content).toContain('You audit the search queries');

    const row = await turnRow(id);
    expect(row.status).toBe('completed');
    expect(row.lease_expires_at).toBeNull();
    expect(row.completed_at).not.toBeNull();
    expect(row.tokens_in).toBe(120);
    expect(row.tokens_out).toBe(30);
    expect(Number(row.cost_usd)).toBeCloseTo(0.01, 4);

    const props = await proposals(id);
    expect(props).toHaveLength(1);
    expect(props[0].intent_query_id).toBe(zero.id);
    expect(props[0].id).toBe(result.proposals![0]);

    const types = (await readEvents(id)).map((e) => e.type);
    expect(types).toEqual([
      'turn.started',
      'model.request',
      'model.response',
      'proposal.created',
      'turn.completed',
    ]);
    const stored = await loadAudit(id);
    expect(stored!.findings).toHaveLength(input.queries.length);
    expect(stored!.raw).toHaveLength(input.queries.length);
  });

  it('replay of a finished turn does no new work', async () => {
    const { id, turn } = await claimed();
    await run(turn!, async () => respond(excludeZero()));
    const again = await run(turn!, async () => {
      throw new Error('must not be called');
    });
    expect(again.status).toBe('completed');
    expect(await proposals(id)).toHaveLength(1);
    expect((await readEvents(id)).filter((e) => e.type === 'model.response')).toHaveLength(1);
  });

  it('reuses a recorded model response after a crash instead of calling the model again', async () => {
    const { id, turn } = await claimed();
    await appendEvent(id, 'model.request', { step: 1 });
    await appendEvent(id, 'model.response', {
      step: 1,
      content: JSON.stringify({ findings: excludeZero() }),
      toolCalls: [],
      usage: USAGE,
    });
    await query('UPDATE turns SET cost_usd = 0.01, tokens_in = 120, tokens_out = 30 WHERE id = $1', [id]);
    let calls = 0;
    const result = await run(turn!, async () => {
      calls++;
      return respond([]);
    });
    expect(calls).toBe(0);
    expect(result.status).toBe('completed');
    expect(await proposals(id)).toHaveLength(1);
    const row = await turnRow(id);
    expect(row.tokens_in).toBe(120);
    expect((await readEvents(id)).filter((e) => e.type === 'model.response')).toHaveLength(1);
  });

  it('does not reuse a recorded step 2 response for step 1, and records tool calls', async () => {
    const { id, turn } = await claimed();
    await appendEvent(id, 'model.response', {
      step: 2,
      content: JSON.stringify({ findings: excludeZero() }),
      toolCalls: [],
      usage: USAGE,
    });
    let calls = 0;
    const result = await run(turn!, async () => {
      calls++;
      return respond(excludeZero());
    });
    expect(calls).toBe(1);
    expect(result.status).toBe('completed');
    const responses = (await readEvents(id)).filter((e) => e.type === 'model.response');
    expect(responses.map((e) => e.payload.step)).toEqual([2, 1]);
  });

  it('replays recorded tool calls and rejects them instead of accepting the content', async () => {
    const { id, turn } = await claimed();
    await appendEvent(id, 'model.response', {
      content: JSON.stringify({ findings: excludeZero() }),
      toolCalls: [{ id: 't', name: 'x', args: {} }],
      usage: USAGE,
    });
    let calls = 0;
    const result = await run(turn!, async () => {
      calls++;
      return respond([]);
    });
    expect(calls).toBe(0);
    expect(result).toMatchObject({ status: 'failed', error: 'unexpected tool calls' });
  });

  it('records sanitized usage and the actual tool calls of a paid response', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () => ({
      content: 'x',
      toolCalls: [{ id: 't', name: 'x', args: {} }],
      usage: { inputTokens: 5, outputTokens: -3, costUsd: Number.NaN },
    }));
    expect(result).toMatchObject({ status: 'failed', error: 'unexpected tool calls' });
    const ev = (await readEvents(id)).find((e) => e.type === 'model.response')!;
    expect(ev.payload.toolCalls).toHaveLength(1);
    expect(ev.payload.usage).toEqual({ inputTokens: 5, outputTokens: 0, costUsd: 0 });
    expect((await turnRow(id)).tokens_in).toBe(5);
  });

  it('downgrades unsafe exclusions via the guard and creates no proposal', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () =>
      respond(decide((q) => (q.id === lead.id ? 'exclude' : 'keep'))),
    );
    expect(result.status).toBe('completed');
    expect(result.proposals).toEqual([]);
    expect(await proposals(id)).toHaveLength(0);
    const stored = await loadAudit(id);
    expect(stored!.blocked!.map((b) => b.queryId)).toEqual([lead.id]);
    expect(stored!.findings!.find((f) => f.queryId === lead.id)!.decision).toBe('investigate');
    expect(stored!.raw!.find((f) => f.queryId === lead.id)!.decision).toBe('exclude');
  });

  it('fails on malformed output but still records usage; nothing fabricated', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () => ({
      content: 'not json',
      toolCalls: [],
      usage: USAGE,
    }));
    expect(result).toMatchObject({ status: 'failed', error: 'response is not valid JSON' });
    const row = await turnRow(id);
    expect(row.status).toBe('failed');
    expect(row.tokens_in).toBe(120);
    expect(await proposals(id)).toHaveLength(0);
    expect((await loadAudit(id))!.findings).toBeNull();
    const events = await readEvents(id);
    expect(events.at(-1)).toMatchObject({ type: 'turn.failed' });
  });

  it('fails when the model call throws', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () => {
      throw new Error('provider down');
    });
    expect(result).toMatchObject({ status: 'failed', error: 'model call failed' });
    expect((await turnRow(id)).status).toBe('failed');
    expect((await readEvents(id)).some((e) => e.type === 'model.response')).toBe(false);
  });

  it('enforces the run cap before creating proposals', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () => respond(excludeZero(), { ...USAGE, costUsd: 0.5 }), {
      runCapUsd: 0.25,
    });
    expect(result).toMatchObject({ status: 'failed', error: 'run_cap_reached' });
    expect(await proposals(id)).toHaveLength(0);
    expect(Number((await turnRow(id)).cost_usd)).toBeCloseTo(0.5, 4);
  });

  it('does not call the model when the cap is already spent', async () => {
    const { id, turn } = await claimed();
    await query('UPDATE turns SET cost_usd = 1 WHERE id = $1', [id]);
    const result = await run(
      turn!,
      async () => {
        throw new Error('must not be called');
      },
      { runCapUsd: 0.5 },
    );
    expect(result).toMatchObject({ status: 'failed', error: 'run_cap_reached' });
  });

  it('returns lease_lost and writes nothing when the lease is taken during the model call', async () => {
    const { id, turn } = await claimed();
    const result = await run(turn!, async () => {
      await query(`UPDATE turns SET lease_owner = 'someone-else' WHERE id = $1`, [id]);
      return respond(excludeZero());
    });
    expect(result.status).toBe('lease_lost');
    expect(await proposals(id)).toHaveLength(0);
    expect((await turnRow(id)).status).toBe('running');
    expect((await loadAudit(id))!.findings).toBeNull();
    expect((await readEvents(id)).some((e) => e.type === 'model.response')).toBe(false);
  });

  it('a second worker finishes an expired intent lease exactly once', async () => {
    const { id, turn } = await claimed();
    await query(`UPDATE turns SET lease_expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    const second = await claimNextTurn({ workerId: 'worker-two' });
    expect(second?.id).toBe(id);
    const [a, b] = await Promise.all([
      processTurn(turn!, { workerId: WORKER, mockAds: new MockAdsClient(), complete: async () => respond(excludeZero()), logger: () => {} }),
      processTurn(second!, { workerId: 'worker-two', mockAds: new MockAdsClient(), complete: async () => respond(excludeZero()), logger: () => {} }),
    ]);
    expect([a.status, b.status].filter((s) => s === 'completed').length).toBeGreaterThanOrEqual(1);
    expect(await proposals(id)).toHaveLength(1);
    expect((await readEvents(id)).filter((e) => e.type === 'turn.completed')).toHaveLength(1);
  });

  describe('step 2 verification', () => {
    const BAN = { id: 'f_ban', text: 'We do not sell anything related to zebra.' };
    let input2: IntentInput;
    const raw2 = () =>
      input2.queries.map((q) =>
        q.id === zero.id
          ? { queryId: q.id, decision: 'exclude' as const, reason: 'r', factIds: [q.id, BAN.id] }
          : { queryId: q.id, decision: 'keep' as const, reason: 'r', factIds: [] },
      );
    const verdict = (relevance: string): CompleteResponse => ({
      content: JSON.stringify({
        results: [
          {
            queryId: zero.id,
            relevance,
            evidence: relevance === 'explicit_boundary' ? { factId: BAN.id, quote: BAN.text } : null,
          },
        ],
      }),
      toolCalls: [],
      usage: { inputTokens: 40, outputTokens: 10, costUsd: 0.02 },
    });
    const step1 = () => respond(raw2());
    const two = (second: (r: CompleteRequest) => Promise<CompleteResponse>) => {
      const calls: CompleteRequest[] = [];
      return {
        calls,
        complete: async (r: CompleteRequest) => {
          calls.push(r);
          return calls.length === 1 ? step1() : second(r);
        },
      };
    };

    beforeAll(() => {
      input2 = { ...input, business: { ...input.business, facts: [...input.business.facts, BAN] } };
    });

    it('verifies a candidate exclusion with a recorded step 2 and spends both steps', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => verdict('explicit_boundary'));
      const result = await run(turn!, m.complete);
      expect(result.status).toBe('completed');
      expect(result.proposals).toHaveLength(1);
      expect(m.calls).toHaveLength(2);
      expect(m.calls[1]!.step).toBe(2);
      const events = await readEvents(id);
      expect(events.filter((e) => e.type === 'model.response').map((e) => e.payload.step)).toEqual([1, 2]);
      expect(events.filter((e) => e.type === 'model.request').map((e) => e.payload.step)).toEqual([1, 2]);
      const row = await turnRow(id);
      expect(row.tokens_in).toBe(160);
      expect(Number(row.cost_usd)).toBeCloseTo(0.03, 4);
    });

    it('an unverified candidate stays downgraded when step 2 does not confirm it', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => verdict('unknown'));
      const result = await run(turn!, m.complete);
      expect(result.status).toBe('completed');
      expect(result.proposals).toEqual([]);
      expect(await proposals(id)).toHaveLength(0);
    });

    it('falls back to the unverified result when the provider fails in step 2', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => {
        throw new Error('provider down');
      });
      const result = await run(turn!, m.complete);
      expect(result.status).toBe('completed');
      expect(result.proposals).toEqual([]);
      const events = await readEvents(id);
      expect(events.filter((e) => e.type === 'model.response').map((e) => e.payload.step)).toEqual([1]);
      expect(Number((await turnRow(id)).cost_usd)).toBeCloseTo(0.01, 4);
    });

    it('recovers a crash after step 1 by calling only step 2', async () => {
      const { id, turn } = await claimed(input2);
      await appendEvent(id, 'model.request', { step: 1 });
      await appendEvent(id, 'model.response', {
        step: 1,
        content: step1().content,
        toolCalls: [],
        usage: USAGE,
      });
      await query('UPDATE turns SET cost_usd = 0.01, tokens_in = 120, tokens_out = 30 WHERE id = $1', [id]);
      const calls: CompleteRequest[] = [];
      const result = await run(turn!, async (r) => {
        calls.push(r);
        return verdict('explicit_boundary');
      });
      expect(calls.map((c) => c.step)).toEqual([2]);
      expect(result.proposals).toHaveLength(1);
      expect(Number((await turnRow(id)).cost_usd)).toBeCloseTo(0.03, 4);
    });

    it('recovers a crash after step 2 with no model calls and no extra spend', async () => {
      const { id, turn } = await claimed(input2);
      for (const [step, r] of [
        [1, step1()],
        [2, verdict('explicit_boundary')],
      ] as const) {
        await appendEvent(id, 'model.request', { step });
        await appendEvent(id, 'model.response', { step, content: r.content, toolCalls: [], usage: r.usage });
      }
      await query('UPDATE turns SET cost_usd = 0.03 WHERE id = $1', [id]);
      const result = await run(turn!, async () => {
        throw new Error('must not be called');
      });
      expect(result.proposals).toHaveLength(1);
      expect(Number((await turnRow(id)).cost_usd)).toBeCloseTo(0.03, 4);
    });

    it('lease loss during step 2 returns lease_lost and records nothing', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => {
        await query(`UPDATE turns SET lease_owner = 'someone-else' WHERE id = $1`, [id]);
        return verdict('explicit_boundary');
      });
      const result = await run(turn!, m.complete);
      expect(result.status).toBe('lease_lost');
      expect(await proposals(id)).toHaveLength(0);
      expect((await readEvents(id)).filter((e) => e.type === 'model.response').map((e) => e.payload.step)).toEqual([1]);
      expect((await turnRow(id)).status).toBe('running');
    });

    it('does not run step 2 when step 1 already hit the cap', async () => {
      const { id, turn } = await claimed(input2);
      const calls: CompleteRequest[] = [];
      const result = await run(
        turn!,
        async (r) => {
          calls.push(r);
          return respond(raw2(), { ...USAGE, costUsd: 0.5 });
        },
        { runCapUsd: 0.25 },
      );
      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({ status: 'failed', error: 'run_cap_reached' });
      expect(await proposals(id)).toHaveLength(0);
    });

    it('fails on the total cap after step 2 and creates no proposal, but keeps the spend', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => ({ ...verdict('explicit_boundary'), usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.3 } }));
      const result = await run(turn!, m.complete, { runCapUsd: 0.25 });
      expect(m.calls).toHaveLength(2);
      expect(result).toMatchObject({ status: 'failed', error: 'run_cap_reached' });
      expect(await proposals(id)).toHaveLength(0);
      expect(Number((await turnRow(id)).cost_usd)).toBeCloseTo(0.31, 4);
    });

    it('does not swallow a persistence failure while recording step 2 as a provider error', async () => {
      const { id, turn } = await claimed(input2);
      const m = two(async () => {
        await query(`UPDATE turns SET status = 'failed' WHERE id = $1`, [id]);
        return verdict('explicit_boundary');
      });
      const result = await run(turn!, m.complete);
      expect(result.status).not.toBe('completed');
      expect(await proposals(id)).toHaveLength(0);
    });
  });

  it('turns without an audit keep the legacy path', async () => {
    const id = newTurnId();
    await query(`INSERT INTO turns (id, account_id, status) VALUES ($1, 'acct_none', 'queued')`, [id]);
    const turn = await claimNextTurn({ workerId: WORKER });
    expect(turn?.id).toBe(id);
    let sawTools = false;
    await processTurn(turn!, {
      workerId: WORKER,
      logger: () => {},
      mockAds: { getAccount: async () => { throw new Error('legacy path'); } } as never,
      complete: async (r) => {
        sawTools = !!r.tools;
        return respond([]);
      },
    });
    const events = await readEvents(id);
    expect(events.at(-1)).toMatchObject({ type: 'turn.failed', payload: { error: 'legacy path' } });
    expect(sawTools).toBe(false);
  });
});
