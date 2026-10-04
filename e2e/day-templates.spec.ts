import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-30 for commit 6594984 ("feat(templates): add reusable day templates with least
 * priority rule and 30-min slot alignment"). This coverage was missing at the time the feature was
 * first reviewed this round — the "Least Priority Rule" verification and the delete-confirmation
 * check were both done live but only in throwaway scripts, never captured as a permanent regression
 * test. Added retroactively after being asked directly whether delete-template matched the app's
 * theme.
 *
 * UPDATE 2026-09-30 (`d4fd8ef`): dev shipped a same-day fix for Finding 42 (see below) plus a bonus
 * fix to the empty-template-name validation that used the identical native-`alert()` anti-pattern.
 */

async function openSettings(page: import('@playwright/test').Page) {
  await page.click('.nav-btn[data-view="settings"]');
  await page.waitForSelector('#settingsDayTemplatesList');
}

test.describe('day templates — apply respects the Least Priority Rule', () => {
  test('applying a template fills empty slots but never overwrites a slot that already has a task', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');

    const dateStr = await page.locator('.day-template-action-btn').first().getAttribute('data-date');
    if (!dateStr) throw new Error('could not read a day-template-action-btn data-date');

    // Occupy the 09:00 slot before applying — this is the slot the seeded "Productive Workday"
    // template would otherwise fill with "Morning Standup & Priorities".
    const occupiedCell = page.locator(`td.slot-cell[data-slot-key="${dateStr}_09:00"]`);
    await occupiedCell.dblclick();
    await page.fill('#plannedTaskInput', 'My Pre-Existing Task');
    await page.fill('#actualTaskInput', 'My Pre-Existing Task');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);

    // Open "Apply Template" for this day and confirm the preview reflects the rule before applying.
    await page.locator(`.day-template-action-btn[data-date="${dateStr}"]`).click();
    await expect(page.locator('#applyDayTemplateModal')).toHaveClass(/active/);
    await page.selectOption('#applyDayTemplateSelect', 'tmpl_workday');
    await expect(page.locator('#applyDayTemplatePreviewList')).toContainText('Kept (Occupied)');
    await expect(page.locator('#applyDayTemplatePreviewList')).toContainText('Will Apply');

    await page.click('#confirmApplyDayTemplateBtn');
    await expect(page.locator('#applyDayTemplateModal')).not.toHaveClass(/active/);

    // The pre-existing task must survive untouched...
    await expect(occupiedCell).toContainText('My Pre-Existing Task');
    await expect(occupiedCell).not.toContainText('Morning Standup');
    // ...while a genuinely empty slot from the template (09:30) is now filled.
    await expect(page.locator(`td.slot-cell[data-slot-key="${dateStr}_09:30"]`)).toContainText(
      'Deep Work: Core Priorities',
    );
  });
});

/**
 * KNOWN DEFECT (Finding 42, Low) — deleting a day template from Settings uses the browser's native
 * `window.confirm()` (`src/js/settings.js`, the `.delete-day-template-btn` click handler) instead of
 * the app's own themed confirmation modal. Every other delete action in the app (delete preset
 * action, delete habit log entry, delete note sheet, delete priority goal) uses a themed modal with
 * a warning icon and "Keep X" / "Yes, Delete X" buttons that match the app's dark theme. The native
 * dialog is unstyled by the browser, breaks that consistency, and is the one delete confirmation in
 * the app that looks nothing like the rest of it.
 *
 * Confirmed live via Playwright's `page.on('dialog', ...)`, which fires ONLY for native
 * alert/confirm/prompt dialogs and never for an in-page HTML/CSS modal — it fired here.
 *
 * `test.fail()` asserts the CORRECT behaviour (no native dialog; a themed modal instead) and will
 * flip loudly once fixed.
 *
 * UPDATE 2026-09-30 (`d4fd8ef`): Finding 42 fixed — `.delete-day-template-btn` now opens a new
 * `#deleteDayTemplateConfirmModal`, styled identically to the app's other four delete-confirmation
 * modals ("Keep Template" / "Yes, Delete Template", same `.modal-card-confirm` markup). Confirmed
 * live (no `dialog` event fires; the themed modal appears instead) and converted to a normal test
 * below, extended to also exercise Cancel (keeps the template) and Confirm (deletes it).
 */
test.describe('FIXED (was Finding 42, Low): deleting a day template uses the app’s themed modal', () => {
  test('delete opens the themed confirm modal, not a native dialog; Cancel keeps it, Confirm deletes it (Finding 42, fixed)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    let nativeDialogFired = false;
    page.on('dialog', async (dialog) => {
      nativeDialogFired = true;
      await dialog.dismiss();
    });

    const firstTemplateName = await page
      .locator('#settingsDayTemplatesList .delete-day-template-btn')
      .first()
      .getAttribute('data-template-id');
    if (!firstTemplateName) throw new Error('no day template found to delete');

    await page.locator('.delete-day-template-btn').first().click();
    await expect(page.locator('#deleteDayTemplateConfirmModal')).toHaveClass(/active/);
    expect(nativeDialogFired).toBe(false);

    // Cancel must keep the template.
    await page.click('#cancelDeleteDayTemplateBtn');
    await expect(page.locator('#deleteDayTemplateConfirmModal')).not.toHaveClass(/active/);
    await expect(
      page.locator(`.delete-day-template-btn[data-template-id="${firstTemplateName}"]`),
    ).toBeVisible();

    // Confirm must actually delete it, with a toast (not another native dialog).
    await page.locator(`.delete-day-template-btn[data-template-id="${firstTemplateName}"]`).click();
    await page.click('#confirmDeleteDayTemplateBtn');
    await expect(page.locator('#deleteDayTemplateConfirmModal')).not.toHaveClass(/active/);
    await expect(
      page.locator(`.delete-day-template-btn[data-template-id="${firstTemplateName}"]`),
    ).toHaveCount(0);
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText('Deleted template');
    expect(nativeDialogFired).toBe(false);
  });
});

/**
 * UPDATE 2026-09-30 (`d4fd8ef`), a bonus fix noticed in the same commit while re-testing Finding 42:
 * saving a new template with an empty name previously used `alert(...)` (the same native-dialog
 * anti-pattern as Finding 42); it now shows a themed error toast instead. Not a separately filed
 * finding — same commit, same pattern, worth a permanent regression check now that it's fixed.
 */
test.describe('day templates — validation', () => {
  test('saving a new template with an empty name shows a toast, not a native alert', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);

    let nativeDialogFired = false;
    page.on('dialog', async (dialog) => {
      nativeDialogFired = true;
      await dialog.dismiss();
    });

    await page.click('#createDayTemplateBtn');
    await expect(page.locator('#dayTemplateEditModal')).toHaveClass(/active/);
    await page.click('#saveDayTemplateConfirmBtn'); // name left empty
    await expect(page.locator('.toast, [class*="toast"]').last()).toContainText(
      'Please enter a template name',
    );
    expect(nativeDialogFired).toBe(false);
  });
});

/**
 * Added 2026-10-04 for commit 0b76ab3 ("feat(grid,templates): add multi-slot selection, bulk
 * actions, and day template cloud persistence"). Day templates moved from localStorage-only to a
 * real PostgreSQL-backed REST API (see api/16-day-templates.spec.ts for the API contract itself).
 * `syncDayTemplatesFromApi()` (`settings.js`) runs on every login and has two branches: if the
 * server has zero templates for this user, it migrates everything local up (seeding the account);
 * otherwise it fetches the server's list, uploads any LOCAL-ONLY template not yet known to the
 * server by id, and then **unconditionally replaces local state with that merged server list**.
 *
 * Original defect (Finding 44): that unconditional replace protected a brand-new local template (its
 * id isn't on the server yet, so the merge step uploads and keeps it) but not an EDIT or DELETE of an
 * already-synced template, because the server's id was already known. Fixed in `cbb27fd` by the
 * pending-templates queue described above the tests below. The create-during-outage case stays as a
 * regression check, since it's the one path that already worked.
 */
/** Reads the authenticated user's templates straight from the API, bypassing the browser's local copy. */
async function serverTemplateNames(page: import('@playwright/test').Page): Promise<string[]> {
  const token = await page.evaluate(() => localStorage.getItem('dayflow_token'));
  const res = await page.request.get('/api/templates', { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json();
  return body.templates.map((t: { name: string }) => t.name);
}

/**
 * Finding 44 (High) — FIXED in `cbb27fd`. Previously an edit or delete of an already-synced template
 * made during a server outage was silently undone on the next reload. `settings.js` now records
 * unconfirmed saves and deletes in a `dayflow_pending_templates_<user>` queue; `syncDayTemplatesFromApi()`
 * re-applies pending edits over the stale server copy, keeps pending deletes out of the server list,
 * and retries both against the server. Converted from `test.fail()` to normal tests. Each one also
 * checks the SERVER, not just the local UI, since a fix that only updates localStorage would still
 * leave the cloud out of date.
 */
test.describe('FIXED (was Finding 44, High): editing or deleting an existing template during an outage survives reload and reaches the cloud', () => {
  test('renaming an existing template during an outage survives a reload and is pushed to the server once it recovers', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200); // let the first-login migration finish before the outage

    await page.route('**/api/templates', (route) => route.abort('failed'));
    await page.locator('.edit-day-template-btn').first().click();
    await expect(page.locator('#dayTemplateEditModal')).toHaveClass(/active/);
    await page.fill('#dayTemplateEditName', 'Renamed During Outage');
    await page.click('#saveDayTemplateConfirmBtn');
    await expect(page.locator('#settingsDayTemplatesList')).toContainText('Renamed During Outage');

    await page.unroute('**/api/templates');
    await page.reload();
    await openSettings(page);
    await expect(page.locator('#settingsDayTemplatesList')).toContainText('Renamed During Outage');

    await expect.poll(() => serverTemplateNames(page), { timeout: 10_000 }).toContain('Renamed During Outage');
  });

  test('deleting an existing template during an outage stays deleted after reload and is removed from the server once it recovers', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200);

    // The seeded "Productive Workday" default is first in the list after a fresh migration.
    await page.route('**/api/templates/**', (route) => route.abort('failed'));
    await page.locator('.delete-day-template-btn').first().click();
    await page.click('#confirmDeleteDayTemplateBtn');
    await expect(page.locator('#settingsDayTemplatesList')).not.toContainText('Productive Workday');

    await page.unroute('**/api/templates/**');
    await page.reload();
    await openSettings(page);
    await expect(page.locator('#settingsDayTemplatesList')).not.toContainText('Productive Workday');

    await expect
      .poll(() => serverTemplateNames(page), { timeout: 10_000 })
      .not.toContain('Productive Workday');
  });
});

test.describe('day templates — cloud persistence', () => {
  test('a newly-created template survives a reload even if its very first save raced an outage (the upload-by-id merge retries it)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await openSettings(page);
    await page.waitForTimeout(1200); // let the first-login migration finish, so the two defaults are already server-side

    await page.route('**/api/templates', (route) => route.abort('failed'));
    await page.click('#createDayTemplateBtn');
    await page.fill('#dayTemplateEditName', 'Created During Outage');
    await page.click('#saveDayTemplateConfirmBtn');
    await expect(page.locator('#settingsDayTemplatesList')).toContainText('Created During Outage');

    await page.unroute('**/api/templates');
    await page.reload();
    await openSettings(page);
    await page.waitForTimeout(1200);

    await expect(page.locator('#settingsDayTemplatesList')).toContainText('Created During Outage');
  });
});
