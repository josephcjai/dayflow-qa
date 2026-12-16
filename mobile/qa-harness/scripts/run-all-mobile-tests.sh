#!/usr/bin/env bash
# Chains every mobile QA test script against one AVD boot — added once the suite reached 14
# separate run-*-test.sh scripts (one per phase, 0 through 11), the same point at which the web
# QA track added its own `npm run test:api` equivalent. Re-running 14 scripts one at a time by
# hand for every regression round (as every phase through Phase 11 did) stops being practical past
# this point.
#
# Three tests (LoginAndSeededDataTest, GoldenTimeLockTest, WidgetTest) rely on backend-seeded data
# whose slot times are relative to "now" at seeding time rather than registering their own
# disposable account — Phase 10/11 both hit real failures from running these scripts long after
# their fixtures were last seeded, across a day or even a calendar week boundary. This script
# re-seeds all three immediately before running, every time, so that staleness can never happen
# here regardless of how long it's been since the last run.
#
# Prerequisites: avd-boot.sh has already booted dayflow_qa_avd; backend-up.sh has already brought
# up the mobile QA backend stack. Each individual script still does its own install/redirect/
# instrument/confirm cycle — this just sequences them and summarizes the results.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

: "${MOBILE_QA_API_BASE_URL:=http://localhost:5101/api}"
export MOBILE_QA_API_BASE_URL

echo "== re-seeding the three time-sensitive fixtures (login-smoke, golden-time-lock, widget) =="
node ../backend/seed-qa-data.mjs
node ../backend/seed-golden-time-lock.mjs
node ../backend/seed-widget-test.mjs

SCRIPTS=(
  run-smoke-test.sh
  run-login-smoke-test.sh
  run-habits-and-todos-test.sh
  run-notification-alarm-test.sh
  run-offline-sync-test.sh
  run-golden-time-lock-test.sh
  run-widget-test.sh
  run-auth-completion-test.sh
  run-account-security-test.sh
  run-settings-preferences-test.sh
  run-backup-restore-test.sh
  run-day-templates-test.sh
  run-bulk-slot-actions-test.sh
  run-notes-scratchpad-test.sh
  run-security-hardening-test.sh
  run-notification-reliability-test.sh
)

declare -a RESULTS=()
FAILED=0

for script in "${SCRIPTS[@]}"; do
  echo ""
  echo "=================== $script ==================="
  if ./"$script"; then
    RESULTS+=("PASS  $script")
  else
    RESULTS+=("FAIL  $script")
    FAILED=1
  fi
  echo "=================== END $script ==================="
done

echo ""
echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true

echo ""
echo "==================== SUMMARY ===================="
for line in "${RESULTS[@]}"; do
  echo "$line"
done
echo "==================================================="

if [ "$FAILED" -ne 0 ]; then
  echo "One or more scripts failed — see output above." >&2
  exit 1
fi

echo "All ${#SCRIPTS[@]} scripts passed."
