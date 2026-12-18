# Spot

**A dog who audits ad accounts. He shows his evidence.**

Spot reads a mock Ads API, proposes changes with evidence, waits for a person to approve them, applies the changes through an unreliable API, and writes a ledger of what was requested versus what was confirmed. The agent has no write tools. Spot shows his evidence and does not overclaim.

This README is a skeleton. The full write-up comes later.

## What is here

- Next.js app (App Router, React 19) with the UI, API routes and SSE stream.
- Postgres schema and migrations for turns, events, proposals, decisions, ledger and eval runs.
- An append-only turn event log with `LISTEN`/`NOTIFY` support.
- A deterministic scenario builder and the showcase account (Northwind Coffee).
- A separate Express Mock Ads API with auth, faults and idempotent writes.
- A worker process for the turn runner and the Applier.
- An eval harness for labelled scenarios.
- Tests with vitest.

## Stack

TypeScript strict, Node 26, npm, Next.js App Router, React 19, Postgres 16 in Docker, `pg`, `zod`, `express`, `tsx`, `vitest`.

## Setup

```bash
npm install
docker compose up -d
cp .env.example .env
npm run db:migrate
npm run mock
npm run dev
```

In a second terminal:

```bash
npm run worker
```

Docker Compose v1 users can run `docker-compose up -d` instead. Postgres is expected at `postgres://spot:spot@localhost:5432/spot`. The Mock Ads API listens on `http://localhost:4100` and seeds the showcase account on start. `npm run seed` and `npm run worker` are filled in by later blocks.

`GET /api/health` reports database and Mock Ads API status.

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
| `seed` | `tsx scripts/seed-showcase.ts` | Seed the showcase turn (later block) |
| `eval` | `tsx eval/cli.ts` | Run the eval suite (later block) |
| `test` | `vitest run` | Run tests |
| `typecheck` | `tsc --noEmit` | TypeScript check |

## Layout

See `CONTRACTS.md` for the binding layout, shared types, API endpoints and block boundaries. `docs/decisions.md` records settled product decisions.
