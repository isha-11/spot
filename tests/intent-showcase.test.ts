import { describe, expect, it } from 'vitest';
import { IntentInputSchema, FindingSchema, checkFindings } from '../lib/intent/contracts';
import { scenarioForIntent, showcaseFindings, showcaseInput } from '../lib/intent/showcase';

describe('intent showcase', () => {
  it('is a valid deterministic input', () => {
    expect(IntentInputSchema.safeParse(showcaseInput()).success).toBe(true);
    expect(showcaseInput()).toEqual(showcaseInput());
  });

  it('includes the required traps', () => {
    const input = showcaseInput();
    const texts = input.queries.map((x) => x.text);
    expect(texts).toContain('free espresso machine for home');
    const free = input.queries.find((x) => x.text.includes('free installation'))!;
    expect(free.qualifiedLeads).toBeGreaterThan(0);
    const bad = input.queries.find((x) => x.text === 'free espresso machine for home')!;
    expect(bad.adGroupId).toBe(free.adGroupId);
    expect(input.business.salesCycleDays).toBe(45);
    expect(input.business.facts.some((f) => /financing/i.test(f.text))).toBe(true);
    expect(input.pages.every((p) => !/financing/i.test(p.body))).toBe(true);
    expect(input.business.facts.some((f) => /leasing/i.test(f.text))).toBe(true);
    expect(input.pages.every((p) => /leasing/i.test(p.body) && /free/i.test(p.body))).toBe(true);
    const fin = input.queries.find((x) => /financing/.test(x.text))!;
    const finAd = input.ads.find((a) => a.id === fin.adId)!;
    expect(finAd.headline + finAd.description).toMatch(/financ/i);
    expect(input.pages.find((p) => p.id === finAd.pageId)!.body).not.toMatch(/financ/i);
    expect(input.queries.filter((x) => x.adId === fin.adId)).toHaveLength(1);
    expect(showcaseFindings().find((f) => f.decision === 'investigate')!.reason).not.toMatch(/\bonly\b/i);
    expect(input.business.facts.some((f) => /refurbished/i.test(f.text))).toBe(false);
  });

  it('has valid canned findings covering every decision, without digits in prose', () => {
    const input = showcaseInput();
    const findings = showcaseFindings();
    expect(checkFindings(input, findings)).toEqual([]);
    for (const f of findings) {
      expect(FindingSchema.safeParse(f).success).toBe(true);
      expect(f.reason).not.toMatch(/\d/);
      expect(f.question ?? '').not.toMatch(/\d/);
      expect(f.factIds).toContain(f.queryId);
      expect(f.factIds.length).toBeGreaterThan(1);
    }
    expect(new Set(findings.map((f) => f.decision))).toEqual(
      new Set(['exclude', 'keep', 'mismatch', 'wait', 'investigate']),
    );
    const decision = (id: string) => findings.find((f) => f.queryId === id)!.decision;
    expect(decision('q_free_espresso_machine_home')).toBe('exclude');
    expect(decision('q_commercial_machine_free_installation')).toBe('keep');
  });

  it('builds an aligned scenario with exact counts and cents', () => {
    const input = showcaseInput();
    const a = scenarioForIntent(input, 'acct_x');
    expect(scenarioForIntent(input, 'acct_x')).toEqual(a);
    expect(a.id).toBe('acct_x');
    expect(a.campaigns).toHaveLength(1);
    expect(a.campaigns[0]!.id).toBe(input.business.id);
    expect(a.negatives).toEqual([]);
    const group = a.campaigns[0]!.adGroups[0]!;
    expect(group.searchTerms.map((t) => t.id)).toEqual(input.queries.map((x) => x.id));
    for (const q of input.queries) {
      const t = group.searchTerms.find((x) => x.id === q.id)!;
      expect(t.text).toBe(q.text);
      expect(t.metrics).toHaveLength(30);
      expect(t.metrics.at(-1)!.date).toBe(input.asOf);
      expect(t.metrics.reduce((s, m) => s + m.clicks, 0)).toBe(q.clicks);
      expect(t.metrics.reduce((s, m) => s + Math.round(m.cost * 100), 0)).toBe(q.costCents);
      expect(t.metrics.reduce((s, m) => s + m.conversions, 0)).toBe(q.qualifiedLeads);
      expect(t.metrics.filter((m) => m.clicks > 0).length).toBeLessThanOrEqual(q.daysObserved);
      for (const m of t.metrics) expect(m.impressions).toBeGreaterThanOrEqual(m.clicks);
    }
    const kw = group.keywords[0]!;
    expect(kw.metrics.reduce((s, m) => s + m.clicks, 0)).toBe(input.queries.reduce((s, x) => s + x.clicks, 0));
    expect(kw.metrics.reduce((s, m) => s + Math.round(m.cost * 100), 0)).toBe(
      input.queries.reduce((s, x) => s + x.costCents, 0),
    );
    expect(group.searchTerms.every((t) => t.keywordId === kw.id)).toBe(true);
  });
});
