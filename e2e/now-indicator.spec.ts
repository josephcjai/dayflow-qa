import { test, expect, type Page } from '@playwright/test';
import { registerAndLoginViaUI } from './fixtures.js';

/**
 * Added 2026-09-28 for commit 447e27e ("fix(grid): dynamically update NOW indicator across time
 * intervals without page refresh"). `grid.js` now runs `startCurrentSlotTicker()` — a 10-second
 * interval (plus `visibilitychange`/`focus` listeners) calling `updateCurrentSlotIndicator()`, which
 * patches the live DOM instead of re-rendering the grid: it clears `.current-active-slot` and the
 * `.now-pill` from a stale cell, restores an emptied cell, marks the new current cell, and (Month
 * view) moves the TODAY tag on day rollover.
 *
 * Uses Playwright's clock control (`page.clock`) so time can be advanced deterministically rather
 * than waiting real minutes. `fastForward` jumps the clock and fires due timers once — enough for
 * the 10s interval to run with the new time. The clock is installed at Tue 2026-09-29 09:10 local
 * BEFORE navigation so the whole app (including the grid's "current week") is on that date.
 *
 * Each test registers a user. This file has its OWN batch (test:e2e:batch5): it was first put in batch3
 * alongside the two password specs, which make many non-registration auth calls (wrong passwords,
 * resets) against the same shared 50/15min limiter, and three of these tests then failed at
 * registration ("#app never appears", the limiter's signature). Balance batches by TOTAL auth calls,
 * not just registrations — see README's batching note.
 */
const START = new Date(2026, 8, 29, 9, 10, 0); // Tue 29 Sep 2026, 09:10 local

async function loginAt(page: Page) {
  await page.clock.install({ time: START });
  await registerAndLoginViaUI(page);
  // registerAndLoginViaUI does a page.goto('/') internally, so the clock must be installed first
  // (done above) — then give the initial render + sync a moment.
  await page.waitForTimeout(600);
}

const activeKeys = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('td.current-active-slot')).map((c) => (c as HTMLElement).dataset.slotKey),
  );

const pillCount = (page: Page) => page.evaluate(() => document.querySelectorAll('.now-pill').length);

test.describe('live NOW indicator', () => {
  test('Week view: NOW advances 30-minute slot by slot (and across hours) without a refresh, always exactly one', async ({
    page,
  }) => {
    await loginAt(page);
    expect(await activeKeys(page)).toEqual(['2026-09-29_09:00']);
    expect(await pillCount(page)).toBe(1);

    await page.clock.fastForward('25:00'); // 09:35
    await page.waitForTimeout(300);
    expect(await activeKeys(page)).toEqual(['2026-09-29_09:30']);
    expect(await pillCount(page)).toBe(1);

    await page.clock.fastForward('02:00:00'); // 11:35
    await page.waitForTimeout(300);
    expect(await activeKeys(page)).toEqual(['2026-09-29_11:30']);
    expect(await pillCount(page)).toBe(1);
  });

  test('the update patches the DOM in place: the grid does not scroll back, and the vacated cell is restored to a normal empty cell', async ({
    page,
  }) => {
    await loginAt(page);
    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 300;
    });
    const before = await page.evaluate(
      () => (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop,
    );

    await page.clock.fastForward('25:00');
    await page.waitForTimeout(300);

    const after = await page.evaluate(
      () => (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop,
    );
    expect(after).toBe(before);

    // 09:00 was the NOW cell (with the "+ Log current task" prompt); it must now look exactly like an
    // untouched empty neighbour (08:30): same classes, no leftover content.
    const cells = await page.evaluate(() => {
      const read = (k: string) => {
        const c = document.querySelector(`td.slot-cell[data-slot-key="${k}"]`) as HTMLElement;
        return { cls: c.className, html: c.innerHTML.trim() };
      };
      return { vacated: read('2026-09-29_09:00'), neighbour: read('2026-09-29_08:30') };
    });
    expect(cells.vacated).toEqual(cells.neighbour);
  });

  test('a populated cell keeps its task when NOW enters and leaves it, and gets the pill inside its status indicator', async ({
    page,
  }) => {
    await loginAt(page);
    await page.locator('td.slot-cell[data-slot-key="2026-09-29_09:30"]').dblclick();
    await page.fill('#plannedTaskInput', 'Standup');
    await page.fill('#actualTaskInput', 'Standup');
    await page.getByRole('button', { name: 'Save Slot Task' }).click();
    await expect(page.locator('#taskModal')).not.toHaveClass(/active/);

    const populated = page.locator('td.slot-cell[data-slot-key="2026-09-29_09:30"]');
    await expect(populated).toContainText('Standup');
    await expect(populated.locator('.now-pill')).toHaveCount(0);

    await page.clock.fastForward('25:00'); // 09:35 -> NOW enters the populated cell
    await page.waitForTimeout(300);
    await expect(populated).toHaveClass(/current-active-slot/);
    await expect(populated.locator('.status-indicator .now-pill')).toHaveCount(1);
    await expect(populated).toContainText('Standup');

    await page.clock.fastForward('30:00'); // 10:05 -> NOW leaves it
    await page.waitForTimeout(300);
    await expect(populated).not.toHaveClass(/current-active-slot/);
    await expect(populated.locator('.now-pill')).toHaveCount(0);
    await expect(populated).toContainText('Standup');
    expect(await activeKeys(page)).toEqual(['2026-09-29_10:00']);
  });

  test('Week view: NOW rolls over midnight onto the next day\'s first slot', async ({ page }) => {
    await loginAt(page);
    await page.clock.fastForward('15:00:00'); // 09:10 + 15h = Wed 30 Sep 00:10
    await page.waitForTimeout(300);
    expect(await activeKeys(page)).toEqual(['2026-09-30_00:00']);
    expect(await pillCount(page)).toBe(1);
  });

  test('Month view: the TODAY tag moves to the new date on day rollover, always exactly one', async ({ page }) => {
    await loginAt(page);
    await page.click('.view-mode-btn[data-mode="month"]');
    const today = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('.month-day-cell.today-cell')).map((c) => ({
          date: (c as HTMLElement).dataset.date,
          tags: c.querySelectorAll('.today-tag').length,
        })),
      );
    await expect.poll(today).toEqual([{ date: '2026-09-29', tags: 1 }]);

    await page.clock.fastForward('15:00:00'); // -> Wed 30 Sep 00:10
    await page.waitForTimeout(300);
    expect(await today()).toEqual([{ date: '2026-09-30', tags: 1 }]);
  });

  test('Day view: the NOW prompt follows the clock', async ({ page }) => {
    await loginAt(page);
    await page.click('.view-mode-btn[data-mode="day"]');
    await expect.poll(() => activeKeys(page)).toEqual(['2026-09-29_09:00']);
    await expect(page.locator('td.current-active-slot')).toContainText('Click to log task for current 30-min slot');

    await page.clock.fastForward('01:25:00'); // 10:35
    await page.waitForTimeout(300);
    expect(await activeKeys(page)).toEqual(['2026-09-29_10:30']);
    await expect(page.locator('td.current-active-slot')).toContainText('Click to log task for current 30-min slot');
  });
});

/**
 * Added 2026-11-03 for commit c4de0d9's "NOW" auto-centering fix (not something QA had reported —
 * engineering found and fixed it alongside Findings 48-50), REVISED 2026-11-04 after the fix
 * turned out to have its own defect (Finding 51, Low: every call site passed
 * `scrollToCurrentSlot(true)`, never `force: true`, so the guard `if (hasAutoScrolledToNow &&
 * !force) return;` made the "re-center after sync" calls permanent dead code — confirmed
 * deterministically, not by chasing the resulting intermittent race), and REVISED AGAIN 2026-11-04
 * once commit b10155f fixed it (`app.js`'s two explicit call sites now pass
 * `scrollToCurrentSlot(true, true)`).
 *
 * The original pair of tests (login-centers, reload-re-centers), which exercise the real app flow
 * end-to-end rather than calling `scrollToCurrentSlot` directly, are restored here now that the
 * fix is in — confirmed stable across 5 isolated `--workers=1 --retries=0` runs (previously ~2/3
 * failed before the fix). The deterministic unit-level proof from the Finding-51 investigation is
 * kept alongside them as a second, independent line of evidence: it fails fast and points straight
 * at the exact broken call signature if this ever regresses, rather than only showing a vague
 * "scroll didn't happen" symptom.
 */
test.describe('"NOW" cell auto-centering (Finding 51, fixed in b10155f)', () => {
  const LATER = new Date(2026, 8, 29, 14, 10, 0); // Tue 29 Sep 2026, 14:10 local — active slot deep in the list

  async function gridModuleUrl(page: Page): Promise<string> {
    return page.evaluate(() => {
      const script = document.querySelector('script[src*="app.js"]') as HTMLScriptElement | null;
      const version = (script?.getAttribute('src') ?? '').split('?v=')[1] ?? '';
      return `/src/js/grid.js${version ? `?v=${version}` : ''}`;
    });
  }

  async function scrollTop(page: Page): Promise<number> {
    return page.evaluate(() => (document.querySelector('.timeline-table-container') as HTMLElement | null)?.scrollTop ?? -1);
  }

  test('a real login centers the active slot, and a real page reload re-centers it to the exact same position', async ({
    page,
  }) => {
    await page.clock.install({ time: LATER });
    await registerAndLoginViaUI(page);
    await page.waitForTimeout(2000);
    const afterLogin = await scrollTop(page);
    expect(afterLogin).toBeGreaterThan(0); // the Finding 51 bug: this intermittently stayed 0

    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 0;
    });
    await page.reload();
    await page.waitForTimeout(2000);
    const afterReload = await scrollTop(page);
    expect(afterReload).toBe(afterLogin); // re-centers deterministically, same slot, same position
  });

  test('scrollToCurrentSlot(true, true) — the exact call signature app.js now uses — corrects a stale scroll position', async ({
    page,
  }) => {
    await page.clock.install({ time: LATER });
    await registerAndLoginViaUI(page);
    await page.waitForTimeout(1200);

    const gridUrl = await gridModuleUrl(page);
    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 0;
    });

    await page.evaluate(async (url) => {
      const mod: any = await import(url);
      mod.scrollToCurrentSlot(true, true); // force: true — what app.js's two call sites now pass
    }, gridUrl);

    // A flat wait can undershoot under this suite's documented 2-worker resource contention
    // (see e2e/playwright.config.ts's own comment on this) — the scroll itself is
    // `behavior: 'smooth'`, so poll rather than assume one fixed delay is always enough.
    await expect.poll(() => scrollTop(page), { timeout: 10_000 }).toBeGreaterThan(0);
  });

  test('REGRESSION GUARD: scrollToCurrentSlot(true) alone (the pre-fix call signature) is still a no-op on a stale position', async ({
    page,
  }) => {
    // Not testing a live defect — this pins down that the OLD, broken call signature still
    // behaves the old way, so if a future edit ever reverts app.js's call sites back to
    // `scrollToCurrentSlot(true)` without `force`, the test above (which exercises the real
    // app.js code paths, not this raw function call) will start failing and this one will explain
    // exactly why.
    await page.clock.install({ time: LATER });
    await registerAndLoginViaUI(page);
    await page.waitForTimeout(1200);

    const gridUrl = await gridModuleUrl(page);
    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 0;
    });

    await page.evaluate(async (url) => {
      const mod: any = await import(url);
      mod.scrollToCurrentSlot(true); // force defaults to false — the pre-fix signature
    }, gridUrl);
    await page.waitForTimeout(600);

    expect(await scrollTop(page)).toBe(0);
  });
});
