import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-23 for commit 5298d9e ("feat(ui): implement responsive design system for mobile,
 * tablet, and desktop"); updated 2026-09-24 for the dev team's fix commit 5db4afe. Covers three
 * breakpoints (<=1023px, <=767px, <=480px), a mobile bottom navigation bar (`#mobileBottomNav`,
 * `.mobile-nav-btn`), an icon-only header mode on tablet, a mobile "bottom sheet" modal pattern,
 * a quick-day-jump bar for the mobile/tablet schedule grid, and scrollable note-sheet tabs.
 * playwright.config.ts's default viewport (~1280x720, Desktop Chrome) sits above every breakpoint
 * tested here except the reopened one below, so these are dedicated per-viewport tests via
 * `test.use({ viewport })`.
 *
 * UPDATE 2026-09-24 (5db4afe): the originally-reported tablet overflow (Finding 29, 768-900px) is
 * FIXED — verified with a continuous width sweep (320-1440px, 8px steps), not just the three spot
 * widths from the original report. That sweep also found the SAME defect class recurring in a
 * width range nobody had reason to test before this bug existed: 1024px-~1227px (just above the
 * new `<=1023px` breakpoint, where the header reverts to full-text nav + full-text actions, and
 * that full layout doesn't actually fit until ~1228px). This is Finding 29 **reopened**, not a new
 * finding — same mechanism (header content wider than its own box, `body`/`html` both
 * `overflow-x: hidden` so there's no scrollbar to reach it), just relocated. It's arguably worse
 * now: `html` itself is newly `overflow-x: hidden` (previously only `body` was, and `html`'s
 * default `overflow-x: visible` was the one thing that let a real wheel-scroll gesture move
 * `document.scrollingElement.scrollLeft` at all, even though that didn't help either since the
 * sticky header's own box doesn't track page scroll) — so this range isn't even theoretically
 * scroll-reachable via any input method. The sweep also turned up one much smaller residual: at
 * the narrowest realistic phone width (320px, iPhone SE-class), the header's rightmost action
 * button clips by ~10px. Both are `test.fail` markers below. Demo mode (Finding 30) and the
 * cache-busting/version-badge findings (31, 32) are confirmed fixed — see the 2026-09-24 report.
 */

test.describe('mobile bottom navigation (<=767px)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('mobile bottom nav is visible and the desktop top nav is hidden', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#mobileBottomNav')).toBeVisible();
    await expect(page.locator('.app-header .view-nav')).toBeHidden();
  });

  test('tapping each mobile nav button switches the active view on both the button and the panel', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    for (const view of ['habits', 'analytics', 'notes', 'settings', 'grid']) {
      await page.click(`.mobile-nav-btn[data-view="${view}"]`);
      await expect(page.locator(`.mobile-nav-btn[data-view="${view}"]`)).toHaveClass(/active/);
      await expect(page.locator(`#view-${view}`)).toHaveClass(/active/);
    }
  });

  test('the task modal opens as a bottom sheet, not a centered dialog', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const workCell = page.locator('td.slot-cell').first();
    await workCell.dblclick();
    await expect(page.locator('#taskModal')).toHaveClass(/active/);

    // Confirmed against styles.css's `@media (max-width: 767px)` block: the bottom-sheet pattern
    // flattens the bottom corners (`border-radius: 20px 20px 0 0 !important`); a centered desktop
    // dialog uses `var(--radius-lg)` (16px) on all four corners. Assert on the CSS the app actually
    // toggles, not on position/visibility, per this suite's established modal-testing convention.
    const card = page.locator('.modal-overlay.active .modal-card');
    await expect(card).toHaveCSS('border-top-left-radius', '20px');
    await expect(card).toHaveCSS('border-bottom-left-radius', '0px');
  });

  test('FIXED (was cut off): the Add Sheet button and the markdown toolbar are fully reachable in Notes', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.click('.mobile-nav-btn[data-view="notes"]');

    const addSheetBox = await page.locator('#addNoteSheetBtn').boundingBox();
    expect(addSheetBox).not.toBeNull();
    expect(addSheetBox!.x + addSheetBox!.width).toBeLessThanOrEqual(375);

    const toolbarBox = await page.locator('.notes-markdown-toolbar').boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(375);

    // The filter pill row (All/High/Medium/Low/Pending/Done) used to be cut off with no wrap.
    const filterBar = page.locator('.todo-filter-bar');
    await expect(filterBar).toHaveCSS('flex-wrap', 'wrap');
  });
});

test.describe('desktop navigation (>=1024px)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('mobile bottom nav is hidden, desktop top nav is visible with text labels', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#mobileBottomNav')).toBeHidden();
    await expect(page.locator('.app-header .view-nav')).toBeVisible();
    await expect(page.locator('#logoutBtn .btn-label')).toBeVisible();
  });

  test('the task modal opens as a centered dialog, not a bottom sheet', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('#nextWeekBtn');
    const workCell = page.locator('td.slot-cell').first();
    await workCell.dblclick();
    const card = page.locator('.modal-overlay.active .modal-card');
    await expect(card).not.toHaveCSS('border-bottom-left-radius', '0px');
  });
});

test.describe('tablet breakpoint (768px-1023px)', () => {
  test.use({ viewport: { width: 900, height: 1000 } });

  test('header action buttons AND the desktop nav both collapse to icon-only (text labels hidden)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#logoutBtn .btn-label')).toBeHidden();
    // Finding 29's original root cause: only the action buttons went icon-only here, while
    // .view-nav kept full text, so the two together didn't fit. The fix (5db4afe) makes the nav
    // buttons' own text collapse too — assert on that directly, not just that .view-nav is visible.
    await expect(page.locator('.nav-btn[data-view="grid"] .nav-btn-text')).toBeHidden();
    await expect(page.locator('.app-header .view-nav')).toBeVisible();
    await expect(page.locator('#mobileBottomNav')).toBeHidden();
  });

  test('FIXED (was Finding 29): header content fits the viewport, all action buttons reachable', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

    const importBox = await page.locator('#importBtn').boundingBox();
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(900);
  });

  test('the quick-day-jump bar is shown above the schedule grid in Week view', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#gridHorizontalScrollNav')).toBeVisible();
    await expect(page.locator('.grid-day-pill')).toHaveCount(7);
  });
});

test.describe('KNOWN DEFECT (Finding 29, reopened): small-desktop/laptop widths 1024px-~1227px', () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test('header content overflows again just above the tablet breakpoint, with no way to reach it', async ({
    page,
  }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

    const importBox = await page.locator('#importBtn').boundingBox();
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(1100);
  });
});

test.describe('KNOWN DEFECT (minor): narrowest real phone width (320px)', () => {
  test.use({ viewport: { width: 320, height: 812 } });

  test('the rightmost header action button clips by a few pixels', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    const importBox = await page.locator('#importBtn').boundingBox();
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(320);
  });
});

test.describe('no viewport width should hide a header control (regression guard)', () => {
  // Sweeps the ranges already confirmed clean, deliberately excluding the two known-defect windows
  // above (1016-1232px and 316-332px) so this stays a normal, green regression guard for
  // everywhere else — a gap opening up anywhere in these ranges is a genuine new regression.
  const widths = [340, 400, 480, 560, 640, 720, 800, 880, 960, 1016, 1240, 1280, 1360, 1440];

  test('header never overflows its own viewport across a wide sweep of widths', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const violations: string[] = [];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      if (overflow) violations.push(`width=${w}`);
    }
    expect(violations, `overflow found at: ${violations.join(', ')}`).toEqual([]);
  });
});

test.describe('demo mode', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('FIXED (was Finding 30): ?demo=true shows and retains the app shell without a real account', async ({
    page,
  }) => {
    const unauthorized: string[] = [];
    page.on('response', (res) => {
      if (res.status() === 401) unauthorized.push(res.url());
    });

    await page.goto('/?demo=true');
    await page.waitForTimeout(1000);
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('#loginScreen')).toBeHidden();

    // The original bug was a ~1s delayed teardown triggered by the demo session's own first API
    // call 401-ing — assert it stays up, not just that it's up immediately after navigation.
    await page.waitForTimeout(2000);
    await expect(page.locator('#app')).toBeVisible();
    expect(unauthorized).toEqual([]);
  });
});
