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
