# ESCI Phase 1 failure review (offline, 500-row run)

Manual read of titles and queries from the private run. No raw text, IDs or per-row hashes are included. The taxonomy is my judgment. Reasons and guard codes were not saved, so nothing here claims causation.

## 14 Exact false exclusions (final Spot)

| Observable pattern | n |
|---|---|
| Title conflicts with a query attribute (size, color, version, style, season) | 5 |
| Related but different product or line sharing key tokens | 5 |
| Brand absent, or query vague or euphemistic | 3 |
| Negation query, title contains the excluded feature | 1 |

- Raw excluded 13 and 1 was invalid. Overlap kept 7 and excluded 7.
- Many look like defensible exclusions that a lenient Exact label tolerates. The vague and brand-absent cases are the strongest counterexamples, and title-only evidence cannot settle them.
- All 14 had spot cost above guided cost, consistent with a second review step.

## 2 prevented false exclusions

Both pair a generic or typo-like query with a loosely related item, so exclusion was arguably defensible. This is weak evidence of a safety gain. Cost was unchanged for both.

## 23 Irrelevant downgrades (guided exclude → investigate)

| Observable pattern | n |
|---|---|
| Negation or price-cap query, title often contains the excluded thing | 8 |
| Same product type, spec or model mismatch | 5 |
| Shared tokens, different product or intent | 6 |
| Sentence-like or noisy query, unrelated title | 4 |

- All 23 look clearly non-Exact, so the downgrades read as lost Irrelevant recall. The strongest counterexamples are the negation and noisy-query groups.
- Raw excluded 21 and 2 were invalid. Overlap kept 12 and excluded 11.
- Spot cost exceeded guided for 4 of 23. This is an inference of verification calls, not proof. 19 changed without added cost.
- Independent frozen-guard surrogate: guardFindings on a synthetic exclude with a neutral reason and four citations gave 12 invalid_syntax, 3 unsupported_exclusion noncandidate and 8 eligible. Prose was not reconstructed. Of the 8, 4 showed step-2 cost and 4 did not (cause unknown). So most downgrades are not attributable to the verifier. Pre-verifier syntax or eligibility gating fits better.

## Limits

- Small samples from one run.
- Noisy labels, and Exact is lenient on variants.
- Titles only, forced single-SKU shops, possible contamination.
- Added cost is a weak proxy. Spot cost exceeded guided in 236 of 500 rows.

## Conclusion

The review does not show the verifier harms recall. The 2 prevented false exclusions are ambiguous, 14 remain, and most of the 23 downgrades look like correct exclusions. Negation queries are the largest group among the downgrades (8 of 23).

## Priority action

Separate query intent from executable negative eligibility before changing any safety rules. Write the design and audit first, with no new inference, tuning or heldout run.
