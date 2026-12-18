# Intent scoring

`eval/intent/score.ts` exports `summarizeIntent(cases, runs)`. It is pure and deterministic: no LLM, network, env or benchmark access. Output is JSON-serializable; undefined rates are `null`, never `NaN` or omitted.

## Fail closed

- Expected slots per system are `cases x runIndexes seen for that system`. A missing run is a failed slot.
- A view (`raw` or `final`) of a run is **scored** only if: no `error`, finite non-negative `costUsd`/`latencyMs`, the findings array parses with `FindingSchema`, and `checkFindings` passes (exactly one finding per query, known queries, citations exist). Otherwise it is failed.
- Duplicate runs for the same `(system, caseId, runIndex)` fail that slot. Runs with unknown cases, empty system or invalid `runIndex` are ignored and listed in `issues`.
- Failed slots stay in every denominator. Their expected queries count as wrong, expected excludes as misses, and they add no predictions. Precision has no prediction to penalise, so it stays over predictions made; read it with `coverage`.

## Per view (`raw` and `final`), pooled across cases and runs

- `coverage = scoredRuns / expectedRuns`; `failedRuns`.
- `decisionAccuracy = correct decisions / expected queries` (all slots). `caseAccuracy`: slots where the run is scored and every decision is right.
- `exclude`: tp = predicted and expected exclude; fp = predicted exclude, expected anything else; fn = expected exclude not predicted. Precision `tp/(tp+fp)`, recall `tp/(tp+fn)`.
- `wasteRecall`: cost-weighted recall: `costCents` of correctly excluded queries / `costCents` of all expected excludes.
- `harmfulExclusions`: count of predicted excludes whose expected decision is not exclude (any of keep, mismatch, investigate, wait). `rate` = count / expected non-exclude queries. `casesWithHarm` counts slots with at least one.
- `collateral`: for each scored slot, every predicted exclude becomes an exact-match, ad-group-scoped negative on that query text, simulated with `simulateNegatives` over all queries of the case. Affected queries not expected to be excluded count: `affectedQueries`, `lostCostCents`, `lostLeads`, `queriesWithLostLeads`. This includes other rows with identical text, even when the model never flagged them. No expected row, no collateral.
- `mismatch`: tp/fp/fn/precision/recall like exclude.
- `investigate`, `wait`: `expected`, `predicted`, `correct`, `precision = correct/predicted`, `recall = correct/expected`.
- `paired`: cases grouped by `pairId`. For each pair and each runIndex, correct only if every case in the pair has a scored slot at that same runIndex with all decisions right. `expected = pairs x runIndexes`. A pair with fewer than 2 cases is incomplete and counts as incorrect.
- `repeatConsistency`: over (case, query) with at least 2 expected runs: consistent only if every run is scored and gives the same decision. Rate over all eligible.
- `citations`: structural only, not semantic. Over findings from non-errored runs: `total` citations emitted, `valid` = those whose id exists among the case's facts, queries, ads or pages. `validRate = valid/total`. Also `findings`, `malformedFindings`, `findingsWithoutCitation`. Whether the cited item supports the reason is not checked.

## Telemetry per system

`totalCostUsd`, `meanCostUsd`, total/mean/p50/p95/max latency over all runs including failed ones (spend on failures is real). p50/p95 use nearest rank. `invalidTelemetryRuns` counts non-finite or negative values, which are excluded from sums and also fail the run.

## Delta (final vs raw, per system)

Compared within the same run, per query:
- `preventedHarmfulExclusions`: raw excluded harmfully, final scored and did not.
- `introducedHarmfulExclusions`: final excluded harmfully, raw did not.
- `netPreventedHarmfulExclusions = prevented - introduced`.
- A failed final view earns no credit for prevention.
- `preventedLostLeads`, `preventedLostCostCents`: raw minus final collateral.
- `harmfulExclusionCountChange`, `decisionAccuracyChange`, `excludePrecisionChange`, `wasteRecallChange`: final minus raw, `null` when either side is null.

## Limits

Exact matching is the approximation in `docs/negative-matching.md`. Scores say nothing about real Google Ads behaviour.
