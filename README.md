# Spot

A dog who audits ad accounts. He shows his evidence.

If you buy search ads, some of the searches you pay for will never turn into a sale. The usual fix is to block a word, but that can also cut off searches that bring in customers. And sometimes the search is fine and the ad sends people to the wrong page.

Spot looks at each search next to what the business sells, the ad and the landing page. Then he picks one of five answers: block it, keep it, fix the page, ask the owner, or wait. Before you approve a block, you can see which searches it would hit.

**[Try the live demo](https://isha-11.github.io/spot-demo/)**. It runs in your browser, and you don't need an account or a model key. The ad account is simulated, both there and in this repo.

I ran the final test once, on 14 made-up cases (33 searches) that I kept separate from the ones I built with. Spot flagged all 8 searches he should have blocked and wrongly flagged 1 of the other 25. Across all five answers he got 26 of 33 right, and the same model with a plain prompt and no checks got 25. That's a small difference on a small test. On a separate Amazon dataset, Spot did worse than the plain model. All the numbers are in [Evaluation](#evaluation).

If you're here for the code, start with these:

- [`lib/intent/guard.ts`](lib/intent/guard.ts) checks the model's answer before anything is proposed. [`support.ts`](lib/intent/support.ts) and [`claims.ts`](lib/intent/claims.ts) check its evidence and its claims.
- [`lib/intent/matching.ts`](lib/intent/matching.ts) works out which searches a block would hit ([how it works](docs/negative-matching.md)).
- [`worker/runner.ts`](worker/runner.ts) claims a turn and picks it up again if another worker dies halfway.
- [`lib/applier.ts`](lib/applier.ts) sends the approved block, handles retries and reads the account back.

## Live demo

You run Northwind, a made-up shop that sells espresso machines to cafes. You start by finding the search that wastes your money, then see why Spot blocks it and approve the block. You can also make the API's reply go missing, kill the worker mid-write, or try to sneak a bad answer past the checks.

There are three more pages:

- [Evaluations](https://isha-11.github.io/spot-demo/evals/) lets you judge five test searches yourself, then shows every development answer, including the wrong ones.
- [Demo stories](https://isha-11.github.io/spot-demo/stories/) has two more shops.
- [How it works](https://isha-11.github.io/spot-demo/how-it-works/) lets you take out a safeguard and see what breaks.

The checks, block matching, write and recovery code, and mock Ads API on the site are the code from this repo with the types removed. Postgres, the network, the clock and two small libraries (data validation and hashing) are simulated. The model's answers are prepared, so no model runs, and nothing is saved except your theme choice.

To use a real model and database, [run it locally](#run-it-locally). The site's source is in [`showcase/`](showcase/README.md), and the finished files are in [`isha-11/spot-demo`](https://github.com/isha-11/spot-demo).

## How it works

1. **The model gives an answer for each search.** The five answers are called `exclude`, `keep`, `mismatch`, `investigate` and `wait` in the code. Each one comes with a reason and the ids of the facts, search, ad and page it relies on. The model is told not to repeat metrics, prices or sales-cycle lengths, and not to promise savings. For `investigate` it asks the owner a question, and the reply becomes a new business fact for the next audit.
2. **Code checks the answers.** If the output is malformed, skips a search or cites an id that doesn't exist, the whole turn is rejected. A block has to:
   - cite the search and a business fact that explicitly rules it out
   - have no qualified leads
   - be a safe exact-match keyword that isn't already blocked
   - hit no other search in the simulation
   - make no claim about numbers or savings that the cited evidence doesn't back up

   A block that fails becomes `investigate`, and the reason is recorded. For the other answers, unsupported wording is swapped for a neutral sentence. If a `keep`, `wait` or `mismatch` has incomplete citations, it becomes `investigate` too.
3. **Some blocks get a second look.** The first check is based on keywords, so it can miss a fact that's worded differently. If that's the only reason a block failed, the worker asks the model again, once for the whole batch, without showing it the first answer. The block only comes back if the model cites a fact and quotes it exactly, matching the first answer's citation, and it then has to pass the checks again. If anything goes wrong, the first result stands. Both calls count toward the turn's cost cap. It's the same model, so this is a second opinion and not proof.
4. **A person approves or rejects each block**, with an optional note. Nothing is applied automatically, and only the visitor who owns the sandbox account can decide.
5. **Spot checks the account again before writing.** If the ownership, existing blocks or audited data have changed, the proposal is marked `stale` and nothing is sent.
6. **Spot writes the block and reads the account back.** The only thing he can write is an exact-match negative keyword in one ad group. The write has an idempotency key and is retried on 429 and 5xx. The ledger keeps what was requested next to what the account shows.

Every step of a turn is saved as an event in Postgres. A worker holds a lease on the turn it's running, and if it dies, another worker carries on from the saved events. The browser follows along over SSE.

## Architecture

```mermaid
flowchart TD
    Browser["Browser"] <-->|"HTTP / SSE"| Web["Next.js App<br/>(UI, API routes, SSE via LISTEN/NOTIFY)"]
    Web <--> DB[("Postgres<br/>turns, events, audits, proposals, decisions, ledger")]
    Worker["Worker (separate process)<br/>interpret -> guard -> proposals | Applier loop"] <-->|"claim with lease, append events"| DB
    Worker <-->|"idempotent writes, retries, read-back"| MockAds["Mock Ads API<br/>(separate service, in-memory, fault-injected)"]
```

- [`lib/intent/`](lib/intent/) has the contracts, the checks, block matching, the recheck before a write, and the store.
- [`eval/intent/`](eval/intent/) has the benchmark.
- `lib/agent`, `lib/validator.ts` and most of `eval/` outside `eval/intent/` are the old v0/v1 code, kept as a regression baseline.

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

The benchmark is 34 made-up cases: 20 for development and 14 held out (the sealed set). The first command below runs the offline baselines and needs no model:

```bash
npx tsx eval/intent/cli.ts                                                    # threshold + dictionary baselines, dev
npx tsx eval/intent/cli.ts --live --runs 3 --model <priced-model> --cost-cap 1  # llm-raw and spot, dev
```

I ran the sealed set once. The CLI won't run it again while its report or lock file exists, so there's no command for it here.

More detail: [scoring and the sealed lock](docs/intent-scoring.md), [cases and label rules](eval/intent/README.md), [baselines](docs/intent-baselines.md), [block matching](docs/negative-matching.md), and [the answers and checks](docs/intent.md).

The reports are committed. `eval/intent/results/dev.json` is the offline baseline run.

| Suite | Result | Caveats | Report |
|---|---|---|---|
| Synthetic sealed (14 cases, 33 queries, 1 run, `deepseek/deepseek-v4.1-flash`) | Spot **26/33** vs 25/33 unguided; 8/8 intended blocks flagged, 1 of 25 other searches wrongly flagged (unguided: 2 wrong blocks) | Held out; one run, 14 synthetic cases, one author's labels. Every block requires approval | [`sealed.json`](eval/intent/results/sealed.json), [`sealed.lock.json`](eval/intent/results/sealed.lock.json) |
| Synthetic dev (37 queries x 3 runs) | **108/111**, 0 wrong blocks | Synthetic and not held out | [`dev-live-verified.json`](eval/intent/results/dev-live-verified.json) |
| Full agent, development cases (15 cases x 3 runs, `nvidia/nemotron-3-ultra-550b-a55b`) | 42/42 proposals matched a label, 39/39 required proposals made, 30/30 trap runs passed across 5 traps, 42/42 evidence checks accurate; explanation judge **4.23/5** over 36 runs | Development cases only, no held-out set. The judge is a model, and its agreement with hand labels was not measured. Evidence checks cover cited rows and numbers, not prose | [`agent-suite-data.ts`](components/agent-suite-data.ts), [protocol](docs/eval-protocol.md) |
| Probes | **17/18** (1 service-area conflict miss) | Small synthetic probe set | [`probes-live-verified.json`](eval/intent/results/probes-live-verified.json) |
| Amazon ESCI `train-v1` diagnostic | **169/250** vs 183/250 unguided (14/125 exact excluded; 71/125 irrelevant caught) | Titles only, synthetic single-product shop, 500 sampled rows; substitute/complement descriptive | [`train-v1.json`](eval/esci/results/train-v1.json) |

These scores can't be compared with each other, and none of them come from a real ad account. One thing to know if you open the sealed report: its `limitations` text was written for the development set (it says "20 cases"). The suite metadata in the same file is right (14 cases, 33 queries, 1 run, model, benchmark hash).

What Spot got wrong is written up in [`docs/intent-failure-review.md`](docs/intent-failure-review.md) and [`eval/esci/failure-review.md`](eval/esci/failure-review.md).

### The regression that replay caught

An earlier version of the checks made Spot much worse. In one development run ([`dev-live-grounded.json`](eval/intent/results/dev-live-grounded.json), 37 searches x 3 runs), the model's own answers were right 104 times out of 111. After my checks, only 10 were right. They had overturned 96 right answers and fixed 2 wrong ones, and 30 of the 37 searches had a right answer overturned in all three runs. Of the 101 changes, 75 came from the `unsupported_claim` check and 26 from `unsupported_exclusion`.

Spot saves the model's raw answer next to the final one, so I could replay the saved answers through the checks without calling the model again. The checks were treating three questions as one: is the answer right, is the explanation supported, and is the block safe to run? One unsupported claim in the explanation was enough to throw out a right answer.

[`guard.ts`](lib/intent/guard.ts) now keeps those apart. If an answer doesn't change the account, unsupported wording is replaced and the answer stays. A block is still stopped by any unsupported claim or missing evidence.

With that fix and the second look at uncertain blocks, Spot scored 108 of 111 on the same cases with no wrong blocks ([`dev-live-verified.json`](eval/intent/results/dev-live-verified.json)). I could see those cases while tuning, so the held-out result is the fairer one. [`docs/intent-scoring.md`](docs/intent-scoring.md) explains how each change is counted as helping or hurting.

The old v0/v1 harness (`npm run eval`, described in [`docs/eval-protocol.md`](docs/eval-protocol.md)) is kept as a regression baseline. It isn't the benchmark for the current product.

## Limits

- **The data is made up.** I wrote the accounts, the benchmark and the labels. The test sets are small (20 development cases, 14 held out, one held-out run), and I could see the development cases while building, so those scores are optimistic. None of this says how Spot would do on a real account.
- **The checks match keywords and patterns.** They use a small synonym table, so they can miss evidence that's worded differently, which turns a block into `investigate`. They can't tell whether an argument makes sense.
- **The second look uses the same model**, so it shares the first call's blind spots. It also has a limit on candidates and context, so some blocks never get one and stay unapproved.
- **Block matching is an offline approximation** of Google Ads rules. Google's real serving may differ ([`docs/negative-matching.md`](docs/negative-matching.md)).
- **The Ads API is a mock.** It keeps its state in memory, runs as a single copy and loses sandboxes on restart. It fails on purpose (429, 401, 500, partial batches, slow reads), but real APIs fail in more ways.
- **Spot can only add exact-match blocks to an ad group.** He can't change budgets, bids, ad copy or landing pages, or pause anything.
- **The local sandbox's cost caps are rough.** They're checked when an audit is requested and count recorded cost, so audits running at the same time can go over, and a model with no listed price counts as $0. The daily cap is one shared UTC counter that a reset doesn't refund. The hourly limit is per cookie, so clearing cookies gets around it.
- **There's no login.** The local version identifies visitors by a cookie. The live demo has no accounts at all.
- **The showcase account is a replay** (`showcase-replay`), not a live model run. Its findings go through the same checks.

## Scripts

| Script | Command | Purpose |
|---|---|---|
| `dev` | `next dev` | Next.js dev server |
| `build` | `next build` | Production build |
| `start` | `next start` | Serve the production build |
| `build:pages` | `node scripts/build-pages.mjs` | Build the earlier static demo (no longer the live site, see [`docs/pages.md`](docs/pages.md)) |
| `worker` | `tsx worker/index.ts` | Turn runner and Applier loops |
| `mock` | `tsx services/mock-ads/index.ts` | Mock Ads API on port 4100 |
| `db:migrate` | `tsx db/migrate.ts` | Apply `db/migrations/*.sql` in order |
| `db:reset` | `tsx db/migrate.ts --reset` | Drop the public schema and re-apply migrations |
| `seed` | `tsx scripts/seed-showcase.ts` | Seed the showcase turn (idempotent, `--force` rebuilds) |
| `eval` | `tsx eval/cli.ts` | Legacy v0/v1 eval harness |
| `test` | `vitest run` | Run tests |
| `typecheck` | `tsc --noEmit` | TypeScript check |

Not npm scripts: `npx tsx eval/intent/cli.ts` (intent benchmark), `npx tsx scripts/reset-demo.ts` (demo reset).

To build the earlier static demo for another GitHub Pages project path: `PAGES_BASE=/spot-demo-preview NEXT_PUBLIC_SITE_URL=https://isha-11.github.io/spot-demo-preview npm run build:pages` (defaults: `/spot-demo` and `https://isha-11.github.io/spot-demo`).

## Stack

TypeScript strict, Node 26, npm, Next.js App Router, React 19, Postgres 16, `pg`, `zod`, `express`, `tsx`, `vitest`.

## Old docs

[`PRD.md`](PRD.md), [`CONTRACTS.md`](CONTRACTS.md), [`docs/decisions.md`](docs/decisions.md) and [`docs/eval-protocol.md`](docs/eval-protocol.md) describe the first version (v0/v1). `scripts/demo-kill-worker.sh` is from then too and isn't part of the current setup.
