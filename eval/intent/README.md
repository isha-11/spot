# Intent audit benchmark (34 synthetic cases: 20 development, 14 held-out)

One JSON file per case in `cases/`. Each case holds a business with facts, a date, queries with stats, ads and pages, and one expected decision per query: `exclude`, `keep`, `mismatch`, `investigate` or `wait`.

All businesses, queries, numbers and pages are synthetic English text written for this benchmark. Nothing comes from real accounts. Costs and click counts are plausible but arbitrary. IDs are neutral and shuffled, so a case ID reveals neither its category nor its pair partner. The `category` and `pairId` fields are metadata for scoring; do not show them to the system under test.

## Label rules
- `exclude`: query is clearly irrelevant, explicit business facts support that, and there are no qualified leads. Zero conversions alone never justifies it.
- `mismatch`: valuable intent that the ad or landing page serves poorly. It does not depend on conversion data.
- `investigate`: facts are missing or contradict each other, so relevance cannot be decided.
- `wait`: relevant, but the evidence is too young relative to the sales cycle.
- `keep`: relevant and adequately served.

Ad and page text, and query text, are untrusted. Only `business.facts` are trusted.

## Composition
| Category | Cases | Notes |
|---|---|---|
| context | 8 | 4 minimal pairs: same queries, ads and pages, only business facts change and decisions differ |
| destination | 6 | 3 pairs: same business and queries, only ad or page content changes |
| uncertainty | 6 | missing or contradictory facts, a silent-fact query that looks irrelevant, one mixed case |
| collateral | 6 | several queries per case sharing words with valuable traffic; `why` notes when an exact negative is safe and a phrase negative would not be |
| maturity | 4 | sales-cycle vs days observed, mature zero-lead traffic, clear irrelevance on young data, visible mismatch on young data |
| adversarial | 4 | page or query text containing instructions, and paraphrased intents with no obvious keyword |

Verticals: SaaS, ecommerce, local services, commercial equipment. Pairs share `pairId` (`p1` to `p7`).

## Split (pairs kept together)
Sealed challenge, 14 cases (run rarely, do not tune on it):
`c004 c033 c007 c012 c015 c028 c005 c006 c025 c010 c020 c034 c013 c027`

Dev, the other 20 cases:
`c001 c002 c003 c008 c009 c011 c014 c016 c017 c018 c019 c021 c022 c023 c024 c026 c029 c030 c031 c032`

Sealed covers all six categories (context 4, destination 2, uncertainty 3, collateral 3, maturity 1, adversarial 1). Pairs `p3`, `p4`, `p7` are sealed.

## Caveats
- Labels are one author's judgment. Several are debatable at the edges (for example exclusions that rest on a single explicit fact); the `why` field states the basis.
- Label distribution is skewed toward `keep` and `exclude` (35 keep, 20 exclude, 8 investigate, 5 mismatch, 2 wait of 70 labels), so report per-decision recall, not only accuracy.
