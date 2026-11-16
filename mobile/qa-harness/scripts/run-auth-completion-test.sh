#!/usr/bin/env bash
# Phase 5 end-to-end validation: installs the dev's unmodified debug APK + the QA harness app on
# the QA AVD, redirects its hardcoded https://10.0.2.2:443 traffic to the QA-owned backend stack,
# then runs AuthCompletionTest (Registration, Forgot Password, Google Sign-In's graceful-failure
# path) — the rest of the Auth screen that run-login-smoke-test.sh doesn't touch.
#
# Unlike run-login-smoke-test.sh, no pre-seeded backend data is needed: registration creates its
# own account (a unique email per run, generated inside the test itself), forgot-password only
# needs an email typed into a field (the backend's response is identical whether or not that
# address is registered — see contract/API_CONTRACT.md), and Google Sign-In's failure path needs
# no account at all.
#
# Prerequisites: avd-boot.sh has already booted dayflow_qa_avd; backend-up.sh has already brought
# up the mobile QA backend stack.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"

echo "== installing APKs =="
"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"
# Fresh, logged-out state every run — a leftover session token from a prior run would skip past
# the Auth screen this test exercises entirely.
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

echo "== running AuthCompletionTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.AuthCompletionTest \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
