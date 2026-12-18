# Deploying Spot on Railway

One Railway project, one repo, one Docker image. Four long-running services (Postgres, web, worker, mock Ads API) plus an optional cron service for the scheduled demo reset.

The image is built from `Dockerfile`. `SERVICE` selects the process at start (`scripts/start.sh`):

| `SERVICE` | Process | Notes |
|---|---|---|
| `web` (default) | migrate, seed showcase, `next start` | Migrations run on every start. The seed is idempotent and retries for about 30 seconds while the mock service comes up. |
| `worker` | `tsx worker/index.ts` | Turn runner and Applier. No HTTP port. |
| `mock` | `tsx services/mock-ads/index.ts` | Reads `PORT` (or `MOCK_ADS_PORT`). |
| `seed` | migrate, `scripts/seed-showcase.ts` | One-shot. Pass `--force` to rebuild the showcase. |
| `reset` | `scripts/reset-demo.ts` | One-shot, for cron. |

## Services

Create the project, then add services in this order. Config files are per service: set "Config as Code path" in each service's settings.

| Service | Source | Config path | `SERVICE` | Healthcheck |
|---|---|---|---|---|
| `postgres` | Railway Postgres plugin (16) | n/a | n/a | managed |
| `mock` | this repo | `railway.mock.json` | `mock` | `GET /health` |
| `web` | this repo | `railway.json` | `web` | `GET /api/health` (reports database and mock status, 503 when either is down) |
| `worker` | this repo | `railway.worker.json` | `worker` | none (no port); restart policy `ALWAYS` |
| `reset` (optional) | this repo | `railway.reset.json` | `reset` | none; cron `0 */6 * * *` |

Give `web` a public domain. Keep `mock` on the private network only; the web and worker services reach it through Railway private networking, for example `http://mock.railway.internal:4100`. Because the mock keeps state in memory, run exactly one `mock` replica and expect its state to vanish on restart (the next demo reset restores the showcase, and sandbox accounts are re-registered on demand).

## Environment variables

Set these as service variables. `${{...}}` is Railway reference syntax.

| Variable | web | worker | mock | reset | Value |
|---|---|---|---|---|---|
| `SERVICE` | yes | yes | yes | yes | `web`, `worker`, `mock`, `reset` |
| `DATABASE_URL` | yes | yes | no | yes | `${{Postgres.DATABASE_URL}}` |
| `MOCK_ADS_URL` | yes | yes | no | yes | `http://mock.railway.internal:4100` |
| `MOCK_ADS_TOKEN` | yes | yes | yes | yes | a long random string, identical everywhere |
| `PORT` | auto | n/a | set `4100` | n/a | Railway sets it for web; set `4100` on mock to match `MOCK_ADS_URL` |
| `APP_URL` | yes | yes | no | no | the public web URL |
| `LLM_PROVIDER` | yes | yes | no | no | `fake` (no key needed), `openrouter` or `anthropic` |
| `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` | yes | yes | no | no | only for the provider in use |
| `OPENROUTER_BASE_URL` | yes | yes | no | no | `https://openrouter.ai/api/v1` |
| `AGENT_MODEL` | yes | yes | no | no | cheap open-weight model id |
| `JUDGE_MODEL` | no | no | no | no | only for eval runs |
| `SPEND_CAP_USD` | yes | yes | no | no | hard global cap, for example `20` |
| `RUN_CAP_USD` | yes | yes | no | no | per-run cap, for example `2` |
| `DEMO_DAILY_CAP_USD` | yes | no | no | no | shared daily live-audit budget, for example `5` |
| `DEMO_AUDITS_PER_HOUR` | yes | no | no | no | per-visitor audits per hour, for example `3` |
| `RESET_SECRET` | yes | no | no | no | long random string for `POST /api/demo/reset` |

The default `LLM_PROVIDER=fake` keeps the site fully working with no model spend. Switch to a real provider only after setting the spend caps.

## First deploy

1. Add Postgres. Add `mock` and wait for `GET /health`.
2. Add `web`. On start it runs `db/migrate.ts`, then `scripts/seed-showcase.ts`, then `next start`. The seed fetches real numbers from the mock API, validates both showcase proposals with the same validator the agent uses, and refuses to write if either fails.
3. Add `worker`. It needs the schema, so deploy it after `web` has started once.
4. Check `https://<domain>/api/health` (expect `ok: true`), `https://<domain>/api/showcase` (expect a completed turn with two proposals) and `https://<domain>/api/demo/status`.

## Scheduled reset

`POST /api/demo/reset` with header `x-reset-secret: $RESET_SECRET` resets the mock accounts (`/v1/_reset`), deletes every visitor sandbox turn (proposals, decisions and ledger cascade), keeps `eval_runs`, and reseeds the showcase. Without `RESET_SECRET` set, the endpoint always answers 401.

Two ways to run it on a schedule:

- Railway cron service: the `reset` service above runs `scripts/reset-demo.ts` directly against the database and mock API (`railway.reset.json`, every 6 hours).
- Any external cron:

  ```bash
  curl -fsS -X POST -H "x-reset-secret: $RESET_SECRET" https://<domain>/api/demo/reset
  ```

A reset removes visitors' sandbox turns. A returning visitor keeps their cookie and gets a fresh sandbox on the next "Try it". The daily cap uses the UTC calendar day and recovers at 00:00 UTC. A reset does not refund budget: before deleting visitor turns it stores today's total on one retained row (`turn_spend_carry`), so a 6-hourly reset cannot multiply the daily cap.

## Local image check

```bash
docker build -t spot .
docker run --rm -e SERVICE=mock -e PORT=4100 -p 4100:4100 spot
curl localhost:4100/health
```

## Known deploy limits

- The mock Ads API is in-memory and single replica. A restart drops sandbox accounts until a visitor presses "Try it" again.
- The worker has no health endpoint. Railway restarts it on exit; a hung worker is caught by turn leases (another worker, or the same one after restart, resumes the turn).
- Migrations run only from `web`. Do not scale `web` above one replica without moving migrations to a pre-deploy step.
