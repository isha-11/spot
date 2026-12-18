import { withTransaction } from './db';
import { appendEvent } from './events';
import { newLedgerId } from './ids';
import {
  MockAdsClient,
  MockAdsError,
  type MatchType,
  type WriteResponse,
} from './mock-ads-client';
import { revalidateIntentProposal, STALE_PREFIX } from './intent/revalidate';
import type { ChangeType, ProposalTarget } from './types';

export type RequestedPayload = Record<string, unknown>;

export type ClaimedProposal = {
  proposalId: string;
  turnId: string;
  accountId: string;
  type: ChangeType;
  target: ProposalTarget;
  requested: RequestedPayload;
  idempotencyKey: string;
  ledgerId: string;
  priorAttempts: number;
  lastError: string | null;
  recovered: boolean;
  intentQueryId: string | null;
};

export type ApplyOutcome = 'confirmed' | 'partially_applied' | 'failed';

export type ApplyResult = {
  proposalId: string;
  ledgerId: string;
  outcome: ApplyOutcome;
  requested: RequestedPayload;
  confirmed: Record<string, unknown> | null;
  attempts: number;
  error: string | null;
};

export type AttemptStatus = 'success' | 'retry' | 'failed';

export type SleepFn = (ms: number) => Promise<void>;

export type ApplierOptions = {
  client?: MockAdsClient;
  sleep?: SleepFn;
  random?: () => number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  maxRetryAfterMs?: number;
  readBackAttempts?: number;
  readBackTimeoutMs?: number;
  readBackBackoffMs?: number;
  staleAfterMs?: number;
  maxItems?: number;
};

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BACKOFF_BASE_MS = 200;
const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;
const DEFAULT_READ_BACK_ATTEMPTS = 3;
const DEFAULT_READ_BACK_TIMEOUT_MS = 2_000;
const DEFAULT_READ_BACK_BACKOFF_MS = 150;
const DEFAULT_STALE_AFTER_MS = 60_000;
const DEFAULT_MAX_ITEMS = 10;

const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

class NonRetryableApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableApplyError';
  }
}

type ClaimRow = {
  id: string;
  turn_id: string;
  account_id: string;
  type: ChangeType;
  target: ProposalTarget;
  state: string;
  idempotency_key: string;
  intent_query_id: string | null;
};

type LedgerRow = {
  id: string;
  outcome: string;
  attempts: number;
  error: string | null;
};

type NegativeRequest = {
  accountId: string;
  adGroupId: string | null;
  keyword: string;
  matchType: MatchType;
};

type PauseRequest = {
  accountId: string;
  keywordId: string;
};

function normalizeKeyword(keyword: string): string {
  return keyword.trim().toLowerCase().replace(/\s+/g, ' ');
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export function buildRequestedPayload(
  type: ChangeType,
  target: ProposalTarget,
): RequestedPayload {
  if (type === 'add_negative_keyword') {
    return {
      accountId: target.accountId,
      adGroupId: target.adGroupId ?? null,
      keyword: target.keyword ?? '',
      matchType: target.matchType ?? 'phrase',
    };
  }
  return {
    accountId: target.accountId,
    keywordId: target.keywordId ?? '',
  };
}

function normalizeTargetForClaim(
  type: ChangeType,
  target: ProposalTarget,
  requested: RequestedPayload,
): RequestedPayload {
  if (type === 'add_negative_keyword') {
    const request = requested as NegativeRequest;
    return {
      accountId: request.accountId,
      adGroupId: request.adGroupId ?? null,
      keyword: request.keyword,
      matchType: request.matchType,
    };
  }
  const request = requested as PauseRequest;
  return { accountId: request.accountId, keywordId: request.keywordId };
}

/**
 * Claim one proposal to apply:
 * - approved/edited proposals with no ledger row
 * - stale applying proposals (updated_at older than staleAfterMs) whose ledger is not terminal
 *
 * Sets state = applying, creates or keeps a single pending ledger row carrying `requested`, and
 * records `apply.started` once per claim. Recovered rows keep their ledger id and attempt count.
 */
export async function claimNextProposal(options: ApplierOptions = {}): Promise<ClaimedProposal | null> {
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;

  return withTransaction(async (client) => {
    const result = await client.query<ClaimRow>(
      `SELECT p.id, p.turn_id, p.account_id, p.type, p.target, p.state, p.idempotency_key,
              p.intent_query_id
       FROM proposals p
       LEFT JOIN ledger l ON l.proposal_id = p.id
       WHERE (
         (p.state IN ('approved', 'edited') AND l.id IS NULL
           AND (p.intent_query_id IS NULL OR p.state = 'approved'))
         OR (
           p.state = 'applying'
           AND p.updated_at < now() - ($1::double precision * interval '1 millisecond')
           AND (l.id IS NULL OR l.outcome = 'pending')
         )
       )
       ORDER BY p.updated_at ASC, p.id ASC
       FOR UPDATE OF p SKIP LOCKED
       LIMIT 1`,
      [staleAfterMs],
    );

    const proposal = result.rows[0];
    if (!proposal) return null;

    // An edit decision may have been applied before the proposal moved to applying. Always merge
    // the latest edit over the original target so recovery keeps using the human's payload.
    const editResult = await client.query<{ edited_payload: ProposalTarget | null }>(
      `SELECT edited_payload
       FROM decisions
       WHERE proposal_id = $1 AND edited_payload IS NOT NULL
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [proposal.id],
    );
    // Intent proposals are never editable: the audited target is the only payload ever applied.
    const edited =
      proposal.intent_query_id !== null ? null : (editResult.rows[0]?.edited_payload ?? null);
    const effectiveTarget: ProposalTarget = edited
      ? ({ ...proposal.target, ...edited } as ProposalTarget)
      : proposal.target;

    const requested = normalizeTargetForClaim(
      proposal.type,
      effectiveTarget,
      buildRequestedPayload(proposal.type, effectiveTarget),
    );
    const accountId =
      asString((effectiveTarget as { accountId?: unknown }).accountId) || proposal.account_id;

    const ledgerResult = await client.query<LedgerRow>(
      `SELECT id, outcome, attempts, error
       FROM ledger
       WHERE proposal_id = $1
       FOR UPDATE`,
      [proposal.id],
    );
    const existing = ledgerResult.rows[0];
    if (existing && existing.outcome !== 'pending') {
      // Terminal ledger already exists: never apply again.
      return null;
    }

    let ledgerId: string;
    let priorAttempts: number;
    let lastError: string | null;
    if (existing) {
      ledgerId = existing.id;
      priorAttempts = Number(existing.attempts);
      lastError = existing.error;
      await client.query(
        `UPDATE ledger
         SET requested = $2::jsonb, updated_at = now()
         WHERE id = $1`,
        [ledgerId, JSON.stringify(requested)],
      );
    } else {
      ledgerId = newLedgerId();
      priorAttempts = 0;
      lastError = null;
      await client.query(
        `INSERT INTO ledger
           (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, NULL, 'pending', 0, NULL, now(), now())`,
        [ledgerId, proposal.id, proposal.idempotency_key, JSON.stringify(requested)],
      );
    }

    await client.query(
      `UPDATE proposals
       SET state = 'applying', updated_at = now()
       WHERE id = $1`,
      [proposal.id],
    );

    await appendEvent(
      proposal.turn_id,
      'apply.started',
      { proposalId: proposal.id, attempt: priorAttempts + 1 },
      { client, notify: true },
    );

    return {
      proposalId: proposal.id,
      turnId: proposal.turn_id,
      accountId,
      type: proposal.type,
      target: effectiveTarget,
      requested,
      idempotencyKey: proposal.idempotency_key,
      ledgerId,
      priorAttempts,
      lastError,
      recovered: proposal.state === 'applying',
      intentQueryId: proposal.intent_query_id,
    };
  });
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof NonRetryableApplyError) return false;
  if (error instanceof MockAdsError) {
    if (error.status === 0) return true;
    if (error.status === 401 || error.status === 429) return true;
    if (error.status >= 500) return true;
    return false;
  }
  // Unknown transport-shaped errors are treated as retryable network failures.
  return true;
}

function computeRetryDelay(
  failedAttemptNumber: number,
  error: unknown,
  config: {
    backoffBaseMs: number;
    maxRetryAfterMs: number;
    random: () => number;
  },
): number {
  if (error instanceof MockAdsError && error.status === 429 && error.retryAfterSeconds !== null) {
    const retryAfterMs = Math.max(0, error.retryAfterSeconds * 1000);
    return Math.min(retryAfterMs, config.maxRetryAfterMs);
  }
  const exponential = config.backoffBaseMs * Math.pow(2, failedAttemptNumber - 1);
  const jitter = Math.floor(config.random() * config.backoffBaseMs);
  return Math.min(exponential + jitter, config.maxRetryAfterMs);
}

async function performWrite(
  claim: ClaimedProposal,
  client: MockAdsClient,
): Promise<WriteResponse> {
  if (claim.type === 'add_negative_keyword') {
    const request = claim.requested as unknown as NegativeRequest;
    if (!request.keyword || !request.keyword.trim()) {
      throw new NonRetryableApplyError('add_negative_keyword requires a non-empty keyword');
    }
    return client.addNegativeKeyword(
      claim.accountId,
      {
        adGroupId: request.adGroupId ?? undefined,
        keyword: request.keyword,
        matchType: request.matchType ?? 'phrase',
      },
      claim.idempotencyKey,
    );
  }
  if (claim.type === 'pause_keyword') {
    const request = claim.requested as unknown as PauseRequest;
    if (!request.keywordId || !request.keywordId.trim()) {
      throw new NonRetryableApplyError('pause_keyword requires a keywordId');
    }
    return client.pauseKeyword(claim.accountId, request.keywordId, claim.idempotencyKey);
  }
  throw new NonRetryableApplyError(`unsupported change type: ${String(claim.type)}`);
}

async function recordAttempt(
  claim: ClaimedProposal,
  attemptNumber: number,
  status: AttemptStatus,
  error: string | null,
): Promise<void> {
  const payload: Record<string, unknown> = {
    proposalId: claim.proposalId,
    attempt: attemptNumber,
    status,
  };
  if (error !== null) payload.error = error;

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE ledger
       SET attempts = GREATEST(attempts, $2), error = $3, updated_at = now()
       WHERE id = $1`,
      [claim.ledgerId, attemptNumber, error],
    );
    // Heartbeat: keep a long retry series from being mistaken for a crashed claim.
    await client.query(
      `UPDATE proposals SET updated_at = now() WHERE id = $1`,
      [claim.proposalId],
    );
    await appendEvent(claim.turnId, 'apply.attempt', payload, { client, notify: true });
  });
}

type VerificationResult = {
  confirmed: Record<string, unknown> | null;
  reason: string | null;
};

async function verifyChange(
  claim: ClaimedProposal,
  config: {
    client: MockAdsClient;
    sleep: SleepFn;
    readBackAttempts: number;
    readBackTimeoutMs: number;
    readBackBackoffMs: number;
  },
): Promise<VerificationResult> {
  let reason: string | null = null;
  const request = claim.requested as Record<string, unknown>;

  for (let attempt = 1; attempt <= config.readBackAttempts; attempt += 1) {
    try {
      if (claim.type === 'add_negative_keyword') {
        const keyword = asString(request.keyword);
        const matchType = (asString(request.matchType) || 'phrase') as MatchType;
        const adGroupId = asString(request.adGroupId) || null;
        const { rows } = await config.client.getNegatives(claim.accountId, {
          timeoutMs: config.readBackTimeoutMs,
        });
        const found = rows.find(
          (row) =>
            normalizeKeyword(row.keyword) === normalizeKeyword(keyword) &&
            row.matchType === matchType &&
            (row.adGroupId ?? null) === adGroupId,
        );
        if (found) {
          return {
            confirmed: {
              id: found.id,
              keyword: found.keyword,
              matchType: found.matchType,
              adGroupId: found.adGroupId,
              createdAt: found.createdAt,
            },
            reason: null,
          };
        }
        reason = 'negative keyword not present in read-back';
      } else {
        const keywordId = asString(request.keywordId);
        const { rows } = await config.client.getKeywords(
          claim.accountId,
          {},
          { timeoutMs: config.readBackTimeoutMs },
        );
        const found = rows.find((row) => row.keywordId === keywordId && row.status === 'paused');
        if (found) {
          return {
            confirmed: {
              keywordId: found.keywordId,
              text: found.text,
              matchType: found.matchType,
              status: found.status,
              adGroupId: found.adGroupId,
              campaignId: found.campaignId,
            },
            reason: null,
          };
        }
        reason = 'keyword status is not paused in read-back';
      }
    } catch (error) {
      reason = errorMessage(error);
    }

    if (attempt < config.readBackAttempts) {
      await config.sleep(config.readBackBackoffMs * attempt);
    }
  }

  return { confirmed: null, reason };
}

async function finalizeApply(
  claim: ClaimedProposal,
  result: {
    outcome: ApplyOutcome;
    confirmed: Record<string, unknown> | null;
    attempts: number;
    error: string | null;
    requested: RequestedPayload;
  },
): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE proposals
       SET state = $2, updated_at = now()
       WHERE id = $1`,
      [claim.proposalId, result.outcome],
    );

    await client.query(
      `INSERT INTO ledger
         (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, now(), now())
       ON CONFLICT (proposal_id) DO UPDATE SET
         requested = EXCLUDED.requested,
         confirmed = EXCLUDED.confirmed,
         outcome = EXCLUDED.outcome,
         attempts = GREATEST(ledger.attempts, EXCLUDED.attempts),
         error = EXCLUDED.error,
         updated_at = now()`,
      [
        claim.ledgerId,
        claim.proposalId,
        claim.idempotencyKey,
        JSON.stringify(result.requested),
        result.confirmed === null ? null : JSON.stringify(result.confirmed),
        result.outcome,
        result.attempts,
        result.error,
      ],
    );

    if (result.outcome === 'confirmed') {
      await appendEvent(
        claim.turnId,
        'apply.confirmed',
        {
          proposalId: claim.proposalId,
          requested: result.requested,
          confirmed: result.confirmed,
        },
        { client, notify: true },
      );
    } else {
      await appendEvent(
        claim.turnId,
        'apply.failed',
        {
          proposalId: claim.proposalId,
          error: result.error ?? 'apply failed',
        },
        { client, notify: true },
      );
    }

    await appendEvent(
      claim.turnId,
      'ledger.updated',
      { proposalId: claim.proposalId, outcome: result.outcome },
      { client, notify: true },
    );
  });
}

export async function applyClaimedProposal(
  claim: ClaimedProposal,
  options: ApplierOptions = {},
): Promise<ApplyResult> {
  const client = options.client ?? new MockAdsClient();
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;
  const readBackAttempts = options.readBackAttempts ?? DEFAULT_READ_BACK_ATTEMPTS;
  const readBackTimeoutMs = options.readBackTimeoutMs ?? DEFAULT_READ_BACK_TIMEOUT_MS;
  const readBackBackoffMs = options.readBackBackoffMs ?? DEFAULT_READ_BACK_BACKOFF_MS;

  let attempts = claim.priorAttempts;
  let lastError = claim.lastError;
  let writeSucceeded = false;
  let attemptedWriteThisClaim = false;

  while (attempts < maxAttempts) {
    const attemptNumber = attempts + 1;
    attemptedWriteThisClaim = true;
    let writeError: unknown = null;
    let wrote = false;
    try {
      if (claim.intentQueryId !== null) {
        const verdict = await revalidateIntentProposal(
          { ...claim, intentQueryId: claim.intentQueryId },
          client,
          { allowOwnWrite: claim.recovered || claim.priorAttempts > 0 || attempts > claim.priorAttempts },
        );
        if (!verdict.ok) throw new NonRetryableApplyError(`${STALE_PREFIX}${verdict.stale}`);
      }
      await performWrite(claim, client);
      wrote = true;
    } catch (error) {
      writeError = error;
    }
    attempts = attemptNumber;

    if (wrote) {
      lastError = null;
      writeSucceeded = true;
      await recordAttempt(claim, attemptNumber, 'success', null);
      break;
    }

    const error = writeError;
    const message = errorMessage(error);
    lastError = message;
    const retryable = isRetryableError(error);
    const willRetry = retryable && attempts < maxAttempts;
    await recordAttempt(claim, attemptNumber, willRetry ? 'retry' : 'failed', message);
    if (!willRetry) break;

    if (error instanceof MockAdsError && error.status === 401) {
      try {
        await client.fetchToken();
      } catch (refreshError) {
        lastError = `${message}; token refresh failed: ${errorMessage(refreshError)}`;
      }
    }

    const delay = computeRetryDelay(attemptNumber, error, {
      backoffBaseMs,
      maxRetryAfterMs,
      random,
    });
    await sleep(delay);
  }

  let outcome: ApplyOutcome;
  let confirmed: Record<string, unknown> | null = null;
  let finalError: string | null = null;
  const verificationConfig = {
    client,
    sleep,
    readBackAttempts,
    readBackTimeoutMs,
    readBackBackoffMs,
  };

  if (writeSucceeded) {
    const verification = await verifyChange(claim, verificationConfig);
    if (verification.confirmed) {
      outcome = 'confirmed';
      confirmed = verification.confirmed;
      finalError = null;
    } else {
      outcome = 'partially_applied';
      confirmed = null;
      finalError = verification.reason
        ? `write applied but read-back did not confirm change: ${verification.reason}`
        : 'write applied but read-back did not confirm change';
    }
  } else if (!attemptedWriteThisClaim && claim.priorAttempts >= maxAttempts) {
    // Recovered with no attempt budget left: reconcile from the mock account instead of writing.
    const verification = await verifyChange(claim, verificationConfig);
    if (verification.confirmed) {
      outcome = 'confirmed';
      confirmed = verification.confirmed;
      finalError = null;
    } else {
      outcome = 'failed';
      confirmed = null;
      finalError = lastError ?? 'apply attempts exhausted';
    }
  } else {
    outcome = 'failed';
    confirmed = null;
    finalError = lastError ?? 'apply failed';
  }

  await finalizeApply(claim, {
    outcome,
    confirmed,
    attempts,
    error: finalError,
    requested: claim.requested,
  });

  return {
    proposalId: claim.proposalId,
    ledgerId: claim.ledgerId,
    outcome,
    requested: claim.requested,
    confirmed,
    attempts,
    error: finalError,
  };
}

export async function processNextProposal(
  options: ApplierOptions = {},
): Promise<ApplyResult | null> {
  const claim = await claimNextProposal(options);
  if (!claim) return null;
  return applyClaimedProposal(claim, options);
}

export async function runApplierOnce(options: ApplierOptions = {}): Promise<ApplyResult[]> {
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const client = options.client ?? new MockAdsClient();
  const resolved: ApplierOptions = { ...options, client };
  const results: ApplyResult[] = [];

  for (let i = 0; i < maxItems; i += 1) {
    const claim = await claimNextProposal(resolved);
    if (!claim) break;
    const result = await applyClaimedProposal(claim, resolved);
    results.push(result);
  }

  return results;
}
