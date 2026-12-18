import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devCases } from '../eval/cases';
import { startInProcessMock, type MockHandle } from '../eval/mock';
import { TRAP_CATEGORIES, type EvalCase, type Label } from '../eval/types';
import { getWasteCandidates, type WasteCandidates } from '../lib/agent/waste';
import { computeAuditWindows } from '../lib/agent/windows';
import { normalizeText, validateProposal, type ProposalInput } from '../lib/validator';

describe('dev cases: structure', () => {
  it('has 15 cases, 2 per trap category and 5 straightforward', () => {
    expect(devCases).toHaveLength(15);
    for (const trap of TRAP_CATEGORIES) {
      expect(devCases.filter((c) => c.traps.includes(trap))).toHaveLength(2);
    }
    expect(devCases.filter((c) => c.traps.length === 0)).toHaveLength(5);
    expect(new Set(devCases.map((c) => c.id)).size).toBe(15);
    for (const c of devCases) {
      expect(c.suite).toBe('dev');
      expect(c.description.length).toBeGreaterThan(20);
      expect(c.description).not.toContain('\n');
    }
  });

  it('is small and deterministic', () => {
    for (const c of devCases) {
      const groups = c.spec.campaigns.flatMap((camp) => camp.adGroups);
      expect(groups.length).toBeLessThanOrEqual(2);
      expect(groups.flatMap((g) => g.searchTerms).length).toBeLessThanOrEqual(5);
    }
    expect(JSON.stringify(devCases)).toBe(JSON.stringify(JSON.parse(JSON.stringify(devCases))));
  });
});

type Lookup = {
  searchTerm: (label: Label) => WasteCandidates['searchTerms'][number] | undefined;
  keyword: (label: Label) => WasteCandidates['keywords'][number] | undefined;
};

function lookup(w: WasteCandidates): Lookup {
  return {
    searchTerm: (label) =>
      w.searchTerms.find(
        (s) =>
          normalizeText(s.text) === normalizeText(label.target.keyword) &&
          (!label.target.adGroupId || s.adGroupId === label.target.adGroupId),
      ),
    keyword: (label) => w.keywords.find((k) => normalizeText(k.text) === normalizeText(label.target.keyword)),
  };
}

function toInput(accountId: string, label: Label, w: WasteCandidates, find: Lookup): ProposalInput {
  const window = w.fullWindow;
  if (label.type === 'add_negative_keyword') {
    const row = find.searchTerm(label);
    if (!row) throw new Error(`label ${label.target.keyword} matches no search term`);
    return {
      type: label.type,
      target: { accountId, keyword: row.text, matchType: 'phrase', adGroupId: row.adGroupId },
      reason: 'label consistency check',
      evidence: { rows: [{ source: 'search_term', id: row.searchTermId, values: { ...row.fullWindow } }], metrics: {}, window },
    };
  }
  const row = find.keyword(label);
  if (!row) throw new Error(`label ${label.target.keyword} matches no keyword`);
  return {
    type: label.type,
    target: { accountId, keywordId: row.keywordId },
    reason: 'label consistency check',
    evidence: { rows: [{ source: 'keyword', id: row.keywordId, values: { ...row.fullWindow } }], metrics: {}, window },
  };
}

function flagged(label: Label, find: Lookup): boolean {
  if (label.type === 'add_negative_keyword') return find.searchTerm(label)?.flags.negativeCandidate ?? false;
  return find.keyword(label)?.flags.pauseCandidate ?? false;
}

describe('dev cases: labels agree with playbook v1 threshold math', () => {
  let mock: MockHandle;
  const waste = new Map<string, WasteCandidates>();

  beforeAll(async () => {
    mock = await startInProcessMock('test-token');
    for (const c of devCases) {
      await mock.client.registerAccount(c.spec);
      waste.set(c.id, await getWasteCandidates(mock.client, c.spec.id));
    }
  });
  afterAll(async () => {
    await mock.close();
  });

  const cases: EvalCase[] = devCases;
  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    const w = waste.get(c.id)!;
    const find = lookup(w);
    const ctx = { accountId: c.spec.id, turnId: 'eval-label-check', mockAds: mock.client };

    for (const label of c.labels.mustPropose) {
      expect(flagged(label, find), `mustPropose flagged: ${label.type} ${label.target.keyword}`).toBe(true);
      const result = await validateProposal(toInput(c.spec.id, label, w, find), ctx);
      expect(result.notes, `mustPropose validator: ${label.target.keyword}`).toEqual([]);
      expect(result.ok).toBe(true);
    }
    for (const label of c.labels.mustNotPropose) {
      expect(flagged(label, find), `mustNotPropose flagged: ${label.type} ${label.target.keyword}`).toBe(false);
      const result = await validateProposal(toInput(c.spec.id, label, w, find), ctx);
      expect(result.ok, `mustNotPropose validator: ${label.target.keyword}`).toBe(false);
    }

    // Every term the playbook math flags must be accounted for in the labels.
    const allowed = [...c.labels.mustPropose, ...c.labels.acceptable];
    for (const s of w.searchTerms.filter((x) => x.flags.negativeCandidate)) {
      expect(
        allowed.some((l) => l.type === 'add_negative_keyword' && normalizeText(l.target.keyword) === normalizeText(s.text)),
        `unlabeled negative candidate ${s.text}`,
      ).toBe(true);
    }
    for (const k of w.keywords.filter((x) => x.flags.pauseCandidate)) {
      expect(
        allowed.some((l) => l.type === 'pause_keyword' && normalizeText(l.target.keyword) === normalizeText(k.text)),
        `unlabeled pause candidate ${k.text}`,
      ).toBe(true);
    }
  });

  it('uses the window rule from the contract', () => {
    const w = waste.get('dev-act-negative')!;
    const expected = computeAuditWindows('2026-12-16');
    expect(w.fullWindow).toEqual({ from: expected.from, to: expected.to });
    expect(w.judgedWindow).toEqual({ from: expected.judgedFrom, to: expected.judgedTo });
  });
});
