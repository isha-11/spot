# Intent auditor: contracts and migration map

Not a PRD. `PRD.md` and `CONTRACTS.md` are legacy. v0/v1 behaviour is the regression baseline (git tag `spot-v1-baseline`); do not rewrite it, add alongside it.

## Question the product answers
Is a paid-search click wrong traffic, or right traffic sent to the wrong destination? Per query the decision is one of `exclude | keep | mismatch | investigate | wait`.

## Division of labour
- LLM: classifies intent. Output is a `Finding` per query citing fact/query/ad/page ids, plus a missing-context `question` when it says `investigate`. It emits no numbers.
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
Worker (`worker/`), event/trace pipeline (`lib/events.ts`, `components/EventStream.tsx` as secondary), API routes, mock ads service (`services/mock-ads`), applier/validator, db migrations, LLM roles/pricing (`lib/llm`), eval harness (`eval/`).

## Cleanup targets (flagged, not done in this block)
| Target | Where seen |
|---|---|
| Active pause actions | `lib/types.ts`, `lib/validator.ts`, `lib/playbook.ts`, `lib/applier.ts`: restrict executable changes to exact ad-group negatives |
| Free edit of proposals | `app/api/proposals/[id]/decision/route.ts` (`action: 'edit'`, `editedPayload`), `components/ProposalCard.tsx` (`editing`, `buildEditedPayload`) |
| Raw event log as primary UI | `components/EventStream.tsx` used by `components/TurnView.tsx`; demote behind grouped review |
| Standalone ledger | `app/ledger/`, `app/api/ledger/`, `components/LedgerDetail.tsx`, `tests/ledger.test.ts`; fold into case/review view |
| Version selector | `agentVersion` grouping in `components/aggregate.ts`, `components/TurnView.tsx`, `app/evals/page.tsx` |
| Sandbox ownership | `lib/demo.ts` (`sandboxAccountId` hashes a client visitor id; `ensureSandbox`) and `app/api/demo/sandbox/route.ts`: ensure every approve/apply path checks the account belongs to the visitor |

## Migration order (suggested)
1. Contracts (this block). 2. Eval cases as `IntentCase` JSON validated by the schema. 3. LLM classifier producing `Finding[]`, checked by `checkFindings`. 4. Code metrics/safety/collateral and grouped review. 5. Narrow executable actions, then remove cleanup targets above.
