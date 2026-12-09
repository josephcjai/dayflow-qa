#!/usr/bin/env bash
# Brings up the QA-owned mobile backend stack (its own Postgres + API + TLS proxy — see
# ../backend/docker-compose.mobile-qa.yml). Uses an explicit project name so this is never
# confused with, or torn down by, the web suite's own `docker compose` project.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../backend"

if [ ! -f .env.mobile-qa ]; then
  cp .env.mobile-qa.example .env.mobile-qa
fi

./generate-tls-cert.sh

# Phase 1 lesson (see NETWORK_ISOLATION.md's "Operational lesson" note): a stray leftover process
# from an earlier, unrelated script run can silently keep squatting on a port this stack is about
# to bind, and Windows + Docker Desktop's port-forwarding doesn't reliably error out when that
# happens — it just means some connections land on the wrong process. Check first, rather than
# trust that a previous script's own cleanup actually worked.
EXISTING_ON_PORT=$(netstat -ano 2>/dev/null | grep -E ":${MOBILE_QA_TLS_PORT:-8543}[^0-9].*LISTENING" || true)
if [ -n "$EXISTING_ON_PORT" ] && ! docker ps --format '{{.Names}}' | grep -q '^dayflow-mobile-qa-nginx-tls$'; then
  echo "Something is already listening on port ${MOBILE_QA_TLS_PORT:-8543} and it isn't this stack's own container:" >&2
  echo "$EXISTING_ON_PORT" >&2
  echo "Find and stop it (see its PID above, e.g. via 'tasklist') before bringing this stack up." >&2
  exit 1
fi

if [ ! -d "../../../.dev-checkout/DayFlow/server" ]; then
  echo "No pinned dev checkout found. Run 'npm run checkout:dev-ref' from the repo root first." >&2
  exit 1
fi
if [ ! -f "../../../.dev-checkout/DayFlow/server/Dockerfile.qa" ]; then
  cp "../../../docker/api.Dockerfile" "../../../.dev-checkout/DayFlow/server/Dockerfile.qa"
fi

docker compose -p dayflow-mobile-qa -f docker-compose.mobile-qa.yml --env-file .env.mobile-qa up -d --build

echo "Waiting for api-mobile-qa to become healthy..."
for i in $(seq 1 30); do
  STATUS=$(docker inspect -f '{{.State.Health.Status}}' dayflow-mobile-qa-postgres 2>/dev/null || echo "unknown")
  if [ "$STATUS" = "healthy" ]; then
    break
  fi
  sleep 2
done

# The server image only ships the compiled dist/ output and runs it directly — it never auto-runs
# schema migrations on startup (confirmed 2026-12-07: a fresh container against an older Postgres
# volume failed registration outright with `column "email_verified" of relation "users" does not
# exist` until this was run by hand). `npm run migrate` itself needs `tsx`, stripped from the
# `--omit=dev` production image, but the already-compiled dist/db/migrate.js runs fine under plain
# node and the ALTER TABLE ... ADD COLUMN IF NOT EXISTS statements inside are idempotent, so
# running this every single time (not just after a schema change) is always safe.
echo "Running schema migrations (idempotent; dist/db/migrate.js uses IF NOT EXISTS throughout)..."
docker exec dayflow-mobile-qa-api node dist/db/migrate.js

curl -sk -o /dev/null -w "nginx-mobile-tls -> HTTP %{http_code}\n" "https://localhost:${MOBILE_QA_TLS_PORT:-8543}/api/auth/config" || true
echo "Mobile QA backend stack is up (project: dayflow-mobile-qa)."
