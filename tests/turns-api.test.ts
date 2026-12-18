import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { dbAvailable } from './helpers/db';
import { startMockServer, type MockServer } from './helpers/mock-server';

const TOKEN = 'test-token';
const FROM = '2026-11-17';
const TO = '2026-12-16';

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

type Params = { params: Promise<{ id: string }> };

function params(id: string): Params {
  return { params: Promise.resolve({ id }) };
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
  let server: MockServer;
  const previousMockUrl = process.env.MOCK_ADS_URL;
  const previousMockToken = process.env.MOCK_ADS_TOKEN;
  const createdTurns: string[] = [];

  beforeAll(async () => {
    await runMigrations();
    server = await startMockServer({ staticToken: TOKEN });
    process.env.MOCK_ADS_URL = server.url;
    process.env.MOCK_ADS_TOKEN = TOKEN;
  });

  afterAll(async () => {
    if (previousMockUrl === undefined) delete process.env.MOCK_ADS_URL;
    else process.env.MOCK_ADS_URL = previousMockUrl;
    if (previousMockToken === undefined) delete process.env.MOCK_ADS_TOKEN;
    else process.env.MOCK_ADS_TOKEN = previousMockToken;
    await server.close();
    await closeDb();
  });

  afterEach(async () => {
    if (createdTurns.length > 0) {
      await query('DELETE FROM turns WHERE id = ANY($1::text[])', [createdTurns]);
      createdTurns.length = 0;
    }
  });

  async function postAudit(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    const { POST } = await import('../app/api/audits/route');
    const response = await POST(jsonRequest('http://localhost/api/audits', body));
    const json = (await response.json()) as Record<string, unknown>;
    if (response.status === 201 && typeof json.turnId === 'string') {
      createdTurns.push(json.turnId);
    }
    return { status: response.status, json };
  }

  it('POST /api/audits creates a queued turn and audit.requested event', async () => {
    const { status, json } = await postAudit({ accountId: 'showcase', visitorId: 'visitor-1' });
    expect(status).toBe(201);
    expect(Object.keys(json)).toEqual(['turnId']);
    const turnId = json.turnId as string;

    const turnRow = await query<{
      account_id: string;
      visitor_id: string | null;
      agent_version: string;
      status: string;
    }>('SELECT account_id, visitor_id, agent_version, status FROM turns WHERE id = $1', [turnId]);
    expect(turnRow.rows[0]).toEqual({
      account_id: 'showcase',
      visitor_id: 'visitor-1',
      agent_version: 'v1',
      status: 'queued',
    });

    const events = await readEvents(turnId);
    expect(events).toHaveLength(1);
    expect(events[0]!.seq).toBe(1);
    expect(events[0]!.type).toBe('audit.requested');
    expect(events[0]!.payload).toEqual({
      accountId: 'showcase',
      from: FROM,
      to: TO,
      agentVersion: 'v1',
    });
  });

  it('POST /api/audits stores agentVersion v0 when requested', async () => {
    const { status, json } = await postAudit({ accountId: 'showcase', agentVersion: 'v0' });
    expect(status).toBe(201);
    const turnId = json.turnId as string;
    const turnRow = await query<{ agent_version: string; visitor_id: string | null }>(
      'SELECT agent_version, visitor_id FROM turns WHERE id = $1',
      [turnId],
    );
    expect(turnRow.rows[0]).toEqual({ agent_version: 'v0', visitor_id: null });
    const events = await readEvents(turnId);
    expect(events[0]!.payload.agentVersion).toBe('v0');
  });

  it('POST /api/audits rejects unknown accounts and bad bodies with JSON errors', async () => {
    const unknown = await postAudit({ accountId: 'no_such_account' });
    expect(unknown.status).toBe(404);
    expect(unknown.json.error).toMatchObject({ code: 'account_not_found' });
    expect(typeof (unknown.json.error as { message?: string }).message).toBe('string');

    const missing = await postAudit({});
    expect(missing.status).toBe(400);
    expect(missing.json.error).toMatchObject({ code: 'bad_request' });

    const badVersion = await postAudit({ accountId: 'showcase', agentVersion: 'v9' });
    expect(badVersion.status).toBe(400);
    expect(badVersion.json.error).toMatchObject({ code: 'bad_request' });

    const { POST } = await import('../app/api/audits/route');
    const badJson = await POST(
      new Request('http://localhost/api/audits', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      }),
    );
    expect(badJson.status).toBe(400);
    const badJsonBody = (await badJson.json()) as { error: { code: string } };
    expect(badJsonBody.error.code).toBe('bad_request');
  });

  it('GET /api/turns/:id returns turn, proposals, decisions and ledger in camelCase', async () => {
    const { json: created } = await postAudit({ accountId: 'showcase', visitorId: 'visitor-2' });
    const turnId = created.turnId as string;
    const proposalId = 'prop_api_test_1';
    const idempotencyKey = 'idem_api_test_1';
    const target = {
      accountId: 'showcase',
      keyword: 'free coffee vouchers',
      matchType: 'phrase',
      adGroupId: 'ag_coffee_deals',
    };
    const evidence = {
      rows: [
        {
          source: 'search_term',
          id: 'st_free_coffee_vouchers',
          values: { clicks: 49, cost: 55.63, conversions: 0, days: 30 },
        },
      ],
      metrics: { clicks: 49, cost: 55.63, conversions: 0, days: 30 },
      window: { from: FROM, to: TO },
    };
    await query(
      `INSERT INTO proposals
        (id, turn_id, account_id, type, target, reason, evidence, state, validator_notes, idempotency_key)
       VALUES ($1, $2, 'showcase', 'add_negative_keyword', $3::jsonb, $4, $5::jsonb, 'awaiting_approval', $6::jsonb, $7)`,
      [proposalId, turnId, JSON.stringify(target), 'Zero conversions.', JSON.stringify(evidence), '[]', idempotencyKey],
    );
    await query(
      `INSERT INTO decisions (id, proposal_id, action, note, edited_payload)
       VALUES ('dec_api_test_1', $1, 'edit', 'Tighten the match type', $2::jsonb)`,
      [proposalId, JSON.stringify({ ...target, matchType: 'exact' })],
    );
    await query(
      `INSERT INTO ledger (id, proposal_id, idempotency_key, requested, confirmed, outcome, attempts, error)
       VALUES ('led_api_test_1', $1, $2, $3::jsonb, NULL, 'pending', 2, NULL)`,
      [proposalId, idempotencyKey, JSON.stringify({ keyword: 'free coffee vouchers' })],
    );

    const { GET } = await import('../app/api/turns/[id]/route');
    const response = await GET(new Request(`http://localhost/api/turns/${turnId}`), params(turnId));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      turn: Record<string, unknown>;
      proposals: Array<Record<string, unknown>>;
      decisions: Array<Record<string, unknown>>;
      ledger: Array<Record<string, unknown>>;
    };

    expect(body.turn.id).toBe(turnId);
    expect(body.turn.accountId).toBe('showcase');
    expect(body.turn.visitorId).toBe('visitor-2');
    expect(body.turn.agentVersion).toBe('v1');
    expect(body.turn.status).toBe('queued');
    expect(typeof body.turn.costUsd).toBe('number');
    expect(typeof body.turn.tokensIn).toBe('number');
    expect(typeof body.turn.tokensOut).toBe('number');
    expect(typeof body.turn.createdAt).toBe('string');
    expect(body.turn).toHaveProperty('leaseOwner');
    expect(body.turn).toHaveProperty('leaseExpiresAt');
    expect(body.turn).toHaveProperty('completedAt');
    expect(body.turn).not.toHaveProperty('account_id');

    expect(body.proposals).toHaveLength(1);
    expect(body.proposals[0]).toMatchObject({
      id: proposalId,
      turnId,
      accountId: 'showcase',
      type: 'add_negative_keyword',
      target,
      reason: 'Zero conversions.',
      evidence,
      state: 'awaiting_approval',
      validatorNotes: [],
      idempotencyKey,
    });
    expect(typeof body.proposals[0]!.createdAt).toBe('string');
    expect(body.proposals[0]!.idempotencyKey).toBe(idempotencyKey);

    expect(body.decisions).toHaveLength(1);
    expect(body.decisions[0]).toMatchObject({
      id: 'dec_api_test_1',
      proposalId,
      action: 'edit',
      note: 'Tighten the match type',
      editedPayload: { ...target, matchType: 'exact' },
    });

    expect(body.ledger).toHaveLength(1);
    expect(body.ledger[0]).toMatchObject({
      id: 'led_api_test_1',
      proposalId,
      idempotencyKey,
      requested: { keyword: 'free coffee vouchers' },
      confirmed: null,
      outcome: 'pending',
      attempts: 2,
      error: null,
    });

    const missing = await GET(new Request('http://localhost/api/turns/turn_missing'), params('turn_missing'));
    expect(missing.status).toBe(404);
    const missingBody = (await missing.json()) as { error: { code: string; message: string } };
    expect(missingBody.error.code).toBe('not_found');
    expect(typeof missingBody.error.message).toBe('string');
  });

  it('GET /api/turns/:id/events returns events after afterSeq', async () => {
    const { json: created } = await postAudit({ accountId: 'showcase' });
    const turnId = created.turnId as string;
    const second = await appendEvent(turnId, 'turn.started', { workerId: 'worker-x' });
    const third = await appendEvent(turnId, 'model.request', {
      model: 'fake-model',
      step: 1,
      messageCount: 2,
      toolNames: ['get_account_summary'],
    });
    expect(second.seq).toBe(2);
    expect(third.seq).toBe(3);

    const { GET } = await import('../app/api/turns/[id]/events/route');
    const allResponse = await GET(
      new Request(`http://localhost/api/turns/${turnId}/events`),
      params(turnId),
    );
    expect(allResponse.status).toBe(200);
    const allBody = (await allResponse.json()) as { events: Array<{ seq: number; type: string; turnId: string }> };
    expect(allBody.events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(allBody.events.map((event) => event.type)).toEqual([
      'audit.requested',
      'turn.started',
      'model.request',
    ]);
    expect(allBody.events[1]!.turnId).toBe(turnId);

    const afterResponse = await GET(
      new Request(`http://localhost/api/turns/${turnId}/events?afterSeq=1`),
      params(turnId),
    );
    const afterBody = (await afterResponse.json()) as { events: Array<{ seq: number }> };
    expect(afterBody.events.map((event) => event.seq)).toEqual([2, 3]);

    const beyondResponse = await GET(
      new Request(`http://localhost/api/turns/${turnId}/events?afterSeq=99`),
      params(turnId),
    );
    const beyondBody = (await beyondResponse.json()) as { events: unknown[] };
    expect(beyondBody.events).toEqual([]);

    const badResponse = await GET(
      new Request(`http://localhost/api/turns/${turnId}/events?afterSeq=abc`),
      params(turnId),
    );
    expect(badResponse.status).toBe(400);
    expect(((await badResponse.json()) as { error: { code: string } }).error.code).toBe('bad_request');

    const missingResponse = await GET(
      new Request('http://localhost/api/turns/turn_missing/events'),
      params('turn_missing'),
    );
    expect(missingResponse.status).toBe(404);
    expect(((await missingResponse.json()) as { error: { code: string } }).error.code).toBe('not_found');
  });

  it('GET /api/turns/:id/stream replays and streams SSE events', async () => {
    const { json: created } = await postAudit({ accountId: 'showcase' });
    const turnId = created.turnId as string;

    const { GET } = await import('../app/api/turns/[id]/stream/route');
    const controller = new AbortController();
    const response = await GET(
      new Request(`http://localhost/api/turns/${turnId}/stream?afterSeq=0`, {
        signal: controller.signal,
      }),
      params(turnId),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.body).not.toBeNull();
    const reader = response.body!.getReader();
    try {
      const initial = await readUntil(reader, (text) => text.includes('\n\n'));
      expect(initial).toMatch(/id: 1\nevent: turn\ndata: .*"type":"audit.requested"/);

      await appendEvent(turnId, 'turn.started', { workerId: 'worker-sse' });
      const later = await readUntil(reader, (text) => text.includes('id: 2'));
      const match = /id: 2\nevent: turn\ndata: (.+)\n\n/.exec(later);
      expect(match).not.toBeNull();
      const event = JSON.parse(match![1]!) as { seq: number; type: string; turnId: string };
      expect(event.seq).toBe(2);
      expect(event.type).toBe('turn.started');
      expect(event.turnId).toBe(turnId);
    } finally {
      controller.abort();
      await reader.cancel().catch(() => {});
    }

    // Last-Event-ID replays only later events.
    const controller2 = new AbortController();
    const response2 = await GET(
      new Request(`http://localhost/api/turns/${turnId}/stream`, {
        signal: controller2.signal,
        headers: { 'last-event-id': '1' },
      }),
      params(turnId),
    );
    expect(response2.status).toBe(200);
    const reader2 = response2.body!.getReader();
    try {
      const replay = await readUntil(reader2, (text) => text.includes('id: 2'));
      expect(replay).not.toContain('id: 1\n');
      expect(replay).toContain('event: turn');
      expect(replay).toMatch(/id: 2\nevent: turn\ndata: /);
    } finally {
      controller2.abort();
      await reader2.cancel().catch(() => {});
    }

    const missing = await GET(
      new Request('http://localhost/api/turns/turn_missing/stream'),
      params('turn_missing'),
    );
    expect(missing.status).toBe(404);
    const missingBody = (await missing.json()) as { error: { code: string } };
    expect(missingBody.error.code).toBe('not_found');

    const bad = await GET(
      new Request(`http://localhost/api/turns/${turnId}/stream?afterSeq=-1`),
      params(turnId),
    );
    expect(bad.status).toBe(400);
  });
});
