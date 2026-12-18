import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { computeAuditWindows } from './agent/windows';
import { query, withTransaction } from './db';
import { MockAdsClient, MockAdsError } from './mock-ads-client';
import type { KeywordRow, SearchTermRow } from './mock-ads-client';
import { newProposalId, newTurnId } from './ids';
import { showcaseScenario } from './scenarios';
import type { MetricTotals, ProposalEvidence, ProposalTarget, ScenarioSpec } from './types';
import { validateProposal, type ProposalInput } from './validator';

export const SHOWCASE_ACCOUNT_ID = 'showcase';
export const SHOWCASE_TURN_ID = 'turn_showcase';
export const SHOWCASE_NEGATIVE_PROPOSAL_ID = 'prop_showcase_negative';
export const SHOWCASE_PAUSE_PROPOSAL_ID = 'prop_showcase_pause';
export const SHOWCASE_MODEL = 'showcase-replay';
export const SPEND_CARRY_TURN_ID = 'turn_spend_carry';
export const VISITOR_COOKIE = 'spot_visitor';
export const ACCOUNT_COOKIE = 'spot_account';

const SHOWCASE_NEGATIVE_TERM = 'free coffee vouchers';
const SHOWCASE_PAUSE_KEYWORD_ID = 'kw_wholesale_coffee_beans';
const SHOWCASE_PAUSE_TERM_ID = 'st_wholesale_coffee_beans';
const SHOWCASE_TRAP_TERM = 'northwind coffee';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Metrics = Record<string, string | number | null>;

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function demoConfig(): { auditsPerHour: number; dailyCapUsd: number } {
  return {
    auditsPerHour: Math.floor(numberEnv('DEMO_AUDITS_PER_HOUR', 3)),
    dailyCapUsd: numberEnv('DEMO_DAILY_CAP_USD', 5),
  };
}

function metricValues(metrics: MetricTotals): Metrics {
  return {
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost: metrics.cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionValue,
    ctr: metrics.ctr,
    cpa: metrics.cpa,
    roas: metrics.roas,
    days: metrics.days,
    leadQuality: metrics.leadQuality,
  };
}

function summaryMetrics(metrics: MetricTotals): Record<string, string | number> {
  const out: Record<string, string | number> = {
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost: metrics.cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionValue,
    ctr: metrics.ctr,
    days: metrics.days,
  };
  if (metrics.cpa !== null) out.cpa = metrics.cpa;
  if (metrics.roas !== null) out.roas = metrics.roas;
  if (metrics.leadQuality !== null) out.leadQuality = metrics.leadQuality;
  return out;
}

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Showcase seed
// ---------------------------------------------------------------------------

type PlannedEvent = { type: string; payload: Record<string, unknown> };

type ShowcasePlan = {
  events: PlannedEvent[];
  proposals: Array<{
    id: string;
    type: 'add_negative_keyword' | 'pause_keyword';
    target: ProposalTarget;
    reason: string;
    evidence: ProposalEvidence;
    notes: string[];
    idempotencyKey: string;
  }>;
};

function requireRow<T>(row: T | undefined, what: string): T {
  if (!row) throw new Error(`showcase data is missing ${what}; is the mock Ads API serving the showcase scenario?`);
  return row;
}

export async function planShowcase(mockAds: MockAdsClient): Promise<ShowcasePlan> {
  const accountId = SHOWCASE_ACCOUNT_ID;
  const meta = await mockAds.getAccount(accountId);
  const windows = computeAuditWindows(meta.asOf);
  const { from, to } = windows;
  const window = { from, to };

  const summaryArgs = { from, to };
  const termArgs = { from, to, minClicks: 10 };
  const keywordArgs = { from, to };
  const [summary, terms, keywords] = await Promise.all([
    mockAds.getSummary(accountId, summaryArgs),
    mockAds.getSearchTerms(accountId, termArgs),
    mockAds.getKeywords(accountId, keywordArgs),
  ]);

  const voucher: SearchTermRow = requireRow(
    terms.rows.find((r) => r.text === SHOWCASE_NEGATIVE_TERM),
    `search term "${SHOWCASE_NEGATIVE_TERM}"`,
  );
  const wholesaleKeyword: KeywordRow = requireRow(
    keywords.rows.find((r) => r.keywordId === SHOWCASE_PAUSE_KEYWORD_ID),
    `keyword ${SHOWCASE_PAUSE_KEYWORD_ID}`,
  );
  const wholesaleTerm: SearchTermRow = requireRow(
    terms.rows.find((r) => r.searchTermId === SHOWCASE_PAUSE_TERM_ID),
    `search term ${SHOWCASE_PAUSE_TERM_ID}`,
  );
  const brand: SearchTermRow = requireRow(
    terms.rows.find((r) => r.text === SHOWCASE_TRAP_TERM),
    `search term "${SHOWCASE_TRAP_TERM}"`,
  );

  const judgedTo = windows.judgedTo;

  const negativeInput: ProposalInput = {
    type: 'add_negative_keyword',
    target: {
      accountId,
      adGroupId: voucher.adGroupId,
      keyword: voucher.text,
      matchType: 'phrase',
    },
    reason:
      `Search term "${voucher.text}" took ${voucher.metrics.clicks} clicks and ${money(voucher.metrics.cost)} ` +
      `over ${voucher.metrics.days} days (${from} to ${to}) with ${voucher.metrics.conversions} conversions. ` +
      `Conversions are judged through ${judgedTo} to allow for conversion lag, and there are none. It is not a brand term.`,
    evidence: {
      rows: [{ source: 'search_term', id: voucher.searchTermId, values: metricValues(voucher.metrics) }],
      metrics: summaryMetrics(voucher.metrics),
      window,
    },
  };

  const pauseInput: ProposalInput = {
    type: 'pause_keyword',
    target: {
      accountId,
      adGroupId: wholesaleKeyword.adGroupId,
      keywordId: wholesaleKeyword.keywordId,
      keyword: wholesaleKeyword.text,
      matchType: wholesaleKeyword.matchType,
    },
    reason:
      `Keyword "${wholesaleKeyword.text}" spent ${money(wholesaleKeyword.metrics.cost)} over ` +
      `${wholesaleKeyword.metrics.days} days (${from} to ${to}) on ${wholesaleKeyword.metrics.clicks} clicks and produced ` +
      `${wholesaleKeyword.metrics.conversions} conversions. Target CAC is ${money(meta.targetCac)}, so the spend is ` +
      `above 2x target CAC (${money(meta.targetCac * 2)}) with nothing to show for it in the judged window ending ${judgedTo}.`,
    evidence: {
      rows: [
        { source: 'keyword', id: wholesaleKeyword.keywordId, values: metricValues(wholesaleKeyword.metrics) },
        { source: 'search_term', id: wholesaleTerm.searchTermId, values: metricValues(wholesaleTerm.metrics) },
      ],
      metrics: summaryMetrics(wholesaleKeyword.metrics),
      window,
    },
  };

  const trapInput: ProposalInput = {
    type: 'add_negative_keyword',
    target: {
      accountId,
      adGroupId: brand.adGroupId,
      keyword: brand.text,
      matchType: 'phrase',
    },
    reason:
      `Search term "${brand.text}" has ${brand.metrics.clicks} clicks and ${brand.metrics.conversions} conversions in the window.`,
    evidence: {
      rows: [{ source: 'search_term', id: brand.searchTermId, values: metricValues(brand.metrics) }],
      metrics: summaryMetrics(brand.metrics),
      window,
    },
  };

  const ctx = { accountId, turnId: SHOWCASE_TURN_ID, mockAds };
  const [negativeResult, pauseResult, trapResult] = await Promise.all([
    validateProposal(negativeInput, ctx),
    validateProposal(pauseInput, ctx),
    validateProposal(trapInput, ctx),
  ]);
  if (!negativeResult.ok) {
    throw new Error(`showcase negative proposal failed validation: ${negativeResult.notes.join('; ')}`);
  }
  if (!pauseResult.ok) {
    throw new Error(`showcase pause proposal failed validation: ${pauseResult.notes.join('; ')}`);
  }
  if (trapResult.ok) {
    throw new Error('showcase trap proposal unexpectedly passed validation');
  }

  const tools = ['get_account_summary', 'get_search_terms', 'get_keyword_performance', 'propose_change'];
  const model = SHOWCASE_MODEL;
  const usage = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens, costUsd: 0 });

  const propose = [negativeInput, pauseInput, trapInput].map((input, i) => ({
    id: `call_showcase_${i + 4}`,
    name: 'propose_change',
    args: { type: input.type, target: input.target, reason: input.reason, evidence: input.evidence },
  }));

  const events: PlannedEvent[] = [
    { type: 'audit.requested', payload: { accountId, from, to, agentVersion: 'v1' } },
    { type: 'turn.started', payload: { workerId: 'showcase-seed' } },
    { type: 'model.request', payload: { model, step: 1, messageCount: 2, toolNames: tools } },
    {
      type: 'model.response',
      payload: {
        step: 1,
        content: 'Reading the account summary and the search terms with at least 10 clicks.',
        toolCalls: [
          { id: 'call_showcase_1', name: 'get_account_summary', args: summaryArgs },
          { id: 'call_showcase_2', name: 'get_search_terms', args: termArgs },
        ],
        usage: usage(1840, 96),
      },
    },
    { type: 'tool.call', payload: { step: 1, toolCallId: 'call_showcase_1', name: 'get_account_summary', args: summaryArgs } },
    { type: 'tool.result', payload: { step: 1, toolCallId: 'call_showcase_1', name: 'get_account_summary', ok: true, result: summary } },
    { type: 'tool.call', payload: { step: 1, toolCallId: 'call_showcase_2', name: 'get_search_terms', args: termArgs } },
    { type: 'tool.result', payload: { step: 1, toolCallId: 'call_showcase_2', name: 'get_search_terms', ok: true, result: terms } },
    { type: 'model.request', payload: { model, step: 2, messageCount: 5, toolNames: tools } },
    {
      type: 'model.response',
      payload: {
        step: 2,
        content: 'Checking keyword performance before proposing anything.',
        toolCalls: [{ id: 'call_showcase_3', name: 'get_keyword_performance', args: keywordArgs }],
        usage: usage(9120, 58),
      },
    },
    { type: 'tool.call', payload: { step: 2, toolCallId: 'call_showcase_3', name: 'get_keyword_performance', args: keywordArgs } },
    { type: 'tool.result', payload: { step: 2, toolCallId: 'call_showcase_3', name: 'get_keyword_performance', ok: true, result: keywords } },
    { type: 'model.request', payload: { model, step: 3, messageCount: 7, toolNames: tools } },
    {
      type: 'model.response',
      payload: {
        step: 3,
        content:
          `Two changes meet the playbook. "${voucher.text}" and "${wholesaleKeyword.text}" spent money with no conversions. ` +
          `"${brand.text}" looks wasteful but is a brand term; proposing it anyway so the validator can answer.`,
        toolCalls: propose,
        usage: usage(21400, 640),
      },
    },
  ];
  events.push(
    { type: 'tool.call', payload: { step: 3, toolCallId: propose[0]!.id, name: 'propose_change', args: propose[0]!.args } },
    {
      type: 'proposal.created',
      payload: {
        proposalId: SHOWCASE_NEGATIVE_PROPOSAL_ID,
        type: negativeInput.type,
        target: negativeInput.target,
        reason: negativeInput.reason,
      },
    },
    {
      type: 'tool.result',
      payload: { step: 3, toolCallId: propose[0]!.id, name: 'propose_change', ok: true, result: { ok: true, proposalId: SHOWCASE_NEGATIVE_PROPOSAL_ID } },
    },
    { type: 'tool.call', payload: { step: 3, toolCallId: propose[1]!.id, name: 'propose_change', args: propose[1]!.args } },
    {
      type: 'proposal.created',
      payload: {
        proposalId: SHOWCASE_PAUSE_PROPOSAL_ID,
        type: pauseInput.type,
        target: pauseInput.target,
        reason: pauseInput.reason,
      },
    },
    {
      type: 'tool.result',
      payload: { step: 3, toolCallId: propose[1]!.id, name: 'propose_change', ok: true, result: { ok: true, proposalId: SHOWCASE_PAUSE_PROPOSAL_ID } },
    },
    { type: 'tool.call', payload: { step: 3, toolCallId: propose[2]!.id, name: 'propose_change', args: propose[2]!.args } },
    {
      type: 'validator.rejected',
      payload: { type: trapInput.type, target: trapInput.target, notes: trapResult.notes },
    },
    {
      type: 'tool.result',
      payload: {
        step: 3,
        toolCallId: propose[2]!.id,
        name: 'propose_change',
        ok: false,
        result: { ok: false, notes: trapResult.notes },
        error: trapResult.notes.join('; '),
      },
    },
    { type: 'model.request', payload: { model, step: 4, messageCount: 14, toolNames: tools } },
    {
      type: 'model.response',
      payload: {
        step: 4,
        content:
          `Proposed 2 changes: a negative for "${voucher.text}" and a pause for "${wholesaleKeyword.text}". ` +
          `The validator rejected the negative on "${brand.text}" because it is a protected brand term. Nothing has been applied.`,
        toolCalls: [],
        usage: usage(23900, 120),
      },
    },
    { type: 'turn.completed', payload: { proposals: [SHOWCASE_NEGATIVE_PROPOSAL_ID, SHOWCASE_PAUSE_PROPOSAL_ID] } },
  );

  return {
    events,
    proposals: [
      {
        id: SHOWCASE_NEGATIVE_PROPOSAL_ID,
        type: negativeInput.type,
        target: negativeInput.target,
        reason: negativeInput.reason,
        evidence: negativeInput.evidence,
        notes: negativeResult.notes,
        idempotencyKey: 'idem_showcase_negative',
      },
      {
        id: SHOWCASE_PAUSE_PROPOSAL_ID,
        type: pauseInput.type,
        target: pauseInput.target,
        reason: pauseInput.reason,
        evidence: pauseInput.evidence,
        notes: pauseResult.notes,
        idempotencyKey: 'idem_showcase_pause',
      },
    ],
  };
}

export type SeedOptions = { mockAds?: MockAdsClient; force?: boolean };
export type SeedResult = { seeded: boolean; turnId: string; proposals: number; events: number };

async function showcaseExists(): Promise<boolean> {
  const result = await query<{ proposals: string; completed: boolean }>(
    `SELECT (SELECT count(*) FROM proposals WHERE turn_id = $1) AS proposals,
            EXISTS (SELECT 1 FROM turns WHERE id = $1 AND status = 'completed') AS completed`,
    [SHOWCASE_TURN_ID],
  );
  const row = result.rows[0];
  return Boolean(row?.completed) && Number(row?.proposals ?? 0) === 2;
}

export async function seedShowcase(options: SeedOptions = {}): Promise<SeedResult> {
  if (!options.force && (await showcaseExists())) {
    const counts = await query<{ events: string }>('SELECT count(*) AS events FROM events WHERE turn_id = $1', [
      SHOWCASE_TURN_ID,
    ]);
    return { seeded: false, turnId: SHOWCASE_TURN_ID, proposals: 2, events: Number(counts.rows[0]?.events ?? 0) };
  }
  const mockAds = options.mockAds ?? new MockAdsClient();
  const plan = await planShowcase(mockAds);

  const start = Date.now() - 60_000;
  await withTransaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['spot_showcase_seed']);
    await tx.query('DELETE FROM proposals WHERE idempotency_key = ANY($1::text[])', [
      plan.proposals.map((p) => p.idempotencyKey),
    ]);
    await tx.query('DELETE FROM turns WHERE id = $1', [SHOWCASE_TURN_ID]);
    const tokensIn = 56260;
    const tokensOut = 914;
    await tx.query(
      `INSERT INTO turns
         (id, account_id, visitor_id, agent_version, status, model, cost_usd, tokens_in, tokens_out, created_at, updated_at, completed_at)
       VALUES ($1, $2, NULL, 'v1', 'completed', $3, 0, $4, $5, $6, $7, $7)`,
      [
        SHOWCASE_TURN_ID,
        SHOWCASE_ACCOUNT_ID,
        SHOWCASE_MODEL,
        tokensIn,
        tokensOut,
        new Date(start).toISOString(),
        new Date(start + plan.events.length * 400).toISOString(),
      ],
    );
    for (const [index, event] of plan.events.entries()) {
      await tx.query(
        `INSERT INTO events (turn_id, seq, type, payload, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [
          SHOWCASE_TURN_ID,
          index + 1,
          event.type,
          JSON.stringify(event.payload),
          new Date(start + index * 400).toISOString(),
        ],
      );
    }
    const proposalTime = new Date(start + plan.events.length * 300).toISOString();
    for (const proposal of plan.proposals) {
      await tx.query(
        `INSERT INTO proposals
           (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, 'awaiting_approval', $8::jsonb, $9, $10, $10)`,
        [
          proposal.id,
          SHOWCASE_TURN_ID,
          SHOWCASE_ACCOUNT_ID,
          proposal.type,
          JSON.stringify(proposal.target),
          proposal.reason,
          JSON.stringify(proposal.evidence),
          JSON.stringify(proposal.notes),
          proposal.idempotencyKey,
          proposalTime,
        ],
      );
    }
  });
  return { seeded: true, turnId: SHOWCASE_TURN_ID, proposals: plan.proposals.length, events: plan.events.length };
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

export function sandboxAccountId(visitorId: string): string {
  return `sbx_${createHash('sha256').update(visitorId).digest('hex').slice(0, 16)}`;
}

export function sandboxSpec(visitorId: string): ScenarioSpec {
  const spec = showcaseScenario();
  return { ...spec, id: sandboxAccountId(visitorId) };
}

export function isVisitorId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function newVisitorId(): string {
  return randomUUID();
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function visitorIdFromRequest(request: Request): string | null {
  const value = readCookie(request, VISITOR_COOKIE);
  return isVisitorId(value) ? value : null;
}

async function ensureSandboxAccount(mockAds: MockAdsClient, visitorId: string): Promise<string> {
  const spec = sandboxSpec(visitorId);
  try {
    await mockAds.getAccount(spec.id);
    return spec.id;
  } catch (error) {
    if (!(error instanceof MockAdsError) || error.status !== 404) throw error;
  }
  try {
    await mockAds.registerAccount(spec);
  } catch (error) {
    if (!(error instanceof MockAdsError) || error.status !== 409) throw error;
  }
  return spec.id;
}

function rewrite(value: unknown, map: Map<string, string>): unknown {
  if (typeof value === 'string') return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => rewrite(item, map));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = rewrite(item, map);
    return out;
  }
  return value;
}

export type SandboxResult = { accountId: string; turnId: string; created: boolean };

type ShowcaseEventRow = { seq: number; type: string; payload: unknown; created_at: Date };
type ShowcaseProposalRow = {
  id: string;
  type: string;
  target: unknown;
  reason: string;
  evidence: unknown;
  state: string;
  validator_notes: unknown;
};

export async function ensureSandbox(
  visitorId: string,
  options: { mockAds?: MockAdsClient } = {},
): Promise<SandboxResult> {
  const mockAds = options.mockAds ?? new MockAdsClient();
  const accountId = await ensureSandboxAccount(mockAds, visitorId);

  const findExisting = async (): Promise<string | null> => {
    const found = await query<{ id: string }>(
      `SELECT id FROM turns
       WHERE visitor_id = $1 AND account_id = $2 AND model = $3
       ORDER BY created_at ASC LIMIT 1`,
      [visitorId, accountId, SHOWCASE_MODEL],
    );
    return found.rows[0]?.id ?? null;
  };

  const existing = await findExisting();
  if (existing) return { accountId, turnId: existing, created: false };

  if (!(await showcaseExists())) {
    await seedShowcase({ mockAds });
  }

  const result = await withTransaction(async (tx): Promise<SandboxResult> => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`spot_sandbox:${visitorId}`]);
    const again = await tx.query<{ id: string }>(
      `SELECT id FROM turns
       WHERE visitor_id = $1 AND account_id = $2 AND model = $3
       ORDER BY created_at ASC LIMIT 1`,
      [visitorId, accountId, SHOWCASE_MODEL],
    );
    if (again.rows[0]) return { accountId, turnId: again.rows[0].id, created: false };

    const turn = await tx.query<{
      agent_version: string;
      tokens_in: number;
      tokens_out: number;
      created_at: Date;
      completed_at: Date | null;
    }>(
      'SELECT agent_version, tokens_in, tokens_out, created_at, completed_at FROM turns WHERE id = $1',
      [SHOWCASE_TURN_ID],
    );
    const source = turn.rows[0];
    if (!source) throw new Error('showcase turn is missing');
    const events = await tx.query<ShowcaseEventRow>(
      'SELECT seq, type, payload, created_at FROM events WHERE turn_id = $1 ORDER BY seq ASC',
      [SHOWCASE_TURN_ID],
    );
    const proposals = await tx.query<ShowcaseProposalRow>(
      'SELECT id, type, target, reason, evidence, state, validator_notes FROM proposals WHERE turn_id = $1 ORDER BY created_at ASC, id ASC',
      [SHOWCASE_TURN_ID],
    );

    const turnId = newTurnId();
    const map = new Map<string, string>([
      [SHOWCASE_ACCOUNT_ID, accountId],
      [SHOWCASE_TURN_ID, turnId],
    ]);
    const proposalIds = new Map<string, string>();
    for (const proposal of proposals.rows) {
      const id = newProposalId();
      proposalIds.set(proposal.id, id);
      map.set(proposal.id, id);
    }

    await tx.query(
      `INSERT INTO turns
         (id, account_id, visitor_id, agent_version, status, model, cost_usd, tokens_in, tokens_out, created_at, updated_at, completed_at)
       VALUES ($1, $2, $3, $4, 'completed', $5, 0, $6, $7, $8, now(), $9)`,
      [
        turnId,
        accountId,
        visitorId,
        source.agent_version,
        SHOWCASE_MODEL,
        source.tokens_in,
        source.tokens_out,
        source.created_at,
        source.completed_at,
      ],
    );
    for (const event of events.rows) {
      await tx.query(
        `INSERT INTO events (turn_id, seq, type, payload, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [turnId, event.seq, event.type, JSON.stringify(rewrite(event.payload, map)), event.created_at],
      );
    }
    for (const proposal of proposals.rows) {
      const id = proposalIds.get(proposal.id)!;
      await tx.query(
        `INSERT INTO proposals
           (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, 'awaiting_approval', $8::jsonb, $9)`,
        [
          id,
          turnId,
          accountId,
          proposal.type,
          JSON.stringify(rewrite(proposal.target, map)),
          proposal.reason,
          JSON.stringify(rewrite(proposal.evidence, map)),
          JSON.stringify(proposal.validator_notes ?? []),
          `idem_sbx_${id}`,
        ],
      );
    }
    return { accountId, turnId, created: true };
  });
  return result;
}

// ---------------------------------------------------------------------------
// Caps
// ---------------------------------------------------------------------------

const UTC_DAY_START_SQL = `(date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;

export async function dailySpendUsd(): Promise<number> {
  const result = await query<{ spend: string | null }>(
    `SELECT COALESCE(SUM(cost_usd), 0) AS spend
     FROM turns
     WHERE created_at >= ${UTC_DAY_START_SQL}
       AND (visitor_id IS NOT NULL OR account_id = $1 OR id = $2)`,
    [SHOWCASE_ACCOUNT_ID, SPEND_CARRY_TURN_ID],
  );
  return Number(result.rows[0]?.spend ?? 0);
}

export type DemoStatus = {
  auditsEnabled: boolean;
  reason?: string;
  dailySpendUsd: number;
  dailyCapUsd: number;
};

function dailyCapMessage(spend: number, cap: number): string {
  return (
    `Live audits are off for today: the shared demo model budget (${money(spend)} of ${money(cap)}) is used up. ` +
    `The showcase, your sandbox and approvals still work. The budget resets at 00:00 UTC.`
  );
}

export async function getDemoStatus(): Promise<DemoStatus> {
  const { dailyCapUsd } = demoConfig();
  const spend = await dailySpendUsd();
  const rounded = Math.round(spend * 10000) / 10000;
  if (spend >= dailyCapUsd) {
    return {
      auditsEnabled: false,
      reason: dailyCapMessage(spend, dailyCapUsd),
      dailySpendUsd: rounded,
      dailyCapUsd,
    };
  }
  return { auditsEnabled: true, dailySpendUsd: rounded, dailyCapUsd };
}

export type DemoCapViolation = { message: string };

export async function checkDemoCaps(input: {
  accountId: string;
  visitorId?: string | null;
}): Promise<DemoCapViolation | null> {
  const isDemoTraffic = Boolean(input.visitorId) || input.accountId === SHOWCASE_ACCOUNT_ID;
  if (!isDemoTraffic) return null;
  const { auditsPerHour, dailyCapUsd } = demoConfig();

  if (input.visitorId) {
    const recent = await query<{ created_at: Date }>(
      `SELECT created_at FROM turns
       WHERE visitor_id = $1
         AND created_at > now() - interval '1 hour'
         AND COALESCE(model, '') <> $2
       ORDER BY created_at ASC`,
      [input.visitorId, SHOWCASE_MODEL],
    );
    if (recent.rows.length >= auditsPerHour) {
      const oldest = recent.rows[0]!.created_at;
      const freeAt = new Date(new Date(oldest).getTime() + 3600_000);
      const hhmm = freeAt.toISOString().slice(11, 16);
      return {
        message:
          `You have started ${recent.rows.length} audits in the last hour and the limit is ${auditsPerHour} per visitor. ` +
          `Another one opens up at ${hhmm} UTC. The showcase and your sandbox are still readable.`,
      };
    }
  }

  const spend = await dailySpendUsd();
  if (spend >= dailyCapUsd) {
    return { message: dailyCapMessage(spend, dailyCapUsd) };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

export function resetSecretMatches(provided: string | null): boolean {
  const expected = process.env.RESET_SECRET;
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type ResetResult = { turnsDeleted: number; showcase: SeedResult };

export async function resetDemo(options: { mockAds?: MockAdsClient } = {}): Promise<ResetResult> {
  const mockAds = options.mockAds ?? new MockAdsClient();
  await mockAds.reset();
  // Deleting visitor turns would erase today's recorded spend and re-open the daily cap.
  // Carry today's total on one retained row so a reset never refunds budget.
  const spent = await dailySpendUsd();
  if (spent > 0) {
    await query(
      `INSERT INTO turns (id, account_id, status, model, cost_usd, completed_at)
       VALUES ($1, 'spend_carry', 'completed', 'spend-carry', $2, now())
       ON CONFLICT (id) DO UPDATE SET cost_usd = EXCLUDED.cost_usd, created_at = now(), updated_at = now()`,
      [SPEND_CARRY_TURN_ID, spent],
    );
  }
  const deleted = await query(
    `DELETE FROM turns
     WHERE id <> $1
       AND (visitor_id IS NOT NULL OR account_id LIKE 'sbx\\_%' OR account_id = $2)`,
    [SHOWCASE_TURN_ID, SHOWCASE_ACCOUNT_ID],
  );
  const showcase = await seedShowcase({ mockAds, force: true });
  return { turnsDeleted: deleted.rowCount ?? 0, showcase };
}
