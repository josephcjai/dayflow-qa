import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-23 for commit 5298d9e ("feat(ui): implement responsive design system for mobile,
 * tablet, and desktop"). This introduces three breakpoints (<=1023px, <=767px, <=480px), a mobile
 * bottom navigation bar (`#mobileBottomNav`, `.mobile-nav-btn`), an icon-only header mode on
 * tablet, and a mobile "bottom sheet" modal pattern. playwright.config.ts's default viewport
 * (~1280x720, Desktop Chrome) sits above all three breakpoints, so every pre-existing e2e spec is
 * blind to this change — these are new, dedicated per-viewport tests via `test.use({ viewport })`.
 *
 * The two `test.fail` markers below are known, confirmed defects — see the 2026-09-23 UI-revamp
 * report for the full repro and evidence:
 * - Header action buttons (Export/Import/Logout) and the notification bell overflow the viewport
 *   with no way for a real user to reach them, across almost the entire "tablet" range this very
 *   commit claims to support (confirmed at 768/820/900px; fine again at 910px+ and, separately, at
 *   767px and below once the desktop nav is hidden). Confirmed via
 *   `document.documentElement.scrollWidth` exceeding `clientWidth` (901 vs 820 at 820px width), the
 *   overflowing button's own bounding box lying entirely past the viewport's right edge, and that
 *   neither a real mouse-wheel horizontal scroll nor Playwright's auto-scroll-before-click brings it
 *   back into the header's own box (`.app-header` is `position: sticky`, and its own width is
 *   correctly capped to the viewport — only its overflowing children bleed out past it, and
 *   scrolling the page does not move them, since sticky only pins vertically).
 * - The new `?demo=true` / `#demo` instant-preview mode sets a fake token, but its own first data
 *   fetch 401s (the server correctly rejects the fake token), which fires the app's pre-existing
 *   global `dayflow:session-expired` handler and immediately wipes the very session demo mode just
 *   created — so demo mode never actually shows the app; it flashes straight back to the login
 *   screen. Root cause spans `apiClient.js`'s `checkUnauthorized` and `app.js`'s session-expired
 *   listener, both unchanged by and unaware of this commit's new demo-mode code path.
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

  test('header action buttons collapse to icon-only (text labels hidden)', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#logoutBtn .btn-label')).toBeHidden();
    await expect(page.locator('.app-header .view-nav')).toBeVisible();
    await expect(page.locator('#mobileBottomNav')).toBeHidden();
  });

  test('KNOWN DEFECT: header content overflows the viewport with no way to reach the overflowed buttons', async ({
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
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(900);
  });
});

test.describe('demo mode', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('KNOWN DEFECT: ?demo=true should show and retain the app shell without a real account', async ({
    page,
  }) => {
    test.fail();
    await page.goto('/?demo=true');
    await page.waitForTimeout(1000);
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('#loginScreen')).toBeHidden();
  });
});
