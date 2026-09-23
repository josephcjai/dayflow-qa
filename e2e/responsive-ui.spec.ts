import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-23 for commit 5298d9e ("feat(ui): implement responsive design system for mobile,
 * tablet, and desktop"); updated 2026-09-24 for fix commits 5db4afe and 06b91a1. Covers three
 * original breakpoints (<=1023px, <=767px, <=480px) plus two more added in 06b91a1 (<=1279px,
 * <=1140px, <=360px), a mobile bottom navigation bar, an icon-only header mode on tablet, a mobile
 * "bottom sheet" modal pattern, a quick-day-jump bar for the mobile/tablet schedule grid, and
 * scrollable note-sheet tabs. playwright.config.ts's default viewport (~1280x720, Desktop Chrome)
 * sits above every breakpoint here, so these are dedicated per-viewport tests via
 * `test.use({ viewport })`.
 *
 * UPDATE 2026-09-24 (06b91a1): Finding 29's relocated overflow (1024-~1227px) and Finding 33
 * (320px clipping) are BOTH now fixed — re-verified with a full FINE-grained sweep (316-1440px,
 * 4px steps, not the original round's 8px) specifically covering the two new breakpoint edges
 * (1140/1141px, 1279/1280px) the dev team's own spot-checks skipped, since that's exactly where
 * this bug has hidden twice before. Zero overflow anywhere in that sweep. (One correction to our
 * own work: an earlier same-day run of this sweep with only a 40ms settle time per step flagged
 * 316px and 320px as still broken — re-verified in isolation with longer waits and confirmed that
 * was a testing artifact of resizing too fast for a CSS transition to settle, not a real defect;
 * recorded here rather than silently discarded, per this project's practice of not quietly
 * patching over its own mistakes.)
 *
 * New this round — Finding 34: the demo-mode content seeding added in 06b91a1
 * (`ensureSampleDataForCurrentWeek`, `state.js`) uses the wrong field names for 3 of its 4
 * seeded content types, so they render incorrectly despite the app now genuinely staying up
 * (Finding 30 is otherwise still fine): schedule slots always show the generic "30m | 0m"
 * duration instead of the seeded values (seed sets `plannedDuration`/`actualDuration`; the
 * renderer reads `planned`/`actual`), habit log rows literally render "+undefined pts" and a "—"
 * timestamp (seed sets `category`/`targetDays`/`history`; the renderer reads `pts`/`time`), and
 * the seeded journal note content never reaches the editor at all (confirmed via localStorage:
 * `contentLen: 0`). Only the seeded todos render correctly, because that seed shape happens to
 * match `ApiClient.addTodo`'s real response shape. Three `test.fail` markers below.
 *
 * Also new this round — Finding 35 (High), and the most broadly-impactful defect in this entire
 * engagement so far: 06b91a1 added unconditional (not inside any `@media` query) `flex-shrink`/
 * `min-width` rules — `.view-nav { flex-shrink: 1; min-width: 0; }` alongside `.brand`/
 * `.header-actions { flex-shrink: 0; }` — meant to help the >=1280px desktop header shrink
 * gracefully. Instead, since `.nav-btn` children have no shrink/wrap handling of their own,
 * `.view-nav` gets squeezed below its own content's natural width while `.header-actions` refuses
 * to give up any space, so the nav buttons overflow their own container and visually spill under
 * `.header-actions` — specifically covering the Settings button, whose click target is then
 * intercepted by `#userBadge`. This reproduces at **1280px-~1330px**, which is not an edge case:
 * it's Playwright's own `devices['Desktop Chrome']` default AND one of the most common real
 * desktop/laptop widths. It's also display-name-length-dependent — a short name can coincidentally
 * leave the button's clickable center point uncovered even though its edge overlaps, while a
 * normal-length name (this suite's own fixture default, 'QA E2E User') does not. This is exactly
 * why `change-password.spec.ts` (no custom viewport, so it runs at this exact default) started
 * failing on its very first click during this round's regression run — a real, user-facing
 * navigation break, not a test artifact. Two `test.fail` markers below.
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

test.describe('KNOWN DEFECT (Finding 35, High): nav buttons overlap the user badge at 1280-1330px', () => {
  // 1280x720 is Playwright's own `devices['Desktop Chrome']` default AND one of the most common
  // real-world laptop/browser widths — this is not an edge case, it's the single most likely
  // desktop width a real user or an untouched e2e test will actually run at.
  test.use({ viewport: { width: 1280, height: 720 } });

  test('the Settings nav button is not visually covered by the user badge, and is clickable', async ({
    page,
  }) => {
    test.fail();
    // registerAndLoginViaUI uses displayName 'QA E2E User' (11 chars) — long enough to trigger
    // this; a very short name can coincidentally avoid it because the overlap only covers the
    // right portion of the button, not its clickable center point. Confirmed live: a 5-character
    // name left the center clickable, but the fixture's real 11-character name does not.
    await registerAndLoginViaUI(page);
    const settingsBox = await page.locator('.nav-btn[data-view="settings"]').boundingBox();
    const badgeBox = await page.locator('#userBadge').boundingBox();
    const overlaps =
      settingsBox && badgeBox && settingsBox.x + settingsBox.width > badgeBox.x;
    expect(overlaps, 'Settings button visually overlaps #userBadge').toBe(false);

    // The geometry check above is what actually explains the failure; this is the same failure a
    // real user hits, reproduced the same way the original regression was caught (change-password.spec.ts,
    // which runs at this exact default viewport and clicks this exact button).
    await page.click('.nav-btn[data-view="settings"]', { timeout: 5000 });
  });

  test('no two header children overlap, at any width from 1280px to 1349px', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    const violations: string[] = [];
    for (let w = 1280; w <= 1349; w += 5) {
      await page.setViewportSize({ width: w, height: 720 });
      await page.waitForTimeout(60);
      const overlap = await page.evaluate(() => {
        const nav = document.querySelector('.nav-btn[data-view="settings"]')?.getBoundingClientRect();
        const actions = document.querySelector('.header-actions')?.getBoundingClientRect();
        return !!(nav && actions && nav.right > actions.x);
      });
      if (overlap) violations.push(`width=${w}`);
    }
    expect(violations, `overlap found at: ${violations.join(', ')}`).toEqual([]);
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

test.describe('FIXED (was Finding 29, reopened): small-desktop/laptop widths 1024px-~1227px', () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test('header content fits the viewport, including at the two new breakpoint edges', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

    const importBox = await page.locator('#importBtn').boundingBox();
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(1100);

    // The two new breakpoints (06b91a1) are exactly where a gap has hidden twice before —
    // check both edges explicitly, not just the middle of the range.
    for (const w of [1140, 1141, 1279, 1280]) {
      await page.setViewportSize({ width: w, height: 800 });
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(ov, `overflow at width=${w}`).toBe(false);
    }
  });
});

test.describe('FIXED (was Finding 33): narrowest real phone width (320px)', () => {
  test.use({ viewport: { width: 320, height: 812 } });

  test('every header control fits within the viewport', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const importBox = await page.locator('#importBtn').boundingBox();
    expect(importBox && importBox.x + importBox.width).toBeLessThanOrEqual(320);
  });
});

test.describe('no viewport width should hide a header control (regression guard)', () => {
  // No known-bad windows remain as of 06b91a1 — this sweeps the full realistic range, unlike the
  // exclusion-based version this test used while Finding 29/33 were still open. A gap reopening
  // anywhere here, at any width, is a genuine new regression.
  const widths = [
    316, 320, 340, 400, 480, 560, 640, 720, 767, 768, 800, 880, 900, 960, 1016, 1023, 1024, 1100,
    1140, 1141, 1200, 1240, 1279, 1280, 1360, 1440,
  ];

  test('header never overflows its own viewport across a wide sweep of widths', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const violations: string[] = [];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(60); // let any CSS transition on resize settle before measuring
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      if (overflow) violations.push(`width=${w}`);
    }
    expect(violations, `overflow found at: ${violations.join(', ')}`).toEqual([]);
  });
});

test.describe('KNOWN DEFECT (Finding 34): demo-mode seeded content renders incorrectly', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('seeded schedule slots show their real duration, not the generic default', async ({ page }) => {
    test.fail();
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    // Seed sets a 60-minute Sprint Planning slot; the renderer reads `planned`/`actual`, not the
    // seed's `plannedDuration`/`actualDuration`, so every seeded slot shows "30m | 0m" instead.
    const slot = page.locator('td.slot-cell:has-text("Sprint Planning")').first();
    await expect(slot).toContainText('60m');
  });

  test('seeded habit log entries show their real points and time, not "undefined"', async ({ page }) => {
    test.fail();
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    await page.click('.nav-btn[data-view="habits"]');
    await page.waitForTimeout(400);
    const row = page.locator('tr', { hasText: 'Morning Focus & Planning' }).first();
    await expect(row).not.toContainText('undefined');
    await expect(row.locator('td').first()).not.toHaveText('—');
  });

  test('the seeded journal note content appears in the editor', async ({ page }) => {
    test.fail();
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    await page.click('.nav-btn[data-view="notes"]');
    await page.waitForTimeout(400);
    const editor = page.locator('#weeklyNotesTextarea');
    await expect(editor).not.toHaveValue('');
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
