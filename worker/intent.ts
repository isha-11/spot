import { query, withTransaction } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import type { CompleteRequest, CompleteResponse } from '../lib/llm';
import { guardFindings } from '../lib/intent/guard';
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

  // Replay: a paid model response is already recorded, reuse it instead of paying again.
  const events = await readEvents(turnId);
  const recorded = [...events].reverse().find((e) => e.type === 'model.response');

  let captured: CompleteResponse | null = null;
  let replayed = false;
  const completeFn = async (request: CompleteRequest): Promise<CompleteResponse> => {
    if (recorded) {
      replayed = true;
      const content = typeof recorded.payload.content === 'string' ? recorded.payload.content : '';
      const response: CompleteResponse = {
        content,
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      };
      return response;
    }
    if (env.isLeaseLost()) throw new LeaseLostError();
    const response = await env.complete(request);
    captured = response;
    return response;
  };

  if (!recorded) {
    if (env.runCapUsd > 0 && (await readCost(turnId)) >= env.runCapUsd) return fail('run_cap_reached');
    await env.appendOwnedEvent('model.request', {
      model: env.model,
      step: 1,
      mode: 'spot',
      queryCount: audit.input.queries.length,
    });
  }

  const startedAt = Date.now();
  const result = await interpret(audit.input, { mode: 'spot', model: env.model, complete: completeFn });
  if (env.isLeaseLost()) throw new LeaseLostError();
  env.logger(`intent turn ${turnId} model ${env.model} (${Date.now() - startedAt}ms${replayed ? ', replayed' : ''})`);

  let cost = await readCost(turnId);
  const response = captured as CompleteResponse | null;
  if (response) {
    const usage = result.usage;
    const nowIso = env.now().toISOString();
    const recordedEvent = await withTransaction(async (tx) => {
      const owned = await tx.query<{ cost_usd: string | number }>(
        `UPDATE turns
         SET cost_usd = cost_usd + $3::numeric, tokens_in = tokens_in + $4,
             tokens_out = tokens_out + $5, updated_at = $6
         WHERE id = $1 AND status = 'running' AND lease_owner = $2
         RETURNING cost_usd`,
        [turnId, env.workerId, usage.costUsd, usage.inputTokens, usage.outputTokens, nowIso],
      );
      if (!owned.rowCount) throw new LeaseLostError();
      cost = Number(owned.rows[0]!.cost_usd);
      return appendEvent(
        turnId,
        'model.response',
        {
          step: 1,
          content: typeof response.content === 'string' ? response.content : '',
          toolCalls: [],
          usage,
        },
        { client: tx, notify: false },
      );
    });
    await env.notify(turnId, recordedEvent.seq, recordedEvent.type);
  }

  if (result.error) return fail(result.error);

  if (env.runCapUsd > 0 && cost >= env.runCapUsd) return fail('run_cap_reached');

  const guarded = guardFindings(audit.input, result.findings, audit.existing);
  if (guarded.findings.length !== audit.input.queries.length) {
    return fail(guarded.blocked[0]?.reason ?? 'guard_rejected_output');
  }

  const committed = await commitAudit(env, result.findings, guarded.findings, guarded.blocked);
  for (const e of committed.events) await env.notify(turnId, e.seq, e.type);
  return { status: 'completed', proposals: committed.ids, costUsd: cost };
}
