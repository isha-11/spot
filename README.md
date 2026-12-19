# Spot

**A dog who audits ad accounts. He shows his evidence.**

Spot decides, per search query, whether a paid-search click is wrong traffic or right traffic sent to the wrong destination. A model classifies intent from business facts, the query, the ad and the landing page. Code does everything else. A person approves or rejects each proposed exclusion, and only then does an exact ad-group negative keyword reach the account.

Details: `docs/intent.md`.

## How it works

1. **Classify.** The model returns one finding per query: `exclude`, `keep`, `mismatch`, `investigate` or `wait`, with a reason and citations (fact, query, ad and page ids). It emits no numbers. For `investigate` it asks a missing-context question; an answer becomes a new business fact (version + 1) and the next audit uses it.
2. **Guard.** Deterministic code checks the findings: schema and citations, an exclusion citing the query and a business fact, no qualified leads on the query, safe exact-negative syntax, not already blocked, no other query affected by the simulated negative, then that a cited business fact explicitly excludes the query (`lib/intent/support.ts`), then that numbers and savings claims in the reason and question are grounded in the cited evidence (`lib/intent/claims.ts`). An exclusion that fails is downgraded to `investigate` and the blocked reason is stored. Malformed output downgrades every query. The product worker makes one model call per audit and runs this guard only.
3. **Approve or reject.** A person approves or rejects each proposal with an optional note. There is no editing, no pausing and no auto-apply. Only the visitor who owns the sandbox account can decide.
4. **Revalidate, then write.** Before any write, the Applier re-checks the proposal against the current account (ownership, existing negatives, the audit fingerprint). A change in state makes the proposal `stale` instead of writing.
5. **Read back.** The only executable action is an exact-match, ad-group-scoped negative keyword. The Applier sends it with an idempotency key, retries 429 and 5xx, and reads the account back. The ledger stores requested and confirmed side by side.

Turns are durable. Every step is an event in Postgres, a worker claims a turn with a lease, and a replacement worker resumes from the event log. Browsers watch live over SSE.

## Architecture

```
 browser --HTTP/SSE--> Next.js app (UI, API routes, SSE over LISTEN/NOTIFY)
                              |
                              v
                          Postgres  (turns, events, audits, proposals, decisions, ledger)
                              ^
                              | claim with lease, append events
                          Worker (separate process)
                            interpret -> guard -> proposals ; Applier loop
                              |
                              v
                       Mock Ads API (separate service, in-memory)
```

`lib/intent/` holds contracts, the guard, negative-match simulation, revalidation and the store. `eval/intent/` holds the benchmark. Legacy v0/v1 code (`lib/agent`, `lib/validator.ts`, `eval/` outside `eval/intent/`) remains as the regression baseline.

## Run it locally

Requirements: Node 26, npm, Docker (for Postgres).

```bash
npm install
cp .env.example .env
docker compose up -d          # or: docker-compose up -d
npm run db:migrate
npm run mock                  # Mock Ads API on :4100
npm run dev                   # web on :3000
npm run worker                # in another terminal
npm run seed                  # showcase account, no model calls
```

Check it:

```bash
curl localhost:3000/api/health
curl localhost:3000/api/showcase
curl localhost:3000/api/demo/status
```

Checks: `npm run typecheck`, `npm test` (DB-backed tests skip when Postgres is unreachable), `npm run build`.

### Model configuration

`.env.example` sets `LLM_PROVIDER=fake`. The fake provider returns no findings (it is not valid JSON for the classifier), so a **live audit fails** with it. With `fake` only the showcase, sandbox replay, approvals and the test suite work. Do not use `fake` to judge the audit.

For real audits set the same values on **both** the web app and the worker (they read the environment independently; the web records the model on the turn, the worker calls it):

- `LLM_PROVIDER`: `openrouter` or `anthropic`. Other values fall back to `fake`.
- `OPENROUTER_API_KEY` (and optionally `OPENROUTER_BASE_URL`) or `ANTHROPIC_API_KEY`. The key is used by the worker. `AGENT_BASE_URL` / `AGENT_API_KEY` override the OpenRouter ones; `JUDGE_*` is only for evals (`.env.example`).
- `AGENT_MODEL`. If empty, the OpenRouter default is `deepseek/deepseek-v4.1-flash`. Use a model priced in `lib/llm/pricing.ts`: an unpriced model is recorded at cost 0, which makes every cap below ineffective.
- `RUN_CAP_USD`: per-turn cap, enforced by the worker.
- `DEMO_DAILY_CAP_USD`, `DEMO_AUDITS_PER_HOUR`: demo caps, enforced by the web app when an audit is requested.
- `SPEND_CAP_USD`: global cap, enforced only by the legacy eval CLI.

### The public demo

- The landing page shows a pre-audited showcase account (Northwind Coffee). Reading it costs nothing.
- `POST /api/demo/sandbox` creates a per-visitor sandbox account, tied to an HttpOnly cookie, with the showcase audit replayed into it. No model is called. Accounts, turns, proposals and decisions are scoped to that visitor; other visitors' ids look absent (404).
- Live audits are capped by `DEMO_AUDITS_PER_HOUR` per visitor and `DEMO_DAILY_CAP_USD` across all visitors; over a cap `POST /api/audits` returns 429 `demo_cap`. `GET /api/demo/status` reports the budget.
- `POST /api/demo/reset` with `x-reset-secret`, or `npx tsx scripts/reset-demo.ts`, wipes sandboxes, resets the mock API and reseeds the showcase. Eval results are kept.

Deployment: `docs/deploy.md`.

## Evaluation

The intent benchmark is 34 synthetic cases (20 dev, 14 sealed). Offline baselines run with no model:

```bash
npx tsx eval/intent/cli.ts                                                    # threshold + dictionary baselines, dev
npx tsx eval/intent/cli.ts --live --runs 3 --model <priced-model> --cost-cap 1  # llm-raw and spot, dev
npx tsx eval/intent/cli.ts --suite sealed --live --confirm-sealed-once --runs 1  # sealed, once only
```

Flags, systems, outputs and the sealed lock are in `docs/intent-scoring.md`; the cases and label rules in `eval/intent/README.md`; baselines in `docs/intent-baselines.md`; collateral simulation in `docs/negative-matching.md`. Committed numbers, if any, are in `eval/intent/results/` (`dev.json` is the offline baseline run). No live or sealed result is published here, so this README states none.

The legacy v0/v1 harness (`npm run eval`, protocol in `docs/eval-protocol.md`) is kept as the regression baseline and is not the product benchmark.

## Limits

- **Structural, not semantic.** The guard and the scorer check ids, citations, syntax, simulated collateral, whether an exclusion's cited fact explicitly excludes the query, and whether numbers in prose are grounded. The support and claim checks are keyword and pattern based with a small synonym table, not understanding: they can miss paraphrased evidence (which only downgrades to `investigate`) and they do not judge whether an argument is sensible. Each change the guard makes is reported as an intervention code for the scorer.
- **Optional second check (benchmark only).** Because lexical support can miss paraphrases, the live benchmark's `spot` system may make one extra model call for exclusions the guard downgraded because no cited fact lexically matched the query. It sees the facts and the query, not the first answer, and confirms an exclusion only with a quoted, complete business statement that the original finding also cited. It uses the same model as the first call, so it is not independent proof. If it errors, is malformed, is over its caps or confirms nothing, the guard-only result is kept. Cost and latency include both calls.
- **Synthetic data.** Accounts and the benchmark are synthetic; labels are one author's judgment. Dev cases were visible while building, so dev scores are optimistic. 20 dev cases is a small sample. Nothing here says how Spot behaves on real accounts.
- **Simulated matching.** Negative-match effects use an offline approximation of Google Ads rules, not Google's serving behaviour (`docs/negative-matching.md`).
- **Mock Ads API.** Accounts are fake, state is in memory, it runs as a single replica and loses sandboxes on restart. It injects faults on purpose (429, 401, 500, partial batch, slow reads); real APIs fail in more ways.
- **Scope.** Only exact ad-group negatives are executable. Budgets, bids, copy, landing pages and pausing are out of scope.
- **Demo caps are blunt.** They are checked when an audit is requested and count recorded turn cost, so concurrent audits can overshoot, and an unpriced model counts as $0. The daily cap is one global UTC counter (a reset does not refund it). The hourly limit is per cookie, so clearing cookies makes a new visitor.
- **No authentication.** Visitors are identified by a cookie only.
- **Showcase is a replay.** Its model is `showcase-replay`; it is not a live model run, though its findings pass the same guard.

## Scripts

| Script | Command | Purpose |
|---|---|---|
| `dev` | `next dev` | Next.js dev server |
| `build` | `next build` | Production build |
| `start` | `next start` | Serve the production build |
| `worker` | `tsx worker/index.ts` | Turn runner and Applier loops |
| `mock` | `tsx services/mock-ads/index.ts` | Mock Ads API on port 4100 |
| `db:migrate` | `tsx db/migrate.ts` | Apply `db/migrations/*.sql` in order |
| `db:reset` | `tsx db/migrate.ts --reset` | Drop the public schema and re-apply migrations |
| `seed` | `tsx scripts/seed-showcase.ts` | Seed the showcase turn (idempotent, `--force` rebuilds) |
| `eval` | `tsx eval/cli.ts` | Legacy v0/v1 eval harness |
| `test` | `vitest run` | Run tests |
| `typecheck` | `tsc --noEmit` | TypeScript check |

Not npm scripts: `npx tsx eval/intent/cli.ts` (intent benchmark), `npx tsx scripts/reset-demo.ts` (demo reset).

## History

- Git tag `spot-v1-baseline`: the legacy v0/v1 agent (edit, pause, tool-calling audit loop) and its results. It is the regression baseline; do not rewrite it.
- Git tag `spot-intent-benchmark-v1`: the synthetic intent benchmark, frozen before model work.
- `PRD.md`, `CONTRACTS.md`, `docs/decisions.md` and `docs/eval-protocol.md` describe the legacy design and carry a status banner. `scripts/demo-kill-worker.sh` targets that legacy flow and is not part of the current setup.

## Stack

TypeScript strict, Node 26, npm, Next.js App Router, React 19, Postgres 16, `pg`, `zod`, `express`, `tsx`, `vitest`.
