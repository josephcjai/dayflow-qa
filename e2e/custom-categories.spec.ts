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
 * UPDATE 2026-10-10: fixed in commit 17f3ca4 (`src/js/state.js`). `syncCategoriesWithApi()` now
 * uses the same mutex + pending-save-queue + final-merge pattern already proven for day templates
 * (Finding 44): every mutation handler in `settings.js` marks a pending save before its background
 * API call and clears it on success, and `mergeCategoriesWithPending()` overlays any still-pending
 * entries over the server's response at every point `STATE.categories` is assigned from a fetch
 * (the sync's final commit, the week-data sync path, and the storage-load path) — including
 * synthesizing a brand-new category that never reached the server at all. Confirmed live against
 * the real, migrated database for all 5 mutation types: rename and create here; archive, restore,
 * and productive-toggle in the dedicated describe block below. Converted from `test.fail()` to
 * normal tests.
 */
test.describe('a category change made during an outage survives the next sync (Finding 46, fixed)', () => {
  test('renaming an existing category during an outage survives a reload', async ({ page }) => {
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
    await expect.poll(() => serverCategoryNames(page)).toContain('Renamed During Outage');
  });

  test('a brand-new category created during an outage survives a reload', async ({ page }) => {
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
    await expect.poll(() => serverCategoryNames(page)).toContain('Created During Outage');
  });

  test('archiving a category during an outage survives a reload', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200);

    await page.route('**/api/categories/**', (route) => route.abort('failed'));
    await page.locator('.category-manage-row[data-name="Travel"] .btn-del-cat').click();
    await page.click('#confirmArchiveCategoryBtn');
    await expect(page.locator('#settingsCategoriesList')).not.toContainText('Travel');

    await page.unroute('**/api/categories/**');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1500);

    await expect(page.locator('#settingsCategoriesList')).not.toContainText('Travel');
    await expect.poll(() => serverCategoryNames(page)).not.toContain('Travel');
    const token = await page.evaluate(() => localStorage.getItem('dayflow_token'));
    const res = await page.request.get('/api/categories?includeArchived=true', { headers: { Authorization: `Bearer ${token}` } });
    const travel = (await res.json()).categories.find((c: any) => c.name === 'Travel');
    expect(travel?.isArchived).toBe(true);
  });

  test('restoring an archived category during an outage survives a reload', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    await page.locator('.category-manage-row[data-name="Travel"] .btn-del-cat').click();
    await page.click('#confirmArchiveCategoryBtn');
    await expect(page.locator('#settingsCategoriesList')).not.toContainText('Travel');
    await page.click('#toggleArchivedCategoriesBtn');
    await expect(page.locator('#archivedCategoriesList')).toContainText('Travel');

    await page.route('**/api/categories/**', (route) => route.abort('failed'));
    await page.locator('#archivedCategoriesList .category-manage-row[data-name="Travel"] [data-action="unarchive"]').click();
    await expect(page.locator('#settingsCategoriesList')).toContainText('Travel');

    await page.unroute('**/api/categories/**');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1500);

    await expect(page.locator('#settingsCategoriesList')).toContainText('Travel');
    await expect.poll(() => serverCategoryNames(page)).toContain('Travel');
  });

  test('toggling productive status during an outage survives a reload', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    const healthRow = page.locator('.category-manage-row[data-name="Health"]');
    const prodBtn = healthRow.locator('[data-action="toggle-prod"]');
    const wasProd = (await prodBtn.getAttribute('class'))?.includes('is-prod') ?? false;

    await page.route('**/api/categories/**', (route) => route.abort('failed'));
    await prodBtn.click();
    await page.waitForTimeout(300);

    await page.unroute('**/api/categories/**');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1500);

    const finalClass = await healthRow.locator('[data-action="toggle-prod"]').getAttribute('class');
    const finalIsProd = finalClass?.includes('is-prod') ?? false;
    expect(finalIsProd).toBe(!wasProd);

    const token = await page.evaluate(() => localStorage.getItem('dayflow_token'));
    const res = await page.request.get('/api/categories', { headers: { Authorization: `Bearer ${token}` } });
    const serverHealth = (await res.json()).categories.find((c: any) => c.name === 'Health');
    expect(serverHealth.isProductive).toBe(finalIsProd);
  });
});
