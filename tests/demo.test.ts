import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { MockAdsClient, MockAdsError } from '../lib/mock-ads-client';
import { dbAvailable, TEST_DATABASE_URL, withDatabase } from './helpers/db';
import { startMockServer, type MockServer } from './helpers/mock-server';

const TOKEN = 'test-token';
const dbName = `spot_demo_test_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;

type Json = Record<string, any>;

function post(url: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function cookiesFrom(response: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(';');
    const [name, value] = pair!.split('=');
    out[name!.trim()] = value!.trim();
  }
  return out;
}

describe.runIf(dbAvailable)('demo: seed, sandbox, caps, reset', () => {
  let server: MockServer;
  let client: MockAdsClient;
  let admin: Client;
  const saved: Record<string, string | undefined> = {};
  const envKeys = [
    'DATABASE_URL',
    'MOCK_ADS_URL',
    'MOCK_ADS_TOKEN',
    'DEMO_AUDITS_PER_HOUR',
    'DEMO_DAILY_CAP_USD',
    'RESET_SECRET',
  ];

  let db: typeof import('../lib/db');
  let demo: typeof import('../lib/demo');
  let validator: typeof import('../lib/validator');

  beforeAll(async () => {
    for (const key of envKeys) saved[key] = process.env[key];
    admin = new Client({ connectionString: withDatabase(TEST_DATABASE_URL, 'postgres') });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
    await runMigrations({ databaseUrl: process.env.DATABASE_URL });

    server = await startMockServer({ staticToken: TOKEN });
    process.env.MOCK_ADS_URL = server.url;
    process.env.MOCK_ADS_TOKEN = TOKEN;
    process.env.RESET_SECRET = 'test-secret';
    client = new MockAdsClient({ baseUrl: server.url, token: TOKEN });

    db = await import('../lib/db');
    demo = await import('../lib/demo');
    validator = await import('../lib/validator');
  });

  afterAll(async () => {
    await db?.closeDb();
    await server?.close();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  beforeEach(() => {
    process.env.DEMO_AUDITS_PER_HOUR = '3';
    process.env.DEMO_DAILY_CAP_USD = '5';
  });

  const q = <T extends Record<string, any> = Json>(text: string, params?: unknown[]) =>
    db.query<T>(text, params);

  async function sandbox(cookie?: string): Promise<Response> {
    const { POST } = await import('../app/api/demo/sandbox/route');
    return POST(post('http://localhost/api/demo/sandbox', undefined, cookie ? { cookie } : {}));
  }

  async function audit(body: Json, cookie?: string): Promise<{ status: number; json: Json }> {
    const { POST } = await import('../app/api/audits/route');
    const response = await POST(post('http://localhost/api/audits', body, cookie ? { cookie } : {}));
    return { status: response.status, json: (await response.json()) as Json };
  }

  async function reset(secret?: string): Promise<Response> {
    const { POST } = await import('../app/api/demo/reset/route');
    return POST(post('http://localhost/api/demo/reset', undefined, secret ? { 'x-reset-secret': secret } : {}));
  }

  it('seeds the showcase idempotently and its proposals pass the validator', async () => {
    const first = await demo.seedShowcase({ mockAds: client });
    expect(first.seeded).toBe(true);
    const second = await demo.seedShowcase({ mockAds: client });
    expect(second.seeded).toBe(false);
    expect(second.events).toBe(first.events);

    const turns = await q(`SELECT * FROM turns WHERE id = 'turn_showcase'`);
    expect(turns.rows).toHaveLength(1);
    expect(turns.rows[0]!.status).toBe('completed');
    expect(Number(turns.rows[0]!.cost_usd)).toBe(0);

    const proposals = await q(`SELECT * FROM proposals WHERE turn_id = 'turn_showcase' ORDER BY id`);
    expect(proposals.rows.map((r) => r.id)).toEqual(['prop_showcase_negative', 'prop_showcase_pause']);
    expect(proposals.rows.every((r) => r.state === 'awaiting_approval')).toBe(true);
    const negative = proposals.rows.find((r) => r.type === 'add_negative_keyword')!;
    const pause = proposals.rows.find((r) => r.type === 'pause_keyword')!;
    expect(negative.target.keyword).toBe('free coffee vouchers');
    expect(pause.target.keyword).toBe('wholesale coffee beans');

    for (const row of proposals.rows) {
      const result = await validator.validateProposal(
        { type: row.type, target: row.target, reason: row.reason, evidence: row.evidence },
        { accountId: 'showcase', turnId: 'turn_showcase', mockAds: client },
      );
      expect(result.notes).toEqual([]);
      expect(result.ok).toBe(true);
    }

    const events = await q(`SELECT seq, type, payload FROM events WHERE turn_id = 'turn_showcase' ORDER BY seq`);
    const types = events.rows.map((e) => e.type);
    expect(events.rows.map((e) => e.seq)).toEqual(events.rows.map((_, i) => i + 1));
    expect(types[0]).toBe('audit.requested');
    expect(types[1]).toBe('turn.started');
    expect(types.at(-1)).toBe('turn.completed');
    for (const type of ['model.request', 'model.response', 'tool.call', 'tool.result', 'proposal.created']) {
      expect(types).toContain(type);
    }
    expect(types.filter((t) => t === 'proposal.created')).toHaveLength(2);
    const rejected = events.rows.filter((e) => e.type === 'validator.rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.payload.target.keyword).toBe('northwind coffee');
    expect(rejected[0]!.payload.notes.join(' ')).toContain('brand');
  });

  it('creates a per-visitor sandbox by cloning the showcase, idempotently', async () => {
    await demo.seedShowcase({ mockAds: client });
    const first = await sandbox();
    expect(first.status).toBe(200);
    const body = (await first.json()) as Json;
    const cookies = cookiesFrom(first);
    expect(cookies.spot_visitor).toMatch(/^[0-9a-f-]{36}$/);
    expect(cookies.spot_account).toBe(body.accountId);
    expect(first.headers.getSetCookie().every((c) => c.toLowerCase().includes('httponly'))).toBe(true);
    expect(body.accountId).toMatch(/^sbx_/);
    expect(body.turnId).not.toBe('turn_showcase');

    const meta = await client.getAccount(body.accountId);
    expect(meta.accountId).toBe(body.accountId);

    const cloned = await q(`SELECT * FROM proposals WHERE turn_id = $1 ORDER BY type`, [body.turnId]);
    expect(cloned.rows).toHaveLength(2);
    const sourceIds = ['prop_showcase_negative', 'prop_showcase_pause'];
    for (const row of cloned.rows) {
      expect(sourceIds).not.toContain(row.id);
      expect(row.idempotency_key).not.toMatch(/showcase/);
      expect(row.account_id).toBe(body.accountId);
      expect(row.target.accountId).toBe(body.accountId);
      expect(row.state).toBe('awaiting_approval');
    }
    const original = await q(`SELECT idempotency_key FROM proposals WHERE turn_id = 'turn_showcase'`);
    const originalKeys = original.rows.map((r) => r.idempotency_key);
    for (const row of cloned.rows) expect(originalKeys).not.toContain(row.idempotency_key);

    const events = await q(`SELECT type, payload FROM events WHERE turn_id = $1 ORDER BY seq`, [body.turnId]);
    expect(events.rows.length).toBeGreaterThan(10);
    expect(JSON.stringify(events.rows)).not.toContain('prop_showcase');
    expect(events.rows[0]!.payload.accountId).toBe(body.accountId);
    const created = events.rows.filter((e) => e.type === 'proposal.created').map((e) => e.payload.proposalId);
    expect(created.sort()).toEqual(cloned.rows.map((r) => r.id).sort());

    const turn = await q(`SELECT visitor_id, status, model FROM turns WHERE id = $1`, [body.turnId]);
    expect(turn.rows[0]).toMatchObject({ visitor_id: cookies.spot_visitor, status: 'completed' });

    const again = await sandbox(`spot_visitor=${cookies.spot_visitor}; spot_account=${cookies.spot_account}`);
    const againBody = (await again.json()) as Json;
    expect(againBody).toEqual(body);
    const turns = await q(`SELECT count(*)::int AS n FROM turns WHERE visitor_id = $1`, [cookies.spot_visitor]);
    expect(turns.rows[0]!.n).toBe(1);

    const other = (await (await sandbox()).json()) as Json;
    expect(other.accountId).not.toBe(body.accountId);

    const { GET } = await import('../app/api/showcase/route');
    const showcase = (await (await GET()).json()) as Json;
    expect(showcase.accountId).toBe('showcase');
    expect(showcase.turn.id).toBe('turn_showcase');
    expect(showcase.proposals).toHaveLength(2);
    expect(showcase.decisions).toEqual([]);
    expect(showcase.ledger).toEqual([]);
  });

  it('enforces the per-visitor hourly audit cap with 429 demo_cap', async () => {
    process.env.DEMO_AUDITS_PER_HOUR = '2';
    const response = await sandbox();
    const body = (await response.json()) as Json;
    const cookies = cookiesFrom(response);
    const cookie = `spot_visitor=${cookies.spot_visitor}`;

    const ok1 = await audit({ accountId: body.accountId }, cookie);
    expect(ok1.status).toBe(201);
    const ok2 = await audit({ accountId: body.accountId }, cookie);
    expect(ok2.status).toBe(201);
    const blocked = await audit({ accountId: body.accountId }, cookie);
    expect(blocked.status).toBe(429);
    expect(blocked.json.error.code).toBe('demo_cap');
    expect(blocked.json.error.message).toMatch(/2 audits in the last hour/);

    const otherVisitor = await sandbox();
    const other = (await otherVisitor.json()) as Json;
    const otherCookie = `spot_visitor=${cookiesFrom(otherVisitor).spot_visitor}`;
    expect((await audit({ accountId: other.accountId }, otherCookie)).status).toBe(201);
  });

  it('enforces the global daily spend cap and reports it on /api/demo/status', async () => {
    process.env.DEMO_DAILY_CAP_USD = '1';
    const { GET } = await import('../app/api/demo/status/route');
    const before = (await (await GET()).json()) as Json;
    expect(before.auditsEnabled).toBe(true);
    expect(before.dailyCapUsd).toBe(1);

    const response = await sandbox();
    const body = (await response.json()) as Json;
    const cookie = `spot_visitor=${cookiesFrom(response).spot_visitor}`;
    await q(
      `INSERT INTO turns (id, account_id, visitor_id, status, model, cost_usd)
       VALUES ('turn_spent_test', $1, 'someone-else', 'completed', 'm', 1.25)`,
      [body.accountId],
    );

    const status = (await (await GET()).json()) as Json;
    expect(status.auditsEnabled).toBe(false);
    expect(status.reason).toMatch(/budget/);
    expect(status.dailySpendUsd).toBeGreaterThanOrEqual(1.25);

    const visitor = await audit({ accountId: body.accountId }, cookie);
    expect(visitor.status).toBe(429);
    expect(visitor.json.error.code).toBe('demo_cap');

    const anonymousShowcase = await audit({ accountId: 'showcase' });
    expect(anonymousShowcase.status).toBe(429);
    expect(anonymousShowcase.json.error.code).toBe('demo_cap');

    process.env.DEMO_DAILY_CAP_USD = '5';
    const anonymousOk = await audit({ accountId: 'showcase' });
    expect(anonymousOk.status).toBe(201);
    await q(`DELETE FROM turns WHERE id = $1`, [anonymousOk.json.turnId]);
    await q(`DELETE FROM turns WHERE id = 'turn_spent_test'`);
  });

  it('reset requires the secret, clears sandboxes, keeps the showcase and eval runs', async () => {
    const response = await sandbox();
    const body = (await response.json()) as Json;
    const cookie = `spot_visitor=${cookiesFrom(response).spot_visitor}`;
    const live = await audit({ accountId: body.accountId }, cookie);
    expect(live.status).toBe(201);
    await q(`UPDATE turns SET cost_usd = 0.75 WHERE id = $1`, [live.json.turnId]);
    await q(
      `INSERT INTO eval_runs (id, agent_version, model, case_id, suite, run_index, scores, cost, latency_ms)
       VALUES ('eval_demo_test', 'v1', 'm', 'case1', 'dev', 0, '{}'::jsonb, 0, 1)`,
    );
    await client.pauseKeyword('showcase', 'kw_wholesale_coffee_beans', 'demo-test-pause');
    const mutated = await client.getKeywords('showcase');
    expect(mutated.rows.find((r) => r.keywordId === 'kw_wholesale_coffee_beans')!.status).toBe('paused');

    const missing = await reset();
    expect(missing.status).toBe(401);
    const wrong = await reset('nope');
    expect(wrong.status).toBe(401);
    expect(await q(`SELECT 1 FROM turns WHERE id = $1`, [body.turnId])).toMatchObject({ rowCount: 1 });

    const ok = await reset('test-secret');
    expect(ok.status).toBe(200);

    expect((await q(`SELECT 1 FROM turns WHERE id = ANY($1::text[])`, [[body.turnId, live.json.turnId]])).rowCount).toBe(0);
    expect((await q(`SELECT 1 FROM proposals WHERE account_id = $1`, [body.accountId])).rowCount).toBe(0);
    expect((await q(`SELECT 1 FROM turns WHERE id = 'turn_showcase'`)).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM proposals WHERE turn_id = 'turn_showcase'`)).rowCount).toBe(2);
    expect((await q(`SELECT 1 FROM eval_runs WHERE id = 'eval_demo_test'`)).rowCount).toBe(1);

    const carried = await demo.dailySpendUsd();
    expect(carried).toBeGreaterThanOrEqual(0.75);
    await expect(client.getAccount(body.accountId)).rejects.toBeInstanceOf(MockAdsError);
    const restored = await client.getKeywords('showcase');
    expect(restored.rows.find((r) => r.keywordId === 'kw_wholesale_coffee_beans')!.status).toBe('enabled');

    const again = await sandbox(cookie);
    const againBody = (await again.json()) as Json;
    expect(againBody.accountId).toBe(body.accountId);
    expect(againBody.turnId).not.toBe(body.turnId);
    await q(`DELETE FROM eval_runs WHERE id = 'eval_demo_test'`);
    await q(`DELETE FROM turns WHERE id = 'turn_spend_carry'`);
  });
});
