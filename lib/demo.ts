import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { computeAuditWindows } from './agent/windows';
import { query, withTransaction } from './db';
import { appendEvent } from './events';
import { newTurnId } from './ids';
import { auditFingerprint, guardFindings } from './intent/guard';
import type { Finding, IntentInput } from './intent/contracts';
import { scenarioForIntent, showcaseFindings, showcaseInput } from './intent/showcase';
import { demoStory } from './intent/stories';
import { finishAudit, insertAudit } from './intent/store';
import { MockAdsClient, MockAdsError } from './mock-ads-client';

export const SHOWCASE_ACCOUNT_ID = 'showcase';
export const SHOWCASE_TURN_ID = 'turn_showcase';
export const SHOWCASE_MODEL = 'showcase-replay';
export const SPEND_CARRY_TURN_ID = 'turn_spend_carry';
export const VISITOR_COOKIE = 'spot_visitor';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Seeded replay turns (showcase and sandbox)
// ---------------------------------------------------------------------------

export type SeedOptions = { force?: boolean };
export type SeedResult = { seeded: boolean; turnId: string; proposals: number; events: number };

/** Inserts a completed replay turn with its audit through the same store the live worker uses. */
async function writeReplayTurn(
  tx: PoolClient,
  args: { turnId: string; accountId: string; visitorId: string | null; input: IntentInput; findings?: Finding[] },
): Promise<string[]> {
  const { turnId, accountId, visitorId, input } = args;
  const raw = args.findings ?? showcaseFindings();
  const guarded = guardFindings(input, raw, []);
  await tx.query(
    `INSERT INTO turns (id, account_id, visitor_id, agent_version, status, model, cost_usd, tokens_in, tokens_out, completed_at)
     VALUES ($1, $2, $3, 'v1', 'completed', $4, 0, 0, 0, now())`,
    [turnId, accountId, visitorId, SHOWCASE_MODEL],
  );
  const windows = computeAuditWindows(input.asOf);
  const opts = { client: tx, notify: false };
  await appendEvent(
    turnId,
    'audit.requested',
    { accountId, from: windows.from, to: windows.to, agentVersion: 'v1', businessVersion: input.business.version },
    opts,
  );
  await appendEvent(turnId, 'turn.started', { workerId: 'showcase-seed' }, opts);
  await insertAudit(tx, turnId, input, [], auditFingerprint(input, []));
  const proposalIds = await finishAudit(tx, turnId, raw, guarded.findings, guarded.blocked);
  await appendEvent(turnId, 'turn.completed', { proposals: proposalIds }, opts);
  return proposalIds;
}

async function countEvents(turnId: string): Promise<number> {
  const r = await query<{ n: string }>('SELECT count(*) AS n FROM events WHERE turn_id = $1', [turnId]);
  return Number(r.rows[0]?.n ?? 0);
}

async function showcaseComplete(tx: { query: PoolClient['query'] }): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM turns t JOIN intent_audits a ON a.turn_id = t.id
     WHERE t.id = $1 AND t.status = 'completed' AND a.findings IS NOT NULL`,
    [SHOWCASE_TURN_ID],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function seedShowcase(options: SeedOptions = {}): Promise<SeedResult> {
  const result = await withTransaction(async (tx): Promise<{ seeded: boolean; ids: string[] }> => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['spot_showcase_seed']);
    if (!options.force && (await showcaseComplete(tx))) return { seeded: false, ids: [] };
    await tx.query('DELETE FROM turns WHERE id = $1', [SHOWCASE_TURN_ID]);
    const ids = await writeReplayTurn(tx, {
      turnId: SHOWCASE_TURN_ID,
      accountId: SHOWCASE_ACCOUNT_ID,
      visitorId: null,
      input: showcaseInput(),
    });
    return { seeded: true, ids };
  });
  const proposals = result.seeded
    ? result.ids.length
    : Number((await query<{ n: string }>('SELECT count(*) AS n FROM proposals WHERE turn_id = $1', [SHOWCASE_TURN_ID])).rows[0]?.n ?? 0);
  return { seeded: result.seeded, turnId: SHOWCASE_TURN_ID, proposals, events: await countEvents(SHOWCASE_TURN_ID) };
}

// ---------------------------------------------------------------------------
// Visitor identity and sandbox
// ---------------------------------------------------------------------------

export const DEMO_STORIES = ['northwind', 'northpeak', 'coolbreeze'] as const;
export type DemoStoryId = (typeof DEMO_STORIES)[number];
export const DEFAULT_STORY: DemoStoryId = 'northwind';

export function isDemoStory(value: unknown): value is DemoStoryId {
  return typeof value === 'string' && (DEMO_STORIES as readonly string[]).includes(value);
}

/** Northwind keeps its original account id; every other story hashes the story into its own id. */
export function sandboxAccountId(visitorId: string, story: DemoStoryId = DEFAULT_STORY): string {
  const seed = story === DEFAULT_STORY ? visitorId : `${visitorId}:${story}`;
  return `sbx_${createHash('sha256').update(seed).digest('hex').slice(0, 16)}`;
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

export type SandboxAccount = { accountId: string; visitorId: string; input: IntentInput };

/** The only way to resolve an account for a request: the row must belong to this visitor. */
export async function loadSandboxAccount(
  visitorId: string,
  story: DemoStoryId = DEFAULT_STORY,
): Promise<SandboxAccount | null> {
  const r = await query<{ account_id: string; visitor_id: string; input: IntentInput | null }>(
    'SELECT account_id, visitor_id, input FROM intent_accounts WHERE visitor_id = $1 AND story = $2',
    [visitorId, story],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { accountId: row.account_id, visitorId: row.visitor_id, input: row.input ?? demoStory(story).input };
}

/** Registers the mock scenario for an account if the mock API does not know it yet. */
export async function ensureMockAccount(mockAds: MockAdsClient, accountId: string, input: IntentInput): Promise<void> {
  try {
    await mockAds.getAccount(accountId);
    return;
  } catch (error) {
    if (!(error instanceof MockAdsError) || error.status !== 404) throw error;
  }
  try {
    await mockAds.registerAccount(scenarioForIntent(input, accountId));
  } catch (error) {
    if (!(error instanceof MockAdsError) || error.status !== 409) throw error;
  }
}

export type SandboxResult = { accountId: string; turnId: string; created: boolean };

export async function ensureSandbox(
  visitorId: string,
  options: { mockAds?: MockAdsClient; story?: DemoStoryId } = {},
): Promise<SandboxResult> {
  const mockAds = options.mockAds ?? new MockAdsClient();
  const story = options.story ?? DEFAULT_STORY;
  const seed = demoStory(story);
  const accountId = sandboxAccountId(visitorId, story);
  const known = await loadSandboxAccount(visitorId, story);
  await ensureMockAccount(mockAds, accountId, known?.input ?? seed.input);

  return withTransaction(async (tx): Promise<SandboxResult> => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`spot_sandbox:${visitorId}`]);
    await tx.query(
      `INSERT INTO intent_accounts (account_id, visitor_id, story, input)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (account_id) DO NOTHING`,
      [accountId, visitorId, story, JSON.stringify(seed.input)],
    );
    const account = await tx.query<{ input: IntentInput | null }>(
      'SELECT input FROM intent_accounts WHERE account_id = $1 AND visitor_id = $2 AND story = $3',
      [accountId, visitorId, story],
    );
    if (!account.rows[0]) throw new Error('sandbox account is owned by another visitor');
    const found = await tx.query<{ id: string }>(
      `SELECT t.id FROM turns t
       JOIN intent_audits a ON a.turn_id = t.id
       WHERE t.visitor_id = $1 AND t.account_id = $2
       ORDER BY t.created_at DESC, t.id DESC LIMIT 1`,
      [visitorId, accountId],
    );
    if (found.rows[0]) return { accountId, turnId: found.rows[0].id, created: false };
    const turnId = newTurnId();
    await writeReplayTurn(tx, {
      turnId,
      accountId,
      visitorId,
      input: account.rows[0].input ?? seed.input,
      findings: seed.findings,
    });
    return { accountId, turnId, created: true };
  });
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
  await query('DELETE FROM intent_accounts');
  const showcase = await seedShowcase({ force: true });
  return { turnsDeleted: deleted.rowCount ?? 0, showcase };
}
