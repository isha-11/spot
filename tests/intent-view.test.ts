import { describe, expect, it } from 'vitest';
import type { LedgerEntry, Proposal } from '../lib/types';
import type { AuditView } from '../lib/intent/web';
import { ALREADY_BLOCKED_REASON, buildRows, canDecide, groupRows, outcomeView, simulatePhrase, type IntentAudit } from '../components/intent-view';

const audit: IntentAudit = {
  input: {
    business: { id: 'biz', version: 1, name: 'Acme Plumbing', salesCycleDays: 14, facts: [{ id: 'f1', text: 'We do not do DIY' }] },
    asOf: '2026-01-01',
    queries: [
      { id: 'q1', text: 'free plumbing', adGroupId: 'g1', adId: 'a1', clicks: 10, costCents: 5000, qualifiedLeads: 0, daysObserved: 30 },
      { id: 'q2', text: 'plumbing free quote', adGroupId: 'g1', adId: 'a1', clicks: 4, costCents: 2000, qualifiedLeads: 2, daysObserved: 30 },
      { id: 'q3', text: 'emergency plumber', adGroupId: 'g2', adId: 'a1', clicks: 4, costCents: 900, qualifiedLeads: 1, daysObserved: 30 },
    ],
    ads: [{ id: 'a1', headline: 'Plumbers', description: 'Fast', pageId: 'p1' }],
    pages: [{ id: 'p1', title: 'Home', body: '' }],
  },
  findings: [
    { queryId: 'q1', decision: 'exclude', reason: 'freebie hunters', factIds: ['f1', 'q1', 'a1', 'p1', 'zzz'] },
    { queryId: 'q3', decision: 'keep', reason: 'buyers', factIds: [] },
  ],
  blocked: [{ queryId: 'q3', reason: 'unsafe' }],
  existing: [],
};

const proposal = (state: Proposal['state'], keyword = 'free plumbing', adGroupId = 'g1'): Proposal =>
  ({ id: 'p', state, validatorNotes: [], target: { accountId: 'a', keyword, adGroupId } }) as unknown as Proposal;
const ledger = (outcome: LedgerEntry['outcome']) => ({ proposalId: 'p', outcome, error: null }) as unknown as LedgerEntry;

describe('intent view', () => {
  it('exposes the referenced ad and page ids so cited ones are not shown twice', () => {
    const [row] = buildRows(audit, [], [], []);
    expect(row.adId).toBe('a1');
    expect(row.pageId).toBe('p1');
    expect(row.citations.map((c) => c.id)).toEqual(expect.arrayContaining([row.adId, row.pageId]));
  });

  it('groups by decision and leaves unreviewed rows visible', () => {
    const groups = groupRows(buildRows(audit, [], [], []));
    expect(groups.map((g) => g.decision)).toEqual(['exclude', 'keep', 'unreviewed']);
  });

  it('resolves citations including unknown ids', () => {
    const [row] = buildRows(audit, [], [], []);
    expect(row.citations.map((c) => c.kind)).toEqual(['fact', 'query', 'ad', 'page', 'unknown']);
  });

  it('associates proposals by exact text and ad group only', () => {
    const rows = buildRows(audit, [proposal('awaiting_approval', 'free plumbing', 'g2')], [], []);
    expect(rows[0].proposal).toBeNull();
    const ok = buildRows(audit, [proposal('awaiting_approval')], [], []);
    expect(ok[0].proposal?.id).toBe('p');
    expect(ok[1].proposal).toBeNull();
  });

  it('never presents partial as success', () => {
    const v = outcomeView(proposal('partially_applied'), ledger('partially_applied'))!;
    expect(v.tone).toBe('warn');
    expect(v.label).toMatch(/not a success/);
    expect(outcomeView(proposal('confirmed'), null)!.tone).not.toBe('ok');
    expect(outcomeView(proposal('approved'), ledger('pending'))!.label).toMatch(/not yet confirmed/);
    expect(outcomeView(proposal('approved'), ledger('confirmed'))!.tone).toBe('ok');
  });

  it('disables mutations when read only or blocked', () => {
    const row = buildRows(audit, [proposal('awaiting_approval')], [], [])[0];
    expect(canDecide(row, false)).toBe(true);
    expect(canDecide(row, true)).toBe(false);
    expect(canDecide({ ...row, blockedReason: 'x' }, false)).toBe(false);
    expect(canDecide({ ...row, proposal: proposal('approved') }, false)).toBe(false);
  });

  it('simulates phrase vs exact with collateral', () => {
    const phrase = simulatePhrase(audit, 'free', 'phrase');
    expect(phrase.result.affectedIds).toEqual(['q1', 'q2']);
    expect(phrase.result.costCents).toBe(7000);
    expect(phrase.collateral.map((c) => c.id)).toEqual(['q2']);
    const exact = simulatePhrase(audit, 'free plumbing', 'exact');
    expect(exact.result.affectedIds).toEqual(['q1']);
    expect(exact.collateral).toEqual([]);
    expect(simulatePhrase(audit, '  ', 'phrase').result.affectedIds).toEqual([]);
  });

  it('handles queued audits with null findings', () => {
    const rows = buildRows({ ...audit, findings: null, blocked: [] }, [], [], []);
    expect(rows.every((r) => r.decision === null && r.citations.length === 0)).toBe(true);
    expect(groupRows(rows).map((g) => g.decision)).toEqual(['unreviewed']);
  });

  it('accepts the actual queued API shape (findings, blocked and existing nullable)', () => {
    const queued: AuditView = { input: audit.input, findings: null, blocked: null, existing: [] };
    const a: IntentAudit = queued;
    const rows = buildRows(a, [], [], []);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.blockedReason === null)).toBe(true);
    expect(groupRows(rows).map((g) => g.decision)).toEqual(['unreviewed']);
    expect(simulatePhrase({ ...a, existing: null }, 'free', 'phrase').result.affectedIds).toEqual(['q1', 'q2']);
  });

  it('keeps blocked reasons when findings exist but blocked is empty or null', () => {
    expect(buildRows({ ...audit, blocked: null }, [], [], [])[2].blockedReason).toBeNull();
    expect(buildRows(audit, [], [], [])[2].blockedReason).toBe('unsafe');
  });

  it('uses plain group labels with a consequence for each', () => {
    const groups = groupRows(buildRows(audit, [], [], []));
    expect(groups.map((g) => g.short)).toEqual(['Block', 'Keep', 'Not reviewed']);
    expect(groups.every((g) => g.consequence.length > 0)).toBe(true);
  });

  it('separates already-blocked investigate rows without touching real questions', () => {
    const inv = (id: string, blockedReason: string | null) => ({ ...buildRows(audit, [], [], [])[0], queryId: id, decision: 'investigate' as const, question: 'Q?', blockedReason });
    const rows = [inv('a', ALREADY_BLOCKED_REASON), inv('b', ALREADY_BLOCKED_REASON), inv('c', ALREADY_BLOCKED_REASON), inv('d', null), inv('e', 'unsafe')];
    const groups = groupRows(rows);
    expect(groups.map((g) => [g.decision, g.rows.length])).toEqual([['investigate', 2], ['already_blocked', 3]]);
    expect(groups[1].title).toBe('Already blocked');
    expect(groups[1].rows.map((r) => r.queryId)).toEqual(['a', 'b', 'c']);
  });
});
