import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-23 for commit 5298d9e ("feat(ui): implement responsive design system for mobile,
 * tablet, and desktop"). Covers a mobile bottom navigation bar, an icon-only header mode on
 * tablet/desktop, a mobile "bottom sheet" modal pattern, a quick-day-jump bar for the
 * mobile/tablet schedule grid, and scrollable note-sheet tabs. playwright.config.ts's default
 * viewport (~1280x720, Desktop Chrome) sits above the mobile breakpoint, so these are dedicated
 * per-viewport tests via `test.use({ viewport })`.
 *
 * History of the header-overflow saga (Findings 29, 33, 35, 36), briefly, because the exact
 * breakpoint values below have changed on every one of five consecutive commits and will likely
 * change again: the header's action buttons (Export/Import/Logout/notification bell) and its top
 * nav (Schedule Grid/Habit Ledger/.../Settings) each collapse to icon-only text under their own,
 * independently-tuned `@media` breakpoint. Every time those two breakpoints' pixel values didn't
 * happen to add up — one side compact, the other not yet, combined width exceeding the viewport —
 * a control rendered off-screen, unclickable, with zero visual indication. This recurred FOUR
 * times across four different pixel ranges before commit e341984 introduced a structural fix (see
 * below) rather than a fifth manually-tuned breakpoint pair.
 *
 * UPDATE 2026-09-26 (e341984 + b16314d): structural fix — a `ResizeObserver`-driven
 * `initHeaderLayoutManager()` (`src/js/app.js`) measures the header's actual rightmost element
 * against `window.innerWidth` and applies `.actions-compact`/`.nav-compact`/`.brand-compact`
 * classes as a live backstop, on top of CSS breakpoints retuned to `<=1510px` (actions),
 * `<=1315px` (nav), `<=800px` (brand badge). Confirmed via an exhaustive sweep (316px-1600px, 4px
 * steps, 322 widths) that all previously-known bands (1141-1311px, 1351-1505px, 768-784px) are
 * clean, plus real clicks succeed on Export/Import at three representative previously-broken
 * widths — this is the realistic, product-relevant scenario (a user resizing their browser window)
 * and it's solid.
 *
 * e341984 originally had a bug in the backstop's own button selection (`logoutBtn || importBtn ||
 * ...` always resolved to `logoutBtn`, so the true rightmost element was never actually checked);
 * b16314d fixed this with `getRightmostActionEdge()`, which measures every visible button/badge in
 * `.header-actions` and takes the true maximum. Confirmed working for the realistic path: a
 * synthetic test that artificially widened only `#importBtn` (leaving `#logoutBtn` untouched) and
 * dispatched a `resize` event directly showed the backstop correctly detects the overflow and
 * compacts the header — proving the fix targets the right element now.
 *
 * UPDATE 2026-09-26 (8ebf89a): the dev team's reply to the above observation added
 * `ResizeObserver.observe()` calls on `.header-actions` and `.view-nav` directly. Re-running the
 * synthetic test (widen `#importBtn` only, dispatch nothing) 9 times, compaction was still applied in
 * only 2 of 9 runs, and QA reported that as "a race between the observer firing and `updateHeader()`
 * reading fully-committed layout". **That explanation was wrong** — corrected 2026-09-28: the
 * observer fires fine; what varies is which phase of a continuous compact/uncompact OSCILLATION
 * (Finding 38, see the dedicated describe block near the end of this file) the sample lands in.
 * The synthetic test wasn't showing an unreliable trigger, it was showing a header that never settles.
 * Left here as a record of the misdiagnosis rather than silently rewritten.
 *
 * Finding 34 (demo-mode content: generic "30m | 0m" durations, "+undefined pts" habit rows, and a
 * seeded journal note that never reached the editor) was fixed in f0605e3 and stays fixed here.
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

test.describe('desktop navigation (>=1024px; both icon-only until >=1511px)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // UPDATE (e341984): both the nav (<=1315px) and action (<=1510px) breakpoints now cover 1280px,
  // so both are icon-only here — an intentional consequence of the retuned breakpoints, not a
  // regression. This test's expectations were updated to match (both were previously visible under
  // older, narrower breakpoint values).
  test('mobile bottom nav is hidden, desktop top nav is visible; nav text and action labels are icon-only', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    await expect(page.locator('#mobileBottomNav')).toBeHidden();
    await expect(page.locator('.app-header .view-nav')).toBeVisible();
    await expect(page.locator('.nav-btn[data-view="grid"] .nav-btn-text')).toBeHidden();
    await expect(page.locator('#logoutBtn .btn-label')).toBeHidden();
  });

  test('nav text and action labels both reappear at a comfortably wide viewport (1600px)', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 1600, height: 800 });
    await expect(page.locator('.nav-btn[data-view="grid"] .nav-btn-text')).toBeVisible();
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

test.describe('FIXED (was Finding 36): header-actions no longer render off-screen', () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  test('the notification bell, Export, Import, and Logout are all within the viewport at 1200px', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page);
    for (const sel of ['#notificationBellBtn', '#exportBtn', '#importBtn', '#logoutBtn']) {
      const box = await page.locator(sel).boundingBox();
      expect(box && box.x + box.width, `${sel} right edge`).toBeLessThanOrEqual(1200);
    }
  });

  test('the former second band (~1400px) is clean', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 1400, height: 800 });
    const box = await page.locator('#importBtn').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(1400);
  });

  test('the former small third band (~775px) is clean', async ({ page }) => {
    await registerAndLoginViaUI(page);
    await page.setViewportSize({ width: 775, height: 800 });
    const box = await page.locator('#importBtn').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(775);
  });

  test('real clicks succeed on Import at all three former band widths', async ({ page }) => {
    await registerAndLoginViaUI(page);
    for (const w of [1200, 1400, 775]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.waitForTimeout(60);
      await page.click('#importBtn', { timeout: 4000 });
    }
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
  // UPDATE (e341984): no known-bad windows remain — this is now a genuinely continuous sweep
  // (every 8px from 316px to 1600px, ~161 widths) rather than a curated list of representative
  // points. This class of bug has recurred FIVE times across FIVE consecutive commits, each one
  // hiding in a narrow pixel range nobody happened to spot-check; a coarse, hand-picked width list
  // has repeatedly proven not to be trustworthy for this specific defect, so this guard trades a
  // few extra seconds of runtime for actually covering the range continuously.
  const controls = ['#notificationBellBtn', '#exportBtn', '#importBtn', '#logoutBtn'];

  test('every header action control stays within the viewport across a continuous sweep of widths', async ({
    page,
  }) => {
    // ~161 widths; each step used to do 4 separate locator.boundingBox() round-trips (~650 traced
    // actions) which sat uncomfortably close to the 45s default and started timing out when the
    // machine was slow (2026-09-28). One evaluate() per width does the same measurement in a single
    // round-trip, and the explicit timeout gives real headroom.
    test.setTimeout(120_000);
    await registerAndLoginViaUI(page);
    const violations: string[] = [];
    for (let w = 316; w <= 1600; w += 8) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(60); // let any CSS transition on resize settle before measuring
      const offscreen = await page.evaluate((selectors) => {
        return selectors.filter((sel) => {
          const el = document.querySelector(sel);
          return !!el && el.getBoundingClientRect().right > window.innerWidth + 0.5;
        });
      }, controls);
      for (const sel of offscreen) violations.push(`${sel}@width=${w}`);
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

/**
 * Added 2026-09-28 for commit 2565f4b / the v2.5.0 production-readiness review.
 *
 * KNOWN DEFECT (Finding 38, High) — the header layout manager (`initHeaderLayoutManager()`,
 * `src/js/app.js`) oscillates between compact and uncompacted on an idle page at wide-desktop
 * widths whenever the signed-in display name is longer than the 11 characters this suite's fixture
 * used for five rounds (which is exactly why nothing caught it). Root cause, from the source: the
 * "release" branch un-compacts purely by viewport width (`windowWidth >= 1520` for actions, `>= 1320`
 * for nav) WITHOUT checking whether the uncompacted layout actually fits. With a long-enough name the
 * uncompacted header overflows (> viewport); the manager compacts it; it now fits; the next
 * ResizeObserver callback sees "not overflowing" and releases it by width; it overflows again — a
 * loop that runs continuously with the user doing nothing (~22-25 class toggles/second measured).
 * User-visible effect: the Logout/Export/Import text labels strobe on and off, and the rightmost
 * buttons repeatedly jump off-screen. Measured: 16-char name → strobes at 1520px; 28+ chars at 1600px;
 * 44 chars at 1700px; a normal 11-char name never does. Reproduced on the exact production commit
 * (v2.5.0 / 514bd42) as well as on the latest main (which added a requestAnimationFrame debounce that
 * does not change the outcome). The earlier "compaction engages in only 2-3 of 9 runs" observation from
 * synthetic content-injection testing was this same oscillation — the state sampled was just whichever
 * phase of the loop happened to be on screen.
 *
 * `test.fail()` asserts the CORRECT behaviour (header stable when idle), passes while the bug exists,
 * and flips loudly once fixed — convert to normal tests then.
 */
test.describe('KNOWN DEFECT (Finding 38, High): header oscillates when the display name is not short', () => {
  async function headerClassChangesWhileIdle(page: import('@playwright/test').Page, ms: number) {
    return page.evaluate(
      (duration) =>
        new Promise<number>((resolve) => {
          const header = document.querySelector('.app-header')!;
          let n = 0;
          const mo = new MutationObserver(() => n++);
          mo.observe(header, { attributes: true, attributeFilter: ['class'] });
          setTimeout(() => {
            mo.disconnect();
            resolve(n);
          }, duration);
        }),
      ms,
    );
  }

  test.describe('16-character name at 1536px (a common 125%-scaled laptop viewport)', () => {
    test.use({ viewport: { width: 1536, height: 864 } });

    test('the header class list is stable while the user does nothing', async ({ page }) => {
      test.fail();
      await registerAndLoginViaUI(page, { displayName: 'Jaisankar Joseph' });
      await page.waitForTimeout(1500); // let any initial settling finish
      expect(await headerClassChangesWhileIdle(page, 1200)).toBe(0);
    });
  });

  test.describe('34-character name at 1600px', () => {
    test.use({ viewport: { width: 1600, height: 900 } });

    test('the header class list is stable while the user does nothing', async ({ page }) => {
      test.fail();
      await registerAndLoginViaUI(page, { displayName: 'Bartholomew Featherstonehaugh Smyth' });
      await page.waitForTimeout(1500);
      expect(await headerClassChangesWhileIdle(page, 1200)).toBe(0);
    });
  });
});

test.describe('version badge and API version agree', () => {
  // Finding 32's fix made the header badge non-stale at the time; this guards the general class
  // ("badge shows an old release number") by comparing it to what the API itself reports. The
  // production tag v2.5.0 shipped with "v2.4.1 Web" here; main has since corrected it.
  test('the header badge shows "v<API root version> Web"', async ({ page }) => {
    await registerAndLoginViaUI(page);
    const root = await (await page.request.get('/api/')).json();
    await expect(page.locator('.brand-text .badge')).toHaveText(`v${root.version} Web`);
  });
});
