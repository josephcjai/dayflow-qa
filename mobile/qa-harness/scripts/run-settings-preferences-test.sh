#!/usr/bin/env bash
# Phase 7 end-to-end validation: theme switching (all 4 palettes), the 4 notification-intelligence
# toggles plus the Active Hours Window presets, custom category create/delete (CategoryRepository,
# plus confirming a system category's delete icon is genuinely absent/locked), 12h/24h time
# formatting, the Timeline Window presets, and the Daily Points Goal selector. See
# SettingsPreferencesTest.kt for why each setting that has an effect visible on another screen
# (time format / timeline window on Schedule, daily points goal on Habits) is verified there
# rather than just inside the Settings sheet itself.
#
# Like Phase 5/6, no pre-seeded backend data is needed — every test registers its own disposable
# account.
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

echo "== running SettingsPreferencesTest =="
"$ADB" shell am instrument -w \
  -e class com.dayflow.qa.harness.SettingsPreferencesTest \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
