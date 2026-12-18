import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query, withTransaction } from '../lib/db';
import { readEvents } from '../lib/events';
import { newTurnId } from '../lib/ids';
import type { Finding, IntentInput } from '../lib/intent/contracts';
import type { Negative } from '../lib/intent/matching';
import { showcaseInput } from '../lib/intent/showcase';
import { finishAudit, insertAudit, loadAudit } from '../lib/intent/store';
import { dbAvailable, TEST_DATABASE_URL, withDatabase } from './helpers/db';

const finding = (queryId: string, decision: Finding['decision'], extra: Partial<Finding> = {}): Finding => ({
  queryId,
  decision,
  reason: `why ${queryId}`,
  factIds: [],
  ...(decision === 'investigate' ? { question: 'q?' } : {}),
  ...extra,
});

describe.runIf(dbAvailable)('intent store', () => {
  let input: IntentInput;
  let zero: IntentInput['queries'][number];
  let lead: IntentInput['queries'][number];

  async function newTurn(existing: Negative[] = []): Promise<string> {
    const id = newTurnId();
    await query(`INSERT INTO turns (id, account_id, status) VALUES ($1, 'acct_intent', 'running')`, [id]);
    await withTransaction((c) => insertAudit(c, id, input, existing, 'fp1'));
    return id;
  }
  const all = (decide: (q: IntentInput['queries'][number]) => Finding['decision']) =>
    input.queries.map((q) => finding(q.id, decide(q)));

  const dbName = `spot_intent_store_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
  const savedUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
    await runMigrations();
    input = showcaseInput();
    zero = input.queries.find((q) => q.qualifiedLeads === 0)!;
    lead = input.queries.find((q) => q.qualifiedLeads > 0)!;
  });

  afterAll(async () => {
    await closeDb();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it('loads inserted audit with null output and null for unknown turn', async () => {
    const id = await newTurn();
    const a = await loadAudit(id);
    expect(a).toEqual({ input, existing: [], fingerprint: 'fp1', raw: null, findings: null, blocked: null });
    expect(await loadAudit('turn_missing')).toBeNull();
  });

  it('creates exact adgroup proposals only for exclude, once, with events', async () => {
    const id = await newTurn();
    const findings = all((q) => (q.id === zero.id ? 'exclude' : 'keep'));
    const ids = await withTransaction((c) => finishAudit(c, id, findings, findings, []));
    expect(ids).toHaveLength(1);
    const again = await withTransaction((c) => finishAudit(c, id, findings, [], []));
    expect(again).toEqual(ids);

    const p = await query(`SELECT * FROM proposals WHERE turn_id = $1`, [id]);
    expect(p.rows).toHaveLength(1);
    const row = p.rows[0];
    expect(row.state).toBe('awaiting_approval');
    expect(row.intent_query_id).toBe(zero.id);
    expect(row.idempotency_key).toBe(`intent:${id}:${zero.id}`);
    expect(row.target).toEqual({ accountId: 'acct_intent', adGroupId: zero.adGroupId, keyword: zero.text, matchType: 'exact' });
    expect(row.evidence.metrics).toEqual({ clicks: zero.clicks, costCents: zero.costCents, qualifiedLeads: 0 });
    const ev = (await readEvents(id)).filter((e) => e.type === 'proposal.created');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.proposalId).toBe(row.id);
    const stored = await loadAudit(id);
    expect(stored!.findings).toEqual(findings);
    expect(stored!.blocked).toEqual([]);
  });

  it('rolls back everything on guard failure and can replay', async () => {
    const id = await newTurn();
    const bad = all((q) => (q.id === lead.id || q.id === zero.id ? 'exclude' : 'keep'));
    await expect(withTransaction((c) => finishAudit(c, id, bad, bad, []))).rejects.toThrow(/qualified leads/);
    expect((await loadAudit(id))!.findings).toBeNull();
    expect((await query('SELECT 1 FROM proposals WHERE turn_id = $1', [id])).rowCount).toBe(0);
    expect(await readEvents(id)).toEqual([]);

    const good = all((q) => (q.id === zero.id ? 'exclude' : 'keep'));
    const ids = await withTransaction((c) => finishAudit(c, id, good, good, []));
    expect(ids).toHaveLength(1);
  });

  it('rolls back when caller transaction fails after finishAudit', async () => {
    const id = await newTurn();
    const f = all((q) => (q.id === zero.id ? 'exclude' : 'keep'));
    await expect(
      withTransaction(async (c) => {
        await finishAudit(c, id, f, f, []);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await loadAudit(id))!.findings).toBeNull();
    expect((await query('SELECT 1 FROM proposals WHERE turn_id = $1', [id])).rowCount).toBe(0);
    expect(await withTransaction((c) => finishAudit(c, id, f, f, []))).toHaveLength(1);
  });

  it('concurrent finishers produce one proposal set', async () => {
    const id = await newTurn();
    const f = all((q) => (q.id === zero.id ? 'exclude' : 'keep'));
    const [a, b] = await Promise.all([
      withTransaction((c) => finishAudit(c, id, f, f, [])),
      withTransaction((c) => finishAudit(c, id, f, f, [])),
    ]);
    expect(a).toEqual(b);
    expect((await query('SELECT 1 FROM proposals WHERE turn_id = $1', [id])).rowCount).toBe(1);
  });

  it('rejects excludes blocked by guard, already negated, or incomplete findings', async () => {
    const exclude = all((q) => (q.id === zero.id ? 'exclude' : 'keep'));
    const a = await newTurn();
    await expect(
      withTransaction((c) => finishAudit(c, a, exclude, exclude, [{ queryId: zero.id, reason: 'guard' }])),
    ).rejects.toThrow(/blocked/);
    const b = await newTurn([{ text: zero.text, matchType: 'exact', scope: 'adGroup', scopeId: zero.adGroupId }]);
    await expect(withTransaction((c) => finishAudit(c, b, exclude, exclude, []))).rejects.toThrow(/already blocked/);
    const c2 = await newTurn();
    await expect(withTransaction((c) => finishAudit(c, c2, [], [], []))).rejects.toThrow(/missing finding/);
  });

  it('persists blocked/non-exclude output without proposals', async () => {
    const id = await newTurn();
    const f = all(() => 'keep');
    const blocked = [{ queryId: zero.id, reason: 'guard' }];
    expect(await withTransaction((c) => finishAudit(c, id, f, f, blocked))).toEqual([]);
    expect((await loadAudit(id))!.blocked).toEqual(blocked);
  });
});
