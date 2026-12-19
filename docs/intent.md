# Intent auditor: contracts and migration map

Not a PRD. `PRD.md`, `CONTRACTS.md`, `docs/decisions.md` and `docs/eval-protocol.md` are legacy (v0/v1). v0/v1 behaviour is the regression baseline (git tag `spot-v1-baseline`); do not rewrite it, add alongside it. The benchmark was frozen at tag `spot-intent-benchmark-v1`. Setup and limits: `README.md`.

## Where things are
| Topic | File |
|---|---|
| Benchmark cases, labels, split | `eval/intent/README.md` |
| Benchmark CLI, scoring, sealed lock | `docs/intent-scoring.md` (`npx tsx eval/intent/cli.ts`) |
| Offline baselines | `docs/intent-baselines.md` |
| Negative-match simulation | `docs/negative-matching.md` |
| Guard (post-model checks; order: deterministic protections, exclusion evidence in `lib/intent/support.ts`, claim grounding in `lib/intent/claims.ts`; reports `interventions` codes) | `lib/intent/guard.ts` |
| Revalidation before write | `lib/intent/revalidate.ts` |

## Optional second check (`lib/intent/verify.ts`, `lib/intent/review.ts`)
`reviewFindings` runs the guard, asks one batched model call about the exclusions the guard flagged as candidates, then guards again with the confirmed ids. Both the product worker (`worker/intent.ts`) and the benchmark's `spot` system use it. It exists because the lexical support check misses paraphrases. A candidate is confirmed only with a cited business fact id and a quote that is a complete, unhedged statement of that fact, and the original finding must have cited the same fact. The call never sees the first decision or reason. It is a model judgement from the same model as the first call, so it is a second opinion, not independent proof. In the worker, a provider error or unusable recording on the second step falls back to the guard-only result; a reached run cost cap stops the turn with `run_cap_reached`. Elsewhere, malformed output, an oversized context or more than the candidate cap also leave the guard-only result in place. It never creates an action.

## Structural vs semantic checks
Code checks structure: schema, id existence, one finding per query, citation ids, safe negative syntax, simulated collateral, and no ungrounded numbers or savings claims in reasons. Malformed or incomplete model output is rejected as a whole. It does not check that a reason is true or that a cited item supports it. Citation validity in scores is structural only; semantic quality is judged by labels on synthetic cases, which are one author's judgment.

## Question the product answers
Is a paid-search click wrong traffic, or right traffic sent to the wrong destination? Per query the decision is one of `exclude | keep | mismatch | investigate | wait`.

## Division of labour
- LLM: classifies intent. Output is a `Finding` per query citing fact/query/ad/page ids, plus a missing-context `question` when it says `investigate`. It is told to avoid repeating metrics, prices and sales-cycle durations and to make no savings claims; sizes and schedules cited from the input are allowed. The guard checks prose for ungrounded numbers.
- LLM, second step: for exclusions the guard could not match lexically, one optional confirmation call (see above).
- Code: computes metrics, safety, collateral and grouped review. Thresholds live in code only, not in contracts.
- Executable action: only exact ad-group negatives, after human approval and revalidation against current state.

## Exports of `lib/intent/contracts.ts`
| Export | Kind | Notes |
|---|---|---|
| `DECISIONS`, `DecisionSchema`, `Decision` | const/zod/type | the five decisions |
| `CASE_CATEGORIES` | const | context, destination, uncertainty, collateral, maturity, adversarial |
| `FactSchema`, `BusinessSchema`, `QuerySchema`, `AdSchema`, `PageSchema`, `ExpectedSchema` | zod | building blocks, all strict (unknown keys rejected) |
| `IntentInputSchema`, `IntentInput` | zod/type | model input; no `expected`, so no answer labels |
| `IntentCaseSchema`, `IntentCase` | zod/type | input + `expected`; eval case |
| `FindingSchema`, `Finding` | zod/type | `{queryId, decision, reason, factIds, question?}`; `question` required iff `investigate` |
| `citableIds(input)` | fn | set of fact, query, ad and page ids |
| `checkFindings(input, findings)` | fn | returns problem strings: unknown/duplicate/missing query, unknown citation |

Validation: ids unique per collection (facts, queries, ads, pages); `query.adId` -> ad, `ad.pageId` -> page; `asOf` real `YYYY-MM-DD`; `expected` covers every query exactly once with no unknown ids; counts are non-negative integers; `salesCycleDays` positive. No numeric thresholds (e.g. minimum clicks, leads <= clicks) are encoded here.

## Keep (durable scaffolding)
Worker (`worker/`), event/trace pipeline (`lib/events.ts`), API routes, mock ads service (`services/mock-ads`), applier, db migrations, LLM roles/pricing (`lib/llm`), eval harness (`eval/`).

## Current state
- Decisions are approve or reject only (`app/api/proposals/[id]/decision/route.ts`); only owned sandbox intent exclusions are decidable.
- Executable change: exact, ad-group-scoped negative keyword, revalidated against current account state before writing.
- Sandbox ownership: accounts, turns, audits and decisions are checked against the visitor cookie.

## Legacy code still present
Kept as the v0/v1 baseline and not removed: pause handling and playbook in `lib/types.ts`, `lib/validator.ts`, `lib/playbook.ts`, `lib/applier.ts`, the legacy runner and eval harness, `scripts/demo-kill-worker.sh`, and the `agentVersion` / ledger UI pieces. Removing them is separate work.
