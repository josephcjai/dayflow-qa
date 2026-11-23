#!/usr/bin/env bash
# Phase 11 end-to-end validation: edit a note, toggle Edit/Preview (confirming real Markdown
# rendering happened, not just that the raw text survived), the explicit Save button, switching
# between sheets (confirming each sheet's own content stays genuinely distinct and persists), and
# adding/deleting a custom note sheet (confirming the delete confirmation dialog). See
# NotesScratchpadTest.kt for why this screen needs none of the ModalBottomSheet UP-scroll-dismiss
# care other phases needed — it's a plain Scaffold screen, not a bottom sheet.
#
# Like every phase since Phase 5, no pre-seeded backend data is needed — every test registers its
# own disposable account.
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

echo "== running NotesScratchpadTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.NotesScratchpadTest \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
