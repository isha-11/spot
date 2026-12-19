import { z } from 'zod';
import { getTurnById, getTurnDecisions, getTurnLedger, getTurnProposals } from '../agent/store';
import { computeAuditWindows } from '../agent/windows';
import {
  SHOWCASE_ACCOUNT_ID,
  SHOWCASE_MODEL,
  SHOWCASE_TURN_ID,
  checkDemoCaps,
  ensureMockAccount,
  visitorIdFromRequest,
} from '../demo';
import { query, withTransaction } from '../db';
import { appendEvent } from '../events';
import { newTurnId } from '../ids';
import { defaultModelForProvider, getProvider } from '../llm/types';
import { MockAdsClient, MockAdsError, type NegativeRow } from '../mock-ads-client';
import type { Decision, LedgerEntry, Proposal, Turn } from '../types';
import { FindingSchema, IntentInputSchema, citableIds, type Finding, type IntentInput } from './contracts';
import { auditFingerprint } from './guard';
import type { Negative } from './matching';
import { insertAudit, loadAudit, type Blocked } from './store';

export const MAX_ANSWER_CHARS = 500;
export const MAX_FACTS = 40;
export const DEFAULT_OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash';

export class WebError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorBody(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export function auditModel(): string {
  const configured = (process.env.AGENT_MODEL ?? '').trim();
  if (configured) return configured;
  const provider = getProvider();
  return provider === 'openrouter' ? DEFAULT_OPENROUTER_MODEL : defaultModelForProvider(provider);
}

export function negativesFromMock(rows: NegativeRow[], campaignId: string): Negative[] {
  return rows.map((r) => ({
    text: r.keyword,
    matchType: r.matchType,
    scope: r.adGroupId ? 'adGroup' : 'campaign',
    scopeId: r.adGroupId ?? campaignId,
  }));
}

// ---------------------------------------------------------------------------
// Read access
// ---------------------------------------------------------------------------

export type TurnAccess = { turn: Turn; readOnly: boolean };

/**
 * A turn is readable if it is the public showcase or it belongs to the visitor
 * identified by the HttpOnly cookie. Everything else looks like it does not exist.
 */
export async function readableTurn(request: Request, id: string): Promise<TurnAccess | null> {
  const turn = await getTurnById(id);
  if (!turn) return null;
  if (turn.id === SHOWCASE_TURN_ID && turn.accountId === SHOWCASE_ACCOUNT_ID) return { turn, readOnly: true };
  const visitorId = visitorIdFromRequest(request);
  if (visitorId && turn.visitorId === visitorId) return { turn, readOnly: false };
  return null;
}

export type AuditView = {
  input: IntentInput;
  findings: Finding[] | null;
  blocked: Blocked[] | null;
  existing: Negative[];
};

export async function auditView(turnId: string): Promise<AuditView | null> {
  const audit = await loadAudit(turnId);
  if (!audit) return null;
  return { input: audit.input, findings: audit.findings, blocked: audit.blocked, existing: audit.existing };
}

export type ClarificationView = {
  previousTurnId: string;
  queryId: string;
  question: string;
  answer: string;
  previousFindings: Finding[];
};

export type TurnPayload = {
  turn: Turn;
  proposals: Proposal[];
  decisions: Decision[];
  ledger: LedgerEntry[];
  readOnly: boolean;
  audit: AuditView | null;
  clarification?: ClarificationView | null;
  latestReviewId?: string | null;
};

const StoredClarificationSchema = z.strictObject({
  previousTurnId: z.string().min(1).max(100),
  queryId: z.string().min(1).max(200),
  question: z.string().min(1).max(300),
  answer: z.string().min(1).max(MAX_ANSWER_CHARS),
});
type StoredClarification = z.infer<typeof StoredClarificationSchema>;

function canonicalQuestion(raw: string | undefined): string {
  return (raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * Context for a turn that was queued from a clarification. Reads the structured
 * record stored on its audit.requested event and re-verifies it against the
 * previous turn: same visitor and account, an older business version, and a
 * valid final investigate finding for that query with the same question.
 * Anything that does not check out yields null.
 */
async function clarificationView(turn: Turn): Promise<ClarificationView | null> {
  if (!turn.visitorId) return null;
  const event = await query<{ clarification: unknown; absent: boolean }>(
    `SELECT payload->'clarification' AS clarification, NOT (payload ? 'clarification') AS absent FROM events
     WHERE turn_id = $1 AND type = 'audit.requested' ORDER BY seq LIMIT 1`,
    [turn.id],
  );
  if (!event.rows[0]) return null;
  if (event.rows[0].absent) return legacyClarificationView(turn);
  const raw = event.rows[0].clarification;
  const parsed = StoredClarificationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const stored: StoredClarification = parsed.data;
  if (stored.previousTurnId === turn.id) return null;

  const previous = await query<{ findings: unknown; version: number | string | null; current: number | string | null }>(
    `SELECT a.findings,
            a.input->'business'->>'version' AS version,
            (SELECT c.input->'business'->>'version' FROM intent_audits c WHERE c.turn_id = $4) AS current
     FROM turns t JOIN intent_audits a ON a.turn_id = t.id
     WHERE t.id = $1 AND t.visitor_id = $2 AND t.account_id = $3`,
    [stored.previousTurnId, turn.visitorId, turn.accountId, turn.id],
  );
  const row = previous.rows[0];
  if (!row || row.findings === null) return null;
  if (!(Number(row.version) < Number(row.current))) return null;
  const findings = z.array(FindingSchema).safeParse(row.findings);
  if (!findings.success) return null;
  const match = findings.data.find((f) => f.queryId === stored.queryId && f.decision === 'investigate');
  if (!match || canonicalQuestion(match.question) !== stored.question) return null;
  return { ...stored, previousFindings: findings.data };
}

const LEGACY_FACT_PREFIX = 'The business owner answered the question "';
const LEGACY_FACT_INFIX = '" with: ';

/**
 * Backward compatibility for the first clarification of an original seeded demo
 * created before the structured record existed. Deliberately narrow: it only
 * answers when every link can be proven from stored data, and never guesses.
 */
async function legacyClarificationView(turn: Turn): Promise<ClarificationView | null> {
  if (!turn.visitorId) return null;
  const owner = [turn.visitorId, turn.accountId];
  const [versions, ownedOnes] = await Promise.all([
    query<{ id: string; version: string | null; input: IntentInput | null }>(
      `SELECT t.id, a.input->'business'->>'version' AS version,
              CASE WHEN t.id = $3 THEN a.input ELSE NULL END AS input
       FROM turns t JOIN intent_audits a ON a.turn_id = t.id
       WHERE t.visitor_id = $1 AND t.account_id = $2
         AND a.input->'business'->>'version' IN ('1', '2')`,
      [...owner, turn.id],
    ),
    query<{ id: string; model: string | null; input: IntentInput; findings: unknown }>(
      `SELECT t.id, t.model, a.input, a.findings
       FROM turns t JOIN intent_audits a ON a.turn_id = t.id
       WHERE t.visitor_id = $1 AND t.account_id = $2 AND a.input->'business'->>'version' = '1'`,
      owner,
    ),
  ]);
  const current = versions.rows.find((r) => r.id === turn.id);
  if (!current || current.version !== '2' || !current.input) return null;
  const earlier = await query<{ id: string }>(
    `SELECT t.id FROM turns t JOIN intent_audits a ON a.turn_id = t.id
     WHERE t.visitor_id = $1 AND t.account_id = $2 AND a.input->'business'->>'version' = '2'
       AND t.id <> $3
       AND (t.created_at, t.id) < (SELECT t2.created_at, t2.id FROM turns t2 WHERE t2.id = $3)`,
    [...owner, turn.id],
  );
  if (earlier.rows.length > 0 || ownedOnes.rows.length !== 1) return null;
  const prev = ownedOnes.rows[0]!;
  if (prev.model !== SHOWCASE_MODEL || prev.findings === null) return null;
  const findings = z.array(FindingSchema).safeParse(prev.findings);
  if (!findings.success) return null;

  const before = prev.input;
  const after = current.input;
  const added = after.business.facts.slice(before.business.facts.length);
  if (added.length !== 1 || after.business.facts.length !== before.business.facts.length + 1) return null;
  const sameFacts = before.business.facts.every((f, i) => JSON.stringify(f) === JSON.stringify(after.business.facts[i]));
  const strip = (i: IntentInput) => ({ ...i, business: { ...i.business, version: 0, facts: [] } });
  if (!sameFacts || JSON.stringify(strip(before)) !== JSON.stringify(strip(after))) return null;
  const fact = added[0]!;
  if (!fact.id.startsWith('f_clarification_2')) return null;

  const matches = findings.data.flatMap((f) => {
    if (f.decision !== 'investigate') return [];
    const question = canonicalQuestion(f.question);
    const prefix = `${LEGACY_FACT_PREFIX}${question}${LEGACY_FACT_INFIX}`;
    return question && fact.text.startsWith(prefix) ? [{ f, question, answer: fact.text.slice(prefix.length) }] : [];
  });
  if (matches.length !== 1) return null;
  const { f, question, answer } = matches[0]!;
  if (answer.length === 0 || answer.length > MAX_ANSWER_CHARS || cleanAnswer(answer) !== answer) return null;
  return { previousTurnId: prev.id, queryId: f.queryId, question, answer, previousFindings: findings.data };
}

/** Newest owned turn of the same account whose business version is higher than this turn's. */
async function supersedingTurnId(turn: Turn, version: number): Promise<string | null> {
  if (!turn.visitorId) return null;
  const result = await query<{ id: string }>(
    `SELECT t.id FROM turns t JOIN intent_audits a ON a.turn_id = t.id
     WHERE t.visitor_id = $1 AND t.account_id = $2
       AND (a.input->'business'->>'version')::int > $3
     ORDER BY (a.input->'business'->>'version')::int DESC, t.created_at DESC, t.id DESC LIMIT 1`,
    [turn.visitorId, turn.accountId, version],
  );
  return result.rows[0]?.id ?? null;
}

export async function turnPayload(access: TurnAccess): Promise<TurnPayload> {
  const id = access.turn.id;
  const [proposals, decisions, ledger, audit] = await Promise.all([
    getTurnProposals(id),
    getTurnDecisions(id),
    getTurnLedger(id),
    auditView(id),
  ]);
  const payload: TurnPayload = { turn: access.turn, proposals, decisions, ledger, readOnly: access.readOnly, audit };
  if (access.readOnly) return payload;
  payload.clarification = await clarificationView(access.turn);
  const latest = audit ? await supersedingTurnId(access.turn, audit.input.business.version) : null;
  payload.latestReviewId = latest;
  if (latest) payload.readOnly = true;
  return payload;
}

// ---------------------------------------------------------------------------
// Audit requests
// ---------------------------------------------------------------------------

export const AuditRequestSchema = z.strictObject({
  accountId: z.string().trim().min(1, 'accountId is required').max(100),
  clarification: z
    .strictObject({
      turnId: z.string().trim().min(1).max(100),
      queryId: z.string().trim().min(1).max(200),
      answer: z.string().max(MAX_ANSWER_CHARS * 4),
    })
    .optional(),
});
export type AuditRequest = z.infer<typeof AuditRequestSchema>;

function cleanAnswer(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function freshFactId(input: IntentInput, version: number): string {
  const used = citableIds(input);
  let id = `f_clarification_${version}`;
  for (let n = 2; used.has(id); n += 1) id = `f_clarification_${version}_${n}`;
  return id;
}

type Clarification = NonNullable<AuditRequest['clarification']>;

async function applyClarification(
  visitorId: string,
  accountId: string,
  current: IntentInput,
  clarification: Clarification,
): Promise<{ input: IntentInput; record: StoredClarification }> {
  const answer = cleanAnswer(clarification.answer);
  if (answer.length === 0) throw new WebError(400, 'bad_request', 'answer must not be empty');
  if (answer.length > MAX_ANSWER_CHARS) {
    throw new WebError(400, 'bad_request', `answer must be at most ${MAX_ANSWER_CHARS} characters`);
  }
  const owned = await query<{ account_id: string; visitor_id: string | null; status: string }>(
    'SELECT account_id, visitor_id, status FROM turns WHERE id = $1',
    [clarification.turnId],
  );
  const turn = owned.rows[0];
  if (!turn || turn.visitor_id !== visitorId || turn.account_id !== accountId) {
    throw new WebError(404, 'turn_not_found', `turn ${clarification.turnId} not found`);
  }
  const audit = await loadAudit(clarification.turnId);
  if (!audit || audit.findings === null) {
    throw new WebError(409, 'audit_not_ready', 'that audit has no findings yet');
  }
  const finding = audit.findings.find((f) => f.queryId === clarification.queryId && f.decision === 'investigate');
  if (!finding) {
    throw new WebError(409, 'not_investigate', 'that search was not flagged for a question');
  }
  if (audit.input.business.version !== current.business.version) {
    throw new WebError(409, 'stale_clarification', 'the business facts changed since that audit; answer the newest one');
  }
  if (!current.queries.some((q) => q.id === clarification.queryId)) {
    throw new WebError(409, 'not_investigate', 'that search is no longer part of the account');
  }
  if (current.business.facts.length >= MAX_FACTS) {
    throw new WebError(409, 'too_many_facts', 'this account has reached the limit of business facts');
  }

  const version = current.business.version + 1;
  const question = canonicalQuestion(finding.question);
  const next: IntentInput = {
    ...current,
    business: {
      ...current.business,
      version,
      facts: [
        ...current.business.facts,
        {
          id: freshFactId(current, version),
          text: `The business owner answered the question "${question}" with: ${answer}`,
        },
      ],
    },
  };
  const parsed = IntentInputSchema.safeParse(next);
  if (!parsed.success) throw new WebError(500, 'internal_error', 'clarification produced an invalid input');
  return {
    input: parsed.data,
    record: { previousTurnId: clarification.turnId, queryId: clarification.queryId, question, answer },
  };
}

/**
 * Creates a queued turn for an account owned by the visitor. With a clarification
 * the answer becomes a new business fact (version + 1) in the same transaction.
 */
export async function requestAudit(
  visitorId: string | null,
  request: AuditRequest,
  options: { mockAds?: MockAdsClient } = {},
): Promise<{ turnId: string }> {
  if (!visitorId) throw new WebError(404, 'account_not_found', `account ${request.accountId} not found`);
  const mockAds = options.mockAds ?? new MockAdsClient();

  const owned = await query<{ account_id: string }>(
    'SELECT account_id FROM intent_accounts WHERE account_id = $1 AND visitor_id = $2',
    [request.accountId, visitorId],
  );
  if (!owned.rows[0]) throw new WebError(404, 'account_not_found', `account ${request.accountId} not found`);
  const accountId = request.accountId;

  const early = await checkDemoCaps({ accountId, visitorId });
  if (early) throw new WebError(429, 'demo_cap', early.message);

  let existing: Negative[];
  try {
    const account = await query<{ input: IntentInput }>(
      'SELECT input FROM intent_accounts WHERE account_id = $1 AND visitor_id = $2',
      [accountId, visitorId],
    );
    const base = account.rows[0]!.input;
    await ensureMockAccount(mockAds, accountId, base);
    existing = negativesFromMock((await mockAds.getNegatives(accountId)).rows, base.business.id);
  } catch (error) {
    if (error instanceof MockAdsError) {
      throw new WebError(502, 'mock_ads_error', `mock ads error: ${error.message}`);
    }
    throw error;
  }

  const turnId = newTurnId();
  const model = auditModel();
  const event = await withTransaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`spot_sandbox:${visitorId}`]);
    const locked = await tx.query<{ input: IntentInput }>(
      'SELECT input FROM intent_accounts WHERE account_id = $1 AND visitor_id = $2 FOR UPDATE',
      [accountId, visitorId],
    );
    if (!locked.rows[0]) throw new WebError(404, 'account_not_found', `account ${accountId} not found`);
    let input = locked.rows[0].input;

    let record: StoredClarification | null = null;
    if (request.clarification) {
      const applied = await applyClarification(visitorId, accountId, input, request.clarification);
      input = applied.input;
      record = applied.record;
    }
    const violation = await checkDemoCaps({ accountId, visitorId });
    if (violation) throw new WebError(429, 'demo_cap', violation.message);

    if (request.clarification) {
      await tx.query('UPDATE intent_accounts SET input = $2::jsonb, updated_at = now() WHERE account_id = $1', [
        accountId,
        JSON.stringify(input),
      ]);
    }
    await tx.query(
      `INSERT INTO turns (id, account_id, visitor_id, agent_version, status, model)
       VALUES ($1, $2, $3, 'v1', 'queued', $4)`,
      [turnId, accountId, visitorId, model],
    );
    const windows = computeAuditWindows(input.asOf);
    const created = await appendEvent(
      turnId,
      'audit.requested',
      {
        accountId,
        from: windows.from,
        to: windows.to,
        agentVersion: 'v1',
        businessVersion: input.business.version,
        ...(record ? { clarification: record } : {}),
      },
      { client: tx, notify: false },
    );
    await insertAudit(tx, turnId, input, existing, auditFingerprint(input, existing));
    return created;
  });
  await query('SELECT pg_notify($1, $2)', [
    'turn_events',
    JSON.stringify({ turnId, seq: event.seq, type: event.type }),
  ]);
  return { turnId };
}
