#!/usr/bin/env bash
# Boots the QA-owned AVD headlessly (no GUI window — this is a non-interactive QA environment,
# and a visible emulator window was observed in Phase 0 to get stuck rendering and never finish
# booting here; -gpu swiftshader_indirect uses software rendering instead of trying to attach to
# a real display). Waits for a full boot, then nothing else — this script does not touch host
# networking or any other emulator/container.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

mkdir -p "$ARTIFACTS_DIR"
LOG="$ARTIFACTS_DIR/emulator-boot.log"
PIDFILE="$ARTIFACTS_DIR/emulator.pid"

if [ -f "$PIDFILE" ] && "$ADB" devices | grep -q "^emulator-"; then
  echo "An emulator appears to already be running under this harness (pid file present). Skipping boot."
  exit 0
fi

echo "Booting $AVD_NAME headlessly (log: $LOG)..."
nohup "$EMULATOR" -avd "$AVD_NAME" -no-window -no-snapshot -no-boot-anim -gpu swiftshader_indirect -netfast > "$LOG" 2>&1 &
echo $! > "$PIDFILE"
disown

echo "Waiting for boot to complete (this can take several minutes on first/cold boot)..."
"$ADB" wait-for-device
for i in $(seq 1 60); do
  val=$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r\n')
  if [ "$val" = "1" ]; then
    echo "Boot complete."
    exit 0
  fi
  sleep 5
done

echo "Timed out waiting for boot_completed. Check $LOG." >&2
exit 1
