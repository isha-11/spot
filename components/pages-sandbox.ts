import type { Decision as DecisionRecord, LedgerEntry, Proposal, Turn } from '../lib/types';
import { checkFindings, type Finding, type IntentInput } from '../lib/intent/contracts';
import { claimIssue } from '../lib/intent/claims';
import { simulateNegatives, type Negative, type QueryRow } from '../lib/intent/matching';
import { demoStory, type DemoStoryId } from '../lib/intent/stories';
import { exclusionSupport } from '../lib/intent/support';
import type { ApiResult } from './api';
import { NARROW_NO, NARROW_YES } from './clarify-scope';
import type { IntentAudit } from './intent-view';
import type { Clarification } from './review-change';
import type { TurnPayload } from './TurnView';

/**
 * Static, browser-only walkthrough that stands in for the server endpoints used by
 * TryButton, StorySwitcher, IntentRow and TurnView. Nothing here touches the network,
 * an account, the environment or a model. Every turn is built from the hand-written
 * demo stories and the pure matching, support and claim checks. Only user choices are
 * stored (localStorage, one key per story), never turns.
 */

export const PAGES_STORIES: readonly DemoStoryId[] = ['northwind', 'northpeak', 'coolbreeze'];
export const PAGES_SANDBOX_MODEL = 'prepared-walkthrough';

const REFURB_QUERY_ID = 'q_refurbished_commercial_machine';
const REFURB_QUESTION = 'Does Northwind sell refurbished commercial espresso machines?';
const OWNER_FACT_ID = 'f_clarification_2';
const MAX_NOTE = 1000;
const STORAGE_PREFIX = 'spot:pages-sandbox:v1:';
const T_BASE = '2026-12-16T09:00:00.000Z';
const T_ANSWERED = '2026-12-16T09:05:00.000Z';

type Answer = 'yes' | 'no';
type Action = 'approve' | 'reject';
type StoredDecision = { action: Action; note: string | null; at: string; turnId: string };
type State = { answer: Answer | null; decisions: Record<string, StoredDecision> };

export function pagesAccountId(story: DemoStoryId): string {
  return `pages-${story}`;
}

function storyOfAccount(accountId: unknown): DemoStoryId | null {
  return PAGES_STORIES.find((s) => pagesAccountId(s) === accountId) ?? null;
}

function fail<T>(status: number, error: string): ApiResult<T> {
  return { ok: false, status, error };
}

function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data };
}

// ---------------------------------------------------------------------------
// Turn construction (pure, deterministic)
// ---------------------------------------------------------------------------

type Built = {
  story: DemoStoryId;
  id: string;
  variant: Answer | null;
  audit: IntentAudit;
  proposals: { proposal: Proposal; queryId: string }[];
  clarification: Clarification | null;
  createdAt: string;
};

function negativeFor(input: IntentInput, queryId: string): Negative {
  const q = input.queries.find((x) => x.id === queryId)!;
  return { text: q.text.normalize('NFC').trim().replace(/\s+/g, ' '), matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId };
}

/**
 * Browser-safe subset of the server guard. An exclusion must cite a business fact, protect
 * queries with leads, block only its own search and be explicitly supported. Anything else
 * is turned into a block-reason row, never a proposal. Prose must pass the claim check.
 */
function prepare(input: IntentInput, raw: Finding[]): { findings: Finding[]; blocked: { queryId: string; reason: string }[] } {
  const problems = checkFindings(input, raw);
  if (problems.length > 0) throw new Error(`prepared findings invalid: ${problems[0]}`);
  const rows: QueryRow[] = input.queries.map((q) => ({
    id: q.id, text: q.text, adGroupId: q.adGroupId, campaignId: input.business.id, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads,
  }));
  const factIds = new Set(input.business.facts.map((f) => f.id));
  const blocked: { queryId: string; reason: string }[] = [];
  const findings = raw.map((f): Finding => {
    const q = input.queries.find((x) => x.id === f.queryId)!;
    const hold = (reason: string): Finding => {
      blocked.push({ queryId: f.queryId, reason });
      return { queryId: f.queryId, decision: 'investigate', reason: 'The evidence is not strong enough to exclude this search automatically.', factIds: f.factIds, question: 'Does this search match what the business actually offers?' };
    };
    if (f.decision === 'exclude') {
      if (!f.factIds.includes(q.id) || !f.factIds.some((c) => factIds.has(c))) return hold('Exclusion needs citations to the search and to a business fact.');
      if (q.qualifiedLeads > 0) return hold('This search has produced qualified leads, so it is protected.');
      const sim = simulateNegatives(rows, [negativeFor(input, q.id)], []);
      if (sim.affectedIds.length !== 1 || sim.affectedIds[0] !== q.id) return hold('The negative keyword would also block other searches.');
      if (exclusionSupport(input, f).kind !== 'supported') return hold('The cited business facts do not support this exclusion.');
    }
    if (claimIssue(input, f)) throw new Error(`prepared finding for ${f.queryId} failed the claim check`);
    return f;
  });
  return { findings, blocked };
}

function ownerFact(answer: Answer): { id: string; text: string } {
  const text = answer === 'yes' ? NARROW_YES : NARROW_NO;
  return { id: OWNER_FACT_ID, text: `The business owner answered the question "${REFURB_QUESTION}" with: ${text}` };
}

function baseTurnId(story: DemoStoryId): string {
  return story;
}

function variantTurnId(answer: Answer): string {
  return `northwind-${answer}`;
}

export function pagesTurnIds(story: DemoStoryId): string[] {
  return story === 'northwind' ? ['northwind', 'northwind-yes', 'northwind-no'] : [story];
}

function build(turnId: string): Built | null {
  const story = PAGES_STORIES.find((s) => pagesTurnIds(s).includes(turnId));
  if (!story) return null;
  const variant: Answer | null = turnId === 'northwind-yes' ? 'yes' : turnId === 'northwind-no' ? 'no' : null;
  const base = demoStory(story);
  const baseGuarded = prepare(base.input, base.findings);
  let input = base.input;
  let findings = baseGuarded.findings;
  let blocked = baseGuarded.blocked;
  let clarification: Clarification | null = null;
  if (variant) {
    const fact = ownerFact(variant);
    input = { ...base.input, business: { ...base.input.business, version: 2, facts: [...base.input.business.facts, fact] } };
    const refurb: Finding =
      variant === 'yes'
        ? {
            queryId: REFURB_QUERY_ID,
            decision: 'mismatch',
            reason:
              'The owner confirmed that refurbished commercial machines are sold, so the buyer is a fit. The landing page only describes new machines, so fix the destination instead of blocking the search.',
            factIds: [REFURB_QUERY_ID, OWNER_FACT_ID, 'ad_commercial_machines', 'page_generic_home'],
          }
        : {
            queryId: REFURB_QUERY_ID,
            decision: 'exclude',
            reason:
              'The owner confirmed that refurbished commercial machines are not sold, and this search has produced no qualified leads.',
            factIds: [REFURB_QUERY_ID, OWNER_FACT_ID, 'f_product', 'ad_commercial_machines'],
          };
    const next = prepare(input, base.findings.map((f) => (f.queryId === REFURB_QUERY_ID ? refurb : f)));
    findings = next.findings;
    blocked = next.blocked;
    clarification = {
      previousTurnId: baseTurnId(story),
      queryId: REFURB_QUERY_ID,
      question: REFURB_QUESTION,
      answer: variant === 'yes' ? NARROW_YES : NARROW_NO,
      previousFindings: baseGuarded.findings,
    };
  }
  const createdAt = variant ? T_ANSWERED : T_BASE;
  const blockedIds = new Set(blocked.map((b) => b.queryId));
  const accountId = pagesAccountId(story);
  const proposals = findings
    .filter((f) => f.decision === 'exclude' && !blockedIds.has(f.queryId))
    .map((f) => {
      const q = input.queries.find((x) => x.id === f.queryId)!;
      const proposal: Proposal = {
        id: `prop_${turnId}_${q.id}`,
        turnId,
        accountId,
        type: 'add_negative_keyword',
        target: { accountId, adGroupId: q.adGroupId, keyword: q.text, matchType: 'exact' },
        reason: f.reason,
        evidence: {
          rows: [{ source: 'search_term', id: q.id, values: { query: q.text, clicks: q.clicks, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads, daysObserved: q.daysObserved } }],
          metrics: { clicks: q.clicks, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads },
          window: { from: input.asOf, to: input.asOf },
        },
        state: 'awaiting_approval',
        validatorNotes: [],
        idempotencyKey: `pages:${turnId}:${q.id}`,
        createdAt,
        updatedAt: createdAt,
      };
      return { proposal, queryId: q.id };
    });
  return {
    story,
    id: turnId,
    variant,
    audit: { input, findings, blocked: blocked.length ? blocked : null, existing: [] },
    proposals,
    clarification,
    createdAt,
  };
}

function latestTurnId(story: DemoStoryId, state: State): string {
  return story === 'northwind' && state.answer ? variantTurnId(state.answer) : baseTurnId(story);
}

// ---------------------------------------------------------------------------
// Storage (one key per story, fail safe)
// ---------------------------------------------------------------------------

const unsynced = new Map<DemoStoryId, State>();

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : (globalThis.localStorage ?? null);
  } catch {
    return null;
  }
}

function emptyState(): State {
  return { answer: null, decisions: {} };
}

function validState(story: DemoStoryId, value: unknown): State | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some((k) => k !== 'answer' && k !== 'decisions' && k !== 'v')) return null;
  const answer = v.answer;
  if (answer !== null && answer !== 'yes' && answer !== 'no') return null;
  if (answer !== null && story !== 'northwind') return null;
  if (typeof v.decisions !== 'object' || v.decisions === null || Array.isArray(v.decisions)) return null;
  const allowedTurns = new Set(pagesTurnIds(story));
  const decisions: Record<string, StoredDecision> = {};
  for (const [queryId, raw] of Object.entries(v.decisions as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) return null;
    const d = raw as Record<string, unknown>;
    if (d.action !== 'approve' && d.action !== 'reject') return null;
    if (d.note !== null && (typeof d.note !== 'string' || d.note.length > MAX_NOTE)) return null;
    if (typeof d.at !== 'string' || Number.isNaN(Date.parse(d.at))) return null;
    if (typeof d.turnId !== 'string' || !allowedTurns.has(d.turnId)) return null;
    if (d.turnId.endsWith('-yes') && answer !== 'yes') return null;
    if (d.turnId.endsWith('-no') && answer !== 'no') return null;
    const owner = build(d.turnId)?.proposals.some((p) => p.queryId === queryId);
    if (!owner) return null;
    decisions[queryId] = { action: d.action, note: d.note as string | null, at: d.at, turnId: d.turnId };
  }
  return { answer, decisions };
}

function readState(story: DemoStoryId): State {
  const held = unsynced.get(story);
  if (held) return held;
  try {
    const raw = storage()?.getItem(STORAGE_PREFIX + story);
    if (raw) return validState(story, JSON.parse(raw)) ?? emptyState();
  } catch {
    // unreadable storage behaves like no saved choices
  }
  return emptyState();
}

function writeState(story: DemoStoryId, state: State): void {
  try {
    const s = storage();
    if (!s) throw new Error('no storage');
    s.setItem(STORAGE_PREFIX + story, JSON.stringify({ v: 1, ...state }));
    unsynced.delete(story);
  } catch {
    unsynced.set(story, state);
  }
}

/** Clears only this story's saved choices. Returns the id of its first turn. Unknown accounts change nothing. */
export function resetPagesStory(accountId: string): string {
  const story = storyOfAccount(accountId);
  if (!story) return baseTurnId('northwind');
  unsynced.delete(story);
  try {
    storage()?.removeItem(STORAGE_PREFIX + story);
  } catch {
    // nothing saved that we could remove
  }
  return baseTurnId(story);
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

function payloadFor(turnId: string): TurnPayload | null {
  const built = build(turnId);
  if (!built) return null;
  const { story } = built;
  const state = readState(story);
  const latest = latestTurnId(story, state);
  const isLatest = latest === turnId;
  const readOnly = !isLatest;
  const latestReviewId = !isLatest && state.answer ? latest : null;
  const proposals: Proposal[] = [];
  const decisions: DecisionRecord[] = [];
  const ledger: LedgerEntry[] = [];
  for (const { proposal, queryId } of built.proposals) {
    const saved = state.decisions[queryId];
    const applies = !!saved && (saved.turnId === turnId || (built.variant !== null && built.variant === state.answer));
    if (!applies) {
      proposals.push(proposal);
      continue;
    }
    const at = saved.at;
    const approved = saved.action === 'approve';
    proposals.push({ ...proposal, state: approved ? 'confirmed' : 'rejected', validatorNotes: ['Simulated in this browser. No real account was changed.'], updatedAt: at });
    decisions.push({ id: `dec_${turnId}_${queryId}`, proposalId: proposal.id, action: saved.action, note: saved.note, editedPayload: null, createdAt: at });
    if (approved) {
      ledger.push({
        id: `led_${turnId}_${queryId}`,
        proposalId: proposal.id,
        idempotencyKey: proposal.idempotencyKey,
        requested: { ...proposal.target },
        confirmed: { ...proposal.target },
        outcome: 'confirmed',
        attempts: 1,
        error: null,
        createdAt: at,
        updatedAt: at,
      });
    }
  }
  const turn: Turn = {
    id: turnId,
    accountId: pagesAccountId(story),
    visitorId: null,
    agentVersion: 'v1',
    status: 'completed',
    model: PAGES_SANDBOX_MODEL,
    leaseOwner: null,
    leaseExpiresAt: null,
    costUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    createdAt: built.createdAt,
    updatedAt: built.createdAt,
    completedAt: built.createdAt,
  };
  return {
    turn,
    proposals,
    decisions,
    ledger,
    audit: built.audit,
    readOnly,
    clarification: built.clarification,
    latestReviewId,
  };
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const NOT_FOUND = 'Not available in the prepared walkthrough.';

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function safeDecode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

function openSandbox<T>(body: unknown): ApiResult<T> {
  let story: DemoStoryId = 'northwind';
  if (body !== undefined) {
    if (!isObject(body)) return fail(400, 'body must be a JSON object');
    const extra = Object.keys(body).find((k) => k !== 'story');
    if (extra) return fail(400, `unknown field: ${extra}`);
    if (body.story !== undefined) {
      const s = PAGES_STORIES.find((x) => x === body.story);
      if (!s) return fail(400, 'story must be northwind, northpeak or coolbreeze');
      story = s;
    }
  }
  return ok({ accountId: pagesAccountId(story), turnId: latestTurnId(story, readState(story)) } as T);
}

function decide<T>(proposalId: string, body: unknown): ApiResult<T> {
  if (!isObject(body)) return fail(400, 'invalid JSON body');
  const extra = Object.keys(body).find((k) => k !== 'action' && k !== 'note');
  if (extra) return fail(400, `${extra}: unrecognized key`);
  const action = body.action;
  if (action !== 'approve' && action !== 'reject') return fail(400, 'action: expected approve or reject');
  let note: string | null = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') return fail(400, 'note: expected string');
    const trimmed = body.note.trim();
    if (trimmed.length > MAX_NOTE) return fail(400, `note must be at most ${MAX_NOTE} characters`);
    note = trimmed.length > 0 ? trimmed : null;
  }
  for (const story of PAGES_STORIES) {
    for (const turnId of pagesTurnIds(story)) {
      const hit = build(turnId)?.proposals.find((p) => p.proposal.id === proposalId);
      if (!hit) continue;
      const state = readState(story);
      if (latestTurnId(story, state) !== turnId) return fail(409, 'This review is out of date. Open the latest review to decide.');
      const prior = state.decisions[hit.queryId];
      if (prior) return fail(409, `proposal is ${prior.action === 'approve' ? 'confirmed' : 'rejected'}, not awaiting_approval`);
      const at = new Date().toISOString();
      writeState(story, { ...state, decisions: { ...state.decisions, [hit.queryId]: { action, note, at, turnId } } });
      const after = payloadFor(turnId)?.proposals.find((p) => p.id === proposalId);
      return after ? ok({ proposal: after } as T) : fail(500, 'could not record the decision');
    }
  }
  return fail(404, `proposal ${proposalId} not found`);
}

function audit<T>(body: unknown): ApiResult<T> {
  if (!isObject(body)) return fail(400, 'invalid JSON body');
  const extra = Object.keys(body).find((k) => k !== 'accountId' && k !== 'clarification');
  if (extra) return fail(400, `${extra}: unrecognized key`);
  const story = storyOfAccount(typeof body.accountId === 'string' ? body.accountId.trim() : null);
  if (!story) return fail(404, `account ${String(body.accountId)} not found`);
  const c = body.clarification;
  if (c === undefined) return fail(409, 'Review again is not available in the prepared walkthrough. Answer the open question or switch story.');
  if (!isObject(c) || Object.keys(c).some((k) => k !== 'turnId' && k !== 'queryId' && k !== 'answer')) return fail(400, 'clarification: invalid');
  if (typeof c.turnId !== 'string' || typeof c.queryId !== 'string' || typeof c.answer !== 'string') return fail(400, 'clarification: invalid');
  const state = readState(story);
  if (story !== 'northwind' || c.turnId.trim() !== baseTurnId('northwind')) {
    return fail(404, `turn ${c.turnId} not found`);
  }
  if (state.answer) return fail(409, 'the business facts changed since that audit; answer the newest one');
  if (c.queryId.trim() !== REFURB_QUERY_ID) return fail(409, 'that search was not flagged for a question');
  const answer = c.answer.normalize('NFC').replace(/\s+/g, ' ').trim();
  const chosen: Answer | null = answer === NARROW_YES ? 'yes' : answer === NARROW_NO ? 'no' : null;
  if (!chosen) return fail(400, `The prepared walkthrough accepts only these answers: "${NARROW_YES}" or "${NARROW_NO}"`);
  writeState('northwind', { ...state, answer: chosen });
  return ok({ turnId: variantTurnId(chosen) } as T);
}

/** Static stand-in for clientGet/clientPost. Synchronous, fails closed on anything unknown. */
export function pagesRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): ApiResult<T> {
  try {
    if (typeof path !== 'string') return fail(404, NOT_FOUND);
    if (method === 'POST' && path === '/api/demo/sandbox') return openSandbox<T>(body);
    if (method === 'POST' && path === '/api/audits') return audit<T>(body);
    const turn = /^\/api\/turns\/([^/?#]+)$/.exec(path);
    if (method === 'GET' && turn) {
      const id = safeDecode(turn[1]!);
      const payload = id ? payloadFor(id) : null;
      return payload ? ok(payload as T) : fail(404, `turn ${id ?? turn[1]} not found`);
    }
    const dec = /^\/api\/proposals\/([^/?#]+)\/decision$/.exec(path);
    if (method === 'POST' && dec) {
      const id = safeDecode(dec[1]!);
      return id ? decide<T>(id, body) : fail(404, 'proposal not found');
    }
    return fail(404, NOT_FOUND);
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : 'The prepared walkthrough failed.');
  }
}
