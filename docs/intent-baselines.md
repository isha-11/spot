# Intent baselines

Offline comparators in `eval/intent/baselines.ts`. Both take an `IntentInput` and return one `Finding` per query. They read only the input: no benchmark, held-out cases, traces or model calls, and no case-specific logic. Findings cite ids (query, fact, ad, page) and carry no generated metrics.

## thresholdBaseline

Rule: qualified leads > 0 -> `keep`; else 14+ days and 30+ clicks -> `exclude`; else `wait`.

Differences from the legacy scorer:
- Uses `qualifiedLeads == 0` as the only waste signal. No cost, CPA or budget weighting.
- No account-level context, existing-negative simulation or match-type choice.
- Never emits `mismatch` or `investigate`; it cannot see intent, ads or pages.
- Ignores `salesCycleDays`.

Limits: excludes relevant queries that simply have not converted; keeps irrelevant queries that got a stray lead.

## dictionaryBaseline

Order of reasoning per query:
1. Tokenise (lowercase, stopwords, light stemming, small generic synonym table).
2. Business facts containing negation cues ("do not", "never", "no", "without", ...) are negative; the rest positive. A fact matches when it shares at least half of the shorter token set.
3. Query matches both with equal specificity -> `investigate` with a question. The negative fact wins only if it shares strictly more tokens than the best positive fact.
4. Negative match -> `exclude` (cites the fact), unless the query has qualified leads, then `investigate` (lead protection).
5. Positive match: ad+page cover >= 50% of query tokens -> `keep`; otherwise `mismatch`, or `wait` when evidence is immature and there are no leads.
6. No match: leads -> `keep`; immature -> `wait`; otherwise `investigate` with a question.

Maturity: `daysObserved >= clamp(salesCycleDays, 14, 30)` and `clicks >= 10`.

Limits: purely lexical, so it misses paraphrase beyond the synonym table; negation detection is keyword based (a fact like "no setup fee" reads as negative); no scope handling inside a negative fact ("not X unless Y"); thresholds are fixed and untuned; coverage is token overlap, not semantic fit. Meant as a fair, general competitor, not a tuned one.

Tests: `tests/intent-baselines.test.ts` uses its own fixtures only.
