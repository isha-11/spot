import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { newProposalId, newTurnId } from '../lib/ids';
import {
  fakeComplete,
  resetFakeProvider,
  setFakeScript,
  type CompleteRequest,
  type FakeStep,
} from '../lib/llm';
import {
  MockAdsClient,
  type DateRange,
  type SearchTermsQuery,
} from '../lib/mock-ads-client';
import { getTurnById, getTurnProposals } from '../lib/agent/store';
import {
  claimNextTurn,
  computeIdempotencyKey,
  processTurn,
  startTurnLoop,
} from '../worker/runner';
import { dbAvailable, TEST_DATABASE_URL, withDatabase } from './helpers/db';
import { startMockServer, type MockServer } from './helpers/mock-server';

const TOKEN = 'test-token';
const ACCOUNT = 'showcase';
const FROM = '2026-11-17';
const TO = '2026-12-16';

const NEGATIVE_ARGS = {
  type: 'add_negative_keyword',
  target: {
    accountId: ACCOUNT,
    keyword: 'free coffee vouchers',
    matchType: 'phrase' as const,
    adGroupId: 'ag_coffee_deals',
  },
  reason: '49 clicks and $55.63 spent with zero conversions in the judged window.',
  evidence: {
    rows: [
      {
        source: 'search_term',
        id: 'st_free_coffee_vouchers',
        values: {
          impressions: 885,
          clicks: 49,
          cost: 55.63,
          conversions: 0,
          conversionValue: 0,
          days: 30,
        },
      },
    ],
    metrics: {
      clicks: 49,
      cost: 55.63,
      conversions: 0,
      conversionValue: 0,
      days: 30,
    },
    window: { from: FROM, to: TO },
  },
};

function happyScript(): FakeStep[] {
  return [
    {
      toolCalls: [
        { name: 'get_account_summary', args: { from: FROM, to: TO } },
        { name: 'get_search_terms', args: { from: FROM, to: TO } },
      ],
      usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.01 },
    },
    {
      toolCalls: [{ name: 'propose_change', args: NEGATIVE_ARGS }],
      usage: { inputTokens: 150, outputTokens: 40, costUsd: 0.02 },
    },
    {
      content: 'Proposed one negative keyword for approval.',
      usage: { inputTokens: 50, outputTokens: 10, costUsd: 0.005 },
    },
  ];
}

class CountingAds extends MockAdsClient {
  counts = {
    getAccount: 0,
    getSummary: 0,
    getSearchTerms: 0,
    getKeywords: 0,
    getNegatives: 0,
  };

  override async getAccount(accountId: string) {
    this.counts.getAccount += 1;
    return super.getAccount(accountId);
  }

  override async getSummary(accountId: string, range: DateRange = {}) {
    this.counts.getSummary += 1;
    return super.getSummary(accountId, range);
  }

  override async getSearchTerms(accountId: string, queryArgs: SearchTermsQuery = {}) {
    this.counts.getSearchTerms += 1;
    return super.getSearchTerms(accountId, queryArgs);
  }

  override async getKeywords(accountId: string, range: DateRange = {}) {
    this.counts.getKeywords += 1;
    return super.getKeywords(accountId, range);
  }

  override async getNegatives(accountId: string) {
    this.counts.getNegatives += 1;
    return super.getNegatives(accountId);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe.runIf(dbAvailable)('turn runner', () => {
  let server: MockServer;
  let mockAds: CountingAds;
  const createdTurns: string[] = [];

  const dbName = `spot_runner_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
  const savedUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
    await runMigrations();
    server = await startMockServer({ staticToken: TOKEN });
    mockAds = new CountingAds({ baseUrl: server.url, token: TOKEN });
  });

  afterAll(async () => {
    await server.close();
    await closeDb();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  afterEach(async () => {
    if (createdTurns.length > 0) {
      await query('DELETE FROM turns WHERE id = ANY($1::text[])', [createdTurns]);
      createdTurns.length = 0;
    }
    resetFakeProvider();
    mockAds.counts = {
      getAccount: 0,
      getSummary: 0,
      getSearchTerms: 0,
      getKeywords: 0,
      getNegatives: 0,
    };
  });

  async function createQueuedTurn(agentVersion: 'v0' | 'v1' = 'v1'): Promise<string> {
    const turnId = newTurnId();
    createdTurns.push(turnId);
    await query(
      `INSERT INTO turns (id, account_id, agent_version, status) VALUES ($1, $2, $3, 'queued')`,
      [turnId, ACCOUNT, agentVersion],
    );
    await appendEvent(turnId, 'audit.requested', {
      accountId: ACCOUNT,
      from: FROM,
      to: TO,
      agentVersion,
    });
    return turnId;
  }

  async function expireLease(turnId: string): Promise<void> {
    await query(
      `UPDATE turns SET lease_expires_at = $2 WHERE id = $1`,
      [turnId, new Date(Date.now() - 5000).toISOString()],
    );
  }

  it('claims, runs the agent loop and completes with one proposal and recorded usage', async () => {
    setFakeScript(happyScript());
    const turnId = await createQueuedTurn();

    const claimed = await claimNextTurn({ workerId: 'worker-a', model: 'fake-model' });
    expect(claimed).not.toBeNull();
    expect(claimed!.id).toBe(turnId);
    expect(claimed!.status).toBe('running');
    expect(claimed!.leaseOwner).toBe('worker-a');
    expect(claimed!.leaseExpiresAt).not.toBeNull();
    expect(claimed!.model).toBe('fake-model');
    expect(claimed!.agentVersion).toBe('v1');

    const result = await processTurn(claimed!, {
      workerId: 'worker-a',
      mockAds,
      model: 'fake-model',
    });
    expect(result.status).toBe('completed');

    const events = await readEvents(turnId);
    expect(events.map((event) => event.seq)).toEqual(
      Array.from({ length: events.length }, (_, index) => index + 1),
    );
    const types = events.map((event) => event.type);
    expect(types[0]).toBe('audit.requested');
    expect(types[1]).toBe('turn.started');
    expect(types[types.length - 1]).toBe('turn.completed');
    expect(types.filter((type) => type === 'model.request')).toHaveLength(3);
    expect(types.filter((type) => type === 'model.response')).toHaveLength(3);
    expect(types.filter((type) => type === 'tool.call')).toHaveLength(3);
    expect(types.filter((type) => type === 'tool.result')).toHaveLength(3);
    expect(types.filter((type) => type === 'proposal.created')).toHaveLength(1);

    const started = events.find((event) => event.type === 'turn.started')!;
    expect(started.payload.workerId).toBe('worker-a');
    expect(started.payload.agentVersion).toBe('v1');
    expect(events[0]!.payload.agentVersion).toBe('v1');

    const modelRequests = events.filter((event) => event.type === 'model.request');
    expect(modelRequests.map((event) => event.payload.step)).toEqual([1, 2, 3]);
    expect(modelRequests[0]!.payload.messageCount).toBe(2);
    expect(modelRequests[0]!.payload.toolNames).toContain('propose_change');
    expect(modelRequests[0]!.payload.warning).toBeUndefined();

    const toolCalls = events.filter((event) => event.type === 'tool.call');
    expect(toolCalls.map((event) => event.payload.toolCallId)).toEqual([
      'call_1_1',
      'call_1_2',
      'call_2_1',
    ]);
    const toolResults = events.filter((event) => event.type === 'tool.result');
    for (const resultEvent of toolResults) {
      expect(typeof resultEvent.payload.toolCallId).toBe('string');
      expect(typeof resultEvent.payload.ok).toBe('boolean');
    }
    const proposeResult = toolResults.find((event) => event.payload.name === 'propose_change')!;
    expect(proposeResult.payload.ok).toBe(true);

    const modelResponses = events.filter((event) => event.type === 'model.response');
    expect(modelResponses[0]!.payload.usage).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.01,
    });
    expect(Array.isArray(modelResponses[0]!.payload.toolCalls)).toBe(true);

    const proposals = await getTurnProposals(turnId);
    expect(proposals).toHaveLength(1);
    const proposal = proposals[0]!;
    expect(proposal.state).toBe('awaiting_approval');
    expect(proposal.accountId).toBe(ACCOUNT);
    expect(proposal.type).toBe('add_negative_keyword');
    expect(proposal.target).toMatchObject({
      accountId: ACCOUNT,
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
      adGroupId: 'ag_coffee_deals',
    });
    expect(proposal.idempotencyKey).toBe(
      computeIdempotencyKey(turnId, {
        type: 'add_negative_keyword',
        target: NEGATIVE_ARGS.target,
      }),
    );
    expect(proposal.validatorNotes).toEqual([]);
    expect(proposal.evidence.window).toEqual({ from: FROM, to: TO });

    const created = events.find((event) => event.type === 'proposal.created')!;
    expect(created.payload).toMatchObject({
      proposalId: proposal.id,
      type: 'add_negative_keyword',
      reason: NEGATIVE_ARGS.reason,
    });
    expect(created.payload.target).toMatchObject(NEGATIVE_ARGS.target);

    const completed = events.find((event) => event.type === 'turn.completed')!;
    expect(completed.payload.proposals).toEqual([proposal.id]);

    const turn = await getTurnById(turnId);
    expect(turn!.status).toBe('completed');
    expect(turn!.costUsd).toBeCloseTo(0.035, 4);
    expect(turn!.tokensIn).toBe(300);
    expect(turn!.tokensOut).toBe(70);
    expect(turn!.completedAt).not.toBeNull();
    expect(turn!.model).toBe('fake-model');

    // The runner never mutates the mock account.
    const negatives = await mockAds.getNegatives(ACCOUNT);
    expect(negatives.rows.map((row) => row.keyword)).toEqual(['decaf']);
    const keywords = await mockAds.getKeywords(ACCOUNT, { from: FROM, to: TO });
    expect(
      keywords.rows.find((row) => row.keywordId === 'kw_wholesale_coffee_beans')!.status,
    ).toBe('enabled');
  });

  it('records validator.rejected and creates no proposal for an invalid proposal', async () => {
    setFakeScript([
      {
        toolCalls: [
          {
            name: 'propose_change',
            args: {
              type: 'add_negative_keyword',
              target: {
                accountId: ACCOUNT,
                keyword: 'northwind coffee',
                matchType: 'phrase',
                adGroupId: 'ag_northwind_brand',
              },
              reason: 'Brand term looks expensive.',
              evidence: {
                rows: [
                  {
                    source: 'search_term',
                    id: 'st_northwind_coffee',
                    values: { clicks: 82, cost: 128.17, conversions: 0, conversionValue: 0, days: 30 },
                  },
                ],
                metrics: { clicks: 82, cost: 128.17, conversions: 0, conversionValue: 0, days: 30 },
                window: { from: FROM, to: TO },
              },
            },
          },
        ],
        usage: { inputTokens: 50, outputTokens: 20, costUsd: 0.004 },
      },
      { content: 'Nothing to propose.', usage: { inputTokens: 20, outputTokens: 5, costUsd: 0.001 } },
    ]);
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({ workerId: 'worker-v', model: 'fake-model' });
    const result = await processTurn(claimed!, {
      workerId: 'worker-v',
      mockAds,
      model: 'fake-model',
    });
    expect(result.status).toBe('completed');
    expect(await getTurnProposals(turnId)).toEqual([]);
    const events = await readEvents(turnId);
    const rejected = events.find((event) => event.type === 'validator.rejected')!;
    expect(rejected).toBeDefined();
    expect(Array.isArray(rejected.payload.notes)).toBe(true);
    expect((rejected.payload.notes as string[]).join(' ')).toMatch(/brand/i);
    const resultEvent = events.find(
      (event) => event.type === 'tool.result' && event.payload.name === 'propose_change',
    )!;
    expect(resultEvent.payload.ok).toBe(false);
    expect(resultEvent.payload.result).toMatchObject({ ok: false });
    const completed = events.find((event) => event.type === 'turn.completed')!;
    expect(completed.payload.proposals).toEqual([]);
  });

  it('resumes a stale running turn after lease loss without duplicating tool calls or proposals', async () => {
    setFakeScript(happyScript());
    const turnId = await createQueuedTurn();
    const claimed1 = await claimNextTurn({
      workerId: 'worker-1',
      model: 'fake-model',
      leaseTtlMs: 30_000,
    });
    expect(claimed1!.id).toBe(turnId);

    let step3Calls = 0;
    const completeFn = async (request: CompleteRequest) => {
      if (request.step === 3) {
        step3Calls += 1;
        if (step3Calls === 1) {
          // Simulate another worker taking the lease while the model call is in flight.
          await query(
            `UPDATE turns SET lease_owner = 'worker-other', lease_expires_at = $2 WHERE id = $1`,
            [turnId, new Date(Date.now() + 30_000).toISOString()],
          );
        }
      }
      return fakeComplete(request);
    };

    const firstResult = await processTurn(claimed1!, {
      workerId: 'worker-1',
      mockAds,
      model: 'fake-model',
      complete: completeFn,
      leaseRenewMs: 10,
    });
    expect(firstResult.status).toBe('lease_lost');

    const afterCrashEvents = await readEvents(turnId);
    expect(
      afterCrashEvents.filter(
        (event) => event.type === 'model.response' && event.payload.step === 3,
      ),
    ).toHaveLength(0);
    const turnAfterCrash = await getTurnById(turnId);
    expect(turnAfterCrash!.status).toBe('running');
    expect(turnAfterCrash!.leaseOwner).toBe('worker-other');

    const proposalsBefore = await getTurnProposals(turnId);
    expect(proposalsBefore).toHaveLength(1);
    const proposalId = proposalsBefore[0]!.id;
    const countsBefore = { ...mockAds.counts };

    await expireLease(turnId);
    const claimed2 = await claimNextTurn({ workerId: 'worker-2', model: 'fake-model' });
    expect(claimed2).not.toBeNull();
    expect(claimed2!.id).toBe(turnId);
    expect(claimed2!.leaseOwner).toBe('worker-2');

    const secondResult = await processTurn(claimed2!, {
      workerId: 'worker-2',
      mockAds,
      model: 'fake-model',
      complete: completeFn,
    });
    expect(secondResult.status).toBe('completed');

    // Completed read/propose tools were replayed from the log, not executed again.
    expect(mockAds.counts.getSummary).toBe(countsBefore.getSummary);
    expect(mockAds.counts.getSearchTerms).toBe(countsBefore.getSearchTerms);
    expect(mockAds.counts.getKeywords).toBe(countsBefore.getKeywords);
    expect(mockAds.counts.getNegatives).toBe(countsBefore.getNegatives);
    // The failing model call is allowed to repeat (read-only).
    expect(step3Calls).toBe(2);

    const proposalsAfter = await getTurnProposals(turnId);
    expect(proposalsAfter).toHaveLength(1);
    expect(proposalsAfter[0]!.id).toBe(proposalId);

    const events = await readEvents(turnId);
    expect(events.map((event) => event.seq)).toEqual(
      Array.from({ length: events.length }, (_, index) => index + 1),
    );
    expect(events.filter((event) => event.type === 'proposal.created')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'turn.completed')).toHaveLength(1);
    const toolCallEvents = events.filter((event) => event.type === 'tool.call');
    expect(toolCallEvents).toHaveLength(3);
    const toolResultEvents = events.filter((event) => event.type === 'tool.result');
    expect(toolResultEvents).toHaveLength(3);
    for (const callEvent of toolCallEvents) {
      const matching = toolResultEvents.filter(
        (event) => event.payload.toolCallId === callEvent.payload.toolCallId,
      );
      expect(matching).toHaveLength(1);
    }
    const step3Requests = events.filter(
      (event) => event.type === 'model.request' && event.payload.step === 3,
    );
    expect(step3Requests).toHaveLength(2);
    const step3Responses = events.filter(
      (event) => event.type === 'model.response' && event.payload.step === 3,
    );
    expect(step3Responses).toHaveLength(1);

    const turn = await getTurnById(turnId);
    expect(turn!.status).toBe('completed');
    expect(turn!.leaseOwner).toBe('worker-2');
    const completed = events.find((event) => event.type === 'turn.completed')!;
    expect(completed.payload.proposals).toEqual([proposalId]);
  });

  it('resume mid-step runs only tool calls missing results', async () => {
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({ workerId: 'worker-1', model: 'fake-model' });
    expect(claimed!.id).toBe(turnId);

    await appendEvent(turnId, 'model.request', {
      model: 'fake-model',
      step: 1,
      messageCount: 2,
      toolNames: ['get_account_summary', 'get_search_terms'],
    });
    await appendEvent(turnId, 'model.response', {
      step: 1,
      content: '',
      toolCalls: [
        { id: 'call_r1', name: 'get_account_summary', args: { from: FROM, to: TO } },
        { id: 'call_r2', name: 'get_search_terms', args: { from: FROM, to: TO } },
      ],
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
    });
    await appendEvent(turnId, 'tool.call', {
      step: 1,
      toolCallId: 'call_r1',
      name: 'get_account_summary',
      args: { from: FROM, to: TO },
    });
    await appendEvent(turnId, 'tool.result', {
      step: 1,
      toolCallId: 'call_r1',
      name: 'get_account_summary',
      ok: true,
      result: { totals: { clicks: 123 } },
    });

    await expireLease(turnId);
    const claimed2 = await claimNextTurn({ workerId: 'worker-2', model: 'fake-model' });
    expect(claimed2!.id).toBe(turnId);
    setFakeScript([{}, { content: 'Finished after replay.', usage: { inputTokens: 5, outputTokens: 5, costUsd: 0.001 } }]);

    const beforeCounts = { ...mockAds.counts };
    const result = await processTurn(claimed2!, {
      workerId: 'worker-2',
      mockAds,
      model: 'fake-model',
    });
    expect(result.status).toBe('completed');

    // Existing tool result was replayed; only the missing tool ran.
    expect(mockAds.counts.getSummary - beforeCounts.getSummary).toBe(0);
    expect(mockAds.counts.getSearchTerms - beforeCounts.getSearchTerms).toBe(1);

    const events = await readEvents(turnId);
    expect(events.map((event) => event.seq)).toEqual(
      Array.from({ length: events.length }, (_, index) => index + 1),
    );
    const callEvents = events.filter((event) => event.type === 'tool.call');
    expect(callEvents.filter((event) => event.payload.toolCallId === 'call_r1')).toHaveLength(1);
    expect(callEvents.filter((event) => event.payload.toolCallId === 'call_r2')).toHaveLength(1);
    const resultEvents = events.filter((event) => event.type === 'tool.result');
    expect(resultEvents.filter((event) => event.payload.toolCallId === 'call_r1')).toHaveLength(1);
    expect(resultEvents.filter((event) => event.payload.toolCallId === 'call_r2')).toHaveLength(1);
    const responses = events.filter((event) => event.type === 'model.response');
    expect(responses.map((event) => event.payload.step)).toEqual([1, 2]);
    const turn = await getTurnById(turnId);
    expect(turn!.status).toBe('completed');
  });

  it('resume mid-step with a missing propose result reuses the existing proposal idempotently', async () => {
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({ workerId: 'worker-1', model: 'fake-model' });
    expect(claimed!.id).toBe(turnId);

    const proposalId = newProposalId();
    const idempotencyKey = computeIdempotencyKey(turnId, {
      type: 'add_negative_keyword',
      target: NEGATIVE_ARGS.target,
    });
    await appendEvent(turnId, 'model.request', {
      model: 'fake-model',
      step: 1,
      messageCount: 2,
      toolNames: ['propose_change'],
    });
    await appendEvent(turnId, 'model.response', {
      step: 1,
      content: '',
      toolCalls: [{ id: 'call_p1', name: 'propose_change', args: NEGATIVE_ARGS }],
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
    });
    await query(
      `INSERT INTO proposals
        (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key)
       VALUES ($1, $2, $3, 'add_negative_keyword', $4::jsonb, $5, $6::jsonb, 'awaiting_approval', '[]'::jsonb, $7)`,
      [
        proposalId,
        turnId,
        ACCOUNT,
        JSON.stringify(NEGATIVE_ARGS.target),
        NEGATIVE_ARGS.reason,
        JSON.stringify(NEGATIVE_ARGS.evidence),
        idempotencyKey,
      ],
    );
    await expireLease(turnId);

    const claimed2 = await claimNextTurn({ workerId: 'worker-2', model: 'fake-model' });
    setFakeScript([{}, { content: 'All done.', usage: { inputTokens: 5, outputTokens: 5, costUsd: 0.001 } }]);
    const result = await processTurn(claimed2!, {
      workerId: 'worker-2',
      mockAds,
      model: 'fake-model',
    });
    expect(result.status).toBe('completed');

    const proposals = await getTurnProposals(turnId);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.id).toBe(proposalId);

    const events = await readEvents(turnId);
    expect(events.filter((event) => event.type === 'proposal.created')).toHaveLength(0);
    expect(events.filter((event) => event.type === 'validator.rejected')).toHaveLength(0);
    const proposeResult = events.find(
      (event) => event.type === 'tool.result' && event.payload.toolCallId === 'call_p1',
    )!;
    expect(proposeResult.payload.ok).toBe(true);
    expect(proposeResult.payload.result).toEqual({ ok: true, proposalId });
    const completed = events.find((event) => event.type === 'turn.completed')!;
    expect(completed.payload.proposals).toEqual([proposalId]);
  });

  it('stops writing events when lease renewal fails', async () => {
    setFakeScript([
      { content: 'Should not be committed.', usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01 } },
    ]);
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({ workerId: 'worker-1', model: 'fake-model' });

    const completeFn = async (request: CompleteRequest) => {
      await query(
        `UPDATE turns SET lease_owner = 'worker-thief', lease_expires_at = $2 WHERE id = $1`,
        [turnId, new Date(Date.now() + 30_000).toISOString()],
      );
      await sleep(80);
      return fakeComplete(request);
    };

    const result = await processTurn(claimed!, {
      workerId: 'worker-1',
      mockAds,
      model: 'fake-model',
      leaseRenewMs: 10,
      complete: completeFn,
    });
    expect(result.status).toBe('lease_lost');

    const events = await readEvents(turnId);
    const types = events.map((event) => event.type);
    expect(types).toContain('model.request');
    expect(types).not.toContain('model.response');
    expect(types).not.toContain('turn.completed');
    expect(types).not.toContain('turn.failed');

    const turn = await getTurnById(turnId);
    expect(turn!.status).toBe('running');
    expect(turn!.leaseOwner).toBe('worker-thief');
    expect(turn!.costUsd).toBe(0);
    expect(turn!.completedAt).toBeNull();
  });

  it('fails the turn with run_cap_reached when usage exceeds RUN_CAP_USD', async () => {
    setFakeScript([
      { content: 'too expensive', usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.5 } },
    ]);
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({ workerId: 'worker-cap', model: 'fake-model' });
    const result = await processTurn(claimed!, {
      workerId: 'worker-cap',
      mockAds,
      model: 'fake-model',
      runCapUsd: 0.25,
    });
    expect(result.status).toBe('failed');
    expect(result.error).toBe('run_cap_reached');
    const events = await readEvents(turnId);
    const failed = events.find((event) => event.type === 'turn.failed')!;
    expect(failed.payload).toEqual({ error: 'run_cap_reached' });
    expect(events.some((event) => event.type === 'turn.completed')).toBe(false);
    const turn = await getTurnById(turnId);
    expect(turn!.status).toBe('failed');
    expect(turn!.costUsd).toBeCloseTo(0.5, 4);
  });

  it('warns in model.request and records zero cost for unknown models', async () => {
    setFakeScript([{ content: 'hello', usage: { inputTokens: 10, outputTokens: 5 } }]);
    const turnId = await createQueuedTurn();
    const claimed = await claimNextTurn({
      workerId: 'worker-unknown',
      model: 'mystery/model-9',
    });
    const result = await processTurn(claimed!, {
      workerId: 'worker-unknown',
      mockAds,
      model: 'mystery/model-9',
    });
    expect(result.status).toBe('completed');
    const events = await readEvents(turnId);
    const request = events.find((event) => event.type === 'model.request')!;
    expect(request.payload.warning).toMatch(/unknown model/i);
    const turn = await getTurnById(turnId);
    expect(turn!.costUsd).toBe(0);
  });

  it('v0 turns use a naive system prompt without playbook thresholds', async () => {
    const captured: CompleteRequest[] = [];
    setFakeScript([{ content: 'done', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001 } }]);
    const turnId = await createQueuedTurn('v0');
    const claimed = await claimNextTurn({ workerId: 'worker-v0', model: 'fake-model' });
    const completeFn = async (request: CompleteRequest) => {
      captured.push(request);
      return fakeComplete(request);
    };
    const result = await processTurn(claimed!, {
      workerId: 'worker-v0',
      mockAds,
      model: 'fake-model',
      complete: completeFn,
    });
    expect(result.status).toBe('completed');
    const system = captured[0]!.messages[0]!;
    expect(system.role).toBe('system');
    expect(system.content).not.toContain('playbook');
    expect(system.content).not.toContain('at least 30 clicks');
    expect(system.content).not.toContain('judged window');
    expect(system.content).toContain('evidence');
    const v0Turn = await getTurnById(turnId);
    expect(v0Turn!.agentVersion).toBe('v0');
  });

  it('v1 prompt states both windows and the playbook text', async () => {
    const captured: CompleteRequest[] = [];
    setFakeScript([{ content: 'done', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001 } }]);
    const turnId = await createQueuedTurn('v1');
    const claimed = await claimNextTurn({ workerId: 'worker-v1', model: 'fake-model' });
    const completeFn = async (request: CompleteRequest) => {
      captured.push(request);
      return fakeComplete(request);
    };
    await processTurn(claimed!, {
      workerId: 'worker-v1',
      mockAds,
      model: 'fake-model',
      complete: completeFn,
    });
    const system = captured[0]!.messages[0]!;
    expect(system.role).toBe('system');
    expect(system.content).toContain('Spot audit playbook v1');
    expect(system.content).toContain(`${FROM} to ${TO}`);
    expect(system.content).toContain(`${FROM} to 2026-12-13`);
    expect(system.content).toContain('northwind coffee');
    expect(system.content).toContain('target CAC: 45');
    const user = captured[0]!.messages[1]!;
    expect(user.role).toBe('user');
    expect(user.content).toContain(ACCOUNT);
    expect(user.content).toContain(FROM);
    expect(user.content).toContain('2026-12-13');
    // v1 adds the precomputed get_waste_candidates tool; v0 keeps raw tools only.
    expect(captured[0]!.tools?.map((tool) => tool.name)).toEqual([
      'get_account_summary',
      'get_search_terms',
      'get_keyword_performance',
      'propose_change',
      'get_waste_candidates',
    ]);
  });

  it('startTurnLoop claims queued turns and stops cleanly on abort', async () => {
    setFakeScript([
      { content: 'loop done', usage: { inputTokens: 5, outputTokens: 5, costUsd: 0.001 } },
    ]);
    const turnId = await createQueuedTurn();
    const controller = new AbortController();
    const loopPromise = startTurnLoop({
      workerId: 'worker-loop',
      mockAds,
      model: 'fake-model',
      pollMs: 10,
      signal: controller.signal,
      logger: () => {},
    });

    const deadline = Date.now() + 3000;
    let status = 'queued';
    while (Date.now() < deadline) {
      const row = await getTurnById(turnId);
      status = row?.status ?? 'missing';
      if (status === 'completed' || status === 'failed') break;
      await sleep(20);
    }
    controller.abort();
    await loopPromise;
    expect(status).toBe('completed');
    const events = await readEvents(turnId);
    expect(events[events.length - 1]!.type).toBe('turn.completed');
  });
});
