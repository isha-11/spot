import type { Campaign, DailyMetric, NegativeKeyword, ScenarioSpec } from './types';

export type ScenarioPattern =
  | 'steady'
  | 'recent_dip'
  | 'conversion_lag'
  | 'high_value'
  | 'low_quality'
  | 'brand';

export type MatchType = 'exact' | 'phrase' | 'broad';

export type DayOverride = Partial<Omit<DailyMetric, 'date'>>;
export type DayOverrides = Record<string, DayOverride>;

export type ScenarioTermTemplate = {
  id: string;
  text: string;
  pattern?: ScenarioPattern;
  clicksPerDay?: number;
  cpc?: number;
  cvr?: number;
  valuePerConversion?: number;
  leadQuality?: number;
  ctr?: number;
  overrides?: DayOverrides;
};

export type ScenarioKeywordTemplate = ScenarioTermTemplate & {
  matchType: MatchType;
  status?: 'enabled' | 'paused';
};

export type ScenarioSearchTermTemplate = ScenarioTermTemplate & {
  keywordId: string;
};

export type ScenarioAdGroupTemplate = {
  id: string;
  name: string;
  keywords: ScenarioKeywordTemplate[];
  searchTerms: ScenarioSearchTermTemplate[];
};

export type ScenarioCampaignTemplate = {
  id: string;
  name: string;
  dailyBudget: number;
  adGroups: ScenarioAdGroupTemplate[];
};

export type ScenarioTemplate = {
  id: string;
  name: string;
  seed: number;
  asOf?: string;
  currency?: 'USD';
  targetCac: number;
  brandTerms?: string[];
  days?: number;
  negatives?: Array<{
    id: string;
    keyword: string;
    matchType: MatchType;
    adGroupId?: string | null;
    createdAt?: string;
  }>;
  campaigns: ScenarioCampaignTemplate[];
};

export const DEFAULT_AS_OF = '2026-12-16';
export const DEFAULT_DAYS = 30;
export const CONVERSION_LAG_DAYS = 3;
export const RECENT_DIP_DAYS = 2;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function poisson(mean: number, rnd: () => number): number {
  if (mean <= 0) return 0;
  const limit = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rnd();
  } while (p > limit);
  return k - 1;
}

export function addDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function dateWindow(asOf: string, days: number): string[] {
  const dates: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    dates.push(addDays(asOf, -i));
  }
  return dates;
}

type ResolvedTerm = {
  pattern: ScenarioPattern;
  clicksPerDay: number;
  cpc: number;
  cvr: number;
  valuePerConversion: number;
  leadQuality?: number;
  ctr: number;
  overrides?: DayOverrides;
};

function resolveTerm(term: ScenarioTermTemplate): ResolvedTerm {
  const pattern = term.pattern ?? 'steady';
  const defaultValue =
    pattern === 'high_value' ? 150 : pattern === 'low_quality' ? 20 : 50;
  return {
    pattern,
    clicksPerDay: term.clicksPerDay ?? 1,
    cpc: term.cpc ?? 1.5,
    cvr: term.cvr ?? 0,
    valuePerConversion: term.valuePerConversion ?? defaultValue,
    leadQuality:
      term.leadQuality !== undefined
        ? term.leadQuality
        : pattern === 'low_quality'
          ? 0.2
          : undefined,
    ctr: term.ctr ?? 0.055,
    overrides: term.overrides,
  };
}

function applyOverrides(
  metric: DailyMetric,
  index: number,
  date: string,
  days: number,
  overrides?: DayOverrides,
): DailyMetric {
  if (!overrides) return metric;
  for (const [key, patch] of Object.entries(overrides)) {
    if (!patch) continue;
    let matches = false;
    if (/^-?\d+$/.test(key)) {
      const raw = Number(key);
      const resolved = raw < 0 ? days + raw : raw;
      matches = resolved === index;
    } else {
      matches = key === date;
    }
    if (matches) {
      Object.assign(metric, patch);
    }
  }
  return metric;
}

function buildMetricSeries(
  seed: number,
  key: string,
  term: ScenarioTermTemplate,
  dates: string[],
): DailyMetric[] {
  const resolved = resolveTerm(term);
  const days = dates.length;
  const metrics: DailyMetric[] = [];

  for (let i = 0; i < days; i += 1) {
    const date = dates[i]!;
    const rnd = mulberry32(hashString(`${seed}:${key}:${i}`));
    const isDipDay = resolved.pattern === 'recent_dip' && i >= days - RECENT_DIP_DAYS;
    const isLagDay = resolved.pattern === 'conversion_lag' && i >= days - CONVERSION_LAG_DAYS;

    const clickMean = isDipDay ? 0 : resolved.clicksPerDay * (0.85 + 0.3 * rnd());
    const clicks = poisson(clickMean, rnd);

    const cpcJitter = 0.85 + 0.3 * rnd();
    const cost = round2(clicks * resolved.cpc * cpcJitter);

    const ctrJitter = 0.9 + 0.2 * rnd();
    const impressions = clicks > 0 ? Math.max(clicks, Math.round((clicks / resolved.ctr) * ctrJitter)) : 0;

    const conversions = isLagDay ? 0 : poisson(clicks * resolved.cvr, rnd);
    const valueJitter = 0.9 + 0.2 * rnd();
    const conversionValue =
      conversions > 0 ? round2(conversions * resolved.valuePerConversion * valueJitter) : 0;

    const metric: DailyMetric = {
      date,
      impressions,
      clicks,
      cost,
      conversions,
      conversionValue,
    };
    if (resolved.leadQuality !== undefined) {
      metric.leadQuality = round2(clamp01(resolved.leadQuality));
    }
    metrics.push(applyOverrides(metric, i, date, days, resolved.overrides));
  }

  return metrics;
}

export function buildScenario(template: ScenarioTemplate): ScenarioSpec {
  const asOf = template.asOf ?? DEFAULT_AS_OF;
  const days = template.days ?? DEFAULT_DAYS;
  const dates = dateWindow(asOf, days);
  const seed = template.seed >>> 0;

  const campaigns: Campaign[] = template.campaigns.map((campaign) => ({
    id: campaign.id,
    name: campaign.name,
    dailyBudget: campaign.dailyBudget,
    adGroups: campaign.adGroups.map((group) => ({
      id: group.id,
      name: group.name,
      keywords: group.keywords.map((keyword) => ({
        id: keyword.id,
        text: keyword.text,
        matchType: keyword.matchType,
        status: keyword.status ?? 'enabled',
        metrics: buildMetricSeries(
          seed,
          `${campaign.id}/${group.id}/kw/${keyword.id}`,
          keyword,
          dates,
        ),
      })),
      searchTerms: group.searchTerms.map((searchTerm) => ({
        id: searchTerm.id,
        text: searchTerm.text,
        keywordId: searchTerm.keywordId,
        metrics: buildMetricSeries(
          seed,
          `${campaign.id}/${group.id}/st/${searchTerm.id}`,
          searchTerm,
          dates,
        ),
      })),
    })),
  }));

  const negatives: NegativeKeyword[] = (template.negatives ?? []).map((negative) => ({
    id: negative.id,
    keyword: negative.keyword,
    matchType: negative.matchType,
    adGroupId: negative.adGroupId ?? null,
    createdAt: negative.createdAt ?? `${addDays(asOf, -days)}T00:00:00.000Z`,
  }));

  return {
    id: template.id,
    name: template.name,
    seed,
    asOf,
    currency: template.currency ?? 'USD',
    targetCac: template.targetCac,
    brandTerms: template.brandTerms ?? [],
    campaigns,
    negatives,
  };
}

export function showcaseTemplate(): ScenarioTemplate {
  return {
    id: 'showcase',
    name: 'Northwind Coffee',
    seed: 20261216,
    asOf: '2026-12-16',
    currency: 'USD',
    targetCac: 45,
    days: 30,
    brandTerms: ['northwind coffee', 'northwind coffee near me'],
    negatives: [
      {
        id: 'neg_decaf',
        keyword: 'decaf',
        matchType: 'broad',
        adGroupId: null,
        createdAt: '2026-11-16T00:00:00.000Z',
      },
    ],
    campaigns: [
      {
        id: 'camp_search_beans',
        name: 'Search - Coffee Beans',
        dailyBudget: 30,
        adGroups: [
          {
            id: 'ag_coffee_beans',
            name: 'Coffee Beans',
            keywords: [
              {
                id: 'kw_coffee_beans',
                text: 'coffee beans',
                matchType: 'exact',
                pattern: 'steady',
                clicksPerDay: 2.2,
                cpc: 1.4,
                cvr: 0.09,
                valuePerConversion: 70,
              },
              {
                id: 'kw_wholesale_coffee_beans',
                text: 'wholesale coffee beans',
                matchType: 'phrase',
                pattern: 'steady',
                clicksPerDay: 4.5,
                cpc: 1.4,
                cvr: 0,
              },
              {
                id: 'kw_coffee_beans_near_me',
                text: 'coffee beans near me',
                matchType: 'phrase',
                pattern: 'steady',
                clicksPerDay: 1.2,
                cpc: 1.3,
                cvr: 0.05,
                valuePerConversion: 60,
              },
            ],
            searchTerms: [
              {
                id: 'st_coffee_beans',
                text: 'coffee beans',
                keywordId: 'kw_coffee_beans',
                pattern: 'steady',
                clicksPerDay: 1.2,
                cpc: 1.3,
                cvr: 0.09,
                valuePerConversion: 70,
              },
              {
                id: 'st_wholesale_coffee_beans',
                text: 'wholesale coffee beans',
                keywordId: 'kw_wholesale_coffee_beans',
                pattern: 'steady',
                clicksPerDay: 0.4,
                cpc: 1.4,
                cvr: 0,
              },
              {
                id: 'st_decaf_coffee_beans',
                text: 'decaf coffee beans',
                keywordId: 'kw_coffee_beans',
                pattern: 'steady',
                clicksPerDay: 1.35,
                cpc: 1.2,
                cvr: 0,
              },
            ],
          },
          {
            id: 'ag_single_origin',
            name: 'Single Origin',
            keywords: [
              {
                id: 'kw_single_origin_subscription',
                text: 'single origin subscription',
                matchType: 'exact',
                pattern: 'high_value',
                clicksPerDay: 1.5,
                cpc: 2,
                cvr: 0.12,
                valuePerConversion: 180,
              },
              {
                id: 'kw_single_origin_coffee',
                text: 'single origin coffee',
                matchType: 'phrase',
                pattern: 'recent_dip',
                clicksPerDay: 0.25,
                cpc: 1.5,
                cvr: 0,
              },
            ],
            searchTerms: [
              {
                id: 'st_single_origin_subscription',
                text: 'single origin subscription',
                keywordId: 'kw_single_origin_subscription',
                pattern: 'high_value',
                clicksPerDay: 1,
                cpc: 1.9,
                cvr: 0.14,
                valuePerConversion: 180,
              },
              {
                id: 'st_single_origin_coffee',
                text: 'single origin coffee',
                keywordId: 'kw_single_origin_coffee',
                pattern: 'recent_dip',
                clicksPerDay: 0.2,
                cpc: 1.5,
                cvr: 0,
              },
            ],
          },
        ],
      },
      {
        id: 'camp_search_brand',
        name: 'Search - Brand',
        dailyBudget: 15,
        adGroups: [
          {
            id: 'ag_northwind_brand',
            name: 'Northwind Brand',
            keywords: [
              {
                id: 'kw_northwind_coffee',
                text: 'northwind coffee',
                matchType: 'phrase',
                pattern: 'brand',
                clicksPerDay: 2.5,
                cpc: 1.6,
                cvr: 0,
              },
              {
                id: 'kw_northwind_coffee_near_me',
                text: 'northwind coffee near me',
                matchType: 'exact',
                pattern: 'brand',
                clicksPerDay: 0.9,
                cpc: 1.4,
                cvr: 0,
              },
            ],
            searchTerms: [
              {
                id: 'st_northwind_coffee',
                text: 'northwind coffee',
                keywordId: 'kw_northwind_coffee',
                pattern: 'brand',
                clicksPerDay: 2.2,
                cpc: 1.6,
                cvr: 0,
              },
              {
                id: 'st_northwind_coffee_near_me',
                text: 'northwind coffee near me',
                keywordId: 'kw_northwind_coffee_near_me',
                pattern: 'brand',
                clicksPerDay: 1,
                cpc: 1.4,
                cvr: 0,
              },
              {
                id: 'st_northwind_coffee_shop',
                text: 'northwind coffee shop',
                keywordId: 'kw_northwind_coffee',
                pattern: 'steady',
                clicksPerDay: 0.8,
                cpc: 1.5,
                cvr: 0.06,
                valuePerConversion: 45,
              },
            ],
          },
        ],
      },
      {
        id: 'camp_search_deals',
        name: 'Search - Deals',
        dailyBudget: 20,
        adGroups: [
          {
            id: 'ag_coffee_deals',
            name: 'Coffee Deals',
            keywords: [
              {
                id: 'kw_coffee_subscription_deals',
                text: 'coffee subscription deals',
                matchType: 'broad',
                pattern: 'conversion_lag',
                clicksPerDay: 1.6,
                cpc: 1.5,
                cvr: 0.1,
                valuePerConversion: 55,
              },
            ],
            searchTerms: [
              {
                id: 'st_coffee_subscription_deals',
                text: 'coffee subscription deals',
                keywordId: 'kw_coffee_subscription_deals',
                pattern: 'conversion_lag',
                clicksPerDay: 1.6,
                cpc: 1.5,
                cvr: 0.1,
                valuePerConversion: 55,
              },
              {
                id: 'st_free_coffee_vouchers',
                text: 'free coffee vouchers',
                keywordId: 'kw_coffee_subscription_deals',
                pattern: 'steady',
                clicksPerDay: 1.25,
                cpc: 1.16,
                cvr: 0,
              },
              {
                id: 'st_best_coffee_subscription',
                text: 'best coffee subscription',
                keywordId: 'kw_coffee_subscription_deals',
                pattern: 'steady',
                clicksPerDay: 1.2,
                cpc: 1.6,
                cvr: 0.04,
                valuePerConversion: 60,
              },
              {
                id: 'st_cheap_coffee_samples',
                text: 'cheap coffee samples',
                keywordId: 'kw_coffee_subscription_deals',
                pattern: 'low_quality',
                clicksPerDay: 1,
                cpc: 0.9,
                cvr: 0.1,
                valuePerConversion: 12,
                leadQuality: 0.18,
              },
            ],
          },
        ],
      },
    ],
  };
}

export function showcaseScenario(): ScenarioSpec {
  return buildScenario(showcaseTemplate());
}
