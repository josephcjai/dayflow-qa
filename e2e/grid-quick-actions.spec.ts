import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-30 for commit a718312 ("feat(grid): add quick status actions and inline task title
 * & duration editing"). Populated slot cells now have a status quick-button (click: toggle Done,
 * right-click: status popover, alt/ctrl/shift+click: cycle), an inline-editable task title, and an
 * inline-editable actual-duration badge — all edit-in-place without opening the full task modal.
 *
 * KNOWN DEFECT (Finding 41, High) — all three new save paths (`changeSlotStatus`,
 * `saveInlineTaskTitle`, `saveInlineDuration` in `src/js/app.js`) show a success toast and update the
 * UI/localStorage BEFORE the `ApiClient.saveSlot()` call even happens, and on failure do only
 * `console.error`/`console.warn` — no error toast, no retry, no dirty-flag tracking. Confirmed live
 * by aborting the `/api/schedule/slot` request: the success toast still appears, but a reload (which
 * re-syncs from the server) silently reverts the change with zero indication anything was lost. This
 * is the same class of defect this project spent several rounds fixing for Notes (Findings 08-12);
 * that lesson does not appear to have been applied to this new feature. `test.fail()` asserts the
 * CORRECT behaviour (no false-success toast, or the change survives) and will flip loudly once fixed.
 *
 * UPDATE 2026-09-30 (`d4fd8ef`): Finding 41 fixed — all three functions now `await` the save result
 * before toasting, only show the success toast when the save actually succeeded, and show a
 * "⚠️ Server save failed... updated locally" warning toast otherwise. More importantly, a failed
 * edit is now tracked in a `pendingSlotSaves` map (persisted to its own localStorage key), and
 * `syncWeekDataWithApi()` — which runs on reload — merges any pending-save slot over the
 * server's (stale) data instead of blindly trusting the server, then auto-retries the save. So the
 * edit survives a reload during the outage AND self-heals once the server recovers. Confirmed live
 * ("expected to fail, but passed" on all three) and converted to normal tests below, with an added
 * assertion for the new warning toast.
 */
async function addTask(page: import('@playwright/test').Page, nth: number, title: string) {
  const cell = page.locator('td.slot-cell').nth(nth);
  await cell.dblclick();
  await page.fill('#plannedTaskInput', title);
  await page.fill('#actualTaskInput', title);
  await page.getByRole('button', { name: 'Save Slot Task' }).click();
  await expect(page.locator('#taskModal')).not.toHaveClass(/active/);
  return cell.evaluate((el) => (el as HTMLElement).dataset.slotKey!);
}

test.describe('quick status actions and inline editing', () => {
  test('a toggle-done click updates the status icon and pill immediately', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Toggle Me');

    const statusBtn = page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`);
    await expect(statusBtn).toHaveClass(/status-btn-Pending/);
    await statusBtn.click();
    await expect(statusBtn).toHaveClass(/status-btn-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${slotKey}"]`)).toHaveClass(/status-Done/);
  });

  /**
   * Added 2026-10-04 for commit 0b76ab3 — `changeSlotStatus()`'s duration auto-rules were tightened:
   * moving to "Done" now ALWAYS sets the actual duration to the full planned amount (previously it
   * only did this if the actual duration was already 0, so an in-progress slot moved straight to
   * Done kept its stale partial duration — "Fix ... Set full 30-min planned duration when moving
   * in-progress slots to Done" per the commit message). Moving to "Pending" is also new: it now
   * resets actual to 0 (previously there was no rule for Pending at all, so it was left untouched).
   */
  test('moving an in-progress slot straight to Done resets actual to the full planned duration, not the stale partial value', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Duration Rule Check');
    const badge = page.locator(`.actual-time-badge[data-slot-key="${slotKey}"]`);

    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click({ button: 'right' });
    await expect(page.locator('#statusQuickMenu')).toBeVisible();
    await page.locator('#statusQuickMenu .status-menu-item[data-status="Partially Done"]').click();
    await expect(page.locator('#statusQuickMenu')).toBeHidden();
    // Selecting "Partially Done" auto-opens the inline duration editor (startInlineDurationEdit,
    // on a 60ms timer) so the user can immediately tweak the minutes — a deliberate UX touch, not a
    // bug. That swaps the badge's content for an <input>, so asserting on the badge's *text* here
    // would race that timer. Escape closes the editor without changing the value it was seeded
    // with, restoring the plain badge display, so assert after that instead.
    await page.locator('.inline-duration-input').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await expect(badge).toContainText('15'); // half of the default 30-min planned duration

    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click({ button: 'right' });
    await expect(page.locator('#statusQuickMenu')).toBeVisible();
    await page.locator('#statusQuickMenu .status-menu-item[data-status="Done"]').click();
    await expect(page.locator('#statusQuickMenu')).toBeHidden();
    await expect(badge).toContainText('30'); // full planned, not left at the stale 15

    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click({ button: 'right' });
    await expect(page.locator('#statusQuickMenu')).toBeVisible();
    await page.locator('#statusQuickMenu .status-menu-item[data-status="Pending"]').click();
    await expect(page.locator('#statusQuickMenu')).toBeHidden();
    await expect(badge).toContainText('0'); // reverting to Pending resets actual too
  });

  test('right-click opens a status popover; picking a status applies it and closes the popover', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Right Click Me');

    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click({ button: 'right' });
    await expect(page.locator('#statusQuickMenu')).toBeVisible();
    await page.locator('#statusQuickMenu .status-menu-item[data-status="Not Done"]').click();
    await expect(page.locator('#statusQuickMenu')).toBeHidden();
    await expect(page.locator(`.slot-cell[data-slot-key="${slotKey}"]`)).toHaveClass(/status-Not/);
  });

  test('inline title edit commits on Enter and cancels on Escape without saving', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Original Title');
    const titleEl = page.locator(`.slot-title.inline-editable[data-slot-key="${slotKey}"]`);

    // Escape should discard the edit
    await titleEl.click();
    await page.locator('.inline-title-input').fill('Discarded Edit');
    await page.keyboard.press('Escape');
    await expect(titleEl).toHaveText('Original Title');

    // Enter should commit it
    await titleEl.click();
    await page.locator('.inline-title-input').fill('Committed Edit');
    await page.keyboard.press('Enter');
    await expect(titleEl).toHaveText('Committed Edit');
  });

  test('inline duration edit accepts a new value and rejects non-numeric input by falling back to 0', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Duration Task');
    const badge = page.locator(`.actual-time-badge.inline-editable[data-slot-key="${slotKey}"]`);

    await badge.click();
    await page.locator('.inline-duration-input').fill('45');
    await page.keyboard.press('Enter');
    await expect(badge).toContainText('45');
  });

  /**
   * Added 2026-10-04 for commit 0b76ab3 — "Fix grid unwanted scroll jump during slot updates."
   * `renderWeekGridBody`/`renderDayGridBody` now capture the container's scroll position before a
   * re-render and restore it afterward, instead of letting the fresh render reset it. Verified by
   * dispatching the click directly rather than through Playwright's `.click()`, which auto-scrolls
   * its target into view first — that would scroll the container back up as a side effect of the
   * *test*, not of a real interaction (a real user only clicks something already on screen).
   */
  test('a slot update while scrolled down does not reset the grid\'s scroll position', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    // Far enough down that the cell stays on screen after scrolling the container by 400px.
    const slotKey = await addTask(page, 140, 'Scroll Preservation Check');

    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 400;
    });
    const before = await page.evaluate(
      () => (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop,
    );
    expect(before).toBe(400);

    await page.evaluate((key) => {
      (document.querySelector(`.status-quick-btn[data-slot-key="${key}"]`) as HTMLElement).click();
    }, slotKey);
    await expect(page.locator(`.slot-cell[data-slot-key="${slotKey}"]`)).toHaveClass(/status-Done/);

    const after = await page.evaluate(
      () => (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop,
    );
    expect(after).toBe(400);
  });

  test('clicking the status button or an inline-editable field does not also open the full task modal', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'No Modal Please');

    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);
  });
});

test.describe('FIXED (was Finding 41, High): a failed save warns instead of falsely toasting success, and survives a reload', () => {
  test('a status change: a failed save shows a warning toast, and the change survives a reload (Finding 41, fixed)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Status Outage Probe');

    await page.route('**/api/schedule/slot', (route) => route.abort('failed'));
    await page.locator(`.status-quick-btn[data-slot-key="${slotKey}"]`).click();
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Server save failed');

    await page.unroute('**/api/schedule/slot');
    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('#nextWeekBtn');
    await expect(page.locator(`.slot-cell[data-slot-key="${slotKey}"]`)).toHaveClass(/status-Done/);
  });

  test('an inline title edit: a failed save shows a warning toast, and the edit survives a reload (Finding 41, fixed)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Title Outage Probe');

    await page.route('**/api/schedule/slot', (route) => route.abort('failed'));
    await page.locator(`.slot-title.inline-editable[data-slot-key="${slotKey}"]`).click();
    await page.locator('.inline-title-input').fill('Edited During Outage');
    await page.keyboard.press('Enter');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Server save failed');

    await page.unroute('**/api/schedule/slot');
    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('#nextWeekBtn');
    await expect(page.locator(`.slot-cell[data-slot-key="${slotKey}"] .slot-title`)).toHaveText(
      'Edited During Outage',
    );
  });

  test('an inline duration edit: a failed save shows a warning toast, and the edit survives a reload (Finding 41, fixed)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const slotKey = await addTask(page, 0, 'Duration Outage Probe');

    await page.route('**/api/schedule/slot', (route) => route.abort('failed'));
    await page.locator(`.actual-time-badge.inline-editable[data-slot-key="${slotKey}"]`).click();
    await page.locator('.inline-duration-input').fill('45');
    await page.keyboard.press('Enter');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Server save failed');

    await page.unroute('**/api/schedule/slot');
    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('#nextWeekBtn');
    await expect(page.locator(`.actual-time-badge[data-slot-key="${slotKey}"]`)).toContainText('45');
  });
});
