/**
 * Added 2026-10-06 for commit ff54b82 ("feat(analytics,settings): add Work Effectiveness metric,
 * category/task productive classification, and 2-column settings layout"). Each schedule slot can now
 * carry an optional boolean `isProductive`. The slot upsert writes that column on every save, so the
 * handling of a save that doesn't mention the field matters: it decides whether an explicit choice
 * survives an unrelated edit.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerTestUser, type TestUser } from '../shared/testUser.js';

const weekStart = '2026-10-05';
const slotKey = `${weekStart}_09:00`;

function slotBody(extra: Record<string, unknown> = {}) {
  return {
    weekStart,
    slotKey,
    plannedTask: 'Classify',
    actualTask: 'Classify',
    category: 'Work',
    status: 'Done',
    planned: 30,
    actual: 30,
    notes: '',
    ...extra,
  };
}

describe('per-slot productive flag (isProductive)', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await registerTestUser();
  });

  it('a saved true is returned as true on the next read', async () => {
    const save = await user.client.post('/schedule/slot', slotBody({ isProductive: true }));
    expect(save.status).toBe(200);
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[slotKey].isProductive).toBe(true);
  });

  it('an explicit false is returned as false, not as the category default', async () => {
    const save = await user.client.post('/schedule/slot', slotBody({ isProductive: false }));
    expect(save.status).toBe(200);
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[slotKey].isProductive).toBe(false);
  });

  it('a non-boolean value is not stored as a productive flag', async () => {
    const other = `${weekStart}_10:00`;
    const save = await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: 'yes' }));
    expect(save.status).toBe(200);
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other].isProductive).toBeUndefined();
  });

  it('a slot never classified has no isProductive field at all (so the category default applies)', async () => {
    const other = `${weekStart}_11:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other]).not.toHaveProperty('isProductive');
  });

  /**
   * KNOWN DEFECT (Finding 45, Medium) — a save that omits `isProductive` (or sends a non-boolean)
   * writes NULL over the stored value, because the upsert is `is_productive = EXCLUDED.is_productive`
   * and the route sets that value to null when the field is missing. Any client that doesn't send the
   * field erases an explicit choice on every save. Confirmed live: true → omitted → undefined, and
   * false → omitted → undefined. In practice that means an explicit "not productive" reverts to the
   * category default and starts counting as productive again. The exposure is largest for clients
   * that predate this release (for example a cached `2.9.22` app, since the asset version was not
   * bumped), which never send the field. `it.fails()` asserts the correct behaviour (an omitted field
   * leaves the stored value unchanged) and will flip loudly once fixed.
   */
  it.fails('a save that omits isProductive leaves the stored choice unchanged (Finding 45)', async () => {
    const other = `${weekStart}_12:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: false }));
    await user.client.post('/schedule/slot', slotBody({ slotKey: other }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other].isProductive).toBe(false);
  });
});
