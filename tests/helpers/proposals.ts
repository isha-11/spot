import { query } from '../../lib/db';
import { newProposalId, newTurnId } from '../../lib/ids';
import { buildScenario } from '../../lib/scenarios';
import type {
  ChangeType,
  Proposal,
  ProposalEvidence,
  ProposalState,
  ProposalTarget,
  ScenarioSpec,
} from '../../lib/types';

export const TEST_TOKEN = 'test-token';

export const DEFAULT_EVIDENCE: ProposalEvidence = {
  rows: [],
  metrics: {},
  window: { from: '2026-11-11', to: '2026-12-10' },
};

export function makeAccountSpec(id: string): ScenarioSpec {
  return buildScenario({
    id,
    name: `Test Account ${id}`,
    seed: 4242,
    asOf: '2026-12-10',
    targetCac: 50,
    days: 30,
    campaigns: [
      {
        id: 'c1',
        name: 'Core',
        dailyBudget: 20,
        adGroups: [
          {
            id: 'g1',
            name: 'Main',
            keywords: [
              {
                id: 'kw_pause_me',
                text: 'wholesale coffee beans',
                matchType: 'phrase',
                clicksPerDay: 2,
                cpc: 1.2,
                cvr: 0,
              },
              {
                id: 'kw_keep',
                text: 'coffee beans',
                matchType: 'exact',
                clicksPerDay: 2,
                cpc: 1.2,
                cvr: 0.1,
                valuePerConversion: 90,
              },
            ],
            searchTerms: [
              {
                id: 'st1',
                text: 'free coffee vouchers',
                keywordId: 'kw_keep',
                clicksPerDay: 1,
                cpc: 1,
                cvr: 0,
              },
            ],
          },
        ],
      },
    ],
  });
}

export async function createTurn(accountId: string): Promise<string> {
  const turnId = newTurnId();
  await query(
    `INSERT INTO turns (id, account_id, status) VALUES ($1, $2, 'completed')`,
    [turnId, accountId],
  );
  return turnId;
}

export type CreateProposalInput = {
  turnId?: string;
  accountId: string;
  type?: ChangeType;
  target?: ProposalTarget;
  state?: ProposalState;
  idempotencyKey?: string;
  reason?: string;
};

export async function createProposal(input: CreateProposalInput): Promise<Proposal> {
  const turnId = input.turnId ?? (await createTurn(input.accountId));
  const id = newProposalId();
  const type = input.type ?? 'add_negative_keyword';
  const target: ProposalTarget = input.target ?? {
    accountId: input.accountId,
    adGroupId: 'g1',
    keyword: 'free coffee vouchers',
    matchType: 'phrase',
  };
  const state = input.state ?? 'awaiting_approval';
  const idempotencyKey = input.idempotencyKey ?? `idem_${id}`;
  const reason = input.reason ?? 'test proposal';

  await query(
    `INSERT INTO proposals
       (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, '[]'::jsonb, $9)`,
    [
      id,
      turnId,
      input.accountId,
      type,
      JSON.stringify(target),
      reason,
      JSON.stringify(DEFAULT_EVIDENCE),
      state,
      idempotencyKey,
    ],
  );

  const createdAt = new Date().toISOString();
  return {
    id,
    turnId,
    accountId: input.accountId,
    type,
    target,
    reason,
    evidence: DEFAULT_EVIDENCE,
    state,
    validatorNotes: [],
    idempotencyKey,
    createdAt,
    updatedAt: createdAt,
  };
}

export async function deleteTurns(turnIds: string[]): Promise<void> {
  if (turnIds.length === 0) return;
  await query('DELETE FROM turns WHERE id = ANY($1::text[])', [turnIds]);
}
