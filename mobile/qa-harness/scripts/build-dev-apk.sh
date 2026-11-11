#!/usr/bin/env bash
# Builds the dev team's debug APK from the pinned, read-only checkout used throughout this repo
# (see ../../DAYFLOW_PINNED_REF and ../../scripts/checkout-dev-ref.mjs) and copies the result into
# this harness's own artifacts/ folder. This writes build outputs (app/build/) inside the checkout
# — exactly as `npm install`/`docker build` already do for the web suite — but never edits a single
# tracked source file there. local.properties (gitignored, machine-local SDK path) is written if
# absent, the same way an IDE would.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REPO_ROOT="$(cd "$HARNESS_DIR/../.." && pwd)"
DEV_MOBILE_DIR="$REPO_ROOT/.dev-checkout/DayFlow/mobile"

if [ ! -d "$DEV_MOBILE_DIR" ]; then
  echo "Expected a pinned dev checkout at $DEV_MOBILE_DIR — run the existing checkout-dev-ref.mjs first." >&2
  exit 1
fi

SDK_WIN_PATH=$(echo "$ANDROID_HOME" | sed 's#^/\([a-zA-Z]\)/#\1:/#')
if [ ! -f "$DEV_MOBILE_DIR/local.properties" ]; then
  echo "sdk.dir=$SDK_WIN_PATH" > "$DEV_MOBILE_DIR/local.properties"
fi

(cd "$DEV_MOBILE_DIR" && ./gradlew :app:assembleDebug)

mkdir -p "$ARTIFACTS_DIR"
cp "$DEV_MOBILE_DIR/app/build/outputs/apk/debug/app-debug.apk" "$ARTIFACTS_DIR/app-debug.apk"
echo "Copied app-debug.apk to $ARTIFACTS_DIR/app-debug.apk"
