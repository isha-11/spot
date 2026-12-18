import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GET as ledgerGet } from '../app/api/ledger/route';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { newLedgerId } from '../lib/ids';
import { dbAvailable } from './helpers/db';
import { createProposal, deleteTurns } from './helpers/proposals';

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
  const turnIds: string[] = [];

  beforeAll(async () => {
    await runMigrations();
  });

  afterEach(async () => {
    const ids = turnIds.splice(0, turnIds.length);
    await deleteTurns(ids);
  });

  afterAll(async () => {
    await closeDb();
  });

  it('returns ledger entries newest first joined with proposal fields', async () => {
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
    turnIds.push(older.turnId, newer.turnId);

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

    const response = await ledgerGet();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { entries: LedgerApiEntry[] };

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
