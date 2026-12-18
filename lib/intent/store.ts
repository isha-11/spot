import type { PoolClient } from 'pg';
import { query } from '../db';
import { appendEvent } from '../events';
import { newProposalId } from '../ids';
import { checkFindings, type Finding, type IntentInput } from './contracts';
import { simulateNegatives, type Negative } from './matching';

export type Blocked = { queryId: string; reason: string };

export type StoredAudit = {
  input: IntentInput;
  existing: Negative[];
  fingerprint: string;
  raw: Finding[] | null;
  findings: Finding[] | null;
  blocked: Blocked[] | null;
};

type AuditRow = {
  input: IntentInput;
  existing: Negative[];
  fingerprint: string;
  raw: Finding[] | null;
  findings: Finding[] | null;
  blocked: Blocked[] | null;
};

function toAudit(row: AuditRow): StoredAudit {
  return {
    input: row.input,
    existing: row.existing ?? [],
    fingerprint: row.fingerprint,
    raw: row.raw ?? null,
    findings: row.findings ?? null,
    blocked: row.blocked ?? null,
  };
}

export async function loadAudit(turnId: string): Promise<StoredAudit | null> {
  const result = await query<AuditRow>(
    'SELECT input, existing, fingerprint, raw, findings, blocked FROM intent_audits WHERE turn_id = $1',
    [turnId],
  );
  return result.rows[0] ? toAudit(result.rows[0]) : null;
}

/** Registers an audit for an existing turn. Idempotent; a different payload never overwrites. */
export async function insertAudit(
  client: PoolClient,
  turnId: string,
  input: IntentInput,
  existing: Negative[],
  fingerprint: string,
): Promise<void> {
  await client.query(
    `INSERT INTO intent_audits (turn_id, input, existing, fingerprint)
     VALUES ($1, $2::jsonb, $3::jsonb, $4)
     ON CONFLICT (turn_id) DO NOTHING`,
    [turnId, JSON.stringify(input), JSON.stringify(existing), fingerprint],
  );
}

function shiftDate(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function existingProposalIds(client: PoolClient, turnId: string): Promise<string[]> {
  const rows = await client.query<{ id: string }>(
    `SELECT id FROM proposals WHERE turn_id = $1 AND intent_query_id IS NOT NULL
     ORDER BY created_at, intent_query_id`,
    [turnId],
  );
  return rows.rows.map((r) => r.id);
}

/**
 * Persists audit output once under the turn lock and creates review proposals
 * for final `exclude` findings. Must run inside the caller's transaction; any
 * guard violation throws so the caller rolls everything back. Replays return
 * the proposal ids of the first successful call.
 */
export async function finishAudit(
  client: PoolClient,
  turnId: string,
  raw: Finding[],
  findings: Finding[],
  blocked: Blocked[],
): Promise<string[]> {
  const turn = await client.query<{ account_id: string }>(
    'SELECT account_id FROM turns WHERE id = $1 FOR UPDATE',
    [turnId],
  );
  if (!turn.rows[0]) throw new Error(`turn ${turnId} not found`);
  const accountId = turn.rows[0].account_id;

  const auditRes = await client.query<AuditRow>(
    'SELECT input, existing, fingerprint, raw, findings, blocked FROM intent_audits WHERE turn_id = $1 FOR UPDATE',
    [turnId],
  );
  if (!auditRes.rows[0]) throw new Error(`no intent audit for turn ${turnId}`);
  const audit = toAudit(auditRes.rows[0]);
  if (audit.findings !== null) return existingProposalIds(client, turnId);

  const problems = checkFindings(audit.input, findings);
  if (problems.length > 0) throw new Error(`invalid findings: ${problems.join('; ')}`);

  const byId = new Map(audit.input.queries.map((q) => [q.id, q]));
  for (const b of blocked) {
    if (!byId.has(b.queryId)) throw new Error(`blocked unknown query ${b.queryId}`);
  }
  const blockedIds = new Set(blocked.map((b) => b.queryId));

  const seenKeys = new Set<string>();
  const excludes: Array<{ finding: Finding; q: IntentInput['queries'][number] }> = [];
  for (const f of findings) {
    if (f.decision !== 'exclude') continue;
    const q = byId.get(f.queryId)!;
    if (blockedIds.has(q.id)) throw new Error(`exclude ${q.id} was blocked by guard`);
    if (q.qualifiedLeads > 0) throw new Error(`exclude ${q.id} has qualified leads`);
    const sim = simulateNegatives(
      [{ id: q.id, text: q.text, adGroupId: q.adGroupId, campaignId: audit.input.business.id, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads }],
      [],
      audit.existing,
    );
    if (sim.alreadyBlockedIds.length > 0) throw new Error(`exclude ${q.id} already blocked by an existing negative`);
    const key = `${q.adGroupId}\u0000${q.text.normalize('NFC').toLowerCase().trim()}`;
    if (seenKeys.has(key)) throw new Error(`duplicate exclusion of "${q.text}" in ${q.adGroupId}`);
    seenKeys.add(key);
    excludes.push({ finding: f, q });
  }

  await client.query(
    `UPDATE intent_audits SET raw = $2::jsonb, findings = $3::jsonb, blocked = $4::jsonb WHERE turn_id = $1`,
    [turnId, JSON.stringify(raw), JSON.stringify(findings), JSON.stringify(blocked)],
  );

  const ids: string[] = [];
  for (const { finding, q } of excludes) {
    const id = newProposalId();
    const target = { accountId, adGroupId: q.adGroupId, keyword: q.text, matchType: 'exact' as const };
    const evidence = {
      rows: [
        {
          source: 'search_term' as const,
          id: q.id,
          values: {
            query: q.text,
            clicks: q.clicks,
            costCents: q.costCents,
            qualifiedLeads: q.qualifiedLeads,
            daysObserved: q.daysObserved,
          },
        },
      ],
      metrics: { clicks: q.clicks, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads },
      window: { from: shiftDate(audit.input.asOf, -Math.max(q.daysObserved - 1, 0)), to: audit.input.asOf },
    };
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO proposals
         (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key, intent_query_id)
       VALUES ($1, $2, $3, 'add_negative_keyword', $4::jsonb, $5, $6::jsonb, 'awaiting_approval', '[]'::jsonb, $7, $8)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        id,
        turnId,
        accountId,
        JSON.stringify(target),
        finding.reason,
        JSON.stringify(evidence),
        `intent:${turnId}:${q.id}`,
        q.id,
      ],
    );
    if (!inserted.rows[0]) throw new Error(`proposal key collision for ${q.id}`);
    await appendEvent(
      turnId,
      'proposal.created',
      { proposalId: id, type: 'add_negative_keyword', target, reason: finding.reason },
      { client, notify: false },
    );
    ids.push(id);
  }
  return ids;
}
