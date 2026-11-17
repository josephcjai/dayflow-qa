#!/usr/bin/env bash
# Phase 8 end-to-end validation: Export (confirms the "Backup Export Ready" confirmation, including
# dismissing the Android share chooser the Export button also launches), restore from a known-good
# JSON payload pushed straight onto the clipboard (merging alongside existing local data), and the
# destructive wipe-then-restore path specifically. See BackupRestoreTest.kt for why the restore
# payload is built directly here rather than round-tripped through the app's own Export flow, and
# why a todo (not a schedule slot) is used as the "distinct seeded data" the plan calls for.
#
# Like every phase since Phase 5, no pre-seeded backend data is needed — every test registers its
# own disposable account. Restore itself is a purely local Room operation and never touches the
# network at all.
#
# Prerequisites: avd-boot.sh has already booted dayflow_qa_avd; backend-up.sh has already brought
# up the mobile QA backend stack (needed for registration only).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"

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

echo "== running BackupRestoreTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.BackupRestoreTest \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
