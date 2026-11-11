#!/usr/bin/env bash
# Phase 2 validation: the Golden Time-Lock Rule. Same install/redirect mechanism as
# run-login-smoke-test.sh, against data from ../backend/seed-golden-time-lock.mjs.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"
SEED_FILE="$ARTIFACTS_DIR/golden-time-lock-user.json"

if [ ! -f "$SEED_FILE" ]; then
  echo "No $SEED_FILE found — run backend-up.sh then ../backend/seed-golden-time-lock.mjs first." >&2
  exit 1
fi

QA_EMAIL=$(node ./read-json-field.mjs "$SEED_FILE" email)
QA_PASSWORD=$(node ./read-json-field.mjs "$SEED_FILE" password)
QA_PAST_TASK=$(node ./read-json-field.mjs "$SEED_FILE" pastTask)
QA_FUTURE_TASK=$(node ./read-json-field.mjs "$SEED_FILE" futureTask)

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

echo "== running GoldenTimeLockTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.GoldenTimeLockTest \
  -e qaEmail "$QA_EMAIL" \
  -e qaPassword "$QA_PASSWORD" \
  -e qaPastTask "$QA_PAST_TASK" \
  -e qaFutureTask "$QA_FUTURE_TASK" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
