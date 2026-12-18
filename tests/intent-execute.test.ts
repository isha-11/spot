import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as decidePost } from '../app/api/proposals/[id]/decision/route';
import { processNextProposal, runApplierOnce, type ApplierOptions } from '../lib/applier';
import { query } from '../lib/db';
import { readEvents } from '../lib/events';
import { MockAdsClient } from '../lib/mock-ads-client';
import { dbAvailable } from './helpers/db';
import { cookieHeader, EXCLUDE_QUERY, seedIntent, setAccountInput, type IntentFixture } from './helpers/intent-fixtures';
import { isolatedDb } from './helpers/isolated-db';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { TEST_TOKEN } from './helpers/proposals';

type Tap = {
  writes: string[];
  client: MockAdsClient;
};

describe.runIf(dbAvailable)('intent execution safety', () => {
  const db = isolatedDb('spot_execute');
  let server: MockServer;
  let admin: MockAdsClient;
  let fx: IntentFixture;
  let proposalId: string;
  let keyword: string;
  let adGroupId: string;

  /** A mock client that records writes and can rewrite or fail traffic. */
  function tap(
    hooks: {
      searchTerms?: (rows: Array<{ metrics: { conversions: number } }>) => void;
      afterWrite?: (n: number) => 'throw' | undefined;
      failRead?: (path: string, n: number) => boolean;
    } = {},
  ): Tap {
    const writes: string[] = [];
    let writeCount = 0;
    let readCount = 0;
    const fetchImpl: typeof fetch = async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init.method ?? 'GET').toUpperCase();
      const isWrite = method === 'POST' && url.pathname.endsWith('/negative-keywords');
      if (method === 'GET' && hooks.failRead) {
        readCount += 1;
        if (hooks.failRead(url.pathname, readCount)) return new Response('boom', { status: 500 });
      }
      const response = await fetch(input, init);
      if (isWrite) {
        writeCount += 1;
        writes.push(new Headers(init.headers).get('idempotency-key') ?? '');
        if (hooks.afterWrite?.(writeCount) === 'throw') return new Response('lost', { status: 500 });
      }
      if (method === 'GET' && url.pathname.endsWith('/search-terms') && hooks.searchTerms) {
        const body = (await response.json()) as { rows: Array<{ metrics: { conversions: number } }> };
        hooks.searchTerms(body.rows);
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return response;
    };
    return { writes, client: new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN, fetchImpl }) };
  }

  const opts = (client: MockAdsClient, extra: ApplierOptions = {}): ApplierOptions => ({
    client,
    sleep: async () => undefined,
    random: () => 0,
    backoffBaseMs: 1,
    ...extra,
  });

  async function decide(id: string, action: 'approve' | 'reject', visitorId = fx.visitorId) {
    const res = await decidePost(
      new Request(`http://localhost/api/proposals/${id}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...cookieHeader(visitorId) },
        body: JSON.stringify({ action }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
  }
  const approve = (id = proposalId) => decide(id, 'approve');

  async function state(id = proposalId): Promise<string> {
    return (await query<{ state: string }>('SELECT state FROM proposals WHERE id = $1', [id])).rows[0]!.state;
  }
  async function ledger(id = proposalId) {
    return (await query<{ outcome: string; error: string | null; attempts: number }>(
      'SELECT outcome, error, attempts FROM ledger WHERE proposal_id = $1',
      [id],
    )).rows;
  }
  async function negatives() {
    return (await admin.getNegatives(fx.accountId)).rows;
  }
  async function expectStale(result: Awaited<ReturnType<typeof processNextProposal>>, writes: string[], text: RegExp) {
    expect(result?.outcome).toBe('failed');
    expect(result?.error).toMatch(/^stale: /);
    expect(result?.error).toMatch(text);
    expect(writes).toHaveLength(0);
    expect(await negatives()).toHaveLength(0);
    expect(await state()).toBe('failed');
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'failed' });
    expect(rows[0]!.error).toMatch(/^stale: /);
    const failed = (await readEvents(fx.turnId)).filter((e) => e.type === 'apply.failed');
    expect(failed).toHaveLength(1);
    expect((failed[0]!.payload as { error: string }).error).toMatch(/^stale: /);
  }

  beforeAll(async () => {
    await db.setup();
    server = await startMockServer({ staticToken: TEST_TOKEN });
    admin = new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN });
  });

  beforeEach(async () => {
    // Isolate: nothing else may be claimable from earlier tests.
    await query(`UPDATE proposals SET state = 'rejected' WHERE state IN ('awaiting_approval','approved','edited','applying')`);
    fx = await seedIntent(admin);
    proposalId = fx.proposals[EXCLUDE_QUERY]!;
    const q = fx.input.queries.find((x) => x.id === EXCLUDE_QUERY)!;
    keyword = q.text;
    adGroupId = q.adGroupId;
  });

  afterAll(async () => {
    await server.close();
    await db.teardown();
  });

  it('applies an approved exclusion as one exact ad-group negative and confirms it', async () => {
    await approve();
    const t = tap();
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('confirmed');
    expect(t.writes).toEqual([`intent:${fx.turnId}:${EXCLUDE_QUERY}`]);
    const rows = await negatives();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ keyword, matchType: 'exact', adGroupId });
    expect(await state()).toBe('confirmed');
    expect((await ledger())[0]).toMatchObject({ outcome: 'confirmed', error: null });
    expect(await processNextProposal(opts(t.client))).toBeNull();
    expect(t.writes).toHaveLength(1);
  });

  it('never applies proposals that were rejected or are still awaiting approval', async () => {
    const other = fx.proposals.q_home_espresso_machine!;
    await decide(other, 'reject');
    const t = tap();
    expect(await processNextProposal(opts(t.client))).toBeNull();
    expect(t.writes).toHaveLength(0);
    expect(await negatives()).toHaveLength(0);
  });

  it('fails stale when the account input changed since the audit', async () => {
    await approve();
    await setAccountInput(fx.accountId, { ...fx.input, asOf: '2026-12-15' });
    const t = tap();
    await expectStale(await processNextProposal(opts(t.client)), t.writes, /input changed/);
  });

  it('fails stale when the account input was removed', async () => {
    await approve();
    await query('UPDATE intent_accounts SET input = NULL WHERE account_id = $1', [fx.accountId]);
    const t = tap();
    await expectStale(await processNextProposal(opts(t.client)), t.writes, /input/);
  });

  it('fails stale when current mock performance shows qualified leads', async () => {
    await approve();
    const t = tap({
      searchTerms: (rows) => {
        for (const r of rows) r.metrics.conversions = 2;
      },
    });
    await expectStale(await processNextProposal(opts(t.client)), t.writes, /qualified leads/);
  });

  it('fails stale when the search term moved or disappeared', async () => {
    await approve();
    const gone = tap({ searchTerms: (rows) => rows.splice(0, rows.length) });
    await expectStale(await processNextProposal(opts(gone.client)), gone.writes, /no longer reported/);
  });

  it('fails stale when an identical exact negative appeared independently', async () => {
    await approve();
    await admin.addNegativeKeyword(fx.accountId, { adGroupId, keyword, matchType: 'exact' }, `external-${randomUUID()}`);
    const t = tap();
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('failed');
    expect(result?.error).toMatch(/^stale: .*already blocked/);
    expect(t.writes).toHaveLength(0);
    expect(await negatives()).toHaveLength(1);
  });

  it('fails stale for newly overlapping ad-group phrase and campaign-scoped negatives', async () => {
    await approve();
    await admin.addNegativeKeyword(fx.accountId, { adGroupId, keyword: 'free espresso', matchType: 'phrase' }, `ext-${randomUUID()}`);
    const t1 = tap();
    const r1 = await processNextProposal(opts(t1.client));
    expect(r1?.error).toMatch(/^stale: .*already blocked/);
    expect(t1.writes).toHaveLength(0);

    const second = fx.proposals.q_home_espresso_machine!;
    await approve(second);
    await admin.addNegativeKeyword(fx.accountId, { keyword: 'kitchen', matchType: 'broad' }, `ext-${randomUUID()}`);
    const t2 = tap();
    const r2 = await processNextProposal(opts(t2.client));
    expect(r2?.proposalId).toBe(second);
    expect(r2?.error).toMatch(/^stale: .*already blocked/);
    expect(t2.writes).toHaveLength(0);
    expect((await negatives()).map((n) => n.keyword).sort()).toEqual(['free espresso', 'kitchen']);
  });

  it('ignores independent prior approvals and applies each proposal on its own merits', async () => {
    const a = proposalId;
    const b = fx.proposals.q_home_espresso_machine!;
    await approve(a);
    await approve(b);
    const t = tap();
    const results = await runApplierOnce(opts(t.client));
    expect(results.map((r) => r.outcome)).toEqual(['confirmed', 'confirmed']);
    expect(t.writes).toHaveLength(2);
    expect(new Set(t.writes).size).toBe(2);
    expect(await negatives()).toHaveLength(2);
  });

  it('rejects tampered targets, keys and ownership before any write', async () => {
    const original = (await query<{ target: Record<string, unknown>; idempotency_key: string }>(
      'SELECT target, idempotency_key FROM proposals WHERE id = $1',
      [proposalId],
    )).rows[0]!;
    const cases: Array<{ name: string; tamper: () => Promise<void>; undo: () => Promise<void>; text: RegExp }> = [
      {
        name: 'phrase match',
        tamper: async () => { await query(`UPDATE proposals SET target = target || '{"matchType":"phrase"}'::jsonb WHERE id = $1`, [proposalId]); },
        undo: async () => { await query('UPDATE proposals SET target = $2::jsonb WHERE id = $1', [proposalId, JSON.stringify(original.target)]); },
        text: /differs from the approved query/,
      },
      {
        name: 'account-wide scope',
        tamper: async () => { await query(`UPDATE proposals SET target = target || '{"adGroupId":null}'::jsonb WHERE id = $1`, [proposalId]); },
        undo: async () => { await query('UPDATE proposals SET target = $2::jsonb WHERE id = $1', [proposalId, JSON.stringify(original.target)]); },
        text: /differs from the approved query/,
      },
      {
        name: 'other keyword',
        tamper: async () => { await query(`UPDATE proposals SET target = target || '{"keyword":"commercial espresso machine"}'::jsonb WHERE id = $1`, [proposalId]); },
        undo: async () => { await query('UPDATE proposals SET target = $2::jsonb WHERE id = $1', [proposalId, JSON.stringify(original.target)]); },
        text: /differs from the approved query/,
      },
      {
        name: 'bound to another query',
        tamper: async () => { await query(`UPDATE proposals SET intent_query_id = 'q_commercial_espresso_machine' WHERE id = $1`, [proposalId]); },
        undo: async () => { await query('UPDATE proposals SET intent_query_id = $2 WHERE id = $1', [proposalId, EXCLUDE_QUERY]); },
        text: /./,
      },
      {
        name: 'idempotency key',
        tamper: async () => { await query(`UPDATE proposals SET idempotency_key = 'other-key' WHERE id = $1`, [proposalId]); },
        undo: async () => { await query('UPDATE proposals SET idempotency_key = $2 WHERE id = $1', [proposalId, original.idempotency_key]); },
        text: /idempotency key/,
      },
      {
        name: 'account owner',
        tamper: async () => { await query('UPDATE intent_accounts SET visitor_id = $2 WHERE account_id = $1', [fx.accountId, randomUUID()]); },
        undo: async () => { await query('UPDATE intent_accounts SET visitor_id = $2 WHERE account_id = $1', [fx.accountId, fx.visitorId]); },
        text: /owner/,
      },
      {
        name: 'audit fingerprint',
        tamper: async () => { await query(`UPDATE intent_audits SET fingerprint = 'x' WHERE turn_id = $1`, [fx.turnId]); },
        undo: async () => undefined,
        text: /fingerprint/,
      },
    ];
    for (const c of cases) {
      await query('DELETE FROM ledger WHERE proposal_id = $1', [proposalId]);
      await query('DELETE FROM events WHERE turn_id = $1 AND type = $2', [fx.turnId, 'apply.failed']);
      await query(`UPDATE proposals SET state = 'approved' WHERE id = $1`, [proposalId]);
      if (c.name === 'bound to another query') {
        // Only one proposal per (turn, query) key is expected; the tamper just rebinds this row.
      }
      await c.tamper();
      const t = tap();
      const result = await processNextProposal(opts(t.client));
      expect(result?.outcome, c.name).toBe('failed');
      expect(result?.error, c.name).toMatch(/^stale: /);
      expect(result?.error, c.name).toMatch(c.text);
      expect(t.writes, c.name).toHaveLength(0);
      expect(await negatives(), c.name).toHaveLength(0);
      await c.undo();
    }
  });

  it('never applies an edited intent proposal and ignores edit decisions', async () => {
    await query(`UPDATE proposals SET state = 'edited' WHERE id = $1`, [proposalId]);
    await query(
      `INSERT INTO decisions (id, proposal_id, action, edited_payload) VALUES ($1, $2, 'edit', $3::jsonb)`,
      [`dec_${randomUUID()}`, proposalId, JSON.stringify({ matchType: 'broad', keyword: 'espresso' })],
    );
    const t = tap();
    expect(await processNextProposal(opts(t.client))).toBeNull();
    expect(t.writes).toHaveLength(0);

    // An approved proposal carrying a stray edit decision still applies only the audited target.
    await query(`UPDATE proposals SET state = 'approved' WHERE id = $1`, [proposalId]);
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('confirmed');
    expect(result?.requested).toEqual({ accountId: fx.accountId, adGroupId, keyword, matchType: 'exact' });
    expect((await negatives())[0]).toMatchObject({ keyword, matchType: 'exact', adGroupId });
  });

  it('retries a transient read failure instead of calling it stale', async () => {
    await approve();
    const t = tap({ failRead: (path, n) => n === 1 && path.endsWith('/negatives') });
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('confirmed');
    expect(result?.attempts).toBeGreaterThanOrEqual(2);
    expect(t.writes).toHaveLength(1);
    expect(await negatives()).toHaveLength(1);
  });

  it('treats its own already-applied write as idempotent when a retry follows a lost response', async () => {
    await approve();
    const t = tap({ afterWrite: (n) => (n === 1 ? 'throw' : undefined) });
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('confirmed');
    expect(t.writes).toHaveLength(2);
    expect(new Set(t.writes).size).toBe(1);
    expect(await negatives()).toHaveLength(1);
    expect((await ledger())[0]).toMatchObject({ outcome: 'confirmed', error: null });
  });

  it('recovers after an external write without duplicating or flagging it stale', async () => {
    await approve();
    const key = `intent:${fx.turnId}:${EXCLUDE_QUERY}`;
    await admin.addNegativeKeyword(fx.accountId, { adGroupId, keyword, matchType: 'exact' }, key);
    await query(
      `INSERT INTO ledger (id, proposal_id, idempotency_key, requested, outcome, attempts)
       VALUES ($1, $2, $3, $4::jsonb, 'pending', 1)`,
      [`led_${randomUUID()}`, proposalId, key, JSON.stringify({ accountId: fx.accountId, adGroupId, keyword, matchType: 'exact' })],
    );
    await query(`UPDATE proposals SET state = 'applying', updated_at = now() - interval '10 minutes' WHERE id = $1`, [proposalId]);
    const t = tap();
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('confirmed');
    expect(result?.error).toBeNull();
    expect(await negatives()).toHaveLength(1);
    expect(await state()).toBe('confirmed');
    expect(await processNextProposal(opts(t.client))).toBeNull();
    expect(await negatives()).toHaveLength(1);
  });

  it('does not let recovery adopt an identical negative written by someone else', async () => {
    await approve();
    const key = `intent:${fx.turnId}:${EXCLUDE_QUERY}`;
    await admin.addNegativeKeyword(fx.accountId, { adGroupId, keyword, matchType: 'exact' }, `external-${randomUUID()}`);
    await query(
      `INSERT INTO ledger (id, proposal_id, idempotency_key, requested, outcome, attempts)
       VALUES ($1, $2, $3, $4::jsonb, 'pending', 1)`,
      [`led_${randomUUID()}`, proposalId, key, JSON.stringify({ accountId: fx.accountId, adGroupId, keyword, matchType: 'exact' })],
    );
    await query(`UPDATE proposals SET state = 'applying', updated_at = now() - interval '10 minutes' WHERE id = $1`, [proposalId]);
    const t = tap();
    const result = await processNextProposal(opts(t.client));
    expect(result?.outcome).toBe('failed');
    expect(await negatives()).toHaveLength(1);
    expect(await state()).toBe('failed');
  });

  it('applies exactly once when two appliers race', async () => {
    await approve();
    const a = tap();
    const b = tap();
    const [r1, r2] = await Promise.all([processNextProposal(opts(a.client)), processNextProposal(opts(b.client))]);
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    expect(a.writes.length + b.writes.length).toBe(1);
    expect(await negatives()).toHaveLength(1);
    expect(await ledger()).toHaveLength(1);
  });

  it('keeps legacy proposals applying through the internal path', async () => {
    const { createProposal } = await import('./helpers/proposals');
    const legacy = await createProposal({
      accountId: fx.accountId,
      state: 'approved',
      target: { accountId: fx.accountId, adGroupId, keyword: 'legacy term', matchType: 'phrase' },
    });
    const t = tap();
    const result = await processNextProposal(opts(t.client));
    expect(result?.proposalId).toBe(legacy.id);
    expect(result?.outcome).toBe('confirmed');
  });
});
