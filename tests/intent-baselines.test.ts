import { describe, expect, it } from 'vitest';
import { checkFindings, FindingSchema, IntentInputSchema, type Finding, type IntentInput } from '../lib/intent/contracts';
import { dictionaryBaseline, thresholdBaseline } from '../eval/intent/baselines';

const q = (id: string, text: string, o: Record<string, number | string> = {}) => ({
  id, text, adGroupId: 'ag', adId: 'ad1', clicks: 50, costCents: 5000, qualifiedLeads: 0, daysObserved: 30, ...o,
});

const input: IntentInput = IntentInputSchema.parse({
  business: {
    id: 'b', version: 1, name: 'Acme', salesCycleDays: 14,
    facts: [
      { id: 'f1', text: 'We install residential solar panels.' },
      { id: 'f2', text: 'We do not offer commercial solar installation.' },
      { id: 'f3', text: 'We repair roofs.' },
    ],
  },
  asOf: '2026-01-01',
  queries: [
    q('q1', 'solar panels for home'),
    q('q2', 'commercial solar installation'),
    q('q3', 'roof fix'),
    q('q4', 'wedding photographer'),
    q('q5', 'wedding photographer', { clicks: 3, daysObserved: 4 }),
    q('q6', 'commercial solar installation', { qualifiedLeads: 2 }),
    q('q7', 'roof repair', { clicks: 40 }),
    q('q8', 'residential solar panels'),
  ],
  ads: [{ id: 'ad1', headline: 'Solar panels installed', description: 'Home solar', pageId: 'p1' }],
  pages: [{ id: 'p1', title: 'Solar', body: 'Residential solar panel installation' }],
});

const by = (fs: Finding[]) => Object.fromEntries(fs.map((f) => [f.queryId, f]));

describe('dictionaryBaseline', () => {
  const out = dictionaryBaseline(input);
  const m = by(out);
  it('is valid, one per query, citations exist', () => {
    expect(checkFindings(input, out)).toEqual([]);
    out.forEach((f) => FindingSchema.parse(f));
  });
  it('keeps relevant served via synonyms', () => {
    expect(m.q1.decision).toBe('keep');
    expect(m.q8.decision).toBe('keep');
  });
  it('excludes explicit irrelevant intent and cites the fact', () => {
    expect(m.q2.decision).toBe('exclude');
    expect(m.q2.factIds).toContain('f2');
  });
  it('mismatches relevant but poorly served (mature)', () => {
    expect(m.q3.decision).toBe('mismatch');
    expect(m.q7.decision).toBe('mismatch');
  });
  it('investigates unknown mature with question; waits when immature', () => {
    expect(m.q4.decision).toBe('investigate');
    expect(m.q4.question).toBeTruthy();
    expect(m.q5.decision).toBe('wait');
  });
  it('protects leads: never excludes a query with leads', () => {
    expect(m.q6.decision).toBe('investigate');
  });
  it('is deterministic', () => {
    expect(dictionaryBaseline(input)).toEqual(out);
  });
});

describe('thresholdBaseline', () => {
  const out = thresholdBaseline(input);
  const m = by(out);
  it('is valid', () => {
    expect(checkFindings(input, out)).toEqual([]);
  });
  it('applies days/clicks/leads thresholds only', () => {
    expect(m.q4.decision).toBe('exclude');
    expect(m.q5.decision).toBe('wait');
    expect(m.q6.decision).toBe('keep');
  });
  it('is blind to intent: relevant zero-lead query is excluded', () => {
    expect(m.q1.decision).toBe('exclude');
  });
});
