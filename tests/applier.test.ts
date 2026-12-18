import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as decidePost } from '../app/api/proposals/[id]/decision/route';
import { runMigrations } from '../db/migrate';
import {
  processNextProposal,
  type ApplierOptions,
} from '../lib/applier';
import { closeDb, query } from '../lib/db';
import { readEvents } from '../lib/events';
import { newLedgerId } from '../lib/ids';
import { MockAdsClient } from '../lib/mock-ads-client';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { dbAvailable } from './helpers/db';
import {
  createProposal,
  deleteTurns,
  makeAccountSpec,
  TEST_TOKEN,
  type CreateProposalInput,
} from './helpers/proposals';

const ACCOUNT_ID = 'acct_applier';

type RequestRecord = {
  method: string;
  path: string;
  idempotencyKey: string | null;
};

type LedgerRow = {
  id: string;
  proposal_id: string;
  idempotency_key: string;
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown> | null;
  outcome: string;
  attempts: number;
  error: string | null;
};

describe.runIf(dbAvailable)('applier', () => {
  let server: MockServer;
  let client: MockAdsClient;
  const turnIds: string[] = [];

  function wrappedClient(faultWriteCalls: Record<number, string> = {}) {
    const all: RequestRecord[] = [];
    const writes: RequestRecord[] = [];
    let writeCallCount = 0;
    const fetchImpl: typeof fetch = async (input, init = {}) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const parsed = new URL(url);
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers);
      const record: RequestRecord = {
        method,
        path: parsed.pathname,
        idempotencyKey: headers.get('idempotency-key'),
      };
      all.push(record);
      const isWrite =
        method === 'POST' &&
        (parsed.pathname.endsWith('/negative-keywords') ||
          /\/keywords\/[^/]+\/pause$/.test(parsed.pathname));
      if (isWrite) {
        writeCallCount += 1;
        writes.push(record);
        const fault = faultWriteCalls[writeCallCount];
        if (fault) headers.set('x-mock-fault', fault);
      }
      return fetch(input, { ...init, headers });
    };
    return {
      client: new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN, fetchImpl }),
      all,
      writes,
    };
  }

  function makeOptions(
    overrides: Partial<ApplierOptions> = {},
  ): { options: ApplierOptions; sleeps: number[] } {
    const sleeps: number[] = [];
    const options: ApplierOptions = {
      client,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
      readBackTimeoutMs: 500,
      readBackBackoffMs: 10,
      ...overrides,
    };
    return { options, sleeps };
  }

  async function track(input: Partial<CreateProposalInput> = {}) {
    const proposal = await createProposal({
      accountId: ACCOUNT_ID,
      state: 'approved',
      target: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
      ...input,
    });
    turnIds.push(proposal.turnId);
    return proposal;
  }

  async function ledgerRows(proposalId: string): Promise<LedgerRow[]> {
    const result = await query<LedgerRow>(
      `SELECT id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error
       FROM ledger WHERE proposal_id = $1`,
      [proposalId],
    );
    return result.rows;
  }

  async function proposalState(proposalId: string): Promise<string> {
    const result = await query<{ state: string }>(
      'SELECT state FROM proposals WHERE id = $1',
      [proposalId],
    );
    return result.rows[0]!.state;
  }

  beforeAll(async () => {
    await runMigrations();
    server = await startMockServer({ staticToken: TEST_TOKEN });
  });

  beforeEach(async () => {
    const resetClient = new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN });
    await resetClient.reset();
    client = new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN });
    await client.registerAccount(makeAccountSpec(ACCOUNT_ID));
  });

  afterEach(async () => {
    const ids = turnIds.splice(0, turnIds.length);
    await deleteTurns(ids);
  });

  afterAll(async () => {
    await server.close();
    await closeDb();
  });

  it('applies and confirms a negative keyword with read-back evidence', async () => {
    const proposal = await track({
      target: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
      },
    });
    const { options } = makeOptions();

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(1);
    expect(result?.requested).toEqual({
      accountId: ACCOUNT_ID,
      adGroupId: 'g1',
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
    });
    expect(result?.confirmed).toMatchObject({
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
      adGroupId: 'g1',
    });

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      proposal_id: proposal.id,
      idempotency_key: proposal.idempotencyKey,
      requested: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
      confirmed: {
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
        adGroupId: 'g1',
      },
      outcome: 'confirmed',
      attempts: 1,
      error: null,
    });
    expect(await proposalState(proposal.id)).toBe('confirmed');

    const events = await readEvents(proposal.turnId);
    expect(events.map((event) => event.type)).toEqual([
      'apply.started',
      'apply.attempt',
      'apply.confirmed',
      'ledger.updated',
    ]);
    expect(events[0]?.payload).toEqual({ proposalId: proposal.id, attempt: 1 });
    expect(events[1]?.payload).toEqual({
      proposalId: proposal.id,
      attempt: 1,
      status: 'success',
    });
    expect(events[2]?.payload).toEqual({
      proposalId: proposal.id,
      requested: result?.requested,
      confirmed: result?.confirmed,
    });
    expect(events[3]?.payload).toEqual({
      proposalId: proposal.id,
      outcome: 'confirmed',
    });
  });

  it('applies and confirms a keyword pause', async () => {
    const proposal = await track({
      type: 'pause_keyword',
      target: { accountId: ACCOUNT_ID, adGroupId: 'g1', keywordId: 'kw_pause_me' },
    });
    const { options } = makeOptions();

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(1);
    expect(result?.requested).toEqual({
      accountId: ACCOUNT_ID,
      keywordId: 'kw_pause_me',
    });
    expect(result?.confirmed).toMatchObject({
      keywordId: 'kw_pause_me',
      text: 'wholesale coffee beans',
      status: 'paused',
      adGroupId: 'g1',
    });

    const keywords = await client.getKeywords(ACCOUNT_ID);
    expect(keywords.rows.find((row) => row.keywordId === 'kw_pause_me')?.status).toBe('paused');

    const rows = await ledgerRows(proposal.id);
    expect(rows[0]).toMatchObject({
      idempotency_key: proposal.idempotencyKey,
      requested: { accountId: ACCOUNT_ID, keywordId: 'kw_pause_me' },
      outcome: 'confirmed',
      attempts: 1,
      error: null,
    });
    expect(rows[0]?.confirmed).toMatchObject({
      keywordId: 'kw_pause_me',
      status: 'paused',
    });
    expect(await proposalState(proposal.id)).toBe('confirmed');
  });

  it('retries 429 honoring Retry-After with the same Idempotency-Key and no duplicate change', async () => {
    await client.setFaults(ACCOUNT_ID, { mode: 'none', retryAfterSeconds: 2 });
    const wrapped = wrappedClient({ 1: '429' });
    const proposal = await track();
    const { options, sleeps } = makeOptions({ client: wrapped.client });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(2);
    expect(sleeps).toEqual([2000]);
    expect(wrapped.writes).toHaveLength(2);
    expect(wrapped.writes.map((request) => request.idempotencyKey)).toEqual([
      proposal.idempotencyKey,
      proposal.idempotencyKey,
    ]);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

    const rows = await ledgerRows(proposal.id);
    expect(rows[0]).toMatchObject({ outcome: 'confirmed', attempts: 2, error: null });
    expect(await proposalState(proposal.id)).toBe('confirmed');

    const events = await readEvents(proposal.turnId);
    const attemptEvents = events.filter((event) => event.type === 'apply.attempt');
    expect(attemptEvents.map((event) => event.payload.status)).toEqual(['retry', 'success']);
    expect(attemptEvents.map((event) => event.payload.attempt)).toEqual([1, 2]);
    expect(events.filter((event) => event.type === 'apply.started')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'apply.confirmed')).toHaveLength(1);
  });

  it('caps a long Retry-After wait at maxRetryAfterMs', async () => {
    await client.setFaults(ACCOUNT_ID, { mode: 'none', retryAfterSeconds: 60 });
    const wrapped = wrappedClient({ 1: '429' });
    const proposal = await track();
    const { options, sleeps } = makeOptions({
      client: wrapped.client,
      maxRetryAfterMs: 500,
    });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(2);
    expect(sleeps).toEqual([500]);
    expect(await proposalState(proposal.id)).toBe('confirmed');
  });

  it('refreshes the token on 401 and succeeds with the same Idempotency-Key', async () => {
    const wrapped = wrappedClient({ 1: '401', 2: '401' });
    const proposal = await track();
    const { options, sleeps } = makeOptions({ client: wrapped.client });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(2);
    expect(sleeps).toEqual([200]);
    expect(wrapped.writes).toHaveLength(3);
    expect(wrapped.writes.every((request) => request.idempotencyKey === proposal.idempotencyKey)).toBe(
      true,
    );
    const tokenRequests = wrapped.all.filter(
      (request) => request.method === 'POST' && request.path === '/v1/auth/token',
    );
    expect(tokenRequests.length).toBeGreaterThanOrEqual(2);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);
    const rows = await ledgerRows(proposal.id);
    expect(rows[0]).toMatchObject({ outcome: 'confirmed', attempts: 2, error: null });
    expect(await proposalState(proposal.id)).toBe('confirmed');
  });

  it('fails after 5 attempts when the mock keeps returning 500', async () => {
    await client.setFaults(ACCOUNT_ID, { mode: '500', rate: 1 });
    const proposal = await track();
    const { options, sleeps } = makeOptions();

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('failed');
    expect(result?.attempts).toBe(5);
    expect(result?.confirmed).toBeNull();
    expect(result?.error).toBeTruthy();
    expect(sleeps).toEqual([200, 400, 800, 1600]);

    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'failed',
      attempts: 5,
      confirmed: null,
      idempotency_key: proposal.idempotencyKey,
    });
    expect(rows[0]?.error).toBeTruthy();
    expect(await proposalState(proposal.id)).toBe('failed');

    await client.clearFaults(ACCOUNT_ID);
    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(0);

    const events = await readEvents(proposal.turnId);
    const attemptEvents = events.filter((event) => event.type === 'apply.attempt');
    expect(attemptEvents.map((event) => event.payload.status)).toEqual([
      'retry',
      'retry',
      'retry',
      'retry',
      'failed',
    ]);
    expect(attemptEvents.map((event) => event.payload.attempt)).toEqual([1, 2, 3, 4, 5]);
    expect(events.some((event) => event.type === 'apply.failed')).toBe(true);
    expect(events.some((event) => event.type === 'ledger.updated')).toBe(true);
    expect(events.some((event) => event.type === 'apply.confirmed')).toBe(false);
  });

  it('fails immediately on a non-retryable 4xx without retrying', async () => {
    const proposal = await track({
      target: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g_missing',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
    });
    const { options, sleeps } = makeOptions();

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('failed');
    expect(result?.attempts).toBe(1);
    expect(result?.error).toContain('not found');
    expect(sleeps).toEqual([]);

    const rows = await ledgerRows(proposal.id);
    expect(rows[0]).toMatchObject({ outcome: 'failed', attempts: 1 });
    expect(await proposalState(proposal.id)).toBe('failed');
  });

  it('records partially_applied when write succeeds but read-back times out', async () => {
    await client.setFaults(ACCOUNT_ID, { mode: 'delay', readDelayMs: 250 });
    const proposal = await track();
    const { options, sleeps } = makeOptions({
      readBackTimeoutMs: 40,
      readBackAttempts: 3,
      readBackBackoffMs: 10,
    });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('partially_applied');
    expect(result?.attempts).toBe(1);
    expect(result?.confirmed).toBeNull();
    expect(result?.error).toContain('read-back');
    expect(sleeps).toEqual([10, 20]);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'partially_applied',
      attempts: 1,
      confirmed: null,
    });
    expect(rows[0]?.error).toContain('read-back');
    expect(await proposalState(proposal.id)).toBe('partially_applied');

    const events = await readEvents(proposal.turnId);
    expect(events.some((event) => event.type === 'apply.confirmed')).toBe(false);
    expect(events.some((event) => event.type === 'apply.failed')).toBe(true);
    const ledgerEvent = events.find((event) => event.type === 'ledger.updated');
    expect(ledgerEvent?.payload).toEqual({
      proposalId: proposal.id,
      outcome: 'partially_applied',
    });
  });

  it('recovers a stale applying proposal without resetting attempts or its ledger row', async () => {
    const proposal = await track({ state: 'approved' });
    const ledgerId = newLedgerId();
    const requested = {
      accountId: ACCOUNT_ID,
      adGroupId: 'g1',
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
    };
    await query(
      `UPDATE proposals SET state = 'applying', updated_at = now() - interval '2 minutes' WHERE id = $1`,
      [proposal.id],
    );
    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NULL, 'pending', 2, NULL, now() - interval '2 minutes', now() - interval '2 minutes')`,
      [ledgerId, proposal.id, proposal.idempotencyKey, JSON.stringify(requested)],
    );

    const wrapped = wrappedClient();
    const { options } = makeOptions({ client: wrapped.client });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(3);
    expect(result?.ledgerId).toBe(ledgerId);
    expect(wrapped.writes).toHaveLength(1);
    expect(wrapped.writes[0]?.idempotencyKey).toBe(proposal.idempotencyKey);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: ledgerId,
      idempotency_key: proposal.idempotencyKey,
      outcome: 'confirmed',
      attempts: 3,
    });
    expect(await proposalState(proposal.id)).toBe('confirmed');

    const events = await readEvents(proposal.turnId);
    const started = events.find((event) => event.type === 'apply.started');
    expect(started?.payload).toEqual({ proposalId: proposal.id, attempt: 3 });
    const attempts = events.filter((event) => event.type === 'apply.attempt');
    expect(attempts.map((event) => event.payload.attempt)).toEqual([3]);
    expect(attempts.map((event) => event.payload.status)).toEqual(['success']);
  });

  it('reuses the idempotency key after a crash that happened after the write landed', async () => {
    const proposal = await track({ state: 'approved' });
    await client.addNegativeKeyword(
      ACCOUNT_ID,
      { adGroupId: 'g1', keyword: 'free coffee vouchers', matchType: 'phrase' },
      proposal.idempotencyKey,
    );

    const ledgerId = newLedgerId();
    await query(
      `UPDATE proposals SET state = 'applying', updated_at = now() - interval '2 minutes' WHERE id = $1`,
      [proposal.id],
    );
    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NULL, 'pending', 1, NULL, now() - interval '2 minutes', now() - interval '2 minutes')`,
      [
        ledgerId,
        proposal.id,
        proposal.idempotencyKey,
        JSON.stringify({
          accountId: ACCOUNT_ID,
          adGroupId: 'g1',
          keyword: 'free coffee vouchers',
          matchType: 'phrase',
        }),
      ],
    );

    const wrapped = wrappedClient();
    const { options } = makeOptions({ client: wrapped.client });

    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBe(2);
    expect(wrapped.writes).toHaveLength(1);
    expect(wrapped.writes[0]?.idempotencyKey).toBe(proposal.idempotencyKey);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);
    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: ledgerId, outcome: 'confirmed', attempts: 2 });
    expect(await proposalState(proposal.id)).toBe('confirmed');
  });

  it('skips proposals with a terminal ledger row', async () => {
    const confirmedProposal = await track({ state: 'approved' });
    const failedStaleProposal = await track({ state: 'approved' });
    const ledgerIdA = newLedgerId();
    const ledgerIdB = newLedgerId();

    const requested = {
      accountId: ACCOUNT_ID,
      adGroupId: 'g1',
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
    };
    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, '{"keyword":"free coffee vouchers"}'::jsonb, 'confirmed', 1, NULL, now(), now())`,
      [ledgerIdA, confirmedProposal.id, confirmedProposal.idempotencyKey, JSON.stringify(requested)],
    );
    await query(
      `UPDATE proposals SET state = 'applying', updated_at = now() - interval '2 minutes' WHERE id = $1`,
      [failedStaleProposal.id],
    );
    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NULL, 'failed', 5, 'boom', now() - interval '2 minutes', now() - interval '2 minutes')`,
      [ledgerIdB, failedStaleProposal.id, failedStaleProposal.idempotencyKey, JSON.stringify(requested)],
    );

    const wrapped = wrappedClient();
    const { options } = makeOptions({ client: wrapped.client });

    const result = await processNextProposal(options);
    expect(result).toBeNull();
    expect(wrapped.writes).toHaveLength(0);

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(0);
    expect(await readEvents(confirmedProposal.turnId)).toEqual([]);
    expect(await readEvents(failedStaleProposal.turnId)).toEqual([]);
    expect(await proposalState(confirmedProposal.id)).toBe('approved');
    expect(await proposalState(failedStaleProposal.id)).toBe('applying');
  });

  it('uses the edited payload from the latest edit decision', async () => {
    const proposal = await track({
      state: 'awaiting_approval',
      target: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
    });

    const response = await decidePost(
      new Request(`http://localhost/api/proposals/${proposal.id}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'edit',
          note: 'use edited term',
          editedPayload: { keyword: 'free coffee vouchers edited' },
        }),
      }),
      { params: Promise.resolve({ id: proposal.id }) },
    );
    expect(response.status).toBe(200);

    const wrapped = wrappedClient();
    const { options } = makeOptions({ client: wrapped.client });
    const result = await processNextProposal(options);

    expect(result?.outcome).toBe('confirmed');
    expect(result?.requested).toEqual({
      accountId: ACCOUNT_ID,
      adGroupId: 'g1',
      keyword: 'free coffee vouchers edited',
      matchType: 'phrase',
    });
    expect(result?.confirmed).toMatchObject({
      keyword: 'free coffee vouchers edited',
      matchType: 'phrase',
      adGroupId: 'g1',
    });

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers edited')).toHaveLength(1);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(0);

    const rows = await ledgerRows(proposal.id);
    expect(rows[0]?.requested).toMatchObject({ keyword: 'free coffee vouchers edited' });
    expect(await proposalState(proposal.id)).toBe('confirmed');

    const stored = await query<{ target: Record<string, unknown> }>(
      'SELECT target FROM proposals WHERE id = $1',
      [proposal.id],
    );
    expect(stored.rows[0]?.target).toEqual(proposal.target);
  });

  it('does not apply a proposal twice across applier passes', async () => {
    const proposal = await track();
    const wrapped = wrappedClient();
    const { options } = makeOptions({ client: wrapped.client });

    const first = await processNextProposal(options);
    expect(first?.outcome).toBe('confirmed');
    const second = await processNextProposal(options);
    expect(second).toBeNull();

    expect(wrapped.writes).toHaveLength(1);
    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);
    const rows = await ledgerRows(proposal.id);
    expect(rows).toHaveLength(1);
    const events = await readEvents(proposal.turnId);
    expect(events.filter((event) => event.type === 'apply.started')).toHaveLength(1);
    expect(await proposalState(proposal.id)).toBe('confirmed');
  });
});
