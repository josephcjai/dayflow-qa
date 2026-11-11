#!/usr/bin/env bash
# Phase 2 validation: Habits (one-tap logging) & Todos (add + toggle). Neither flow needs backend
# seeding beyond a registered user — reuses whatever ../backend/seed-qa-data.mjs most recently
# produced, ignoring the schedule slot it also seeds (harmless, just unused here).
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

echo "== installing APKs =="
"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"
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

echo "== running HabitsAndTodosTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.HabitsAndTodosTest \
  -e qaEmail "$QA_EMAIL" \
  -e qaPassword "$QA_PASSWORD" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
