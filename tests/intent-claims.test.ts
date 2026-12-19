import { describe, expect, it } from 'vitest';
import type { Finding, IntentInput } from '../lib/intent/contracts';
import { claimIssue } from '../lib/intent/claims';

const input = (): IntentInput => ({
  business: {
    id: 'b', version: 1, name: 'Acme', salesCycleDays: 14,
    facts: [
      { id: 'f1', text: 'We serve B2B clients with 24/7 support and repair 40 gallon water heaters.' },
      { id: 'f2', text: 'We sell the iPhone 15 case and offer a 30 day trial.' },
      { id: 'f3', text: 'Uncited note: 12 clicks per week and 99 leads happen elsewhere. Rated 5 stars.' },
    ],
  },
  asOf: '2026-01-10',
  queries: [
    { id: 'q1', text: 'iphone 15 case', adGroupId: 'g', adId: 'a1', clicks: 7, costCents: 350, qualifiedLeads: 0, daysObserved: 21 },
    { id: 'q2', text: 'save the date cards', adGroupId: 'g', adId: 'a1', clicks: 3, costCents: 1250, qualifiedLeads: 2, daysObserved: 7 },
    { id: 'q3', text: 'save money on plumbing', adGroupId: 'g', adId: 'a1', clicks: 1, costCents: 100, qualifiedLeads: 0, daysObserved: 3 },
  ],
  ads: [{ id: 'a1', headline: 'Cases', description: '', pageId: 'p1' }],
  pages: [{ id: 'p1', title: 'Shop', body: 'Free shipping on 500 orders. 77 clicks recorded.' }],
});

const f = (queryId: string, reason: string, o: Partial<Finding> = {}): Finding => ({
  queryId, decision: 'keep', reason, factIds: [queryId, 'f1', 'f2'], ...o,
});
const issue = (queryId: string, reason: string, o: Partial<Finding> = {}) => claimIssue(input(), f(queryId, reason, o));

describe('claimIssue accepts', () => {
  it.each([
    ['q1', 'The searcher wants a phone case.'],
    ['q1', 'Serves B2B and B2C buyers.'],
    ['q1', 'Offers 24/7 support.'],
    ['q1', 'We repair 40 gallon water heaters.'],
    ['q1', 'The iPhone 15 case matches the product line.'],
    ['q1', 'Only 7 clicks so far, with no qualified leads.'],
    ['q1', 'Spent $3.50 over 21 days.'],
    ['q1', 'Spent 350 cents over 3 weeks.'],
    ['q2', 'Searcher wants to save the date, which fits.'],
    ['q2', 'Two qualified leads from 3 clicks.'],
    ['q1', 'Is the 30 day trial still offered?'],
  ])('%s: %s', (q, reason) => {
    expect(issue(q, reason)).toBeNull();
  });
  it('accepts question text with literal ids', () => {
    expect(issue('q1', 'ok', { decision: 'investigate', question: 'Do you serve B2B customers?' })).toBeNull();
  });
});

describe('claimIssue rejects', () => {
  it.each([
    ['wrong clicks', 'q1', '9 clicks so far.'],
    ['swapped click/lead', 'q1', '7 qualified leads came in.'],
    ['leads asserted as zero when nonzero', 'q2', 'No qualified leads came in.'],
    ['cents read as dollars', 'q1', 'Spent 350 dollars.'],
    ['dollars read as cents', 'q1', 'Spent $350.'],
    ['wrong days', 'q1', 'Over 14 days of data.'],
    ['bare amount after money word', 'q1', 'Spent 350 here.'],
    ['percentage', 'q1', 'Wasted 40% of spend.'],
    ['percent word', 'q1', 'About 40 percent of clicks.'],
    ['ungrounded number', 'q1', 'We repair 50 gallon water heaters.'],
    ['number only elsewhere in uncited evidence', 'q1', 'Gets 99 qualified leads.'],
    ['page text cannot launder clicks', 'q1', '77 clicks recorded.'],
    ['uncited fact number as bare', 'q1', 'Rated 5 stars.'],
    ['right number, wrong neighbour', 'q1', 'The iPhone 40 case matches.'],
    ['ungrounded identifier', 'q1', 'Fits the XJ900 line.'],
    ['savings promise', 'q1', 'Excluding this will save money.'],
    ['forecast without sav word', 'q1', 'Blocking it will cut wasted spend.'],
    ['guarantee', 'q1', 'Guaranteed to help.'],
    ['impressions', 'q1', '1000 impressions.'],
    ['vague multiple', 'q1', 'Double the clicks of others.'],
    ['non-ascii digits', 'q1', 'About ٣ clicks.'],
    ['spelled-out wrong count', 'q1', 'Three clicks so far.'],
    ['sav in unrelated context', 'q1', 'Searcher wants to save files.'],
    ['sav with promise on query word', 'q3', 'Excluding this will save money for you.'],
    ['per-click cost not supported', 'q1', 'Costs $0.50 per click.'],
  ])('%s', (_n, q, reason) => {
    const r = issue(q, reason);
    expect(r).toMatch(/^reason: /);
  });
  it('reports question problems', () => {
    expect(issue('q1', 'fine', { decision: 'investigate', question: 'Did 12 leads arrive?' })).toMatch(/^question: /);
  });
  it('rejects metric assertions for an unknown query', () => {
    expect(claimIssue(input(), f('nope', '3 clicks'))).not.toBeNull();
  });
});

describe('claimIssue generic counterexamples', () => {
  it('does not let a matching number in a different unit launder a claim', () => {
    // page says "500 orders"; reason says 500 clicks / 500 cents
    expect(claimIssue(input(), f('q1', '500 clicks arrived.', { factIds: ['q1', 'p1'] }))).not.toBeNull();
    expect(claimIssue(input(), f('q1', 'Free shipping on 500 orders.', { factIds: ['q1', 'p1'] }))).toBeNull();
    expect(claimIssue(input(), f('q1', 'Free shipping on 500 orders.', { factIds: ['q1'] }))).not.toBeNull();
  });
  it('requires 24/7 and B2B-style identifiers to be cited when not literal', () => {
    expect(claimIssue(input(), f('q2', 'Open 24/7 for cards.', { factIds: ['q2'] }))).not.toBeNull();
    expect(claimIssue(input(), f('q2', 'Open 24/7 for cards.', { factIds: ['q2', 'f1'] }))).toBeNull();
    expect(claimIssue(input(), f('q2', 'Open 24/7 for cards.', { factIds: ['q2', 'f3'] }))).not.toBeNull();
  });
  it('allows harmless text without numbers', () => {
    expect(issue('q3', 'Searcher seems to be bargain hunting, not a plumbing client.')).toBeNull();
  });
  it('allows quoted sav word from query when no promise is made', () => {
    expect(claimIssue(input(), f('q3', 'The query asks to save money, which is unrelated.'))).toBeNull();
  });
});
