import { createHash, randomBytes } from 'node:crypto';
import { query, withTransaction } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { newProposalId as defaultNewProposalId } from '../lib/ids';
import {
  agentToolNamesFor,
  agentToolsFor,
  complete,
  defaultModelForProvider,
  getProvider,
  isKnownModel,
  type CompleteRequest,
  type CompleteResponse,
  type LlmMessage,
  type LlmToolCall,
} from '../lib/llm';
import { LeaseLostError, loadIntentAudit, runIntentTurn } from './intent';
import { MockAdsClient } from '../lib/mock-ads-client';
import { buildInitialMessages } from '../lib/agent/prompt';
import { mapTurnRow, type TurnRow } from '../lib/agent/store';
import { computeAuditWindows } from '../lib/agent/windows';
import { getWasteCandidates } from '../lib/agent/waste';
import type {
  ChangeType,
  ProposalEvidence,
  ProposalTarget,
  Turn,
  TurnEvent,
} from '../lib/types';
import { normalizeText, validateProposal, type ProposalInput } from '../lib/validator';

const DEFAULT_LEASE_TTL_MS = 30_000;
const DEFAULT_LEASE_RENEW_MS = 10_000;
const DEFAULT_MAX_STEPS = 12;
const READ_TOOL_NAMES = new Set([
  'get_account_summary',
  'get_search_terms',
  'get_keyword_performance',
]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export { LeaseLostError };

export type RunnerContext = {
  workerId: string;
  mockAds: MockAdsClient;
  model?: string;
  runCapUsd?: number;
  now?: () => Date;
  leaseTtlMs?: number;
  leaseRenewMs?: number;
  complete?: (request: CompleteRequest) => Promise<CompleteResponse>;
  newProposalId?: () => string;
  maxSteps?: number;
  logger?: (message: string, error?: unknown) => void;
};

export type ClaimNextTurnOptions = {
  workerId?: string;
  model?: string;
  now?: () => Date;
  leaseTtlMs?: number;
};

export type ProcessTurnResult = {
  turnId: string;
  status: 'completed' | 'failed' | 'lease_lost' | 'skipped';
  error?: string;
  proposals?: string[];
  costUsd?: number;
};

export type StartTurnLoopOptions = {
  workerId?: string;
  pollMs?: number;
  mockAds?: MockAdsClient;
  model?: string;
  runCapUsd?: number;
  now?: () => Date;
  leaseTtlMs?: number;
  leaseRenewMs?: number;
  complete?: (request: CompleteRequest) => Promise<CompleteResponse>;
  newProposalId?: () => string;
  maxSteps?: number;
  signal?: AbortSignal;
  logger?: (message: string, error?: unknown) => void;
};

export function generateWorkerId(): string {
  return `worker-${process.pid}-${randomBytes(4).toString('hex')}`;
}

export function resolveModel(explicit?: string): string {
  const envModel = (process.env.AGENT_MODEL ?? '').trim();
  if (explicit && explicit.trim()) return explicit.trim();
  if (envModel) return envModel;
  return defaultModelForProvider(getProvider());
}

export function parseRunCapUsd(explicit?: number): number {
  if (explicit !== undefined) return Number.isFinite(explicit) && explicit > 0 ? explicit : 0;
  const raw = (process.env.RUN_CAP_USD ?? '').trim();
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function computeIdempotencyKey(
  turnId: string,
  input: { type: ChangeType | string; target: Partial<ProposalTarget> | undefined },
): string {
  const target = input.target ?? {};
  const targetKey =
    input.type === 'pause_keyword'
      ? (target.keywordId ?? '').trim()
      : normalizeText(target.keyword ?? target.keywordId ?? '');
  const parts = [
    turnId,
    String(input.type),
    targetKey,
    (target.adGroupId ?? '').trim(),
    (target.matchType ?? '').trim(),
  ];
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

function createRunnerContext(overrides: Partial<RunnerContext> = {}): RunnerContext {
  return {
    workerId: overrides.workerId ?? generateWorkerId(),
    mockAds: overrides.mockAds ?? new MockAdsClient(),
    ...overrides,
  };
}

export { createRunnerContext };

function defaultLogger(message: string, error?: unknown): void {
  if (error !== undefined) {
    console.error(`[turn-runner] ${message}:`, error instanceof Error ? error.message : error);
  } else {
    console.log(`[turn-runner] ${message}`);
  }
}

async function notifyTurnEvent(turnId: string, seq: number, type: string): Promise<void> {
  try {
    await query('SELECT pg_notify($1, $2)', [
      'turn_events',
      JSON.stringify({ turnId, seq, type }),
    ]);
  } catch {
    // The event is committed; missing a notify only affects live SSE viewers.
  }
}

export async function claimNextTurn(options: ClaimNextTurnOptions = {}): Promise<Turn | null> {
  const workerId = options.workerId ?? generateWorkerId();
  const nowFn = options.now ?? (() => new Date());
  const leaseTtlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  const model = options.model ?? resolveModel();
  const now = nowFn();
  const nowIso = now.toISOString();
  const leaseExpiresAt = new Date(now.getTime() + leaseTtlMs).toISOString();

  const claimed = await withTransaction(async (tx) => {
    const found = await tx.query<{ id: string }>(
      `SELECT id FROM turns
       WHERE status = 'queued'
          OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1)
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [nowIso],
    );
    if (!found.rows[0]) return null;
    const turnId = found.rows[0].id;
    const updated = await tx.query<TurnRow>(
      `UPDATE turns
       SET status = 'running',
           lease_owner = $2,
           lease_expires_at = $3,
           model = COALESCE(model, $4),
           updated_at = $5
       WHERE id = $1
       RETURNING *`,
      [turnId, workerId, leaseExpiresAt, model, nowIso],
    );
    const turn = mapTurnRow(updated.rows[0]!);
    const event = await appendEvent(
      turnId,
      'turn.started',
      { workerId, agentVersion: turn.agentVersion },
      { client: tx, notify: false },
    );
    return { turn, event };
  });

  if (!claimed) return null;
  await notifyTurnEvent(claimed.turn.id, claimed.event.seq, claimed.event.type);
  return claimed.turn;
}

type ModelResponsePayload = {
  step: number;
  content: string;
  toolCalls: LlmToolCall[];
};

function toolResultToModelContent(payload: Record<string, unknown>): string {
  if (payload.ok === false) {
    return JSON.stringify({
      ok: false,
      error: payload.error ?? 'tool failed',
      result: payload.result ?? null,
    });
  }
  return JSON.stringify(payload.result ?? null);
}

export async function processTurn(turn: Turn, rawCtx: RunnerContext): Promise<ProcessTurnResult> {
  const ctx = createRunnerContext(rawCtx);
  const turnId = turn.id;
  const workerId = ctx.workerId;
  const mockAds = ctx.mockAds;
  const nowFn = ctx.now ?? (() => new Date());
  const leaseTtlMs = ctx.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  const leaseRenewMs = ctx.leaseRenewMs ?? DEFAULT_LEASE_RENEW_MS;
  const maxSteps = ctx.maxSteps ?? DEFAULT_MAX_STEPS;
  const completeFn = ctx.complete ?? complete;
  const genProposalId = ctx.newProposalId ?? defaultNewProposalId;
  const runCapUsd = parseRunCapUsd(ctx.runCapUsd);
  const logger = ctx.logger ?? defaultLogger;

  let leaseLost = false;
  let renewTimer: ReturnType<typeof setInterval> | null = null;

  const stopRenew = () => {
    if (renewTimer !== null) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
  };

  // Claim ownership sanity check before doing work.
  const freshRow = await query<TurnRow>('SELECT * FROM turns WHERE id = $1', [turnId]);
  if (!freshRow.rows[0]) {
    return { turnId, status: 'skipped' };
  }
  const fresh = mapTurnRow(freshRow.rows[0]);
  if (fresh.status === 'completed' || fresh.status === 'failed') {
    return { turnId, status: fresh.status };
  }
  if (fresh.status !== 'running') {
    return { turnId, status: 'skipped' };
  }
  if (fresh.leaseOwner && fresh.leaseOwner !== workerId) {
    return { turnId, status: 'lease_lost' };
  }

  const accountId = fresh.accountId;
  const agentVersion = fresh.agentVersion ?? 'v1';
  const model = fresh.model ?? ctx.model ?? resolveModel();

  const renewLease = async (): Promise<void> => {
    try {
      const now = nowFn();
      const expiry = new Date(now.getTime() + leaseTtlMs).toISOString();
      const result = await query(
        `UPDATE turns
         SET lease_expires_at = $2, updated_at = $3
         WHERE id = $1 AND status = 'running' AND lease_owner = $4
         RETURNING id`,
        [turnId, expiry, now.toISOString(), workerId],
      );
      if (!result.rowCount) {
        leaseLost = true;
        stopRenew();
      }
    } catch (error) {
      logger(`lease renewal failed for ${turnId}`, error);
    }
  };

  renewTimer = setInterval(() => {
    void renewLease();
  }, leaseRenewMs);
  const unrefable = renewTimer as unknown as { unref?: () => void };
  unrefable.unref?.();

  // Lease-checked append: any write verifies we still own the running turn.
  const appendOwnedEvent = async (
    type: string,
    payload: Record<string, unknown>,
  ): Promise<TurnEvent> => {
    if (leaseLost) throw new LeaseLostError();
    const event = await withTransaction(async (tx) => {
      const owned = await tx.query(
        `SELECT id FROM turns
         WHERE id = $1 AND status = 'running' AND lease_owner = $2
         FOR UPDATE`,
        [turnId, workerId],
      );
      if (!owned.rowCount) throw new LeaseLostError();
      return appendEvent(turnId, type, payload, { client: tx, notify: false });
    });
    await notifyTurnEvent(turnId, event.seq, event.type);
    return event;
  };

  const finalize = async (
    status: 'completed' | 'failed',
    eventType: 'turn.completed' | 'turn.failed',
    payload: Record<string, unknown>,
  ): Promise<TurnEvent> => {
    if (leaseLost) throw new LeaseLostError();
    const nowIso = nowFn().toISOString();
    const event = await withTransaction(async (tx) => {
      const owned = await tx.query(
        `UPDATE turns
         SET status = $2,
             lease_expires_at = NULL,
             completed_at = $3,
             updated_at = $3
         WHERE id = $1 AND status = 'running' AND lease_owner = $4
         RETURNING id`,
        [turnId, status, nowIso, workerId],
      );
      if (!owned.rowCount) throw new LeaseLostError();
      return appendEvent(turnId, eventType, payload, { client: tx, notify: false });
    });
    await notifyTurnEvent(turnId, event.seq, event.type);
    return event;
  };

  const recordModelResponse = async (
    step: number,
    response: CompleteResponse,
  ): Promise<{ event: TurnEvent; costUsd: number; tokensIn: number; tokensOut: number }> => {
    if (leaseLost) throw new LeaseLostError();
    const nowIso = nowFn().toISOString();
    const result = await withTransaction(async (tx) => {
      const owned = await tx.query<{
        cost_usd: string | number;
        tokens_in: number;
        tokens_out: number;
      }>(
        `UPDATE turns
         SET cost_usd = cost_usd + $3::numeric,
             tokens_in = tokens_in + $4,
             tokens_out = tokens_out + $5,
             updated_at = $6
         WHERE id = $1 AND status = 'running' AND lease_owner = $2
         RETURNING cost_usd, tokens_in, tokens_out`,
        [
          turnId,
          workerId,
          response.usage.costUsd,
          response.usage.inputTokens,
          response.usage.outputTokens,
          nowIso,
        ],
      );
      if (!owned.rowCount) throw new LeaseLostError();
      const event = await appendEvent(
        turnId,
        'model.response',
        {
          step,
          content: response.content,
          toolCalls: response.toolCalls,
          usage: response.usage,
        },
        { client: tx, notify: false },
      );
      const totals = owned.rows[0]!;
      return {
        event,
        costUsd: Number(totals.cost_usd ?? 0),
        tokensIn: Number(totals.tokens_in ?? 0),
        tokensOut: Number(totals.tokens_out ?? 0),
      };
    });
    await notifyTurnEvent(turnId, result.event.seq, result.event.type);
    return result;
  };

  const getProposalIds = async (): Promise<string[]> => {
    const rows = await query<{ id: string }>(
      'SELECT id FROM proposals WHERE turn_id = $1 ORDER BY created_at ASC, id ASC',
      [turnId],
    );
    return rows.rows.map((row) => row.id);
  };

  const completeTurn = async (): Promise<ProcessTurnResult> => {
    const proposalIds = await getProposalIds();
    await finalize('completed', 'turn.completed', { proposals: proposalIds });
    return { turnId, status: 'completed', proposals: proposalIds };
  };

  try {
    const events = await readEvents(turnId);

    // A terminal event may already exist if a previous run finalized before status update.
    const terminal = [...events]
      .reverse()
      .find((event) => event.type === 'turn.completed' || event.type === 'turn.failed');
    if (terminal) {
      const status = terminal.type === 'turn.completed' ? 'completed' : 'failed';
      const nowIso = nowFn().toISOString();
      await query(
        `UPDATE turns
         SET status = $2, lease_expires_at = NULL,
             completed_at = COALESCE(completed_at, $3), updated_at = $3
         WHERE id = $1 AND status = 'running' AND lease_owner = $4`,
        [turnId, status, nowIso, workerId],
      );
      const error =
        terminal.type === 'turn.failed' && typeof terminal.payload.error === 'string'
          ? terminal.payload.error
          : undefined;
      return { turnId, status: status as 'completed' | 'failed', ...(error ? { error } : {}) };
    }

    const intentAudit = await loadIntentAudit(turnId);
    if (intentAudit) {
      const outcome = await runIntentTurn(
        {
          turnId,
          workerId,
          model,
          runCapUsd,
          now: nowFn,
          complete: completeFn,
          logger,
          isLeaseLost: () => leaseLost,
          appendOwnedEvent,
          finalize,
          notify: notifyTurnEvent,
        },
        intentAudit,
      );
      return { turnId, ...outcome };
    }

    const meta = await mockAds.getAccount(accountId);
    const windows = computeAuditWindows(meta.asOf);
    const initialMessages = buildInitialMessages(agentVersion, meta, windows);

    const responses: Array<{ step: number; content: string; toolCalls: LlmToolCall[] }> = [];
    const toolResultsByCallId = new Map<string, TurnEvent>();
    const toolCallsLogged = new Set<string>();

    for (const event of events) {
      if (event.type === 'tool.call') {
        const id = event.payload.toolCallId;
        if (typeof id === 'string') toolCallsLogged.add(id);
      } else if (event.type === 'model.response') {
        const payload = event.payload as unknown as Partial<ModelResponsePayload>;
        const step = Number(payload.step ?? responses.length + 1);
        const toolCalls = Array.isArray(payload.toolCalls) ? payload.toolCalls : [];
        responses.push({
          step,
          content: typeof payload.content === 'string' ? payload.content : '',
          toolCalls,
        });
      } else if (event.type === 'tool.result') {
        const id = event.payload.toolCallId;
        if (typeof id === 'string' && !toolResultsByCallId.has(id)) {
          toolResultsByCallId.set(id, event);
        }
      }
    }

    const buildMessages = (): LlmMessage[] => {
      const messages: LlmMessage[] = [...initialMessages];
      for (const response of responses) {
        messages.push({
          role: 'assistant',
          content: response.content,
          toolCalls: response.toolCalls,
        });
        for (const call of response.toolCalls) {
          const resultEvent = toolResultsByCallId.get(call.id);
          if (!resultEvent) continue;
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: toolResultToModelContent(resultEvent.payload),
          });
        }
      }
      return messages;
    };

    const checkLease = (): void => {
      if (leaseLost) throw new LeaseLostError();
    };

    const executeReadTool = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown> => {
      const from = args.from;
      const to = args.to;
      if (typeof from !== 'string' || !DATE_RE.test(from)) {
        throw new Error(`${name}: from must be a date in YYYY-MM-DD format`);
      }
      if (typeof to !== 'string' || !DATE_RE.test(to)) {
        throw new Error(`${name}: to must be a date in YYYY-MM-DD format`);
      }
      if (name === 'get_account_summary') {
        return mockAds.getSummary(accountId, { from, to });
      }
      if (name === 'get_search_terms') {
        const minClicks = parseOptionalNumber(args.minClicks, 'minClicks');
        const minCost = parseOptionalNumber(args.minCost, 'minCost');
        return mockAds.getSearchTerms(accountId, {
          from,
          to,
          ...(minClicks !== undefined ? { minClicks } : {}),
          ...(minCost !== undefined ? { minCost } : {}),
        });
      }
      if (name === 'get_keyword_performance') {
        return mockAds.getKeywords(accountId, { from, to });
      }
      throw new Error(`unknown read tool: ${name}`);
    };

    const handleProposeChange = async (
      args: Record<string, unknown>,
    ): Promise<
      { ok: true; proposalId: string } | { ok: false; notes: string[] }
    > => {
      const rawTarget = args.target;
      let targetForValidation: unknown = rawTarget;
      if (rawTarget && typeof rawTarget === 'object' && !Array.isArray(rawTarget)) {
        const targetObj = { ...(rawTarget as Record<string, unknown>) };
        if (
          targetObj.accountId === undefined ||
          targetObj.accountId === null ||
          (typeof targetObj.accountId === 'string' && targetObj.accountId.trim() === '')
        ) {
          targetObj.accountId = accountId;
        }
        targetForValidation = targetObj;
      }
      const input = {
        type: args.type,
        target: targetForValidation,
        reason: args.reason,
        evidence: args.evidence,
      } as unknown as ProposalInput;
      const validation = await validateProposal(input, { accountId, turnId, mockAds });
      checkLease();
      if (!validation.ok) {
        const safeTarget =
          input.target && typeof input.target === 'object'
            ? input.target
            : ({} as ProposalTarget);
        await appendOwnedEvent('validator.rejected', {
          type: input.type,
          target: safeTarget,
          notes: validation.notes,
        });
        return { ok: false, notes: validation.notes };
      }

      const idempotencyKey = computeIdempotencyKey(turnId, {
        type: input.type,
        target: input.target,
      });
      const candidateId = genProposalId();
      const nowIso = nowFn().toISOString();
      const outcome = await withTransaction(async (tx) => {
        const owned = await tx.query(
          `SELECT id FROM turns
           WHERE id = $1 AND status = 'running' AND lease_owner = $2
           FOR UPDATE`,
          [turnId, workerId],
        );
        if (!owned.rowCount) throw new LeaseLostError();
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO proposals
             (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, 'awaiting_approval', $8::jsonb, $9, $10, $10)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [
            candidateId,
            turnId,
            accountId,
            input.type,
            JSON.stringify(input.target),
            input.reason,
            JSON.stringify(input.evidence),
            JSON.stringify(validation.notes),
            idempotencyKey,
            nowIso,
          ],
        );
        if (inserted.rows[0]) {
          const proposalId = inserted.rows[0].id;
          const event = await appendEvent(
            turnId,
            'proposal.created',
            {
              proposalId,
              type: input.type,
              target: input.target,
              reason: input.reason,
            },
            { client: tx, notify: false },
          );
          return { proposalId, event };
        }
        const existing = await tx.query<{ id: string }>(
          'SELECT id FROM proposals WHERE idempotency_key = $1',
          [idempotencyKey],
        );
        return { proposalId: existing.rows[0]?.id ?? candidateId, event: null };
      });
      if (outcome.event) {
        await notifyTurnEvent(turnId, outcome.event.seq, outcome.event.type);
      }
      return { ok: true, proposalId: outcome.proposalId };
    };

    const executeToolCall = async (
      step: number,
      call: LlmToolCall,
      alreadyLogged: boolean,
    ): Promise<TurnEvent> => {
      checkLease();
      if (!alreadyLogged) {
        await appendOwnedEvent('tool.call', {
          step,
          toolCallId: call.id,
          name: call.name,
          args: call.args ?? {},
        });
      }
      let ok = true;
      let result: unknown = null;
      let error: string | undefined;
      try {
        if (call.name === 'propose_change') {
          const outcome = await handleProposeChange(call.args ?? {});
          if (outcome.ok) {
            result = { ok: true, proposalId: outcome.proposalId };
          } else {
            ok = false;
            result = { ok: false, notes: outcome.notes };
            error = outcome.notes.join('; ');
          }
        } else if (call.name === 'get_waste_candidates' && agentVersion !== 'v0') {
          result = await getWasteCandidates(mockAds, accountId);
        } else if (READ_TOOL_NAMES.has(call.name)) {
          result = await executeReadTool(call.name, call.args ?? {});
        } else {
          throw new Error(`unknown tool: ${call.name}`);
        }
      } catch (err) {
        if (err instanceof LeaseLostError) throw err;
        ok = false;
        error = err instanceof Error ? err.message : String(err);
        result = null;
      }
      checkLease();
      const payload: Record<string, unknown> = {
        step,
        toolCallId: call.id,
        name: call.name,
        ok,
        result,
        ...(error !== undefined ? { error } : {}),
      };
      return appendOwnedEvent('tool.result', payload);
    };

    const runPendingToolCalls = async (): Promise<void> => {
      for (const response of responses) {
        for (const call of response.toolCalls) {
          if (toolResultsByCallId.has(call.id)) continue;
          const resultEvent = await executeToolCall(
            response.step,
            call,
            toolCallsLogged.has(call.id),
          );
          toolCallsLogged.add(call.id);
          toolResultsByCallId.set(call.id, resultEvent);
        }
      }
    };

    // Resume mid-step: finish only tool calls that have no logged result yet.
    await runPendingToolCalls();

    if (responses.length > 0) {
      const last = responses[responses.length - 1]!;
      if (last.toolCalls.length === 0) {
        // Crash after a final model response but before turn.completed.
        return await completeTurn();
      }
    }

    let nextStep = responses.length > 0 ? responses[responses.length - 1]!.step + 1 : 1;

    while (true) {
      checkLease();
      if (nextStep > maxSteps) {
        await finalize('failed', 'turn.failed', { error: 'max_steps_exceeded' });
        return {
          turnId,
          status: 'failed',
          error: 'max_steps_exceeded',
          costUsd: await readTurnCost(turnId),
        };
      }

      const step = nextStep;
      const messages = buildMessages();
      const requestPayload: Record<string, unknown> = {
        model,
        step,
        messageCount: messages.length,
        toolNames: agentToolNamesFor(agentVersion),
      };
      if (!isKnownModel(model)) {
        requestPayload.warning = `unknown model ${model}: cost recorded as 0`;
      }
      await appendOwnedEvent('model.request', requestPayload);
      checkLease();

      const startedAt = Date.now();
      const response = await completeFn({
        model,
        messages,
        tools: agentToolsFor(agentVersion),
        temperature: 0,
        step,
      });
      const durationMs = Date.now() - startedAt;
      if (leaseLost) throw new LeaseLostError();

      const normalized: CompleteResponse = {
        content: typeof response.content === 'string' ? response.content : '',
        toolCalls: Array.isArray(response.toolCalls)
          ? response.toolCalls.map((call, index) => ({
              id: typeof call.id === 'string' && call.id ? call.id : `call_${step}_${index + 1}`,
              name: typeof call.name === 'string' ? call.name : '',
              args:
                call.args && typeof call.args === 'object' && !Array.isArray(call.args)
                  ? call.args
                  : {},
            }))
          : [],
        usage: {
          inputTokens: Number(response.usage?.inputTokens ?? 0) || 0,
          outputTokens: Number(response.usage?.outputTokens ?? 0) || 0,
          costUsd: Number(response.usage?.costUsd ?? 0) || 0,
        },
      };
      logger(`turn ${turnId} step ${step} model ${model} (${durationMs}ms)`);

      const recorded = await recordModelResponse(step, normalized);
      responses.push({
        step,
        content: normalized.content,
        toolCalls: normalized.toolCalls,
      });

      if (runCapUsd > 0 && recorded.costUsd >= runCapUsd) {
        await finalize('failed', 'turn.failed', { error: 'run_cap_reached' });
        return {
          turnId,
          status: 'failed',
          error: 'run_cap_reached',
          costUsd: recorded.costUsd,
        };
      }

      if (normalized.toolCalls.length === 0) {
        const result = await completeTurn();
        return { ...result, costUsd: recorded.costUsd };
      }

      for (const call of normalized.toolCalls) {
        if (toolResultsByCallId.has(call.id)) continue;
        const resultEvent = await executeToolCall(step, call, toolCallsLogged.has(call.id));
        toolCallsLogged.add(call.id);
        toolResultsByCallId.set(call.id, resultEvent);
      }

      nextStep = step + 1;
    }
  } catch (err) {
    stopRenew();
    if (err instanceof LeaseLostError || leaseLost) {
      return { turnId, status: 'lease_lost' };
    }
    const message = err instanceof Error ? err.message : String(err);
    logger(`turn ${turnId} failed`, err);
    try {
      await finalize('failed', 'turn.failed', { error: message });
      return { turnId, status: 'failed', error: message };
    } catch (finalizeError) {
      if (finalizeError instanceof LeaseLostError || leaseLost) {
        return { turnId, status: 'lease_lost' };
      }
      logger(`failed to finalize turn ${turnId}`, finalizeError);
      return { turnId, status: 'skipped' };
    }
  } finally {
    stopRenew();
  }
}

function parseOptionalNumber(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative number`);
  }
  return parsed;
}

async function readTurnCost(turnId: string): Promise<number | undefined> {
  try {
    const result = await query<{ cost_usd: string | number }>(
      'SELECT cost_usd FROM turns WHERE id = $1',
      [turnId],
    );
    return result.rows[0] ? Number(result.rows[0].cost_usd) : undefined;
  } catch {
    return undefined;
  }
}

function parsePollMs(explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) return explicit;
  const raw = (process.env.WORKER_POLL_MS ?? '').trim();
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 500;
}

export async function startTurnLoop(options: StartTurnLoopOptions = {}): Promise<void> {
  const workerId = options.workerId ?? generateWorkerId();
  const pollMs = parsePollMs(options.pollMs);
  const logger = options.logger ?? defaultLogger;
  const ctx = createRunnerContext({ ...options, workerId });
  let stopped = false;
  let wake: (() => void) | null = null;

  const stop = () => {
    stopped = true;
    if (wake) {
      const resolve = wake;
      wake = null;
      resolve();
    }
  };

  const onSignal = () => {
    logger(`worker ${workerId} stopping`);
    stop();
  };

  const useSignals = !options.signal;
  if (useSignals) {
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
  } else if (options.signal!.aborted) {
    stopped = true;
  } else {
    options.signal!.addEventListener('abort', stop, { once: true });
  }

  const waitPoll = (ms: number): Promise<void> => {
    if (stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  };

  try {
    while (!stopped) {
      let turn: Turn | null = null;
      try {
        turn = await claimNextTurn({
          workerId,
          model: ctx.model,
          now: ctx.now,
          leaseTtlMs: ctx.leaseTtlMs,
        });
      } catch (error) {
        logger(`claim failed for ${workerId}`, error);
      }
      if (turn) {
        try {
          await processTurn(turn, ctx);
        } catch (error) {
          logger(`processTurn threw for ${turn.id}`, error);
        }
        continue;
      }
      await waitPoll(pollMs);
    }
  } finally {
    if (useSignals) {
      process.removeListener('SIGTERM', onSignal);
      process.removeListener('SIGINT', onSignal);
    } else {
      options.signal!.removeEventListener('abort', stop);
    }
  }
}
