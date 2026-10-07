import { test, expect, type Page } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-10-06 for commit ff54b82 ("feat(analytics,settings): add Work Effectiveness metric,
 * category/task productive classification, and 2-column settings layout"). Covers the per-slot
 * productive flag (task modal checkbox and bulk toggle), the Work Effectiveness KPI on the analytics
 * view, the productive-category pills in Settings, and the "High Impact" category badge.
 */

async function addTask(page: Page, nth: number, title: string) {
  const cell = page.locator('td.slot-cell').nth(nth);
  await cell.dblclick();
  await page.fill('#plannedTaskInput', title);
  await page.fill('#actualTaskInput', title);
  await page.getByRole('button', { name: 'Save Slot Task' }).click();
  await expect(page.locator('#taskModal')).not.toHaveClass(/active/);
  return cell.evaluate((el) => (el as HTMLElement).dataset.slotKey!);
}

/** Reads the week's slots straight from the API, bypassing the browser's local copy. */
async function serverSlots(page: Page, weekStart: string): Promise<Record<string, { isProductive?: boolean }>> {
  const token = await page.evaluate(() => localStorage.getItem('dayflow_token'));
  const res = await page.request.get(`/api/schedule/week/${weekStart}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await res.json()).slots;
}

async function currentWeekStart(page: Page): Promise<string> {
  const d = await page.locator('.day-template-action-btn').first().getAttribute('data-date');
  if (!d) throw new Error('could not read the week start');
  return d;
}

async function openAnalytics(page: Page) {
  await page.click('.nav-btn[data-view="analytics"]');
  await expect(page.locator('#statEffectiveness')).toBeVisible();
}

test.describe('per-slot productive classification (task modal)', () => {
  test('the modal checkbox saves a productive flag that survives a reload', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const key = await addTask(page, 0, 'Classify Me');
    const weekStart = await currentWeekStart(page);

    await page.locator(`td.slot-cell[data-slot-key="${key}"]`).dblclick();
    await page.check('#taskIsProductiveInput');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);

    await expect.poll(async () => (await serverSlots(page, weekStart))[key]?.isProductive).toBe(true);

    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('#nextWeekBtn');
    await page.locator(`td.slot-cell[data-slot-key="${key}"]`).dblclick();
    await expect(page.locator('#taskIsProductiveInput')).toBeChecked();
  });

  test('an explicit "not productive" choice is saved as false, not as the category default', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const key = await addTask(page, 0, 'Standard Work');
    const weekStart = await currentWeekStart(page);

    await page.locator(`td.slot-cell[data-slot-key="${key}"]`).dblclick();
    await page.uncheck('#taskIsProductiveInput');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);

    await expect.poll(async () => (await serverSlots(page, weekStart))[key]?.isProductive).toBe(false);
  });
});

test.describe('bulk productive toggle', () => {
  test('the bulk Productive button marks every selected slot productive, then standard on the next press', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Bulk P A');
    const keyB = await addTask(page, 1, 'Bulk P B');
    const weekStart = await currentWeekStart(page);

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await expect(page.locator('#bulkActionBar')).toBeVisible();

    // New Learning slots count as productive by category, so most of the selection is already
    // productive. The rule is "if most are productive, switch them to standard", so the first press
    // clears the flag. The second press marks them productive again.
    await page.click('#bulkToggleProductiveBtn');
    await expect.poll(async () => {
      const s = await serverSlots(page, weekStart);
      return [s[keyA]?.isProductive, s[keyB]?.isProductive];
    }).toEqual([false, false]);

    await page.click('#bulkToggleProductiveBtn');
    await expect.poll(async () => {
      const s = await serverSlots(page, weekStart);
      return [s[keyA]?.isProductive, s[keyB]?.isProductive];
    }).toEqual([true, true]);
  });
});

test.describe('Work Effectiveness KPI', () => {
  test('shows productive actual time as a share of total actual time', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Productive Done');
    const keyB = await addTask(page, 1, 'Standard Done');

    // Both slots Done, so each has 30 actual minutes. Mark only B standard (not productive).
    await page.locator(`.status-quick-btn[data-slot-key="${keyA}"]`).click();
    await page.locator(`.status-quick-btn[data-slot-key="${keyB}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).dblclick();
    await page.uncheck('#taskIsProductiveInput');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);

    await openAnalytics(page);
    await expect(page.locator('#statEffectiveness')).toHaveText('50%');
    await expect(page.locator('#statEffectivenessSub')).toContainText('h of');
  });

  test('shows 0% (not NaN) when nothing has been logged', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openAnalytics(page);
    await expect(page.locator('#statEffectiveness')).toHaveText('0%');
  });
});

/**
 * UPDATE 2026-10-07 (8e8ee1a): the dedicated "Productive Categories" pills UI
 * (`#settingsProductiveCategoriesPills`) was removed and replaced by a per-category "⚡ Productive /
 * Standard" toggle button inside the new Category Manager (`.category-badge-prod-btn`,
 * `data-action="toggle-prod"`). This test was rewritten against the new control — same behaviour
 * (toggle a category's productive status, confirm it persists across a reload), different UI.
 */
test.describe('productive categories in Settings', () => {
  test('toggling a category\'s Productive/Standard badge persists across a reload', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('.nav-btn[data-view="settings"]');
    await page.waitForSelector('#settingsCategoriesList');
    const healthProdBtn = page.locator('.category-manage-row[data-name="Health"] [data-action="toggle-prod"]');
    await expect(healthProdBtn).toHaveClass(/is-standard/);
    await healthProdBtn.click();
    await expect(healthProdBtn).toHaveClass(/is-prod/);

    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('.nav-btn[data-view="settings"]');
    await page.waitForSelector('#settingsCategoriesList');
    await expect(
      page.locator('.category-manage-row[data-name="Health"] [data-action="toggle-prod"]'),
    ).toHaveClass(/is-prod/);
  });
});

/**
 * Regression check for the UI path. The quick status change keeps an explicit productive choice,
 * because the UI sends the whole slot object. The server-side data-loss path (a save that omits the
 * field) is tracked as Finding 45 in api/17-productive-classification.spec.ts, since no current UI
 * path reproduces it.
 */
test.describe('explicit productive choice survives a quick status change', () => {
  test('marking a slot "not productive" and then changing its status keeps it not productive', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const key = await addTask(page, 0, 'Keep My Choice');
    const weekStart = await currentWeekStart(page);

    await page.locator(`td.slot-cell[data-slot-key="${key}"]`).dblclick();
    await page.uncheck('#taskIsProductiveInput');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect.poll(async () => (await serverSlots(page, weekStart))[key]?.isProductive).toBe(false);

    await page.locator(`.status-quick-btn[data-slot-key="${key}"]`).click();
    await expect(page.locator(`.slot-cell[data-slot-key="${key}"]`)).toHaveClass(/status-Done/);

    await expect.poll(async () => (await serverSlots(page, weekStart))[key]?.isProductive).toBe(false);
  });
});
