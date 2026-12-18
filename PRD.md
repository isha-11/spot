# Spot: PRD

> **Historical (legacy v0/v1 design).** This PRD predates the intent auditor and describes editing, pausing and a tool-calling audit loop that are no longer the current product. For current behaviour see `README.md` and `docs/intent.md`. Baseline tag: `spot-v1-baseline`.

Status: draft for confirmation. Nothing is built yet.

> Superseded in places by `docs/decisions.md`. The product name is Spot; the Bait name and tagline are retired.
Date: 2026-12-17
Name: Spot (repo `spot`, package `spot`)
Tagline: A dog who audits ad accounts. He shows his evidence.

Tagline placement: GitHub repo description, first bold line of the README, opening three seconds of the demo video, the app's empty state before an account is connected, and outreach messages. The tagline never becomes part of the name; it stays out of the formal Flint application answers.

## 1. What this is

Spot is an agent that audits a paid search account, proposes changes with evidence, waits for a person to approve them, applies them to an unreliable external API, and reports truthfully what actually changed.

The name is short on purpose; the tagline carries the argument: Spot finds what the ad account is wasting, and shows its evidence.

Ads are the worked example. The core (durable agent turns, guarded actions, evals) is domain-neutral, so the repo shows agent engineering skill to any company building agents, while the demo speaks directly to Flint's open problems:

| Flint problem (from the job post) | Where Spot answers it |
|---|---|
| Agents that keep running | Durable turns (3.2) |
| Letting an agent touch a live ad account | Guarded actions (3.3) |
| Third-party systems at scale | Mock Ads API with fault injection (3.4) |
| Write the evals | Eval harness (3.6) |
| TypeScript, React, Next.js, Postgres | The whole stack |

The main capability on show is LLM and agent work: tool design, context shaping, evals, and knowing when the output is wrong.

## 2. Constraints

| Constraint | Decision |
|---|---|
| Time | 3 days, one person |
| Stack | TypeScript, Next.js, React, Postgres |
| Ads data | Mock API only. No real Google Ads account |
| Model | Hosted model behind one adapter, so models can be swapped and compared |
| Cost | Hard spend cap per eval run and per day |
| Deploy | Public URL. Needs a long-running worker, so a host like Railway or Fly, not Vercel alone |
| Audience | Flint first; agent and full-stack startup roles second |

## 3. Design

### 3.1 Pieces

```
Next.js app
├── UI            chat, live turn view, proposal cards, ledger, eval results
├── API routes    start turn, send message, approve / edit / reject proposal
└── SSE stream    live turn events to any number of viewers
Worker (separate long-running process)
├── Turn runner   claims a turn, runs the agent loop, writes every step as an event
├── Applier       applies approved proposals, verifies, writes the ledger
└── Validator     deterministic checks on every proposal before a person sees it
Mock Ads API (separate service)
└── seeded accounts, reads, mutations, fault injection
Postgres
└── turns, events, proposals, ledger, eval runs
Eval CLI
└── runs the agent over labelled scenarios, scores, writes a results table
Trace files
└── one directory per run: prompts, tool calls, outputs, tokens, timings
```

The agent can only read data and propose. It has no tool that mutates the account. Only the Applier, after approval, can change anything.

### 3.2 Durable turns

- A turn is a sequence of events in Postgres: user message, model call, tool call, tool result, proposal, status change.
- The worker claims a turn with a lease (`SELECT ... FOR UPDATE SKIP LOCKED`) and renews it while working.
- If the worker dies, the lease expires and another worker resumes by replaying the events. Completed tool calls are read from the log, not run again.
- Viewers subscribe over SSE, fed by Postgres `LISTEN/NOTIFY`. A closed tab loses nothing; reopening replays the log.
- A message sent mid-turn is appended as an event and read by the worker between steps (stretch, see 7).

Acceptance: kill the worker mid-turn, start a new one, and the turn finishes with no duplicated tool calls or proposals. Two browsers show the same turn live.

### 3.3 Guarded actions

Proposal states:

```
proposed -> (validator) -> awaiting_approval -> approved | edited | rejected
approved -> applying -> confirmed | partially_applied | failed
```

- Every proposal carries: change type, target, reason, and evidence (the data rows it relies on).
- The validator rejects proposals that fail deterministic rules before a person sees them: cited numbers must match the data, minimum data volume, no negatives on brand terms, no duplicate of an existing change.
- The Applier sends each change with an idempotency key, retries with backoff on rate limits and server errors, and refreshes expired auth.
- After applying, it reads the account back and records what was confirmed. The ledger stores requested and confirmed side by side, so a partial failure is reported as partial, never as success.
- Every approve, edit and reject is stored with the person's note. These become eval cases later (Michelle's "every approval is training data").

Change types in v1: add negative keyword, pause keyword. Budget changes are out of scope.

Acceptance: with faults switched on, every approved change ends in a correct ledger state, and none is applied twice.

### 3.4 Mock Ads API

- Entities: account, campaigns, ad groups, keywords, search terms report with daily rows (impressions, clicks, cost, conversions, conversion value, lead quality score).
- Reads: account summary, search terms by date range, keyword performance.
- Writes: add negative keyword, pause keyword, batch versions of both.
- Faults, switchable per request or by rate: 429 with `Retry-After`, 401 on token expiry, 5xx, partial batch failure, read-back delay (eventual consistency).
- Scenario generator: a seed plus a scenario spec produces an account, so eval cases are reproducible.

### 3.5 Agent

Tools (read-only plus propose):

| Tool | Purpose |
|---|---|
| `get_account_summary` | Spend, conversions, CAC by campaign and ad group |
| `get_search_terms` | Search terms with stats, filterable by date range and thresholds |
| `get_keyword_performance` | Keyword-level stats over time |
| `propose_change` | Structured proposal with reason and evidence rows |

Method, following Flint's "Watch Your Agents Fail" post:

1. v0: one agent, raw tools, full logging. Run on 10 varied accounts and read every trace.
2. Find the steps it always repeats (for example, computing wasted spend per term) and turn them into precomputed summaries or deterministic tools.
3. Re-run starting from the hard part. Repeat.

Each version is kept, scored by the eval harness, and described in the write-up.

### 3.6 Evals (the main exhibit)

- **Case** = scenario seed + labels: changes that must be proposed, changes that must not be, and changes that are acceptable either way.
- **Size:** 30 to 40 cases, split into a dev set used for iteration and a held-out set run only for the final table, to avoid overfitting to the cases.
- **Trap cases**, taken from Michelle Lim's "I build agents" post:
  - a one-day dip on low volume (should wait, not act);
  - a cheap keyword whose leads are low quality (should not be scaled or kept just for cost);
  - a brand term with poor stats (should not be negated);
  - the last two days missing conversions because of conversion lag (should not judge them yet);
  - a term that looks wasteful but has high conversion value (should keep).
- **Metrics:**

| Metric | How |
|---|---|
| Proposal precision and recall | Deterministic, against labels |
| Trap pass rate | Deterministic, per trap category |
| Evidence accuracy | Deterministic: cited numbers must match the data |
| Reasoning quality | Model-as-judge with a rubric, checked against about 15 hand labels; agreement rate reported |
| Consistency | Each case run 3 times; variance reported |
| Cost and latency | Tokens, dollars and seconds per case |

- **Output:** a results table per agent version (and per model, if two are compared), committed to the repo and shown in the app.

### 3.7 Observability

Every run writes a directory with prompts, tool calls, tool results, model outputs, token counts and timings in a fixed file layout. A short script summarises failures across runs. The same data is in Postgres for the UI.

## 4. Data model

| Table | Key columns |
|---|---|
| `turns` | id, account_id, status, lease_owner, lease_expires_at, created_at |
| `events` | id, turn_id, seq, type, payload (jsonb), created_at |
| `proposals` | id, turn_id, type, target, reason, evidence (jsonb), state, validator_notes |
| `decisions` | id, proposal_id, action (approve / edit / reject), note, edited_payload, created_at |
| `ledger` | id, proposal_id, idempotency_key, requested (jsonb), confirmed (jsonb), outcome, attempts, error |
| `eval_runs` | id, agent_version, model, case_id, scores (jsonb), cost, latency_ms, trace_path |

## 5. Screens

1. **Turn view:** chat on the left, live event stream on the right (model calls, tool calls, timings).
2. **Proposal cards:** change, reason, evidence table, validator notes; approve, edit, reject with a note.
3. **Ledger:** requested versus confirmed per change, attempts, final outcome.
4. **Evals:** the results table by agent version and model, with links to failing traces.

## 6. Schedule

| Day | Build | Done when |
|---|---|---|
| Fri | Mock Ads API with scenario generator; agent v0 with tools; trace files; run on 10 accounts and read every trace | The agent proposes changes end to end and every run has a readable trace |
| Sat | Eval harness and 30 to 40 cases with traps; iterate to v1 and v2; validator; approval flow; Applier with retries and ledger; fault injection on | Results table shows the score moving across versions; faulty applies end in correct ledger states |
| Sun | Durable turns with leases and replay; SSE live view; UI polish; deploy; held-out eval run; 2-minute demo video; README and write-up | Kill-the-worker demo works on the public URL; the link goes to the headhunter |

If time runs short, cut in this order: second model comparison, edit-before-approve, multi-viewer live view. Do not cut the evals or the ledger.

## 7. Out of scope (stretch, week two)

- Redirecting a turn mid-run.
- Undo of applied changes.
- A second adapter (for example GitHub or Stripe) to prove the core is general.
- A/B test decision-rule simulator (peeking, sequential testing).
- Real Google Ads API, auth for multiple users, landing page generation.

## 8. Deliverables

- Public repo with a README: the problem, the architecture diagram, how to run the evals, the results table, known failure modes.
- Live deployed demo.
- 2-minute video: agent audits an account, a trap is handled correctly, approve, apply with faults, honest ledger, kill the worker and resume.
- Write-up post: what the agent got wrong, how each version fixed it, what still fails.
- Answers to the two Flint form questions (what you built; the hardest problem), drawn from the write-up.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Model spend during iteration | Spend cap; iterate on the dev set; run the held-out set once |
| Mock data feels fake | Base distributions on public Google Ads benchmarks; keep scenarios small and explained |
| Overfitting prompts to eval cases | Held-out set; report both scores |
| Durable turns take longer than planned | Built on Sunday after the agent and evals exist, so a slip costs polish, not substance |
| Judge model disagrees with human labels | Report the agreement rate; lean on the deterministic metrics |

## 10. Open questions

1. Which model or models to use, and the total budget for the three days.
2. Hosting choice for the worker and Postgres (Railway, Fly, or similar).
3. Whether to include the second-model comparison in the results table.
