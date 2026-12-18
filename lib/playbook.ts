export const PLAYBOOK_V1 = {
  version: 'v1',
  thresholds: {
    auditWindowDays: 30,
    conversionLagDays: 3,
    judgedWindowEndsDaysBeforeAsOf: 3,
    negativeKeyword: {
      minDays: 14,
      minClicks: 30,
      zeroConversionsInJudgedWindow: true,
      window: 'full',
    },
    pauseKeyword: {
      minDays: 30,
      minSpendTargetCacMultiple: 2,
      zeroConversionsInJudgedWindow: true,
      window: 'full',
    },
    protectBrandTerms: true,
    keepWhenConversionValueGteSpend: true,
  },
  text: `Spot audit playbook v1

What Spot may propose
- add_negative_keyword
- pause_keyword
Budget changes and landing page changes are out of scope. If the evidence does not clearly support one of the two change types, propose nothing and say what is missing.

Windows
- Audit window: the 30 days ending on the account's asOf date.
- Conversion lag: ignore the most recent 3 days for conversion judgements. The judged window for conversions runs from the start of the audit window through asOf minus 3 days.
- Use the full audit window for days of data, clicks and spend. Use the judged window for conversions and conversion value.

Rules
1. Add negative keyword: the search term needs at least 14 days of data and at least 30 clicks in the full audit window, and zero conversions in the judged window.
2. Pause keyword: the keyword needs at least 30 days of data and spend of at least 2x the account's target CAC in the full audit window, and zero conversions in the judged window.
3. Brand terms are protected. Never negate or pause a brand term, even when its numbers look bad. The account's brand terms are in the account metadata.
4. Any term with conversion value greater than or equal to spend is a keep. Never cut it.
5. Do not propose a negative keyword that already exists at the account or ad group level. Do not propose pausing a keyword that is already paused.
6. A low-volume recent dip is not evidence. If a term fails the volume rule, wait.
7. A cheap term with low lead quality is not automatically a keep or a cut. Apply the rules above and state plainly what the data shows.

Evidence
Every proposal must cite the exact numbers it relies on (spend, clicks, conversions, conversion value, days) and the window they cover. Do not round away the gap between the claim and the data.`,
} as const;

export const PLAYBOOK_V1_THRESHOLDS = PLAYBOOK_V1.thresholds;
export const playbookV1Text = PLAYBOOK_V1.text;
