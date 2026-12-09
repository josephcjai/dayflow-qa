#!/usr/bin/env bash
# Phase 13 (notification-reliability half): the QA test matrix in
# docs/QA_HANDOFF_MOBILE_SECURITY_AND_NOTIFICATIONS_v1.0.3.md §4 (NOTIF-1..4). See
# NotificationReliabilityTest.kt's own class doc for why NOTIF-4 is a best-effort RTC-clock-jump
# approximation rather than genuine Doze-mode verification (the spec itself calls for a physical
# device for that).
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
"$ADB" shell pm clear com.dayflowapp.mobile

echo "== redirecting 10.0.2.2:443 -> 10.0.2.2:$REDIRECT_PORT (guest-only) =="
"$ADB" root
sleep 2
"$ADB" shell "iptables -t nat -F OUTPUT"
"$ADB" shell "iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:$REDIRECT_PORT"

cleanup() {
  "$ADB" shell "iptables -t nat -F OUTPUT" || true
  # Belt-and-suspenders: NotificationReliabilityTest's own NOTIF-4 test already restores the real
  # clock itself in a finally block, but re-assert it here too in case that test crashed instead
  # of failing a normal assertion (which would skip its own finally's shell commands only if the
  # process itself died, not on an ordinary assertion failure).
  REAL_NOW=$(date +%s)
  "$ADB" shell "date -s @$REAL_NOW" || true
  "$ADB" shell input keyevent KEYCODE_WAKEUP || true
  "$ADB" shell cmd statusbar collapse || true
  "$ADB" shell input keyevent KEYCODE_HOME || true
}
trap cleanup EXIT

echo "== running NOTIF-1..3 (no clock manipulation, safe to batch together) =="
run_instrumented_test -e class \
"com.dayflow.qa.harness.NotificationReliabilityTest#notif1_testAlertButtonPostsNotificationImmediately,\
com.dayflow.qa.harness.NotificationReliabilityTest#notif2_exactAlarmDiagnosticBannerAppearsAndClearsAfterGrantingPermission,\
com.dayflow.qa.harness.NotificationReliabilityTest#notif3_blockedNotificationBannerAppearsAndClearsAfterReEnabling" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== running NOTIF-4 separately (clock manipulation + screen off; isolated so it can't take the other three down with it if it misbehaves) =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.NotificationReliabilityTest#notif4_slotBoundaryAlertFiresWhileScreenIsOffNearTheRtcBoundary \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
