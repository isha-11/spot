import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NARROW_NO, NARROW_YES } from '../components/clarify-scope';
import { buildRows } from '../components/intent-view';
import { compareReviews } from '../components/review-change';
import { pagesAccountId, pagesRequest, resetPagesStory } from '../components/pages-sandbox';
import type { TurnPayload } from '../components/TurnView';
import type { Proposal } from '../lib/types';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

let store: MemoryStorage;
const NW = pagesAccountId('northwind');
const REFURB = 'q_refurbished_commercial_machine';

function get(id: string): TurnPayload {
  const res = pagesRequest<TurnPayload>('GET', `/api/turns/${id}`);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
function pending(p: TurnPayload): Proposal[] {
  return p.proposals.filter((x) => x.state === 'awaiting_approval');
}
function answer(text: string, turnId = 'northwind') {
  return pagesRequest<{ turnId: string }>('POST', '/api/audits', { accountId: NW, clarification: { queryId: REFURB, answer: text, turnId } });
}

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
  for (const s of ['northwind', 'northpeak', 'coolbreeze']) resetPagesStory(pagesAccountId(s as 'northwind'));
});
afterEach(() => vi.unstubAllGlobals());

describe('pages sandbox: sandbox and turns', () => {
  it('opens every story at its first turn with a read-write, simulated, ownerless payload', () => {
    for (const story of ['northwind', 'northpeak', 'coolbreeze']) {
      const res = pagesRequest<{ accountId: string; turnId: string }>('POST', '/api/demo/sandbox', { story });
      expect(res).toEqual({ ok: true, data: { accountId: `pages-${story}`, turnId: story } });
      const p = get(story);
      expect(p.readOnly).toBe(false);
      expect(p.turn.visitorId).toBeNull();
      expect(p.turn.status).toBe('completed');
      expect(p.audit?.findings?.length).toBe(p.audit?.input.queries.length);
    }
  });

  it('defaults to northwind and rejects unknown stories and fields', () => {
    expect(pagesRequest('POST', '/api/demo/sandbox')).toMatchObject({ ok: true, data: { turnId: 'northwind' } });
    expect(pagesRequest('POST', '/api/demo/sandbox', { story: 'other' })).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', '/api/demo/sandbox', { story: 'northwind', x: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', '/api/demo/sandbox', [])).toMatchObject({ ok: false, status: 400 });
  });

  it('builds northwind exclusions into proposals and keeps the refurbished question open', () => {
    const p = get('northwind');
    expect(pending(p).map((x) => x.target.keyword).sort()).toEqual([
      'barista training course',
      'espresso machine technician jobs',
      'free espresso machine for home',
      'home espresso machine for kitchen',
    ]);
    const rows = buildRows(p.audit!, p.proposals, p.decisions, p.ledger);
    const refurb = rows.find((r) => r.queryId === REFURB)!;
    expect(refurb.decision).toBe('investigate');
    expect(refurb.question).toContain('refurbished');
    expect(refurb.citations.length).toBeGreaterThan(0);
    expect(p.clarification).toBeNull();
    expect(p.latestReviewId).toBeNull();
  });

  it('fails closed on unknown turns, routes, methods and odd paths', () => {
    for (const id of ['nope', 'northwind-maybe', '..%2Fnorthwind', 'NORTHWIND', '%E0%A4%A']) {
      expect(pagesRequest('GET', `/api/turns/${id}`)).toMatchObject({ ok: false, status: 404 });
    }
    expect(pagesRequest('GET', '/api/turns/northwind?x=1')).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('GET', '/api/turns/northwind/')).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('POST', '/api/turns/northwind')).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('GET', '/api/demo/sandbox')).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('GET', '/api/evals')).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('POST', '/api/demo/reset')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('pages sandbox: decisions', () => {
  it('approving persists, confirms through a simulated ledger and survives a reload', () => {
    const [first] = pending(get('northwind'));
    const res = pagesRequest<{ proposal: Proposal }>('POST', `/api/proposals/${first.id}/decision`, { action: 'approve', note: '  fine  ' });
    expect(res).toMatchObject({ ok: true, data: { proposal: { state: 'confirmed' } } });
    const p = get('northwind');
    expect(p.ledger).toHaveLength(1);
    expect(p.ledger[0]).toMatchObject({ proposalId: first.id, outcome: 'confirmed', error: null });
    expect(p.decisions[0]).toMatchObject({ proposalId: first.id, action: 'approve', note: 'fine' });
    expect(p.proposals.find((x) => x.id === first.id)!.validatorNotes.join(' ')).toMatch(/Simulated/);
    expect(pending(p)).toHaveLength(3);
    expect(store.data.size).toBe(1);
    expect(JSON.parse([...store.data.values()][0]!)).not.toHaveProperty('turn');
  });

  it('rejecting makes no ledger entry', () => {
    const [first] = pending(get('northwind'));
    pagesRequest('POST', `/api/proposals/${first.id}/decision`, { action: 'reject' });
    const p = get('northwind');
    expect(p.ledger).toHaveLength(0);
    expect(p.proposals.find((x) => x.id === first.id)!.state).toBe('rejected');
  });

  it('refuses a second decision, bad bodies and unknown proposals', () => {
    const [first] = pending(get('northwind'));
    const url = `/api/proposals/${first.id}/decision`;
    expect(pagesRequest('POST', url, { action: 'edit' })).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', url, { action: 'approve', extra: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', url, { action: 'approve', note: 'x'.repeat(1001) })).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', url, 'approve')).toMatchObject({ ok: false, status: 400 });
    expect(pagesRequest('POST', url, { action: 'approve' })).toMatchObject({ ok: true });
    expect(pagesRequest('POST', url, { action: 'reject' })).toMatchObject({ ok: false, status: 409 });
    expect(pagesRequest('POST', '/api/proposals/prop_x/decision', { action: 'approve' })).toMatchObject({ ok: false, status: 404 });
    expect(pagesRequest('POST', '/api/proposals/prop_northwind_q_commercial_espresso_machine/decision', { action: 'approve' })).toMatchObject({ ok: false, status: 404 });
  });

  it('never offers a proposal for keep, wait, mismatch or question rows', () => {
    for (const story of ['northwind', 'northpeak', 'coolbreeze']) {
      const p = get(story);
      const rows = buildRows(p.audit!, p.proposals, p.decisions, p.ledger);
      for (const r of rows) expect(!!r.proposal).toBe(r.decision === 'exclude');
    }
    expect(pending(get('northpeak'))).toHaveLength(1);
    expect(pending(get('coolbreeze'))).toHaveLength(0);
    const cb = get('coolbreeze');
    expect(cb.audit!.findings!.some((f) => f.decision === 'mismatch')).toBe(true);
  });
});

describe('pages sandbox: clarification', () => {
  it('YES leads to a fix-page review, with read-only history and carried-over decisions', () => {
    const before = get('northwind');
    const [approved, rejected] = pending(before);
    pagesRequest('POST', `/api/proposals/${approved.id}/decision`, { action: 'approve', note: 'ok' });
    pagesRequest('POST', `/api/proposals/${rejected.id}/decision`, { action: 'reject' });

    expect(answer(NARROW_YES)).toEqual({ ok: true, data: { turnId: 'northwind-yes' } });
    expect(pagesRequest('POST', '/api/demo/sandbox', { story: 'northwind' })).toMatchObject({ data: { turnId: 'northwind-yes' } });

    const next = get('northwind-yes');
    expect(next.readOnly).toBe(false);
    expect(next.latestReviewId).toBeNull();
    expect(next.clarification).toMatchObject({ previousTurnId: 'northwind', queryId: REFURB, answer: NARROW_YES });
    expect(next.clarification!.previousFindings.find((f) => f.queryId === REFURB)!.decision).toBe('investigate');
    expect(next.audit!.input.business.version).toBe(2);
    const row = buildRows(next.audit!, next.proposals, next.decisions, next.ledger).find((r) => r.queryId === REFURB)!;
    expect(row.decision).toBe('mismatch');
    expect(row.proposal).toBeNull();
    expect(row.citations.map((c) => c.kind)).toEqual(expect.arrayContaining(['fact', 'query', 'ad', 'page']));
    expect(row.page!.body).toMatch(/new commercial/);

    const rows = buildRows(next.audit!, next.proposals, next.decisions, next.ledger);
    const change = compareReviews(next.clarification!, rows);
    expect(change.target).toMatchObject({ from: 'investigate', to: 'mismatch' });
    expect(change.changeCount).toBe(1);

    expect(next.ledger.map((l) => l.proposalId)).toEqual([approved.id.replace('prop_northwind_', 'prop_northwind-yes_')]);
    expect(next.decisions).toHaveLength(2);
    expect(next.decisions.find((d) => d.action === 'approve')!.note).toBe('ok');
    expect(pending(next)).toHaveLength(2);

    const old = get('northwind');
    expect(old.readOnly).toBe(true);
    expect(old.latestReviewId).toBe('northwind-yes');
    expect(old.ledger).toHaveLength(1);
    expect(old.decisions).toHaveLength(2);
  });

  it('NO leads to a block proposal that can be approved, and the old turn stays frozen', () => {
    expect(answer(NARROW_NO)).toEqual({ ok: true, data: { turnId: 'northwind-no' } });
    const next = get('northwind-no');
    const block = pending(next).find((p) => p.target.keyword === 'refurbished commercial espresso machine');
    expect(block).toBeTruthy();
    const rows = buildRows(next.audit!, next.proposals, next.decisions, next.ledger);
    const row = rows.find((r) => r.queryId === REFURB)!;
    expect(row.decision).toBe('exclude');
    expect(row.blockedReason).toBeNull();
    expect(row.citations.map((c) => c.kind)).toEqual(expect.arrayContaining(['fact', 'query', 'ad']));
    expect(pagesRequest('POST', `/api/proposals/${block!.id}/decision`, { action: 'approve' })).toMatchObject({ ok: true });
    expect(get('northwind-no').ledger).toHaveLength(1);
    const old = get('northwind');
    expect(old.ledger).toHaveLength(0);
    expect(old.decisions).toHaveLength(0);
  });

  it('allows only the two exact answers for the open question', () => {
    for (const bad of ['yes', 'No', 'Yes, we sell refurbished commercial espresso machines!', 'We sell refurbished units', '', NARROW_YES + ' and used']) {
      expect(answer(bad)).toMatchObject({ ok: false, status: 400 });
    }
    expect(store.data.size).toBe(0);
    expect(answer(`  ${NARROW_NO}  `)).toMatchObject({ ok: true, data: { turnId: 'northwind-no' } });
  });

  it('rejects wrong queries, turns, accounts, no clarification and repeat answers', () => {
    const post = (b: unknown) => pagesRequest('POST', '/api/audits', b);
    expect(post({ accountId: NW })).toMatchObject({ ok: false, status: 409 });
    expect(post({ accountId: 'real-account', clarification: { queryId: REFURB, answer: NARROW_YES, turnId: 'northwind' } })).toMatchObject({ ok: false, status: 404 });
    expect(post({ accountId: pagesAccountId('northpeak'), clarification: { queryId: REFURB, answer: NARROW_YES, turnId: 'northpeak' } })).toMatchObject({ ok: false, status: 404 });
    expect(post({ accountId: NW, clarification: { queryId: 'q_home_espresso_machine', answer: NARROW_YES, turnId: 'northwind' } })).toMatchObject({ ok: false, status: 409 });
    expect(post({ accountId: NW, clarification: { queryId: REFURB, answer: NARROW_YES, turnId: 'northwind-yes' } })).toMatchObject({ ok: false, status: 404 });
    expect(post({ accountId: NW, clarification: { queryId: REFURB, answer: NARROW_YES, turnId: 'northwind', extra: 1 } })).toMatchObject({ ok: false, status: 400 });
    expect(post({ accountId: NW, other: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(store.data.size).toBe(0);
    expect(answer(NARROW_YES)).toMatchObject({ ok: true });
    expect(answer(NARROW_NO)).toMatchObject({ ok: false, status: 409 });
    expect(pagesRequest('POST', '/api/audits', { accountId: NW })).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses decisions on the stale turn once a newer review exists', () => {
    const [stale] = pending(get('northwind'));
    answer(NARROW_YES);
    expect(pagesRequest('POST', `/api/proposals/${stale.id}/decision`, { action: 'approve' })).toMatchObject({ ok: false, status: 409 });
    expect(get('northwind').ledger).toHaveLength(0);
    const fresh = pending(get('northwind-yes')).find((p) => p.target.keyword === stale.target.keyword)!;
    expect(pagesRequest('POST', `/api/proposals/${fresh.id}/decision`, { action: 'approve' })).toMatchObject({ ok: true });
  });

  it('serves an unselected variant as a read-only preview without changing state', () => {
    const preview = get('northwind-no');
    expect(preview.readOnly).toBe(true);
    expect(preview.latestReviewId).toBeNull();
    const target = pending(preview)[0]!;
    expect(pagesRequest('POST', `/api/proposals/${target.id}/decision`, { action: 'approve' })).toMatchObject({ ok: false, status: 409 });
    expect(store.data.size).toBe(0);
    answer(NARROW_YES);
    const other = get('northwind-no');
    expect(other.readOnly).toBe(true);
    expect(other.latestReviewId).toBe('northwind-yes');
    expect(other.decisions).toHaveLength(0);
  });

  it('is deterministic apart from decision times', () => {
    answer(NARROW_NO);
    expect(get('northwind-no')).toEqual(get('northwind-no'));
    expect(JSON.stringify(get('northwind-yes').audit)).toBe(JSON.stringify(get('northwind-yes').audit));
  });
});

describe('pages sandbox: isolation and reset', () => {
  it('keeps stories independent in storage and state', () => {
    pagesRequest('POST', `/api/proposals/${pending(get('northwind'))[0]!.id}/decision`, { action: 'approve' });
    pagesRequest('POST', `/api/proposals/${pending(get('northpeak'))[0]!.id}/decision`, { action: 'reject' });
    answer(NARROW_YES);
    expect([...store.data.keys()].sort()).toEqual(['spot:pages-sandbox:v1:northpeak', 'spot:pages-sandbox:v1:northwind']);
    expect(get('northpeak').ledger).toHaveLength(0);
    expect(get('northpeak').decisions[0]!.action).toBe('reject');
    expect(get('coolbreeze').decisions).toHaveLength(0);
    expect(pagesRequest('POST', '/api/demo/sandbox', { story: 'northpeak' })).toMatchObject({ data: { turnId: 'northpeak' } });
  });

  it('reset clears only that story and returns its first turn', () => {
    pagesRequest('POST', `/api/proposals/${pending(get('northwind'))[0]!.id}/decision`, { action: 'approve' });
    pagesRequest('POST', `/api/proposals/${pending(get('northpeak'))[0]!.id}/decision`, { action: 'approve' });
    answer(NARROW_NO);
    expect(resetPagesStory(NW)).toBe('northwind');
    expect(get('northwind').ledger).toHaveLength(0);
    expect(get('northwind').readOnly).toBe(false);
    expect(pagesRequest('POST', '/api/demo/sandbox', { story: 'northwind' })).toMatchObject({ data: { turnId: 'northwind' } });
    expect(get('northpeak').ledger).toHaveLength(1);
    expect(resetPagesStory(pagesAccountId('northpeak'))).toBe('northpeak');
    expect(get('northpeak').ledger).toHaveLength(0);
    expect(pending(get('northwind'))).toHaveLength(4);
  });

  it('reset with an unknown account clears nothing', () => {
    answer(NARROW_YES);
    expect(resetPagesStory('someone-else')).toBe('northwind');
    expect(resetPagesStory('northwind')).toBe('northwind');
    expect(get('northwind').latestReviewId).toBe('northwind-yes');
  });
});

describe('pages sandbox: storage failures', () => {
  it('ignores corrupt, forged or oversized saved data', () => {
    const key = 'spot:pages-sandbox:v1:northwind';
    const forged = [
      'not json',
      '{"answer":"maybe","decisions":{}}',
      '{"answer":null,"decisions":{"q_commercial_espresso_machine":{"action":"approve","note":null,"at":"2026-12-16T00:00:00Z","turnId":"northwind"}}}',
      '{"answer":null,"decisions":{"q_home_espresso_machine":{"action":"approve","note":null,"at":"2026-12-16T00:00:00Z","turnId":"northwind-no"}}}',
      '{"answer":null,"decisions":{"q_home_espresso_machine":{"action":"edit","note":null,"at":"2026-12-16T00:00:00Z","turnId":"northwind"}}}',
      '{"answer":null,"decisions":{"q_home_espresso_machine":{"action":"approve","note":null,"at":"nope","turnId":"northwind"}}}',
      '{"answer":null,"decisions":{},"extra":1}',
      '[]',
      'null',
    ];
    for (const raw of forged) {
      store.setItem(key, raw);
      const p = get('northwind');
      expect(p.readOnly).toBe(false);
      expect(p.ledger).toHaveLength(0);
      expect(pending(p)).toHaveLength(4);
    }
    store.setItem('spot:pages-sandbox:v1:northpeak', '{"answer":"yes","decisions":{}}');
    expect(get('northpeak').readOnly).toBe(false);
  });

  it('works in memory when storage is missing or throws, and reset still clears', () => {
    const throwing = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    vi.stubGlobal('localStorage', throwing);
    const [first] = pending(get('northwind'));
    expect(pagesRequest('POST', `/api/proposals/${first.id}/decision`, { action: 'approve' })).toMatchObject({ ok: true });
    expect(get('northwind').ledger).toHaveLength(1);
    expect(answer(NARROW_YES)).toMatchObject({ ok: true });
    expect(get('northwind-yes').ledger).toHaveLength(1);
    expect(resetPagesStory(NW)).toBe('northwind');
    expect(get('northwind').ledger).toHaveLength(0);
    expect(get('northwind').readOnly).toBe(false);

    vi.unstubAllGlobals();
    expect(pagesRequest('POST', '/api/proposals/' + first.id + '/decision', { action: 'reject' })).toMatchObject({ ok: true });
    expect(get('northwind').decisions[0]!.action).toBe('reject');
    resetPagesStory(NW);
  });

  it('a throwing getter for localStorage does not escape', () => {
    vi.unstubAllGlobals();
    const spy = vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(pagesRequest('GET', '/api/turns/northpeak')).toMatchObject({ ok: true });
    spy.mockRestore();
  });
});
