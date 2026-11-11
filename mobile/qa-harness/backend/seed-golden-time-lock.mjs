#!/usr/bin/env node
/**
 * Seeds one past slot and one future slot, both today, both with a non-blank plannedTask — the
 * exact precondition for the Golden Time-Lock Rule (mobile/app/.../domain/util/DateTimeUtils.kt
 * isSlotTimePassed + TaskEditorBottomSheet.kt's isPlannedTaskLocked: only a PAST slot that was
 * already planned locks its plannedTask; a never-planned past slot, or any future slot, stays
 * fully editable). Same black-box, public-API-only approach as seed-qa-data.mjs.
 *
 * Both slots are chosen *relative to "now"* (one hour behind, one hour ahead, each rounded to the
 * nearest half-hour boundary) rather than fixed clock times like 00:00/23:00. This was a
 * deliberate correction: the schedule screen auto-scrolls to "now" on open and only composes
 * LazyColumn items near the current scroll position, so a slot chosen purely for an unambiguous
 * past/future classification (far from "now") requires deep, repeated UiAutomator scrolling to
 * even become visible — which turned out to be genuinely unreliable against this Compose list in
 * practice (UiObject2.scroll()'s own "can scroll further" signal was observed to misreport after
 * a single step, and nodes went stale mid-interaction after many scroll steps). Staying within an
 * hour of "now" means the target slots are visible, or very close to visible, immediately —
 * trading a tiny residual risk (a run starting within the first/last hour of the day pushes one
 * slot across the midnight boundary onto the wrong day) for a much more reliable test overall.
 *
 * Also fixed here: date strings now use LOCAL date components, not Date.toISOString() (which is
 * UTC) — IST is UTC+5:30, so toISOString().slice(0, 10) would have returned *yesterday's* date
 * for any run between 00:00 and 05:29 local time, silently seeding the wrong day. Not yet
 * triggered in practice (every run so far has been well clear of that window), but a real latent
 * bug worth fixing on sight rather than leaving for whoever runs this close to midnight first.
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

function localTimeStr(d) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = d.getMinutes() < 30 ? '00' : '30';
  return `${h}:${m}`;
}

function mondayOfWeek(d) {
  const day = d.getDay(); // 0 = Sunday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  return localDateStr(monday);
}

async function postSlot(token, body) {
  const res = await fetch(`${baseUrl}/schedule/slot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (res.status !== 200) {
    throw new Error(`schedule/slot seed failed: ${res.status} ${JSON.stringify(await res.json())}`);
  }
}

async function main() {
  const email = `mobile-qa-${randomUUID()}@dayflow-qa.test`;
  const password = 'CorrectHorseBattery9';
  const displayName = 'Mobile QA Time-Lock Test User';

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

  // Exactly one slot before, and one slot after, "now"'s own slot — even a one-hour offset still
  // needed extensive scrolling in practice (the auto-scrolled viewport shows fewer slots than
  // expected), so this stays as close to "now" as still being unambiguously a *different* slot
  // allows. "Now" itself is rounded down to its own slot boundary first so the offsets are exact
  // (otherwise "now" sitting near a boundary could make one offset land in the same slot as
  // "now" rather than a clearly distinct one).
  const now = new Date();
  const nowSlotStart = new Date(now);
  nowSlotStart.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
  const pastMoment = new Date(nowSlotStart.getTime() - 30 * 60 * 1000);
  const futureMoment = new Date(nowSlotStart.getTime() + 30 * 60 * 1000);

  const pastSlotKey = `${localDateStr(pastMoment)}_${localTimeStr(pastMoment)}`;
  const futureSlotKey = `${localDateStr(futureMoment)}_${localTimeStr(futureMoment)}`;
  const pastTask = 'QA-PAST-LOCKED';
  const futureTask = 'QA-FUTURE-EDITABLE';

  await postSlot(token, {
    weekStart: mondayOfWeek(pastMoment),
    slotKey: pastSlotKey,
    plannedTask: pastTask,
    actualTask: pastTask,
    category: 'Work',
    status: 'Pending',
    planned: 30,
    actual: 0,
    notes: 'Seeded by seed-golden-time-lock.mjs — must render locked',
  });

  await postSlot(token, {
    weekStart: mondayOfWeek(futureMoment),
    slotKey: futureSlotKey,
    plannedTask: futureTask,
    actualTask: futureTask,
    category: 'Work',
    status: 'Pending',
    planned: 30,
    actual: 0,
    notes: 'Seeded by seed-golden-time-lock.mjs — must render editable',
  });

  const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const artifactsDir = path.join(harnessDir, 'artifacts');
  mkdirSync(artifactsDir, { recursive: true });
  const out = { email, password, displayName, pastTask, futureTask, pastSlotKey, futureSlotKey };
  writeFileSync(path.join(artifactsDir, 'golden-time-lock-user.json'), JSON.stringify(out, null, 2));

  console.log(`Seeded QA user ${email} with a past slot (${pastSlotKey}, "${pastTask}") and a future slot (${futureSlotKey}, "${futureTask}").`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
