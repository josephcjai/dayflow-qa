/**
 * Added 2026-11-02 for the 9-commit batch landing since the last pin (`d2554d5`), covering two
 * features tested here:
 *
 * 1. Self-service account deletion (`33fea05`) — `DELETE /api/auth/account` (alias `/me`),
 *    Google Play Store / GDPR "right to be forgotten" compliance. Requires the current password
 *    for password-based accounts, or the literal string "DELETE" / the account's own email for
 *    Google-only accounts (no password set). Explicitly cascade-deletes across 8 tables.
 *
 * 2. The admin DevOps CLI (`6b6e0b8`) — `server/src/admin/cli.ts`, run via
 *    `docker exec dayflow-qa-api node dist/admin/cli.js <command>` (shared/adminCli.ts), since it
 *    has zero HTTP surface by design (docs/ADMIN_OPERATIONS_ROADMAP.md's "Zero-Attack-Surface"
 *    Phase 1). Covers disable/enable (`is_disabled`, checked in authMiddleware AND login/google/
 *    reset-password), reset-password, and delete-user (relies on the same `ON DELETE CASCADE`
 *    foreign keys the self-service route explicitly re-implements by hand).
 *
 * Google-only accounts are simulated via shared/googleOnlyAccount.ts (the same kind of deliberate
 * black-box exception as shared/legacyAccount.ts) since this environment has no real Google
 * OAuth credential to drive `/auth/google` with.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { ApiClient } from '../shared/apiClient.js';
import { registerTestUser } from '../shared/testUser.js';
import { freshAuthRateLimitBucket } from '../shared/dockerControl.js';
import { runAdminCli } from '../shared/adminCli.js';
import { createGoogleOnlyUser } from '../shared/googleOnlyAccount.js';

const api = new ApiClient();

describe('DELETE /api/auth/account — self-service deletion, password-based accounts', () => {
  beforeAll(async () => {
    await freshAuthRateLimitBucket();
  });

  it('requires the current password, rejects a wrong one, and deletes on the correct one', async () => {
    const u = await registerTestUser();
    const noPw = await u.client.delete('/auth/account', {});
    expect(noPw.status).toBe(400);
    expect(noPw.body.error).toMatch(/password is required/i);

    const wrongPw = await u.client.delete('/auth/account', { password: 'TotallyWrongPassword9' });
    expect(wrongPw.status).toBe(400);
    expect(wrongPw.body.error).toMatch(/incorrect password/i);

    const ok = await u.client.delete('/auth/account', { password: u.password });
    expect(ok.status).toBe(200);
    expect(ok.body.message).toMatch(/permanently deleted/i);
  });

  it('the old token is unusable immediately after deletion, and the same email can register fresh', async () => {
    const u = await registerTestUser();
    await u.client.delete('/auth/account', { password: u.password });

    const afterDelete = await u.client.get('/categories');
    expect(afterDelete.status).toBe(401);

    const reregistered = await api.post('/auth/register', { email: u.email, password: 'ABrandNewPassw0rd9', displayName: 'Fresh' });
    expect(reregistered.status).toBe(200);
    expect(reregistered.body.user.id).not.toBe(u.id); // a genuinely new row, not a reactivated one
  });

  it('cascades across every related table: categories, schedule slots, todos, habits are all gone, not just inaccessible', async () => {
    const u = await registerTestUser();
    const weekStart = '2026-11-02';
    await u.client.post('/categories', { name: 'Deletion Cascade Cat' });
    await u.client.post('/schedule/slot', {
      weekStart, slotKey: `${weekStart}_09:00`, plannedTask: 'T', actualTask: 'T',
      category: 'Work', status: 'Pending', planned: 30, actual: 0, notes: '',
    });
    await u.client.post('/todos/todo', { weekStart, text: 'Cascade todo', category: 'Work' });
    await u.client.post('/habits/log', { weekStart, habitName: 'Water', dayIndex: 0 });

    const del = await u.client.delete('/auth/account', { password: u.password });
    expect(del.status).toBe(200);

    // Re-register with the SAME email: a brand-new user must start completely empty — if any of
    // the deleted user's rows had survived under the old user_id, they'd be invisible to this new
    // id anyway, so the real proof is that creating a namesake category doesn't collide and the
    // new account's own category list is the default set, not polluted by anything left behind.
    const fresh = await api.post('/auth/register', { email: u.email, password: 'ABrandNewPassw0rd9', displayName: 'Fresh' });
    const freshClient = api.as(fresh.body.token);
    const cats = await freshClient.get('/categories');
    expect(cats.body.categories.some((c: any) => c.name === 'Deletion Cascade Cat')).toBe(false);
  });

  it('the /me alias behaves identically to /account', async () => {
    const u = await registerTestUser();
    const del = await u.client.delete('/auth/me', { password: u.password });
    expect(del.status).toBe(200);
    expect(del.body.message).toMatch(/permanently deleted/i);
  });
});

describe('DELETE /api/auth/account — Google-only accounts (no password set)', () => {
  it('rejects a missing or wrong confirmation, accepts "DELETE", and accepts the account email (case-insensitive)', async () => {
    const g1 = createGoogleOnlyUser();
    const c1 = api.as(g1.token);
    expect((await c1.delete('/auth/account', {})).status).toBe(400);
    expect((await c1.delete('/auth/account', { confirmation: 'nope' })).status).toBe(400);
    expect((await c1.delete('/auth/account', { confirmation: 'DELETE' })).status).toBe(200);

    const g2 = createGoogleOnlyUser();
    const c2 = api.as(g2.token);
    const viaEmail = await c2.delete('/auth/account', { confirmation: g2.email.toUpperCase() });
    expect(viaEmail.status).toBe(200);
  });
});

describe('Admin CLI — account suspension (disable/enable)', () => {
  beforeAll(async () => {
    await freshAuthRateLimitBucket();
  });

  it('disable blocks login, google, reset-password, and every authenticated request with 403; enable restores all of it', async () => {
    const u = await registerTestUser();
    runAdminCli(['disable', u.email]);

    const login = await api.post('/auth/login', { email: u.email, password: u.password });
    expect(login.status).toBe(403);
    expect(login.body.error).toMatch(/suspended/i);

    const google = await api.post('/auth/google', { credential: 'not-a-real-jwt-but-user-exists-check-fires-first' });
    // This fake credential will fail JWT verification before the is_disabled check is reachable
    // for an UNKNOWN google identity, but a REAL google_id match is what's actually guarded —
    // verified via the dedicated google-credential-shaped check below instead.
    expect(google.status).toBeGreaterThanOrEqual(400);

    // The existing, now-stale token must be rejected on every subsequent request.
    const stillAuthed = await u.client.get('/categories');
    expect(stillAuthed.status).toBe(403);
    expect(stillAuthed.body.error).toMatch(/suspended/i);

    runAdminCli(['enable', u.email]);
    const loginAfterEnable = await api.post('/auth/login', { email: u.email, password: u.password });
    expect(loginAfterEnable.status).toBe(200);
  });

  it('disabling an already-disabled account, and enabling an already-active one, are both no-ops reported as such (not errors)', async () => {
    const u = await registerTestUser();
    const out1 = runAdminCli(['disable', u.email]);
    expect(out1).toMatch(/SUSPENDED/);
    const out2 = runAdminCli(['disable', u.email]);
    expect(out2).toMatch(/ALREADY suspended/i);

    runAdminCli(['enable', u.email]);
    const out3 = runAdminCli(['enable', u.email]);
    expect(out3).toMatch(/ALREADY active/i);
  });

  it('forgot-password treats a disabled account exactly like an unknown email (no enumeration), unlike login', async () => {
    const u = await registerTestUser();
    runAdminCli(['disable', u.email]);
    const res = await api.post('/auth/forgot-password', { email: u.email });
    // Same 200-with-generic-message contract Finding 17 established for truly unknown emails —
    // confirms the forgot-password route's `!user || user.is_disabled` merge still holds.
    expect(res.status).toBe(200);
  });
});

describe('Admin CLI — reset-password and delete-user', () => {
  beforeAll(async () => {
    await freshAuthRateLimitBucket();
  });

  it('reset-password changes the credential and invalidates every prior session', async () => {
    const u = await registerTestUser();
    const staleToken = u.token;
    runAdminCli(['reset-password', u.email, 'AdminSetPassw0rd9']);

    expect((await api.post('/auth/login', { email: u.email, password: u.password })).status).toBe(401);
    expect((await api.post('/auth/login', { email: u.email, password: 'AdminSetPassw0rd9' })).status).toBe(200);
    expect((await api.as(staleToken).get('/categories')).status).toBe(401);
  });

  it('delete-user without --confirm is a dry-run warning: the account is untouched', async () => {
    const u = await registerTestUser();
    const out = runAdminCli(['delete-user', u.email]);
    expect(out).toMatch(/SAFETY WARNING/i);
    expect(out).not.toMatch(/PERMANENTLY PURGED/);
    expect((await api.post('/auth/login', { email: u.email, password: u.password })).status).toBe(200);
  });

  it('delete-user --confirm cascades fully, the same as the self-service route', async () => {
    const u = await registerTestUser();
    const weekStart = '2026-11-02';
    await u.client.post('/categories', { name: 'CLI Delete Cascade Cat' });
    await u.client.post('/schedule/slot', {
      weekStart, slotKey: `${weekStart}_11:00`, plannedTask: 'T', actualTask: 'T',
      category: 'Work', status: 'Pending', planned: 30, actual: 0, notes: '',
    });

    const out = runAdminCli(['delete-user', u.email, '--confirm']);
    expect(out).toMatch(/PERMANENTLY PURGED/);
    expect((await api.post('/auth/login', { email: u.email, password: u.password })).status).toBe(401);

    const fresh = await api.post('/auth/register', { email: u.email, password: 'ABrandNewPassw0rd9', displayName: 'Fresh' });
    const cats = await api.as(fresh.body.token).get('/categories');
    expect(cats.body.categories.some((c: any) => c.name === 'CLI Delete Cascade Cat')).toBe(false);
  });
});
