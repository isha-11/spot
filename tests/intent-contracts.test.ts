import { describe, expect, it } from 'vitest';
import {
  checkFindings,
  FindingSchema,
  IntentCaseSchema,
  IntentInputSchema,
  type IntentCase,
} from '../lib/intent/contracts';

function base(): IntentCase {
  return {
    id: 'c1',
    category: 'context',
    pairId: 'p1',
    input: {
      business: { id: 'b', version: 1, name: 'Acme', salesCycleDays: 30, facts: [{ id: 'f1', text: 'We sell X' }] },
      asOf: '2026-01-31',
      queries: [
        { id: 'q1', text: 'x', adGroupId: 'g', adId: 'a1', clicks: 3, costCents: 300, qualifiedLeads: 0, daysObserved: 7 },
        { id: 'q2', text: 'y', adGroupId: 'g', adId: 'a1', clicks: 1, costCents: 100, qualifiedLeads: 1, daysObserved: 7 },
      ],
      ads: [{ id: 'a1', headline: 'h', description: 'd', pageId: 'pg1' }],
      pages: [{ id: 'pg1', title: 't', body: 'b' }],
    },
    expected: [
      { queryId: 'q1', decision: 'exclude', why: 'w' },
      { queryId: 'q2', decision: 'keep', why: 'w' },
    ],
  };
}
const bad = (mut: (c: any) => void) => {
  const c: any = structuredClone(base());
  mut(c);
  return IntentCaseSchema.safeParse(c).success;
};

describe('IntentCaseSchema', () => {
  it('accepts a valid case, pairId optional', () => {
    expect(IntentCaseSchema.safeParse(base()).success).toBe(true);
    expect(bad((c) => delete c.pairId)).toBe(true);
  });
  it('rejects unknown keys at every level', () => {
    expect(bad((c) => (c.extra = 1))).toBe(false);
    expect(bad((c) => (c.input.queries[0].extra = 1))).toBe(false);
    expect(bad((c) => (c.input.business.extra = 1))).toBe(false);
    expect(bad((c) => (c.expected[0].extra = 1))).toBe(false);
  });
  it('rejects bad category, decision and date', () => {
    expect(bad((c) => (c.category = 'x'))).toBe(false);
    expect(bad((c) => (c.expected[0].decision = 'pause'))).toBe(false);
    expect(bad((c) => (c.input.asOf = '2026-02-30'))).toBe(false);
    expect(bad((c) => (c.input.asOf = '2026-1-3'))).toBe(false);
  });
  it('rejects duplicate ids and dangling references', () => {
    expect(bad((c) => (c.input.queries[1].id = 'q1'))).toBe(false);
    expect(bad((c) => c.input.business.facts.push({ id: 'f1', text: 'z' }))).toBe(false);
    expect(bad((c) => (c.input.queries[0].adId = 'nope'))).toBe(false);
    expect(bad((c) => (c.input.ads[0].pageId = 'nope'))).toBe(false);
  });
  it('requires exact, complete, unique expected coverage', () => {
    expect(bad((c) => c.expected.pop())).toBe(false);
    expect(bad((c) => (c.expected[1].queryId = 'q1'))).toBe(false);
    expect(bad((c) => (c.expected[1].queryId = 'zz'))).toBe(false);
  });
  it('rejects non-integer or negative numbers', () => {
    expect(bad((c) => (c.input.queries[0].clicks = -1))).toBe(false);
    expect(bad((c) => (c.input.queries[0].costCents = 1.5))).toBe(false);
  });
});

describe('IntentInputSchema', () => {
  it('rejects answer labels in model inputs', () => {
    const c: any = base();
    expect(IntentInputSchema.safeParse(c.input).success).toBe(true);
    expect(IntentInputSchema.safeParse({ ...c.input, expected: c.expected }).success).toBe(false);
  });
});

describe('FindingSchema', () => {
  const f = { queryId: 'q1', decision: 'keep', reason: 'r', factIds: ['f1'] };
  it('requires question for investigate only', () => {
    expect(FindingSchema.safeParse(f).success).toBe(true);
    expect(FindingSchema.safeParse({ ...f, decision: 'investigate' }).success).toBe(false);
    expect(FindingSchema.safeParse({ ...f, decision: 'investigate', question: 'Q?' }).success).toBe(true);
  });
  it('rejects unknown keys such as numeric claims', () => {
    expect(FindingSchema.safeParse({ ...f, wastedCents: 5 }).success).toBe(false);
  });
  it('checkFindings validates citations and coverage', () => {
    const { input } = base();
    const ok = [f as any, { ...f, queryId: 'q2', factIds: ['a1', 'pg1', 'q2'] }];
    expect(checkFindings(input, ok)).toEqual([]);
    expect(checkFindings(input, [f as any]).join()).toMatch(/missing finding q2/);
    expect(checkFindings(input, [...ok, { ...f, factIds: ['zz'] } as any]).join()).toMatch(/duplicate|unknown citation/);
  });
});
