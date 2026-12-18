import { describe, expect, it } from 'vitest';
import {
  isExecutableAdGroupNegative,
  matchesNegative,
  simulateNegatives,
  type Negative,
  type QueryRow,
} from '../lib/intent/matching';

const q = (id: string, text: string, o: Partial<QueryRow> = {}): QueryRow => ({
  id, text, adGroupId: 'ag1', campaignId: 'c1', costCents: 100, qualifiedLeads: 0, ...o,
});
const n = (text: string, matchType: Negative['matchType'], o: Partial<Negative> = {}): Negative => ({
  text, matchType, scope: 'adGroup', scopeId: 'ag1', ...o,
});

describe('matchesNegative (documented Google semantics, approximated)', () => {
  const cases: Array<[string, boolean, boolean, boolean]> = [
    // query, broad, phrase, exact for "running shoes"
    ['blue tennis shoes', false, false, false],
    ['running shoe', false, false, false],
    ['blue running shoes', true, true, false],
    ['shoes running', true, false, false],
    ['running shoes', true, true, true],
  ];
  it.each(cases)('%s', (text, broad, phrase, exact) => {
    expect(matchesNegative(q('x', text), n('running shoes', 'broad'))).toBe(broad);
    expect(matchesNegative(q('x', text), n('running shoes', 'phrase'))).toBe(phrase);
    expect(matchesNegative(q('x', text), n('running shoes', 'exact'))).toBe(exact);
  });

  it('ignores casing and extra whitespace', () => {
    expect(matchesNegative(q('x', '  Running   SHOES '), n('running shoes', 'exact'))).toBe(true);
  });
  it('ignores periods and punctuation in the query', () => {
    expect(matchesNegative(q('x', 'fifth ave.'), n('Fifth Ave', 'exact'))).toBe(true);
    expect(matchesNegative(q('x', 'running, shoes!'), n('running shoes', 'exact'))).toBe(true);
  });
  it('does not expand plurals or close variants', () => {
    expect(matchesNegative(q('x', 'red flower'), n('flowers', 'broad'))).toBe(false);
    expect(matchesNegative(q('x', 'red flowers'), n('flowers', 'broad'))).toBe(true);
  });
  it('treats & and accents as significant', () => {
    expect(matchesNegative(q('x', 'socks and shoes'), n('socks & shoes', 'exact'))).toBe(false);
    expect(matchesNegative(q('x', 'sidewalk cafe'), n('sidewalk café', 'exact'))).toBe(false);
    expect(matchesNegative(q('x', 'sidewalk café'), n('sidewalk café', 'exact'))).toBe(true);
  });
  it('drops -term and site: operators from the negative', () => {
    expect(matchesNegative(q('x', 'dark bar'), n('dark -chocolate', 'exact'))).toBe(false);
    expect(matchesNegative(q('x', 'dark'), n('dark -chocolate', 'exact'))).toBe(true);
    expect(matchesNegative(q('x', 'dark chocolate'), n('site:www.example.com dark chocolate', 'exact'))).toBe(true);
  });
  it('only considers the first 16 query words', () => {
    const w = Array.from({ length: 15 }, (_, i) => `w${i}`);
    expect(matchesNegative(q('x', [...w, 'discount'].join(' ')), n('discount', 'broad'))).toBe(true);
    expect(matchesNegative(q('x', [...w, 'a', 'discount'].join(' ')), n('discount', 'broad'))).toBe(false);
  });
  it('invalid or empty inputs match nothing', () => {
    expect(matchesNegative(q('x', 'anything'), n('', 'broad'))).toBe(false);
    expect(matchesNegative(q('x', 'anything'), n('   ', 'phrase'))).toBe(false);
    expect(matchesNegative(q('x', 'a b'), n('a, b', 'broad'))).toBe(false);
    expect(matchesNegative(q('x', ''), n('a', 'broad'))).toBe(false);
    expect(matchesNegative(q('x', 'a'), n('a', 'broad', { scopeId: '' }))).toBe(false);
    expect(matchesNegative(q('x', 'a'), n('a', 'weird' as never))).toBe(false);
    expect(matchesNegative(q('x', 'a'), { text: undefined } as never)).toBe(false);
  });
  it('respects scope', () => {
    const row = q('x', 'free', { adGroupId: 'ag1', campaignId: 'c1' });
    expect(matchesNegative(row, n('free', 'exact', { scope: 'adGroup', scopeId: 'ag2' }))).toBe(false);
    expect(matchesNegative(row, n('free', 'exact', { scope: 'campaign', scopeId: 'c1' }))).toBe(true);
    expect(matchesNegative(row, n('free', 'exact', { scope: 'campaign', scopeId: 'ag1' }))).toBe(false);
  });
});

describe('simulateNegatives', () => {
  it('counts unique affected rows once despite overlapping proposals', () => {
    const rows = [q('a', 'free plumber', { costCents: 500 }), q('b', 'plumber', { costCents: 200 })];
    const r = simulateNegatives(rows, [n('free', 'broad'), n('free plumber', 'exact'), n('free', 'broad')]);
    expect(r).toEqual({ affectedIds: ['a'], alreadyBlockedIds: [], costCents: 500, qualifiedLeads: 0 });
  });
  it('dedupes duplicate rows by id', () => {
    const r = simulateNegatives([q('a', 'free', { costCents: 5 }), q('a', 'free', { costCents: 5 })], [n('free', 'exact')]);
    expect(r.affectedIds).toEqual(['a']);
    expect(r.costCents).toBe(5);
  });
  it('excludes rows already blocked from incremental totals', () => {
    const rows = [q('a', 'free x', { costCents: 10 }), q('b', 'free y', { costCents: 20 })];
    const r = simulateNegatives(rows, [n('free', 'broad')], [n('free x', 'exact')]);
    expect(r.alreadyBlockedIds).toEqual(['a']);
    expect(r.affectedIds).toEqual(['b']);
    expect(r.costCents).toBe(20);
  });
  it('existing negatives in other scopes do not block', () => {
    const r = simulateNegatives([q('a', 'free')], [n('free', 'exact')], [n('free', 'exact', { scopeId: 'ag9' })]);
    expect(r.affectedIds).toEqual(['a']);
  });
  it('surfaces valuable collateral via qualifiedLeads', () => {
    const rows = [q('bad', 'free plumber', { costCents: 300 }), q('good', 'free estimate plumber', { costCents: 400, qualifiedLeads: 3 })];
    const r = simulateNegatives(rows, [n('free', 'broad')]);
    expect(r.affectedIds).toEqual(['bad', 'good']);
    expect(r.qualifiedLeads).toBe(3);
    const exact = simulateNegatives(rows, [n('free plumber', 'exact')]);
    expect(exact.qualifiedLeads).toBe(0);
    expect(exact.affectedIds).toEqual(['bad']);
  });
  it('handles empty inputs and bad numbers', () => {
    expect(simulateNegatives([], [])).toEqual({ affectedIds: [], alreadyBlockedIds: [], costCents: 0, qualifiedLeads: 0 });
    const r = simulateNegatives([q('a', 'x', { costCents: NaN, qualifiedLeads: -2 })], [n('x', 'exact')]);
    expect(r.affectedIds).toEqual(['a']);
    expect(r.costCents).toBe(0);
    expect(r.qualifiedLeads).toBe(0);
  });
});

describe('isExecutableAdGroupNegative', () => {
  it('allows only valid ad-group exact negatives', () => {
    expect(isExecutableAdGroupNegative(n('free', 'exact'))).toBe(true);
    expect(isExecutableAdGroupNegative(n('free', 'phrase'))).toBe(false);
    expect(isExecutableAdGroupNegative(n('free', 'broad'))).toBe(false);
    expect(isExecutableAdGroupNegative(n('free', 'exact', { scope: 'campaign', scopeId: 'c1' }))).toBe(false);
    expect(isExecutableAdGroupNegative(n('', 'exact'))).toBe(false);
    expect(isExecutableAdGroupNegative(n('a,b', 'exact'))).toBe(false);
  });
});
