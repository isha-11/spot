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
- `preventedLostLeads`, `preventedLostCostCents`: raw minus final collateral, summed per slot over slots where both views are scored. A slot whose final (or raw) view failed contributes nothing, so a failed final is never counted as prevented lost leads or cost.
- `harmfulExclusionCountChange`, `decisionAccuracyChange`, `excludePrecisionChange`, `wasteRecallChange`: final minus raw, `null` when either side is null.

## Limits

Exact matching is the approximation in `docs/negative-matching.md`. Scores say nothing about real Google Ads behaviour.

## Running it (`eval/intent/cli.ts`)

```
npx tsx eval/intent/cli.ts                       # offline dev: threshold and dictionary, no model, deterministic
npx tsx eval/intent/cli.ts --live --runs 3 --model openai/gpt-4o-mini --cost-cap 1
```

Flags: `--live`, `--runs N` (1 to 10, live only), `--model <id>`, `--cost-cap <usd>` (default 1), `--out`, `--trace-dir`.

- Dev is 20 cases; the split lives in `SEALED_IDS` and `DEV_IDS` and matches `eval/intent/README.md`. Dev loading reads only dev files.
- Systems: `threshold` and `dictionary` (offline, raw equals final), plus with `--live` `llm-raw` (raw prompt, raw equals final) and `spot` (Spot prompt; raw is the model output, final is `guardFindings` output). Models see only `case.input`, never labels, category or pair id.
- `--live` needs a real `LLM_PROVIDER` and the model must have a known price in `lib/llm/pricing.ts`, otherwise it refuses before any call. Before each call the projected cost (input length plus the largest output seen, or 4096 tokens) is checked against the cap; if it would exceed, the call is skipped and every remaining slot fails closed. Cost per call is the larger of the provider-reported cost and the cost from the price table.
- Output: `eval/intent/results/dev.json` offline, `dev-live.json` live, containing the summary plus per-query decisions (no reasons, no prompts). Live runs also write one trace per call under `eval/intent/traces/<timestamp>/` (gitignored: prompts and raw responses). `/evals` renders `dev-live.json` if present, else `dev.json`.
- Sealed (14 cases): `--suite sealed --live --confirm-sealed-once`, `--runs` must be 1. A `results/sealed.lock.json` is created (exclusively) before any call; if it or `sealed.json` exists the run is refused. The sealed report holds the summary only: no per-query content and no traces.
