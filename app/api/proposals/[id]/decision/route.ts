import { z } from 'zod';
import { withTransaction } from '../../../../../lib/db';
import { appendEvent } from '../../../../../lib/events';
import { newDecisionId } from '../../../../../lib/ids';
import type { ChangeType, DecisionAction, Proposal, ProposalTarget } from '../../../../../lib/types';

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

type EditedPayloadInput = {
  accountId?: string;
  adGroupId?: string | null;
  keywordId?: string;
  keyword?: string;
  matchType?: 'exact' | 'phrase' | 'broad';
};

const editedPayloadSchema = z.object({
  accountId: z.string().trim().min(1).optional(),
  adGroupId: z.string().trim().min(1).nullable().optional(),
  keywordId: z.string().trim().min(1).optional(),
  keyword: z.string().trim().min(1).optional(),
  matchType: z.enum(['exact', 'phrase', 'broad']).optional(),
});

const decisionSchema = z.object({
  action: z.enum(['approve', 'edit', 'reject']),
  note: z.string().nullish(),
  editedPayload: editedPayloadSchema.nullish(),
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

function stripUndefined<T extends Record<string, unknown>>(input: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key as keyof T] = value as T[keyof T];
  }
  return out;
}

function targetsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const left = a[key] ?? null;
    const right = b[key] ?? null;
    if (left !== right) return false;
  }
  return true;
}

const ACTION_STATE: Record<DecisionAction, Proposal['state']> = {
  approve: 'approved',
  edit: 'edited',
  reject: 'rejected',
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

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

  const action = parsed.data.action as DecisionAction;
  const editedInputRaw = parsed.data.editedPayload;
  const editedInput: EditedPayloadInput | null =
    editedInputRaw && typeof editedInputRaw === 'object'
      ? stripUndefined(editedInputRaw as Record<string, unknown>) as EditedPayloadInput
      : null;

  if (action === 'edit' && (!editedInput || Object.keys(editedInput).length === 0)) {
    return errorResponse(400, 'bad_request', 'editedPayload is required for edit');
  }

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
      const updated = await client.query<ProposalRow>(
        `UPDATE proposals
         SET state = $2, updated_at = now()
         WHERE id = $1 AND state = 'awaiting_approval'
         RETURNING id, turn_id, account_id, type, target, reason, evidence, state,
                   validator_notes, idempotency_key, created_at, updated_at`,
        [id, newState],
      );

      if ((updated.rowCount ?? 0) === 0) {
        const existing = await client.query<{ state: string }>(
          `SELECT state FROM proposals WHERE id = $1`,
          [id],
        );
        if ((existing.rowCount ?? 0) === 0) {
          throw new ApiError(404, 'not_found', `proposal ${id} not found`);
        }
        throw new ApiError(
          409,
          'conflict',
          `proposal is ${existing.rows[0]!.state}, not awaiting_approval`,
        );
      }

      const row = updated.rows[0]!;
      let editedPayload: ProposalTarget | null = null;

      if (action === 'edit') {
        const original = row.target as Record<string, unknown>;
        const merged = { ...original, ...(editedInput as Record<string, unknown>) };
        if (targetsEqual(original, merged)) {
          throw new ApiError(
            400,
            'bad_request',
            'editedPayload must change at least one field',
          );
        }
        editedPayload = merged as ProposalTarget;
      }

      await client.query(
        `INSERT INTO decisions (id, proposal_id, action, note, edited_payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          newDecisionId(),
          id,
          action,
          note,
          editedPayload === null ? null : JSON.stringify(editedPayload),
        ],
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
