import { query } from '../../../lib/db';
import type { ChangeType, LedgerEntry, ProposalTarget } from '../../../lib/types';

export const dynamic = 'force-dynamic';

type LedgerJoinRow = {
  id: string;
  proposal_id: string;
  idempotency_key: string;
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown> | null;
  outcome: LedgerEntry['outcome'];
  attempts: number;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  turn_id: string;
  account_id: string;
  type: ChangeType;
  target: ProposalTarget;
};

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function GET(): Promise<Response> {
  try {
    const result = await query<LedgerJoinRow>(
      `SELECT l.id, l.proposal_id, l.idempotency_key, l.requested, l.confirmed, l.outcome,
              l.attempts, l.error, l.created_at, l.updated_at,
              p.turn_id, p.account_id, p.type, p.target
       FROM ledger l
       JOIN proposals p ON p.id = l.proposal_id
       ORDER BY l.created_at DESC, l.id DESC`,
    );

    const entries = result.rows.map((row) => ({
      id: row.id,
      proposalId: row.proposal_id,
      idempotencyKey: row.idempotency_key,
      requested: row.requested ?? {},
      confirmed: row.confirmed ?? null,
      outcome: row.outcome,
      attempts: Number(row.attempts),
      error: row.error,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      turnId: row.turn_id,
      accountId: row.account_id,
      type: row.type,
      target: row.target,
    }));

    return Response.json({ entries }, { status: 200 });
  } catch (error) {
    console.error('[ledger] unexpected error', error);
    return errorResponse(500, 'internal_error', 'unexpected error');
  }
}
