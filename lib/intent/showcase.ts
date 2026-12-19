import { dateWindow } from '../scenarios';
import type { Campaign, DailyMetric, ScenarioSpec } from '../types';
import type { Finding, IntentInput } from './contracts';

const AS_OF = '2026-12-16';
const WINDOW_DAYS = 30;
const LEAD_VALUE_DOLLARS = 2500;
const SHOWCASE_BUSINESS_ID = 'northwind_coffee';
const SHOWCASE_KEYWORD = 'commercial espresso machine';
const AD_GROUP_NAMES: Record<string, string> = {
  ag_commercial_machines: 'Commercial Espresso Machines',
};

function groupLabel(groupId: string): string {
  return groupId
    .replace(/^ag_/, '')
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function showcaseInput(): IntentInput {
  const q = (
    id: string,
    text: string,
    clicks: number,
    costCents: number,
    qualifiedLeads: number,
    daysObserved = WINDOW_DAYS,
    adId = 'ad_commercial_machines',
  ) => ({
    id,
    text,
    adGroupId: 'ag_commercial_machines',
    adId,
    clicks,
    costCents,
    qualifiedLeads,
    daysObserved,
  });
  return {
    business: {
      id: 'northwind_coffee',
      version: 1,
      name: 'Northwind Coffee',
      salesCycleDays: 45,
      facts: [
        { id: 'f_product', text: 'Sells new commercial espresso equipment to cafes, restaurants and offices.' },
        { id: 'f_market', text: 'Sells and installs only in the United States.' },
        { id: 'f_financing', text: 'Offers equipment financing to commercial buyers.' },
        { id: 'f_no_residential', text: 'Does not sell residential or home espresso machines.' },
        { id: 'f_no_training', text: 'Does not offer barista training or courses.' },
        { id: 'f_no_jobs', text: 'Is not hiring through ads and has no job listings.' },
        { id: 'f_leasing', text: 'Offers leasing on commercial espresso machines.' },
      { id: 'f_install', text: 'Offers free installation on commercial machine orders.' },
      ],
    },
    asOf: AS_OF,
    queries: [
      q('q_commercial_espresso_machine', 'commercial espresso machine', 140, 63000, 9),
      q('q_commercial_machine_free_installation', 'commercial espresso machine free installation', 60, 27000, 5),
      q('q_free_espresso_machine_home', 'free espresso machine for home', 85, 29750, 0),
      q('q_home_espresso_machine', 'home espresso machine for kitchen', 70, 21000, 0),
      q('q_barista_training_course', 'barista training course', 45, 15750, 0),
      q('q_espresso_machine_jobs', 'espresso machine technician jobs', 25, 8750, 0),
      q('q_espresso_machine_financing', 'espresso machine financing for cafe', 40, 17000, 1, WINDOW_DAYS, 'ad_financing'),
      q('q_refurbished_commercial_machine', 'refurbished commercial espresso machine', 30, 13500, 0),
      q('q_commercial_machine_lease', 'commercial espresso machine lease', 6, 2700, 0, 4),
    ],
    ads: [
      {
        id: 'ad_commercial_machines',
        headline: 'Commercial Espresso Machines',
        description: 'New commercial espresso machines for your cafe. Free installation.',
        pageId: 'page_generic_home',
      },
      {
        id: 'ad_financing',
        headline: 'Espresso Machine Financing for Cafes',
        description: 'Finance your commercial espresso machine with monthly payments.',
        pageId: 'page_generic_home',
      },
    ],
    pages: [
      {
        id: 'page_generic_home',
        title: 'Northwind Coffee: Commercial Espresso Equipment',
        body: 'Browse our range of new commercial espresso machines and grinders. Leasing is available and installation is free on commercial machine orders. Request a quote to speak with a specialist.',
      },
    ],
  };
}

export function showcaseFindings(): Finding[] {
  const ad = 'ad_commercial_machines';
  const page = 'page_generic_home';
  return [
    {
      queryId: 'q_commercial_espresso_machine',
      decision: 'keep',
      reason: 'Core commercial intent that matches the product, with qualified leads coming in.',
      factIds: ['q_commercial_espresso_machine', 'f_product', ad, page],
    },
    {
      queryId: 'q_commercial_machine_free_installation',
      decision: 'keep',
      reason:
        'The word free here refers to the installation offer. This is a commercial buyer and it produces qualified leads, so a broad block on free would hurt it.',
      factIds: ['q_commercial_machine_free_installation', 'f_install', 'f_product', ad, page],
    },
    {
      queryId: 'q_free_espresso_machine_home',
      decision: 'exclude',
      reason: 'A consumer looking for a free home machine. Northwind sells commercial equipment only and has produced no qualified leads from it.',
      factIds: ['q_free_espresso_machine_home', 'f_no_residential', 'f_product', ad],
    },
    {
      queryId: 'q_home_espresso_machine',
      decision: 'exclude',
      reason: 'Residential intent, which Northwind does not serve.',
      factIds: ['q_home_espresso_machine', 'f_no_residential', ad],
    },
    {
      queryId: 'q_barista_training_course',
      decision: 'exclude',
      reason: 'The searcher wants training, which is not offered.',
      factIds: ['q_barista_training_course', 'f_no_training', ad],
    },
    {
      queryId: 'q_espresso_machine_jobs',
      decision: 'exclude',
      reason: 'Job seekers rather than buyers, and there are no listings to show them.',
      factIds: ['q_espresso_machine_jobs', 'f_no_jobs', ad],
    },
    {
      queryId: 'q_espresso_machine_financing',
      decision: 'mismatch',
      reason:
        'Financing is offered and the buyer is a fit, but the generic landing page never mentions it. Fix the destination instead of blocking the query.',
      factIds: ['q_espresso_machine_financing', 'f_financing', 'ad_financing', page],
    },
    {
      queryId: 'q_refurbished_commercial_machine',
      decision: 'investigate',
      reason: 'The business facts describe new equipment but do not say whether refurbished units are sold. Blocking would be a guess.',
      factIds: ['q_refurbished_commercial_machine', 'f_product', ad, page],
      question: 'Does Northwind sell refurbished commercial espresso machines?',
    },
    {
      queryId: 'q_commercial_machine_lease',
      decision: 'wait',
      reason:
        'This query is new and the sales cycle is long, so the absence of leads so far is not evidence. Revisit after a full sales cycle.',
      factIds: ['q_commercial_machine_lease', 'f_leasing', 'f_product', ad, page],
    },
  ];
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Splits an integer total across weights; the parts always sum to the total. */
function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i]! += 1;
    left -= 1;
  }
  return parts;
}

function series(
  seedKey: string,
  dates: string[],
  daysObserved: number,
  clicks: number,
  costCents: number,
  leads: number,
): DailyMetric[] {
  const n = dates.length;
  const start = n - Math.min(daysObserved, n);
  const salt = hash(seedKey);
  const weights = dates.map((_, i) => (i < start ? 0 : 1 + ((i * 7 + salt) % 5)));
  const dayClicks = distribute(clicks, weights);
  const dayCents = distribute(costCents, dayClicks);
  const leadWeights = dayClicks.map((c) => c);
  const dayLeads = new Array<number>(n).fill(0);
  const ranked = leadWeights
    .map((c, i) => ({ c, i }))
    .filter((x) => x.c > 0)
    .sort((a, b) => b.c - a.c || a.i - b.i);
  for (let k = 0; k < leads && ranked.length > 0; k += 1) {
    dayLeads[ranked[k % ranked.length]!.i]! += 1;
  }
  return dates.map((date, i) => ({
    date,
    impressions: Math.round(dayClicks[i]! / 0.06),
    clicks: dayClicks[i]!,
    cost: dayCents[i]! / 100,
    conversions: dayLeads[i]!,
    conversionValue: dayLeads[i]! * LEAD_VALUE_DOLLARS,
  }));
}

function sumSeries(parts: DailyMetric[][]): DailyMetric[] {
  return parts[0]!.map((m, i) => {
    const cents = parts.reduce((a, p) => a + Math.round(p[i]!.cost * 100), 0);
    return {
      date: m.date,
      impressions: parts.reduce((a, p) => a + p[i]!.impressions, 0),
      clicks: parts.reduce((a, p) => a + p[i]!.clicks, 0),
      cost: cents / 100,
      conversions: parts.reduce((a, p) => a + p[i]!.conversions, 0),
      conversionValue: parts.reduce((a, p) => a + p[i]!.conversionValue, 0),
    };
  });
}

/** Aligns an intent input with the mock ads API. Campaign id is the business id. */
export function scenarioForIntent(input: IntentInput, accountId: string): ScenarioSpec {
  const dates = dateWindow(input.asOf, WINDOW_DAYS);
  const groupIds = [...new Set(input.queries.map((x) => x.adGroupId))];
  const adGroups: Campaign['adGroups'] = groupIds.map((groupId) => {
    const qs = input.queries.filter((x) => x.adGroupId === groupId);
    const keywordId = `kw_${groupId}`;
    const showcase = input.business.id === SHOWCASE_BUSINESS_ID;
    const topQuery = [...qs].sort((a, b) => b.clicks - a.clicks)[0];
    const searchTerms = qs.map((x) => ({
      id: x.id,
      text: x.text,
      keywordId,
      metrics: series(x.id, dates, x.daysObserved, x.clicks, x.costCents, x.qualifiedLeads),
    }));
    return {
      id: groupId,
      name: showcase ? (AD_GROUP_NAMES[groupId] ?? groupId) : groupLabel(groupId),
      keywords: [
        {
          id: keywordId,
          text: showcase ? SHOWCASE_KEYWORD : (topQuery?.text ?? groupLabel(groupId)),
          matchType: 'broad' as const,
          status: 'enabled' as const,
          metrics: sumSeries(searchTerms.map((t) => t.metrics)),
        },
      ],
      searchTerms,
    };
  });
  return {
    id: accountId,
    name: input.business.name,
    seed: hash(`${accountId}:${input.business.id}`),
    asOf: input.asOf,
    currency: 'USD',
    targetCac: 600,
    brandTerms: [input.business.name.toLowerCase()],
    campaigns: [
      {
        id: input.business.id,
        name: `Search - ${input.business.name}`,
        dailyBudget: 250,
        adGroups,
      },
    ],
    negatives: [],
  };
}
