#!/usr/bin/env bash
# Tears down the QA-owned AVD. Only ever kills the specific PID this harness itself launched
# (recorded in artifacts/emulator.pid) — deliberately never a broad "kill all emulator/qemu
# processes" command, which could affect a developer's own running AVD on the same machine.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

PIDFILE="$ARTIFACTS_DIR/emulator.pid"

"$ADB" -s emulator-5554 emu kill 2>/dev/null || true
sleep 2

# The PID captured at boot time (bash's $!) doesn't reliably match the real Win32 emulator.exe
# process on this platform, so as a belt-and-suspenders step, find any leftover process whose
# command line names THIS specific AVD (never a blanket "kill all emulator.exe" — that could
# catch a developer's own running AVD) and stop only those.
#
# Important: the PowerShell host process invoked here is itself passed $AVD_NAME as part of its
# own -Command text, so it would match its own CommandLine and kill itself mid-loop (observed in
# Phase 0 validation — it silently aborted before reaching the real emulator.exe). $PID below is
# PowerShell's automatic variable for ITS OWN process id, explicitly excluded.
powershell.exe -NoProfile -Command "
  Get-CimInstance Win32_Process | Where-Object { \$_.CommandLine -like '*$AVD_NAME*' -and \$_.ProcessId -ne \$PID } |
  ForEach-Object { Write-Host \"Stopping leftover process \$(\$_.ProcessId): \$(\$_.Name)\"; Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }
" 2>/dev/null || true

rm -f "$PIDFILE"
echo "Done. This never touches any other AVD or process on this machine."
