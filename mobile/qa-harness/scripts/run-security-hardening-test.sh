#!/usr/bin/env bash
# Phase 13 (security half): the QA test matrix in
# docs/QA_HANDOFF_MOBILE_SECURITY_AND_NOTIFICATIONS_v1.0.3.md §3 (SEC-1..9). See
# SecurityHardeningTest.kt's own class doc for exactly what each test covers and the handful of
# sub-cases (SEC-1's 429 half, SEC-7, SEC-8's backoff half, SEC-9's payload-inspection half)
# deliberately left to the dev team's own already-passing unit tests instead.
#
# SEC-3 (403 suspension) and SEC-4 (Sign Out All Devices' server-side revocation) both need a
# real backend-admin action — `node dist/admin/cli.js disable|enable` and a second,
# independently-obtained JWT respectively — interleaved with the on-device UI flow at a specific
# point no single blocking `am instrument` call can coordinate with. SEC-3 is split into 3
# sequential @Test methods run as 3 separate `am instrument` invocations against the SAME
# still-running app process (no pm clear/relaunch between them), with the admin CLI call made
# from this script in between each. SEC-4 pre-registers its second "device" via a direct curl
# call before the single instrument call that drives the real UI session.
#
# Prerequisites: avd-boot.sh has already booted dayflow_qa_avd; backend-up.sh has already brought
# up the mobile QA backend stack.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${MOBILE_QA_TLS_PORT:-8543}"
HARNESS_FILES_DIR="/data/data/com.dayflow.qa.harness/files"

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

echo "== running the independent SEC tests (1, 2, 5, 6, 7, 8, 9) in one batch =="
run_instrumented_test -e class \
"com.dayflow.qa.harness.SecurityHardeningTest#sec1_forgotPasswordShowsSixtySecondResendCooldownAfterASuccessfulSend,\
com.dayflow.qa.harness.SecurityHardeningTest#sec2_changingPasswordKeepsTheSessionAliveForTheNextApiCallWithNoForcedLogout,\
com.dayflow.qa.harness.SecurityHardeningTest#sec5_allowBackupIsDisabledInTheInstalledPackage,\
com.dayflow.qa.harness.SecurityHardeningTest#sec6_slotAlertReceiverRejectsExternalBroadcastButBootCompletedReceiverStaysExported,\
com.dayflow.qa.harness.SecurityHardeningTest#sec7_debugBuildUsesThePlaintextDevPrefsFallbackAsDesigned,\
com.dayflow.qa.harness.SecurityHardeningTest#sec8_customCategoryColorIsPersistedAsStrictSixDigitHex,\
com.dayflow.qa.harness.SecurityHardeningTest#sec9_notesCounterTransitionsAmberAtFortyFiveThousandAndBannersPastFiftyThousand" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== SEC-8 follow-up: verifying the created category's color server-side =="
SEC8_CHECK=$(MSYS_NO_PATHCONV=1 "$ADB" shell cat "$HARNESS_FILES_DIR/sec8-category-check.txt" 2>/dev/null | tr -d '\r')
SEC8_EMAIL=$(echo "$SEC8_CHECK" | sed -n '1p')
SEC8_PASSWORD=$(echo "$SEC8_CHECK" | sed -n '2p')
SEC8_CATEGORY=$(echo "$SEC8_CHECK" | sed -n '3p')
if [ -z "$SEC8_EMAIL" ]; then
  echo "Could not read back SEC-8's category-check file from the device." >&2
  exit 1
fi
SEC8_LOGIN="$ARTIFACTS_DIR/sec8-login-response.json"
curl -sk -X POST "https://localhost:${REDIRECT_PORT}/api/auth/login" -H "Content-Type: application/json" \
  -d "{\"email\":\"$SEC8_EMAIL\",\"password\":\"$SEC8_PASSWORD\"}" -o "$SEC8_LOGIN"
SEC8_TOKEN=$(node ./read-json-field.mjs "$SEC8_LOGIN" token)
SEC8_RESULT=$(curl -sk "https://localhost:${REDIRECT_PORT}/api/categories" -H "Authorization: Bearer $SEC8_TOKEN" \
  | EXPECT_NAME="$SEC8_CATEGORY" node -e "
let d = '';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  const body = JSON.parse(d);
  const cats = Array.isArray(body) ? body : (body.categories || []);
  const match = cats.find(c => c.name === process.env.EXPECT_NAME);
  if (!match) { console.log('NOT_FOUND'); return; }
  console.log(/^#[0-9A-Fa-f]{6}\$/.test(match.color) ? 'STRICT_HEX:' + match.color : 'BAD_HEX:' + match.color);
});
")
echo "SEC-8 server-side color check: $SEC8_RESULT"
if [[ "$SEC8_RESULT" != STRICT_HEX:* ]]; then
  echo "SEC-8 FAILED: category color was not a strict #RRGGBB value server-side ($SEC8_RESULT)" >&2
  exit 1
fi

echo "== SEC-4: pre-registering a second \"device\" session before the UI-driven Sign Out All test =="
SEC4_EMAIL="mobile-qa-sec4-$(date +%s%N)@dayflow-qa.test"
SEC4_PASSWORD="CorrectHorseBattery9"
SEC4_REGISTER="$ARTIFACTS_DIR/sec4-register-response.json"
curl -sk -X POST "https://localhost:${REDIRECT_PORT}/api/auth/register" -H "Content-Type: application/json" \
  -d "{\"email\":\"$SEC4_EMAIL\",\"password\":\"$SEC4_PASSWORD\",\"displayName\":\"QA SEC4 Web Session\"}" -o "$SEC4_REGISTER"
SEC4_TOKEN=$(node ./read-json-field.mjs "$SEC4_REGISTER" token)
if [ -z "$SEC4_TOKEN" ] || [ "$SEC4_TOKEN" = "undefined" ]; then
  echo "Could not register SEC-4's account / obtain its token." >&2
  cat "$SEC4_REGISTER" >&2
  exit 1
fi

echo "== running SEC-4 (Sign Out All Devices, driven via UI login with the same credentials) =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.SecurityHardeningTest#sec4_signOutAllDevicesReturnsToAuthScreen \
  -e sec4Email "$SEC4_EMAIL" \
  -e sec4Password "$SEC4_PASSWORD" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== SEC-4 follow-up: confirming the pre-registered token is ALSO revoked (all-devices) =="
SEC4_ME_STATUS=$(curl -sk -o /dev/null -w "%{http_code}" "https://localhost:${REDIRECT_PORT}/api/auth/me" \
  -H "Authorization: Bearer $SEC4_TOKEN")
echo "GET /api/auth/me with the pre-existing \"Web\" token after Sign Out All Devices: HTTP $SEC4_ME_STATUS"
if [ "$SEC4_ME_STATUS" != "401" ]; then
  echo "SEC-4 FAILED: expected the pre-existing token to be revoked (401), got HTTP $SEC4_ME_STATUS" >&2
  exit 1
fi

echo "== SEC-3 step 1/3: create a pending offline mutation, then suspend the account =="
SEC3_EMAIL="mobile-qa-sec3-$(date +%s%N)@dayflow-qa.test"
SEC3_PASSWORD="CorrectHorseBattery9"
run_instrumented_test \
  -e class com.dayflow.qa.harness.SecurityHardeningTest#sec3_step1_createsPendingMutationWhileOfflineBeforeSuspension \
  -e sec3Email "$SEC3_EMAIL" \
  -e sec3Password "$SEC3_PASSWORD" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

SEC3_TODO_TITLE=$(MSYS_NO_PATHCONV=1 "$ADB" shell cat "$HARNESS_FILES_DIR/sec3-pending-todo-title.txt" 2>/dev/null | tr -d '\r\n')
echo "SEC-3 pending todo title: $SEC3_TODO_TITLE"
if [ -z "$SEC3_TODO_TITLE" ]; then
  echo "Could not read back SEC-3's pending todo title from the device." >&2
  exit 1
fi

echo "== suspending the account via the admin CLI (node dist/admin/cli.js disable) =="
docker exec dayflow-mobile-qa-api node dist/admin/cli.js disable "$SEC3_EMAIL"

echo "== SEC-3 step 2/3: reconnecting should force logout with the suspension message =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.SecurityHardeningTest#sec3_step2_reconnectingAfterSuspensionForcesLogoutWithTheSuspensionMessage \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== reactivating the account via the admin CLI (node dist/admin/cli.js enable) =="
docker exec dayflow-mobile-qa-api node dist/admin/cli.js enable "$SEC3_EMAIL"

echo "== SEC-3 step 3/3: logging back in with the reactivated account =="
run_instrumented_test \
  -e class com.dayflow.qa.harness.SecurityHardeningTest#sec3_step3_reactivatedAccountLogsBackInNormally \
  -e sec3Email "$SEC3_EMAIL" \
  -e sec3Password "$SEC3_PASSWORD" \
  com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner

echo "== SEC-3 follow-up: confirming the mutation queued back in step 1 reached the server =="
SEC3_LOGIN="$ARTIFACTS_DIR/sec3-login-response.json"
curl -sk -X POST "https://localhost:${REDIRECT_PORT}/api/auth/login" -H "Content-Type: application/json" \
  -d "{\"email\":\"$SEC3_EMAIL\",\"password\":\"$SEC3_PASSWORD\"}" -o "$SEC3_LOGIN"
SEC3_TOKEN=$(node ./read-json-field.mjs "$SEC3_LOGIN" token)

SEC3_FOUND="NOT_FOUND"
for i in $(seq 1 10); do
  SEC3_FOUND=$(curl -sk "https://localhost:${REDIRECT_PORT}/api/todos/week/${WEEK_START}" -H "Authorization: Bearer $SEC3_TOKEN" \
    | EXPECT_TITLE="$SEC3_TODO_TITLE" node -e "
let d = '';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  const body = JSON.parse(d);
  const todos = Array.isArray(body) ? body : (body.todos || []);
  const match = todos.find(t => t.text === process.env.EXPECT_TITLE);
  console.log(match ? 'FOUND' : 'NOT_FOUND');
});
")
  if [ "$SEC3_FOUND" = "FOUND" ]; then
    break
  fi
  sleep 3
done
echo "SEC-3 queue-preserved check: $SEC3_FOUND"
if [ "$SEC3_FOUND" != "FOUND" ]; then
  echo "SEC-3 FAILED: the mutation queued while suspended never reached the server after reactivation." >&2
  exit 1
fi

echo "PASS: all SecurityHardeningTest cases completed."

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || true
