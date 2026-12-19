# ESCI Phase 1 failure review (offline, 500-row run)

Manual read of titles and queries. No raw text, IDs or per-row hashes are included. The taxonomy is my exploratory judgment, and the counts are descriptive. Reasons and guard codes were not saved, so nothing here claims causation.

## 14 Exact false exclusions (final Spot)

| Observable pattern | n |
|---|---|
| Title conflicts with a query attribute (size, color, version, style, season) | 5 |
| Related but different product or line sharing key tokens | 5 |
| Brand absent, or query vague or euphemistic | 3 |
| Negation query, title contains the excluded feature | 1 |

- Raw excluded 13, and 1 was a mismatch. Overlap kept 7 and excluded 7.
- Titles may lack evidence available to annotators. Rows are scored as labelled, so these remain errors.
- The vague and brand-absent cases fit no pattern well.
- All 14 had spot cost above guided cost, consistent with a second review step.

## 2 prevented false exclusions

Both pair a generic or typo-like query with a loosely related item. Two rows are too few to show a safety gain. Cost was unchanged for both.

## 23 Irrelevant downgrades (guided exclude → investigate)

| Observable pattern | n |
|---|---|
| Negation or price-cap query, title often contains the excluded thing | 8 |
| Same product type, spec or model mismatch | 5 |
| Shared tokens, different product or intent | 6 |
| Sentence-like or noisy query, unrelated title | 4 |

- All 23 are labelled Irrelevant, so each downgrade is a lost Irrelevant exclusion as scored. The title-contradicts-query cases in the negation and noisy-query groups are the strongest counterexamples to any claim that downgrading was warranted.
- Raw excluded 21, and 2 were mismatch. Overlap kept 12 and excluded 11.
- Spot cost exceeded guided for 4 of 23. This is an inference of verification calls, not proof. 19 changed without added cost.
- Independent frozen-guard surrogate: guardFindings on a synthetic exclude with a neutral reason and four citations gave 12 invalid_syntax, 3 unsupported_exclusion noncandidate and 8 eligible. Of the 8, 4 showed step-2 cost and 4 did not (cause unknown). So most downgrades are not attributable to the verifier. Pre-verifier syntax or eligibility gating fits better.

## Limits

- Small samples from one run. Titles may lack evidence available to annotators. Labels are scored as given.
- Title-only, single-SKU shops, possible contamination.
- Added cost is a weak proxy. Spot cost exceeded guided in 236 of 500 rows.

## Conclusion

The review does not show the verifier harms recall. The 2 prevented false exclusions are too few to interpret, 14 false exclusions remain, and the 23 downgrades are lost Irrelevant exclusions. Negation or price-cap queries are the largest group among the downgrades (8 of 23).

## Priority action

Separate query intent from executable negative eligibility before changing any safety rules.
