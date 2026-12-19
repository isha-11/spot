import { describe, expect, it } from 'vitest';
import type { Finding, IntentInput } from '../lib/intent/contracts';
import { reviewFindings } from '../lib/intent/review';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';

const usage = { inputTokens: 1, outputTokens: 1, costUsd: 0 };
const input = (): IntentInput => ({
  business: {
    id: 'b', version: 1, name: 'Brewline', salesCycleDays: 7,
    facts: [{ id: 'f1', text: 'We sell commercial espresso machines. We do not sell to households.' }],
  },
  asOf: '2026-01-10',
  queries: [
    { id: 'q1', text: 'dorm gadget', adGroupId: 'g', adId: 'a1', clicks: 4, costCents: 400, qualifiedLeads: 0, daysObserved: 3 },
    { id: 'q2', text: 'student gadget', adGroupId: 'g', adId: 'a1', clicks: 4, costCents: 400, qualifiedLeads: 2, daysObserved: 3 },
    { id: 'q3', text: 'cafe machine', adGroupId: 'g', adId: 'a1', clicks: 4, costCents: 400, qualifiedLeads: 0, daysObserved: 3 },
  ],
  ads: [{ id: 'a1', headline: 'Machines', description: '', pageId: 'p1' }],
  pages: [{ id: 'p1', title: 'Shop', body: 'Espresso machines' }],
});
const f = (queryId: string, decision: Finding['decision']): Finding => ({
  queryId, decision, reason: 'Does not fit the business.', factIds: [queryId, 'f1'],
});
const raw = [f('q1', 'exclude'), f('q2', 'exclude'), f('q3', 'keep')];
const quote = 'We do not sell to households.';

function model(results: unknown[]) {
  const calls: CompleteRequest[] = [];
  const complete = async (r: CompleteRequest): Promise<CompleteResponse> => (
    calls.push(r), { content: JSON.stringify({ results }), toolCalls: [], usage }
  );
  return { calls, options: { model: 'm', complete } };
}
const boundary = (queryId: string) => ({ queryId, relevance: 'explicit_boundary', evidence: { factId: 'f1', quote } });
const decisionOf = (r: { findings: Finding[] }, id: string) => r.findings.find((x) => x.queryId === id)!.decision;

describe('reviewFindings (real guard and verifier)', () => {
  it('lets a verified exclusion through and never lets a protected lead bypass the guard', async () => {
    const m = model([boundary('q1')]);
    const r = await reviewFindings(input(), raw, [], m.options);
    expect(m.calls).toHaveLength(1);
    expect(r.verificationCandidates.map((c) => c.queryId)).toEqual(['q1']);
    expect(r.verified).toEqual(['q1']);
    expect(decisionOf(r, 'q1')).toBe('exclude');
    expect(decisionOf(r, 'q2')).not.toBe('exclude');
    expect(r.blocked.some((b) => b.queryId === 'q2')).toBe(true);
    expect(r.interventions).toContainEqual({ queryId: 'q2', code: 'protected_leads' });
    expect(JSON.parse(String(m.calls[0].messages[1].content)).queries.map((q: { id: string }) => q.id)).toEqual(['q1']);
  });

  it('fails closed when the model also answers for a protected query that was never a candidate', async () => {
    const m = model([boundary('q1'), boundary('q2')]);
    const r = await reviewFindings(input(), raw, [], m.options);
    expect(r.verified).toEqual([]);
    expect(r.verificationError).toBeDefined();
    expect(decisionOf(r, 'q1')).not.toBe('exclude');
    expect(decisionOf(r, 'q2')).not.toBe('exclude');
  });

  it('keeps the exclusion blocked when the model does not confirm it', async () => {
    const m = model([{ queryId: 'q1', relevance: 'plausible', evidence: null }]);
    const r = await reviewFindings(input(), raw, [], m.options);
    expect(r.verified).toEqual([]);
    expect(decisionOf(r, 'q1')).not.toBe('exclude');
  });
});
