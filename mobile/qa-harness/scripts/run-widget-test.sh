#!/usr/bin/env bash
# Phase 3 validation: the Glance home-screen widget (item 1). Needs its own seed
# (seed-widget-test.mjs — a slot at exactly "now"'s own slot boundary, not an offset) and a
# one-time grantbind step so WidgetHostActivity (in the harness app) can bind the widget without
# a user-confirmation dialog.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"
SEED_FILE="$ARTIFACTS_DIR/widget-test-user.json"
UPNEXT_SEED_FILE="$ARTIFACTS_DIR/widget-upnext-user.json"

if [ ! -f "$SEED_FILE" ] || [ ! -f "$UPNEXT_SEED_FILE" ]; then
  echo "No $SEED_FILE / $UPNEXT_SEED_FILE found — run backend-up.sh then ../backend/seed-widget-test.mjs first." >&2
  exit 1
fi

QA_EMAIL=$(node ./read-json-field.mjs "$SEED_FILE" email)
QA_PASSWORD=$(node ./read-json-field.mjs "$SEED_FILE" password)
QA_PLANNED_TASK=$(node ./read-json-field.mjs "$SEED_FILE" plannedTask)

QA_UPNEXT_EMAIL=$(node ./read-json-field.mjs "$UPNEXT_SEED_FILE" email)
QA_UPNEXT_PASSWORD=$(node ./read-json-field.mjs "$UPNEXT_SEED_FILE" password)
QA_UPNEXT_TASK=$(node ./read-json-field.mjs "$UPNEXT_SEED_FILE" upcomingTask)

echo "== installing APKs =="
"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"
"$ADB" shell pm clear com.dayflowapp.mobile

echo "== redirecting 10.0.2.2:443 -> 10.0.2.2:$REDIRECT_PORT (guest-only) =="
"$ADB" root
sleep 2
"$ADB" shell "iptables -t nat -F OUTPUT"
"$ADB" shell "iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:$REDIRECT_PORT"

cleanup() {
  "$ADB" shell "iptables -t nat -F OUTPUT" || true
}
trap cleanup EXIT

echo "== granting the harness app permission to bind widgets without a confirmation dialog =="
# "--user current" hangs on this AVD's build (killed after a long wait, no error message) —
# the numeric form works fine. Confirmed empirically; see WidgetHostActivity.kt's own comment.
"$ADB" shell appwidget grantbind --package com.dayflow.qa.harness --user 0

echo "== running WidgetTest =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.WidgetTest \
  -e qaEmail "$QA_EMAIL" \
  -e qaPassword "$QA_PASSWORD" \
  -e qaPlannedTask "$QA_PLANNED_TASK" \
  -e qaUpNextEmail "$QA_UPNEXT_EMAIL" \
  -e qaUpNextPassword "$QA_UPNEXT_PASSWORD" \
  -e qaUpNextTask "$QA_UPNEXT_TASK" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
