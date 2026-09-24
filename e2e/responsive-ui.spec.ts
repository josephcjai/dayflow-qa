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
 * UPDATE 2026-09-24 (f0605e3): Finding 35 (the nav/`#userBadge` overlap at 1280-1330px, described
 * below in its original form for context) is FIXED — `.view-nav` reverted to `flex-shrink: 0`, so
 * it can no longer be squeezed below its content's natural width. Confirmed live: "Expected to
 * fail, but passed" on both of its `test.fail` markers, now converted to normal tests, and the 4
 * previously-broken tests in `change-password.spec.ts` pass again too.
 *
 * But making `.view-nav` (and `.brand`, and `.header-actions`) ALL unconditionally
 * `flex-shrink: 0` — with `justify-content: space-between` and no wrapping — means the header's
 * total content must fit its mode's assumptions exactly, or the excess silently overflows
 * (`.app-header` has `overflow: visible` and is `position: sticky`, which for reasons not fully
 * root-caused on our end does NOT inflate `document.documentElement.scrollWidth` the way the
 * original Finding 29 did — this is why the existing "does the page overflow" sweep did not catch
 * it, and why the check below now measures each button's own bounding box directly instead). This
 * is Finding 36 (High), found this round: at **1141px-~1311px** and **1351px-~1505px** —
 * immediately above the `<=1140px` nav-compaction breakpoint and the `<=1350px` action-compaction
 * breakpoint, respectively — one side of the header keeps its compact/icon-only width while the
 * other suddenly needs its full-text width, and the combined total exceeds the viewport with
 * nothing able to give way. `#exportBtn`/`#importBtn`/`#logoutBtn`/the notification bell render
 * far outside the viewport (confirmed via direct measurement: import's right edge sits at a FIXED
 * ~1312px regardless of viewport width across most of the first band, and ~1507px across most of
 * the second — the content simply doesn't move until the viewport is wide enough to contain it).
 * A much smaller, same-mechanism band also exists at 768px-~784px, right at the mobile/tablet
 * breakpoint edge. This is now the fourth time in this engagement that a header-overflow fix has
 * left a gap at an untested breakpoint edge; see the report for why we're recommending a
 * structural fix (wrap/truncate) over a fifth patched breakpoint. `test.fail` markers below for
 * both large bands and the small one.
 *
 * Original Finding 35 description, for context on the now-fixed tests below: 06b91a1 added
 * unconditional `flex-shrink: 1; min-width: 0;` to `.view-nav`, which let it get squeezed below
 * its own content's natural width while `.header-actions` (protected by `flex-shrink: 0`) gave up
 * no space, so the nav buttons overflowed their own container and visually spilled under
 * `.header-actions`, specifically covering the Settings button, whose click was then intercepted
 * by `#userBadge`. Display-name-length-dependent — this suite's fixture default ('QA E2E User', 11
 * chars) triggered it; a short name could coincidentally leave the button's center clickable.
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

test.describe('desktop navigation (>=1024px, action labels visible at >=1351px)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // UPDATE (f0605e3): Breakpoint 0 widened from <=1279px to <=1350px, so 1280px is now inside the
  // icon-only compact range for header ACTIONS (Export/Import/Logout) — this is an intentional
  // consequence of that widening, not a regression; this test's expectation was updated to match.
  // Nav-btn text (Schedule Grid/Habit Ledger/...) is unaffected — that's a separate, narrower
  // <=1140px breakpoint, so full nav text is still expected at 1280px.
  test('mobile bottom nav is hidden, desktop top nav visible with text; actions are icon-only', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#mobileBottomNav')).toBeHidden();
    await expect(page.locator('.app-header .view-nav')).toBeVisible();
    await expect(page.locator('.nav-btn[data-view="grid"] .nav-btn-text')).toBeVisible();
    await expect(page.locator('#logoutBtn .btn-label')).toBeHidden();
  });

  test('action labels reappear once the viewport clears the widened compact breakpoint (1360px)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 1600, height: 800 });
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

test.describe('FIXED (was Finding 35): nav no longer overlaps the user badge at 1280-1330px', () => {
  // 1280x720 is Playwright's own `devices['Desktop Chrome']` default AND one of the most common
  // real-world laptop/browser widths — this is not an edge case, it's the single most likely
  // desktop width a real user or an untouched e2e test will actually run at.
  test.use({ viewport: { width: 1280, height: 720 } });

  test('the Settings nav button is not visually covered by the user badge, and is clickable', async ({
    page,
  }) => {
    // registerAndLoginViaUI uses displayName 'QA E2E User' (11 chars) — the length that originally
    // triggered this (a short name could coincidentally leave the button's center clickable).
    await registerAndLoginViaUI(page);
    const settingsBox = await page.locator('.nav-btn[data-view="settings"]').boundingBox();
    const badgeBox = await page.locator('#userBadge').boundingBox();
    const overlaps =
      settingsBox && badgeBox && settingsBox.x + settingsBox.width > badgeBox.x;
    expect(overlaps, 'Settings button visually overlaps #userBadge').toBe(false);
    await page.click('.nav-btn[data-view="settings"]', { timeout: 5000 });
  });

  test('the Settings nav button does not overlap header-actions, at any width from 1280px to 1349px', async ({
    page,
  }) => {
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

test.describe('KNOWN DEFECT (Finding 36, High): header-actions render off-screen at 1141-1311px and 1351-1505px', () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  test('the notification bell, Export, Import, and Logout are all within the viewport at 1200px', async ({
    page,
  }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    for (const sel of ['#notificationBellBtn', '#exportBtn', '#importBtn', '#logoutBtn']) {
      const box = await page.locator(sel).boundingBox();
      expect(box && box.x + box.width, `${sel} right edge`).toBeLessThanOrEqual(1200);
    }
  });

  test('same defect recurs at 1400px, just above the wider action-compaction breakpoint', async ({ page }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 1400, height: 800 });
    const box = await page.locator('#importBtn').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(1400);
  });

  test('a small third instance recurs at 768-784px, right at the mobile/tablet breakpoint edge', async ({
    page,
  }) => {
    test.fail();
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 775, height: 800 });
    const box = await page.locator('#importBtn').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(775);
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

    // The <=1140px breakpoint edge is exactly where a gap has hidden before — check it explicitly.
    // (1141px and 1280px are NOT checked here: both are inside Finding 36's now-known-bad bands,
    // covered by their own dedicated test.fail checks above — a page-level scrollWidth check like
    // this one would misleadingly "pass" there, since Finding 36's overflow doesn't inflate
    // scrollWidth; see this file's header comment for why.)
    for (const w of [1140]) {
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
  // UPDATE (f0605e3): switched from a page-level `scrollWidth` check to per-button bounding-box
  // checks. Finding 36 proved scrollWidth is NOT a reliable signal for this class of bug — a
  // `position: sticky` header with `overflow: visible` can render content far outside the
  // viewport without ever inflating `document.documentElement.scrollWidth`. Bounding boxes on the
  // actual controls are what a real user's screen shows, so they're what this guard checks.
  //
  // Deliberately excludes Finding 36's two known-bad bands (1141-1311px, 1351-1505px) and the
  // small 768-784px band, each covered by their own dedicated test.fail above — a gap opening up
  // anywhere else in this sweep is a genuine NEW regression, not a re-detection of Finding 36.
  const widths = [
    316, 320, 340, 400, 480, 560, 640, 720, 760, 788, 800, 880, 900, 960, 1016, 1023, 1024, 1060,
    1100, 1140, 1320, 1340, 1350, 1510, 1520, 1600,
  ];
  const controls = ['#notificationBellBtn', '#exportBtn', '#importBtn', '#logoutBtn'];

  test('every header action control stays within the viewport across a wide sweep of widths', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    const violations: string[] = [];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(60); // let any CSS transition on resize settle before measuring
      for (const sel of controls) {
        const box = await page.locator(sel).boundingBox();
        if (box && box.x + box.width > w + 0.5) violations.push(`${sel}@width=${w}`);
      }
    }
    expect(violations, `offscreen controls found: ${violations.join(', ')}`).toEqual([]);
  });
});

test.describe('FIXED (was Finding 34): demo-mode seeded content renders correctly', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('seeded schedule slots show their real duration, not the generic default', async ({ page }) => {
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    // Seed now sets planned/actual (matching what grid.js reads) alongside plannedDuration/
    // actualDuration — every seeded slot shows its real duration instead of the "30m | 0m" default.
    const slot = page.locator('td.slot-cell:has-text("Sprint Planning")').first();
    await expect(slot).toContainText('60m');
  });

  test('seeded habit log entries show their real points and time, not "undefined"', async ({ page }) => {
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    await page.click('.nav-btn[data-view="habits"]');
    await page.waitForTimeout(400);
    const row = page.locator('tr', { hasText: 'Morning Focus & Planning' }).first();
    await expect(row).not.toContainText('undefined');
    await expect(row.locator('td').first()).not.toHaveText('—');
  });

  test('the seeded journal note content appears in the editor', async ({ page }) => {
    await page.goto('/?demo=true');
    await page.waitForTimeout(1200);
    await page.click('.nav-btn[data-view="notes"]');
    await page.waitForTimeout(400);
    const editor = page.locator('#weeklyNotesTextarea');
    await expect(editor).not.toHaveValue('');
  });
});

test.describe('FIXED (unprompted, not a filed finding): Month view fits mobile widths', () => {
  // Never a numbered finding — only a soft "also noticed" observation in the original report
  // (a partially-clipped Sunday column, with a partial-peek affordance). f0605e3 gives Month view
  // its own responsive layout; verify it now genuinely fits rather than merely being scrollable.
  test('all 7 day columns fit without needing to scroll, at 375px and 320px', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.click('.view-mode-btn[data-mode="month"]');
    for (const w of [375, 320]) {
      await page.setViewportSize({ width: w, height: 812 });
      await page.waitForTimeout(100);
      const info = await page.locator('#monthViewContainer').evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(info.scrollWidth, `width=${w}`).toBeLessThanOrEqual(info.clientWidth);
    }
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
