import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MockAdsClient, MockAdsError } from '../lib/mock-ads-client';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { dbAvailable } from './helpers/db';
import { cookiesFrom, jsonPost, MOCK_TOKEN, newVisitor, setupThrowaway, type Throwaway } from './helpers/throwaway';

type Json = Record<string, any>;

describe.runIf(dbAvailable)('demo: showcase, sandbox, caps, reset', () => {
  let env: Throwaway;
  let client: MockAdsClient;
  let db: typeof import('../lib/db');
  let demo: typeof import('../lib/demo');

  beforeAll(async () => {
    env = await setupThrowaway('spot_demo_test', { RESET_SECRET: 'test-secret' });
    client = new MockAdsClient({ baseUrl: env.server.url, token: MOCK_TOKEN });
    db = await import('../lib/db');
    demo = await import('../lib/demo');
  });

  afterAll(async () => {
    await env?.teardown();
  });

  beforeEach(() => {
    process.env.DEMO_AUDITS_PER_HOUR = '3';
    process.env.DEMO_DAILY_CAP_USD = '5';
  });

  const q = <T extends Record<string, any> = Json>(text: string, params?: unknown[]) => db.query<T>(text, params);

  async function sandbox(cookie?: string): Promise<Response> {
    const { POST } = await import('../app/api/demo/sandbox/route');
    return POST(jsonPost('http://localhost/api/demo/sandbox', undefined, cookie ? { cookie } : {}));
  }

  async function audit(body: Json, cookie?: string): Promise<{ status: number; json: Json }> {
    const { POST } = await import('../app/api/audits/route');
    const response = await POST(jsonPost('http://localhost/api/audits', body, cookie ? { cookie } : {}));
    return { status: response.status, json: (await response.json()) as Json };
  }

  async function reset(secret?: string): Promise<Response> {
    const { POST } = await import('../app/api/demo/reset/route');
    return POST(jsonPost('http://localhost/api/demo/reset', undefined, secret ? { 'x-reset-secret': secret } : {}));
  }

  it('seeds the showcase idempotently through the intent store', async () => {
    const first = await demo.seedShowcase();
    expect(first.seeded).toBe(true);
    const second = await demo.seedShowcase();
    expect(second.seeded).toBe(false);
    expect(second.events).toBe(first.events);
    expect(second.proposals).toBe(first.proposals);

    const turn = await q(`SELECT * FROM turns WHERE id = 'turn_showcase'`);
    expect(turn.rows).toHaveLength(1);
    expect(turn.rows[0]).toMatchObject({ status: 'completed', model: 'showcase-replay', visitor_id: null });
    expect(Number(turn.rows[0]!.cost_usd)).toBe(0);

    const audit = await q(`SELECT * FROM intent_audits WHERE turn_id = 'turn_showcase'`);
    expect(audit.rows[0]!.input).toEqual(showcaseInput());
    expect(audit.rows[0]!.raw).toEqual(showcaseFindings());
    expect(audit.rows[0]!.findings).toHaveLength(showcaseInput().queries.length);
    const excludes = showcaseFindings().filter((f) => f.decision === 'exclude').length;
    const proposals = await q(`SELECT * FROM proposals WHERE turn_id = 'turn_showcase'`);
    expect(proposals.rows).toHaveLength(excludes);
    expect(proposals.rows.every((r) => r.state === 'awaiting_approval' && r.intent_query_id)).toBe(true);

    const events = await q(`SELECT seq, type FROM events WHERE turn_id = 'turn_showcase' ORDER BY seq`);
    expect(events.rows.map((e) => e.seq)).toEqual(events.rows.map((_, i) => i + 1));
    expect(events.rows[0]!.type).toBe('audit.requested');
    expect(events.rows.at(-1)!.type).toBe('turn.completed');
    expect(events.rows.filter((e) => e.type === 'proposal.created')).toHaveLength(excludes);
  });

  it('GET /api/showcase is read-only, public and carries the audit without raw output', async () => {
    const { GET } = await import('../app/api/showcase/route');
    const before = await q(`SELECT (SELECT count(*) FROM turns) t, (SELECT count(*) FROM intent_accounts) a`);
    const body = (await (await GET()).json()) as Json;
    const after = await q(`SELECT (SELECT count(*) FROM turns) t, (SELECT count(*) FROM intent_accounts) a`);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(body.accountId).toBe('showcase');
    expect(body.readOnly).toBe(true);
    expect(body.turn.id).toBe('turn_showcase');
    expect(body.decisions).toEqual([]);
    expect(body.ledger).toEqual([]);
    expect(Object.keys(body.audit).sort()).toEqual(['blocked', 'existing', 'findings', 'input']);
    expect(body.audit.input.queries).toHaveLength(showcaseInput().queries.length);
    expect(JSON.stringify(body)).not.toContain('"raw"');
  });

  it('creates an idempotent per-visitor sandbox from the showcase input', async () => {
    const first = await sandbox();
    expect(first.status).toBe(200);
    const body = (await first.json()) as Json;
    const cookies = cookiesFrom(first);
    expect(Object.keys(cookies)).toEqual(['spot_visitor']);
    expect(cookies.spot_visitor).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.headers.getSetCookie().every((c) => c.toLowerCase().includes('httponly'))).toBe(true);
    expect(body.accountId).toMatch(/^sbx_/);
    expect(body.turnId).not.toBe('turn_showcase');

    const account = await q(`SELECT * FROM intent_accounts WHERE account_id = $1`, [body.accountId]);
    expect(account.rows[0]).toMatchObject({ visitor_id: cookies.spot_visitor });
    expect(account.rows[0]!.input).toEqual(showcaseInput());

    const meta = await client.getAccount(body.accountId);
    expect(meta.accountId).toBe(body.accountId);
    const terms = await client.getSearchTerms(body.accountId);
    expect(terms.rows.map((r) => r.searchTermId)).toContain('q_free_espresso_machine_home');

    const turn = await q(`SELECT visitor_id, status, model, account_id FROM turns WHERE id = $1`, [body.turnId]);
    expect(turn.rows[0]).toEqual({
      visitor_id: cookies.spot_visitor,
      status: 'completed',
      model: 'showcase-replay',
      account_id: body.accountId,
    });
    const props = await q(`SELECT * FROM proposals WHERE turn_id = $1`, [body.turnId]);
    expect(props.rows.length).toBeGreaterThan(0);
    for (const row of props.rows) {
      expect(row.account_id).toBe(body.accountId);
      expect(row.target.accountId).toBe(body.accountId);
      expect(row.idempotency_key).toContain(body.turnId);
    }
    const events = await q(`SELECT payload FROM events WHERE turn_id = $1 ORDER BY seq`, [body.turnId]);
    expect(events.rows[0]!.payload.accountId).toBe(body.accountId);

    const again = (await (await sandbox(`spot_visitor=${cookies.spot_visitor}`)).json()) as Json;
    expect(again).toEqual(body);
    const turns = await q(`SELECT count(*)::int AS n FROM turns WHERE visitor_id = $1`, [cookies.spot_visitor]);
    expect(turns.rows[0]!.n).toBe(1);

    const other = (await (await sandbox()).json()) as Json;
    expect(other.accountId).not.toBe(body.accountId);
    // A forged account cookie is ignored: only the visitor cookie matters.
    const forged = (await (await sandbox(`spot_visitor=${cookies.spot_visitor}; spot_account=${other.accountId}`)).json()) as Json;
    expect(forged).toEqual(body);
  });

  it('enforces the per-visitor hourly audit cap with 429 demo_cap', async () => {
    process.env.DEMO_AUDITS_PER_HOUR = '2';
    const v = await newVisitor();
    expect((await audit({ accountId: v.accountId }, v.cookie)).status).toBe(201);
    expect((await audit({ accountId: v.accountId }, v.cookie)).status).toBe(201);
    const blocked = await audit({ accountId: v.accountId }, v.cookie);
    expect(blocked.status).toBe(429);
    expect(blocked.json.error.code).toBe('demo_cap');
    expect(blocked.json.error.message).toMatch(/2 audits in the last hour/);
    const turns = await q(`SELECT count(*)::int n FROM turns WHERE visitor_id = $1 AND status = 'queued'`, [v.visitorId]);
    expect(turns.rows[0]!.n).toBe(2);

    const other = await newVisitor();
    expect((await audit({ accountId: other.accountId }, other.cookie)).status).toBe(201);
  });

  it('enforces the global daily spend cap and reports it on /api/demo/status', async () => {
    process.env.DEMO_DAILY_CAP_USD = '1';
    const { GET } = await import('../app/api/demo/status/route');
    const before = (await (await GET()).json()) as Json;
    expect(before.auditsEnabled).toBe(true);
    expect(before.dailyCapUsd).toBe(1);

    const v = await newVisitor();
    await q(
      `INSERT INTO turns (id, account_id, visitor_id, status, model, cost_usd)
       VALUES ('turn_spent_test', $1, 'someone-else', 'completed', 'm', 1.25)`,
      [v.accountId],
    );
    const status = (await (await GET()).json()) as Json;
    expect(status.auditsEnabled).toBe(false);
    expect(status.reason).toMatch(/budget/);
    expect(status.dailySpendUsd).toBeGreaterThanOrEqual(1.25);

    const capped = await audit({ accountId: v.accountId }, v.cookie);
    expect(capped.status).toBe(429);
    expect(capped.json.error.code).toBe('demo_cap');

    process.env.DEMO_DAILY_CAP_USD = '5';
    expect((await audit({ accountId: v.accountId }, v.cookie)).status).toBe(201);
    await q(`DELETE FROM turns WHERE id = 'turn_spent_test'`);
  });

  it('reset requires the secret, clears sandboxes and accounts, keeps the showcase and eval runs', async () => {
    const v = await newVisitor();
    const live = await audit({ accountId: v.accountId }, v.cookie);
    expect(live.status).toBe(201);
    await q(`UPDATE turns SET cost_usd = 0.75 WHERE id = $1`, [live.json.turnId]);
    await q(
      `INSERT INTO eval_runs (id, agent_version, model, case_id, suite, run_index, scores, cost, latency_ms)
       VALUES ('eval_demo_test', 'v1', 'm', 'case1', 'dev', 0, '{}'::jsonb, 0, 1)`,
    );

    expect((await reset()).status).toBe(401);
    expect((await reset('nope')).status).toBe(401);
    expect((await q(`SELECT 1 FROM turns WHERE id = $1`, [v.turnId])).rowCount).toBe(1);

    expect((await reset('test-secret')).status).toBe(200);

    expect((await q(`SELECT 1 FROM turns WHERE id = ANY($1::text[])`, [[v.turnId, live.json.turnId]])).rowCount).toBe(0);
    expect((await q(`SELECT 1 FROM proposals WHERE account_id = $1`, [v.accountId])).rowCount).toBe(0);
    expect((await q(`SELECT 1 FROM intent_accounts`)).rowCount).toBe(0);
    expect((await q(`SELECT 1 FROM turns WHERE id = 'turn_showcase'`)).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM intent_audits WHERE turn_id = 'turn_showcase' AND findings IS NOT NULL`)).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM eval_runs WHERE id = 'eval_demo_test'`)).rowCount).toBe(1);

    expect(await demo.dailySpendUsd()).toBeGreaterThanOrEqual(0.75);
    await expect(client.getAccount(v.accountId)).rejects.toBeInstanceOf(MockAdsError);

    const again = (await (await sandbox(v.cookie)).json()) as Json;
    expect(again.accountId).toBe(v.accountId);
    expect(again.turnId).not.toBe(v.turnId);
    await q(`DELETE FROM eval_runs WHERE id = 'eval_demo_test'`);
    await q(`DELETE FROM turns WHERE id = 'turn_spend_carry'`);
  });
});
