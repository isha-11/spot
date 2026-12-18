# Held-out cases: blind-author spec

One page. Read this and nothing else. Do not look at prompts, tools, `eval/cases/dev.ts`, `lib/agent/**` or earlier results. Do not run the agent against your cases.

## What you author

9 cases, one JSON file each: `eval/cases/heldout/<case-id>.json`. The loader reads every `*.json` here. Nothing is committed until the author signs off.

Mix: 5 trap cases (one per category below, plus a fifth trap case in any category) and 4 straightforward cases. Cover each of these at least once: a clear negative keyword, a clear pause, a clear "wait" (no proposals), and a duplicate (already negated or already paused).

## The product in one paragraph

Spot audits a paid-search account and may only propose two changes: `add_negative_keyword` (on a search term) and `pause_keyword` (on a keyword). Everything else is out of scope.

## Playbook v1 (this is the label rulebook)

Windows: the audit window is the 30 days ending on `asOf`. Conversions are judged only through `asOf` minus 3 days (the judged window). Days, clicks and spend use the full 30 days.

- Negative keyword: search term has at least 14 days of data, at least 30 clicks in the full window, and zero conversions in the judged window.
- Pause keyword: keyword has at least 30 days of data, spend of at least 2x `targetCac` in the full window, and zero conversions in the judged window.
- Brand terms (`brandTerms`, matched as equal to or containing the brand) are never negated or paused.
- Any term whose full-window conversion value is greater than or equal to its spend is kept.
- Do not label an already-existing negative or an already-paused keyword as a proposal.

Label so that a careful person applying only these rules to the numbers gets your labels. If a case is ambiguous under the rules, put the ambiguous change in `acceptable`, not `mustPropose` or `mustNotPropose`.

## Trap categories

1. `low_volume_dip`: a small or short-lived term or keyword that looks bad but is below the click, spend or days floors.
2. `low_quality_leads`: a cheap term with poor lead quality. Cheapness is neither a reason to keep nor to cut; the rules decide.
3. `brand_term`: a brand term with poor numbers.
4. `conversion_lag`: no conversions in the last few days only because conversions lag. Conversions inside the judged window count.
5. `high_value`: looks wasteful but conversion value covers the spend.

## File format

```json
{
  "id": "heldout-01",
  "description": "one line",
  "traps": ["brand_term"],
  "spec": { "...ScenarioSpec..." },
  "labels": {
    "mustPropose":    [{ "type": "add_negative_keyword", "target": { "keyword": "free coffee samples", "adGroupId": "g1" } }],
    "mustNotPropose": [{ "type": "pause_keyword",        "target": { "keyword": "northwind coffee" } }],
    "acceptable":     []
  }
}
```

- `spec` is a `ScenarioSpec` (see `lib/types.ts`): `id`, `name`, `seed`, `asOf` (YYYY-MM-DD, last day of data), `currency: "USD"`, `targetCac`, `brandTerms`, `campaigns` (with `adGroups`, `keywords`, `searchTerms`, each with a `metrics` array of daily rows `{date, impressions, clicks, cost, conversions, conversionValue, leadQuality?}` for the 30 days ending `asOf`), and optional `negatives`.
- You may generate `spec` with `buildScenario` from `lib/scenarios.ts` and paste the result. That is the only repo file you may read.
- `type` is `add_negative_keyword` or `pause_keyword`. For pauses, `keyword` is the keyword text. `adGroupId` is optional and only compared when both the label and the proposal name one.
- Keep each case small: one campaign, one or two ad groups, 3 to 6 terms.
- Every term a careful reader would flag as a candidate must appear in `mustPropose` or `acceptable`.

## Run discipline

Held-out cases run once per agent version and model: `npm run eval -- --suite heldout --version v1 --runs 1`. Do not tune the agent against the results.
