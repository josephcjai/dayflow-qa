#!/usr/bin/env bash
# Installs the dev's unmodified debug APK alongside the QA harness app + its instrumentation test
# APK on the QA AVD, then runs the cross-app instrumentation smoke test (mobile/docs/ARCHITECTURE.md
# §4): the harness drives com.dayflowapp.mobile purely through UiAutomator, with zero compile-time
# dependency on the dev team's source.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"

"$ADB" shell pm list packages | grep -i dayflow

"$ADB" shell am force-stop com.dayflowapp.mobile
# -e class pins this to just the Phase 0 smoke test — without it, am instrument runs every
# @Test in the harness's androidTest APK, including every later phase's own tests, which fail
# here for trivial reasons (missing -e qaEmail/qaPassword args only their own dedicated
# run-*.sh scripts supply) that have nothing to do with this script's actual purpose. Harmless
# until this harness grew past Phase 0; worth fixing now that it's actually misleading.
run_instrumented_test -e targetAppPackage com.dayflowapp.mobile \
  -e class com.dayflow.qa.harness.CrossAppLaunchSmokeTest \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner
