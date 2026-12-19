import { describe, expect, it } from 'vitest';
import type { Finding, IntentInput } from '../lib/intent/contracts';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { exclusionIssue, exclusionSupport } from '../lib/intent/support';

const OWNER =
  'The business owner answered the question "Does Northwind sell refurbished commercial espresso machines?" with: No. Northwind never sells refurbished equipment.';

function build(facts: string[], queryText: string, extra: Partial<IntentInput> = {}): { input: IntentInput; f: (ids?: string[]) => Finding } {
  const input: IntentInput = {
    business: {
      id: 'b',
      version: 1,
      name: 'Acme',
      salesCycleDays: 30,
      facts: facts.map((text, i) => ({ id: `f${i}`, text })),
    },
    asOf: '2026-01-10',
    queries: [{ id: 'q', text: queryText, adGroupId: 'g', adId: 'a', clicks: 10, costCents: 1000, qualifiedLeads: 0, daysObserved: 20 }],
    ads: [{ id: 'a', headline: 'Acme', description: '', pageId: 'p' }],
    pages: [{ id: 'p', title: 'Acme', body: '' }],
    ...extra,
  };
  return {
    input,
    f: (ids = facts.map((_, i) => `f${i}`)) => ({ queryId: 'q', decision: 'exclude', reason: 'Because 42 clicks wasted.', factIds: ids }),
  };
}
const issue = (facts: string[], q: string, ids?: string[]) => {
  const b = build(facts, q);
  return exclusionIssue(b.input, b.f(ids));
};

describe('showcase', () => {
  it('supports the four showcase exclusions', () => {
    const input = showcaseInput();
    const ex = showcaseFindings().filter((f) => f.decision === 'exclude');
    expect(ex).toHaveLength(4);
    for (const f of ex) expect(exclusionIssue(input, f), f.queryId).toBeNull();
  });

  it('does not support exclusions of the keep, mismatch or wait queries', () => {
    const input = showcaseInput();
    for (const f of showcaseFindings().filter((x) => x.decision !== 'exclude')) {
      const forced: Finding = { ...f, decision: 'exclude', factIds: [...f.factIds, 'f_no_residential', 'f_no_training', 'f_no_jobs'] };
      expect(exclusionIssue(input, forced), f.queryId).not.toBeNull();
    }
  });

  it('returns null for findings that are not exclusions', () => {
    expect(exclusionIssue(showcaseInput(), showcaseFindings()[0]!)).toBeNull();
  });

  it('supports the refurbished query only after the owner clarification', () => {
    const input = showcaseInput();
    const f: Finding = { queryId: 'q_refurbished_commercial_machine', decision: 'exclude', reason: 'x', factIds: ['f_product'] };
    expect(exclusionIssue(input, f)).not.toBeNull();
    input.business.facts.push({ id: 'f_owner', text: OWNER });
    expect(exclusionIssue(input, { ...f, factIds: ['f_product', 'f_owner'] })).toBeNull();
    expect(exclusionIssue(input, { ...f, factIds: ['f_product'] })).not.toBeNull();
    for (const id of ['q_commercial_espresso_machine', 'q_commercial_machine_free_installation', 'q_espresso_machine_financing', 'q_commercial_machine_lease']) {
      expect(exclusionIssue(input, { queryId: id, decision: 'exclude', reason: 'x', factIds: [id, 'f_owner'] }), id).not.toBeNull();
    }
  });
});

describe('clarifications', () => {
  const q = 'Does Acme sell refurbished units?';
  it('bare No negates the question object', () => {
    const f = `The business owner answered the question "${q}" with: No.`;
    expect(issue([f], 'refurbished units')).toBeNull();
    expect(issue([f], 'new units')).not.toBeNull();
  });
  it('Yes never supports', () => {
    expect(issue([`The business owner answered the question "${q}" with: Yes.`], 'refurbished units')).not.toBeNull();
    expect(issue([`The business owner answered the question "${q}" with: Yes. We sell refurbished units.`], 'refurbished units')).not.toBeNull();
  });
  it('No with a positive or hedged remainder does not support', () => {
    expect(issue([`The business owner answered the question "${q}" with: No. We sell refurbished units via partners.`], 'refurbished units')).not.toBeNull();
    expect(issue([`The business owner answered the question "${q}" with: No, but sometimes.`], 'refurbished units')).not.toBeNull();
  });
  it('a negated question is not flipped', () => {
    const f = 'The business owner answered the question "Does Acme avoid refurbished units?" with: No.';
    expect(issue([f], 'refurbished units')).not.toBeNull();
    const g = 'The business owner answered the question "Does Acme only sell refurbished units?" with: No.';
    expect(issue([g], 'refurbished units')).not.toBeNull();
  });
});

describe('negation', () => {
  it('requires a cited business fact', () => {
    expect(issue(['Does not sell home units.'], 'home units', [])).not.toBeNull();
    expect(issue(['Does not sell home units.'], 'home units', ['q', 'a', 'p'])).not.toBeNull();
    expect(issue(['Does not sell home units.'], 'home units', ['nope'])).not.toBeNull();
  });
  it('supports an explicit negation of the queried thing, ignoring the reason', () => {
    expect(issue(["Doesn't sell residential units."], 'home units')).toBeNull();
    expect(issue(['We never offer barista training or courses.'], 'barista training')).toBeNull();
  });
  it('rejects positive descriptions of the customer base', () => {
    expect(issue(['Sells units to cafes and restaurants.'], 'home units')).not.toBeNull();
    expect(issue(['Serves B2B customers.'], 'nonprofit crm')).not.toBeNull();
  });
  it('rejects unrelated negations and partial alternatives', () => {
    expect(issue(['Does not sell used cars.'], 'used units')).not.toBeNull();
    expect(issue(['Does not offer barista training.'], 'barista jobs')).not.toBeNull();
    expect(issue(['Does not offer free trials.'], 'free units')).not.toBeNull();
  });
  it('rejects generic attribute negations such as no setup fee', () => {
    expect(issue(['No setup fee.'], 'free setup')).not.toBeNull();
    expect(issue(['Does not charge a deposit or contract fee.'], 'deposit units')).not.toBeNull();
  });
  it('rejects hedged or limited negations', () => {
    for (const t of [
      'Does not typically sell refurbished units.',
      'Never sells refurbished units except at trade shows.',
      'Does not currently sell refurbished units.',
      'Does not sell refurbished units, but may later.',
      'Does not only sell refurbished units.',
    ]) {
      expect(issue([t], 'refurbished units'), t).not.toBeNull();
    }
  });
  it('B2B CRM with no explicit restriction cannot exclude nonprofits', () => {
    const facts = ['Sells CRM software to B2B sales teams.', 'Targets mid-market B2B companies.'];
    expect(issue(facts, 'crm for nonprofit')).not.toBeNull();
    expect(issue(facts, 'nonprofit crm')).not.toBeNull();
  });
  it('an explicit nonprofit negation does support', () => {
    expect(issue(['Does not sell to nonprofits.'], 'crm for nonprofit')).toBeNull();
  });
});

describe('exclusive boundaries', () => {
  it('supports a contrast of an exclusive boundary', () => {
    expect(issue(['Sells only commercial equipment.'], 'home units')).toBeNull();
    expect(issue(['Sells only new units.'], 'refurbished units')).toBeNull();
    expect(issue(['Sells and installs only in the United States.'], 'units installation canada')).toBeNull();
  });
  it('does not support when the query is on the allowed side or unrelated', () => {
    expect(issue(['Sells only commercial equipment.'], 'commercial units')).not.toBeNull();
    expect(issue(['Sells only commercial equipment.'], 'units financing')).not.toBeNull();
    expect(issue(['Sells and installs only in the United States.'], 'units texas')).not.toBeNull();
  });
  it('hedged boundaries do not support', () => {
    expect(issue(['Mostly sells only commercial equipment.'], 'home units')).not.toBeNull();
    expect(issue(['Sells only commercial equipment unless asked.'], 'home units')).not.toBeNull();
  });
});

describe('contradictory and misleading evidence', () => {
  it('a positive fact on the same topic blocks support', () => {
    const facts = ['Does not sell refurbished units.', 'Sells refurbished units through certified partners.'];
    expect(issue(facts, 'refurbished units')).not.toBeNull();
  });
  it('an ad or page affirming the query blocks support', () => {
    const b = build(['Does not sell refurbished units.'], 'refurbished units', {
      pages: [{ id: 'p', title: 'Acme', body: 'Shop refurbished units today.' }],
    });
    expect(exclusionIssue(b.input, b.f())).toMatch(/affirm/);
  });
  it('an unrelated positive fact does not block support', () => {
    expect(issue(['Does not sell refurbished units.', 'Offers free shipping on new units.'], 'refurbished units')).toBeNull();
  });
  it('a negation about another topic cannot ride on a supportive uncited fact', () => {
    expect(issue(['Does not sell home units.', 'Does not offer training.'], 'home units', ['f1'])).not.toBeNull();
  });
  it('unknown query is reported', () => {
    const b = build(['Does not sell home units.'], 'home units');
    expect(exclusionIssue(b.input, { ...b.f(), queryId: 'zzz' })).toMatch(/unknown query/);
  });
});

describe('contradiction is judged per support hit', () => {
  it('a positive fact that affirms only one of two exclusions still blocks', () => {
    const facts = ['Does not sell home units.', 'Never offers job listings.', 'Offers job placement for units.'];
    expect(issue(facts, 'home units job')).toMatch(/f2 appears to affirm/);
    expect(issue(facts.slice(0, 2), 'home units job')).toBeNull();
  });
  it('a positive sentence in the same fact as the exclusion blocks', () => {
    expect(issue(['Does not sell refurbished units. Sells refurbished units via partners.'], 'refurbished units')).not.toBeNull();
    expect(issue(['Does not sell refurbished units. Sells new units with free delivery.'], 'refurbished units')).toBeNull();
  });
  it('the exclusion sentence itself is not a contradiction', () => {
    expect(issue(['Does not sell refurbished units.'], 'refurbished units')).toBeNull();
  });
  it('the owner question is not a positive assertion after a No', () => {
    const f = 'The business owner answered the question "Does Acme sell refurbished units?" with: No.';
    expect(issue([f, 'Offers free delivery.'], 'refurbished units')).toBeNull();
    expect(issue([f], 'refurbished units')).toBeNull();
  });
  it('a bare Yes affirms the question and contradicts an exclusion', () => {
    const yes = 'The business owner answered the question "Does Acme sell refurbished units?" with: Yes.';
    expect(issue(['Does not sell refurbished units.', yes], 'refurbished units', ['f0'])).toMatch(/f1/);
  });
});

describe('stability against unrelated rows', () => {
  const fact = 'Does not offer online courses.';
  const unrelatedQueries = ['online plumbing course', 'online course pricing', 'online booking', 'online quote'];
  const unrelatedFacts = ['Offers online booking.', 'Online quotes are free.', 'Online support is available.', 'Pays online invoices.'];

  function withExtras(queryText: string, extraQueries: string[], extraFacts: string[]) {
    const b = build([fact, ...extraFacts], queryText);
    const input = b.input;
    extraQueries.forEach((t, i) =>
      input.queries.push({ id: `x${i}`, text: t, adGroupId: 'g', adId: 'a', clicks: 1, costCents: 1, qualifiedLeads: 0, daysObserved: 1 }),
    );
    return exclusionIssue(input, b.f(['f0']));
  }

  it('does not support in-person courses from an online-courses exclusion, however common online is', () => {
    expect(withExtras('in person course', [], [])).not.toBeNull();
    expect(withExtras('in person course', unrelatedQueries, unrelatedFacts)).not.toBeNull();
    expect(withExtras('in person course', unrelatedQueries, [])).not.toBeNull();
    expect(withExtras('in person course', [], unrelatedFacts)).not.toBeNull();
  });

  it('keeps supporting the online-course query regardless of other rows', () => {
    expect(withExtras('online course', [], [])).toBeNull();
    expect(withExtras('online course', unrelatedQueries, unrelatedFacts)).toBeNull();
    expect(withExtras('online course', ['online course', 'online course', 'online course'], unrelatedFacts)).toBeNull();
  });

  it('duplicate or unrelated queries never change the verdict', () => {
    for (const q of ['free plumbing course', 'in person course', 'online course']) {
      const base = withExtras(q, [], []) === null;
      expect(withExtras(q, [q, q, q], []) === null, q).toBe(base);
      expect(withExtras(q, ['leaking faucet', 'water heater', 'drain'], ['We repair sinks.', 'We fix drains.', 'We install heaters.']) === null, q).toBe(base);
    }
  });
});

describe('structured support verdict', () => {
  const kind = (facts: string[], q: string, extra: Partial<IntentInput> = {}, ids?: string[]) => {
    const b = build(facts, q, extra);
    return exclusionSupport(b.input, b.f(ids)).kind;
  };
  it('classifies supported, no_match, contradiction and invalid', () => {
    expect(kind(['Does not sell home units.'], 'home units')).toBe('supported');
    expect(kind(['Does not sell home units.'], 'wedding catering')).toBe('no_match');
    expect(kind(['Does not sell refurbished units.', 'Sells refurbished units through partners.'], 'refurbished units')).toBe('contradiction');
    expect(kind(['Does not sell home units.'], 'wedding catering', { pages: [{ id: 'p', title: 'Acme', body: 'Wedding catering available.' }] })).toBe('contradiction');
    expect(kind(['Does not sell home units.'], 'wedding catering', {}, ['zzz'])).toBe('invalid');
    const b = build(['Does not sell home units.'], 'home units');
    expect(exclusionSupport(b.input, { ...b.f(), queryId: 'zzz' }).kind).toBe('invalid');
  });
  it('exclusionIssue stays consistent with the verdict', () => {
    const b = build(['Does not sell home units.'], 'wedding catering');
    expect(exclusionIssue(b.input, b.f())).toMatch(/do not explicitly exclude/);
  });
});

describe('discontinued statements are not affirmations', () => {
  const facts = ['Does not sell espresso grinders.'];
  const withPage = (body: string) => build(facts, 'espresso grinders', { pages: [{ id: 'p', title: 'Acme', body }] });
  it.each([
    'Our espresso grinders were discontinued.',
    'We have discontinued espresso grinders.',
    'The espresso grinders line is retired.',
    'We stopped selling espresso grinders.',
  ])('does not contradict: %s', (body) => {
    const b = withPage(body);
    expect(exclusionIssue(b.input, b.f())).toBeNull();
  });
  it.each([
    'Espresso grinders discontinued items sale.',
    'Espresso grinders were discontinued but are still available.',
    'Espresso grinders will be discontinued soon.',
    'Espresso grinders were discontinued and relaunched.',
    'Shop espresso grinders today.',
    'Espresso grinders are not discontinued.',
    'We have never discontinued espresso grinders.',
    'Old kettles were discontinued and espresso grinders are available.',
    'Old kettles were discontinued, but we sell espresso grinders.',
  ])('still contradicts: %s', (body) => {
    const b = withPage(body);
    expect(exclusionIssue(b.input, b.f())).toMatch(/affirm/);
  });
  it('does not contradict when the discontinued clause and the non-affirming fact are about different things', () => {
    const b = withPage('Old kettles were discontinued and replacement filters are available.');
    expect(exclusionIssue(b.input, b.f())).toBeNull();
  });
  it('a discontinued sentence in a fact that also negates the query does not self-contradict', () => {
    const b = build(['Does not sell espresso grinders since we discontinued them.'], 'espresso grinders');
    expect(exclusionSupport(b.input, b.f()).kind).not.toBe('contradiction');
  });
  it('applies to a discontinued fact, and positive facts elsewhere still count', () => {
    const b = build(['Does not sell espresso grinders.', 'Espresso grinders were discontinued.'], 'espresso grinders');
    expect(exclusionIssue(b.input, b.f())).toBeNull();
    const c = build(['Does not sell espresso grinders.', 'Espresso grinders were discontinued.', 'Sells espresso grinders.'], 'espresso grinders');
    expect(exclusionIssue(c.input, c.f())).toMatch(/affirm/);
  });
});
