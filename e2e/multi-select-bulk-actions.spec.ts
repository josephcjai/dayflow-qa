import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-10-04 for commit 0b76ab3 ("feat(grid,templates): add multi-slot selection, bulk
 * actions, and day template cloud persistence"). Covers Ctrl+Click / Shift+Click multi-selection,
 * the floating bulk action bar (status, category, task assignment, clear), and Ctrl+Z/Ctrl+Y
 * undo/redo for bulk operations — all new in this commit.
 *
 * UPDATE 2026-10-07 (8e8ee1a): the custom-categories commit changed `.category-tag` to render the
 * category's icon before its name (e.g. "🏃 Health"), not just the bare name. The category-tag
 * assertions below were updated from an exact `toHaveText(name)` to `toContainText(name)` to match
 * — the icon prefix is an intentional UI change, not something these bulk-action tests are
 * responsible for pinning down.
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

test.describe('multi-slot selection', () => {
  test('Ctrl+Click toggles slots in and out of selection and shows the bulk action bar at 2+', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Slot A');
    const keyB = await addTask(page, 1, 'Slot B');

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await expect(page.locator('#bulkActionBar')).not.toBeVisible();

    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await expect(page.locator('#bulkActionBar')).toBeVisible();
    await expect(page.locator('#bulkSelectedCount')).toHaveText('2');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/multi-selected-slot/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toHaveClass(/multi-selected-slot/);

    // Ctrl+Click one of them again removes it from the selection and drops below the 2-slot threshold.
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await expect(page.locator('#bulkActionBar')).not.toBeVisible();
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).not.toHaveClass(/multi-selected-slot/);
  });

  test('Shift+Click selects a contiguous range of time slots on the same day', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyStart = await addTask(page, 0, 'Range Start');

    await page.locator(`.slot-cell[data-slot-key="${keyStart}"]`).click();
    // The 3rd slot in row order for the same day (row-major: +7 per day advances one time-row).
    const thirdCell = page.locator('td.slot-cell').nth(14); // same day, 2 rows down
    await thirdCell.click({ modifiers: ['Shift'] });

    await expect(page.locator('#bulkActionBar')).toBeVisible();
    await expect(page.locator('#bulkSelectedCount')).toHaveText('3');
  });

  test('Shift+Click selects a 2D range spanning multiple days in week view', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyStart = await addTask(page, 0, 'Cross-Day Start');

    await page.locator(`.slot-cell[data-slot-key="${keyStart}"]`).click();
    // nth(0) is day0/time0; nth(8) is day1/time1 (row-major, 7 cells per time row) — a 2x2 block
    // spanning 2 days x 2 time slots = 4 cells.
    const corner = page.locator('td.slot-cell').nth(8);
    await corner.click({ modifiers: ['Shift'] });

    await expect(page.locator('#bulkActionBar')).toBeVisible();
    await expect(page.locator('#bulkSelectedCount')).toHaveText('4');
  });

  test('clicking a selected single slot with no modifier opens the task modal as before (no regression)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const key = await addTask(page, 0, 'Still Works');

    const cell = page.locator(`.slot-cell[data-slot-key="${key}"]`);
    await cell.click();
    await cell.click();
    await expect(page.locator('#taskModal')).toHaveClass(/active/);
  });
});

test.describe('bulk actions on a multi-selection', () => {
  async function selectTwoSlots(page: import('@playwright/test').Page) {
    const keyA = await addTask(page, 0, 'Bulk Target A');
    const keyB = await addTask(page, 1, 'Bulk Target B');
    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await expect(page.locator('#bulkActionBar')).toBeVisible();
    return { keyA, keyB };
  }

  test('bulk Mark Done sets status on every selected slot and sets actual to the full planned duration', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const { keyA, keyB } = await selectTwoSlots(page);

    await page.click('#bulkMarkDoneBtn');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Updated 2 slots to Done');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/status-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toHaveClass(/status-Done/);
    // actual-time badge should read the full 30m planned duration, not 0 or a stale partial value.
    await expect(page.locator(`.actual-time-badge[data-slot-key="${keyA}"]`)).toContainText('30');
  });

  test('bulk Category change updates the category tag on every selected slot', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const { keyA, keyB } = await selectTwoSlots(page);

    await page.click('#bulkCategoryBtn');
    await expect(page.locator('#bulkCategoryMenu')).toBeVisible();
    await page.locator('#bulkCategoryMenu .bulk-cat-item[data-category="Health"]').click();

    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"] .category-tag`)).toContainText('Health');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"] .category-tag`)).toContainText('Health');
  });

  test('bulk Assign Task sets the same task name and category across all selected slots', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const { keyA, keyB } = await selectTwoSlots(page);

    await page.click('#bulkAssignTaskBtn');
    await expect(page.locator('#bulkAssignTaskModal')).toHaveClass(/active/);
    await expect(page.locator('#bulkAssignSlotCountText')).toHaveText('2');
    await page.fill('#bulkAssignTaskInput', 'Deep Work Block');
    await page.selectOption('#bulkAssignCategorySelect', 'Learning');
    await page.click('#confirmBulkAssignBtn');

    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toContainText('Deep Work Block');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toContainText('Deep Work Block');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"] .category-tag`)).toContainText('Learning');
  });

  test('bulk Clear empties every selected slot after confirming', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const { keyA, keyB } = await selectTwoSlots(page);

    await page.click('#bulkClearTasksBtn');
    await expect(page.locator('#bulkClearConfirmModal')).toHaveClass(/active/);
    await expect(page.locator('#bulkClearSlotCountText')).toHaveText('2 slots');
    await page.click('#confirmBulkClearBtn');

    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).not.toContainText('Bulk Target A');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).not.toContainText('Bulk Target B');
    await expect(page.locator('#bulkActionBar')).not.toBeVisible(); // selection clears after a bulk clear
  });

  test('the Deselect (✕) button clears the selection and hides the bulk bar', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const { keyA } = await selectTwoSlots(page);

    await page.click('#bulkDeselectBtn');
    await expect(page.locator('#bulkActionBar')).not.toBeVisible();
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).not.toHaveClass(/multi-selected-slot/);
  });
});

test.describe('undo/redo for bulk actions', () => {
  test('Ctrl+Z undoes a bulk status change across every affected slot, Ctrl+Y redoes it', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Undo Target A');
    const keyB = await addTask(page, 1, 'Undo Target B');

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await page.click('#bulkMarkDoneBtn');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/status-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toHaveClass(/status-Done/);

    await page.keyboard.press('Control+z');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Undone');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).not.toHaveClass(/status-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).not.toHaveClass(/status-Done/);

    await page.keyboard.press('Control+y');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Redone');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/status-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toHaveClass(/status-Done/);
  });

  test('Ctrl+Z undoes a bulk clear, restoring every slot\'s original task', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Clear Undo A');
    const keyB = await addTask(page, 1, 'Clear Undo B');

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await page.click('#bulkClearTasksBtn');
    await page.click('#confirmBulkClearBtn');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).not.toContainText('Clear Undo A');

    await page.keyboard.press('Control+z');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toContainText('Clear Undo A');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toContainText('Clear Undo B');
  });
});

test.describe('bulk actions and the Finding 41 pending-save safety net', () => {
  test('a bulk edit still marks each slot pending-save, so it survives a reload even if the background sync failed', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const keyA = await addTask(page, 0, 'Bulk Outage A');
    const keyB = await addTask(page, 1, 'Bulk Outage B');

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });

    await page.route('**/api/schedule/slot', (route) => route.abort('failed'));
    await page.click('#bulkMarkDoneBtn');
    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/status-Done/);

    await page.unroute('**/api/schedule/slot');
    await page.reload();
    await page.waitForSelector('#app:not([style*="display: none"])');
    await page.click('#nextWeekBtn');

    await expect(page.locator(`.slot-cell[data-slot-key="${keyA}"]`)).toHaveClass(/status-Done/);
    await expect(page.locator(`.slot-cell[data-slot-key="${keyB}"]`)).toHaveClass(/status-Done/);
  });
});
