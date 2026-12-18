#!/bin/sh
# Container entrypoint. SERVICE selects the process: web | worker | mock | seed | reset.
set -eu

SERVICE="${SERVICE:-web}"

case "$SERVICE" in
  web)
    npx tsx db/migrate.ts
    # Seeding needs the mock Ads API. Retry for a while, then carry on: the showcase
    # route answers 404 with a clear message until a seed succeeds.
    attempt=0
    until npx tsx scripts/seed-showcase.ts; do
      attempt=$((attempt + 1))
      if [ "$attempt" -ge 10 ]; then
        echo "showcase seed failed after $attempt attempts; starting web anyway" >&2
        break
      fi
      sleep 3
    done
    exec npx next start -H 0.0.0.0 -p "${PORT:-3000}"
    ;;
  worker)
    exec npx tsx worker/index.ts
    ;;
  mock)
    exec npx tsx services/mock-ads/index.ts
    ;;
  seed)
    npx tsx db/migrate.ts
    exec npx tsx scripts/seed-showcase.ts "$@"
    ;;
  reset)
    exec npx tsx scripts/reset-demo.ts
    ;;
  *)
    echo "unknown SERVICE '$SERVICE' (expected web, worker, mock, seed or reset)" >&2
    exit 64
    ;;
esac
