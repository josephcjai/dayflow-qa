#!/usr/bin/env node
/**
 * Seeds a slot at exactly "now"'s own slot boundary (not an offset) — the Glance widget's
 * DayFlowWidget.provideGlance reads DateTimeUtils.getCurrentSlotKey(now), which truncates down
 * to the current 30-minute block, not the nearest one, so this has to match that truncation
 * exactly for the widget to show the seeded task instead of "Available 30-min block". Same
 * local-date-component approach as the other seed scripts (see seed-golden-time-lock.mjs for why
 * Date.toISOString() would be wrong here).
 *
 * UPDATE 2026-12-14 (commit 4fc2b03, WidgetRefresher.selectWidgetDisplaySlot): also seeds a
 * second, independent user with NO current-slot task but a titled slot 2 hours later today, for
 * the new "Up Next" display state (the widget falls back to the next titled slot later today
 * when the current slot is empty, per the diffed source). If "now + 2 slots" would land on a
 * different calendar date (i.e. the current slot is already in the last hour of the day), the
 * upcoming slot is pulled back to the last slot boundary of today instead — still guaranteed
 * later than "now" except in the single edge case where "now" itself is already the day's final
 * 23:30 slot, in which case no later-today slot exists and widget-upnext-user.json is written
 * with upcomingSlotKey === currentSlotKey; run-widget-test.sh's own up-next test only runs when
 * the two differ.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const baseUrl = process.env.MOBILE_QA_API_BASE_URL || 'http://localhost:5101/api';

function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mondayOfWeek(d) {
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  return localDateStr(monday);
}

async function main() {
  const email = `mobile-qa-${randomUUID()}@dayflow-qa.test`;
  const password = 'CorrectHorseBattery9';
  const displayName = 'Mobile QA Widget Test User';

  const registerRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  const registerBody = await registerRes.json();
  if (registerRes.status !== 200 || !registerBody?.token) {
    throw new Error(`register failed: ${registerRes.status} ${JSON.stringify(registerBody)}`);
  }
  const token = registerBody.token;

  const now = new Date();
  const currentSlotStart = new Date(now);
  currentSlotStart.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
  const h = String(currentSlotStart.getHours()).padStart(2, '0');
  const m = currentSlotStart.getMinutes() === 0 ? '00' : '30';
  const slotKey = `${localDateStr(currentSlotStart)}_${h}:${m}`;
  const plannedTask = 'QA-WIDGET-TASK';

  const slotRes = await fetch(`${baseUrl}/schedule/slot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      weekStart: mondayOfWeek(currentSlotStart),
      slotKey,
      plannedTask,
      actualTask: plannedTask,
      category: 'Work',
      status: 'Pending',
      planned: 30,
      actual: 0,
      notes: 'Seeded by seed-widget-test.mjs',
    }),
  });
  if (slotRes.status !== 200) {
    throw new Error(`schedule/slot seed failed: ${slotRes.status} ${JSON.stringify(await slotRes.json())}`);
  }

  const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const artifactsDir = path.join(harnessDir, 'artifacts');
  mkdirSync(artifactsDir, { recursive: true });
  const out = { email, password, displayName, slotKey, plannedTask };
  writeFileSync(path.join(artifactsDir, 'widget-test-user.json'), JSON.stringify(out, null, 2));

  console.log(`Seeded QA user ${email} with current-slot task ${slotKey} ("${plannedTask}").`);

  // --- Second, independent user: no current-slot task, a titled slot 2 slots (1h) later today ---
  const upEmail = `mobile-qa-${randomUUID()}@dayflow-qa.test`;
  const upRegisterRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: upEmail, password, displayName: 'Mobile QA Widget UpNext User' }),
  });
  const upRegisterBody = await upRegisterRes.json();
  if (upRegisterRes.status !== 200 || !upRegisterBody?.token) {
    throw new Error(`register (upnext user) failed: ${upRegisterRes.status} ${JSON.stringify(upRegisterBody)}`);
  }
  const upToken = upRegisterBody.token;

  let upcomingSlotStart = new Date(currentSlotStart.getTime() + 60 * 60 * 1000);
  if (localDateStr(upcomingSlotStart) !== localDateStr(currentSlotStart)) {
    upcomingSlotStart = new Date(currentSlotStart);
    upcomingSlotStart.setHours(23, 30, 0, 0);
  }
  const upH = String(upcomingSlotStart.getHours()).padStart(2, '0');
  const upM = upcomingSlotStart.getMinutes() === 0 ? '00' : '30';
  const upcomingSlotKey = `${localDateStr(upcomingSlotStart)}_${upH}:${upM}`;
  const upcomingTask = 'QA-WIDGET-UPNEXT-TASK';

  if (upcomingSlotKey !== slotKey) {
    const upSlotRes = await fetch(`${baseUrl}/schedule/slot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${upToken}` },
      body: JSON.stringify({
        weekStart: mondayOfWeek(upcomingSlotStart),
        slotKey: upcomingSlotKey,
        plannedTask: upcomingTask,
        actualTask: upcomingTask,
        category: 'Work',
        status: 'Pending',
        planned: 30,
        actual: 0,
        notes: 'Seeded by seed-widget-test.mjs (up-next scenario)',
      }),
    });
    if (upSlotRes.status !== 200) {
      throw new Error(`schedule/slot seed (upnext) failed: ${upSlotRes.status} ${JSON.stringify(await upSlotRes.json())}`);
    }
  }

  const upOut = {
    email: upEmail,
    password,
    displayName: 'Mobile QA Widget UpNext User',
    currentSlotKey: slotKey,
    upcomingSlotKey,
    upcomingTask,
  };
  writeFileSync(path.join(artifactsDir, 'widget-upnext-user.json'), JSON.stringify(upOut, null, 2));
  console.log(
    `Seeded QA user ${upEmail} with NO current-slot task and an upcoming task ${upcomingSlotKey} ("${upcomingTask}").`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
