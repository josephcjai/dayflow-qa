#!/usr/bin/env bash
# Installs the dev's unmodified debug APK alongside the QA harness app + its instrumentation test
# APK on the QA AVD, then runs the cross-app instrumentation smoke test (mobile/docs/ARCHITECTURE.md
# §4): the harness drives com.dayflow.app purely through UiAutomator, with zero compile-time
# dependency on the dev team's source.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"

"$ADB" shell pm list packages | grep -i dayflow

"$ADB" shell am force-stop com.dayflow.app
"$ADB" shell am instrument -w -e targetAppPackage com.dayflow.app \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner
