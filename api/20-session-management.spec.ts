/**
 * Added 2026-12-09 for commit 839d2b2 ("security(mobile): complete 9 security handoff items...")
 * — `POST /api/auth/logout` (M2), the first server-side session-revocation endpoint this app has
 * had. Two independent mechanisms, confirmed by reading server/src/routes/authRoutes.ts directly:
 *
 * 1. Default (no `allDevices`, or `allDevices: false`): single-device revocation — the raw JWT is
 *    hashed and inserted into a `revoked_tokens` denylist row (checked on every subsequent request
 *    by authMiddleware). Only that exact token is affected; a second, independently-issued token
 *    for the same account keeps working.
 * 2. `allDevices: true`: global revocation — bumps the user's `token_version` column. Every
 *    existing token for that account (including the one used to call /logout itself) immediately
 *    fails authMiddleware's token-version check on its very next use.
 *
 * Two logged-in "devices" for the same account are simulated with two independent
 * POST /auth/login calls for the same credentials (each issues its own JWT, same starting
 * tokenVersion) rather than two separate registered users.
 */
import { describe, it, expect } from 'vitest';
import { ApiClient } from '../shared/apiClient.js';
import { registerTestUser } from '../shared/testUser.js';

const api = new ApiClient();

describe('POST /api/auth/logout — server-side session revocation', () => {
  it('rejects an unauthenticated call with 401', async () => {
    const res = await api.post('/auth/logout', {});
    expect(res.status).toBe(401);
  });

  it('single-device logout revokes only that token; a second session for the same account is unaffected', async () => {
    const u = await registerTestUser();
    const deviceA = u.client; // token issued at registration
    const loginB = await api.post('/auth/login', { email: u.email, password: u.password });
    expect(loginB.status).toBe(200);
    const deviceB = api.as(loginB.body.token);

    const logoutA = await deviceA.post('/auth/logout', {});
    expect(logoutA.status).toBe(200);
    expect(logoutA.body.message).toMatch(/signed out successfully/i);

    const afterLogoutA = await deviceA.get('/categories');
    expect(afterLogoutA.status).toBe(401);
    expect(afterLogoutA.body.error).toMatch(/session expired or invalidated/i);

    const stillA_B = await deviceB.get('/categories');
    expect(stillA_B.status).toBe(200);
  });

  it('allDevices:true revokes every existing token for the account, including the one that called it', async () => {
    const u = await registerTestUser();
    const deviceA = u.client;
    const loginB = await api.post('/auth/login', { email: u.email, password: u.password });
    const deviceB = api.as(loginB.body.token);

    expect((await deviceB.get('/categories')).status).toBe(200);

    const logoutAll = await deviceA.post('/auth/logout', { allDevices: true });
    expect(logoutAll.status).toBe(200);
    expect(logoutAll.body.message).toMatch(/signed out from all devices/i);

    const afterA = await deviceA.get('/categories');
    expect(afterA.status).toBe(401);
    const afterB = await deviceB.get('/categories');
    expect(afterB.status).toBe(401);
  });

  it('logging out twice with the same token is a harmless no-op, not a 500', async () => {
    const u = await registerTestUser();
    expect((await u.client.post('/auth/logout', {})).status).toBe(200);
    // The token is already revoked, so this second call never even reaches authMiddleware's
    // success path — it should fail cleanly with 401, not throw on the ON CONFLICT DO NOTHING insert.
    const second = await u.client.post('/auth/logout', {});
    expect(second.status).toBe(401);
  });
});
