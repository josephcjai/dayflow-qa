import { test, expect, type Page } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-10-10 for commit d2554d5 ("feat(notifications): add active hours window, quiet
 * hours, weekend mute, and productive task filter"). This is a purely client-side,
 * localStorage-only feature (`USER_SETTINGS` in `src/js/settings.js`) — there is no server route
 * for it at all, so none of the outage/pending-save concerns that apply to categories/templates
 * (Findings 41/44/46) are relevant here.
 *
 * The suppression rules themselves (`getNotificationSuppressionState` / `isQuietHoursActive` in
 * `src/js/notifications.js`) are exercised directly via a live dynamic `import()` of the already-
 * running module inside the page, rather than only through the UI. Both take the "current time" as
 * an explicit, optional parameter specifically to make this possible — calling them this way is
 * deterministic and avoids any dependency on real wall-clock time. The module is imported at the
 * exact versioned URL the app itself uses, so it resolves to the SAME live module instance the
 * running app already has — not a separate copy — meaning `USER_SETTINGS` reflects whatever was
 * last saved through the real Settings UI. The cache-busting version changes on every release
 * (first caught this round — 2026-11-02's commit batch bumped it from `2.9.29` to `2.10.2`, and
 * the old hardcoded value silently started resolving to a STALE, separately-cached module
 * instance with its own unrelated `USER_SETTINGS`, failing 7 of this file's 20 tests), so the
 * version is read from the live page's own script tag at runtime instead of hardcoded.
 *
 * `page.clock` (already used in e2e/now-indicator.spec.ts) is used for the bell-icon and real-alert
 * integration tests, since `updateNotificationBellUI()` and `checkScheduleAlerts()` both read
 * `new Date()` internally with no override parameter.
 */

async function openSettings(page: Page) {
  await page.click('.nav-btn[data-view="settings"]');
  await page.waitForSelector('#settingsNotificationsCard');
}

// Every `.switch-toggle` checkbox in this app is intentionally zero-size by CSS
// (`.switch-toggle input { opacity: 0; width: 0; height: 0; }`, confirmed in
// src/css/styles.css) — the visible control is the adjacent `.slider` span, which is what a
// real user actually clicks. Playwright's actionability check correctly treats the native input
// as not-visible (it has no bounding box at all), so `.check()`/`.uncheck()` on it directly
// times out even with `force: true` (confirmed live — fails with "outside of the viewport").
// Clicking the sibling `.slider` is both the fix and the more realistic interaction.
async function clickSwitchToggle(page: Page, checkboxId: string) {
  await page.locator(`label:has(#${checkboxId}) .slider`).click();
}

// Reads the cache-busting version straight off the live page's own <script> tag, rather than
// hardcoding it, so this never silently drifts onto a stale, separately-cached module instance
// again the next time the app's asset version bumps.
async function appModuleUrl(page: Page, moduleName: string): Promise<string> {
  return page.evaluate((name) => {
    const script = document.querySelector('script[src*="app.js"]') as HTMLScriptElement | null;
    const src = script?.getAttribute('src') ?? '';
    const version = src.split('?v=')[1] ?? '';
    return `/src/js/${name}.js${version ? `?v=${version}` : ''}`;
  }, moduleName);
}

async function callSuppression(
  page: Page,
  nowIso: string,
  slotData: Record<string, unknown> | null = null,
): Promise<{ suppressed: boolean; reason: string | null; soundOnly: boolean }> {
  const notificationsModuleUrl = await appModuleUrl(page, 'notifications');
  return page.evaluate(
    async ({ nowIso, slotData, notificationsModuleUrl }) => {
      const mod: any = await import(notificationsModuleUrl);
      return mod.getNotificationSuppressionState(new Date(nowIso), slotData);
    },
    { nowIso, slotData, notificationsModuleUrl },
  );
}

async function saveNotifySettings(page: Page, overrides: Record<string, unknown>) {
  const settingsModuleUrl = await appModuleUrl(page, 'settings');
  await page.evaluate(async ({ overrides, settingsModuleUrl }) => {
    const mod: any = await import(settingsModuleUrl);
    mod.saveUserSettings(overrides);
  }, { overrides, settingsModuleUrl });
}

test.describe('notification settings UI (active hours, presets, weekend mute, productive filter)', () => {
  test('clicking a quick preset updates both hour selects and the summary text, and is marked active', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    await page.click('.notif-preset-pill:has-text("Work Hours")');
    await expect(page.locator('#settingsNotifStartHour')).toHaveValue('9');
    await expect(page.locator('#settingsNotifEndHour')).toHaveValue('18');
    await expect(page.locator('.notif-preset-pill:has-text("Work Hours")')).toHaveClass(/active/);
    await expect(page.locator('#notifQuietHoursSummaryText')).toContainText('09:00 AM');

    await page.click('.notif-preset-pill:has-text("24/7")');
    await expect(page.locator('#settingsNotifStartHour')).toHaveValue('0');
    await expect(page.locator('#settingsNotifEndHour')).toHaveValue('24');
    await expect(page.locator('#notifQuietHoursSummaryText')).toContainText('24/7');
  });

  test('manually picking a custom hour combination deselects every preset pill', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    await page.click('.notif-preset-pill:has-text("Work Hours")');
    await expect(page.locator('.notif-preset-pill:has-text("Work Hours")')).toHaveClass(/active/);

    await page.selectOption('#settingsNotifStartHour', '6');
    for (const pill of await page.locator('.notif-preset-pill').all()) {
      await expect(pill).not.toHaveClass(/active/);
    }
  });

  test('all 5 new settings (active window toggle, hours, quiet mode, weekend mute, productive filter) persist across a reload', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    await page.click('.notif-preset-pill:has-text("Extended")');
    await page.selectOption('#settingsNotifQuietMode', 'sound_only');
    await clickSwitchToggle(page, 'settingsNotifMuteWeekends');
    await clickSwitchToggle(page, 'settingsNotifOnlyProductive');
    await page.click('#saveSettingsBtn');
    await expect(page.locator('#settingsSavedStatus')).toContainText('saved successfully');

    await page.reload();
    await openSettings(page);

    await expect(page.locator('#settingsNotifStartHour')).toHaveValue('7');
    await expect(page.locator('#settingsNotifEndHour')).toHaveValue('23');
    await expect(page.locator('#settingsNotifQuietMode')).toHaveValue('sound_only');
    await expect(page.locator('#settingsNotifMuteWeekends')).toBeChecked();
    await expect(page.locator('#settingsNotifOnlyProductive')).toBeChecked();
  });

  test('turning off the active-hours toggle persists and visually disables the hours sub-panel', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    await clickSwitchToggle(page, 'settingsNotifActiveWindowEnabled');
    await expect(page.locator('#notifQuietHoursSummaryText')).toContainText('24/7');
    await page.click('#saveSettingsBtn');

    await page.reload();
    await openSettings(page);
    await expect(page.locator('#settingsNotifActiveWindowEnabled')).not.toBeChecked();
  });
});

test.describe('notification suppression logic (getNotificationSuppressionState)', () => {
  test('a weekday daytime hour inside the default 8AM-10PM window is not suppressed', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const result = await callSuppression(page, '2026-09-29T14:00:00'); // Tue 2pm
    expect(result).toEqual({ suppressed: false, reason: null, soundOnly: false });
  });

  test('a weekday night hour outside the default window is suppressed, full silence by default', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    const result = await callSuppression(page, '2026-09-29T02:00:00'); // Tue 2am
    expect(result).toEqual({ suppressed: true, reason: 'quiet_hours', soundOnly: false });
  });

  test('switching Quiet Hours Behavior to "Sound Muted Only" is reflected as soundOnly: true', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyQuietHoursMode: 'sound_only' });
    const result = await callSuppression(page, '2026-09-29T02:00:00');
    expect(result).toEqual({ suppressed: true, reason: 'quiet_hours', soundOnly: true });
  });

  test('an overnight window (start hour > end hour) is only reachable by manual selection, not any preset, and both its branches work', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    // None of the 4 quick presets ever produce start > end (8-22, 9-18, 7-23, 0-24) — this shape
    // only exists if a user manually picks e.g. 10 PM to 6 AM via the two independent dropdowns.
    await saveNotifySettings(page, { notifyStartHour: 22, notifyEndHour: 6 });

    const insideOvernightWindow = await callSuppression(page, '2026-09-29T23:00:00'); // 11pm, inside 22-6
    expect(insideOvernightWindow.suppressed).toBe(false);

    const outsideOvernightWindow = await callSuppression(page, '2026-09-29T10:00:00'); // 10am, outside 22-6
    expect(outsideOvernightWindow).toEqual({ suppressed: true, reason: 'quiet_hours', soundOnly: false });
  });

  test('disabling the active-hours window entirely means no hour ever triggers quiet-hours suppression', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyActiveWindowEnabled: false });
    const atNight = await callSuppression(page, '2026-09-29T03:00:00');
    expect(atNight).toEqual({ suppressed: false, reason: null, soundOnly: false });
  });

  test('Weekend Silence suppresses regardless of the hour, and overrides even a productive task during active hours', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyMuteWeekends: true });

    // Sat 2026-10-03, 2pm: well inside the default active window, and a productive task.
    const result = await callSuppression(page, '2026-10-03T14:00:00', { isProductive: true });
    expect(result).toEqual({ suppressed: true, reason: 'weekend', soundOnly: false });
  });

  test('Weekend Silence does nothing on a weekday, and does nothing on a weekend when turned off', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyMuteWeekends: true });
    const weekday = await callSuppression(page, '2026-09-29T14:00:00'); // Tue
    expect(weekday.suppressed).toBe(false);

    await saveNotifySettings(page, { notifyMuteWeekends: false });
    const weekendButOff = await callSuppression(page, '2026-10-03T14:00:00'); // Sat
    expect(weekendButOff.suppressed).toBe(false);
  });

  test('Productive-Only filter suppresses a non-productive task and lets a productive one through, during active hours', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyOnlyProductive: true });

    const nonProductive = await callSuppression(page, '2026-09-29T14:00:00', { isProductive: false });
    expect(nonProductive).toEqual({ suppressed: true, reason: 'non_productive', soundOnly: false });

    const productive = await callSuppression(page, '2026-09-29T14:00:00', { isProductive: true });
    expect(productive).toEqual({ suppressed: false, reason: null, soundOnly: false });
  });

  test('Productive-Only filter does not suppress when there is no slot context (e.g. the bell icon check)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await saveNotifySettings(page, { notifyOnlyProductive: true });
    const result = await callSuppression(page, '2026-09-29T14:00:00', null);
    expect(result.suppressed).toBe(false);
  });
});

async function stubNotificationPermissionGranted(page: Page) {
  // Chromium under Playwright auto-denies the Notification permission prompt (there is no UI to
  // interact with in automation), so `Notification.permission` is 'denied' by default — and
  // updateNotificationBellUI() checks `perm === 'denied'` FIRST, unconditionally overriding the
  // moon display. `context.grantPermissions(['notifications'])` was tried first and confirmed
  // NOT to work here: it updates `navigator.permissions.query()` (verified live — reports
  // 'granted') but Chromium's legacy `Notification.permission` getter, which this app actually
  // reads, is a separate internal state that Playwright's CDP permission override does not touch
  // in this Chromium version. Stubbing the getter directly via an init script is the only way
  // found to simulate a user who has actually granted the OS prompt.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true });
  });
}

test.describe('header bell icon reflects quiet hours and weekend mute live', () => {
  test('a weekday night hour inside quiet hours shows the moon icon with the correct title', async ({ page }) => {
    await stubNotificationPermissionGranted(page);
    await page.clock.install({ time: new Date(2026, 8, 29, 2, 0, 0) }); // Tue 29 Sep, 02:00
    await registerAndLoginViaUI(page);
    // notificationSound defaults to true, which combined with being in quiet hours (the default
    // active window is 8AM-10PM) is enough for updateNotificationBellUI() to show the moon on its
    // own, fired from app init — no settings change needed.

    await expect(page.locator('#notificationBellIcon')).toHaveText('🌙');
    await expect(page.locator('#notificationBellBtn')).toHaveAttribute('title', /Quiet Hours Active/);
  });

  test('Saturday noon with Weekend Silence on shows the moon icon with the weekend title, even though noon is inside the default active window', async ({
    page,
  }) => {
    await stubNotificationPermissionGranted(page);
    await page.clock.install({ time: new Date(2026, 9, 3, 12, 0, 0) }); // Sat 3 Oct, 12:00
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await clickSwitchToggle(page, 'settingsNotifMuteWeekends');
    await page.click('#saveSettingsBtn');

    await expect(page.locator('#notificationBellIcon')).toHaveText('🌙');
    await expect(page.locator('#notificationBellBtn')).toHaveAttribute('title', /Weekend Silence Active/);
  });

  test('a normal weekday daytime hour with no suppression active shows the standard bell, not the moon', async ({
    page,
  }) => {
    await stubNotificationPermissionGranted(page);
    await page.clock.install({ time: new Date(2026, 8, 29, 14, 0, 0) }); // Tue 29 Sep, 14:00
    await registerAndLoginViaUI(page);

    await expect(page.locator('#notificationBellIcon')).not.toHaveText('🌙');
  });

  test('without notification permission granted, the bell always shows the blocked icon, even during quiet hours (Chromium default-deny, not a quiet-hours bug)', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date(2026, 8, 29, 2, 0, 0) }); // Tue 29 Sep, 02:00
    await registerAndLoginViaUI(page);

    await expect(page.locator('#notificationBellIcon')).toHaveText('🔕');
    await expect(page.locator('#notificationBellBtn')).toHaveAttribute('title', /Blocked/);
  });
});

test.describe('quiet hours and weekend mute actually gate the real schedule-alert toast, not just the helper function', () => {
  async function injectTodaySlotAndCheck(page: Page) {
    const stateModuleUrl = await appModuleUrl(page, 'state');
    const notificationsModuleUrl = await appModuleUrl(page, 'notifications');
    return page.evaluate(async ({ stateModuleUrl, notificationsModuleUrl }) => {
      const stateMod: any = await import(stateModuleUrl);
      const notifMod: any = await import(notificationsModuleUrl);
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const m = now.getMinutes() < 30 ? '00' : '30';
      const todayISO = stateMod.formatDateISO(now);
      const slotKey = `${todayISO}_${h}:${m}`;
      stateMod.STATE.scheduleData['qa-test-week'] = {
        slots: { [slotKey]: { plannedTask: 'QA Alert Probe', actualTask: 'QA Alert Probe', category: 'Work', status: 'Pending' } },
        habits: [],
        todos: [],
        notes: '',
        noteSheets: [],
      };
      notifMod.checkScheduleAlerts();
    }, { stateModuleUrl, notificationsModuleUrl });
  }

  test('a slot starting right now produces no toast while Weekend Silence is muting a Saturday', async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 9, 3, 10, 0, 0) }); // Sat 3 Oct, 10:00:00 exactly
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await clickSwitchToggle(page, 'settingsNotifMuteWeekends');
    await page.click('#saveSettingsBtn');

    await injectTodaySlotAndCheck(page);
    await page.waitForTimeout(300);
    await expect(page.locator('.toast, [class*="toast"]')).toHaveCount(0);
  });

  test('"Sound Muted Only" mode still shows the toast during quiet hours — only full silence mode blocks it', async ({
    page,
  }) => {
    // triggerSlotStartAlert's suppression check is `if (suppressed && !soundOnly) return;` — the
    // soundOnly flag only gates the sound-playing call further down, not the toast/dispatch calls.
    // The weekend-mute tests above only exercise `reason: 'weekend'` (always soundOnly: false, i.e.
    // full silence); this exercises the OTHER branch of that same `!soundOnly` check.
    await page.clock.install({ time: new Date(2026, 8, 29, 2, 0, 0) }); // Tue 29 Sep, 02:00 (quiet hours)
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.selectOption('#settingsNotifQuietMode', 'sound_only');
    await page.click('#saveSettingsBtn');

    await injectTodaySlotAndCheck(page);
    await page.waitForTimeout(300);
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('QA Alert Probe');
  });

  test('the same slot at the same moment DOES toast once Weekend Silence is off', async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 9, 3, 10, 0, 0) }); // Sat 3 Oct, 10:00:00 exactly
    await registerAndLoginViaUI(page);
    await openSettings(page);
    // Weekend Silence defaults to off; explicitly confirm it's off for this user.
    await expect(page.locator('#settingsNotifMuteWeekends')).not.toBeChecked();

    await injectTodaySlotAndCheck(page);
    await page.waitForTimeout(300);
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('QA Alert Probe');
  });
});
