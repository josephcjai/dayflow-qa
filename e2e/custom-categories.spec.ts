import { test, expect, type Page } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-10-07 for commit 8e8ee1a ("feat(categories): implement custom task categories with
 * soft-deletion, system protection, and color/icon customization") and the follow-up fixes
 * 0dcc21b and 75f28e2. Categories moved from a fixed, hard-coded list to a real, per-user,
 * PostgreSQL-backed CRUD resource with a protected system default ("General") and soft-delete
 * (archive/restore). See api/18-custom-categories.spec.ts for the API contract itself.
 */

async function openSettings(page: Page) {
  await page.click('.nav-btn[data-view="settings"]');
  await page.waitForSelector('#settingsCategoriesList');
}

async function serverCategoryNames(page: Page, includeArchived = false): Promise<string[]> {
  const token = await page.evaluate(() => localStorage.getItem('dayflow_token'));
  const res = await page.request.get(`/api/categories${includeArchived ? '?includeArchived=true' : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await res.json()).categories.map((c: { name: string }) => c.name);
}

test.describe('category management (create, edit, archive, restore)', () => {
  test('creating a category makes it appear in the task modal select and the bulk category menu', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000); // let the first-login category sync/seed finish

    await page.click('#addNewCategoryBtn');
    await expect(page.locator('#categoryModal')).toHaveClass(/active/);
    await page.fill('#categoryEditName', 'Side Projects');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Side Projects');

    await expect.poll(() => serverCategoryNames(page)).toContain('Side Projects');

    await expect(page.locator('#taskCategorySelect')).toContainText('Side Projects');

    await page.click('.nav-btn[data-view="grid"]');
    await page.click('#nextWeekBtn');
    const cellA = page.locator('td.slot-cell').nth(0);
    await cellA.dblclick();
    await page.fill('#plannedTaskInput', 'Pick my category');
    await page.fill('#actualTaskInput', 'Pick my category');
    await page.selectOption('#taskCategorySelect', 'Side Projects');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    const keyA = await cellA.evaluate((el) => (el as HTMLElement).dataset.slotKey!);

    const cellB = page.locator('td.slot-cell').nth(7); // next time row, same day
    await cellB.dblclick();
    await page.fill('#plannedTaskInput', 'Second slot');
    await page.fill('#actualTaskInput', 'Second slot');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    const keyB = await cellB.evaluate((el) => (el as HTMLElement).dataset.slotKey!);

    await page.locator(`.slot-cell[data-slot-key="${keyA}"]`).click();
    await page.locator(`.slot-cell[data-slot-key="${keyB}"]`).click({ modifiers: ['Control'] });
    await expect(page.locator('#bulkActionBar')).toBeVisible();
    await page.click('#bulkCategoryBtn');
    await expect(page.locator('#bulkCategoryMenu')).toContainText('Side Projects');
  });

  test('renaming a category updates its name everywhere it is used, including the task modal select', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    await page.locator('.category-manage-row[data-name="Health"] .btn-edit-cat').click();
    await expect(page.locator('#categoryModal')).toHaveClass(/active/);
    await page.fill('#categoryEditName', 'Wellness');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Wellness');
    await expect(page.locator('#settingsCategoriesList')).not.toContainText('Health');

    await expect(page.locator('#taskCategorySelect')).toContainText('Wellness');
    await expect.poll(() => serverCategoryNames(page)).toContain('Wellness');
  });

  test('archiving a category removes it from active selects; restoring brings it back', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    await page.locator('.category-manage-row[data-name="Travel"] .btn-del-cat').click();
    await expect(page.locator('#archiveCategoryConfirmModal')).toHaveClass(/active/);
    await expect(page.locator('#archiveCategoryNameText')).toContainText('Travel');
    await page.click('#confirmArchiveCategoryBtn');

    await expect(page.locator('#settingsCategoriesList')).not.toContainText('Travel');
    await expect(page.locator('#taskCategorySelect')).not.toContainText('Travel');
    await expect.poll(() => serverCategoryNames(page)).not.toContain('Travel');

    await page.click('#toggleArchivedCategoriesBtn');
    await expect(page.locator('#archivedCategoriesList')).toContainText('Travel');
    await page.locator('#archivedCategoriesList .category-manage-row[data-name="Travel"] [data-action="unarchive"]').click();

    await expect(page.locator('#settingsCategoriesList')).toContainText('Travel');
    await expect(page.locator('#taskCategorySelect')).toContainText('Travel');
    await expect.poll(() => serverCategoryNames(page)).toContain('Travel');
  });

  test('the system "General" category cannot be renamed or archived through the UI', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    const generalRow = page.locator('.category-manage-row[data-name="General"]');
    await expect(generalRow.locator('.category-badge-system')).toBeVisible();
    await expect(generalRow.locator('.btn-del-cat')).toBeDisabled();

    await generalRow.locator('.btn-edit-cat').click();
    await expect(page.locator('#categoryEditName')).toBeDisabled();
  });

  test('a duplicate category name is rejected with a toast, not saved twice', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    await page.click('#addNewCategoryBtn');
    await page.fill('#categoryEditName', 'Work'); // already exists by default
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('already exists');
    await expect(page.locator('#categoryModal')).toHaveClass(/active/); // modal stays open, not saved
  });
});

test.describe('category isolation across a user switch without a page reload', () => {
  test("logging out and logging in as a different user does not leak the first user's custom category", async ({
    page,
  }) => {
    await registerAndLoginViaUI(page, { displayName: 'User A' });
    await openSettings(page);
    await page.waitForTimeout(1000);

    await page.click('#addNewCategoryBtn');
    await page.fill('#categoryEditName', "User A's Secret Category");
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText("User A's Secret Category");

    // Log out (no reload) and register a brand-new user in the same tab/session.
    await page.click('#logoutBtn');
    await page.waitForSelector('#loginScreen:not([style*="display: none"])');
    await registerAndLoginViaUI(page, { displayName: 'User B' });
    await openSettings(page);
    await page.waitForTimeout(1000);

    await expect(page.locator('#settingsCategoriesList')).not.toContainText("User A's Secret Category");
    await expect(page.locator('#taskCategorySelect')).not.toContainText("User A's Secret Category");
  });
});

/**
 * KNOWN DEFECT (Finding 46, High) — `syncCategoriesWithApi()` (`state.js`/`settings.js`) fetches
 * the server's category list and unconditionally overwrites `STATE.categories` with it, on every
 * login. Every category mutation (create, rename, archive, restore, productive toggle) updates
 * local state optimistically and syncs to the server in the background with only a
 * `console.warn` on failure — there is no pending-save queue at all, not even the kind
 * `syncDayTemplatesFromApi()` uses to protect a brand-new template created during an outage (see
 * the fixed Finding 44). So ANY category change made during an outage, including creating a
 * brand-new category, is silently undone the next time the app syncs — which happens on every
 * login. Confirmed live against the real database. `test.fail()` asserts the correct behaviour
 * (the change survives) and will flip loudly once fixed.
 */
test.describe('KNOWN DEFECT (Finding 46, High): a category change made during an outage is undone on the next sync', () => {
  test('renaming an existing category during an outage does not survive a reload', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200);

    await page.route('**/api/categories/**', (route) => route.abort('failed'));
    await page.locator('.category-manage-row[data-name="Health"] .btn-edit-cat').click();
    await page.fill('#categoryEditName', 'Renamed During Outage');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Renamed During Outage');

    await page.unroute('**/api/categories/**');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1500);

    await expect(page.locator('#settingsCategoriesList')).toContainText('Renamed During Outage');
  });

  test('a brand-new category created during an outage does not survive a reload', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200);

    await page.route('**/api/categories', (route) => route.abort('failed'));
    await page.click('#addNewCategoryBtn');
    await page.fill('#categoryEditName', 'Created During Outage');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Created During Outage');

    await page.unroute('**/api/categories');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1500);

    await expect(page.locator('#settingsCategoriesList')).toContainText('Created During Outage');
  });
});
