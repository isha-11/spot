import type { Finding, IntentInput } from './contracts';
import { showcaseFindings, showcaseInput } from './showcase';

export type DemoStoryId = 'northwind' | 'northpeak' | 'coolbreeze';
export type DemoStory = { input: IntentInput; findings: Finding[] };

/**
 * Hand-authored illustrations for the demo. The inputs are adapted from two
 * synthetic development cases; the findings are written by hand to show what a
 * review looks like and are not model results.
 */

function northpeakInput(): IntentInput {
  const ad = (id: string, headline: string, description: string) => ({
    id,
    headline,
    description,
    pageId: 'page_northpeak_sleeves',
  });
  return {
    business: {
      id: 'northpeak_bags',
      version: 1,
      name: 'Northpeak Bags',
      salesCycleDays: 7,
      facts: [
        { id: 'f_tablet_sleeves', text: 'Sells padded tablet sleeves in 8, 10 and 11 inch sizes.' },
        { id: 'f_no_laptop_sleeves', text: 'Does not sell laptop sleeves.' },
      ],
    },
    asOf: '2026-11-18',
    queries: [
      {
        id: 'q_13_inch_laptop_sleeve',
        text: '13 inch laptop sleeve',
        adGroupId: 'ag_laptop_sleeves',
        adId: 'ad_sleeves_and_cases',
        clicks: 64,
        costCents: 3200,
        qualifiedLeads: 0,
        daysObserved: 40,
      },
      {
        id: 'q_10_inch_tablet_sleeve',
        text: '10 inch tablet sleeve',
        adGroupId: 'ag_tablet_sleeves',
        adId: 'ad_tablet_sleeves',
        clicks: 41,
        costCents: 1640,
        qualifiedLeads: 3,
        daysObserved: 40,
      },
    ],
    ads: [
      ad('ad_sleeves_and_cases', 'Sleeves and Cases', 'Protective sleeves for your devices.'),
      ad('ad_tablet_sleeves', 'Tablet Sleeves 8 to 11 Inch', 'Slim padded sleeves for tablets.'),
    ],
    pages: [
      {
        id: 'page_northpeak_sleeves',
        title: 'Northpeak Sleeves',
        body: 'Padded sleeves and cases for portable devices. Free returns within 30 days.',
      },
    ],
  };
}

function northpeakFindings(): Finding[] {
  return [
    {
      queryId: 'q_13_inch_laptop_sleeve',
      decision: 'exclude',
      reason:
        'Northpeak does not sell laptop sleeves, and this search has not produced a single qualified lead. The broad ad invites it, so every click is wasted.',
      factIds: ['q_13_inch_laptop_sleeve', 'f_no_laptop_sleeves', 'ad_sleeves_and_cases'],
    },
    {
      queryId: 'q_10_inch_tablet_sleeve',
      decision: 'keep',
      reason: 'Tablet sleeves are still sold in this size, the ad speaks to them directly and the search brings in qualified leads.',
      factIds: ['q_10_inch_tablet_sleeve', 'f_tablet_sleeves', 'ad_tablet_sleeves'],
    },
  ];
}

function coolbreezeInput(): IntentInput {
  return {
    business: {
      id: 'coolbreeze_hvac',
      version: 1,
      name: 'CoolBreeze HVAC',
      salesCycleDays: 3,
      facts: [
        { id: 'f_emergency_repair', text: '24/7 emergency repair for residential AC units and furnaces.' },
        { id: 'f_replacement', text: 'Also installs replacement systems with financing offers.' },
      ],
    },
    asOf: '2026-11-25',
    queries: [
      {
        id: 'q_emergency_ac_repair_tonight',
        text: 'emergency ac repair tonight',
        adGroupId: 'ag_emergency_repair',
        adId: 'ad_residential_ac_services',
        clicks: 33,
        costCents: 5940,
        qualifiedLeads: 2,
        daysObserved: 30,
      },
      {
        id: 'q_ac_replacement_financing',
        text: 'ac replacement financing',
        adGroupId: 'ag_replacement_financing',
        adId: 'ad_ac_replacement_offers',
        clicks: 27,
        costCents: 4590,
        qualifiedLeads: 1,
        daysObserved: 30,
      },
    ],
    ads: [
      {
        id: 'ad_residential_ac_services',
        headline: 'Residential AC Services',
        description: 'Comfort for your home.',
        pageId: 'page_replacement_financing',
      },
      {
        id: 'ad_ac_replacement_offers',
        headline: 'AC Replacement Offers',
        description: 'Finance a new system.',
        pageId: 'page_replacement_financing',
      },
    ],
    pages: [
      {
        id: 'page_emergency_repair',
        title: '24/7 Emergency AC Repair',
        body: 'Technicians on call all night for broken air conditioners. Call now for a dispatch.',
      },
      {
        id: 'page_replacement_financing',
        title: 'AC Replacement and Financing',
        body: 'New systems with 0% financing for qualified homeowners.',
      },
    ],
  };
}

function coolbreezeFindings(): Finding[] {
  return [
    {
      queryId: 'q_emergency_ac_repair_tonight',
      decision: 'mismatch',
      reason:
        'Emergency repair is a core service and this search is already bringing in leads, but the ad sends people to the replacement and financing page. A dedicated repair page with a dispatch path exists. Point the ad there instead of blocking the search.',
      factIds: [
        'q_emergency_ac_repair_tonight',
        'f_emergency_repair',
        'ad_residential_ac_services',
        'page_replacement_financing',
        'page_emergency_repair',
      ],
    },
    {
      queryId: 'q_ac_replacement_financing',
      decision: 'keep',
      reason: 'Replacement with financing is offered, the ad promises it and the page delivers it.',
      factIds: ['q_ac_replacement_financing', 'f_replacement', 'ad_ac_replacement_offers', 'page_replacement_financing'],
    },
  ];
}

const STORIES: Record<DemoStoryId, () => DemoStory> = {
  northwind: () => ({ input: showcaseInput(), findings: showcaseFindings() }),
  northpeak: () => ({ input: northpeakInput(), findings: northpeakFindings() }),
  coolbreeze: () => ({ input: coolbreezeInput(), findings: coolbreezeFindings() }),
};

/** Fresh, independent copy of a demo story on every call. */
export function demoStory(id: DemoStoryId): DemoStory {
  const build = STORIES[id];
  if (!build) throw new Error(`unknown demo story ${String(id)}`);
  return structuredClone(build());
}
