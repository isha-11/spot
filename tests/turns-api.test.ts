import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAvailable } from './helpers/db';
import { jsonPost, newVisitor, setupThrowaway, type Throwaway } from './helpers/throwaway';

const FROM = '2026-11-17';
const TO = '2026-12-16';

type Params = { params: Promise<{ id: string }> };

function params(id: string): Params {
  return { params: Promise.resolve({ id }) };
}

function withCookie(url: string, cookie?: string, init: RequestInit = {}): Request {
  return new Request(url, { ...init, headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } });
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (text: string) => boolean,
  timeoutMs = 2000,
): Promise<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (!predicate(buffer)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`timed out waiting for stream data; buffer=${buffer}`);
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('stream read timeout')), remaining),
      ),
    ]);
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
  }
  return buffer;
}

describe.runIf(dbAvailable)('audit and turn API routes', () => {
  let env: Throwaway;
  let db: typeof import('../lib/db');
  let events: typeof import('../lib/events');

  beforeAll(async () => {
    env = await setupThrowaway('spot_turns_api', { DEMO_AUDITS_PER_HOUR: '50', DEMO_DAILY_CAP_USD: '50' });
    db = await import('../lib/db');
    events = await import('../lib/events');
    const { seedShowcase } = await import('../lib/demo');
    await seedShowcase();
  });

  afterAll(async () => {
    await env?.teardown();
  });

  async function postAudit(body: unknown, cookie?: string): Promise<{ status: number; json: Record<string, any> }> {
    const { POST } = await import('../app/api/audits/route');
    const response = await POST(jsonPost('http://localhost/api/audits', body, cookie ? { cookie } : {}));
    return { status: response.status, json: (await response.json()) as Record<string, any> };
  }

  async function getTurn(id: string, cookie?: string): Promise<{ status: number; json: Record<string, any> }> {
    const { GET } = await import('../app/api/turns/[id]/route');
    const response = await GET(withCookie(`http://localhost/api/turns/${id}`, cookie), params(id));
    return { status: response.status, json: (await response.json()) as Record<string, any> };
  }

  it('POST /api/audits queues a turn with audit.requested and a stored audit for an owned sandbox', async () => {
    const v = await newVisitor();
    const { status, json } = await postAudit({ accountId: v.accountId }, v.cookie);
    expect(status).toBe(201);
    expect(Object.keys(json)).toEqual(['turnId']);
    const turnId = json.turnId as string;

    const turnRow = await db.query(
      'SELECT account_id, visitor_id, agent_version, status, model FROM turns WHERE id = $1',
      [turnId],
    );
    expect(turnRow.rows[0]).toEqual({
      account_id: v.accountId,
      visitor_id: v.visitorId,
      agent_version: 'v1',
      status: 'queued',
      model: 'fake-model',
    });

    const evs = await events.readEvents(turnId);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.type).toBe('audit.requested');
    expect(evs[0]!.payload).toMatchObject({ accountId: v.accountId, from: FROM, to: TO, agentVersion: 'v1' });

    const { loadAudit } = await import('../lib/intent/store');
    const { auditFingerprint } = await import('../lib/intent/guard');
    const audit = await loadAudit(turnId);
    expect(audit!.existing).toEqual([]);
    expect(audit!.fingerprint).toBe(auditFingerprint(audit!.input, audit!.existing));
    expect(audit!.findings).toBeNull();
  });

  it('uses the configured model, or the deepseek default for a blank openrouter model', async () => {
    const web = await import('../lib/intent/web');
    const saved = { p: process.env.LLM_PROVIDER, m: process.env.AGENT_MODEL };
    try {
      process.env.LLM_PROVIDER = 'openrouter';
      process.env.AGENT_MODEL = '';
      expect(web.auditModel()).toBe('deepseek/deepseek-v4.1-flash');
      process.env.AGENT_MODEL = ' vendor/custom ';
      expect(web.auditModel()).toBe('vendor/custom');
    } finally {
      process.env.LLM_PROVIDER = saved.p;
      process.env.AGENT_MODEL = saved.m;
    }
  });

  it('records existing negatives from the mock API with campaign and ad group scope', async () => {
    const v = await newVisitor();
    const { MockAdsClient } = await import('../lib/mock-ads-client');
    const mock = new MockAdsClient({ baseUrl: env.server.url, token: 'test-token' });
    await mock.addNegativeKeyword(v.accountId, { keyword: 'cheap', matchType: 'broad' }, 'k1');
    await mock.addNegativeKeyword(v.accountId, { keyword: 'free', matchType: 'phrase', adGroupId: 'ag_commercial_machines' }, 'k2');
    const { json } = await postAudit({ accountId: v.accountId }, v.cookie);
    const { loadAudit } = await import('../lib/intent/store');
    const audit = await loadAudit(json.turnId);
    expect(audit!.existing).toEqual(
      expect.arrayContaining([
        { text: 'cheap', matchType: 'broad', scope: 'campaign', scopeId: 'northwind_coffee' },
        { text: 'free', matchType: 'phrase', scope: 'adGroup', scopeId: 'ag_commercial_machines' },
      ]),
    );
    expect(audit!.existing).toHaveLength(2);
  });

  it('POST /api/audits rejects legacy, foreign and malformed requests', async () => {
    const v = await newVisitor();
    const other = await newVisitor();

    const anon = await postAudit({ accountId: v.accountId });
    expect(anon.status).toBe(404);
    expect(anon.json.error.code).toBe('account_not_found');
    const arbitrary = await postAudit({ accountId: 'showcase' }, v.cookie);
    expect(arbitrary.status).toBe(404);
    const foreign = await postAudit({ accountId: other.accountId }, v.cookie);
    expect(foreign.status).toBe(404);
    expect((await postAudit({ accountId: 'no_such_account' }, v.cookie)).status).toBe(404);

    for (const body of [
      {},
      { accountId: v.accountId, visitorId: other.visitorId },
      { accountId: v.accountId, agentVersion: 'v0' },
      { accountId: v.accountId, clarification: { turnId: 't', queryId: 'q' } },
      { accountId: v.accountId, clarification: { turnId: 't', queryId: 'q', answer: 'a', extra: 1 } },
    ]) {
      const r = await postAudit(body, v.cookie);
      expect(r.status).toBe(400);
      expect(r.json.error.code).toBe('bad_request');
    }

    const { POST } = await import('../app/api/audits/route');
    const badJson = await POST(
      new Request('http://localhost/api/audits', { method: 'POST', body: '{not json', headers: { cookie: v.cookie } }),
    );
    expect(badJson.status).toBe(400);
    const queued = await db.query(`SELECT 1 FROM turns WHERE status = 'queued' AND visitor_id = $1`, [v.visitorId]);
    expect(queued.rowCount).toBe(0);
  });

  it('GET /api/turns/:id returns the existing shape plus readOnly and audit without raw', async () => {
    const v = await newVisitor();
    const { json: created } = await postAudit({ accountId: v.accountId }, v.cookie);
    const turnId = created.turnId as string;
    const proposalId = 'prop_api_test_1';
    const target = { accountId: v.accountId, keyword: 'free coffee vouchers', matchType: 'phrase', adGroupId: 'ag_coffee_deals' };
    const evidence = {
      rows: [{ source: 'search_term', id: 'st_free_coffee_vouchers', values: { clicks: 49 } }],
      metrics: { clicks: 49 },
      window: { from: FROM, to: TO },
    };
    await db.query(
      `INSERT INTO proposals
        (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key)
       VALUES ($1, $2, $3, 'add_negative_keyword', $4::jsonb, 'Zero conversions.', $5::jsonb, 'awaiting_approval', '[]'::jsonb, 'idem_api_test_1')`,
      [proposalId, turnId, v.accountId, JSON.stringify(target), JSON.stringify(evidence)],
    );
    await db.query(
      `INSERT INTO decisions (id, proposal_id, action, note, edited_payload)
       VALUES ('dec_api_test_1', $1, 'edit', 'Tighten', $2::jsonb)`,
      [proposalId, JSON.stringify({ ...target, matchType: 'exact' })],
    );
    await db.query(
      `INSERT INTO ledger (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error)
       VALUES ('led_api_test_1', $1, 'idem_api_test_1', '{"keyword":"x"}'::jsonb, NULL, 'pending', 2, NULL)`,
      [proposalId],
    );
    await db.query(
      `UPDATE intent_audits SET raw = '[]'::jsonb WHERE turn_id = $1`,
      [turnId],
    );

    const { status, json: body } = await getTurn(turnId, v.cookie);
    expect(status).toBe(200);
    expect(body.readOnly).toBe(false);
    expect(body.turn).toMatchObject({ id: turnId, accountId: v.accountId, visitorId: v.visitorId, agentVersion: 'v1', status: 'queued' });
    expect(body.turn).not.toHaveProperty('account_id');
    expect(body.proposals[0]).toMatchObject({ id: proposalId, turnId, target, evidence, state: 'awaiting_approval', idempotencyKey: 'idem_api_test_1' });
    expect(body.decisions[0]).toMatchObject({ id: 'dec_api_test_1', proposalId, action: 'edit', note: 'Tighten' });
    expect(body.ledger[0]).toMatchObject({ id: 'led_api_test_1', proposalId, outcome: 'pending', attempts: 2, confirmed: null });
    expect(Object.keys(body.audit).sort()).toEqual(['blocked', 'existing', 'findings', 'input']);
    expect(body.audit.findings).toBeNull();
    expect(body.audit.input.business.id).toBe('northwind_coffee');
    expect(JSON.stringify(body)).not.toContain('"raw"');

    expect((await getTurn('turn_missing', v.cookie)).status).toBe(404);
  });

  it('does not expose another visitor, anonymous callers or the stream to foreign turns', async () => {
    const owner = await newVisitor();
    const stranger = await newVisitor();
    const { json } = await postAudit({ accountId: owner.accountId }, owner.cookie);
    const turnId = json.turnId as string;

    expect((await getTurn(turnId)).status).toBe(404);
    expect((await getTurn(turnId, stranger.cookie)).status).toBe(404);
    expect((await getTurn(owner.turnId, stranger.cookie)).status).toBe(404);
    expect((await getTurn(owner.turnId, owner.cookie)).json.readOnly).toBe(false);

    const ev = await import('../app/api/turns/[id]/events/route');
    const st = await import('../app/api/turns/[id]/stream/route');
    for (const [cookie, expected] of [
      [undefined, 404],
      [stranger.cookie, 404],
      [owner.cookie, 200],
    ] as const) {
      const e = await ev.GET(withCookie(`http://localhost/api/turns/${turnId}/events`, cookie), params(turnId));
      expect(e.status).toBe(expected);
      if (expected === 404) {
        expect(JSON.stringify(await e.json())).not.toContain('audit.requested');
      }
      const controller = new AbortController();
      const s = await st.GET(
        withCookie(`http://localhost/api/turns/${turnId}/stream`, cookie, { signal: controller.signal }),
        params(turnId),
      );
      expect(s.status).toBe(expected);
      controller.abort();
      await s.body?.cancel().catch(() => {});
    }

    const showcase = await getTurn('turn_showcase');
    expect(showcase.status).toBe(200);
    expect(showcase.json.readOnly).toBe(true);
    const showcaseEvents = await ev.GET(withCookie('http://localhost/api/turns/turn_showcase/events'), params('turn_showcase'));
    expect(showcaseEvents.status).toBe(200);
  });

  it('GET /api/turns/:id/events returns events after afterSeq', async () => {
    const v = await newVisitor();
    const { json: created } = await postAudit({ accountId: v.accountId }, v.cookie);
    const turnId = created.turnId as string;
    await events.appendEvent(turnId, 'turn.started', { workerId: 'worker-x' });
    await events.appendEvent(turnId, 'model.request', { model: 'fake-model', step: 1, messageCount: 2, toolNames: [] });

    const { GET } = await import('../app/api/turns/[id]/events/route');
    const url = `http://localhost/api/turns/${turnId}/events`;
    const all = (await (await GET(withCookie(url, v.cookie), params(turnId))).json()) as { events: Array<{ seq: number; type: string; turnId: string }> };
    expect(all.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(all.events.map((e) => e.type)).toEqual(['audit.requested', 'turn.started', 'model.request']);
    const after = (await (await GET(withCookie(`${url}?afterSeq=1`, v.cookie), params(turnId))).json()) as { events: Array<{ seq: number }> };
    expect(after.events.map((e) => e.seq)).toEqual([2, 3]);
    const beyond = (await (await GET(withCookie(`${url}?afterSeq=99`, v.cookie), params(turnId))).json()) as { events: unknown[] };
    expect(beyond.events).toEqual([]);
    const bad = await GET(withCookie(`${url}?afterSeq=abc`, v.cookie), params(turnId));
    expect(bad.status).toBe(400);
    const missing = await GET(withCookie('http://localhost/api/turns/turn_missing/events', v.cookie), params('turn_missing'));
    expect(missing.status).toBe(404);
  });

  it('GET /api/turns/:id/stream replays and streams SSE events for the owner', async () => {
    const v = await newVisitor();
    const { json: created } = await postAudit({ accountId: v.accountId }, v.cookie);
    const turnId = created.turnId as string;
    const { GET } = await import('../app/api/turns/[id]/stream/route');

    const controller = new AbortController();
    const response = await GET(
      withCookie(`http://localhost/api/turns/${turnId}/stream?afterSeq=0`, v.cookie, { signal: controller.signal }),
      params(turnId),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    try {
      const initial = await readUntil(reader, (t) => t.includes('\n\n'));
      expect(initial).toMatch(/id: 1\nevent: turn\ndata: .*"type":"audit.requested"/);
      await events.appendEvent(turnId, 'turn.started', { workerId: 'worker-sse' });
      const later = await readUntil(reader, (t) => t.includes('id: 2'));
      const match = /id: 2\nevent: turn\ndata: (.+)\n\n/.exec(later);
      expect(JSON.parse(match![1]!)).toMatchObject({ seq: 2, type: 'turn.started', turnId });
    } finally {
      controller.abort();
      await reader.cancel().catch(() => {});
    }

    const controller2 = new AbortController();
    const response2 = await GET(
      withCookie(`http://localhost/api/turns/${turnId}/stream`, v.cookie, {
        signal: controller2.signal,
        headers: { 'last-event-id': '1', cookie: v.cookie },
      }),
      params(turnId),
    );
    const reader2 = response2.body!.getReader();
    try {
      const replay = await readUntil(reader2, (t) => t.includes('id: 2'));
      expect(replay).not.toContain('id: 1\n');
    } finally {
      controller2.abort();
      await reader2.cancel().catch(() => {});
    }

    expect((await GET(withCookie('http://localhost/api/turns/turn_missing/stream', v.cookie), params('turn_missing'))).status).toBe(404);
    expect((await GET(withCookie(`http://localhost/api/turns/${turnId}/stream?afterSeq=-1`, v.cookie), params(turnId))).status).toBe(400);
  });
});
