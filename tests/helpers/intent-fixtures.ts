import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../../lib/db';
import { newTurnId } from '../../lib/ids';
import type { IntentInput } from '../../lib/intent/contracts';
import { auditFingerprint } from '../../lib/intent/guard';
import { scenarioForIntent, showcaseFindings, showcaseInput } from '../../lib/intent/showcase';
import { finishAudit, insertAudit } from '../../lib/intent/store';
import { MockAdsClient } from '../../lib/mock-ads-client';

export type IntentFixture = {
  visitorId: string;
  accountId: string;
  turnId: string;
  input: IntentInput;
  /** proposal id by intent query id */
  proposals: Record<string, string>;
};

export const EXCLUDE_QUERY = 'q_free_espresso_machine_home';

export function cookieHeader(visitorId: string): Record<string, string> {
  return { cookie: `spot_visitor=${visitorId}` };
}

/** Registers a mock account and persists an owned sandbox audit with its review proposals. */
export async function seedIntent(
  mock: MockAdsClient,
  options: { visitorId?: string; input?: IntentInput } = {},
): Promise<IntentFixture> {
  const visitorId = options.visitorId ?? randomUUID();
  const input = options.input ?? showcaseInput();
  const accountId = `sbx_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await mock.registerAccount(scenarioForIntent(input, accountId));
  await query(`INSERT INTO intent_accounts (account_id, visitor_id, input) VALUES ($1, $2, $3::jsonb)`, [
    accountId,
    visitorId,
    JSON.stringify(input),
  ]);
  const turnId = newTurnId();
  await query(`INSERT INTO turns (id, account_id, visitor_id, status) VALUES ($1, $2, $3, 'completed')`, [
    turnId,
    accountId,
    visitorId,
  ]);
  const findings = showcaseFindings();
  await withTransaction(async (client) => {
    await insertAudit(client, turnId, input, [], auditFingerprint(input, []));
    await finishAudit(client, turnId, findings, findings, []);
  });
  const rows = await query<{ id: string; intent_query_id: string }>(
    `SELECT id, intent_query_id FROM proposals WHERE turn_id = $1`,
    [turnId],
  );
  return {
    visitorId,
    accountId,
    turnId,
    input,
    proposals: Object.fromEntries(rows.rows.map((r) => [r.intent_query_id, r.id])),
  };
}

export async function setAccountInput(accountId: string, input: IntentInput): Promise<void> {
  await query(`UPDATE intent_accounts SET input = $2::jsonb WHERE account_id = $1`, [
    accountId,
    JSON.stringify(input),
  ]);
}

export async function setState(proposalId: string, state: string): Promise<void> {
  await query(`UPDATE proposals SET state = $2 WHERE id = $1`, [proposalId, state]);
}
