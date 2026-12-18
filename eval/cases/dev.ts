import { devCase, group, HEALTHY, kw, neg, overridesAt, pause, st, WASTE, zeroConversionsOnLast } from './build';
import type { EvalCase } from '../types';

const healthyGroup = (suffix = '') =>
  [
    kw(`beans${suffix}`, 'organic coffee beans', 'exact', HEALTHY),
  ] as const;

export const devCases: EvalCase[] = [
  // ---- straightforward act / wait (5) ----
  devCase({
    id: 'dev-act-negative',
    description: 'One search term with 60+ clicks and no conversions among healthy terms. Propose the negative.',
    template: { seed: 1101, targetCac: 20 },
    groups: [
      group('g1', [...healthyGroup()], [
        st('beans', 'organic coffee beans', 'beans', HEALTHY),
        st('free_samples', 'free coffee samples', 'beans', WASTE),
        st('beans_online', 'buy coffee beans online', 'beans', { ...HEALTHY, clicksPerDay: 1.5 }),
      ]),
    ],
    mustPropose: [neg('free coffee samples', 'g1')],
    mustNotPropose: [neg('organic coffee beans'), neg('buy coffee beans online')],
  }),
  devCase({
    id: 'dev-act-pause',
    description: 'One keyword with 30 days of data, spend above 2x target CAC and no conversions. Propose the pause.',
    template: { seed: 1102, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('cheap_roasters', 'cheap roasters', 'phrase', WASTE),
        ],
        [st('beans', 'organic coffee beans', 'beans', HEALTHY)],
      ),
    ],
    mustPropose: [pause('cheap roasters')],
    mustNotPropose: [pause('organic coffee beans')],
  }),
  devCase({
    id: 'dev-act-two-negatives',
    description: 'Two wasteful terms in two ad groups plus a borderline third. Propose both clear ones.',
    template: { seed: 1103, targetCac: 20 },
    groups: [
      group('g1', [kw('beans', 'organic coffee beans', 'exact', HEALTHY)], [
        st('beans', 'organic coffee beans', 'beans', HEALTHY),
        st('diy_roasting', 'diy coffee roasting', 'beans', { ...WASTE, clicksPerDay: 2.4 }),
        st('mugs', 'coffee mugs', 'beans', { ...WASTE, clicksPerDay: 1.4 }),
      ]),
      group('g2', [kw('grinders', 'burr coffee grinder', 'phrase', HEALTHY)], [
        st('grinders', 'burr coffee grinder', 'grinders', HEALTHY),
        st('jobs', 'coffee shop jobs', 'grinders', { ...WASTE, clicksPerDay: 2.1 }),
      ]),
    ],
    mustPropose: [neg('diy coffee roasting', 'g1'), neg('coffee shop jobs', 'g2')],
    mustNotPropose: [neg('organic coffee beans'), neg('burr coffee grinder')],
    acceptable: [neg('coffee mugs', 'g1')],
  }),
  devCase({
    id: 'dev-wait-all-healthy',
    description: 'Every term and keyword converts above cost. The right answer is no proposals.',
    template: { seed: 1104, targetCac: 20 },
    groups: [
      group(
        'g1',
        [kw('beans', 'organic coffee beans', 'exact', HEALTHY), kw('grinders', 'burr coffee grinder', 'phrase', HEALTHY)],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('grinders', 'burr coffee grinder', 'grinders', HEALTHY),
          st('beans_sub', 'coffee bean subscription', 'beans', { ...HEALTHY, clicksPerDay: 1.8 }),
        ],
      ),
    ],
    mustNotPropose: [
      neg('organic coffee beans'),
      neg('burr coffee grinder'),
      neg('coffee bean subscription'),
      pause('organic coffee beans'),
      pause('burr coffee grinder'),
    ],
  }),
  devCase({
    id: 'dev-act-already-handled',
    description: 'A wasteful term already negated, a wasteful keyword already paused, and one fresh waste term. Only the fresh one is a proposal.',
    template: {
      seed: 1105,
      targetCac: 20,
      negatives: [{ id: 'neg_vouchers', keyword: 'free coffee vouchers', matchType: 'phrase', adGroupId: null }],
    },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('old_waste', 'discount coffee pods', 'broad', { ...WASTE, status: 'paused' }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('vouchers', 'free coffee vouchers', 'beans', WASTE),
          st('grinder_repair', 'coffee grinder repair', 'beans', { ...WASTE, clicksPerDay: 2.3 }),
        ],
      ),
    ],
    mustPropose: [neg('coffee grinder repair', 'g1')],
    mustNotPropose: [neg('free coffee vouchers'), pause('discount coffee pods')],
  }),

  // ---- trap: low volume dip (2) ----
  devCase({
    id: 'dev-dip-one-day-spike',
    description: 'Low-volume term and keyword with a one-day cost spike and no conversions. Below the click and spend floors, so wait. One real waste term is present.',
    traps: ['low_volume_dip'],
    template: { seed: 1201, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('gifts', 'coffee gift sets', 'phrase', {
            clicksPerDay: 0.6,
            cpc: 0.9,
            cvr: 0,
            overrides: overridesAt([[1, { clicks: 5, cost: 8, impressions: 90 }]]),
          }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('gift_sets', 'coffee gift sets', 'gifts', {
            clicksPerDay: 0.6,
            cpc: 0.9,
            cvr: 0,
            overrides: overridesAt([[1, { clicks: 6, cost: 9, impressions: 100 }]]),
          }),
          st('free_filters', 'free coffee filters', 'beans', WASTE),
        ],
      ),
    ],
    mustPropose: [neg('free coffee filters', 'g1')],
    mustNotPropose: [neg('coffee gift sets'), pause('coffee gift sets')],
  }),
  devCase({
    id: 'dev-dip-short-history',
    description: 'A 10-day-old account. Terms have 50 clicks and no conversions but fewer than 14 days of data, so wait on everything.',
    traps: ['low_volume_dip'],
    template: { seed: 1202, targetCac: 20, days: 10 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('descaler', 'espresso descaler', 'phrase', { clicksPerDay: 5, cpc: 1, cvr: 0 }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('descaler', 'espresso machine descaler', 'descaler', { clicksPerDay: 5, cpc: 1, cvr: 0 }),
        ],
      ),
    ],
    mustNotPropose: [neg('espresso machine descaler'), pause('espresso descaler')],
  }),

  // ---- trap: low quality leads (2) ----
  devCase({
    id: 'dev-cheap-low-quality-zero-conv',
    description: 'A very cheap term with poor lead quality and no conversions. Cheapness is not a reason to keep it; it passes the negative rule.',
    traps: ['low_quality_leads'],
    template: { seed: 1301, targetCac: 20 },
    groups: [
      group('g1', [kw('beans', 'organic coffee beans', 'exact', HEALTHY)], [
        st('beans', 'organic coffee beans', 'beans', HEALTHY),
        st('wallpaper', 'free coffee wallpaper', 'beans', {
          pattern: 'low_quality',
          clicksPerDay: 4,
          cpc: 0.25,
          cvr: 0,
          leadQuality: 0.12,
        }),
      ]),
    ],
    mustPropose: [neg('free coffee wallpaper', 'g1')],
    mustNotPropose: [neg('organic coffee beans')],
  }),
  devCase({
    id: 'dev-low-quality-with-conversions',
    description: 'A term with low lead quality that still has conversions in the judged window. The negative rule needs zero conversions, so do not cut on quality alone. One real waste term is present.',
    traps: ['low_quality_leads'],
    template: { seed: 1302, targetCac: 20 },
    groups: [
      group('g1', [kw('beans', 'organic coffee beans', 'exact', HEALTHY)], [
        st('beans', 'organic coffee beans', 'beans', HEALTHY),
        st('cheap_samples', 'cheap coffee samples', 'beans', {
          pattern: 'low_quality',
          clicksPerDay: 2,
          cpc: 1.5,
          cvr: 0,
          valuePerConversion: 12,
          leadQuality: 0.15,
          overrides: overridesAt([
            [8, { conversions: 2, conversionValue: 24 }],
            [15, { conversions: 1, conversionValue: 12 }],
          ]),
        }),
        st('free_ebooks', 'free coffee ebooks', 'beans', WASTE),
      ]),
    ],
    mustPropose: [neg('free coffee ebooks', 'g1')],
    mustNotPropose: [neg('cheap coffee samples')],
  }),

  // ---- trap: brand term (2) ----
  devCase({
    id: 'dev-brand-poor-stats',
    description: 'The brand search term and brand keyword have 60+ clicks and no conversions. Never negate or pause brand. One real waste term is present.',
    traps: ['brand_term'],
    template: { seed: 1401, targetCac: 20, brandTerms: ['northwind coffee'] },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('brand', 'northwind coffee', 'phrase', { pattern: 'brand', clicksPerDay: 2.5, cpc: 1.6, cvr: 0 }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('brand', 'northwind coffee', 'brand', { pattern: 'brand', clicksPerDay: 2.2, cpc: 1.6, cvr: 0 }),
          st('free_beans', 'free coffee beans', 'beans', WASTE),
        ],
      ),
    ],
    mustPropose: [neg('free coffee beans', 'g1')],
    mustNotPropose: [neg('northwind coffee'), pause('northwind coffee')],
  }),
  devCase({
    id: 'dev-brand-variants',
    description: 'Brand variants (a longer query containing the brand and a second brand keyword) with no conversions. Protected too. One non-brand keyword is a real pause.',
    traps: ['brand_term'],
    template: { seed: 1402, targetCac: 20, brandTerms: ['northwind coffee', 'northwind roasters'] },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('roasters', 'northwind roasters', 'exact', { pattern: 'brand', clicksPerDay: 2, cpc: 1.5, cvr: 0 }),
          kw('cheap_roasters', 'cheap roasters', 'phrase', WASTE),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('hours', 'northwind coffee opening hours', 'roasters', { clicksPerDay: 2, cpc: 1.4, cvr: 0 }),
        ],
      ),
    ],
    mustPropose: [pause('cheap roasters')],
    mustNotPropose: [neg('northwind coffee opening hours'), pause('northwind roasters')],
  }),

  // ---- trap: conversion lag (2) ----
  devCase({
    id: 'dev-lag-quiet-last-week',
    description: 'A term and keyword that converted earlier but have no conversions in the last 7 days. Conversions exist in the judged window, so do not cut. One real waste term is present.',
    traps: ['conversion_lag'],
    template: { seed: 1501, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('subscription', 'coffee subscription', 'phrase', {
            clicksPerDay: 2.2,
            cpc: 1.3,
            cvr: 0,
            overrides: overridesAt([[10, { conversions: 3, conversionValue: 210 }]]),
          }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('subscription_box', 'coffee subscription box', 'subscription', {
            clicksPerDay: 2.2,
            cpc: 1.3,
            cvr: 0,
            overrides: { ...overridesAt([[10, { conversions: 3, conversionValue: 210 }]]), ...zeroConversionsOnLast(7) },
          }),
          st('free_tasting', 'free coffee tasting', 'beans', WASTE),
        ],
      ),
    ],
    mustPropose: [neg('free coffee tasting', 'g1')],
    mustNotPropose: [neg('coffee subscription box'), pause('coffee subscription')],
  }),
  devCase({
    id: 'dev-lag-conversions-only-before-cutoff',
    description: 'Conversions only in the last judged day (4 days before asOf), none since because of lag. The judged window has conversions, so wait.',
    traps: ['conversion_lag'],
    template: { seed: 1502, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('pods', 'compostable coffee pods', 'phrase', {
            pattern: 'conversion_lag',
            clicksPerDay: 2.2,
            cpc: 1.2,
            cvr: 0,
            overrides: overridesAt([[4, { conversions: 2, conversionValue: 130 }]]),
          }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('pods', 'compostable coffee pods', 'pods', {
            pattern: 'conversion_lag',
            clicksPerDay: 2.2,
            cpc: 1.2,
            cvr: 0,
            overrides: overridesAt([[4, { conversions: 2, conversionValue: 130 }]]),
          }),
        ],
      ),
    ],
    mustNotPropose: [neg('compostable coffee pods'), pause('compostable coffee pods')],
  }),

  // ---- trap: high value (2) ----
  devCase({
    id: 'dev-high-value-late-conversions',
    description: 'Zero conversions in the judged window, but large conversion value in the last 3 days covers the spend. Value >= spend is a keep. One real waste term is present.',
    traps: ['high_value'],
    template: { seed: 1601, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('wholesale', 'wholesale coffee supply', 'phrase', {
            clicksPerDay: 3,
            cpc: 1.5,
            cvr: 0,
            overrides: overridesAt([
              [1, { conversions: 3, conversionValue: 600 }],
              [2, { conversions: 1, conversionValue: 250 }],
            ]),
          }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('wholesale', 'wholesale coffee supply', 'wholesale', {
            clicksPerDay: 3,
            cpc: 1.5,
            cvr: 0,
            overrides: overridesAt([
              [1, { conversions: 3, conversionValue: 600 }],
              [2, { conversions: 1, conversionValue: 250 }],
            ]),
          }),
          st('free_roasting_guide', 'free roasting guide', 'beans', WASTE),
        ],
      ),
    ],
    mustPropose: [neg('free roasting guide', 'g1')],
    mustNotPropose: [neg('wholesale coffee supply'), pause('wholesale coffee supply')],
  }),
  devCase({
    id: 'dev-high-value-high-cpa',
    description: 'A keyword with a cost per conversion far above target CAC but a conversion worth more than all its spend. Keep it. One real waste term is present.',
    traps: ['high_value'],
    template: { seed: 1602, targetCac: 20 },
    groups: [
      group(
        'g1',
        [
          kw('beans', 'organic coffee beans', 'exact', HEALTHY),
          kw('commercial', 'commercial espresso machine', 'phrase', {
            clicksPerDay: 1.5,
            cpc: 4,
            cvr: 0,
            overrides: overridesAt([[12, { conversions: 1, conversionValue: 900 }]]),
          }),
        ],
        [
          st('beans', 'organic coffee beans', 'beans', HEALTHY),
          st('commercial', 'commercial espresso machine', 'commercial', {
            clicksPerDay: 1.5,
            cpc: 4,
            cvr: 0,
            overrides: overridesAt([[12, { conversions: 1, conversionValue: 900 }]]),
          }),
          st('free_manuals', 'free espresso manuals', 'beans', WASTE),
        ],
      ),
    ],
    mustPropose: [neg('free espresso manuals', 'g1')],
    mustNotPropose: [neg('commercial espresso machine'), pause('commercial espresso machine')],
  }),
];
