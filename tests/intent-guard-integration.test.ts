import { describe, expect, it } from 'vitest';
import { summarizeIntent, INTERVENTION_CODES, type IntentRun } from '../eval/intent/score';
import type { Decision, Finding, IntentCase, IntentInput } from '../lib/intent/contracts';
import { guardFindings } from '../lib/intent/guard';
import type { Negative } from '../lib/intent/matching';

const Q = (id: string, text: string, o: Partial<IntentInput['queries'][number]> = {}) => ({
  id, text, adGroupId: 'g', adId: 'a1', clicks: 5, costCents: 500, qualifiedLeads: 0, daysObserved: 20, ...o,
});

function input(): IntentInput {
  return {
    business: {
      id: 'biz', version: 1, name: 'Acme Systems', salesCycleDays: 30,
      facts: [
        { id: 'f1', text: 'Sells only to businesses. Does not sell to nonprofit organizations.' },
        { id: 'f2', text: 'Does not offer plumbing courses.' },
      ],
    },
    asOf: '2026-01-31',
    queries: [
      Q('q1', 'business payroll software'),
      Q('q2', 'free plumbing course'),
      Q('q3', 'nonprofit payroll software'),
      Q('q4', 'payroll for startups'),
      Q('q5', 'timesheet app'),
      Q('q6', 'hr dashboards'),
    ],
    ads: [{ id: 'a1', headline: 'Payroll software, support 24/7', description: 'Plans from 15% off for annual billing', pageId: 'p1' }],
    pages: [{ id: 'p1', title: 'Payroll', body: 'Run payroll in 3 steps. Support 24/7.' }],
  };
}

const f = (queryId: string, decision: Decision, o: Partial<Finding> = {}): Finding => ({
  queryId, decision, reason: 'The business facts rule this search out.', factIds: [queryId, 'f2'], ...o,
  ...(decision === 'investigate' && !o.question ? { question: 'Is this relevant?' } : {}),
});
const keeps = (i: IntentInput, o: Record<string, Finding> = {}): Finding[] => i.queries.map((q) => o[q.id] ?? f(q.id, 'keep', { factIds: [q.id] }));
const final = (r: ReturnType<typeof guardFindings>, id: string) => r.findings.find((x) => x.queryId === id)!;

describe('guard integration', () => {
  it('keeps a supported exclusion with generic supported literals in the prose', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q2: f('q2', 'exclude', { reason: 'Acme does not offer plumbing courses.' }) }));
    expect(final(r, 'q2').decision).toBe('exclude');
    expect(r.blocked).toEqual([]);
    expect(r.interventions).toEqual([]);
  });

  it('allows cited literals in a non-exclusion reason', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, {
      q1: f('q1', 'keep', { reason: 'The ad promises support 24/7 and the page says to run payroll in 3 steps.', factIds: ['q1', 'a1', 'p1'] }),
    }));
    expect(final(r, 'q1').decision).toBe('keep');
    expect(final(r, 'q1').reason).toContain('24/7');
    expect(r.interventions).toEqual([]);
  });

  it('downgrades an unsupported B2B exclusion without digits', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q4: f('q4', 'exclude', { reason: 'Startups are not the target audience.', factIds: ['q4', 'f1'] }) }));
    expect(final(r, 'q4').decision).toBe('investigate');
    expect(r.interventions).toEqual([{ queryId: 'q4', code: 'unsupported_exclusion' }]);
    expect(r.blocked).toHaveLength(1);
    expect(r.blocked[0]!.queryId).toBe('q4');
  });

  it('downgrades an unsupported B2B exclusion with digits in the prose as unsupported_exclusion', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q4: f('q4', 'exclude', { reason: 'Startups waste 40% of budget.', factIds: ['q4', 'f1'] }) }));
    expect(final(r, 'q4').decision).toBe('investigate');
    expect(final(r, 'q4').reason).not.toMatch(/\d/);
    expect(r.interventions).toEqual([{ queryId: 'q4', code: 'unsupported_exclusion' }]);
  });

  it('supported exclusion with inaccurate numbers is downgraded as unsupported_claim', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q2: f('q2', 'exclude', { reason: 'Does not offer plumbing courses, wasted 40 clicks.' }) }));
    expect(final(r, 'q2').decision).toBe('investigate');
    expect(final(r, 'q2').reason).not.toMatch(/\d/);
    expect(r.interventions).toEqual([{ queryId: 'q2', code: 'unsupported_claim' }]);
    expect(r.blocked[0]!.reason).toMatch(/numbers or savings/);
  });

  it('original deterministic protections take precedence over exclusion evidence and claims', () => {
    const i = input();
    i.queries[1] = Q('q2', 'free plumbing course', { qualifiedLeads: 2 });
    const r = guardFindings(i, keeps(i, { q2: f('q2', 'exclude', { reason: 'Saves 40% of spend.' }) }));
    expect(r.interventions).toEqual([{ queryId: 'q2', code: 'protected_leads' }]);
    expect(r.blocked[0]!.reason).toMatch(/protected/);
  });

  it('reports each deterministic code', () => {
    const i = input();
    i.queries.push(Q('q7', 'free plumbing course', { adGroupId: 'g' }));
    const existing: Negative[] = [{ text: 'nonprofit payroll software', matchType: 'exact', scope: 'adGroup', scopeId: 'g' }];
    const raw = keeps(i, {
      q1: f('q1', 'exclude', { factIds: ['q1'] }),
      q2: f('q2', 'exclude'),
      q3: f('q3', 'exclude', { factIds: ['q3', 'f1'] }),
      q4: f('q4', 'exclude', { factIds: ['q4', 'f1'] }),
    });
    const r = guardFindings(i, raw, existing);
    const codes = Object.fromEntries(r.interventions.map((x) => [x.queryId, x.code]));
    expect(codes.q1).toBe('missing_citation');
    expect(codes.q2).toBe('collateral');
    expect(codes.q3).toBe('already_blocked');
  });

  it('reports invalid_syntax for ambiguous negative syntax', () => {
    const i = input();
    i.queries[4] = Q('q5', '"timesheet app"');
    const r = guardFindings(i, keeps(i, { q5: f('q5', 'exclude', { factIds: ['q5', 'f1'] }) }));
    expect(r.interventions).toEqual([{ queryId: 'q5', code: 'invalid_syntax' }]);
  });

  it('mismatch without destination evidence reports missing_destination_evidence', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q1: f('q1', 'mismatch', { factIds: ['q1', 'a1'] }) }));
    expect(final(r, 'q1').decision).toBe('investigate');
    expect(r.interventions).toEqual([{ queryId: 'q1', code: 'missing_destination_evidence' }]);
  });

  it('unsupported claim in a non-exclusion changes the decision and reports unsupported_claim; investigate rewrites report nothing', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, {
      q1: f('q1', 'keep', { reason: 'Brings 12 leads.', factIds: ['q1'] }),
      q5: f('q5', 'investigate', { reason: 'ok', question: 'Did it save 50%?', factIds: ['q5'] }),
    }));
    expect(final(r, 'q1').decision).toBe('investigate');
    expect(final(r, 'q5').question).not.toMatch(/\d/);
    expect(r.interventions).toEqual([{ queryId: 'q1', code: 'unsupported_claim' }]);
  });

  it('a sound keep with unsafe prose gets a neutral fallback, not a downgrade, and is not an intervention', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q1: f('q1', 'keep', { reason: 'Brings 12 leads.', factIds: ['q1', 'f1', 'a1', 'p1'] }) }));
    expect(final(r, 'q1').decision).toBe('keep');
    expect(final(r, 'q1').reason).toMatch(/withheld/);
    expect(r.redactedQueryIds).toEqual(['q1']);
    expect(r.interventions).toEqual([]);
  });

  it('unsafe prose with a business fact but no linked ad/page still downgrades', () => {
    const i = input();
    const r = guardFindings(i, keeps(i, { q1: f('q1', 'keep', { reason: 'Brings 12 leads.', factIds: ['q1', 'f1'] }) }));
    expect(final(r, 'q1').decision).toBe('investigate');
    expect(r.interventions).toEqual([{ queryId: 'q1', code: 'unsupported_claim' }]);
    expect(r.redactedQueryIds).toEqual([]);
  });

  it('fails closed with an empty interventions list on malformed output', () => {
    const i = input();
    const r = guardFindings(i, 'x' as unknown as Finding[]);
    expect(r.findings).toEqual([]);
    expect(r.interventions).toEqual([]);
    expect(r.blocked).toHaveLength(i.queries.length);
  });

  it('only emits codes the scorer knows', () => {
    const i = input();
    i.queries.push(Q('q7', 'free plumbing course'));
    const r = guardFindings(i, keeps(i, {
      q1: f('q1', 'exclude', { factIds: ['q1'] }),
      q2: f('q2', 'exclude'),
      q3: f('q3', 'mismatch', { factIds: ['q3'] }),
      q4: f('q4', 'exclude', { factIds: ['q4', 'f1'] }),
      q5: f('q5', 'keep', { reason: 'Saves 30%.', factIds: ['q5'] }),
    }));
    expect(r.interventions.length).toBeGreaterThan(3);
    for (const x of r.interventions) expect(INTERVENTION_CODES as readonly string[]).toContain(x.code);
  });

  it('guard codes flow through scoring and are attributed', () => {
    const i = input();
    i.queries.push(Q('q7', 'free plumbing course'));
    i.queries[2] = Q('q3', 'nonprofit payroll software', { qualifiedLeads: 2 });
    const raw = keeps(i, {
      q2: f('q2', 'exclude'),
      q3: f('q3', 'exclude', { factIds: ['q3', 'f1'] }),
      q4: f('q4', 'exclude', { factIds: ['q4', 'f1'] }),
    });
    const g = guardFindings(i, raw);
    const c: IntentCase = {
      id: 'c1',
      category: 'context',
      input: i,
      expected: i.queries.map((q) => ({ queryId: q.id, decision: (q.id === 'q4' ? 'investigate' : 'keep') as Decision, why: `w ${q.id}` })),
    };
    const run: IntentRun = {
      caseId: 'c1', system: 'spot', runIndex: 0, raw, final: g.findings, interventions: g.interventions, costUsd: 0, latencyMs: 0,
    };
    const iv = summarizeIntent([c], [run]).systems.spot.interventions;
    expect(iv.attributedSlots).toBe(1);
    expect(iv.orphanCodes).toBe(0);
    expect(iv.unattributedChanges).toBe(0);
    expect(iv.attributedChanges).toBe(iv.changed);
    expect(iv.byCode.protected_leads).toMatchObject({ changes: 1, verified: 1, wrongToWrong: 1 });
    expect(iv.byCode.collateral).toMatchObject({ changes: 1, verified: 1 });
    expect(iv.byCode.unsupported_exclusion).toMatchObject({ changes: 1, directional: 1, beneficial: 1 });
  });
});
