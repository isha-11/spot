import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAvailable } from './helpers/db';
import { jsonPost, newVisitor, setupThrowaway, type Throwaway } from './helpers/throwaway';

type Json = Record<string, any>;
const INVESTIGATE = 'q_refurbished_commercial_machine';

describe.runIf(dbAvailable)('clarification flow and ownership', () => {
  let env: Throwaway;
  let db: typeof import('../lib/db');

  beforeAll(async () => {
    env = await setupThrowaway('spot_web_clar', { DEMO_AUDITS_PER_HOUR: '50', DEMO_DAILY_CAP_USD: '50' });
    db = await import('../lib/db');
  });

  afterAll(async () => {
    await env?.teardown();
  });

  async function audit(body: Json, cookie?: string): Promise<{ status: number; json: Json }> {
    const { POST } = await import('../app/api/audits/route');
    const response = await POST(jsonPost('http://localhost/api/audits', body, cookie ? { cookie } : {}));
    return { status: response.status, json: (await response.json()) as Json };
  }

  const version = async (accountId: string) =>
    (await db.query(`SELECT input FROM intent_accounts WHERE account_id = $1`, [accountId])).rows[0]!.input.business.version as number;
  const queuedCount = async (visitorId: string) =>
    (await db.query(`SELECT count(*)::int n FROM turns WHERE visitor_id = $1 AND status = 'queued'`, [visitorId])).rows[0]!.n as number;

  it('turns an answer into a new versioned business fact and queues a fresh turn with its snapshot', async () => {
    const v = await newVisitor();
    const seeded = await db.query(`SELECT findings FROM intent_audits WHERE turn_id = $1`, [v.turnId]);
    const finding = seeded.rows[0]!.findings.find((f: Json) => f.queryId === INVESTIGATE);
    expect(finding.decision).toBe('investigate');

    const res = await audit(
      { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: INVESTIGATE, answer: '  We do sell\n refurbished units.  ' } },
      v.cookie,
    );
    expect(res.status).toBe(201);
    expect(await version(v.accountId)).toBe(2);

    const { loadAudit } = await import('../lib/intent/store');
    const fresh = await loadAudit(res.json.turnId);
    const seededAudit = await loadAudit(v.turnId);
    expect(seededAudit!.input.business.version).toBe(1);
    expect(fresh!.input.business.version).toBe(2);
    expect(fresh!.input.business.facts).toHaveLength(seededAudit!.input.business.facts.length + 1);
    const added = fresh!.input.business.facts.at(-1)!;
    expect(added.text).toContain(finding.question);
    expect(added.text).toContain('We do sell refurbished units.');
    expect(seededAudit!.input.business.facts.map((f) => f.id)).not.toContain(added.id);
    expect(fresh!.findings).toBeNull();

    const turn = await db.query(`SELECT status, model, agent_version FROM turns WHERE id = $1`, [res.json.turnId]);
    expect(turn.rows[0]).toEqual({ status: 'queued', model: 'fake-model', agent_version: 'v1' });
    const ev = await db.query(`SELECT payload FROM events WHERE turn_id = $1 AND type = 'audit.requested'`, [res.json.turnId]);
    expect(ev.rows[0]!.payload.businessVersion).toBe(2);

    const replay = await audit(
      { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: INVESTIGATE, answer: 'again' } },
      v.cookie,
    );
    expect(replay.status).toBe(409);
    expect(replay.json.error.code).toBe('stale_clarification');
    expect(await version(v.accountId)).toBe(2);
    expect(await queuedCount(v.visitorId)).toBe(1);
  });

  it('rejects clarifications that are not about an investigate finding or an unfinished audit', async () => {
    const v = await newVisitor();
    const keep = await audit(
      { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: 'q_commercial_espresso_machine', answer: 'yes' } },
      v.cookie,
    );
    expect(keep.status).toBe(409);
    expect(keep.json.error.code).toBe('not_investigate');

    const unknown = await audit(
      { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: 'q_nope', answer: 'yes' } },
      v.cookie,
    );
    expect(unknown.status).toBe(409);

    const queued = await audit({ accountId: v.accountId }, v.cookie);
    expect(queued.status).toBe(201);
    const notReady = await audit(
      { accountId: v.accountId, clarification: { turnId: queued.json.turnId, queryId: INVESTIGATE, answer: 'yes' } },
      v.cookie,
    );
    expect(notReady.status).toBe(409);
    expect(notReady.json.error.code).toBe('audit_not_ready');

    expect(await version(v.accountId)).toBe(1);
    expect(await queuedCount(v.visitorId)).toBe(1);
  });

  it('bounds the answer and never touches state on bad input', async () => {
    const v = await newVisitor();
    const body = (answer: string) => ({ accountId: v.accountId, clarification: { turnId: v.turnId, queryId: INVESTIGATE, answer } });
    expect((await audit(body('   '), v.cookie)).status).toBe(400);
    expect((await audit(body('x'.repeat(501)), v.cookie)).status).toBe(400);
    expect((await audit(body('\u0000\u200b'), v.cookie)).status).toBe(400);
    expect(await version(v.accountId)).toBe(1);
    expect((await audit(body('x'.repeat(500)), v.cookie)).status).toBe(201);
  });

  it('cannot clarify through a turn or account owned by someone else', async () => {
    const owner = await newVisitor();
    const stranger = await newVisitor();
    const clar = { turnId: owner.turnId, queryId: INVESTIGATE, answer: 'yes' };

    const viaOwnerAccount = await audit({ accountId: owner.accountId, clarification: clar }, stranger.cookie);
    expect(viaOwnerAccount.status).toBe(404);
    const viaOwnTurn = await audit({ accountId: stranger.accountId, clarification: clar }, stranger.cookie);
    expect(viaOwnTurn.status).toBe(404);
    expect(viaOwnTurn.json.error.code).toBe('turn_not_found');
    const anon = await audit({ accountId: owner.accountId, clarification: clar });
    expect(anon.status).toBe(404);

    expect(await version(owner.accountId)).toBe(1);
    expect(await version(stranger.accountId)).toBe(1);
    expect(await queuedCount(owner.visitorId)).toBe(0);
    expect(await queuedCount(stranger.visitorId)).toBe(0);
  });

  it('applies caps before a clarification changes the account', async () => {
    const v = await newVisitor();
    process.env.DEMO_AUDITS_PER_HOUR = '1';
    try {
      expect((await audit({ accountId: v.accountId }, v.cookie)).status).toBe(201);
      const capped = await audit(
        { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: INVESTIGATE, answer: 'yes' } },
        v.cookie,
      );
      expect(capped.status).toBe(429);
      expect(capped.json.error.code).toBe('demo_cap');
      expect(await version(v.accountId)).toBe(1);
      expect(await queuedCount(v.visitorId)).toBe(1);
    } finally {
      process.env.DEMO_AUDITS_PER_HOUR = '50';
    }
  });

  it('limits how many facts an account can accumulate', async () => {
    const v = await newVisitor();
    const { MAX_FACTS } = await import('../lib/intent/web');
    const row = (await db.query(`SELECT input FROM intent_accounts WHERE account_id = $1`, [v.accountId])).rows[0]!;
    const input = row.input as Json;
    while (input.business.facts.length < MAX_FACTS) {
      input.business.facts.push({ id: `f_pad_${input.business.facts.length}`, text: 'padding' });
    }
    await db.query(`UPDATE intent_accounts SET input = $2::jsonb WHERE account_id = $1`, [v.accountId, JSON.stringify(input)]);
    await db.query(`UPDATE intent_audits SET input = $2::jsonb WHERE turn_id = $1`, [v.turnId, JSON.stringify(input)]);
    const res = await audit(
      { accountId: v.accountId, clarification: { turnId: v.turnId, queryId: INVESTIGATE, answer: 'yes' } },
      v.cookie,
    );
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('too_many_facts');
  });
});
