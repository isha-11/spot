import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAvailable } from './helpers/db';
import { jsonPost, newVisitor, setupThrowaway, type Throwaway } from './helpers/throwaway';

type Json = Record<string, any>;
const INVESTIGATE = 'q_refurbished_commercial_machine';

describe.runIf(dbAvailable)('review history: clarification context and superseded reviews', () => {
  let env: Throwaway;
  let db: typeof import('../lib/db');

  beforeAll(async () => {
    env = await setupThrowaway('spot_review_hist', { DEMO_AUDITS_PER_HOUR: '50', DEMO_DAILY_CAP_USD: '50' });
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

  async function getTurn(id: string, cookie?: string): Promise<{ status: number; json: Json }> {
    const { GET } = await import('../app/api/turns/[id]/route');
    const headers: Record<string, string> = cookie ? { cookie } : {};
    const response = await GET(new Request(`http://localhost/api/turns/${id}`, { headers }), {
      params: Promise.resolve({ id }),
    });
    return { status: response.status, json: (await response.json()) as Json };
  }

  async function clarify(v: { accountId: string; cookie: string }, from: string, answer = 'We do sell refurbished units.') {
    const res = await audit({ accountId: v.accountId, clarification: { turnId: from, queryId: INVESTIGATE, answer } }, v.cookie);
    expect(res.status).toBe(201);
    return res.json.turnId as string;
  }

  /** Gives a queued turn the same final findings as another turn and marks it completed. */
  async function complete(turnId: string, like: string) {
    await db.query(
      `UPDATE intent_audits SET findings = (SELECT findings FROM intent_audits WHERE turn_id = $2), blocked = '[]'::jsonb WHERE turn_id = $1`,
      [turnId, like],
    );
    await db.query(`UPDATE turns SET status = 'completed', completed_at = now() WHERE id = $1`, [turnId]);
  }

  const tamper = (turnId: string, patch: Json | null) =>
    db.query(
      `UPDATE events SET payload = ${patch ? `payload || $2::jsonb` : `payload - 'clarification'`} WHERE turn_id = $1 AND type = 'audit.requested'`,
      patch ? [turnId, JSON.stringify(patch)] : [turnId],
    );

  it('stores a structured clarification on the requested event with canonical question and cleaned answer', async () => {
    const v = await newVisitor();
    const seeded = (await db.query(`SELECT findings FROM intent_audits WHERE turn_id = $1`, [v.turnId])).rows[0]!.findings;
    const finding = seeded.find((f: Json) => f.queryId === INVESTIGATE);
    const next = await clarify(v, v.turnId, '  We do sell\n refurbished units.  ');
    const ev = await db.query(`SELECT payload FROM events WHERE turn_id = $1 AND type = 'audit.requested'`, [next]);
    expect(ev.rows[0]!.payload.clarification).toEqual({
      previousTurnId: v.turnId,
      queryId: INVESTIGATE,
      question: finding.question.replace(/\s+/g, ' ').trim(),
      answer: 'We do sell refurbished units.',
    });
    const plain = await audit({ accountId: v.accountId }, v.cookie);
    const pe = await db.query(`SELECT payload FROM events WHERE turn_id = $1`, [plain.json.turnId]);
    expect(pe.rows[0]!.payload).not.toHaveProperty('clarification');
  });

  it('returns the clarification with previous final findings for queued and completed turns, and survives reload', async () => {
    const v = await newVisitor();
    const seeded = (await db.query(`SELECT findings FROM intent_audits WHERE turn_id = $1`, [v.turnId])).rows[0]!.findings;
    const next = await clarify(v, v.turnId);

    for (const phase of ['queued', 'completed']) {
      if (phase === 'completed') await complete(next, v.turnId);
      for (let reload = 0; reload < 2; reload += 1) {
        const { status, json } = await getTurn(next, v.cookie);
        expect(status).toBe(200);
        expect(json.turn.status).toBe(phase);
        expect(json.clarification).toEqual({
          previousTurnId: v.turnId,
          queryId: INVESTIGATE,
          question: expect.any(String),
          answer: 'We do sell refurbished units.',
          previousFindings: seeded,
        });
        expect(json.latestReviewId).toBeNull();
        expect(json.readOnly).toBe(false);
      }
    }
    const serialized = JSON.stringify((await getTurn(next, v.cookie)).json);
    expect(serialized).not.toContain('"raw"');
  });

  it('adds nothing for plain, original and showcase turns', async () => {
    const v = await newVisitor();
    const plain = (await audit({ accountId: v.accountId }, v.cookie)).json.turnId as string;
    expect((await getTurn(plain, v.cookie)).json.clarification).toBeNull();
    const original = await getTurn(v.turnId, v.cookie);
    expect(original.json.clarification).toBeNull();

    await (await import('../lib/demo')).seedShowcase();
    const { GET } = await import('../app/api/showcase/route');
    const showcase = (await (await (GET as any)(new Request('http://localhost/api/showcase'))).json()) as Json;
    expect(showcase.readOnly).toBe(true);
    expect(showcase.clarification).toBeUndefined();
    expect(showcase.latestReviewId).toBeUndefined();
  });

  it('marks older reviews read-only and points at the newest owned review, across several versions', async () => {
    const v = await newVisitor();
    const second = await clarify(v, v.turnId);
    let old = await getTurn(v.turnId, v.cookie);
    expect(old.json.latestReviewId).toBe(second);
    expect(old.json.readOnly).toBe(true);
    expect((await getTurn(second, v.cookie)).json.latestReviewId).toBeNull();
    expect((await getTurn(second, v.cookie)).json.readOnly).toBe(false);

    await complete(second, v.turnId);
    const third = await clarify(v, second, 'Only refurbished.');
    for (const id of [v.turnId, second]) {
      const res = await getTurn(id, v.cookie);
      expect(res.json.latestReviewId).toBe(third);
      expect(res.json.readOnly).toBe(true);
    }
    const latest = await getTurn(third, v.cookie);
    expect(latest.json.latestReviewId).toBeNull();
    expect(latest.json.readOnly).toBe(false);
    expect(latest.json.clarification.previousTurnId).toBe(second);

    const sameVersion = (await audit({ accountId: v.accountId }, v.cookie)).json.turnId as string;
    expect((await getTurn(sameVersion, v.cookie)).json.latestReviewId).toBeNull();
    expect((await getTurn(third, v.cookie)).json.latestReviewId).toBeNull();
    old = await getTurn(v.turnId, v.cookie);
    expect(old.json.latestReviewId).toBe(sameVersion);
  });

  it('keeps visitors and accounts isolated', async () => {
    const a = await newVisitor();
    const b = await newVisitor();
    const aNext = await clarify(a, a.turnId);

    expect((await getTurn(b.turnId, b.cookie)).json.latestReviewId).toBeNull();
    expect((await getTurn(b.turnId, b.cookie)).json.readOnly).toBe(false);
    for (const id of [a.turnId, aNext]) {
      const res = await getTurn(id, b.cookie);
      expect(res.status).toBe(404);
      expect(res.json).toEqual({ error: expect.any(Object) });
      expect(JSON.stringify(res.json)).not.toContain('refurbished');
    }
    expect((await getTurn(aNext)).status).toBe(404);
  });

  it('drops tampered or foreign clarification references instead of leaking data', async () => {
    const a = await newVisitor();
    const b = await newVisitor();
    const next = await clarify(a, a.turnId);
    const check = async () => (await getTurn(next, a.cookie)).json.clarification;
    const real = (await db.query(`SELECT payload FROM events WHERE turn_id = $1`, [next])).rows[0]!.payload;
    expect(await check()).not.toBeNull();

    await tamper(next, { clarification: { previousTurnId: b.turnId, queryId: INVESTIGATE, question: 'q', answer: 'a' } });
    expect(await check()).toBeNull();

    const good = { ...real.clarification, previousTurnId: a.turnId };
    await tamper(next, { clarification: { ...good, previousTurnId: 't_missing' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: { ...good, previousTurnId: next } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: { ...good, queryId: 'q_commercial_espresso_machine' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: { ...good, question: 'Something else?' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: { ...good, extra: 'x' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: 'nonsense' });
    expect(await check()).toBeNull();

    await tamper(next, { clarification: good });
    expect((await check()).previousTurnId).toBe(a.turnId);

    await tamper(next, { clarification: { ...good, answer: '' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: { ...good, answer: 'We never sell refurbished units.' } });
    expect(await check()).toBeNull();
    await tamper(next, { clarification: good });
    expect(await check()).not.toBeNull();
  });

  it('requires the previous audit to be exactly one business version older and the answer to match the appended fact', async () => {
    const v = await newVisitor();
    const next = await clarify(v, v.turnId);
    const view = async () => (await getTurn(next, v.cookie)).json.clarification;
    expect(await view()).not.toBeNull();

    await db.query(`UPDATE intent_audits SET input = jsonb_set(input, '{business,version}', '3') WHERE turn_id = $1`, [next]);
    expect(await view()).toBeNull();
    await db.query(`UPDATE intent_audits SET input = jsonb_set(input, '{business,version}', '2') WHERE turn_id = $1`, [next]);
    expect(await view()).not.toBeNull();

    const row = (await db.query(`SELECT input FROM intent_audits WHERE turn_id = $1`, [next])).rows[0]!.input;
    row.business.facts.at(-1).text += ' (edited)';
    await db.query(`UPDATE intent_audits SET input = $2::jsonb WHERE turn_id = $1`, [next, JSON.stringify(row)]);
    expect(await view()).toBeNull();
  });

  it('never looks up context for first-version turns', async () => {
    const v = await newVisitor();
    await db.query(
      `UPDATE events SET payload = payload || '{"clarification":{"previousTurnId":"x","queryId":"y","question":"q","answer":"a"}}'::jsonb WHERE turn_id = $1`,
      [v.turnId],
    );
    expect((await getTurn(v.turnId, v.cookie)).json.clarification).toBeNull();
  });

  it('requires the previous turn to have final findings and an older business version', async () => {
    const v = await newVisitor();
    const next = await clarify(v, v.turnId);
    await db.query(`UPDATE intent_audits SET findings = NULL WHERE turn_id = $1`, [v.turnId]);
    expect((await getTurn(next, v.cookie)).json.clarification).toBeNull();
  });

  describe('legacy responses without a structured record', () => {
    async function legacy() {
      const v = await newVisitor();
      const seeded = (await db.query(`SELECT findings FROM intent_audits WHERE turn_id = $1`, [v.turnId])).rows[0]!.findings;
      const next = await clarify(v, v.turnId, 'We do sell refurbished units.');
      await tamper(next, null);
      const view = async () => {
        const r = await getTurn(next, v.cookie);
        if (r.status !== 200) throw new Error(JSON.stringify(r.json));
        return r.json.clarification;
      };
      const factPatch = async (fn: (facts: Json[]) => void) => {
        const row = (await db.query(`SELECT input FROM intent_audits WHERE turn_id = $1`, [next])).rows[0]!.input;
        fn(row.business.facts);
        await db.query(`UPDATE intent_audits SET input = $2::jsonb WHERE turn_id = $1`, [next, JSON.stringify(row)]);
      };
      return { v, seeded, next, view, factPatch };
    }

    it('links the first clarification of the original seeded demo', async () => {
      const { v, seeded, view } = await legacy();
      expect(await view()).toEqual({
        previousTurnId: v.turnId,
        queryId: INVESTIGATE,
        question: expect.any(String),
        answer: 'We do sell refurbished units.',
        previousFindings: seeded,
      });
    });

    it('does not infer when the answer, question or facts are not exactly as written', async () => {
      const { view, factPatch } = await legacy();
      await factPatch((f) => { f.at(-1)!.text = f.at(-1)!.text.replace('with: We', 'with:  We'); });
      expect(await view()).toBeNull();
      await factPatch((f) => { f.at(-1)!.text = f.at(-1)!.text.replace(/with:.*$/, 'with: '); });
      expect(await view()).toBeNull();
      await factPatch((f) => { f.at(-1)!.text = 'The business owner answered the question "Other?" with: yes'; });
      expect(await view()).toBeNull();
    });

    it('does not infer with extra facts, edited earlier facts or a changed input', async () => {
      const a = await legacy();
      await a.factPatch((f) => f.push({ id: 'f_extra', text: 'another' }));
      expect(await a.view()).toBeNull();
      const b = await legacy();
      await b.factPatch((f) => { f[0]!.text = 'edited'; });
      expect(await b.view()).toBeNull();
      const c = await legacy();
      await db.query(`UPDATE intent_audits SET input = jsonb_set(input, '{asOf}', '"2000-01-01"') WHERE turn_id = $1`, [c.next]);
      expect(await c.view()).toBeNull();
    });

    it('does not infer when the history is ambiguous or not the seeded demo', async () => {
      const a = await legacy();
      await db.query(`UPDATE turns SET model = 'fake-model' WHERE id = $1`, [a.v.turnId]);
      expect(await a.view()).toBeNull();

      const b = await legacy();
      const twin = (await audit({ accountId: b.v.accountId }, b.v.cookie)).json.turnId as string;
      await db.query(`UPDATE intent_audits SET input = jsonb_set(input, '{business,version}', '1') WHERE turn_id = $1`, [twin]);
      expect(await b.view()).toBeNull();

      const e = await legacy();
      await db.query(`UPDATE turns SET created_at = now() + interval '1 hour' WHERE id = $1`, [e.v.turnId]);
      expect(await e.view()).toBeNull();

      const c = await legacy();
      await db.query(`UPDATE intent_audits SET findings = NULL WHERE turn_id = $1`, [c.v.turnId]);
      expect(await c.view()).toBeNull();

      const d = await legacy();
      const later = (await audit({ accountId: d.v.accountId }, d.v.cookie)).json.turnId as string;
      await tamper(later, null);
      expect((await getTurn(later, d.v.cookie)).json.clarification).toBeNull();
      expect(await d.view()).not.toBeNull();
    });

    it('does not use the legacy path for a tampered structured field', async () => {
      const v = await newVisitor();
      const next = await clarify(v, v.turnId);
      await tamper(next, { clarification: null });
      expect((await getTurn(next, v.cookie)).json.clarification).toBeNull();
      await tamper(next, { clarification: { previousTurnId: v.turnId } });
      expect((await getTurn(next, v.cookie)).json.clarification).toBeNull();
    });
  });
});
