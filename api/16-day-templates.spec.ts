/**
 * Added 2026-10-04 for commit 0b76ab3 ("feat(grid,templates): add multi-slot selection, bulk
 * actions, and day template cloud persistence"). Day templates moved from localStorage-only to a
 * real PostgreSQL-backed REST API (`server/src/routes/templateRoutes.ts`, table
 * `user_day_templates`, PK `(user_id, id)`). This file covers the API contract directly; the E2E
 * data-loss risk this new cloud-sync path introduces (does a failed background save/delete survive
 * or silently resurrect on the next reload?) is covered separately in
 * `e2e/day-templates.spec.ts`, since it depends on the client's `syncDayTemplatesFromApi()` logic,
 * not just the API in isolation.
 *
 * UPDATE 2026-10-04 (`cbb27fd`): `docs/API_DOCUMENTATION.md` now documents these four endpoints
 * (section 6). Its 6.2 error section still claims over-long names return 400; they're truncated to
 * 100 characters instead — see the truncation test below and the 2026-10-04 retest report.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { ApiClient } from '../shared/apiClient.js';
import { registerTestUser, type TestUser } from '../shared/testUser.js';

describe('day templates API (POST/GET/PUT/DELETE /api/templates)', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await registerTestUser();
  });

  it('a brand-new user has zero templates until they create one', async () => {
    const res = await user.client.get('/templates');
    expect(res.status).toBe(200);
    expect(res.body.templates).toEqual([]);
  });

  it('POST creates a template, auto-generating an id when none is supplied', async () => {
    const res = await user.client.post('/templates', {
      name: 'Morning Routine',
      description: 'Start the day right',
      slots: { '07:00': { title: 'Stretch', category: 'Health' } },
    });
    expect(res.status).toBe(201);
    expect(res.body.template.id).toBeTruthy();
    expect(res.body.template.name).toBe('Morning Routine');
    expect(res.body.template.description).toBe('Start the day right');
    expect(res.body.template.slots['07:00']).toMatchObject({ title: 'Stretch', category: 'Health', planned: 30 });
  });

  it('an empty or missing name is rejected with 400, not silently defaulted', async () => {
    const empty = await user.client.post('/templates', { name: '', slots: {} });
    expect(empty.status).toBe(400);

    const whitespace = await user.client.post('/templates', { name: '   ', slots: {} });
    expect(whitespace.status).toBe(400);

    const missing = await user.client.post('/templates', { slots: {} });
    expect(missing.status).toBe(400);
  });

  it('slot sanitization: a non-digit time key is dropped, planned is always forced to 30, category defaults to General', async () => {
    const res = await user.client.post('/templates', {
      name: 'Sanitize Me',
      slots: {
        '09:00': { title: 'Valid Slot', category: 'Work', planned: 999 },
        'not-a-time': { title: 'Should be dropped' },
        '10:00': { title: 'No category given' },
      },
    });
    expect(res.status).toBe(201);
    const slots = res.body.template.slots;
    expect(Object.keys(slots).sort()).toEqual(['09:00', '10:00']);
    expect(slots['09:00'].planned).toBe(30); // forced, ignores the 999 sent
    expect(slots['10:00'].category).toBe('General'); // defaulted
  });

  /**
   * Finding 43 (Medium) — FIXED in `cbb27fd`. `sanitizeSlots()` originally validated slot keys with
   * `/^\d{2}:\d{2}$/` (digit shape only), letting `25:99`, `24:00`, and `09:15` through. The fix
   * tightens it to `/^(?:[01]\d|2[0-3]):(?:00|30)$/`. Confirmed live and converted from `it.fails()`
   * to a normal test. The boundary cases `00:00` and `23:30` are kept deliberately.
   */
  it('slot sanitization rejects out-of-range or non-30-minute-aligned time keys, and keeps the grid boundaries (Finding 43, fixed)', async () => {
    const res = await user.client.post('/templates', {
      name: 'Range Check',
      slots: {
        '25:99': { title: 'hour and minute both out of range' },
        '24:00': { title: 'hour one past valid range' },
        '09:15': { title: 'valid clock time, not 30-min aligned' },
        '14:45': { title: 'valid clock time, not 30-min aligned (2)' },
        '00:00': { title: 'first grid slot' },
        '23:30': { title: 'last grid slot' },
        '09:00': { title: 'genuinely valid' },
      },
    });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.template.slots).sort()).toEqual(['00:00', '09:00', '23:30']);
  });

  /**
   * Documents actual behaviour, not the doc's claim. `docs/API_DOCUMENTATION.md` (section 6.2)
   * lists a 400 "Template name is required (max 100 characters)" for over-long names, but the
   * server silently truncates to 100 characters and returns 201. The code is the source of truth
   * here, so this asserts truncation and the doc is what needs correcting — filed in the report.
   */
  it('an over-long name is truncated to 100 characters and saved (documented as 400 in the doc; see report)', async () => {
    const res = await user.client.post('/templates', { name: 'x'.repeat(150), slots: {} });
    expect(res.status).toBe(201);
    expect(res.body.template.name).toHaveLength(100);
  });

  it('POSTing with an existing id upserts (updates) rather than creating a duplicate', async () => {
    const created = await user.client.post('/templates', { name: 'Upsert Target', slots: {} });
    const id = created.body.template.id;

    const upserted = await user.client.post('/templates', {
      id,
      name: 'Upsert Target (renamed)',
      slots: { '08:00': { title: 'New Slot' } },
    });
    expect(upserted.status).toBe(201);
    expect(upserted.body.template.id).toBe(id);
    expect(upserted.body.template.name).toBe('Upsert Target (renamed)');

    const listed = await user.client.get('/templates');
    const matches = listed.body.templates.filter((t: any) => t.id === id);
    expect(matches).toHaveLength(1); // not duplicated
    expect(matches[0].name).toBe('Upsert Target (renamed)');
  });

  it('PUT updates only the fields provided, leaving the rest untouched', async () => {
    const created = await user.client.post('/templates', {
      name: 'Partial Update Target',
      description: 'Original description',
      slots: { '09:00': { title: 'Keep me' } },
    });
    const id = created.body.template.id;

    const updated = await user.client.request('PUT', `/templates/${id}`, { name: 'New Name Only' });
    expect(updated.status).toBe(200);
    expect(updated.body.template.name).toBe('New Name Only');
    expect(updated.body.template.description).toBe('Original description'); // untouched
    expect(updated.body.template.slots['09:00']).toBeTruthy(); // untouched
  });

  it('PUT with an empty name is rejected with 400 and does not clear the existing name', async () => {
    const created = await user.client.post('/templates', { name: 'Do Not Clear Me', slots: {} });
    const id = created.body.template.id;

    const res = await user.client.request('PUT', `/templates/${id}`, { name: '' });
    expect(res.status).toBe(400);

    const stillThere = await user.client.get('/templates');
    const found = stillThere.body.templates.find((t: any) => t.id === id);
    expect(found.name).toBe('Do Not Clear Me');
  });

  it('PUT on a non-existent id returns 404', async () => {
    const res = await user.client.request('PUT', '/templates/tmpl_does_not_exist', { name: 'X' });
    expect(res.status).toBe(404);
  });

  it('DELETE removes the template and a repeat DELETE returns 404', async () => {
    const created = await user.client.post('/templates', { name: 'Delete Me', slots: {} });
    const id = created.body.template.id;

    const first = await user.client.delete(`/templates/${id}`);
    expect(first.status).toBe(200);

    const listed = await user.client.get('/templates');
    expect(listed.body.templates.some((t: any) => t.id === id)).toBe(false);

    const second = await user.client.delete(`/templates/${id}`);
    expect(second.status).toBe(404);
  });

  it('DELETE on a non-existent id returns 404', async () => {
    const res = await user.client.delete('/templates/tmpl_never_existed');
    expect(res.status).toBe(404);
  });

  it('the base info endpoint lists the new templates endpoint', async () => {
    const res = await user.client.get('');
    expect(res.body.endpoints?.templates).toMatch(/\/api\/templates/);
  });
});
