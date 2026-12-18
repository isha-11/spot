import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as decidePost } from '../app/api/proposals/[id]/decision/route';
import { query } from '../lib/db';
import { readEvents } from '../lib/events';
import { MockAdsClient } from '../lib/mock-ads-client';
import { dbAvailable } from './helpers/db';
import { cookieHeader, EXCLUDE_QUERY, seedIntent, setAccountInput, type IntentFixture } from './helpers/intent-fixtures';
import { isolatedDb } from './helpers/isolated-db';
import { createProposal, TEST_TOKEN } from './helpers/proposals';
import { startMockServer, type MockServer } from './helpers/mock-server';

type DecisionResponse = {
  proposal?: {
    id: string;
    turnId: string;
    accountId: string;
    type: string;
    target: Record<string, unknown>;
    state: string;
    idempotencyKey: string;
    createdAt: string;
    updatedAt: string;
  };
  error?: { code: string; message: string };
};

describe.runIf(dbAvailable)('proposal decision API (owned sandbox intent proposals)', () => {
  const db = isolatedDb('spot_decision');
  let server: MockServer;
  let mock: MockAdsClient;
  let fx: IntentFixture;
  let proposalId: string;

  async function decide(
    id: string,
    body: unknown,
    options: { rawBody?: string; visitorId?: string | null } = {},
  ): Promise<{ status: number; body: DecisionResponse }> {
    const visitorId = options.visitorId === undefined ? fx.visitorId : options.visitorId;
    const request = new Request(`http://localhost/api/proposals/${id}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(visitorId ? cookieHeader(visitorId) : {}) },
      body: options.rawBody ?? JSON.stringify(body),
    });
    const response = await decidePost(request, { params: Promise.resolve({ id }) });
    const json = (await response.json()) as DecisionResponse;
    return { status: response.status, body: json };
  }

  beforeAll(async () => {
    await db.setup();
    server = await startMockServer({ staticToken: TEST_TOKEN });
    mock = new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN });
  });

  beforeEach(async () => {
    fx = await seedIntent(mock);
    proposalId = fx.proposals[EXCLUDE_QUERY]!;
  });

  afterAll(async () => {
    await server.close();
    await db.teardown();
  });

  async function stored() {
    const r = await query<{ state: string; target: Record<string, unknown> }>(
      'SELECT state, target FROM proposals WHERE id = $1',
      [proposalId],
    );
    return r.rows[0]!;
  }
  async function decisionRows(id = proposalId) {
    return (await query('SELECT action, note, edited_payload FROM decisions WHERE proposal_id = $1', [id])).rows;
  }

  it('approves an owned proposal, stores a trimmed decision, and appends proposal.decision', async () => {
    const before = await stored();
    const { status, body } = await decide(proposalId, { action: 'approve', note: '  looks good  ' });

    expect(status).toBe(200);
    expect(body.proposal).toMatchObject({
      id: proposalId,
      turnId: fx.turnId,
      accountId: fx.accountId,
      type: 'add_negative_keyword',
      state: 'approved',
      target: before.target,
    });
    expect((await stored()).state).toBe('approved');
    expect(await decisionRows()).toEqual([{ action: 'approve', note: 'looks good', edited_payload: null }]);

    const events = (await readEvents(fx.turnId)).filter((e) => e.type === 'proposal.decision');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ proposalId, action: 'approve', note: 'looks good' });
  });

  it('rejects a proposal with a null note when omitted', async () => {
    const { status, body } = await decide(proposalId, { action: 'reject' });
    expect(status).toBe(200);
    expect(body.proposal?.state).toBe('rejected');
    expect(await decisionRows()).toEqual([{ action: 'reject', note: null, edited_payload: null }]);
  });

  it('refuses edits and unknown fields without changing anything', async () => {
    const before = await stored();
    const edit = await decide(proposalId, {
      action: 'edit',
      editedPayload: { keyword: 'anything', matchType: 'broad', adGroupId: null },
    });
    expect(edit.status).toBe(400);
    expect(edit.body.error?.code).toBe('bad_request');

    const sneaky = await decide(proposalId, { action: 'approve', editedPayload: { matchType: 'broad' } });
    expect(sneaky.status).toBe(400);

    expect(await stored()).toEqual(before);
    expect(await decisionRows()).toEqual([]);
  });

  it('validates bodies with 400 JSON errors and leaves the proposal awaiting_approval', async () => {
    const badAction = await decide(proposalId, { action: 'explode' });
    expect(badAction.status).toBe(400);
    expect(badAction.body.error?.code).toBe('bad_request');
    expect((await decide(proposalId, { action: 'approve', note: 42 })).status).toBe(400);
    const longNote = await decide(proposalId, { action: 'approve', note: 'x'.repeat(1001) });
    expect(longNote.status).toBe(400);
    const malformed = await decide(proposalId, null, { rawBody: '{not json' });
    expect(malformed.status).toBe(400);

    expect((await stored()).state).toBe('awaiting_approval');
    expect(await decisionRows()).toEqual([]);
    expect((await readEvents(fx.turnId)).filter((e) => e.type === 'proposal.decision')).toEqual([]);
  });

  it('returns 404 for unknown proposals and 409 for a second decision', async () => {
    const missing = await decide('prop_missing', { action: 'approve' });
    expect(missing.status).toBe(404);
    expect(missing.body.error?.code).toBe('not_found');

    expect((await decide(proposalId, { action: 'approve' })).status).toBe(200);
    const second = await decide(proposalId, { action: 'reject' });
    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('conflict');
    expect(await decisionRows()).toHaveLength(1);
    expect((await readEvents(fx.turnId)).filter((e) => e.type === 'proposal.decision')).toHaveLength(1);
  });

  it('lets only one of two concurrent decisions win', async () => {
    const results = await Promise.all([
      decide(proposalId, { action: 'approve' }),
      decide(proposalId, { action: 'reject' }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);

    const winner = results.find((r) => r.status === 200)!;
    const winningState = winner.body.proposal?.state;
    expect(['approved', 'rejected']).toContain(winningState);
    expect((await stored()).state).toBe(winningState);
    const decisions = await decisionRows();
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ action: winningState === 'approved' ? 'approve' : 'reject' });
    expect((await readEvents(fx.turnId)).filter((e) => e.type === 'proposal.decision')).toHaveLength(1);
  });

  it('requires the visitor cookie', async () => {
    const none = await decide(proposalId, { action: 'approve' }, { visitorId: null });
    expect(none.status).toBe(403);
    const notUuid = await decide(proposalId, { action: 'approve' }, { visitorId: 'visitor-1' });
    expect(notUuid.status).toBe(403);
    expect((await stored()).state).toBe('awaiting_approval');
  });

  it("hides another visitor's proposal behind 404 and never mutates it", async () => {
    const other = await decide(proposalId, { action: 'approve' }, { visitorId: randomUUID() });
    expect(other.status).toBe(404);
    expect((await stored()).state).toBe('awaiting_approval');
    expect(await decisionRows()).toEqual([]);
  });

  it('404s when the turn owner or the account owner differs from the cookie', async () => {
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [fx.turnId, randomUUID()]);
    expect((await decide(proposalId, { action: 'reject' })).status).toBe(404);
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [fx.turnId, fx.visitorId]);

    await query('UPDATE intent_accounts SET visitor_id = $2 WHERE account_id = $1', [fx.accountId, randomUUID()]);
    expect((await decide(proposalId, { action: 'reject' })).status).toBe(404);
    expect((await stored()).state).toBe('awaiting_approval');
  });

  it('404s for legacy proposals, even for the same visitor', async () => {
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [fx.turnId, fx.visitorId]);
    const legacy = await createProposal({ accountId: fx.accountId });
    await query('UPDATE turns SET visitor_id = $2 WHERE id = $1', [legacy.turnId, fx.visitorId]);
    const res = await decide(legacy.id, { action: 'approve' });
    expect(res.status).toBe(404);
    const row = await query<{ state: string }>('SELECT state FROM proposals WHERE id = $1', [legacy.id]);
    expect(row.rows[0]?.state).toBe('awaiting_approval');
    expect(await decisionRows(legacy.id)).toEqual([]);
  });

  it('allows rejecting a proposal whose account input has gone stale', async () => {
    await setAccountInput(fx.accountId, { ...fx.input, asOf: '2026-12-17' });
    const res = await decide(proposalId, { action: 'reject', note: 'stale' });
    expect(res.status).toBe(200);
    expect(res.body.proposal?.state).toBe('rejected');
  });
});
