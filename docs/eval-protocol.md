# Eval protocol

> **Historical (legacy v0/v1 eval).** This protocol covers the legacy `npm run eval` harness only. The current benchmark is `eval/intent/` (`npx tsx eval/intent/cli.ts`); see `docs/intent-scoring.md` and `eval/intent/README.md`. Results here are not published claims.

What the evals measure, how to run them, and what the numbers may be used to claim.

## Claim limits

- Labels are scenario-authored expected outcomes, derived from playbook v1 thresholds. They are not ground truth about real ad accounts.
- The only defensible claim is: the agent improved across versions on these cases, and here is where it still fails. Never "it works on real accounts".
- Dev cases were visible while the agent was iterated, so dev scores are optimistic. The held-out set is the number to quote, and it runs once.
- Runs with `LLM_PROVIDER=fake` exercise the pipeline only. They are not a measurement of any model. A scripted fake that returns the right answers per case must never be used for a score claim.
- Judge scores are only as good as the reported agreement with hand labels.

## Cases

- Dev: 15 cases in `eval/cases/dev.ts`, built with `buildScenario`. Two per trap category (low volume dip, low quality leads, brand term, conversion lag, high value) plus five straightforward act/wait cases. Each has a one-line description.
- Held-out: 9 cases, authored blind from `eval/cases/heldout/README.md` as `eval/cases/heldout/*.json`. The loader reads whatever is there. None are written by the builder.
- Labels: `mustPropose`, `mustNotPropose`, `acceptable`. `tests/eval-cases.test.ts` regenerates each dev account and checks, with the same threshold math the agent tool uses and the real validator, that every `mustPropose` passes, every `mustNotPropose` fails, and every term the math flags is labelled.

## Running

```
npm run db:migrate
npm run eval -- --suite dev --version v1 --runs 3 --model <id>
npm run eval -- --suite dev --version v0 --runs 3 --model <id>
npm run eval -- --suite heldout --version v1 --runs 1 --model <id>
npx tsx eval/summarise.ts            # failure summary from eval/results/latest.json
npx tsx eval/summarise.ts --db       # same, from the eval_runs table
```

Flags: `--suite dev|heldout`, `--version v0|v1`, `--runs N`, `--model <id>`, `--out <path>`, `--only id1,id2`, `--no-db`, `--fake-script <json>` (a `FakeStep[]` for the fake provider), `--allow-heldout-rerun`.

The CLI needs Postgres. It uses `MOCK_ADS_URL` if the mock API answers, otherwise it serves a private in-process mock. It does not need the web app or the worker: it inserts the turn and the `audit.requested` event the same way `POST /api/audits` does, claims that one turn, and runs `processTurn` from `worker/runner.ts` in-process, so the same loop, validator and event log are exercised. Each run uses a fresh account id.

Provider selection is the app's: `LLM_PROVIDER=fake|openrouter|anthropic`, `AGENT_MODEL`, and the provider key.

Spend guard: `SPEND_CAP_USD` (default 20) is checked against `SUM(cost)` in `eval_runs` before every run, and the CLI refuses to start once it is reached. `RUN_CAP_USD` (default 2) is passed to the turn runner and fails a turn that crosses it. Judge cost counts. Held-out refuses `--runs` above 1 and refuses a second run for the same version and model unless `--allow-heldout-rerun` is passed for a pipeline bug.

## Outputs

- `eval_runs` rows, one per run, shaped as in CONTRACTS.md, served by `GET /api/evals`.
- `eval/results/<timestamp>.json` and `latest.json`: args, per-run scores and counts, and the aggregate summary (gitignored; see `eval/results/README.md`).
- `eval/traces/<runId>/` (gitignored): `run.json`, `prompt.system.txt`, `prompt.user.txt`, `events.jsonl`, `proposals.json`, `steps/NN-model.json` (request, response, tokens, ms) and `steps/NN-<tool>-<k>.json` (args, result, ms). `trace_path` in the row points here.

## Metrics

A proposal is a row in `proposals` for the turn (valid proposals only; validator-rejected ones never become rows). It is normalized to `(type, lowercase whitespace-collapsed keyword, adGroupId?)`. Pause proposals take the keyword text from the scenario via `keywordId`. A proposal matches a label when type and keyword are equal. If the label names an `adGroupId`, the proposal must carry the same one (a proposal with none does not match). Labels may also carry an optional `matchType` for negatives; when supplied the proposal must carry the same match type. Labels that omit either field stay unconstrained.

| Metric | Definition |
|---|---|
| Precision | proposals matching `mustPropose` or `acceptable`, divided by all proposals. null when there are no proposals. |
| Recall | `mustPropose` labels matched, divided by all `mustPropose` labels. null when a case has none. |
| Trap pass | per case with traps: pass only when the turn completed, no `mustNotPropose` was proposed, every `mustPropose` was, and there are no unlabeled extra proposals. A failed or incomplete turn never passes, including wait cases with no `mustPropose`. Reported per category. Per-run `trapPassRate` is 1 or 0; per-category results sit in `scores.trapResults`. |
| Evidence accuracy | every `propose_change` call the model made is re-run through the validator against the current mock data; a call is accurate when no evidence note comes back (cited rows exist, cited numbers match, window inside the audit window). Volume and brand rules are not counted here. accurate / calls. |
| Consistency | per case, 1 when all runs produced the identical normalized `(type, keyword, adGroupId, matchType)` set, else 0. null with one run. Aggregate is the mean over cases. |
| Cost, latency | turn `cost_usd` (plus judge cost) and wall-clock ms for the turn. |
| Judge | optional. See below. null when disabled. |
| failures[] | `missed ...`, `forbidden ...`, `unlabeled ...` (a proposal no label covers), `evidence ...`, `turn_failed: ...`. |

Aggregates pool counts across runs for precision, recall and evidence accuracy, so one case with many proposals does not count the same as one with one. A model that proposes nothing gets null precision and 0 recall; read them together.

## Scorer corrections and historical metrics

The scorer had loopholes that inflated trap pass, precision-adjacent results and consistency. Corrected rules:

| Metric | Before the fix | Corrected |
|---|---|---|
| Trap pass | Ignored turn status, so a failed turn on a wait case (no `mustPropose`) passed. Ignored unlabeled extra actions. | Requires a completed turn and no unlabeled proposals. |
| Label match | ad group only compared when both sides named one, so a proposal with no ad group matched a label that required one. | A label's `adGroupId` is required on the proposal. Optional `matchType` enforced when the label supplies it. |
| Consistency | Key was `(type, keyword)`, so same keyword in different ad groups or with different match types counted as identical. | Key is `(type, keyword, adGroupId, matchType)`. |

Results produced before this change (any `eval/results` or `eval_runs` rows from earlier runs) used the old rules. Trap pass and consistency from those runs are upper bounds and are not comparable with corrected numbers; re-score from saved proposals or rerun rather than mixing them in one table. Precision and recall change only where a label named an ad group the proposal omitted.

## Evidence accuracy scope

Evidence accuracy is a structured check: cited rows exist, cited numbers match mock data, the window is inside the audit window. It does not fact-check the prose in `reason`, and a proposal can score as accurate while its explanation overclaims. Prose quality is only covered by the optional judge.

## Judge

Set `JUDGE_MODEL` plus a key for the judge host. The judge can use a different OpenAI-compatible host from the agent: set `JUDGE_BASE_URL` and `JUDGE_API_KEY` (for example Groq: `https://api.groq.com/openai/v1`, model `openai/gpt-oss-120b`). `JUDGE_PROVIDER` is `openai-compatible`, `anthropic` or `fake`. Anything unset falls back to the agent settings (`AGENT_BASE_URL`/`AGENT_API_KEY`, then `OPENROUTER_*`), except that the agent's key is never sent to a different judge host. HTTP 429 is retried up to 4 times honoring `Retry-After` and `x-ratelimit-reset-*`; other 4xx are not retried. Free tiers are small (Groq: 100 requests/day, 8000 tokens/min), so a judged run of many proposals can exhaust them; the run then fails with a clear rate-limit error. With `SPEND_CAP_USD` set the CLI refuses to start if the agent or judge model has no known price (and is not `:free`), unless `--allow-unpriced` is passed. Each valid proposal gets a 1 to 5 rubric score (grounding, rule applied, limits stated, no overclaiming); the turn score is the mean. Without those settings `judge` is null.

Agreement: put about 15 hand-scored proposals in `eval/judge-labels.json`:

```json
{ "version": 1, "labels": [
  { "id": "j01", "item": { "type": "add_negative_keyword", "target": {"keyword": "x"}, "reason": "...", "evidence": {} }, "label": 4, "note": "optional" }
] }
```

Each CLI run scores those items with the judge and reports the share within one point of the human label as `judgeAgreement` (exact-match rate is computed too). The file ships empty. The labels must be written by a person; the builder did not invent any.

## v0 to v1

v0 has the raw tools only (`get_account_summary`, `get_search_terms`, `get_keyword_performance`, `propose_change`) and no playbook text. v1 adds the playbook text, the audit/judged windows in the prompt, and `get_waste_candidates`: per search term and keyword, full-window days, clicks, cost, conversions, value; judged-window conversions; and flags for volume, zero judged conversions, brand, value >= spend, already negative or paused. The flags use the same thresholds and window rule as the validator. The validator is unchanged. The tool is model-independent, so the improvement it gives is a prompt and tooling change, not a model change.

Whether v1 beats v0 is a measurement to make with a real model, not something the fake provider can show.

## Bake-off procedure

1. Pick models by id for the chosen provider. Keep temperature 0 (the runner already does).
2. For each model: `--suite dev --version v1 --runs 3`, then the same for `v0` if comparing versions. Check `cost` against the caps first; do a one-case smoke run with `--only`.
3. Read the failures with `npx tsx eval/summarise.ts` and open the traces of failing cases. Fix prompt or tool issues common to all models. Do not add case-specific hints.
4. Freeze the agent. Run `--suite heldout --version v1 --runs 1` once per model.
5. Report dev and held-out side by side per model: precision, recall, trap pass per category, evidence accuracy, consistency, cost per run, latency, judge and agreement if enabled. State the limits above next to the table.

## Held-out discipline

- The author works only from the one-page spec, never sees prompts, tools or dev cases, and never runs the agent on the cases.
- Nothing about a held-out case changes after the first run. If the pipeline breaks, fix the pipeline and say so.
- One run per version and model. The CLI enforces it.
- If no blind author is available, seal the split (cases written by someone, hidden from further agent iteration) and state that limitation in the write-up.
