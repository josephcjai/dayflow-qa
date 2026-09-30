import { test, expect } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Split out of responsive-ui.spec.ts on 2026-09-30. These tests were previously part of that file,
 * but every one of them (unlike most of responsive-ui.spec.ts) needs a full app load AND a real
 * display name registration, and QA's own housekeeping investigation this round found that the
 * shared auth rate limiter (`authRateLimiter`, mounted on the whole `/api/auth` router) also gates
 * `GET /api/auth/config` — which `setupGoogleAuth()` calls on EVERY app load, registration or not.
 * So each `registerAndLoginViaUI` call actually costs 2 attempts against the 50-per-15-minute
 * bucket (the config check, then the register call), not 1. responsive-ui.spec.ts's ~24
 * registrations were already right at the 50-attempt edge (24 × 2 = 48, plus 4 demo-mode page
 * loads that only hit the config check = 52) before this file's tests were added to it, and adding
 * Finding 40's test tipped it over into a deterministic, reproducible 429 on the last test to run.
 * Giving this small, header/version-focused group its own batch (with its own fresh
 * `stack:reset-api`) keeps both files comfortably under budget. See the README for the standing
 * rule this generalizes to: balance E2E batches by total `/api/auth/*` hits, not by registration
 * count and not by test count.
 */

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
 *
 * UPDATE 2026-09-30 (3fbf84e): Finding 38 fixed — the release branch now measures actual content
 * width (scrollWidth vs clientWidth) per tier and only releases compaction when it will genuinely
 * fit, instead of releasing by viewport width alone. The idle-oscillation loop is gone; confirmed
 * live ("expected to fail, but passed") and converted both tests below to normal tests. NOTE: this
 * same investigation surfaced a new, narrower defect in the same release logic — see Finding 40
 * (once compacted, the header can get permanently stuck compact and never release even when the
 * viewport is widened back out) — tracked separately since it's a different code path (release
 * eligibility vs. oscillation) and not what these two tests exercise.
 */
test.describe('FIXED (was Finding 38, High): header does not oscillate when the display name is not short', () => {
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

    test('the header class list is stable while the user does nothing (Finding 38, fixed)', async ({
      page,
    }) => {
      await registerAndLoginViaUI(page, { displayName: 'Jaisankar Joseph' });
      await page.waitForTimeout(1500); // let any initial settling finish
      expect(await headerClassChangesWhileIdle(page, 1200)).toBe(0);
    });
  });

  test.describe('34-character name at 1600px', () => {
    test.use({ viewport: { width: 1600, height: 900 } });

    test('the header class list is stable while the user does nothing (Finding 38, fixed)', async ({
      page,
    }) => {
      await registerAndLoginViaUI(page, { displayName: 'Bartholomew Featherstonehaugh Smyth' });
      await page.waitForTimeout(1500);
      expect(await headerClassChangesWhileIdle(page, 1200)).toBe(0);
    });
  });
});

/**
 * Added 2026-09-30 for commit 3fbf84e, the Finding 38 fix.
 *
 * KNOWN DEFECT (Finding 40, High) — once the header engages `nav-compact` (which the "compact"
 * branch only adds if `actions-compact` alone wasn't enough), it can never release again, at ANY
 * window width, because `getRightmostActionEdge()` measures the rightmost button inside
 * `.header-actions`, and `.header-actions` sits in an `.app-header` flex row with
 * `justify-content: space-between`. That property keeps the rightmost child's right edge pinned
 * near the header's own right edge regardless of how narrow the child's internal content is — so
 * `currentEdge` is always ≈ `windowWidth - (header's own right padding)`, never something that
 * shrinks as the window widens. Release Step 2 requires `currentEdge + 420 <= windowWidth - 28`,
 * which given the above is really `windowWidth - ~24 + 420 <= windowWidth - 28`, i.e. `396 <= -28`
 * — never true, at any width. And Release Step 1 (actions-compact) is itself gated on
 * `!nav-compact`, so once nav-compact is stuck, actions-compact is stuck with it. Reproduced live:
 * compact the header at 1350px (name long enough to trip both `actions-compact` and `nav-compact`
 * together), then widen to 1900px — classes remain `actions-compact nav-compact` indefinitely; the
 * only way out is a full page reload. User-visible effect: labels that got hidden while the window
 * was narrow never come back, even on an ultrawide monitor, until the user reloads.
 *
 * `test.fail()` asserts the CORRECT behaviour (compaction releases once there's clearly enough
 * room) and will flip loudly once fixed.
 *
 * UPDATE 2026-09-30 (`d4fd8ef`): Finding 40 fixed — the release branch now computes actual slack
 * (`availableWidth - (brandWidth + navWidth + actionsWidth)`, all measured directly via
 * `getBoundingClientRect()`) instead of the `justify-content: space-between`-pinned edge, so it
 * correctly detects real available room regardless of window width. Confirmed live
 * ("expected to fail, but passed") and converted to a normal test below.
 *
 * One re-test note: 1350px no longer compacts this particular display name at all under the fixed
 * build — CSS's own breakpoints plus the corrected width math mean this name only actually
 * overflows into `actions-compact` in a narrower, real window (~1600-1650px), and `nav-compact`
 * never engaged for any name/width combination tried in this width range (it CSS-compacts below
 * 1315px instead, where the mobile bottom bar path takes over below 768px). The repro below was
 * adjusted to the width that genuinely reproduces `actions-compact` under the current build; the
 * important thing this test still verifies — compact-then-widen must release, not stay stuck — is
 * unchanged from the original finding.
 */
test.describe('FIXED (was Finding 40, High): compacted header releases when the window is widened back out', () => {
  test.use({ viewport: { width: 1620, height: 900 } });

  test('widening the window back out past the release threshold un-compacts the header (Finding 40, fixed)', async ({
    page,
  }) => {
    await registerAndLoginViaUI(page, { displayName: 'Bartholomew Featherstonehaugh Smyth' });
    await page.waitForTimeout(1200);
    await expect(page.locator('.app-header')).toHaveClass(/actions-compact/);

    await page.setViewportSize({ width: 1900, height: 900 });
    await page.waitForTimeout(1500);
    await expect(page.locator('.app-header')).not.toHaveClass(/actions-compact/);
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
