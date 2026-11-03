import { test, expect, type Page } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';
import { runAdminCli } from '../shared/adminCli.js';

/**
 * Added 2026-11-02 for the 9-commit batch landing since the last pin (`d2554d5`): self-service
 * account deletion (`33fea05`) and the full-page legal tabs (`33fea05`/`9e9d66b`/`fe8dde3`).
 *
 * The Google-only (no password) account-deletion confirmation path is covered at the API layer
 * only (api/19-account-management.spec.ts) — simulating a real Google OAuth session in a browser
 * context isn't practical in this environment, and the branch itself is pure server-side logic
 * with no UI difference beyond which form field is shown, which is a CSS/display concern, not a
 * behavioral one worth a second, harder-to-write E2E path for.
 */

async function openSettings(page: Page) {
  await page.click('.nav-btn[data-view="settings"]');
  await page.waitForSelector('#settingsCategoriesList');
}

test.describe('self-service account deletion (Danger Zone)', () => {
  test('a wrong password shows an inline error and does not delete or navigate away', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    await page.click('#openDeleteAccountModalBtn');
    await expect(page.locator('#deleteAccountModal')).toHaveClass(/active/);
    await page.fill('#deleteAccountPassword', 'TotallyWrongPassword9');
    await page.click('#confirmDeleteAccountBtn');

    await expect(page.locator('#deleteAccountStatusMsg')).toContainText(/incorrect password/i);
    await expect(page.locator('#deleteAccountModal')).toHaveClass(/active/);
    await expect(page.locator('#app')).toBeVisible();
  });

  test('the correct password deletes the account, purges local data, and returns to the login screen', async ({
    page,
  }) => {
    const { email } = await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.click('#addNewCategoryBtn');
    await page.fill('#categoryEditName', 'Soon To Be Deleted');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Soon To Be Deleted');

    await page.click('#openDeleteAccountModalBtn');
    await page.fill('#deleteAccountPassword', 'CorrectHorseBattery9');
    await page.click('#confirmDeleteAccountBtn');

    await expect(page.locator('#loginScreen')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#app')).toBeHidden();

    const tokenAfter = await page.evaluate(() => localStorage.getItem('dayflow_token'));
    expect(tokenAfter).toBeNull();

    // logging back in with the same credentials must fail — the account is truly gone
    await page.fill('#landingLoginEmail', email);
    await page.fill('#landingLoginPassword', 'CorrectHorseBattery9');
    await page.locator('#landingLoginPassword').press('Enter');
    await expect(page.locator('#landingLoginErrorMsg')).toBeVisible();
    await expect(page.locator('#app')).toBeHidden();
  });

  test('cancelling the modal keeps the account intact', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.click('#openDeleteAccountModalBtn');
    await expect(page.locator('#deleteAccountModal')).toHaveClass(/active/);
    await page.click('#cancelDeleteAccountBtn');
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('#settingsCategoriesList')).toBeVisible();
  });
});

test.describe('legal pages (About / Terms / Privacy)', () => {
  test('from the landing page, clicking a legal link opens the in-app modal instead of navigating away', async ({
    page,
  }) => {
    await page.goto('/');
    await page.click('a.landing-legal-link[data-legal="privacy"]');
    await expect(page.locator('#legalModal')).toHaveClass(/active/);
    await expect(page.locator('#legalModalContent')).toContainText(/Zero Data Selling/i);
    // still on the landing page, not navigated to /privacy.html
    expect(page.url()).not.toContain('privacy.html');

    await page.click('#legalTabTerms');
    await expect(page.locator('#legalModalContent')).toContainText(/AS IS/i);
    await page.click('#legalTabAbout');
    await expect(page.locator('#legalModalContent')).toContainText(/30-minute time-boxing/i);
  });

  test('a standalone legal page switches tabs instantly client-side, without a page reload', async ({ page }) => {
    await page.goto('/terms.html');
    await expect(page.locator('#legalSectionTerms')).toBeVisible();
    await expect(page.locator('#legalSectionPrivacy')).toBeHidden();

    // Plant a marker that only survives if the next tab switch is NOT a real navigation/reload.
    await page.evaluate(() => {
      (window as any).__qaNoReloadMarker = true;
    });

    await page.click('.legal-tab-nav-btn[data-tab="Privacy"]');
    await expect(page.locator('#legalSectionPrivacy')).toBeVisible();
    await expect(page.locator('#legalSectionTerms')).toBeHidden();
    expect(page.url()).toContain('/privacy.html'); // URL updated via history.replaceState

    const markerSurvived = await page.evaluate(() => (window as any).__qaNoReloadMarker === true);
    expect(markerSurvived).toBe(true);
  });
});

// UPDATE 2026-11-03 (c4de0d9): fixed. `purgeAllUserData()` was removed from the suspended branch
// of app.js's `dayflow:session-expired` handler — suspension now clears only the token and
// in-memory STATE (the same cleanup the ordinary 401 branch already did), leaving every
// user-scoped localStorage key (including `dayflow_pending_categories_<userId>`) untouched.
// Confirmed live; converted from `test.fail()` to a normal test.
test.describe('Finding 48 (High, fixed): suspending an account preserves locally-pending, not-yet-synced data', () => {
  test('a category created offline survives suspension and is still there after re-enabling', async ({ page }) => {
    const { email } = await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1000);

    const userId = await page.evaluate(() => JSON.parse(localStorage.getItem('dayflow_user') || '{}').id);

    await page.route('**/api/categories', (route) => route.abort('failed'));
    await page.click('#addNewCategoryBtn');
    await page.fill('#categoryEditName', 'Offline Before Suspension');
    await page.click('#saveCategoryModalBtn');
    await expect(page.locator('#settingsCategoriesList')).toContainText('Offline Before Suspension');
    await page.unroute('**/api/categories');

    const pendingBefore = await page.evaluate((uid) => localStorage.getItem(`dayflow_pending_categories_${uid}`), userId);
    expect(pendingBefore).toBeTruthy();

    runAdminCli(['disable', email]);
    await page.reload();
    await page.waitForTimeout(1500);

    // Suspension is documented and described by the admin CLI itself as reversible ("enable:
    // Reactivate a suspended user account") — it must not destroy data that was never synced to
    // the server, the same way disabling notifications or going offline doesn't.
    const pendingAfter = await page.evaluate((uid) => localStorage.getItem(`dayflow_pending_categories_${uid}`), userId);
    expect(pendingAfter).toBe(pendingBefore);

    runAdminCli(['enable', email]);
    await page.goto('/');
    await page.fill('#landingLoginEmail', email);
    await page.fill('#landingLoginPassword', 'CorrectHorseBattery9');
    await page.locator('#landingLoginPassword').press('Enter');
    await page.waitForSelector('#app:not([style*="display: none"])');
    await openSettings(page);
    await page.waitForTimeout(1500);

    await expect(page.locator('#settingsCategoriesList')).toContainText('Offline Before Suspension');
  });
});
