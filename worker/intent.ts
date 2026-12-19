import { query, withTransaction } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import type { CompleteRequest, CompleteResponse, LlmToolCall, LlmUsage } from '../lib/llm';
import { guardFindings } from '../lib/intent/guard';
import { reviewFindings, type ReviewResult } from '../lib/intent/review';
import { interpret } from '../lib/intent/interpret';
import { finishAudit, loadAudit, type StoredAudit } from '../lib/intent/store';
import type { TurnEvent } from '../lib/types';

export class LeaseLostError extends Error {
  constructor() {
    super('lease lost');
    this.name = 'LeaseLostError';
  }
}

export type IntentRunEnv = {
  turnId: string;
  workerId: string;
  model: string;
  runCapUsd: number;
  now: () => Date;
  complete: (request: CompleteRequest) => Promise<CompleteResponse>;
  logger: (message: string, error?: unknown) => void;
  isLeaseLost: () => boolean;
  appendOwnedEvent: (type: string, payload: Record<string, unknown>) => Promise<TurnEvent>;
  finalize: (
    status: 'failed',
    eventType: 'turn.failed',
    payload: Record<string, unknown>,
  ) => Promise<TurnEvent>;
  notify: (turnId: string, seq: number, type: string) => Promise<void>;
};

export type IntentRunResult = {
  status: 'completed' | 'failed';
  error?: string;
  proposals?: string[];
  costUsd?: number;
};

/** Returns the audit for a claimed turn, or null for legacy turns (including unmigrated databases). */
export async function loadIntentAudit(turnId: string): Promise<StoredAudit | null> {
  try {
    return await loadAudit(turnId);
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') return null;
    throw error;
  }
}

async function readCost(turnId: string): Promise<number> {
  const r = await query<{ cost_usd: string | number }>('SELECT cost_usd FROM turns WHERE id = $1', [
    turnId,
  ]);
  return Number(r.rows[0]?.cost_usd ?? 0);
}

/**
 * Atomically persists the audit, creates review proposals and completes the turn,
 * all under the turn row lock and only while this worker still owns the lease.
 */
async function commitAudit(
  env: IntentRunEnv,
  raw: Parameters<typeof finishAudit>[2],
  findings: Parameters<typeof finishAudit>[3],
  blocked: Parameters<typeof finishAudit>[4],
): Promise<{ ids: string[]; events: TurnEvent[] }> {
  if (env.isLeaseLost()) throw new LeaseLostError();
  const nowIso = env.now().toISOString();
  return withTransaction(async (tx) => {
    const owned = await tx.query(
      `SELECT id FROM turns WHERE id = $1 AND status = 'running' AND lease_owner = $2 FOR UPDATE`,
      [env.turnId, env.workerId],
    );
    if (!owned.rowCount) throw new LeaseLostError();
    const before = await tx.query<{ max: number | null }>(
      'SELECT max(seq) AS max FROM events WHERE turn_id = $1',
      [env.turnId],
    );
    const ids = await finishAudit(tx, env.turnId, raw, findings, blocked);
    await tx.query(
      `UPDATE turns SET status = 'completed', lease_expires_at = NULL,
              completed_at = $2, updated_at = $2
       WHERE id = $1`,
      [env.turnId, nowIso],
    );
    await appendEvent(env.turnId, 'turn.completed', { proposals: ids }, { client: tx, notify: false });
    const added = await tx.query<{
      id: string | number;
      turn_id: string;
      seq: number;
      type: string;
      payload: Record<string, unknown>;
      created_at: Date | string;
    }>('SELECT * FROM events WHERE turn_id = $1 AND seq > $2 ORDER BY seq', [
      env.turnId,
      Number(before.rows[0]?.max ?? 0),
    ]);
    const events = added.rows.map((row) => ({
      id: Number(row.id),
      turnId: row.turn_id,
      seq: row.seq,
      type: row.type,
      payload: row.payload ?? {},
      createdAt: new Date(row.created_at).toISOString(),
    }));
    return { ids, events };
  });
}

export class RunCapError extends Error {
  constructor() {
    super('run_cap_reached');
    this.name = 'RunCapError';
  }
}

/** The model provider call itself failed or the recorded response is unusable; no state was lost. */
export class ModelStepError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ModelStepError';
  }
}

export type ModelStep = 1 | 2;

function sanitizeUsage(u: unknown): LlmUsage {
  const r = (u ?? {}) as Partial<LlmUsage>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
  return { inputTokens: n(r.inputTokens), outputTokens: n(r.outputTokens), costUsd: n(r.costUsd) };
}

function eventStep(payload: Record<string, unknown>): number {
  return payload.step === undefined ? 1 : Number(payload.step);
}

/**
 * One durable model step. Replays the recorded response for this exact step (events without a
 * step count as step 1); otherwise checks the cap, records the request, calls the model, and
 * records the response together with its spend under the lease. Throws LeaseLostError,
 * RunCapError (before the call), ModelStepError for provider failures or an unusable recording,
 * and persistence errors as they are. Never swallows them.
 */
export async function runModelStep(
  env: IntentRunEnv,
  step: ModelStep,
  request: CompleteRequest,
  meta: Record<string, unknown> = {},
): Promise<{ response: CompleteResponse; replayed: boolean }> {
  const { turnId } = env;
  const events = await readEvents(turnId);
  const recorded = [...events].reverse().find((e) => e.type === 'model.response' && eventStep(e.payload) === step);
  if (recorded) {
    const { content, toolCalls } = recorded.payload;
    if (typeof content !== 'string' || !Array.isArray(toolCalls)) throw new ModelStepError('recorded response invalid');
    return {
      response: { content, toolCalls: toolCalls as LlmToolCall[], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } },
      replayed: true,
    };
  }

  if (env.isLeaseLost()) throw new LeaseLostError();
  if (env.runCapUsd > 0 && (await readCost(turnId)) >= env.runCapUsd) throw new RunCapError();
  await env.appendOwnedEvent('model.request', { model: env.model, step, ...meta });

  if (env.isLeaseLost()) throw new LeaseLostError();
  let response: CompleteResponse;
  try {
    response = await env.complete(request);
  } catch (error) {
    if (error instanceof LeaseLostError) throw error;
    throw new ModelStepError('model call failed', { cause: error });
  }
  if (env.isLeaseLost()) throw new LeaseLostError();

  const usage = sanitizeUsage(response?.usage);
  const nowIso = env.now().toISOString();
  const event = await withTransaction(async (tx) => {
    const owned = await tx.query(
      `UPDATE turns
       SET cost_usd = cost_usd + $3::numeric, tokens_in = tokens_in + $4,
           tokens_out = tokens_out + $5, updated_at = $6
       WHERE id = $1 AND status = 'running' AND lease_owner = $2
       RETURNING cost_usd`,
      [turnId, env.workerId, usage.costUsd, usage.inputTokens, usage.outputTokens, nowIso],
    );
    if (!owned.rowCount) throw new LeaseLostError();
    return appendEvent(
      turnId,
      'model.response',
      {
        step,
        content: typeof response?.content === 'string' ? response.content : '',
        toolCalls: Array.isArray(response?.toolCalls) ? response.toolCalls : [],
        usage,
      },
      { client: tx, notify: false },
    );
  });
  await env.notify(turnId, event.seq, event.type);
  return { response, replayed: false };
}

export async function runIntentTurn(env: IntentRunEnv, audit: StoredAudit): Promise<IntentRunResult> {
  const { turnId } = env;
  const fail = async (error: string): Promise<IntentRunResult> => {
    await env.finalize('failed', 'turn.failed', { error });
    return { status: 'failed', error, costUsd: await readCost(turnId) };
  };

  // Replay: a previous run already persisted the audit but did not finish the turn.
  if (audit.findings !== null && audit.raw !== null) {
    const { ids, events } = await commitAudit(env, audit.raw, audit.findings, audit.blocked ?? []);
    for (const e of events) await env.notify(turnId, e.seq, e.type);
    return { status: 'completed', proposals: ids, costUsd: await readCost(turnId) };
  }

  let pending: unknown = null;
  let replayed = false;
  const completeFn = async (request: CompleteRequest): Promise<CompleteResponse> => {
    try {
      const step = await runModelStep(env, 1, request, {
        mode: 'spot',
        queryCount: audit.input.queries.length,
      });
      replayed = step.replayed;
      return step.response;
    } catch (error) {
      if (!(error instanceof ModelStepError)) pending = error;
      throw error;
    }
  };

  const startedAt = Date.now();
  const result = await interpret(audit.input, { mode: 'spot', model: env.model, complete: completeFn });
  if (pending instanceof RunCapError) return fail('run_cap_reached');
  if (pending) throw pending;
  if (env.isLeaseLost()) throw new LeaseLostError();
  env.logger(`intent turn ${turnId} model ${env.model} (${Date.now() - startedAt}ms${replayed ? ', replayed' : ''})`);

  const cost = await readCost(turnId);

  if (result.error) return fail(result.error);

  if (env.runCapUsd > 0 && cost >= env.runCapUsd) return fail('run_cap_reached');

  let reviewPending: unknown = null;
  let reviewed: ReviewResult;
  try {
    reviewed = await reviewFindings(audit.input, result.findings, audit.existing, {
      model: env.model,
      complete: async (request) => {
        try {
          return (await runModelStep(env, 2, request, { mode: 'verify' })).response;
        } catch (error) {
          if (!(error instanceof ModelStepError)) reviewPending = error;
          throw error;
        }
      },
    });
  } catch (error) {
    if (reviewPending || !(error instanceof ModelStepError)) throw reviewPending ?? error;
    env.logger(`intent turn ${turnId} verification unavailable`, error);
    reviewed = {
      ...guardFindings(audit.input, result.findings, audit.existing),
      verified: [],
      verificationError: 'model call failed',
    };
  }
  if (reviewPending) throw reviewPending;
  if (env.isLeaseLost()) throw new LeaseLostError();

  const total = await readCost(turnId);
  if (env.runCapUsd > 0 && total >= env.runCapUsd) return fail('run_cap_reached');

  const guarded = reviewed;
  if (guarded.findings.length !== audit.input.queries.length) {
    return fail(guarded.blocked[0]?.reason ?? 'guard_rejected_output');
  }

  const committed = await commitAudit(env, result.findings, guarded.findings, guarded.blocked);
  for (const e of committed.events) await env.notify(turnId, e.seq, e.type);
  return { status: 'completed', proposals: committed.ids, costUsd: total };
}
