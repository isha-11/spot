import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { POST as decidePost } from '../app/api/proposals/[id]/decision/route';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { readEvents } from '../lib/events';
import { dbAvailable } from './helpers/db';
import { createProposal, deleteTurns, type CreateProposalInput } from './helpers/proposals';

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

describe.runIf(dbAvailable)('proposal decision API', () => {
  const turnIds: string[] = [];
  const accountId = 'acct_decision';

  async function seed(input: Partial<CreateProposalInput> = {}) {
    const proposal = await createProposal({
      accountId,
      state: 'awaiting_approval',
      target: {
        accountId,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      },
      ...input,
    });
    turnIds.push(proposal.turnId);
    return proposal;
  }

  async function decide(
    id: string,
    body: unknown,
    rawBody?: string,
  ): Promise<{ status: number; body: DecisionResponse }> {
    const request = new Request(`http://localhost/api/proposals/${id}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: rawBody ?? JSON.stringify(body),
    });
    const response = await decidePost(request, { params: Promise.resolve({ id }) });
    const json = (await response.json()) as DecisionResponse;
    return { status: response.status, body: json };
  }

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

  it('approves a proposal, stores a trimmed decision, and appends proposal.decision', async () => {
    const proposal = await seed();

    const { status, body } = await decide(proposal.id, {
      action: 'approve',
      note: '  looks good  ',
    });

    expect(status).toBe(200);
    expect(body.proposal).toMatchObject({
      id: proposal.id,
      turnId: proposal.turnId,
      accountId,
      type: 'add_negative_keyword',
      state: 'approved',
      idempotencyKey: proposal.idempotencyKey,
      target: proposal.target,
    });
    expect(body.proposal?.createdAt).toBeTruthy();
    expect(body.proposal?.updatedAt).toBeTruthy();

    const stored = await query<{ state: string }>('SELECT state FROM proposals WHERE id = $1', [
      proposal.id,
    ]);
    expect(stored.rows[0]?.state).toBe('approved');

    const decisions = await query<{
      action: string;
      note: string | null;
      edited_payload: unknown;
    }>('SELECT action, note, edited_payload FROM decisions WHERE proposal_id = $1', [proposal.id]);
    expect(decisions.rows).toHaveLength(1);
    expect(decisions.rows[0]).toEqual({
      action: 'approve',
      note: 'looks good',
      edited_payload: null,
    });

    const events = await readEvents(proposal.turnId);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('proposal.decision');
    expect(events[0]?.payload).toEqual({
      proposalId: proposal.id,
      action: 'approve',
      note: 'looks good',
    });
  });

  it('rejects a proposal with a null note when omitted', async () => {
    const proposal = await seed();

    const { status, body } = await decide(proposal.id, { action: 'reject' });
    expect(status).toBe(200);
    expect(body.proposal?.state).toBe('rejected');

    const decisions = await query<{
      action: string;
      note: string | null;
      edited_payload: unknown;
    }>('SELECT action, note, edited_payload FROM decisions WHERE proposal_id = $1', [proposal.id]);
    expect(decisions.rows[0]).toEqual({
      action: 'reject',
      note: null,
      edited_payload: null,
    });

    const events = await readEvents(proposal.turnId);
    expect(events[0]?.payload).toEqual({
      proposalId: proposal.id,
      action: 'reject',
      note: null,
    });
  });

  it('edits a proposal by merging editedPayload over the original target without touching it', async () => {
    const proposal = await seed();

    const { status, body } = await decide(proposal.id, {
      action: 'edit',
      note: '  use the edited term  ',
      editedPayload: { keyword: 'free coffee vouchers edited' },
    });

    expect(status).toBe(200);
    expect(body.proposal?.state).toBe('edited');
    expect(body.proposal?.target).toEqual(proposal.target);

    const stored = await query<{ state: string; target: Record<string, unknown> }>(
      'SELECT state, target FROM proposals WHERE id = $1',
      [proposal.id],
    );
    expect(stored.rows[0]?.state).toBe('edited');
    expect(stored.rows[0]?.target).toEqual(proposal.target);

    const decisions = await query<{
      action: string;
      note: string | null;
      edited_payload: Record<string, unknown>;
    }>('SELECT action, note, edited_payload FROM decisions WHERE proposal_id = $1', [proposal.id]);
    expect(decisions.rows[0]).toEqual({
      action: 'edit',
      note: 'use the edited term',
      edited_payload: {
        accountId,
        adGroupId: 'g1',
        keyword: 'free coffee vouchers edited',
        matchType: 'phrase',
      },
    });

    const events = await readEvents(proposal.turnId);
    expect(events[0]?.payload).toEqual({
      proposalId: proposal.id,
      action: 'edit',
      note: 'use the edited term',
    });
  });

  it('validates bodies with 400 JSON errors and leaves the proposal awaiting_approval', async () => {
    const proposal = await seed();

    const missingEdit = await decide(proposal.id, { action: 'edit' });
    expect(missingEdit.status).toBe(400);
    expect(missingEdit.body.error?.code).toBe('bad_request');
    expect(missingEdit.body.error?.message).toContain('editedPayload');

    const unchanged = await decide(proposal.id, {
      action: 'edit',
      editedPayload: { keyword: 'free coffee vouchers' },
    });
    expect(unchanged.status).toBe(400);
    expect(unchanged.body.error?.code).toBe('bad_request');

    const badAction = await decide(proposal.id, { action: 'explode' });
    expect(badAction.status).toBe(400);
    expect(badAction.body.error?.code).toBe('bad_request');

    const badNote = await decide(proposal.id, { action: 'approve', note: 42 });
    expect(badNote.status).toBe(400);

    const longNote = await decide(proposal.id, { action: 'approve', note: 'x'.repeat(1001) });
    expect(longNote.status).toBe(400);
    expect(longNote.body.error?.code).toBe('bad_request');

    const malformed = await decide(proposal.id, null, '{not json');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error?.code).toBe('bad_request');

    const stored = await query<{ state: string }>('SELECT state FROM proposals WHERE id = $1', [
      proposal.id,
    ]);
    expect(stored.rows[0]?.state).toBe('awaiting_approval');
    const decisions = await query('SELECT id FROM decisions WHERE proposal_id = $1', [proposal.id]);
    expect(decisions.rowCount).toBe(0);
    expect(await readEvents(proposal.turnId)).toEqual([]);
  });

  it('returns 404 for unknown proposals and 409 for a second decision', async () => {
    const missing = await decide('prop_missing', { action: 'approve' });
    expect(missing.status).toBe(404);
    expect(missing.body.error?.code).toBe('not_found');

    const proposal = await seed();
    const first = await decide(proposal.id, { action: 'approve' });
    expect(first.status).toBe(200);

    const second = await decide(proposal.id, { action: 'reject' });
    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('conflict');

    const decisions = await query('SELECT id FROM decisions WHERE proposal_id = $1', [proposal.id]);
    expect(decisions.rowCount).toBe(1);
    expect(await readEvents(proposal.turnId)).toHaveLength(1);
  });

  it('lets only one of two concurrent decisions win', async () => {
    const proposal = await seed();

    const results = await Promise.all([
      decide(proposal.id, { action: 'approve' }),
      decide(proposal.id, { action: 'reject' }),
    ]);

    const statuses = results.map((result) => result.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winner = results.find((result) => result.status === 200)!;
    const winningState = winner.body.proposal?.state;
    expect(['approved', 'rejected']).toContain(winningState);

    const stored = await query<{ state: string }>('SELECT state FROM proposals WHERE id = $1', [
      proposal.id,
    ]);
    expect(stored.rows[0]?.state).toBe(winningState);

    const decisions = await query<{ action: string }>(
      'SELECT action FROM decisions WHERE proposal_id = $1',
      [proposal.id],
    );
    expect(decisions.rows).toHaveLength(1);
    expect(decisions.rows[0]?.action).toBe(winningState === 'approved' ? 'approve' : 'reject');

    const events = await readEvents(proposal.turnId);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('proposal.decision');
  });
});
