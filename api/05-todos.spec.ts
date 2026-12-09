/**
 * Checklist item #5: add → toggle complete → delete a different item → re-fetch → confirm
 * exactly the expected state. This is a real, previously-confirmed bug class: deletes/completions
 * that looked fine in the same session silently reverted on the next fetch.
 */
import { describe, it, expect } from 'vitest';
import { registerTestUser } from '../shared/testUser.js';

const weekStart = '2026-08-31';

describe('todo & notes persistence round-trip', () => {
  it('checklist #5 — full add/toggle/delete round trip leaves exactly the expected state', async () => {
    const user = await registerTestUser();

    const itemA = await user.client.post('/todos/todo', { weekStart, text: 'Item A — will be completed' });
    const itemB = await user.client.post('/todos/todo', { weekStart, text: 'Item B — will be deleted' });
    const itemC = await user.client.post('/todos/todo', { weekStart, text: 'Item C — left untouched' });

    await user.client.patch(`/todos/${itemA.body.todo.id}`, { completed: true });
    await user.client.delete(`/todos/${itemB.body.todo.id}`);

    const finalView = await user.client.get(`/todos/week/${weekStart}`);
    const byId = (id: string) => finalView.body.todos.find((t: any) => t.id === id);

    expect(byId(itemA.body.todo.id)?.completed).toBe(true);
    expect(byId(itemB.body.todo.id)).toBeUndefined(); // gone, not resurrected
    expect(byId(itemC.body.todo.id)?.completed).toBe(false); // untouched, not accidentally flipped
    expect(finalView.body.todos).toHaveLength(2);
  });

  it('weekly scratchpad notes save and are returned verbatim on the next fetch', async () => {
    const user = await registerTestUser();
    const text = 'Weekly reflections: shipped the isolation suite.';

    const saved = await user.client.post('/todos/notes', { weekStart, notes: text });
    expect(saved.status).toBe(200);

    const view = await user.client.get(`/todos/week/${weekStart}`);
    expect(view.body.notes).toBe(text);
  });

  it('toggling completion back to false is respected (not a one-way flag)', async () => {
    const user = await registerTestUser();
    const item = await user.client.post('/todos/todo', { weekStart, text: 'Flip me twice' });

    await user.client.patch(`/todos/${item.body.todo.id}`, { completed: true });
    await user.client.patch(`/todos/${item.body.todo.id}`, { completed: false });

    const view = await user.client.get(`/todos/week/${weekStart}`);
    expect(view.body.todos.find((t: any) => t.id === item.body.todo.id)?.completed).toBe(false);
  });

  /**
   * Added 2026-10-07 for commit 0dcc21b ("sanitize client temporary UUIDs ... add backend UUID 400
   * validation"). Before this fix, the client used `Date.now()` as a temporary todo id while a
   * create was in flight, and a PATCH/DELETE against that non-UUID id fell through to an unguarded
   * DB query. Now the server validates the id shape itself and returns a clean 400.
   */
  it('PATCH and DELETE on a malformed (non-UUID) todo id return 400, not a server error', async () => {
    const user = await registerTestUser();
    const patch = await user.client.patch('/todos/not-a-uuid-1759843200000', { completed: true });
    expect(patch.status).toBe(400);
    const del = await user.client.delete('/todos/not-a-uuid-1759843200000');
    expect(del.status).toBe(400);
  });

  /**
   * Added 2026-12-09 for commit 839d2b2's security-hardening release (H1) —
   * `MAX_TODOS_PER_WEEK` (default 200), enforced per `week_id` (i.e. per user per week) before
   * inserting a new todo item, confirmed by reading todoRoutes.ts's `POST /todos/todo` handler.
   */
  it('a 201st todo item in the same week is rejected once the 200-per-week quota is reached', async () => {
    const user = await registerTestUser();
    const quotaWeek = '2026-12-07';

    const creates = Array.from({ length: 200 }, (_, i) =>
      user.client.post('/todos/todo', { weekStart: quotaWeek, text: `Quota item ${i}` })
    );
    const results = await Promise.all(creates);
    expect(results.every((r) => r.status === 200)).toBe(true);

    const view = await user.client.get(`/todos/week/${quotaWeek}`);
    expect(view.body.todos).toHaveLength(200);

    const overLimit = await user.client.post('/todos/todo', { weekStart: quotaWeek, text: 'One too many' });
    expect(overLimit.status).toBe(400);
    expect(overLimit.body.error).toMatch(/weekly todo limit reached/i);

    // A different week for the same user is unaffected — the quota is per-week, not per-account.
    const otherWeek = await user.client.post('/todos/todo', { weekStart: '2026-12-14', text: 'Different week' });
    expect(otherWeek.status).toBe(200);
  });
});
