#!/usr/bin/env node
/**
 * Registers one fresh QA test user and seeds one schedule slot, through the public API only
 * (never direct DB access) — same black-box philosophy as ../../../shared/testUser.ts, same
 * endpoints and payload shape as ../../../api/03-schedule.spec.ts, just plain Node/fetch instead
 * of importing that TS module directly, to avoid pulling a TS loader into this harness's own
 * toolchain. See mobile/docs/ARCHITECTURE.md §7: same contract conventions, not a second,
 * independently-invented mock.
 *
 * Writes the resulting credentials + seeded slot to artifacts/seeded-user.json so
 * run-login-smoke-test.sh (and, later, real instrumented tests) can pick them up without
 * re-deriving them.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const baseUrl = process.env.MOBILE_QA_API_BASE_URL || 'http://localhost:5101/api';

// Local date components, not Date.toISOString() (which is UTC) — IST is UTC+5:30, so
// toISOString().slice(0, 10) would return *yesterday's* date for any run between 00:00 and 05:29
// local time, silently seeding the wrong day relative to what the device (LocalDate.now(),
// device-local-timezone) considers "today". Not yet triggered in practice, but a real latent bug
// worth fixing on sight — see the longer explanation in seed-golden-time-lock.mjs, where this was
// first noticed.
function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mondayOfThisWeek() {
  const now = new Date();
  const day = now.getDay(); // 0 = Sunday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  return localDateStr(monday);
}

function todayDateStr() {
  return localDateStr(new Date());
}

function nextHalfHourSlot() {
  const now = new Date();
  const minutes = now.getMinutes() < 30 ? 30 : 0;
  const hour = minutes === 0 ? (now.getHours() + 1) % 24 : now.getHours();
  return `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

async function main() {
  const email = `mobile-qa-${randomUUID()}@dayflow-qa.test`;
  const password = 'CorrectHorseBattery9';
  const displayName = 'Mobile QA Test User';

  const registerRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  const registerBody = await registerRes.json();
  if (registerRes.status !== 200 || !registerBody?.token) {
    throw new Error(
      `register failed: ${registerRes.status} ${JSON.stringify(registerBody)} (is backend-up.sh running? is MOBILE_QA_API_BASE_URL=${baseUrl} reachable?)`
    );
  }
  const token = registerBody.token;

  const weekStart = mondayOfThisWeek();
  const slotKey = `${todayDateStr()}_${nextHalfHourSlot()}`;
  const seededPlannedTask = 'QA-SEEDED-SLOT';

  const slotRes = await fetch(`${baseUrl}/schedule/slot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      weekStart,
      slotKey,
      plannedTask: seededPlannedTask,
      actualTask: seededPlannedTask,
      category: 'Work',
      status: 'Pending',
      planned: 30,
      actual: 0,
      notes: 'Seeded by mobile/qa-harness/backend/seed-qa-data.mjs',
    }),
  });
  if (slotRes.status !== 200) {
    throw new Error(`schedule/slot seed failed: ${slotRes.status} ${JSON.stringify(await slotRes.json())}`);
  }

  const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const artifactsDir = path.join(harnessDir, 'artifacts');
  mkdirSync(artifactsDir, { recursive: true });
  const out = { email, password, displayName, weekStart, slotKey, plannedTask: seededPlannedTask };
  writeFileSync(path.join(artifactsDir, 'seeded-user.json'), JSON.stringify(out, null, 2));

  console.log(`Seeded QA user ${email} with slot ${slotKey} ("${seededPlannedTask}").`);
  console.log(`Wrote ${path.join(artifactsDir, 'seeded-user.json')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
