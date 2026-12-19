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

describe('claimIssue cited source ids', () => {
  const cited = ['q1', 'f1', 'a1', 'p1'];
  const ok = (reason: string, factIds = cited) => claimIssue(input(), f('q1', reason, { factIds }));
  it('allows exact references, including possessive, to real cited ids', () => {
    expect(ok('Business fact f1’s B2B wording matches ad a1 and page p1.')).toBeNull();
    expect(ok("Fact F1's text and ad a1's headline fit page p1's offer.")).toBeNull();
  });
  it('rejects unknown, uncited and partial ids', () => {
    expect(ok('Fact f9 covers it.')).not.toBeNull();
    expect(ok('Fact f2 covers it.')).not.toBeNull();
    expect(ok('Page p1 covers it.', ['q1', 'f1'])).not.toBeNull();
    expect(ok('Fact f1x covers it.')).not.toBeNull();
    expect(ok('Fact f1-2 covers it.')).not.toBeNull();
  });
  it('does not let an id launder numbers or metrics', () => {
    expect(ok('Fact f1 shows 9 clicks.')).not.toBeNull();
    expect(ok('Fact f1 shows 1 clicks.')).not.toBeNull();
    expect(ok('Ad a1 got 500 clicks.')).not.toBeNull();
  });
  it('does not treat numeric-only ids as references', () => {
    const inp = input();
    inp.business.facts.push({ id: '77', text: 'Plain note.' });
    expect(claimIssue(inp, f('q1', 'Note 77 applies.', { factIds: ['q1', '77'] }))).not.toBeNull();
  });
});

describe('claimIssue sales cycle', () => {
  it('grounds cycle durations in salesCycleDays when stated as the cycle', () => {
    expect(issue('q1', '21 days observed exceeds the 14-day sales cycle.')).toBeNull();
    expect(issue('q1', 'The sales cycle is 14 days.')).toBeNull();
    expect(issue('q1', 'A 2 week sales cycle is typical.')).toBeNull();
    expect(issue('q3', '3 days observed is well under the 14-day sales cycle.')).toBeNull();
  });
  it('keeps cycle and observed durations apart', () => {
    expect(issue('q1', 'The 21-day sales cycle is long.')).toMatch(/^reason: /);
    expect(issue('q1', 'A sales cycle of 21 days applies.')).toMatch(/^reason: /);
    expect(issue('q1', 'A 3 week sales cycle applies.')).toMatch(/^reason: /);
    expect(issue('q1', 'Observed 14 days exceeds the 21-day sales cycle.')).toMatch(/^reason: /);
    expect(issue('q1', 'Observed 21 days exceeds the 14-day sales cycle, so it is mature.')).toBeNull();
    expect(issue('q1', '21 days observed exceeds the 14-day sales cycle, so the data is mature.')).toBeNull();
    expect(issue('q1', 'The 14-day sales cycle is shorter than the 21 days observed.')).toBeNull();
    expect(issue('q1', 'The 14-day sales cycle is shorter than the 3 weeks observed.')).toBeNull();
  });
  it('rejects wrong or confused cycle claims', () => {
    expect(issue('q1', 'The 10-day sales cycle is long.')).toMatch(/^reason: /);
    expect(issue('q1', '14 days observed so far, within the sales cycle.')).toMatch(/^reason: /);
    expect(issue('q1', '14 days observed.')).toMatch(/^reason: /);
    expect(issue('q1', 'Observed for 14 days, the sales cycle.')).toMatch(/^reason: /);
    expect(issue('q1', 'The sales cycle is 14 clicks.')).toMatch(/^reason: /);
  });
});
