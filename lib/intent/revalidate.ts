import { query } from '../db';
import { MockAdsClient, MockAdsError, type NegativeRow, type SearchTermRow } from '../mock-ads-client';
import { IntentInputSchema, type IntentInput } from './contracts';
import { auditFingerprint, exclusionFor } from './guard';
import { simulateNegatives, type Negative, type QueryRow } from './matching';

export const STALE_PREFIX = 'stale: ';

export type Revalidation = { ok: true; ownWrite: boolean } | { ok: false; stale: string };

export type RevalidateClaim = {
  proposalId: string;
  turnId: string;
  accountId: string;
  type: string;
  requested: Record<string, unknown>;
  idempotencyKey: string;
  intentQueryId: string;
};

export type RevalidateOptions = {
  /**
   * True once an earlier write may already have reached the account (a retry after an
   * ambiguous failure, or a recovered claim). Only then may the exact negative this proposal
   * would add already exist; it is replayed through the idempotency key, never treated as new.
   */
  allowOwnWrite: boolean;
};

type Row = {
  type: string;
  account_id: string;
  target: Record<string, unknown>;
  idempotency_key: string;
  intent_query_id: string | null;
  turn_account: string | null;
  turn_visitor: string | null;
  acct_visitor: string | null;
  acct_input: unknown;
};

type AuditRow = {
  input: unknown;
  existing: unknown;
  fingerprint: string;
  findings: Array<{ queryId: string; decision: string }> | null;
  blocked: Array<{ queryId: string }> | null;
};

const stale = (reason: string): Revalidation => ({ ok: false, stale: reason });

function norm(text: string): string {
  return text.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function sameRequest(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = ['accountId', 'adGroupId', 'keyword', 'matchType'];
  const extra = [...Object.keys(a), ...Object.keys(b)].filter((k) => !keys.includes(k));
  if (extra.length > 0) return false;
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null));
}

function toNegative(row: NegativeRow, campaignId: string): Negative {
  return row.adGroupId
    ? { text: row.keyword, matchType: row.matchType, scope: 'adGroup', scopeId: row.adGroupId }
    : { text: row.keyword, matchType: row.matchType, scope: 'campaign', scopeId: campaignId };
}

function toRow(term: SearchTermRow): QueryRow {
  return {
    id: term.searchTermId,
    text: term.text,
    adGroupId: term.adGroupId,
    campaignId: term.campaignId,
    costCents: Math.round((term.metrics.cost ?? 0) * 100),
    qualifiedLeads: term.metrics.conversions ?? 0,
  };
}

function shiftDate(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Re-checks, immediately before a write, that one approved intent exclusion is still exactly
 * what the audit justified. Pure read: never writes. Returns a stale verdict for any drift or
 * inconsistency; throws only for transient transport failures so the caller can retry.
 * Other proposals' approvals are deliberately not consulted.
 */
export async function revalidateIntentProposal(
  claim: RevalidateClaim,
  mock: MockAdsClient,
  options: RevalidateOptions,
): Promise<Revalidation> {
  const found = await query<Row>(
    `SELECT p.type, p.account_id, p.target, p.idempotency_key, p.intent_query_id,
            t.account_id AS turn_account, t.visitor_id AS turn_visitor,
            ia.visitor_id AS acct_visitor, ia.input AS acct_input
     FROM proposals p
     JOIN turns t ON t.id = p.turn_id
     LEFT JOIN intent_accounts ia ON ia.account_id = p.account_id
     WHERE p.id = $1`,
    [claim.proposalId],
  );
  const row = found.rows[0];
  if (!row) return stale('proposal no longer exists');
  if (row.intent_query_id !== claim.intentQueryId) return stale('proposal is not bound to this query');
  if (row.type !== 'add_negative_keyword' || claim.type !== 'add_negative_keyword') {
    return stale('proposal is not an exclusion');
  }
  if (!row.turn_visitor || !row.acct_visitor || row.turn_visitor !== row.acct_visitor) {
    return stale('proposal owner does not match the account owner');
  }
  if (row.turn_account !== row.account_id || claim.accountId !== row.account_id) {
    return stale('proposal account does not match its audit');
  }

  const audits = await query<AuditRow>(
    'SELECT input, existing, fingerprint, findings, blocked FROM intent_audits WHERE turn_id = $1',
    [claim.turnId],
  );
  const audit = audits.rows[0];
  if (!audit || !audit.findings) return stale('audit is missing');
  const auditInput = IntentInputSchema.safeParse(audit.input);
  if (!auditInput.success || !Array.isArray(audit.existing)) return stale('audit input is invalid');
  const input: IntentInput = auditInput.data;
  const auditExisting = audit.existing as Negative[];
  if (auditFingerprint(input, auditExisting) !== audit.fingerprint) return stale('audit fingerprint mismatch');

  const q = input.queries.find((x) => x.id === claim.intentQueryId);
  if (!q) return stale('approved query is not part of the audit');
  const finding = audit.findings.find((f) => f.queryId === q.id);
  if (!finding || finding.decision !== 'exclude' || (audit.blocked ?? []).some((b) => b.queryId === q.id)) {
    return stale('audit did not conclude exclude for this query');
  }
  if (claim.idempotencyKey !== `intent:${claim.turnId}:${q.id}` || row.idempotency_key !== claim.idempotencyKey) {
    return stale('idempotency key does not match the approved query');
  }

  const neg = exclusionFor(input, q.id);
  const expected = {
    accountId: row.account_id,
    adGroupId: q.adGroupId,
    keyword: q.text,
    matchType: 'exact',
  };
  if (neg.matchType !== 'exact' || neg.scope !== 'adGroup' || neg.scopeId !== q.adGroupId) {
    return stale('exclusion is not an exact ad group negative');
  }
  if (!sameRequest(row.target, expected) || !sameRequest(claim.requested, expected)) {
    return stale('requested change differs from the approved query');
  }

  const campaignId = input.business.id;
  let negativesRows: NegativeRow[];
  try {
    negativesRows = (await mock.getNegatives(row.account_id)).rows;
  } catch (error) {
    if (error instanceof MockAdsError && (error.status === 404 || error.status === 400)) {
      return stale('ad account not found');
    }
    throw error;
  }
  const current = negativesRows.map((n) => toNegative(n, campaignId));

  const ownPresent = negativesRows.some(
    (n) => n.adGroupId === q.adGroupId && n.matchType === 'exact' && norm(n.keyword) === norm(q.text),
  );
  if (ownPresent && options.allowOwnWrite) return { ok: true, ownWrite: true };

  const currentInput = IntentInputSchema.safeParse(row.acct_input);
  if (!currentInput.success) return stale('current account input is missing or invalid');
  if (auditFingerprint(currentInput.data, auditExisting) !== audit.fingerprint) {
    return stale('account input changed since the audit');
  }

  let terms: SearchTermRow[];
  try {
    terms = (
      await mock.getSearchTerms(row.account_id, { from: shiftDate(input.asOf, -29), to: input.asOf })
    ).rows;
  } catch (error) {
    if (error instanceof MockAdsError && (error.status === 404 || error.status === 400)) {
      return stale('ad account not found');
    }
    throw error;
  }
  const term = terms.find((t) => t.searchTermId === q.id);
  if (!term) return stale('search term no longer reported');
  if (
    norm(term.text) !== norm(q.text) ||
    term.adGroupId !== q.adGroupId ||
    term.campaignId !== campaignId
  ) {
    return stale('search term moved or changed');
  }
  if (!(term.metrics.conversions === 0)) return stale('search term now has qualified leads');

  const rows = terms.map(toRow);
  const before = simulateNegatives(rows, [], current);
  if (before.alreadyBlockedIds.includes(q.id)) return stale('search term is already blocked by a negative keyword');
  const sim = simulateNegatives(rows, [neg], current);
  if (sim.affectedIds.length !== 1 || sim.affectedIds[0] !== q.id) {
    return stale('exclusion would not affect exactly the approved search term');
  }
  return { ok: true, ownWrite: false };
}
