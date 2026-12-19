# ESCI external check: preregistration

Written before any prediction is run. No tuning, label leakage, or performance claims.

## Baseline

Spot baseline is tag `spot-pre-esci-v1` at `3a2500a`. It stays unchanged.

## Data

- Source: Amazon ESCI, `amazon-science/esci-data`, commit `7916cdf6ab75a462e77f20ab40428a10923998d5`.
- Use the official Git LFS media. Inputs are `examples` and `products` parquet, which contain both splits.
- Filter to `train` split, US locale, `large_version` only, before any sampling.
- Not used: test split, Home Depot, sealed access.

## Sample

- Hash seed: `spot-esci-v1`. Rows are ordered by hash, then taken greedily.
- Constraints: no duplicate query ids, no duplicate casefolded queries, no duplicate product ids.
- Queries are whitespace normalized, nonempty, at most 200 characters. Titles are at most 400 characters.
- Take 125 each of E, S, C, I (500 total).
- Blinded samples are stored separately from labels.

## Case construction

One product shop per row.

- Fact: "This shop sells only the product shown in its ad and on its product page."
- Ad headline and page title: the normalized product title, verbatim, treated as untrusted. All other copy is blank.
- Synthetic `asOf` 2026-01-01, 7-day cycle. 30 days, one click, $1 spend, zero leads.

## Arms

1. `dictionaryBaseline`, unchanged. Generic fact disadvantage.
2. `overlap`. Keep if at least 50% of unique lowercased letter/digit query tokens appear in the title. Otherwise exclude. An empty token set gives investigate.
3. `llm` raw.
4. Spot guided, before review.
5. Spot final.

## Run

Single pass. Temperature 0. Model `deepseek/deepseek-v4.1-flash`. Cost cap $1. Concurrency 8.

## Metrics

Primary:

- E false exclusion rate.
- I recall.
- E→keep and I→exclude strict accuracy, over the full denominator.
- Wilson 95% intervals for each proportion.
- Coverage.
- Paired gains and losses between arms.

S and C are descriptive only.

## Limitations

- Possible pretraining contamination from public ESCI data.
- No guarantees.
- Title-only proxy for relevance.
- Forced single-SKU shops.
- Results do not map to real blocks.
