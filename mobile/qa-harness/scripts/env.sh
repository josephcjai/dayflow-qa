#!/usr/bin/env bash
# Sourced by every other script in this folder. Not a QA-wide config file — it only ever points
# at THIS machine's local Android SDK install, same as local.properties would for an IDE.
set -euo pipefail

: "${ANDROID_HOME:=/c/Users/jaisa/AppData/Local/Android/Sdk}"
export ANDROID_HOME
export ANDROID_SDK_ROOT="$ANDROID_HOME"

ADB="$ANDROID_HOME/platform-tools/adb.exe"
EMULATOR="$ANDROID_HOME/emulator/emulator.exe"
AVDMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager.bat"

AVD_NAME="dayflow_qa_avd"
AVD_SYSTEM_IMAGE="system-images;android-36;google_apis;x86_64"
AVD_DEVICE_PROFILE="pixel_6"

HARNESS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARTIFACTS_DIR="$HARNESS_DIR/artifacts"

# `adb shell am instrument -w ...` always exits 0 unless the instrumentation process itself fails
# to start — a real JUnit test failure inside it is only reported in the output text ("FAILURES!!!"),
# never via the shell's own exit code. Every run-*-test.sh script's `set -e` was blind to this: a
# script could print "== running SomeTest ==" followed by real FAILURES!!! output and still exit 0,
# making run-all-mobile-tests.sh's SUMMARY report "PASS" for a script that had just failed. Every
# call site in this folder should go through this helper instead of calling `am instrument` via
# "$ADB" shell directly, so a real test failure actually fails the script.
#
# UPDATE 2026-12-15: grepping only for "FAILURES!!!" missed a real failure mode — a target-process
# crash mid-run prints "INSTRUMENTATION_RESULT: shortMsg=Process crashed." (no "FAILURES!!!" at
# all), which this helper silently treated as a pass. Caught via a mobile regression round where
# AuthCompletionTest's process crash was reported as PASS in the chain's own SUMMARY. A genuinely
# clean run always prints an explicit "OK (" tests-count line, so success now requires seeing that
# line, not just the absence of "FAILURES!!!".
run_instrumented_test() {
  local output
  output=$("$ADB" shell am instrument -w "$@" 2>&1)
  echo "$output"
  if echo "$output" | grep -q "FAILURES!!!"; then
    echo "Instrumented test run reported FAILURES!!! above — treating this run as failed." >&2
    return 1
  fi
  if ! echo "$output" | grep -q "OK ("; then
    echo "Instrumented test run never printed an \"OK (\" success line (e.g. a process crash) — treating this run as failed." >&2
    return 1
  fi
}
