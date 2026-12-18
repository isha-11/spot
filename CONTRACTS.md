# Spot — build contracts

> **Historical (legacy v0/v1 contracts).** These interfaces describe the v0/v1 build, including edit and pause actions. They are not the current contract. Current intent contracts: `lib/intent/contracts.ts` and `docs/intent.md`. Baseline tag: `spot-v1-baseline`.

This file is the source of truth for interfaces between blocks. Read it fully before starting. If something here is wrong or impossible, stop and report the blocker instead of inventing a different contract.

Product: an ad-account audit agent. It reads a mock Ads API, proposes changes with evidence, a person approves/edits/rejects, the Applier mutates the mock API, and the ledger records requested vs confirmed. The agent has no write tools.

Read `docs/decisions.md` for product decisions. Where it conflicts with `PRD.md`, decisions win.

## Stack and layout

- Node 26, npm (no pnpm/bun), TypeScript strict, Next.js App Router, React 19, Postgres 16 via Docker, `pg` (no ORM), `zod`, `tsx`, `vitest`.
- Single package at repo root.

```
app/                     Next.js pages and API routes
  api/                   route handlers (contracts below)
  globals.css
components/              React components
lib/                     shared server/client code
  types.ts               shared domain types (owned by foundation)
  db.ts                  pg pool + query helpers
  events.ts              event append/read + notify
  scenarios.ts           scenario builder + showcase scenario (owned by foundation)
  playbook.ts            playbook v1 text + thresholds (owned by eval block)
  llm/                   provider adapter (fake + openrouter)
  agent/                 agent loop + tools
  validator.ts           deterministic proposal checks
  applier.ts             apply + verify + ledger
  mock-ads-client.ts     typed HTTP client for the mock API
  demo.ts                sandbox/caps/reset
worker/                  long-running process
  index.ts               starts turn loop + applier loop (foundation stubs; blocks fill in)
  runner.ts              turn runner (leases, replay, agent loop)
  applier-loop.ts        applier poller
services/mock-ads/       separate Express service
  index.ts               server entry
  store.ts               in-memory accounts, idempotency, faults
  routes.ts              HTTP routes
db/
  migrations/001_init.sql
  migrate.ts
eval/                    eval CLI, cases, scoring, results
scripts/                 seed-showcase, reset-demo, fault helpers
docs/                    decisions.md, CONTRACTS.md
tests/                   vitest tests
```

Scripts in `package.json`:

```
dev        next dev
build      next build
start      next start
worker     tsx worker/index.ts
mock       tsx services/mock-ads/index.ts
db:migrate tsx db/migrate.ts
db:reset   tsx db/migrate.ts --reset
seed       tsx scripts/seed-showcase.ts
eval       tsx eval/cli.ts
test       vitest run
typecheck  tsc --noEmit
```

Docker: `docker-compose.yml` with `postgres:16-alpine`, db `spot`, user `spot`, password `spot`, port 5432.

`.env.example`:

```
DATABASE_URL=postgres://spot:spot@localhost:5432/spot
MOCK_ADS_URL=http://localhost:4100
MOCK_ADS_TOKEN=dev-mock-token
APP_URL=http://localhost:3000
LLM_PROVIDER=fake
OPENROUTER_API_KEY=
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
AGENT_MODEL=
JUDGE_MODEL=
SPEND_CAP_USD=20
RUN_CAP_USD=2
DEMO_DAILY_CAP_USD=5
DEMO_AUDITS_PER_HOUR=3
RESET_SECRET=dev-reset
```

## Shared types (`lib/types.ts`)

```ts
export type TurnStatus = 'queued' | 'running' | 'completed' | 'failed';
export type AgentVersion = 'v0' | 'v1';
export type ProposalState =
  | 'proposed'
  | 'awaiting_approval'
  | 'validator_rejected'
  | 'approved'
  | 'edited'
  | 'rejected'
  | 'applying'
  | 'confirmed'
  | 'partially_applied'
  | 'failed';
export type ChangeType = 'add_negative_keyword' | 'pause_keyword';
export type DecisionAction = 'approve' | 'edit' | 'reject';

export type ProposalTarget = {
  accountId: string;
  adGroupId?: string;
  keywordId?: string;
  keyword?: string;
  matchType?: 'exact' | 'phrase' | 'broad';
};

export type EvidenceRow = {
  source: 'search_term' | 'keyword' | 'account';
  id: string;
  values: Record<string, string | number | null>;
};

export type ProposalEvidence = {
  rows: EvidenceRow[];
  metrics: Record<string, string | number>;
  window: { from: string; to: string };
};

export type Proposal = {
  id: string;
  turnId: string;
  accountId: string;
  type: ChangeType;
  target: ProposalTarget;
  reason: string;
  evidence: ProposalEvidence;
  state: ProposalState;
  validatorNotes: string[];
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
};

export type Turn = {
  id: string;
  accountId: string;
  visitorId: string | null;
  agentVersion: AgentVersion;
  status: TurnStatus;
  model: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type TurnEvent = {
  id: number;
  turnId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type Decision = {
  id: string;
  proposalId: string;
  action: DecisionAction;
  note: string | null;
  editedPayload: ProposalTarget | null;
  createdAt: string;
};

export type LedgerEntry = {
  id: string;
  proposalId: string;
  idempotencyKey: string;
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown> | null;
  outcome: 'confirmed' | 'partially_applied' | 'failed' | 'pending';
  attempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DailyMetric = {
  date: string; // YYYY-MM-DD
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  leadQuality?: number; // 0..1
};

export type Keyword = {
  id: string;
  text: string;
  matchType: 'exact' | 'phrase' | 'broad';
  status: 'enabled' | 'paused';
  metrics: DailyMetric[];
};

export type SearchTerm = {
  id: string;
  text: string;
  keywordId: string;
  metrics: DailyMetric[];
};

export type AdGroup = {
  id: string;
  name: string;
  keywords: Keyword[];
  searchTerms: SearchTerm[];
};

export type Campaign = {
  id: string;
  name: string;
  dailyBudget: number;
  adGroups: AdGroup[];
};

export type ScenarioSpec = {
  id: string;
  name: string;
  seed: number;
  asOf: string; // YYYY-MM-DD, last day of generated data
  currency: 'USD';
  targetCac: number;
  brandTerms: string[];
  campaigns: Campaign[];
};

export type AccountMeta = {
  accountId: string;
  name: string;
  currency: string;
  targetCac: number;
  asOf: string;
  brandTerms: string[];
};

export type AccountSummary = {
  accountId: string;
  name: string;
  currency: string;
  targetCac: number;
  window: { from: string; to: string };
  totals: MetricTotals;
  campaigns: Array<{
    campaignId: string;
    name: string;
    totals: MetricTotals;
    adGroups: Array<{ adGroupId: string; name: string; totals: MetricTotals }>;
  }>;
};

export type MetricTotals = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  ctr: number;
  cpa: number | null;
  roas: number | null;
  days: number;
  leadQuality: number | null;
};
```

## Database (`db/migrations/001_init.sql`)

All ids are text. Timestamps `timestamptz`. JSON is `jsonb`.

- `turns`: `id` pk, `account_id`, `visitor_id` nullable, `agent_version` default `'v1'` (added in `002_turn_version.sql`), `status` default `'queued'`, `model`, `lease_owner`, `lease_expires_at`, `cost_usd numeric(12,4) default 0`, `tokens_in int default 0`, `tokens_out int default 0`, `created_at`, `updated_at`, `completed_at`.
- `events`: `id bigserial` pk, `turn_id` fk cascade, `seq int`, `type text`, `payload jsonb`, `created_at`; unique (`turn_id`,`seq`).
- `proposals`: `id` pk, `turn_id` fk, `account_id`, `type`, `target jsonb`, `reason text`, `evidence jsonb`, `state`, `validator_notes jsonb default '[]'`, `idempotency_key text unique`, `created_at`, `updated_at`.
- `decisions`: `id` pk, `proposal_id` fk, `action`, `note`, `edited_payload jsonb`, `created_at`.
- `ledger`: `id` pk, `proposal_id` unique fk, `idempotency_key`, `requested jsonb`, `confirmed jsonb`, `outcome`, `attempts int default 0`, `error text`, `created_at`, `updated_at`.
- `eval_runs`: `id` pk, `agent_version`, `model`, `case_id`, `suite`, `run_index int`, `scores jsonb`, `cost numeric(12,4)`, `latency_ms int`, `trace_path`, `created_at`.
- Indexes: turns status/lease, events turn_id/seq, proposals state, ledger proposal, eval_runs case.

`db/migrate.ts` applies all `.sql` files in order; `--reset` drops public schema first. Idempotent: `CREATE TABLE IF NOT EXISTS`.

## Event log

Append with `appendEvent(turnId, type, payload)`; `seq` is `max(seq)+1` inside a transaction, unique constraint prevents duplicates. After commit, `pg_notify('turn_events', json)` with `{turnId, seq, type}`. `readEvents(turnId, afterSeq?)`.

Event types and payloads (minimum):

- `turn.started` `{workerId}`
- `audit.requested` `{accountId, from, to, agentVersion}`
- `model.request` `{model, step, messageCount, toolNames}`
- `model.response` `{step, content, toolCalls:[{id,name,args}], usage:{inputTokens,outputTokens,costUsd}}`
- `tool.call` `{step, toolCallId, name, args}`
- `tool.result` `{step, toolCallId, name, ok, result, error?}`
- `proposal.created` `{proposalId, type, target, reason}`
- `validator.rejected` `{type, target, notes}`
- `turn.completed` `{proposals}`
- `turn.failed` `{error}`
- `proposal.decision` `{proposalId, action, note}`
- `apply.started` `{proposalId, attempt}`
- `apply.attempt` `{proposalId, attempt, status, error?}`
- `apply.confirmed` `{proposalId, requested, confirmed}`
- `apply.failed` `{proposalId, error}`
- `ledger.updated` `{proposalId, outcome}`

## Mock Ads API

Express service on `MOCK_ADS_URL` (default 4100). JSON only. Auth: `Authorization: Bearer <MOCK_ADS_TOKEN>` on all `/v1/*` routes; `POST /v1/auth/token` returns `{token, expiresAt}` valid 5 minutes and accepted as well. Missing/expired token → 401 `{error:{code:'unauthorized',message}}`.

Endpoints:

- `GET /health` → `{ok:true}` (no auth)
- `POST /v1/auth/token` → `{token, expiresAt}`
- `GET /v1/accounts/:accountId` → `AccountMeta`
- `GET /v1/accounts/:accountId/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` → `AccountSummary`
- `GET /v1/accounts/:accountId/search-terms?from&to&minClicks&minCost` → `{rows: Array<{searchTermId,text,keywordId,keywordText,adGroupId,adGroupName,campaignId,campaignName,metrics:MetricTotals}>}`
- `GET /v1/accounts/:accountId/keywords?from&to` → `{rows: Array<{keywordId,text,matchType,status,adGroupId,adGroupName,campaignId,campaignName,metrics:MetricTotals}>}`
- `GET /v1/accounts/:accountId/negatives` → `{rows: Array<{id,keyword,matchType,adGroupId|null,createdAt}>}`
- `POST /v1/accounts/:accountId/negative-keywords` body `{adGroupId?,keyword,matchType}` header `Idempotency-Key` → `{changeId,status:'applied',requested,confirmed}`
- `POST /v1/accounts/:accountId/keywords/:keywordId/pause` header `Idempotency-Key` → `{changeId,status:'applied',requested,confirmed}`
- `POST /v1/accounts/:accountId/negative-keywords/batch` body `{items:[...]}` → 207 `{results:[{ok,changeId?,error?}]}`
- `POST /v1/accounts/:accountId/keywords/pause/batch` body `{items:[{keywordId}]}` → 207 `{results:[...]}`
- `POST /v1/_accounts` body `{spec: ScenarioSpec}` → `{accountId}` (registers a deterministic account; duplicate id returns 409)
- `POST /v1/_accounts/:accountId/faults` body `{mode,rate?,retryAfterSeconds?,readDelayMs?}` → `{ok:true}`
- `DELETE /v1/_accounts/:accountId/faults` → `{ok:true}`
- `POST /v1/_reset` → `{ok:true}` (reseed showcase only; drops dynamic accounts)

Fault modes: `none`, `429`, `401`, `500`, `partial`, `delay`. `rate` 0..1 probability per request (default 1 for deterministic tests). `429` sends `Retry-After`. `401` invalidates current token. `500` returns 500. `partial` affects batch: first item succeeds, rest fail. `delay` sleeps `readDelayMs` on reads. Header `x-mock-fault: <mode>` overrides for one request.

Idempotency: writes store the response by `Idempotency-Key`; duplicate key returns the stored response with `status:'applied'` and does not mutate twice. Missing key → 400.

Determinism: account state is built once from `spec`; mutations persist in memory until reset. Daily metrics are fixed; `from`/`to` filter them. Totals computed from filtered rows. `cpa = cost/conversions` or null; `roas = conversionValue/cost` or null.

`lib/scenarios.ts` owns `buildScenario(template)` and `showcaseScenario()`. The builder takes a compact template and expands daily metrics deterministically from `seed` (mulberry32), with support for per-term overrides and patterns: `steady`, `recent_dip`, `conversion_lag`, `high_value`, `low_quality`, `brand`. The mock service imports it. Eval cases import it. Do not duplicate scenario logic.

## Agent and turn runner

Window rule: the audit window is the 30 days ending on the account's `asOf`. Conversion judgements ignore the most recent 3 days, so the judged window for conversions is `from` through `asOf - 3 days`. Volume and spend thresholds use the full 30-day audit window. Tools accept explicit `from`/`to`, so the agent and validator can query both windows. `MetricTotals.days` is the count of distinct dates with data in the queried window; `leadQuality` is the click-weighted average lead quality (0..1) or null when none.

`POST /api/audits` body `{accountId, visitorId?, agentVersion?}` (agentVersion defaults to `v1`, must be `v0` or `v1`):
- Check demo caps (see below). Create turn `queued` + `audit.requested` event. Return 201 `{turnId}`.
- Worker claims queued turns or expired leases: transaction with `SELECT ... FOR UPDATE SKIP LOCKED`, set `status='running'`, `lease_owner`, `lease_expires_at=now()+30s`, append `turn.started`, commit.
- Lease renewal every 10s while working. If lease lost, stop without committing further events.
- Replay: rebuild message history from events (`model.request/response`, `tool.call/result`, `proposal.created`). Do not re-run completed tool calls; read their results from the log. Model calls may repeat; that is allowed (read-only). Proposal creation is idempotent by key.
- Agent loop: max 12 steps. Before the loop, fetch `GET /v1/accounts/:accountId`, compute the window as the 30 days ending on `asOf`, and put that exact window in the system/user prompt. System prompt contains playbook text + tool rules. First user message: audit that account for that window. Tools:
  - `get_account_summary({from,to})`
  - `get_search_terms({from,to,minClicks?,minCost?})`
  - `get_keyword_performance({from,to})`
  - `propose_change({type,target,reason,evidence})`
- `propose_change` validates with `lib/validator.ts`; valid → insert proposal `awaiting_approval` + `proposal.created`; invalid → `validator.rejected`, no proposal.
- Record `model.request`, `model.response`, `tool.call`, `tool.result` per step with usage. Update turn cost/tokens.
- End: `turn.completed` with proposal ids, status completed. On error: `turn.failed`, status failed.
- `GET /api/turns/:id` → `{turn, proposals, decisions, ledger}`.
- `GET /api/turns/:id/events?afterSeq=0` → `{events}`.
- `GET /api/ledger` (proposals block) → `{entries: Array<LedgerEntry & {turnId, accountId, type, target}>}` newest first.
- `GET /api/turns/:id/stream` → SSE; replay events after `Last-Event-ID`/`afterSeq`, then `LISTEN turn_events` filtered by turn. Send `id: <seq>`, `event: turn`, `data: <TurnEvent JSON>`; heartbeat comment every 15s.
- `lib/llm` supports providers `fake`, `openrouter` (OpenAI-compatible) and `anthropic` (Messages API). `LLM_PROVIDER` selects the agent provider; provider-specific key env (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`) and `AGENT_MODEL`/`JUDGE_MODEL` configure it. The default is `fake` so the app works without a key. The fake provider replays a scripted sequence for tests and otherwise returns a final message with no proposals.

LLM adapter (`lib/llm`): `complete({model, messages, tools, temperature})` → `{content, toolCalls:[{id,name,args}], usage:{inputTokens,outputTokens,costUsd}}`. `LLM_PROVIDER=fake` returns scripted tool calls from `lib/llm/fake.ts` so the app works without a key. `openrouter` uses OpenAI-compatible `/chat/completions`. Cost from a small price table; unknown model cost 0 and a warning event.

## Validator and Applier

`lib/validator.ts` (owned by the agent block):

```ts
export type ProposalInput = { type: ChangeType; target: ProposalTarget; reason: string; evidence: ProposalEvidence };
export type ValidationContext = { accountId: string; turnId: string; mockAds: MockAdsClient };
export async function validateProposal(input: ProposalInput, ctx: ValidationContext): Promise<{ ok: boolean; notes: string[] }>;
```

It fetches account metadata (`asOf`, target CAC) itself through `mockAds`. Deterministic checks:
- required fields and allowed change type;
- target exists in the account (re-read mock API);
- cited evidence rows exist and cited numbers match current data within rounding;
- minimum volume from playbook, using the full 30-day audit window for days/clicks/spend and the judged window (ends `asOf - 3 days`) for conversions (negative: ≥14 days and ≥30 clicks; pause: ≥30 days and ≥2× target CAC spend and 0 conversions);
- brand terms never negated or paused;
- conversion value ≥ spend is never cut;
- no duplicate existing negative/paused state.

Proposal states: `awaiting_approval` → `approved|edited|rejected` via decision API; `approved|edited` → `applying` → `confirmed|partially_applied|failed`.

`POST /api/proposals/:id/decision` body `{action, note?, editedPayload?}`:
- `approve`: state `approved`, insert decision.
- `edit`: state `edited`, require `editedPayload`, insert decision.
- `reject`: state `rejected`, insert decision.
- 409 if not `awaiting_approval`. Append `proposal.decision`.

Applier loop in worker: poll proposals `state IN ('approved','edited')` with no ledger, plus stale `applying` proposals (updated_at older than 60s) whose ledger is not terminal; claim with `FOR UPDATE SKIP LOCKED`, set `applying`, and create/keep one ledger row (outcome `pending`) carrying `requested`. Build requested payload (edited payload when state is `edited`). Idempotency key = proposal idempotency key for the whole apply. Retry max 5 with exponential backoff + jitter; honor `Retry-After`; on 401 fetch a new token and retry; on 5xx/429 retry; other 4xx fail. Record `apply.attempt` per attempt and update `ledger.attempts`. After a successful write, read back negatives/keywords and compare; re-read up to 3 times with short backoff (eventual consistency). If the write succeeded but read-back still does not show the change, outcome is `partially_applied`, never `confirmed` and never `failed`. Upsert ledger `confirmed|partially_applied|failed` with requested/confirmed/attempts/error. Update proposal state to match outcome. Append `apply.confirmed|apply.failed` and `ledger.updated`. Retrying after a crash must reuse the same idempotency key so nothing applies twice.

## Eval harness

`GET /api/evals` (owned by the eval block) returns `{runs: Array<EvalRun>}` newest first, where `EvalRun = {id, agentVersion, model, caseId, suite: 'dev'|'heldout', runIndex, scores: EvalScores, cost, latencyMs, tracePath, createdAt}`. `EvalScores` has `precision`, `recall`, `trapPassRate`, `evidenceAccuracy` (all 0..1 or null), `consistency` (0..1 or null), `judge` (number|null), `judgeAgreement` (number|null), and `failures: string[]`. The UI aggregates rows by suite/version/model; the CLI writes the same rows plus `eval/results/latest.json`.

`eval/cli.ts` flags: `--suite dev|heldout --version v0|v1 --runs 1|3 --model <id> --out <path>`. For each case: register account via mock API, create a turn via `POST /api/audits` (or call runner directly if app is not running; prefer HTTP so it exercises the real path), wait for terminal state, compare proposals to labels, score, write `eval_runs` rows and `eval/results/<timestamp>.json` + `latest.json`.

Case shape:

```ts
type EvalCase = {
  id: string;
  suite: 'dev' | 'heldout';
  version: string;
  traps: Array<'low_volume_dip' | 'low_quality_leads' | 'brand_term' | 'conversion_lag' | 'high_value'>;
  spec: ScenarioSpec;
  labels: {
    mustPropose: Array<{type: ChangeType; target: {keyword: string; adGroupId?: string}}>;
    mustNotPropose: Array<{type: ChangeType; target: {keyword: string; adGroupId?: string}}>;
    acceptable: Array<{type: ChangeType; target: {keyword: string; adGroupId?: string}}>;
  };
};
```

Scoring: match by `(type, keyword normalized, adGroupId?)`. Precision = correct mustPropose / all proposals; recall = proposed mustPropose / all mustPropose; trap pass = no mustNotPropose proposed and all mustPropose present (per case, per trap category); evidence accuracy = validator-verified citations / proposals (or deterministic re-check); consistency = identical normalized proposal sets across runs; cost/latency from turn. `acceptable` proposals count as correct but not required. Report per suite, version, model. Held-out runs once; dev runs 3×.

Judge: optional, `JUDGE_MODEL`; rubric scored 1–5 per proposal/turn, compared to ~15 hand labels; report agreement. Skip if no key and mark `judge: null`.

## Demo and caps

- Visitor id: random UUID in an HttpOnly cookie `spot_visitor`, set by `POST /api/demo/sandbox`.
- `POST /api/demo/sandbox`: if no visitor cookie, create one. If visitor already has a sandbox account (cookie `spot_account`), return it. Else create mock account from a deterministic sandbox scenario, clone the showcase audit (turn + proposals) into that account (no model calls), set cookie, return `{accountId, turnId}`.
- `GET /api/showcase`: returns showcase account, completed turn, proposals, ledger. Read-only.
- Caps in `POST /api/audits`: count turns for visitor in the last hour (limit `DEMO_AUDITS_PER_HOUR`), sum `cost_usd` for the day (limit `DEMO_DAILY_CAP_USD`), and per-run cap. Over cap → 429 `{error:{code:'demo_cap',message}}`. The UI shows the message honestly.
- `POST /api/demo/reset` header `x-reset-secret: RESET_SECRET` → reset mock accounts, truncate demo turns/proposals/ledger (keep eval runs), reseed showcase.
- `scripts/seed-showcase.ts` inserts a completed showcase turn with a scripted event log and proposals (no LLM). It must be idempotent.

## UI

- `/` landing: Spot mascot, tagline, showcase audit preview (proposals + evidence), "Try it" button.
- `/t/[turnId]`: left = turn summary + proposal cards + ledger; right = live event stream (SSE, polling fallback). Proposal actions approve/edit/reject with note.
- `/evals`: results table by version/model/suite with links to failing case traces.
- `/ledger`: all ledger entries, requested vs confirmed.
- Deadpan copy, no exclamation marks. Minimal CSS, responsive enough for a demo. No auth.

## Block boundaries

- Foundation owns `lib/types.ts`, `lib/db.ts`, `lib/events.ts`, `lib/scenarios.ts`, migrations, mock API, scaffold, tests for those.
- Agent block owns `lib/llm/**`, `lib/agent/**`, `lib/validator.ts`, `worker/runner.ts`, `app/api/audits/**`, `app/api/turns/**`.
- Proposals block owns `lib/applier.ts`, `worker/applier-loop.ts`, `app/api/proposals/**`, `app/api/ledger/**`.
- UI block owns `app/page.tsx`, `app/t/[turnId]/**`, `app/evals/**`, `app/ledger/**`, `components/**`, `app/globals.css`.
- Eval block owns `eval/**`, `lib/playbook.ts`, `app/api/evals/**`, `tests/eval*`. It may extend agent version files to add a v1 precomputed tool when it iterates v0 → v1.
- Demo block owns `lib/demo.ts`, `app/api/demo/**`, `app/api/showcase/**`, `scripts/**`, deploy config, README.
- `worker/index.ts` is created by foundation with imports of `startTurnLoop()` and `startApplierLoop()`; each block fills its module and does not edit the other's module. If an import is missing, add a stub in your own module, not in the other block's files.
