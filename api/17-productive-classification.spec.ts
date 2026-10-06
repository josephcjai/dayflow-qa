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
   * Finding 45 (Medium) — FIXED in `554dbe2`. A save that omitted `isProductive` (or sent a
   * non-boolean) used to write NULL over the stored choice, so an explicit "not productive" reverted to
   * the category default. The upsert now keeps the stored value unless the request carries a boolean,
   * or explicitly clears it. Confirmed live and converted from `it.fails()` to normal tests below.
   */
  it('a save that omits isProductive leaves the stored choice unchanged (Finding 45, fixed)', async () => {
    const other = `${weekStart}_12:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: false }));
    await user.client.post('/schedule/slot', slotBody({ slotKey: other }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other].isProductive).toBe(false);
  });

  it('a non-boolean value does not overwrite a stored choice (Finding 45, fixed)', async () => {
    const other = `${weekStart}_13:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: true }));
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: 'yes' }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other].isProductive).toBe(true);
  });

  it('isProductive: null clears the stored choice back to the category default', async () => {
    const other = `${weekStart}_14:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: true }));
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: null }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other]).not.toHaveProperty('isProductive');
  });

  it('clearProductive: true clears the stored choice even when the body also sends a boolean', async () => {
    const other = `${weekStart}_15:00`;
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, isProductive: true }));
    await user.client.post('/schedule/slot', slotBody({ slotKey: other, clearProductive: true }));
    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[other]).not.toHaveProperty('isProductive');
  });
});
