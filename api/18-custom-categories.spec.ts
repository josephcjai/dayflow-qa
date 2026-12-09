/**
 * Added 2026-10-07 for commit 8e8ee1a ("feat(categories): implement custom task categories with
 * soft-deletion, system protection, and color/icon customization") and follow-up fixes 0dcc21b
 * (UUID validation) and 75f28e2 (sync isolation/restore). Categories are now first-class,
 * PostgreSQL-backed records (`user_categories`) with full CRUD, soft-delete (archive), and a
 * protected system default ("General") that can never be removed.
 *
 * The outage/sync data-loss risk this feature carries (the same shape as Findings 41 and 44, but
 * with no pending-save protection at all — not even for a brand-new category) is covered in
 * e2e/custom-categories.spec.ts, since it depends on the client's `syncCategoriesWithApi()`, not
 * just this API in isolation.
 *
 * UPDATE 2026-12-09: added strict `#RRGGBB` hex-color validation and a per-user category quota
 * (`MAX_CATEGORIES_PER_USER`, default 50) tests for commit 839d2b2's security-hardening release —
 * confirmed the exact regex (`/^#[0-9a-fA-F]{6}$/`) and quota-check placement (enforced on insert
 * of a genuinely new category, not the unarchive-restore path) by reading categoryRoutes.ts directly.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerTestUser, type TestUser } from '../shared/testUser.js';

describe('custom categories API (GET/POST/PUT/DELETE /api/categories)', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await registerTestUser();
  });

  it('the first GET auto-seeds the 7 default categories, with "General" as the only system one', async () => {
    const res = await user.client.get('/categories');
    expect(res.status).toBe(200);
    expect(res.body.categories).toHaveLength(7);
    const names = res.body.categories.map((c: any) => c.name).sort();
    expect(names).toEqual(['Family', 'General', 'Health', 'Household', 'Learning', 'Travel', 'Work']);
    const general = res.body.categories.find((c: any) => c.name === 'General');
    expect(general.isSystem).toBe(true);
    expect(res.body.categories.filter((c: any) => c.isSystem)).toHaveLength(1);
  });

  it('POST creates a custom category with sane defaults for a missing icon/color', async () => {
    const res = await user.client.post('/categories', { name: 'Side Projects' });
    expect(res.status).toBe(201);
    expect(res.body.category.icon).toBe('📌');
    expect(res.body.category.color).toBe('#64748b');
    expect(res.body.category.isSystem).toBe(false);
    expect(res.body.category.isArchived).toBe(false);
  });

  it('an empty name, or a name over 50 characters, is rejected with 400', async () => {
    const empty = await user.client.post('/categories', { name: '' });
    expect(empty.status).toBe(400);
    const tooLong = await user.client.post('/categories', { name: 'x'.repeat(51) });
    expect(tooLong.status).toBe(400);
  });

  it('a duplicate name (case-insensitive) is rejected with 400', async () => {
    await user.client.post('/categories', { name: 'Side Hustle' });
    const dup = await user.client.post('/categories', { name: 'side hustle' });
    expect(dup.status).toBe(400);
  });

  it('renaming a category cascades to existing schedule slots and todos using the old name', async () => {
    const created = await user.client.post('/categories', { name: 'Rename Source' });
    const catId = created.body.category.id;
    const weekStart = '2026-10-05';

    await user.client.post('/schedule/slot', {
      weekStart,
      slotKey: `${weekStart}_09:00`,
      plannedTask: 'T',
      actualTask: 'T',
      category: 'Rename Source',
      status: 'Pending',
      planned: 30,
      actual: 0,
      notes: '',
    });
    const todo = await user.client.post('/todos/todo', { weekStart, text: 'Cascade me', category: 'Rename Source' });

    const renamed = await user.client.request('PUT', `/categories/${catId}`, { name: 'Rename Target' });
    expect(renamed.status).toBe(200);

    const week = await user.client.get(`/schedule/week/${weekStart}`);
    expect(week.body.slots[`${weekStart}_09:00`].category).toBe('Rename Target');

    const todos = await user.client.get(`/todos/week/${weekStart}`);
    const found = todos.body.todos.find((t: any) => t.id === todo.body.todo.id);
    expect(found.category).toBe('Rename Target');
  });

  it('cannot rename the system "General" category, and a conflicting name on rename is rejected', async () => {
    const list = await user.client.get('/categories');
    const general = list.body.categories.find((c: any) => c.name === 'General');

    const renameSystem = await user.client.request('PUT', `/categories/${general.id}`, { name: 'Not General' });
    expect(renameSystem.status).toBe(400);

    const a = await user.client.post('/categories', { name: 'Conflict A' });
    const b = await user.client.post('/categories', { name: 'Conflict B' });
    const conflict = await user.client.request('PUT', `/categories/${b.body.category.id}`, { name: 'Conflict A' });
    expect(conflict.status).toBe(400);
  });

  it('DELETE soft-deletes (archives) a custom category; GET excludes it unless includeArchived=true', async () => {
    const created = await user.client.post('/categories', { name: 'Archive Me' });
    const catId = created.body.category.id;

    const del = await user.client.delete(`/categories/${catId}`);
    expect(del.status).toBe(200);

    const active = await user.client.get('/categories');
    expect(active.body.categories.some((c: any) => c.id === catId)).toBe(false);

    const withArchived = await user.client.get('/categories?includeArchived=true');
    const archived = withArchived.body.categories.find((c: any) => c.id === catId);
    expect(archived.isArchived).toBe(true);
  });

  it('DELETE on the system "General" category is rejected with 400', async () => {
    const list = await user.client.get('/categories');
    const general = list.body.categories.find((c: any) => c.name === 'General');
    const del = await user.client.delete(`/categories/${general.id}`);
    expect(del.status).toBe(400);
  });

  it('POSTing a name that matches an archived category restores and updates it, rather than duplicating', async () => {
    const created = await user.client.post('/categories', { name: 'Restore Via Post' });
    const catId = created.body.category.id;
    await user.client.delete(`/categories/${catId}`);

    const restored = await user.client.post('/categories', { name: 'Restore Via Post', icon: '🎯' });
    expect(restored.status).toBe(201);
    expect(restored.body.category.id).toBe(catId); // same row, not a new one
    expect(restored.body.category.isArchived).toBe(false);
    expect(restored.body.category.icon).toBe('🎯');

    const list = await user.client.get('/categories');
    expect(list.body.categories.filter((c: any) => c.name === 'Restore Via Post')).toHaveLength(1);
  });

  it('PUT on a non-existent category id returns 404', async () => {
    const res = await user.client.request('PUT', '/categories/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', { name: 'X' });
    expect(res.status).toBe(404);
  });

  // UPDATE 2026-10-10: fixed in commit 17f3ca4. PUT now carries the same isSystem/isArchived
  // guard DELETE already had (in both the Postgres path and the in-memory fallback), confirmed
  // live against the real database. Converted from `it.fails()` to a normal test.
  it('PUT cannot archive the system "General" category either (Finding 47)', async () => {
    const list = await user.client.get('/categories');
    const general = list.body.categories.find((c: any) => c.name === 'General');
    const res = await user.client.request('PUT', `/categories/${general.id}`, { isArchived: true });
    expect(res.status).toBe(400);
  });

  // UPDATE 2026-10-10: added alongside the Finding 47 retest. 0dcc21b had gated this category
  // route's malformed-id check behind NODE_ENV === 'production' (unlike habits/todos, which
  // validate unconditionally); 17f3ca4 removes that gate so a malformed id is a clean 400 in
  // every environment.
  it('PUT and DELETE on a malformed (non-UUID) category id return 400 unconditionally, not just in production', async () => {
    const put = await user.client.request('PUT', '/categories/not-a-real-uuid', { name: 'x' });
    expect(put.status).toBe(400);
    const del = await user.client.delete('/categories/not-a-real-uuid');
    expect(del.status).toBe(400);
  });

  it('rejects a malformed color on both POST and PUT, but accepts a valid #RRGGBB on both', async () => {
    const badCreate = await user.client.post('/categories', { name: 'Bad Color Create', color: 'blue' });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error).toMatch(/valid hex color/i);

    const shortHex = await user.client.post('/categories', { name: 'Short Hex', color: '#fff' });
    expect(shortHex.status).toBe(400);

    const goodCreate = await user.client.post('/categories', { name: 'Good Color Create', color: '#AB12CD' });
    expect(goodCreate.status).toBe(201);
    expect(goodCreate.body.category.color).toBe('#AB12CD');

    const badPut = await user.client.request('PUT', `/categories/${goodCreate.body.category.id}`, { color: 'not-a-color' });
    expect(badPut.status).toBe(400);

    const goodPut = await user.client.request('PUT', `/categories/${goodCreate.body.category.id}`, { color: '#000000' });
    expect(goodPut.status).toBe(200);
    expect(goodPut.body.category.color).toBe('#000000');
  });

  it('a 51st category is rejected once the 50-per-account quota (MAX_CATEGORIES_PER_USER) is reached', async () => {
    const qu = await registerTestUser();

    // 7 defaults are auto-seeded on first GET; create categories until exactly 50 total exist.
    await qu.client.get('/categories');
    const existing = (await qu.client.get('/categories')).body.categories.length;
    const toCreate = 50 - existing;
    for (let i = 0; i < toCreate; i++) {
      const res = await qu.client.post('/categories', { name: `Quota Filler ${i}` });
      expect(res.status).toBe(201);
    }

    const atLimit = await qu.client.get('/categories');
    expect(atLimit.body.categories).toHaveLength(50);

    const overLimit = await qu.client.post('/categories', { name: 'One Too Many' });
    expect(overLimit.status).toBe(400);
    expect(overLimit.body.error).toMatch(/category limit reached/i);
  });
});
