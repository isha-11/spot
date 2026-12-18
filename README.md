# Spot

**A dog who audits ad accounts. He shows his evidence.**

Spot reads an ad account, proposes a small number of changes, and cites the exact rows and numbers behind each one. A person approves, edits or rejects every proposal. Approved changes go through a deliberately unreliable API, and a ledger records what was requested next to what the account actually confirmed.

The agent has no write tools. It can read and propose. Only the Applier, after approval, can change anything.

## What it does

The loop is audit, guardrail, approval, reliable apply, truth.

1. **Audit.** The agent reads the account summary, search terms and keyword performance for the 30 days ending on the account's `asOf` date, under a one-page written playbook (`lib/playbook.ts`). Conversions from the last 3 days are ignored because of conversion lag.
2. **Guardrail.** Every proposal passes a deterministic validator before a person sees it: cited numbers must match the data, minimum volume rules must hold, brand terms are never negated or paused, anything with conversion value at or above spend is kept, and duplicates of existing changes are refused. Rejected proposals are logged with their reasons and never become cards.
3. **Approval.** A person approves, edits or rejects each proposal with a note. No login, no auto-apply.
4. **Reliable apply.** The Applier sends each change with an idempotency key, retries with backoff on 429 and 5xx, honors `Retry-After`, refreshes expired auth, and survives a crash without applying twice.
5. **Truth.** After writing, it reads the account back. The ledger stores requested and confirmed side by side. A write that the read-back does not show is `partially_applied`, not `confirmed`.

Turns are durable. Every step is an event in Postgres, a worker claims a turn with a lease, and a replacement worker resumes from the event log without repeating completed tool calls. Any number of browsers can watch a turn live over SSE.

## Architecture

```
                         browser (any number of viewers)
                                  |  HTTP + SSE
                                  v
 +--------------------------------------------------------------+
 | Next.js app                                                  |
 |   UI: landing, turn view, ledger, eval results               |
 |   API routes: audits, turns, proposals, ledger, demo         |
 |   SSE: replays events, then follows Postgres LISTEN/NOTIFY   |
 +------------------------------+-------------------------------+
                                |
                                v
 +--------------------------------------------------------------+
 | Postgres                                                     |
 |   turns | events | proposals | decisions | ledger | eval_runs |
 +------------------------------+-------------------------------+
                                ^
                                | claim with lease, append events
 +------------------------------+-------------------------------+
 | Worker (separate process)                                    |
 |   Turn runner : agent loop (read tools + propose_change)     |
 |   Validator   : deterministic checks on every proposal       |
 |   Applier     : apply, retry, read back, write ledger        |
 +------------------------------+-------------------------------+
                                |  reads, and writes only via the Applier
                                v
 +--------------------------------------------------------------+
 | Mock Ads API (separate service)                              |
 |   seeded accounts, idempotent writes, auth expiry,           |
 |   fault injection: 429, 401, 500, partial batch, slow reads  |
 +--------------------------------------------------------------+

 Eval CLI  -> runs the agent over labelled scenarios, scores, writes results
 Traces    -> one directory per run: prompts, tool calls, outputs, tokens
```

Proposal states:

```
proposed -> validator -> awaiting_approval -> approved | edited | rejected
approved | edited -> applying -> confirmed | partially_applied | failed
```

`CONTRACTS.md` has the binding interfaces. `docs/decisions.md` records settled product decisions.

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

`LLM_PROVIDER=fake` is the default, so everything runs without a key. To use a real model, set `LLM_PROVIDER` (`openrouter` or `anthropic`), the matching API key, and `AGENT_MODEL` in `.env`, and keep `SPEND_CAP_USD` and `RUN_CAP_USD` low.

Check it:

```bash
curl localhost:3000/api/health
curl localhost:3000/api/showcase
curl localhost:3000/api/demo/status
```

Tests and checks:

```bash
npm run typecheck
npm test                      # needs Postgres; DB-backed tests skip when it is unreachable
npm run build
```

### The public demo

- The landing page shows a pre-audited showcase account (`showcase`, Northwind Coffee). Reading it costs nothing.
- `POST /api/demo/sandbox` creates a per-visitor sandbox account in the mock API, tied to an HttpOnly cookie, with the showcase audit cloned into it. No model is called.
- Live audits are capped: `DEMO_AUDITS_PER_HOUR` per visitor and `DEMO_DAILY_CAP_USD` across all visitors. Over a cap, `POST /api/audits` returns 429 `{error:{code:'demo_cap',message}}` and the message says which cap was hit. `GET /api/demo/status` reports the budget.
- `POST /api/demo/reset` with the `x-reset-secret` header, or `npx tsx scripts/reset-demo.ts` from a cron, wipes sandboxes, resets the mock API and reseeds the showcase. Eval results are kept.

Deployment on Railway: `docs/deploy.md`.

## Run the evals

```bash
npm run eval -- --suite dev --version v1 --runs 3
npm run eval -- --suite heldout --version v1 --runs 1
```

The protocol (cases, labels, scoring, judge, what counts as a held-out run) is in `docs/eval-protocol.md`. Results land in `eval/results/` and in the `eval_runs` table, and the `/evals` page reads them.

## Results

TODO(final): table of precision, recall, trap pass rate, evidence accuracy, consistency, cost per audit and latency, by suite, agent version and model. v0 and v1 side by side. Held-out numbers are reported from a single run.

| Suite | Version | Model | Precision | Recall | Trap pass | Evidence accuracy | Consistency | Judge agreement | Cost / audit |
|---|---|---|---|---|---|---|---|---|---|
| TODO(final) | | | | | | | | | |

## Known failure modes

TODO(final): list the failure modes observed in the eval runs, with case ids and trace links. Do not fill this in before the held-out run.

Known by design, independent of the evals:

- The validator checks that cited numbers match the data. It does not check that the argument is sensible.
- Conversion lag is handled by a fixed 3-day rule, not by modelling the account's real lag.
- Low-volume terms are left alone, so slow real problems are missed until they have enough data.

## Honest limits

- The Ads API is a mock. Accounts are synthetic and generated from a seeded scenario builder. No real ad platform is touched and the numbers say nothing about real accounts.
- Only two change types exist: add a negative keyword, pause a keyword. Budgets, bids, copy and landing pages are out of scope.
- Faults in the mock are injected on purpose. Real APIs fail in more ways than six fault modes.
- The mock Ads API keeps state in memory, runs as a single replica and loses sandboxes on restart.
- The showcase audit is a scripted replay of real mock data, not a live model run. Its proposals are checked by the validator at seed time. The event log says `showcase-replay` as the model.
- The demo caps are blunt. The daily cap is a single global counter in UTC, and one visitor can still burn most of it if the hourly limit is high.
- No authentication. Visitors are identified by a cookie only, so a cleared cookie is a new visitor.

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
| `eval` | `tsx eval/cli.ts` | Run the eval suite |
| `test` | `vitest run` | Run tests |
| `typecheck` | `tsc --noEmit` | TypeScript check |

Demo reset (not an npm script): `npx tsx scripts/reset-demo.ts`.

Kill-the-worker demo: `APP_URL=http://localhost:3000 scripts/demo-kill-worker.sh` (no other worker running). It starts a worker on a slow scripted fake model, `kill -9`s it after the first proposal, starts a second worker, and checks the event log for duplicated tool calls or proposals. It relies on three opt-in env vars, all off by default: `FAKE_SCRIPT_FILE`, `FAKE_STEP_DELAY_MS` (fake provider) and `WORKER_LEASE_TTL_MS` (worker lease, default 30s).

## Stack

TypeScript strict, Node 26, npm, Next.js App Router, React 19, Postgres 16, `pg`, `zod`, `express`, `tsx`, `vitest`.
