import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAvailable } from './helpers/db';
import { newVisitor, setupThrowaway, type Throwaway } from './helpers/throwaway';

type LedgerApiEntry = {
  id: string;
  proposalId: string;
  idempotencyKey: string;
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown> | null;
  outcome: string;
  attempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  turnId: string;
  accountId: string;
  type: string;
  target: Record<string, unknown>;
};

describe.runIf(dbAvailable)('ledger API', () => {
  let env: Throwaway;
  let db: typeof import('../lib/db');
  let proposals: typeof import('./helpers/proposals');
  let ids: typeof import('../lib/ids');
  let ledgerGet: (request: Request) => Promise<Response>;

  beforeAll(async () => {
    env = await setupThrowaway('spot_ledger_api');
    db = await import('../lib/db');
    proposals = await import('./helpers/proposals');
    ids = await import('../lib/ids');
    ledgerGet = (await import('../app/api/ledger/route')).GET;
  });

  afterAll(async () => {
    await env?.teardown();
  });

  const call = (cookie?: string) =>
    ledgerGet(new Request('http://localhost/api/ledger', { headers: cookie ? { cookie } : {} }));

  it('returns only the visitor\'s ledger entries, newest first, joined with proposal fields', async () => {
    const v = await newVisitor();
    const stranger = await newVisitor();
    const { createProposal } = proposals;
    const { query } = db;
    const { newLedgerId } = ids;
    const older = await createProposal({
      accountId: 'acct_ledger_old',
      state: 'failed',
      target: { accountId: 'acct_ledger_old', adGroupId: 'g1', keyword: 'old term', matchType: 'phrase' },
    });
    const newer = await createProposal({
      accountId: 'acct_ledger_new',
      state: 'confirmed',
      type: 'pause_keyword',
      target: { accountId: 'acct_ledger_new', keywordId: 'kw_pause_me' },
    });
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [older.turnId, v.visitorId]);
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [newer.turnId, v.visitorId]);
    const foreign = await createProposal({ accountId: 'acct_ledger_foreign' });
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [foreign.turnId, stranger.visitorId]);
    const foreignLedgerId = newLedgerId();
    await query(
      `INSERT INTO ledger (id, proposal_id, idempotency_key, requested, outcome, attempts)
       VALUES ($1, $2, $3, '{}'::jsonb, 'pending', 0)`,
      [foreignLedgerId, foreign.id, foreign.idempotencyKey],
    );

    const olderLedgerId = newLedgerId();
    const newerLedgerId = newLedgerId();
    const olderRequested = {
      accountId: 'acct_ledger_old',
      adGroupId: 'g1',
      keyword: 'old term',
      matchType: 'phrase',
    };
    const newerRequested = { accountId: 'acct_ledger_new', keywordId: 'kw_pause_me' };
    const newerConfirmed = {
      keywordId: 'kw_pause_me',
      status: 'paused',
    };

    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NULL, 'failed', 5, 'server error', now() - interval '2 minutes', now() - interval '2 minutes')`,
      [olderLedgerId, older.id, older.idempotencyKey, JSON.stringify(olderRequested)],
    );
    await query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'confirmed', 1, NULL, now() - interval '1 minute', now() - interval '1 minute')`,
      [
        newerLedgerId,
        newer.id,
        newer.idempotencyKey,
        JSON.stringify(newerRequested),
        JSON.stringify(newerConfirmed),
      ],
    );

    const anonymous = (await (await call()).json()) as { entries: unknown[] };
    expect(anonymous.entries).toEqual([]);

    const response = await call(v.cookie);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { entries: LedgerApiEntry[] };

    expect(body.entries.map((e) => e.id)).not.toContain(foreignLedgerId);
    expect(body.entries).toHaveLength(2);
    const olderIndex = body.entries.findIndex((entry) => entry.id === olderLedgerId);
    const newerIndex = body.entries.findIndex((entry) => entry.id === newerLedgerId);
    expect(olderIndex).toBeGreaterThanOrEqual(0);
    expect(newerIndex).toBeGreaterThanOrEqual(0);
    expect(newerIndex).toBeLessThan(olderIndex);

    expect(body.entries[newerIndex]).toEqual({
      id: newerLedgerId,
      proposalId: newer.id,
      idempotencyKey: newer.idempotencyKey,
      requested: newerRequested,
      confirmed: newerConfirmed,
      outcome: 'confirmed',
      attempts: 1,
      error: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      turnId: newer.turnId,
      accountId: 'acct_ledger_new',
      type: 'pause_keyword',
      target: { accountId: 'acct_ledger_new', keywordId: 'kw_pause_me' },
    });
    expect(Number.isNaN(Date.parse(body.entries[newerIndex]!.createdAt))).toBe(false);

    expect(body.entries[olderIndex]).toMatchObject({
      id: olderLedgerId,
      proposalId: older.id,
      idempotencyKey: older.idempotencyKey,
      requested: olderRequested,
      confirmed: null,
      outcome: 'failed',
      attempts: 5,
      error: 'server error',
      turnId: older.turnId,
      accountId: 'acct_ledger_old',
      type: 'add_negative_keyword',
      target: { accountId: 'acct_ledger_old', adGroupId: 'g1', keyword: 'old term', matchType: 'phrase' },
    });
  });
});
