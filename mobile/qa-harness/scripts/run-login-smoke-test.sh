#!/usr/bin/env bash
# Phase 1 end-to-end validation: installs the dev's unmodified debug APK + the QA harness app on
# the QA AVD, redirects its hardcoded https://10.0.2.2:443 traffic (via the same guest-side
# iptables DNAT proven in network-isolation-poc.sh) to the REAL QA-owned backend stack (not a
# stub listener this time), then runs LoginAndSeededDataTest against data seeded by
# ../backend/seed-qa-data.mjs.
#
# Prerequisites: avd-boot.sh has already booted dayflow_qa_avd; backend-up.sh has already brought
# up the mobile QA backend stack; seed-qa-data.mjs has already written artifacts/seeded-user.json.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"
SEED_FILE="$ARTIFACTS_DIR/seeded-user.json"

if [ ! -f "$SEED_FILE" ]; then
  echo "No $SEED_FILE found — run backend-up.sh then ../backend/seed-qa-data.mjs first." >&2
  exit 1
fi

QA_EMAIL=$(node ./read-json-field.mjs "$SEED_FILE" email)
QA_PASSWORD=$(node ./read-json-field.mjs "$SEED_FILE" password)
QA_PLANNED_TASK=$(node ./read-json-field.mjs "$SEED_FILE" plannedTask)

echo "== installing APKs =="
"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"
# Reset to a fresh, logged-out state every run (not just force-stop) — this test specifically
# exercises the login flow, which a leftover session token from a prior run would skip past
# entirely. Disposable-per-run, same principle as the backend stack being torn down with -v.
"$ADB" shell pm clear com.dayflow.app

echo "== redirecting 10.0.2.2:443 -> 10.0.2.2:$REDIRECT_PORT (guest-only) =="
"$ADB" root
sleep 2
"$ADB" shell "iptables -t nat -F OUTPUT"
"$ADB" shell "iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:$REDIRECT_PORT"

cleanup() {
  "$ADB" shell "iptables -t nat -F OUTPUT" || true
}
trap cleanup EXIT

echo "== running LoginAndSeededDataTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.LoginAndSeededDataTest \
  -e qaEmail "$QA_EMAIL" \
  -e qaPassword "$QA_PASSWORD" \
  -e qaPlannedTask "$QA_PLANNED_TASK" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
