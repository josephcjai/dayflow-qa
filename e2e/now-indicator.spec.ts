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
 * engineering found and fixed it alongside Findings 48-50). Previously `renderWeekGridBody`'s
 * `setTimeout` closed over the specific `currentActiveTd` node from that render pass; the very
 * next renders triggered by `syncCategoriesWithApi()`/`syncWeekDataWithApi()` on login replaced
 * `scheduleTableBody.innerHTML`, detaching that node before the timeout fired, so
 * `offsetTop === 0` and the grid silently stayed scrolled to the top while `hasAutoScrolledToNow`
 * was set true anyway — never retried. Fix: `scrollToCurrentSlot()` re-queries the live DOM for
 * `.slot-cell.current-active-slot` at call time instead of using a captured reference, is wired
 * into `syncWeekDataWithApi()`'s own completion callback (so it runs after the data that triggers
 * the detaching re-render, not before it), and `resetGridAutoScroll()` is called on login/logout/
 * session-expiry so a fresh session always gets a fresh auto-scroll. Also sets
 * `history.scrollRestoration = 'manual'` so a plain page reload doesn't let the browser's own
 * scroll memory fight the programmatic centering.
 *
 * Uses a later clock time (14:10, not the file's shared 09:10 `START`) so the active slot is deep
 * enough into the day's list that "centered" is distinguishable from "still at the top" — at
 * 09:10 the active slot is close enough to the top that both would look similar.
 */
test.describe('"NOW" cell auto-centering on login and reload (fix for commit c4de0d9)', () => {
  const LATER = new Date(2026, 8, 29, 14, 10, 0); // Tue 29 Sep 2026, 14:10 local

  async function scrollTop(page: Page) {
    return page.evaluate(() => (document.querySelector('.timeline-table-container') as HTMLElement | null)?.scrollTop ?? -1);
  }

  // The scroll itself is `behavior: 'smooth'`, so a value sampled right after it first turns
  // non-zero can catch it mid-animation rather than at its final resting position (confirmed
  // live: two consecutive runs landed on different-but-both-plausible non-zero values, e.g. 1183
  // vs 1219). Poll until two reads 150ms apart agree, meaning the animation has settled. Also
  // covers this suite's 2-worker resource contention, which can legitimately push the debounced
  // scroll (150ms) plus its requestAnimationFrame layout-retry past any single fixed delay.
  async function waitForScrollSettled(page: Page, timeout = 10_000): Promise<number> {
    const start = Date.now();
    let last = await scrollTop(page);
    while (Date.now() - start < timeout) {
      await page.waitForTimeout(150);
      const next = await scrollTop(page);
      if (next > 0 && next === last) return next;
      last = next;
    }
    throw new Error(`scrollTop never settled above 0 within ${timeout}ms (last value: ${last})`);
  }

  test('the active slot is scrolled into view (not left at the top) on login, and stays centered', async ({ page }) => {
    await page.clock.install({ time: LATER });
    await registerAndLoginViaUI(page);

    const top = await waitForScrollSettled(page); // the old bug: this silently stayed 0
    const activeCellOffsetTop = await page.evaluate(
      () => (document.querySelector('.slot-cell.current-active-slot') as HTMLElement | null)?.offsetTop ?? -1,
    );
    expect(activeCellOffsetTop).toBeGreaterThan(0); // sanity: the active slot really is deep in the list
    // "centered" within a reasonably wide tolerance of the container's own half-height, not pinned to top
    expect(Math.abs(top - activeCellOffsetTop)).toBeLessThan(activeCellOffsetTop);
  });

  test('a page reload re-centers on the active slot instead of leaving the browser-restored scroll position', async ({
    page,
  }) => {
    await page.clock.install({ time: LATER });
    await registerAndLoginViaUI(page);
    const topAfterLogin = await waitForScrollSettled(page);

    // Simulate what a real reload's initial paint looked like under the old bug: scrolled to 0.
    await page.evaluate(() => {
      (document.querySelector('.timeline-table-container') as HTMLElement).scrollTop = 0;
    });
    await page.reload();

    const topAfterReload = await waitForScrollSettled(page);
    expect(topAfterReload).toBe(topAfterLogin); // re-centers on the exact same slot, deterministically
  });
});
