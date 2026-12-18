import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { readEvents } from '../lib/events';
import { MockAdsClient } from '../lib/mock-ads-client';
import { startApplierLoop } from '../worker/applier-loop';
import { dbAvailable } from './helpers/db';
import { startMockServer, type MockServer } from './helpers/mock-server';
import {
  createProposal,
  deleteTurns,
  makeAccountSpec,
  TEST_TOKEN,
} from './helpers/proposals';

const ACCOUNT_ID = 'acct_loop';

describe.runIf(dbAvailable)('applier loop', () => {
  let server: MockServer;
  let client: MockAdsClient;
  const turnIds: string[] = [];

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

  it('processes a pending approved proposal and stops cleanly', async () => {
    const proposal = await createProposal({
      accountId: ACCOUNT_ID,
      state: 'approved',
      target: {
        accountId: ACCOUNT_ID,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
    });
    turnIds.push(proposal.turnId);

    const controller = new AbortController();
    const errors: unknown[] = [];
    const loopPromise = startApplierLoop({
      pollIntervalMs: 15,
      client,
      signal: controller.signal,
      onError: (error) => errors.push(error),
      applierOptions: {
        sleep: async () => {},
        random: () => 0,
        readBackTimeoutMs: 500,
      },
    });

    const deadline = Date.now() + 3000;
    let state = await proposalState(proposal.id);
    while (state !== 'confirmed' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      state = await proposalState(proposal.id);
    }
    expect(state).toBe('confirmed');
    expect(errors).toEqual([]);

    controller.abort();
    const stopped = await Promise.race([
      loopPromise.then(() => 'stopped'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 500)),
    ]);
    expect(stopped).toBe('stopped');

    const ledger = await query<{ outcome: string; attempts: number; confirmed: unknown }>(
      'SELECT outcome, attempts, confirmed FROM ledger WHERE proposal_id = $1',
      [proposal.id],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({ outcome: 'confirmed', attempts: 1 });
    expect(ledger.rows[0]?.confirmed).toMatchObject({
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
      adGroupId: 'g1',
    });

    const negatives = await client.getNegatives(ACCOUNT_ID);
    expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

    const events = await readEvents(proposal.turnId);
    expect(events.map((event) => event.type)).toEqual([
      'apply.started',
      'apply.attempt',
      'apply.confirmed',
      'ledger.updated',
    ]);
  });
});
