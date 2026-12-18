import { query } from '../db';
import type {
  AgentVersion,
  Decision,
  DecisionAction,
  LedgerEntry,
  Proposal,
  ProposalEvidence,
  ProposalState,
  ProposalTarget,
  Turn,
  TurnStatus,
} from '../types';

export type TurnRow = {
  id: string;
  account_id: string;
  visitor_id: string | null;
  agent_version: AgentVersion;
  status: TurnStatus;
  model: string | null;
  lease_owner: string | null;
  lease_expires_at: Date | string | null;
  cost_usd: string | number;
  tokens_in: number;
  tokens_out: number;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
};

type ProposalRow = {
  id: string;
  turn_id: string;
  account_id: string;
  type: Proposal['type'];
  target: ProposalTarget;
  reason: string;
  evidence: ProposalEvidence;
  state: ProposalState;
  validator_notes: string[] | null;
  idempotency_key: string;
  created_at: Date | string;
  updated_at: Date | string;
};

type DecisionRow = {
  id: string;
  proposal_id: string;
  action: DecisionAction;
  note: string | null;
  edited_payload: ProposalTarget | null;
  created_at: Date | string;
};

type LedgerRow = {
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
};

export function toIso(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapTurnRow(row: TurnRow): Turn {
  return {
    id: row.id,
    accountId: row.account_id,
    visitorId: row.visitor_id,
    agentVersion: row.agent_version ?? 'v1',
    status: row.status,
    model: row.model,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: toIso(row.lease_expires_at),
    costUsd: Number(row.cost_usd ?? 0),
    tokensIn: Number(row.tokens_in ?? 0),
    tokensOut: Number(row.tokens_out ?? 0),
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
    completedAt: toIso(row.completed_at),
  };
}

export function mapProposalRow(row: ProposalRow): Proposal {
  return {
    id: row.id,
    turnId: row.turn_id,
    accountId: row.account_id,
    type: row.type,
    target: row.target,
    reason: row.reason,
    evidence: row.evidence,
    state: row.state,
    validatorNotes: row.validator_notes ?? [],
    idempotencyKey: row.idempotency_key,
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
  };
}

export function mapDecisionRow(row: DecisionRow): Decision {
  return {
    id: row.id,
    proposalId: row.proposal_id,
    action: row.action,
    note: row.note,
    editedPayload: row.edited_payload,
    createdAt: toIso(row.created_at)!,
  };
}

export function mapLedgerRow(row: LedgerRow): LedgerEntry {
  return {
    id: row.id,
    proposalId: row.proposal_id,
    idempotencyKey: row.idempotency_key,
    requested: row.requested ?? {},
    confirmed: row.confirmed,
    outcome: row.outcome,
    attempts: Number(row.attempts ?? 0),
    error: row.error,
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
  };
}

export async function getTurnById(id: string): Promise<Turn | null> {
  const result = await query<TurnRow>('SELECT * FROM turns WHERE id = $1', [id]);
  return result.rows[0] ? mapTurnRow(result.rows[0]) : null;
}

export async function getTurnProposals(turnId: string): Promise<Proposal[]> {
  const result = await query<ProposalRow>(
    `SELECT * FROM proposals WHERE turn_id = $1 ORDER BY created_at ASC, id ASC`,
    [turnId],
  );
  return result.rows.map(mapProposalRow);
}

export async function getTurnDecisions(turnId: string): Promise<Decision[]> {
  const result = await query<DecisionRow>(
    `SELECT d.* FROM decisions d
     JOIN proposals p ON p.id = d.proposal_id
     WHERE p.turn_id = $1
     ORDER BY d.created_at ASC, d.id ASC`,
    [turnId],
  );
  return result.rows.map(mapDecisionRow);
}

export async function getTurnLedger(turnId: string): Promise<LedgerEntry[]> {
  const result = await query<LedgerRow>(
    `SELECT l.* FROM ledger l
     JOIN proposals p ON p.id = l.proposal_id
     WHERE p.turn_id = $1
     ORDER BY l.created_at ASC, l.id ASC`,
    [turnId],
  );
  return result.rows.map(mapLedgerRow);
}
