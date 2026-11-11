#!/usr/bin/env bash
# Tears down the QA-owned mobile backend stack only (project dayflow-mobile-qa) — never touches
# the web suite's stack (a different compose project entirely) or anything dev-owned.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../backend"

if [ ! -f .env.mobile-qa ]; then
  cp .env.mobile-qa.example .env.mobile-qa
fi

docker compose -p dayflow-mobile-qa -f docker-compose.mobile-qa.yml --env-file .env.mobile-qa down -v
