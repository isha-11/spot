#!/usr/bin/env bash
# Kill the worker mid-audit, start a new one, and show the turn resume with no duplicates.
#
# Needs: Postgres, the mock Ads API and the web app running, and NO other worker running.
# Uses the fake LLM with a slow scripted audit (real tool calls, two real proposals).
#
#   APP_URL=http://localhost:3000 scripts/demo-kill-worker.sh
#
# Env (this script sets them on its own workers only; defaults elsewhere are unchanged):
#   FAKE_SCRIPT_FILE, FAKE_STEP_DELAY_MS  slow scripted fake model (lib/llm/fake.ts)
#   WORKER_LEASE_TTL_MS                   shortens the lease so the demo does not wait 30s
set -euo pipefail

cd "$(dirname "$0")/.."
APP_URL="${APP_URL:-http://localhost:3000}"
LEASE_MS="${WORKER_LEASE_TTL_MS:-6000}"
STEP_MS="${FAKE_STEP_DELAY_MS:-2500}"
WORK="$(mktemp -d)"
JAR="$WORK/jar"
WORKER_PIDS=()
cleanup() {
  for pid in "${WORKER_PIDS[@]:-}"; do
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  done
  rm -rf "$WORK"
}
trap cleanup EXIT

say() { printf '\n== %s\n' "$*"; }
json() { node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));$1"; }

say "Sandbox account"
SB=$(curl -fsS -c "$JAR" -b "$JAR" -X POST "$APP_URL/api/demo/sandbox")
ACCOUNT=$(echo "$SB" | json 'console.log(j.accountId)')
VISITOR=$(awk '$6=="spot_visitor"{print $7}' "$JAR")
echo "account $ACCOUNT"

say "Scripted audit: two reads, one keyword read, two proposals, one model call per ${STEP_MS}ms"
curl -fsS "$APP_URL/api/showcase" > "$WORK/showcase.json"
node -e '
const fs = require("fs");
const show = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const account = process.argv[2];
const w = show.proposals[0].evidence.window;
const propose = (p) => ({ name: "propose_change", args: {
  type: p.type, target: { ...p.target, accountId: account }, reason: p.reason, evidence: p.evidence } });
const neg = show.proposals.find((p) => p.type === "add_negative_keyword");
const pause = show.proposals.find((p) => p.type === "pause_keyword");
const steps = [
  { content: "Reading the account.", toolCalls: [
    { name: "get_account_summary", args: { from: w.from, to: w.to } },
    { name: "get_search_terms", args: { from: w.from, to: w.to, minClicks: 20 } } ] },
  { content: "Reading keywords.", toolCalls: [{ name: "get_keyword_performance", args: { from: w.from, to: w.to } }] },
  { content: "Proposing a negative keyword.", toolCalls: [propose(neg)] },
  { content: "Proposing a pause.", toolCalls: [propose(pause)] },
  { content: "Two proposals, evidence attached." },
];
fs.writeFileSync(process.argv[3], JSON.stringify(steps));
' "$WORK/showcase.json" "$ACCOUNT" "$WORK/script.json"

start_worker() {
  FAKE_SCRIPT_FILE="$WORK/script.json" FAKE_STEP_DELAY_MS="$STEP_MS" WORKER_LEASE_TTL_MS="$LEASE_MS" \
    LLM_PROVIDER=fake node --import tsx worker/index.ts > "$WORK/worker-$1.log" 2>&1 &
  echo $!
}

say "Start worker A and queue the audit"
PID_A=$(start_worker A); WORKER_PIDS+=("$PID_A")
echo "worker A pid $PID_A"
TURN=$(curl -fsS -X POST "$APP_URL/api/audits" -H 'content-type: application/json' \
  -d "{\"accountId\":\"$ACCOUNT\",\"visitorId\":\"$VISITOR\"}" | json 'console.log(j.turnId)')
echo "turn $TURN"
echo "watch it: $APP_URL/t/$TURN"

events() { curl -fsS "$APP_URL/api/turns/$TURN/events"; }
count() { events | json "console.log(j.events.filter(e=>e.type==='$1').length)"; }

say "Wait for the first proposal, then kill -9 worker A"
for _ in $(seq 1 120); do
  if [ "$(count proposal.created)" -ge 1 ]; then break; fi
  sleep 0.5
done
if [ "$(count proposal.created)" -lt 1 ]; then
  echo "no proposal appeared; worker log:"; cat "$WORK/worker-A.log"; exit 1
fi
kill -9 "$PID_A"
echo "killed worker A (pid $PID_A). last events: $(events | json "console.log(j.events.map(e=>e.type).slice(-3).join(' > '))")"
curl -fsS "$APP_URL/api/turns/$TURN" | json 'console.log("turn status:", j.turn.status, "| lease owner:", j.turn.leaseOwner, "| proposals so far:", j.proposals.length)'

say "Start worker B (it takes over once the ${LEASE_MS}ms lease expires)"
PID_B=$(start_worker B); WORKER_PIDS+=("$PID_B")
echo "worker B pid $PID_B"
STATUS=""
for _ in $(seq 1 120); do
  STATUS=$(curl -fsS "$APP_URL/api/turns/$TURN" | json 'console.log(j.turn.status)')
  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "failed" ]; then break; fi
  sleep 1
done
echo "turn status: $STATUS"

say "Event log"
events | json '
for (const e of j.events) {
  const p = e.payload || {};
  const extra = e.type.startsWith("tool.") ? " " + p.name + " " + p.toolCallId : e.type === "turn.started" ? " " + p.workerId : e.type === "proposal.created" ? " " + p.proposalId : "";
  console.log(String(e.seq).padStart(3), e.type + extra);
}'

say "Duplicate check"
events | json '
const ev = j.events;
const calls = ev.filter((e) => e.type === "tool.call").map((e) => e.payload.toolCallId);
const results = ev.filter((e) => e.type === "tool.result").map((e) => e.payload.toolCallId);
const props = ev.filter((e) => e.type === "proposal.created").map((e) => e.payload.proposalId);
const dup = (a) => a.length - new Set(a).size;
const started = ev.filter((e) => e.type === "turn.started").map((e) => e.payload.workerId);
console.log("turn.started events :", started.length, "(" + started.join(", ") + ")");
console.log("tool.call           :", calls.length, "duplicates:", dup(calls));
console.log("tool.result         :", results.length, "duplicates:", dup(results));
console.log("proposal.created    :", props.length, "duplicates:", dup(props));
const ok = ev.at(-1).type === "turn.completed" && started.length >= 2 && !dup(calls) && !dup(results)
  && !dup(props) && calls.length === results.length && props.length === 2;
console.log(ok ? "RESULT: resumed after kill -9, no duplicated tool calls or proposals" : "RESULT: FAIL");
process.exit(ok ? 0 : 1);'
echo "proposals in db: $(curl -fsS "$APP_URL/api/turns/$TURN" | json 'console.log(j.proposals.length)')"
