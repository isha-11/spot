# Negative matching simulation

`lib/intent/matching.ts` is a deterministic, offline approximation used to
estimate the effect of proposed negative keywords. It makes no API calls and
performs no writes. It is **not** equivalent to Google Ads serving behavior.

## Source

Google Ads Help, "About negative keywords"
https://support.google.com/google-ads/answer/2453972 (fetched 2026-12-18).

## Semantics modeled (Search)

- Broad (default): blocked when the query contains all negative terms, any order; extra words allowed.
- Phrase: blocked when the terms appear contiguously in order; extra words allowed. `running shoe` does not match negative `running shoes`.
- Exact: blocked only when the query equals the terms, same order, no extra words.
- No close variants, plurals, synonyms: each must be added separately. Casing is ignored.
- `&` and accents are significant (`socks & shoes` != `socks and shoes`; `café` != `cafe`).
- Periods ignored; `+` mid-word ignored; `-term` tokens and `site:` dropped from the negative.
- Negatives with invalid symbols (`, ! @ % ^ ( ) = { } ; ~ \` < > ? \ |`) are treated as invalid and match nothing.
- Only the first 16 query words are considered.
- Scope: campaign negatives apply to rows with that `campaignId`; ad-group negatives to that `adGroupId`.

## Simulation

`simulateNegatives` de-duplicates rows by id, reports rows already blocked by
existing negatives in `alreadyBlockedIds`, and counts only incremental unique
rows (not already blocked) in `affectedIds`, cost and qualified leads.
Overlapping or duplicate proposals never double count. Non-finite or negative
numbers count as 0. `qualifiedLeads > 0` signals valuable collateral.

`isExecutableAdGroupNegative` is a pure predicate: only valid, ad-group
scoped, exact-match negatives are eligible for automatic execution.

## Limitations

- The help page's example tables lost their yes/no icons in text extraction; expected outcomes in tests follow the prose rules, not the rendered table.
- Not modeled: account-level and shared-list negatives, Performance Max/Display/Video behavior, search operators like `OR`, misspelling handling, `*` wildcard handling, and Google's exact query normalization (query punctuation handling here is a heuristic).
- Real search terms are often reported with Google's own normalization; the simulation uses the row text as given.
- Do not read results as a guarantee of what Google will block or serve.
