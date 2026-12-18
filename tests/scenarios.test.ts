import { describe, expect, it } from 'vitest';
import {
  buildScenario,
  dateWindow,
  mulberry32,
  showcaseScenario,
  showcaseTemplate,
  type ScenarioTemplate,
} from '../lib/scenarios';
import type { DailyMetric, Keyword, ScenarioSpec, SearchTerm } from '../lib/types';

function sum(metrics: DailyMetric[]) {
  return metrics.reduce(
    (acc, metric) => ({
      impressions: acc.impressions + metric.impressions,
      clicks: acc.clicks + metric.clicks,
      cost: acc.cost + metric.cost,
      conversions: acc.conversions + metric.conversions,
      conversionValue: acc.conversionValue + metric.conversionValue,
    }),
    { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 },
  );
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function findKeyword(spec: ScenarioSpec, text: string): Keyword {
  for (const campaign of spec.campaigns) {
    for (const adGroup of campaign.adGroups) {
      for (const keyword of adGroup.keywords) {
        if (keyword.text === text) return keyword;
      }
    }
  }
  throw new Error(`keyword not found: ${text}`);
}

function findSearchTerm(spec: ScenarioSpec, text: string): SearchTerm {
  for (const campaign of spec.campaigns) {
    for (const adGroup of campaign.adGroups) {
      for (const searchTerm of adGroup.searchTerms) {
        if (searchTerm.text === text) return searchTerm;
      }
    }
  }
  throw new Error(`search term not found: ${text}`);
}

function singleKeywordTemplate(overrides: Partial<ScenarioTemplate['campaigns'][number]['adGroups'][number]['keywords'][number]> = {}, days = 10): ScenarioTemplate {
  return {
    id: 'test',
    name: 'Test Account',
    seed: 42,
    asOf: '2026-12-16',
    targetCac: 50,
    days,
    campaigns: [
      {
        id: 'c1',
        name: 'Campaign',
        dailyBudget: 10,
        adGroups: [
          {
            id: 'g1',
            name: 'Group',
            keywords: [
              {
                id: 'k1',
                text: 'test keyword',
                matchType: 'exact',
                clicksPerDay: 2,
                cpc: 1.5,
                cvr: 0,
                ...overrides,
              },
            ],
            searchTerms: [],
          },
        ],
      },
    ],
  };
}

describe('mulberry32', () => {
  it('is deterministic and returns values in [0, 1)', () => {
    const a = mulberry32(123);
    const b = mulberry32(123);
    const c = mulberry32(124);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    const seqC = Array.from({ length: 20 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('buildScenario', () => {
  it('is deterministic for a given template and seed', () => {
    const first = buildScenario(showcaseTemplate());
    const second = buildScenario(showcaseTemplate());
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('changes metrics when the seed changes', () => {
    const a = buildScenario(singleKeywordTemplate());
    const b = buildScenario({ ...singleKeywordTemplate(), seed: 43 });
    expect(a.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics).not.toEqual(
      b.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics,
    );
  });

  it('generates one daily metric per day ending at asOf', () => {
    const template = singleKeywordTemplate({}, 14);
    template.asOf = '2026-12-16';
    const spec = buildScenario(template);
    expect(spec.asOf).toBe('2026-12-16');
    const dates = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics.map((m) => m.date);
    expect(dates).toEqual(dateWindow('2026-12-16', 14));
    expect(dates[0]).toBe('2026-12-03');
    expect(dates[dates.length - 1]).toBe('2026-12-16');
    expect(dates).toHaveLength(14);
  });

  it('carries metadata and defaults', () => {
    const spec = buildScenario(singleKeywordTemplate());
    expect(spec.id).toBe('test');
    expect(spec.name).toBe('Test Account');
    expect(spec.currency).toBe('USD');
    expect(spec.targetCac).toBe(50);
    expect(spec.brandTerms).toEqual([]);
    expect(spec.negatives).toEqual([]);
    expect(spec.campaigns[0]!.adGroups[0]!.keywords[0]!.status).toBe('enabled');
  });

  it('supports the recent_dip pattern', () => {
    const spec = buildScenario(
      singleKeywordTemplate({ pattern: 'recent_dip', clicksPerDay: 3, cvr: 0.2, valuePerConversion: 100 }, 12),
    );
    const metrics = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics;
    expect(metrics.slice(-2).every((m) => m.clicks === 0 && m.conversions === 0 && m.cost === 0)).toBe(true);
    expect(sum(metrics.slice(0, -2)).clicks).toBeGreaterThan(0);
  });

  it('supports the conversion_lag pattern', () => {
    const spec = buildScenario(
      singleKeywordTemplate({ pattern: 'conversion_lag', clicksPerDay: 3, cvr: 0.4, valuePerConversion: 50 }, 12),
    );
    const metrics = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics;
    expect(metrics.slice(-3).every((m) => m.conversions === 0 && m.conversionValue === 0)).toBe(true);
    expect(sum(metrics.slice(-3)).clicks).toBeGreaterThan(0);
    expect(sum(metrics.slice(0, -3)).conversions).toBeGreaterThan(0);
  });

  it('supports the high_value pattern', () => {
    const spec = buildScenario(
      singleKeywordTemplate({ pattern: 'high_value', clicksPerDay: 2, cpc: 1, cvr: 0.2, valuePerConversion: 200 }, 10),
    );
    const totals = sum(spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics);
    expect(totals.conversions).toBeGreaterThan(0);
    expect(totals.conversionValue).toBeGreaterThan(totals.cost * 5);
  });

  it('supports the low_quality pattern', () => {
    const spec = buildScenario(
      singleKeywordTemplate({ pattern: 'low_quality', clicksPerDay: 2, cpc: 1, cvr: 0.2 }, 10),
    );
    const metrics = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics;
    expect(metrics.every((m) => m.leadQuality === 0.2)).toBe(true);

    const custom = buildScenario(
      singleKeywordTemplate({ pattern: 'low_quality', leadQuality: 0.35, clicksPerDay: 2 }, 5),
    );
    expect(custom.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics.every((m) => m.leadQuality === 0.35)).toBe(true);
  });

  it('supports the brand pattern and omits leadQuality when not set', () => {
    const spec = buildScenario(
      singleKeywordTemplate({ pattern: 'brand', clicksPerDay: 3, cpc: 2, cvr: 0 }, 10),
    );
    const metrics = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics;
    expect(sum(metrics).clicks).toBeGreaterThan(0);
    expect(sum(metrics).conversions).toBe(0);
    expect(metrics.every((m) => m.leadQuality === undefined)).toBe(true);
  });

  it('applies per-day overrides by index, negative index, and date', () => {
    const spec = buildScenario(
      singleKeywordTemplate(
        {
          clicksPerDay: 0.2,
          cpc: 1,
          cvr: 0,
          overrides: {
            '0': { clicks: 10, impressions: 200, cost: 12.5, conversions: 2, conversionValue: 30 },
            '-1': { clicks: 0, impressions: 0, cost: 0, conversions: 0, conversionValue: 0 },
            '2026-12-12': { clicks: 7, conversions: 1, conversionValue: 99, leadQuality: 0.5 },
          },
        },
        6,
      ),
    );
    const metrics = spec.campaigns[0]!.adGroups[0]!.keywords[0]!.metrics;
    expect(metrics[0]).toMatchObject({
      date: '2026-12-11',
      clicks: 10,
      impressions: 200,
      cost: 12.5,
      conversions: 2,
      conversionValue: 30,
    });
    expect(metrics[5]).toMatchObject({
      date: '2026-12-16',
      clicks: 0,
      impressions: 0,
      cost: 0,
      conversions: 0,
      conversionValue: 0,
    });
    expect(metrics[1]).toMatchObject({
      date: '2026-12-12',
      clicks: 7,
      conversions: 1,
      conversionValue: 99,
      leadQuality: 0.5,
    });
  });
});

describe('showcaseScenario', () => {
  const spec = showcaseScenario();

  it('is the Northwind Coffee account', () => {
    expect(spec.id).toBe('showcase');
    expect(spec.name).toBe('Northwind Coffee');
    expect(spec.targetCac).toBe(45);
    expect(spec.asOf).toBe('2026-12-16');
    expect(spec.currency).toBe('USD');
    expect(spec.brandTerms).toEqual(['northwind coffee', 'northwind coffee near me']);
  });

  it('stays small: 3 campaigns, 4 ad groups, 8 keywords, 12 search terms, 30 days', () => {
    expect(spec.campaigns).toHaveLength(3);
    const adGroups = spec.campaigns.flatMap((c) => c.adGroups);
    expect(adGroups).toHaveLength(4);
    expect(adGroups.flatMap((g) => g.keywords)).toHaveLength(8);
    expect(adGroups.flatMap((g) => g.searchTerms)).toHaveLength(12);
    const firstKeyword = adGroups[0]!.keywords[0]!;
    expect(firstKeyword.metrics).toHaveLength(30);
    expect(firstKeyword.metrics[0]!.date).toBe('2026-11-17');
    expect(firstKeyword.metrics[29]!.date).toBe('2026-12-16');
  });

  it('has a clean negative-keyword candidate: free coffee vouchers', () => {
    const term = findSearchTerm(spec, 'free coffee vouchers');
    const totals = sum(term.metrics);
    expect(totals.clicks).toBeGreaterThanOrEqual(38);
    expect(totals.clicks).toBeLessThanOrEqual(58);
    expect(totals.cost).toBeGreaterThanOrEqual(44);
    expect(totals.cost).toBeLessThanOrEqual(64);
    expect(totals.conversions).toBe(0);
    expect(totals.conversionValue).toBe(0);
    expect(term.metrics).toHaveLength(30);
  });

  it('has a clean pause candidate: wholesale coffee beans', () => {
    const keyword = findKeyword(spec, 'wholesale coffee beans');
    const totals = sum(keyword.metrics);
    expect(totals.cost).toBeGreaterThanOrEqual(spec.targetCac * 2);
    expect(totals.cost).toBeGreaterThanOrEqual(190);
    expect(totals.cost).toBeLessThanOrEqual(235);
    expect(totals.conversions).toBe(0);
    expect(keyword.metrics).toHaveLength(30);
  });

  it('has a high-value keep: single origin subscription', () => {
    const keyword = findKeyword(spec, 'single origin subscription');
    const totals = sum(keyword.metrics);
    expect(totals.conversions).toBeGreaterThan(0);
    expect(totals.conversionValue).toBeGreaterThan(totals.cost * 3);
  });

  it('has a low-volume recent dip term: single origin coffee', () => {
    const keyword = findKeyword(spec, 'single origin coffee');
    const totals = sum(keyword.metrics);
    expect(totals.clicks).toBeLessThan(30);
    expect(totals.conversions).toBe(0);
    const lastTwo = keyword.metrics.slice(-2);
    expect(lastTwo.every((m) => m.clicks === 0 && m.conversions === 0)).toBe(true);
  });

  it('has a conversion-lag term: coffee subscription deals', () => {
    const keyword = findKeyword(spec, 'coffee subscription deals');
    const lastThree = keyword.metrics.slice(-3);
    const earlier = keyword.metrics.slice(0, -3);
    expect(lastThree.every((m) => m.conversions === 0 && m.conversionValue === 0)).toBe(true);
    expect(sum(earlier).conversions).toBeGreaterThan(0);
    expect(sum(earlier).conversionValue).toBeGreaterThan(0);
  });

  it('has brand terms with poor stats', () => {
    for (const brandText of spec.brandTerms) {
      expect(findKeyword(spec, brandText)).toBeDefined();
    }
    const brand = findKeyword(spec, 'northwind coffee');
    const totals = sum(brand.metrics);
    expect(totals.conversions).toBe(0);
    expect(totals.cost).toBeGreaterThanOrEqual(spec.targetCac * 2);
  });

  it('has an existing negative "decaf"', () => {
    expect(spec.negatives).toEqual([
      {
        id: 'neg_decaf',
        keyword: 'decaf',
        matchType: 'broad',
        adGroupId: null,
        createdAt: '2026-11-16T00:00:00.000Z',
      },
    ]);
    expect(findSearchTerm(spec, 'decaf coffee beans')).toBeDefined();
  });

  it('has a low-quality search term', () => {
    const term = findSearchTerm(spec, 'cheap coffee samples');
    const totals = sum(term.metrics);
    expect(term.metrics.every((m) => m.leadQuality === 0.18)).toBe(true);
    expect(totals.clicks).toBeGreaterThan(0);
    expect(round2(totals.cost)).toBeGreaterThan(0);
  });
});
