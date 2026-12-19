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

  describe('story accounts', () => {
    const stories = ['northpeak', 'coolbreeze'] as const;
    const postStory = async (cookie: string | undefined, body: unknown, raw?: string) => {
      const { POST } = await import('../app/api/demo/sandbox/route');
      const headers: Record<string, string> = cookie ? { cookie } : {};
      return raw !== undefined
        ? POST(new Request('http://localhost/api/demo/sandbox', { method: 'POST', headers, body: raw }))
        : POST(jsonPost('http://localhost/api/demo/sandbox', body, headers));
    };

    it('gives each story its own account, seed, facts and history; Northwind id is unchanged', async () => {
      const { demoStory } = await import('../lib/intent/stories');
      const v = await newVisitor();
      expect(v.accountId).toBe(demo.sandboxAccountId(v.visitorId));
      const ids = new Set([v.accountId]);
      for (const story of stories) {
        const res = await postStory(v.cookie, { story });
        expect(res.status).toBe(200);
        const body = (await res.json()) as Json;
        expect(body.accountId).toBe(demo.sandboxAccountId(v.visitorId, story));
        ids.add(body.accountId);
        const row = await q(`SELECT story, input FROM intent_accounts WHERE account_id = $1`, [body.accountId]);
        expect(row.rows[0]!.story).toBe(story);
        expect(row.rows[0]!.input).toEqual(demoStory(story).input);
        const turn = await q(`SELECT visitor_id, model, status FROM turns WHERE id = $1`, [body.turnId]);
        expect(turn.rows[0]).toEqual({ visitor_id: v.visitorId, model: 'showcase-replay', status: 'completed' });
        expect((await client.getAccount(body.accountId)).accountId).toBe(body.accountId);
        const props = await q(`SELECT account_id FROM proposals WHERE turn_id = $1`, [body.turnId]);
        expect(props.rows.every((r) => r.account_id === body.accountId)).toBe(true);
      }
      expect(ids.size).toBe(3);
      const northwind = await q(`SELECT story, input FROM intent_accounts WHERE account_id = $1`, [v.accountId]);
      expect(northwind.rows[0]).toMatchObject({ story: 'northwind' });
      expect(northwind.rows[0]!.input).toEqual(demoStory('northwind').input);
    });

    it('switches back and forth and resumes each story latest review', async () => {
      const v = await newVisitor();
      const first = (await (await postStory(v.cookie, { story: 'northpeak' })).json()) as Json;
      await q(
        `INSERT INTO turns (id, account_id, visitor_id, agent_version, status, model, created_at)
         VALUES ($1, $2, $3, 'v1', 'queued', 'm', '2099-06-01T00:00:00Z')`,
        [`turn_np_${v.visitorId}`, first.accountId, v.visitorId],
      );
      await q(`INSERT INTO intent_audits (turn_id, input, fingerprint) VALUES ($1, $2::jsonb, 'fp')`, [
        `turn_np_${v.visitorId}`,
        JSON.stringify(showcaseInput()),
      ]);
      const cool = (await (await postStory(v.cookie, { story: 'coolbreeze' })).json()) as Json;
      const nw = (await (await postStory(v.cookie, { story: 'northwind' })).json()) as Json;
      expect(nw).toEqual({ accountId: v.accountId, turnId: v.turnId });
      const np = (await (await postStory(v.cookie, { story: 'northpeak' })).json()) as Json;
      expect(np).toEqual({ accountId: first.accountId, turnId: `turn_np_${v.visitorId}` });
      expect(((await (await postStory(v.cookie, { story: 'coolbreeze' })).json()) as Json)).toEqual(cool);
      const turns = await q(`SELECT count(*)::int n FROM turns WHERE visitor_id = $1`, [v.visitorId]);
      expect(turns.rows[0]!.n).toBe(4);
      const accounts = await q(`SELECT count(*)::int n FROM intent_accounts WHERE visitor_id = $1`, [v.visitorId]);
      expect(accounts.rows[0]!.n).toBe(3);
    });

    it('keeps business facts and proposals separate per story and visitor', async () => {
      const a = await newVisitor();
      const b = await newVisitor();
      const aPeak = (await (await postStory(a.cookie, { story: 'northpeak' })).json()) as Json;
      const bPeak = (await (await postStory(b.cookie, { story: 'northpeak' })).json()) as Json;
      expect(aPeak.accountId).not.toBe(bPeak.accountId);
      await q(
        `UPDATE intent_accounts SET input = jsonb_set(input, '{business,version}', '9') WHERE account_id = $1`,
        [aPeak.accountId],
      );
      const others = await q(
        `SELECT input->'business'->>'version' AS v FROM intent_accounts WHERE account_id = ANY($1::text[])`,
        [[a.accountId, bPeak.accountId]],
      );
      expect(others.rows.every((r) => r.v !== '9')).toBe(true);
      const proposals = await q(`SELECT DISTINCT account_id FROM proposals WHERE turn_id = ANY($1::text[])`, [
        [a.turnId, aPeak.turnId],
      ]);
      expect(proposals.rows.map((r) => r.account_id).sort()).toEqual([a.accountId, aPeak.accountId].sort());
    });

    it('does not let a visitor reach or override another visitor story account', async () => {
      const a = await newVisitor();
      const b = await newVisitor();
      const aCool = (await (await postStory(a.cookie, { story: 'coolbreeze' })).json()) as Json;
      expect((await audit({ accountId: aCool.accountId }, b.cookie)).status).toBe(404);
      expect((await audit({ accountId: aCool.accountId })).status).toBe(404);
      const forged = (await (
        await postStory(`${b.cookie}; spot_account=${aCool.accountId}`, { story: 'coolbreeze' })
      ).json()) as Json;
      expect(forged.accountId).toBe(demo.sandboxAccountId(b.visitorId, 'coolbreeze'));
      expect(forged.accountId).not.toBe(aCool.accountId);
      const withOverride = await postStory(b.cookie, { story: 'coolbreeze', accountId: aCool.accountId });
      expect(withOverride.status).toBe(400);
      const withVisitor = await postStory(b.cookie, { story: 'coolbreeze', visitorId: a.visitorId });
      expect(withVisitor.status).toBe(400);
    });

    it('rejects bad bodies without creating a visitor or account', async () => {
      const before = await q(`SELECT count(*)::int n FROM intent_accounts`);
      const cases: Array<[unknown, string?]> = [
        [undefined, '{nope'],
        [undefined, 'null'],
        [undefined, '[]'],
        [undefined, '"northpeak"'],
        [{ story: 'bogus' }],
        [{ story: 3 }],
        [{ story: null }],
        [{ story: 'Northpeak' }],
        [{ story: 'northpeak', extra: 1 }],
        [{ other: 1 }],
      ];
      for (const [body, raw] of cases) {
        const res = await postStory(undefined, body, raw);
        expect(res.status).toBe(400);
        expect(((await res.json()) as Json).error.code).toBe('bad_request');
        expect(res.headers.getSetCookie()).toEqual([]);
      }
      const after = await q(`SELECT count(*)::int n FROM intent_accounts`);
      expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    });

    it('treats empty, whitespace and {} bodies as Northwind', async () => {
      const v = await newVisitor();
      for (const [body, raw] of [[undefined, ''], [undefined, '  '], [{}], [{ story: 'northwind' }]] as Array<[unknown, string?]>) {
        const res = await postStory(v.cookie, body, raw);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ accountId: v.accountId, turnId: v.turnId });
      }
    });

    it('keeps the hourly audit cap visitor-wide across stories', async () => {
      process.env.DEMO_AUDITS_PER_HOUR = '2';
      const v = await newVisitor();
      const peak = (await (await postStory(v.cookie, { story: 'northpeak' })).json()) as Json;
      expect((await audit({ accountId: v.accountId }, v.cookie)).status).toBe(201);
      expect((await audit({ accountId: peak.accountId }, v.cookie)).status).toBe(201);
      const blocked = await audit({ accountId: peak.accountId }, v.cookie);
      expect(blocked.status).toBe(429);
      expect(blocked.json.error.code).toBe('demo_cap');
      const alsoBlocked = await audit({ accountId: v.accountId }, v.cookie);
      expect(alsoBlocked.status).toBe(429);
    });
  });

  describe('sandbox reopens the latest owned intent review', () => {
    async function addTurn(v: { visitorId: string; accountId: string }, id: string, status: string, at: string, withAudit = true) {
      await q(
        `INSERT INTO turns (id, account_id, visitor_id, agent_version, status, model, created_at)
         VALUES ($1, $2, $3, 'v1', $4, 'm', $5::timestamptz)`,
        [id, v.accountId, v.visitorId, status, at],
      );
      if (withAudit) {
        await q(`INSERT INTO intent_audits (turn_id, input, fingerprint) VALUES ($1, $2::jsonb, 'fp')`, [
          id,
          JSON.stringify(showcaseInput()),
        ]);
      }
    }
    const reopen = (v: { visitorId: string }) => demo.ensureSandbox(v.visitorId, { mockAds: client });
    const turnCount = async (v: { visitorId: string }) =>
      (await q(`SELECT count(*)::int n FROM turns WHERE visitor_id = $1`, [v.visitorId])).rows[0]!.n as number;

    it('reopens the audit started after a clarification, in every status, without reseeding', async () => {
      const v = await newVisitor();
      for (const [i, status] of ['queued', 'running', 'failed', 'completed'].entries()) {
        const id = `turn_resume_${v.visitorId.slice(0, 8)}_${i}`;
        await addTurn(v, id, status, `2099-01-0${i + 1}T00:00:00Z`);
        const result = await reopen(v);
        expect(result).toEqual({ accountId: v.accountId, turnId: id, created: false });
      }
      expect(await turnCount(v)).toBe(5);
      expect(await reopen(v)).toEqual(await reopen(v));
      expect(await turnCount(v)).toBe(5);
    });

    it('orders deterministically by created_at then id', async () => {
      const v = await newVisitor();
      await addTurn(v, `turn_tie_a_${v.visitorId}`, 'completed', '2099-02-01T00:00:00Z');
      await addTurn(v, `turn_tie_b_${v.visitorId}`, 'completed', '2099-02-01T00:00:00Z');
      await addTurn(v, `turn_old_${v.visitorId}`, 'completed', '2098-01-01T00:00:00Z');
      expect((await reopen(v)).turnId).toBe(`turn_tie_b_${v.visitorId}`);
    });

    it('ignores legacy turns without an intent audit', async () => {
      const v = await newVisitor();
      await addTurn(v, `turn_legacy_${v.visitorId}`, 'completed', '2099-03-01T00:00:00Z', false);
      const result = await reopen(v);
      expect(result.turnId).toBe(v.turnId);
      expect(result.created).toBe(false);
    });

    it("never returns another visitor's turn", async () => {
      const a = await newVisitor();
      const b = await newVisitor();
      await addTurn(b, `turn_b_${b.visitorId}`, 'completed', '2099-04-01T00:00:00Z');
      // A turn on a's account stamped with b's visitor id must not be adopted either.
      await addTurn({ visitorId: b.visitorId, accountId: a.accountId }, `turn_cross_${b.visitorId}`, 'completed', '2099-05-01T00:00:00Z');
      expect((await reopen(a)).turnId).toBe(a.turnId);
      expect((await reopen(b)).turnId).toBe(`turn_b_${b.visitorId}`);
    });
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
