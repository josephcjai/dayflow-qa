#!/usr/bin/env bash
# Phase 2 validation: offline-first sync. Drives the UI side via OfflineSyncTest (toggle
# connectivity, create a todo while offline, watch the real Offline Mode banner), then does the
# part that test can't do by itself: verify directly against the QA-owned backend that the todo
# the app queued while offline actually landed on the server once reconnected — the UI alone
# can't distinguish "saved locally" from "synced", since the local write is unconditional.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"
SEED_FILE="$ARTIFACTS_DIR/seeded-user.json"

if [ ! -f "$SEED_FILE" ]; then
  echo "No $SEED_FILE found — run backend-up.sh then ../backend/seed-qa-data.mjs first." >&2
  exit 1
fi

QA_EMAIL=$(node ./read-json-field.mjs "$SEED_FILE" email)
QA_PASSWORD=$(node ./read-json-field.mjs "$SEED_FILE" password)

echo "== installing APKs =="
"$ADB" install -r "$ARTIFACTS_DIR/app-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/debug/harness-debug.apk"
"$ADB" install -r "$HARNESS_DIR/harness/build/outputs/apk/androidTest/debug/harness-debug-androidTest.apk"
"$ADB" shell pm clear com.dayflowapp.mobile

echo "== redirecting 10.0.2.2:443 -> 10.0.2.2:$REDIRECT_PORT (guest-only) =="
"$ADB" root
sleep 2
"$ADB" shell "iptables -t nat -F OUTPUT"
"$ADB" shell "iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:$REDIRECT_PORT"

cleanup() {
  "$ADB" shell "iptables -t nat -F OUTPUT" || true
  "$ADB" shell svc wifi enable || true
  "$ADB" shell svc data enable || true
}
trap cleanup EXIT

echo "== running OfflineSyncTest =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.OfflineSyncTest \
  -e qaEmail "$QA_EMAIL" \
  -e qaPassword "$QA_PASSWORD" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== reading the offline-created todo's title back from the device =="
# Written by OfflineSyncTest to its OWN (the harness test APK's) internal storage, not
# com.dayflowapp.mobile's — the test runs as the harness's self-instrumenting target context, and
# there's no reason it needs to write into the app-under-test's own storage for this. Internal
# storage, not external: getExternalFilesDir(null) pointed at a path that didn't actually exist
# on this AVD. adb root (already established above, for iptables) can read any app's internal
# storage directly, so this doesn't need `run-as` either.
TODO_TITLE=$(MSYS_NO_PATHCONV=1 "$ADB" shell cat /data/data/com.dayflow.qa.harness/files/offline-todo-title.txt 2>/dev/null)
TODO_TITLE=$(echo "$TODO_TITLE" | tr -d '\r\n')
echo "Offline-created todo title: $TODO_TITLE"
if [ -z "$TODO_TITLE" ]; then
  echo "Could not read back the offline todo's title from the device." >&2
  exit 1
fi

WEEK_START=$(node -e "
const now = new Date();
const day = now.getDay();
const diff = day === 0 ? -6 : 1 - day;
const monday = new Date(now);
monday.setDate(now.getDate() + diff);
const y = monday.getFullYear();
const m = String(monday.getMonth() + 1).padStart(2, '0');
const d = String(monday.getDate()).padStart(2, '0');
console.log(\`\${y}-\${m}-\${d}\`);
")

echo "== logging in to the QA backend directly to verify server-side state =="
TMP_LOGIN="$ARTIFACTS_DIR/offline-sync-login-response.json"
curl -sk -X POST "https://localhost:${REDIRECT_PORT}/api/auth/login" -H "Content-Type: application/json" \
  -d "{\"email\":\"$QA_EMAIL\",\"password\":\"$QA_PASSWORD\"}" -o "$TMP_LOGIN"
TOKEN=$(node ./read-json-field.mjs "$TMP_LOGIN" token)

# The app's own "Offline Mode" banner clearing (which the Kotlin test already waited for) means
# SyncManager observed the reconnect, not necessarily that the create request has landed on the
# server yet, so this polls rather than checking once — a real, if modest, async gap. (An earlier
# version of this check reported NOT_FOUND no matter how long it waited, for a completely
# different reason that had nothing to do with timing: `node -e "..." EXPECT_TITLE="$TODO_TITLE"`
# puts the assignment *after* the command, which bash treats as a positional argument to the node
# script, not an environment variable — process.env.EXPECT_TITLE was silently `undefined` the
# whole time, so the comparison could never match. The fix is the assignment *before* the command.)
FOUND="NOT_FOUND"
for i in $(seq 1 10); do
  FOUND=$(curl -sk "https://localhost:${REDIRECT_PORT}/api/todos/week/${WEEK_START}" -H "Authorization: Bearer $TOKEN" \
    | EXPECT_TITLE="$TODO_TITLE" node -e "
let d = '';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  const body = JSON.parse(d);
  const todos = Array.isArray(body) ? body : (body.todos || []);
  // Wire field is \"text\" (TodoItemDto's title maps via @SerialName(\"text\")) — confirmed against
  // mobile/app/.../data/model/DtoModels.kt, same contract the web client already uses.
  const match = todos.find(t => t.text === process.env.EXPECT_TITLE);
  console.log(match ? 'FOUND' : 'NOT_FOUND');
});
")
  if [ "$FOUND" = "FOUND" ]; then
    break
  fi
  sleep 3
done

echo "Server-side lookup result: $FOUND"
if [ "$FOUND" != "FOUND" ]; then
  echo "The offline-created todo was not found on the server after reconnecting (waited up to 30s) — sync did not complete." >&2
  exit 1
fi

echo "PASS: the todo created while offline reached the server after reconnecting."

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
