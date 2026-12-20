# Spot

**A dog who audits ad accounts. He shows his evidence.**

Spot is an agent that tells wrong traffic apart from the right buyer sent to the wrong landing page. It lets you preview the impact of each exact ad-group exclusion before you approve it, in a simulated account ([live demo](https://isha-11.github.io/spot-demo/)).

### Held-out result

In a single run on 14 held-out synthetic cases, Spot flagged all 8 searches labeled for blocking and 1 of the 25 others. Across all five actions, Spot matched 26 of 33 labels, compared with 25 for the unguided model. [See the comparison](#evaluation).

### Engineering highlights

- **Deterministic guardrails over LLM output:** Schema, citation, and claim-grounding checks ([`lib/intent/support.ts`](lib/intent/support.ts), [`lib/intent/claims.ts`](lib/intent/claims.ts)) plus offline negative-match collateral simulation ([`docs/negative-matching.md`](docs/negative-matching.md)).
- **Durable execution & live streaming:** Every turn step is an event in Postgres; workers claim turns with leases and resume from the event log on failure, while browsers watch live over SSE (`LISTEN/NOTIFY`).
- **Safe human-in-the-loop writes:** Pre-write state revalidation (stale detection), idempotency keys, retries on 429/5xx, read-back verification into a ledger, and a fault-injected Mock Ads API.
- **Reproducible evals:** Offline baselines, a synthetic intent benchmark (20 dev, 14 sealed), and an external Amazon ESCI diagnostic with committed failure reviews.

## Live demo

**[Open the live demo: https://isha-11.github.io/spot-demo/](https://isha-11.github.io/spot-demo/)**

These are prepared examples. Decisions are simulated in your browser. No account or model credits needed. This is not the full backend (see [Static demo vs full local backend](#static-demo-vs-full-local-backend)).

A 60-second path:

1. Click **Try the demo**.
2. Open the **Ask the owner** item.
3. Answer **No** for refurbished machines.
4. Click **Go to this search**, then **View evidence and impact**.
5. In **Preview a block**, enter `free` in **Phrase to test**. You will see the free installation leads it would also catch, while the exact preview stays unchanged.
6. Click **Approve block** on the refurbished search to see the simulated confirmation.

Returning visitor? Click **Reset story** first.

Offline reviews of how Spot behaves, with the failures included: [`docs/intent-failure-review.md`](docs/intent-failure-review.md) and [`eval/esci/failure-review.md`](eval/esci/failure-review.md). Scores and caveats are in [Evaluation](#evaluation) and [Limits](#limits).

### Static demo vs full local backend

| | Live demo (GitHub Pages) | Full local backend |
|---|---|---|
| Runs | Static files, scripted stories | Next.js app, worker, Postgres, Mock Ads API |
| State | Private to your browser, not shared | Postgres, per visitor cookie |
| Model calls | None | Yes, if you configure a provider |
| How to run | Open the link | [Run it locally](#run-it-locally) |

How the Pages build works: [`docs/pages.md`](docs/pages.md). Details on intent classification and guard rules: [`docs/intent.md`](docs/intent.md).

## How it works

1. **Classify.** The model returns one finding per query (`exclude`, `keep`, `mismatch`, `investigate`, or `wait`) with a reason and citations (fact, query, ad, and page ids). It is instructed not to repeat metrics, prices, or sales-cycle durations and to make no savings claims. For `investigate`, it asks a missing-context question; an answer becomes a new business fact (`version + 1`) used by the next audit.
2. **Guard.** Deterministic code validates every finding before anything is proposed:
   - Rejects the entire turn if output is malformed, misses a query, or cites unknown ids.
   - Verifies exclusions cite the query and a business fact, have zero qualified leads, use safe exact-negative syntax, are not already blocked, and cause no simulated collateral on other queries.
   - Checks that a cited fact explicitly excludes the query ([`lib/intent/support.ts`](lib/intent/support.ts)) and that numbers or savings claims in prose are grounded in cited evidence ([`lib/intent/claims.ts`](lib/intent/claims.ts)).
   - Downgrades failing exclusions to `investigate` (recording the blocked reason); replaces ungrounded prose on `keep`/`wait`/`mismatch` with a neutral explanation (or downgrades to `investigate` if citations are incomplete) and replaces flagged `investigate` text with a fixed safe sentence.
3. **Optional second check.** If the guard downgraded an exclusion *only* because no cited fact lexically matched the query, the worker runs one batched verification call seeing the facts, query, and untrusted ad/page evidence (without the first decision or reason). It confirms only with a cited fact and an exact, unhedged quote matching the first finding's citation, then re-runs the guard. Any error, malformed reply, cap overflow, or non-confirmation falls back to the guard-only result. Both calls count toward the turn cost cap (`run_cap_reached`). Because it uses the same model, this is a second opinion, not independent proof.
4. **Approve or reject.** A person approves or rejects each proposal with an optional note. There is no editing, no pausing, and no auto-apply. Only the visitor who owns the sandbox account can decide.
5. **Revalidate, then write.** Before writing, the Applier re-checks the proposal against current account state (ownership, existing negatives, audit fingerprint). Any drift marks the proposal `stale` instead of writing.
6. **Read back.** The only executable action is an exact-match, ad-group-scoped negative keyword. The Applier writes with an idempotency key, retries 429 and 5xx, reads the account back, and records requested vs. confirmed state side by side in the ledger.

Turns are durable. Every step is appended to an event log in Postgres, a worker claims a turn with a lease, and a replacement worker resumes from the log if a worker dies. Browsers watch live over SSE.

## Architecture

```mermaid
flowchart TD
    Browser["Browser"] <-->|"HTTP / SSE"| Web["Next.js App<br/>(UI, API routes, SSE via LISTEN/NOTIFY)"]
    Web <--> DB[("Postgres<br/>turns, events, audits, proposals, decisions, ledger")]
    Worker["Worker (separate process)<br/>interpret -> guard -> proposals | Applier loop"] <-->|"claim with lease, append events"| DB
    Worker <-->|"idempotent writes, retries, read-back"| MockAds["Mock Ads API<br/>(separate service, in-memory, fault-injected)"]
```

- [`lib/intent/`](lib/intent/) holds contracts, the deterministic guard, negative-match simulation, revalidation, and the store.
- [`eval/intent/`](eval/intent/) holds the intent benchmark.
- Legacy v0/v1 code (`lib/agent`, `lib/validator.ts`, `eval/` outside `eval/intent/`) remains as the regression baseline.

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

Deployment guide: [`docs/deploy.md`](docs/deploy.md).

<details>
<summary><strong>Model configuration</strong> (required for live audits; <code>.env.example</code> defaults to <code>fake</code>)</summary>

`.env.example` sets `LLM_PROVIDER=fake`. The fake provider returns no findings (it is not valid JSON for the classifier), so a **live audit fails** with it. With `fake` only the showcase, sandbox replay, approvals, and the test suite work. Do not use `fake` to judge the audit.

For real audits, set the same values on **both** the web app and the worker (they read the environment independently; the web records the model on the turn, the worker calls it):

- `LLM_PROVIDER`: `openrouter` or `anthropic`. Other values fall back to `fake`.
- `OPENROUTER_API_KEY` (and optionally `OPENROUTER_BASE_URL`) or `ANTHROPIC_API_KEY`. The key is used by the worker. `AGENT_BASE_URL` / `AGENT_API_KEY` override the OpenRouter ones; `JUDGE_*` is only for evals (`.env.example`).
- `AGENT_MODEL`: If empty, the OpenRouter default is `deepseek/deepseek-v4.1-flash`. Use a model priced in [`lib/llm/pricing.ts`](lib/llm/pricing.ts): an unpriced model is recorded at cost 0, which makes every cap below ineffective.
- `RUN_CAP_USD`: per-turn cap, enforced by the worker.
- `DEMO_DAILY_CAP_USD`, `DEMO_AUDITS_PER_HOUR`: demo caps, enforced by the web app when an audit is requested.
- `SPEND_CAP_USD`: global cap, enforced only by the legacy eval CLI.

</details>

<details>
<summary><strong>Local / self-hosted sandbox details</strong> (cookies, caps, reset endpoints)</summary>

This is the server-backed demo you run yourself, not the GitHub Pages site (see [`docs/pages.md`](docs/pages.md) for that one).

- The landing page shows a pre-audited showcase account (Northwind Coffee). Reading it costs nothing. `/stories` lists the demo stories (`northwind`, `northpeak`, `coolbreeze`).
- `POST /api/demo/sandbox` creates a per-visitor sandbox account for a story, tied to an `HttpOnly` cookie, with that story's audit replayed into it. Each story gets its own separate sandbox account per visitor. No model is called. Accounts, turns, proposals, and decisions are scoped to that visitor; other visitors' ids look absent (404).
- Live audits are capped by `DEMO_AUDITS_PER_HOUR` per visitor and `DEMO_DAILY_CAP_USD` across all visitors; over a cap `POST /api/audits` returns `429 demo_cap`. `GET /api/demo/status` reports the budget.
- `POST /api/demo/reset` with `x-reset-secret`, or `npx tsx scripts/reset-demo.ts`, wipes sandboxes, resets the mock API, and reseeds the showcase. Eval results are kept.

</details>

## Evaluation

The intent benchmark is 34 synthetic cases (20 dev, 14 sealed). Offline baselines run with no model:

```bash
npx tsx eval/intent/cli.ts                                                    # threshold + dictionary baselines, dev
npx tsx eval/intent/cli.ts --live --runs 3 --model <priced-model> --cost-cap 1  # llm-raw and spot, dev
```

The sealed suite was run once. The CLI refuses to run it again while its report or lock file exists, so there is no sealed command here.

Documentation: [`docs/intent-scoring.md`](docs/intent-scoring.md) (flags, systems, outputs, sealed lock), [`eval/intent/README.md`](eval/intent/README.md) (cases and label rules), [`docs/intent-baselines.md`](docs/intent-baselines.md) (baselines), and [`docs/negative-matching.md`](docs/negative-matching.md) (collateral simulation).

Committed reports (`eval/intent/results/dev.json` is the offline baseline run):

| Suite | Result | Caveats | Report |
|---|---|---|---|
| Synthetic sealed (14 cases, 33 queries, 1 run, `deepseek/deepseek-v4.1-flash`) | Spot **26/33** vs 25/33 unguided; 8/8 intended blocks flagged, 1 of 25 other searches wrongly flagged (unguided: 2 wrong blocks) | Held out; one run, 14 synthetic cases, one author's labels. Every block requires approval | [`sealed.json`](eval/intent/results/sealed.json), [`sealed.lock.json`](eval/intent/results/sealed.lock.json) |
| Synthetic dev (37 queries x 3 runs) | **108/111**, 0 wrong blocks | Synthetic and not held out | [`dev-live-verified.json`](eval/intent/results/dev-live-verified.json) |
| Probes | **17/18** (1 service-area conflict miss) | Small synthetic probe set | [`probes-live-verified.json`](eval/intent/results/probes-live-verified.json) |
| Amazon ESCI `train-v1` diagnostic | **169/250** vs 183/250 unguided (14/125 exact excluded; 71/125 irrelevant caught) | Titles only, synthetic single-product shop, 500 sampled rows; substitute/complement descriptive | [`train-v1.json`](eval/esci/results/train-v1.json) |

These scores are not comparable with each other, and they make no real-world claim. The sealed report carries generic dev-oriented `limitations` text (for example "20 cases"), which does not describe the sealed suite. The suite metadata in the report (14 cases, 33 queries, 1 run, model, benchmark hash) is authoritative. Failure reviews: [`docs/intent-failure-review.md`](docs/intent-failure-review.md) and [`eval/esci/failure-review.md`](eval/esci/failure-review.md).

The legacy v0/v1 harness (`npm run eval`, protocol in [`docs/eval-protocol.md`](docs/eval-protocol.md)) is kept as the regression baseline and is not the product benchmark.

## Limits

- **Structural, not semantic.** The guard and the scorer check ids, citations, syntax, simulated collateral, whether an exclusion's cited fact explicitly excludes the query, and whether numbers in prose are grounded. The support and claim checks are keyword and pattern based with a small synonym table, not understanding: they can miss paraphrased evidence (which only downgrades to `investigate`) and they do not judge whether an argument is sensible. Each change the guard makes is reported as an intervention code for the scorer.
- **Second check is also a model.** It reduces lexical misses but shares the first call's model and blind spots, and its candidate cap and context limit leave some exclusions unverified, which is the safe direction.
- **Synthetic data.** Accounts and the benchmark are synthetic; labels are one author's judgment. Dev cases were visible while building, so dev scores are optimistic. 20 dev cases is a small sample, and the one sealed run (14 cases) is also small. Nothing here says how Spot behaves on real accounts.
- **Simulated matching.** Negative-match effects use an offline approximation of Google Ads rules, not Google's serving behaviour ([`docs/negative-matching.md`](docs/negative-matching.md)).
- **Mock Ads API.** Accounts are fake, state is in memory, it runs as a single replica and loses sandboxes on restart. It injects faults on purpose (429, 401, 500, partial batch, slow reads); real APIs fail in more ways.
- **Scope.** Only exact ad-group negatives are executable. Budgets, bids, copy, landing pages, and pausing are out of scope.
- **Sandbox caps are blunt.** In the local/self-hosted sandbox they are checked when an audit is requested and count recorded turn cost, so concurrent audits can overshoot, and an unpriced model counts as $0. The daily cap is one global UTC counter (a reset does not refund it). The hourly limit is per cookie, so clearing cookies makes a new visitor.
- **No authentication.** In the local/self-hosted backend, visitors are identified by a cookie only. The Pages demo has no accounts at all.
- **Showcase is a replay.** Its model is `showcase-replay`; it is not a live model run, though its findings pass the same guard.

## Scripts

| Script | Command | Purpose |
|---|---|---|
| `dev` | `next dev` | Next.js dev server |
| `build` | `next build` | Production build |
| `start` | `next start` | Serve the production build |
| `build:pages` | `node scripts/build-pages.mjs` | Build the static GitHub Pages demo |
| `worker` | `tsx worker/index.ts` | Turn runner and Applier loops |
| `mock` | `tsx services/mock-ads/index.ts` | Mock Ads API on port 4100 |
| `db:migrate` | `tsx db/migrate.ts` | Apply `db/migrations/*.sql` in order |
| `db:reset` | `tsx db/migrate.ts --reset` | Drop the public schema and re-apply migrations |
| `seed` | `tsx scripts/seed-showcase.ts` | Seed the showcase turn (idempotent, `--force` rebuilds) |
| `eval` | `tsx eval/cli.ts` | Legacy v0/v1 eval harness |
| `test` | `vitest run` | Run tests |
| `typecheck` | `tsc --noEmit` | TypeScript check |

Not npm scripts: `npx tsx eval/intent/cli.ts` (intent benchmark), `npx tsx scripts/reset-demo.ts` (demo reset).

To build the same static export for another GitHub Pages project path: `PAGES_BASE=/spot-demo-preview NEXT_PUBLIC_SITE_URL=https://isha-11.github.io/spot-demo-preview npm run build:pages` (defaults: `/spot-demo` and `https://isha-11.github.io/spot-demo`).

## Stack

TypeScript strict, Node 26, npm, Next.js App Router, React 19, Postgres 16, `pg`, `zod`, `express`, `tsx`, `vitest`.

<details>
<summary><strong>History &amp; legacy baselines</strong></summary>

- Git tag `spot-v1-baseline`: the legacy v0/v1 agent (edit, pause, tool-calling audit loop) and its results. It is the regression baseline; do not rewrite it.
- Git tag `spot-intent-benchmark-v1`: the synthetic intent benchmark, frozen before model work.
- [`PRD.md`](PRD.md), [`CONTRACTS.md`](CONTRACTS.md), [`docs/decisions.md`](docs/decisions.md), and [`docs/eval-protocol.md`](docs/eval-protocol.md) describe the legacy design and carry a status banner. `scripts/demo-kill-worker.sh` targets that legacy flow and is not part of the current setup.

</details>
