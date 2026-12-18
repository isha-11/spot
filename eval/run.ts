import { randomBytes } from 'node:crypto';
import { query, withTransaction } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { newEvalRunId, newTurnId } from '../lib/ids';
import type { CompleteRequest, CompleteResponse } from '../lib/llm';
import { buildInitialMessages } from '../lib/agent/prompt';
import { getTurnById, getTurnProposals, mapTurnRow, type TurnRow } from '../lib/agent/store';
import { computeAuditWindows } from '../lib/agent/windows';
import type { MockAdsClient } from '../lib/mock-ads-client';
import type { AgentVersion, Proposal, Turn, TurnEvent } from '../lib/types';
import { generateWorkerId, processTurn } from '../worker/runner';
import { checkEvidence, scoreProposals, type NormalizedProposal, type ScoreDetail } from './score';
import { writeTrace } from './trace';
import type { EvalCase, EvalScores } from './types';

export type RunCaseOptions = {
  evalCase: EvalCase;
  version: AgentVersion;
  model: string;
  runIndex: number;
  mockAds: MockAdsClient;
  runCapUsd?: number;
  complete?: (request: CompleteRequest) => Promise<CompleteResponse>;
  tracesDir?: string;
  workerId?: string;
};

export type RunOutcome = {
  runId: string;
  turn: Turn;
  accountId: string;
  proposals: Proposal[];
  normalized: NormalizedProposal[];
  scores: EvalScores;
  detail: ScoreDetail;
  costUsd: number;
  latencyMs: number;
  tracePath: string;
  events: TurnEvent[];
};

/** Mirrors POST /api/audits: turn row + audit.requested event in one transaction. */
export async function createAuditTurn(
  accountId: string,
  agentVersion: AgentVersion,
  model: string,
  window: { from: string; to: string },
): Promise<string> {
  const turnId = newTurnId();
  await withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO turns (id, account_id, agent_version, status, model) VALUES ($1, $2, $3, 'queued', $4)`,
      [turnId, accountId, agentVersion, model],
    );
    await appendEvent(
      turnId,
      'audit.requested',
      { accountId, from: window.from, to: window.to, agentVersion, source: 'eval' },
      { client: tx, notify: false },
    );
  });
  return turnId;
}

/** Claim this specific turn (claimNextTurn would take the oldest queued turn of anyone). */
export async function claimTurnById(turnId: string, workerId: string, leaseTtlMs = 60_000): Promise<Turn | null> {
  const now = new Date();
  return withTransaction(async (tx) => {
    const updated = await tx.query<TurnRow>(
      `UPDATE turns
       SET status = 'running', lease_owner = $2, lease_expires_at = $3, updated_at = $4
       WHERE id = $1 AND status = 'queued'
       RETURNING *`,
      [turnId, workerId, new Date(now.getTime() + leaseTtlMs).toISOString(), now.toISOString()],
    );
    if (!updated.rows[0]) return null;
    const turn = mapTurnRow(updated.rows[0]);
    await appendEvent(turnId, 'turn.started', { workerId, agentVersion: turn.agentVersion }, { client: tx, notify: false });
    return turn;
  });
}

export async function waitForTerminal(turnId: string, timeoutMs = 10 * 60_000): Promise<Turn> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const turn = await getTurnById(turnId);
    if (turn && (turn.status === 'completed' || turn.status === 'failed')) return turn;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`turn ${turnId} did not reach a terminal state within ${timeoutMs}ms`);
}

export async function runCase(options: RunCaseOptions): Promise<RunOutcome> {
  const { evalCase, version, model, mockAds } = options;
  const runId = newEvalRunId();
  const accountId = `${evalCase.spec.id}-${randomBytes(3).toString('hex')}`;
  const spec = { ...structuredClone(evalCase.spec), id: accountId };
  await mockAds.registerAccount(spec);

  const meta = await mockAds.getAccount(accountId);
  const windows = computeAuditWindows(meta.asOf);
  const turnId = await createAuditTurn(accountId, version, model, windows);
  const workerId = options.workerId ?? generateWorkerId();

  const startedAt = Date.now();
  const claimed = await claimTurnById(turnId, workerId);
  if (claimed) {
    await processTurn(claimed, {
      workerId,
      mockAds,
      model,
      runCapUsd: options.runCapUsd,
      ...(options.complete ? { complete: options.complete } : {}),
      logger: () => {},
    });
  }
  const turn = await waitForTerminal(turnId);
  const latencyMs = Date.now() - startedAt;

  const proposals = await getTurnProposals(turnId);
  const events = await readEvents(turnId);
  const failedEvent = [...events].reverse().find((e) => e.type === 'turn.failed');
  const proposeCalls = events
    .filter((e) => e.type === 'tool.call' && (e.payload as Record<string, unknown>).name === 'propose_change')
    .map((e) => ((e.payload as Record<string, unknown>).args ?? {}) as Record<string, unknown>);
  const evidence = await checkEvidence(proposeCalls, { accountId, turnId, mockAds });

  const { scores, detail } = scoreProposals({
    evalCase,
    proposals,
    turn: {
      status: turn.status,
      error: failedEvent ? String((failedEvent.payload as Record<string, unknown>).error ?? '') : null,
    },
    evidence,
  });

  const messages = buildInitialMessages(version, meta, windows);
  const tracePath = await writeTrace({
    runId,
    baseDir: options.tracesDir,
    run: {
      runId,
      caseId: evalCase.id,
      suite: evalCase.suite,
      agentVersion: version,
      model,
      runIndex: options.runIndex,
      accountId,
      turnId,
      status: turn.status,
      costUsd: turn.costUsd,
      tokensIn: turn.tokensIn,
      tokensOut: turn.tokensOut,
      latencyMs,
      scores,
      detail,
    },
    systemPrompt: messages[0]?.content ?? '',
    userPrompt: messages[1]?.content ?? '',
    events,
    proposals,
  });

  return {
    runId,
    turn,
    accountId,
    proposals,
    normalized: detail.proposals,
    scores,
    detail,
    costUsd: turn.costUsd,
    latencyMs,
    tracePath,
    events,
  };
}

export async function totalSpendUsd(): Promise<number> {
  const result = await query<{ total: string | null }>('SELECT COALESCE(SUM(cost), 0) AS total FROM eval_runs');
  return Number(result.rows[0]?.total ?? 0);
}
