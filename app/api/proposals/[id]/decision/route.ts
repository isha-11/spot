import { z } from 'zod';
import { withTransaction } from '../../../../../lib/db';
import { appendEvent } from '../../../../../lib/events';
import { VISITOR_COOKIE, readCookie, isVisitorId } from '../../../../../lib/demo';
import { newDecisionId } from '../../../../../lib/ids';
import type { ChangeType, Proposal, ProposalTarget } from '../../../../../lib/types';

export const dynamic = 'force-dynamic';

class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const decisionSchema = z.strictObject({
  action: z.enum(['approve', 'reject']),
  note: z.string().nullish(),
});

type ProposalRow = {
  id: string;
  turn_id: string;
  account_id: string;
  type: ChangeType;
  target: ProposalTarget;
  reason: string;
  evidence: Proposal['evidence'];
  state: Proposal['state'];
  validator_notes: string[];
  idempotency_key: string;
  created_at: Date | string;
  updated_at: Date | string;
};

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

function toProposal(row: ProposalRow): Proposal {
  return {
    id: row.id,
    turnId: row.turn_id,
    accountId: row.account_id,
    type: row.type,
    target: row.target,
    reason: row.reason,
    evidence: row.evidence,
    state: row.state,
    validatorNotes: Array.isArray(row.validator_notes) ? row.validator_notes : [],
    idempotencyKey: row.idempotency_key,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const ACTION_STATE = {
  approve: 'approved',
  reject: 'rejected',
} as const satisfies Record<'approve' | 'reject', Proposal['state']>;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

  const cookie = readCookie(request, VISITOR_COOKIE);
  if (!isVisitorId(cookie)) {
    return errorResponse(403, 'forbidden', 'a sandbox session is required');
  }
  const visitorId: string = cookie;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return errorResponse(400, 'bad_request', 'invalid JSON body');
  }

  const parsed = decisionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse(400, 'bad_request', formatZodIssues(parsed.error));
  }

  const action = parsed.data.action;

  let note: string | null = null;
  if (typeof parsed.data.note === 'string') {
    const trimmed = parsed.data.note.trim();
    if (trimmed.length > 1000) {
      return errorResponse(400, 'bad_request', 'note must be at most 1000 characters');
    }
    note = trimmed.length > 0 ? trimmed : null;
  }

  try {
    const proposal = await withTransaction(async (client) => {
      const newState = ACTION_STATE[action];
      // Only owned sandbox intent proposals are decidable; everything else looks absent.
      const locked = await client.query<ProposalRow>(
        `SELECT p.id, p.turn_id, p.account_id, p.type, p.target, p.reason, p.evidence, p.state,
                p.validator_notes, p.idempotency_key, p.created_at, p.updated_at
         FROM proposals p
         JOIN turns t ON t.id = p.turn_id
         JOIN intent_accounts ia ON ia.account_id = p.account_id
         WHERE p.id = $1
           AND p.intent_query_id IS NOT NULL
           AND p.type = 'add_negative_keyword'
           AND t.visitor_id = $2
           AND ia.visitor_id = $2
         FOR UPDATE OF p`,
        [id, visitorId],
      );
      if ((locked.rowCount ?? 0) === 0) {
        throw new ApiError(404, 'not_found', `proposal ${id} not found`);
      }
      if (locked.rows[0]!.state !== 'awaiting_approval') {
        throw new ApiError(
          409,
          'conflict',
          `proposal is ${locked.rows[0]!.state}, not awaiting_approval`,
        );
      }
      const updated = await client.query<ProposalRow>(
        `UPDATE proposals
         SET state = $2, updated_at = now()
         WHERE id = $1 AND state = 'awaiting_approval'
         RETURNING id, turn_id, account_id, type, target, reason, evidence, state,
                   validator_notes, idempotency_key, created_at, updated_at`,
        [id, newState],
      );
      const row = updated.rows[0]!;

      await client.query(
        `INSERT INTO decisions (id, proposal_id, action, note, edited_payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [newDecisionId(), id, action, note, null],
      );

      await appendEvent(
        row.turn_id,
        'proposal.decision',
        { proposalId: id, action, note },
        { client, notify: true },
      );

      return toProposal(row);
    });

    return Response.json({ proposal }, { status: 200 });
  } catch (error) {
    if (error instanceof ApiError) {
      return errorResponse(error.status, error.code, error.message);
    }
    console.error('[proposal decision] unexpected error', error);
    return errorResponse(500, 'internal_error', 'unexpected error');
  }
}
