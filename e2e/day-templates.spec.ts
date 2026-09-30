import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-30 for commit 6594984 ("feat(templates): add reusable day templates with least
 * priority rule and 30-min slot alignment"). This coverage was missing at the time the feature was
 * first reviewed this round — the "Least Priority Rule" verification and the delete-confirmation
 * check were both done live but only in throwaway scripts, never captured as a permanent regression
 * test. Added retroactively after being asked directly whether delete-template matched the app's
 * theme.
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
 */
test.describe('KNOWN DEFECT (Finding 42, Low): deleting a day template uses a native browser dialog, not the app theme', () => {
  test('delete does not fall back to a native confirm() dialog', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    await openSettings(page);

    let nativeDialogFired = false;
    page.on('dialog', async (dialog) => {
      nativeDialogFired = true;
      await dialog.dismiss();
    });

    await page.locator('.delete-day-template-btn').first().click();
    await page.waitForTimeout(300);
    expect(nativeDialogFired).toBe(false);
  });
});
