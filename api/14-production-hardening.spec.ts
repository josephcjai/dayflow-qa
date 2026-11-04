/**
 * Added 2026-09-17 for commit 1be7769 ("feat: production hardening, HTTPS reverse proxy,
 * database migration decoupling, and process resilience"). Covers the parts of that commit
 * observable through the QA stack as it's normally configured (NODE_ENV=test) — see
 * api/15-production-mode.spec.ts for the parts that only activate when NODE_ENV=production,
 * which needs a dedicated environment (Helmet, the 404 fallback, the payload limit, and the
 * richer health check are unconditional — they apply regardless of NODE_ENV, confirmed against
 * server.ts).
 */
import { describe, it, expect } from 'vitest';
import { ApiClient } from '../shared/apiClient.js';

const api = new ApiClient();

describe('Production hardening — Helmet, 404 fallback, health check, payload limit', () => {
  it('every response carries Helmet security headers', async () => {
    const res = await api.get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-dns-prefetch-control']).toBe('off');
    // CSP allows Google's own origins (needed for Sign-In) plus 'unsafe-inline' for scripts/styles
    // — confirmed present, not asserting a full policy match since that's an implementation detail
    // Helmet may reformat.
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(res.headers['content-security-policy']).toMatch(/accounts\.google\.com/);
  });

  it('GET /api/health now reports live database connectivity, not just process liveness', async () => {
    const res = await api.get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('online');
    expect(res.body.database).toBe('connected');
    expect(res.body.service).toBe('DayFlow API Server');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('an unmatched /api route gets a clean, structured 404 instead of falling through to the SPA/static handler', async () => {
    const res = await api.get('/totally-not-a-real-route');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/API route not found: GET \/api\/totally-not-a-real-route/);
  });

  it('a request body over the 200kb limit is rejected with 413, not left to hang or crash the process', async () => {
    const oversized = JSON.stringify({ text: 'a'.repeat(250_000) });
    const res = await api.rawRequest('POST', '/auth/register', oversized);
    expect(res.status).toBe(413);
  });

  // UPDATE 2026-09-28 (2565f4b): the root endpoint's version was deliberately bumped 2.4.0 -> 2.5.0
  // alongside the v2.5.0 release, so this hard-coded expectation was updated to match (an expected
  // consequence of an intentional change, not a regression). The health endpoint was NOT bumped —
  // see the known-defect marker below.
  //
  // UPDATE 2026-10-06 (7b4dd01): bumped 2.7.0 -> 2.8.0 for the v2.8.0 release (version-only change).
  // UPDATE 2026-10-04 (ecb20a5): bumped 2.6.0 -> 2.7.0 for the v2.7.0 release (version-only change).
  // UPDATE 2026-09-30 (21b96d5): bumped again, 2.5.0 -> 2.6.0, for the v2.6.0 release. Same
  // intentional-bump situation, not a regression — this hard-coded expectation needs updating on
  // every version release; that's expected maintenance for this test, not suite fragility.
  // UPDATE 2026-11-02 (464aa4d): bumped 2.8.0 -> 2.9.0 for the v2.9.0 release.
  // UPDATE 2026-11-04 (a5d5aff): bumped 2.9.0 -> 2.10.0 for the v2.10.0 release.
  it('the base info endpoint reflects the new version and the Google auth endpoint', async () => {
    const res = await api.get('');
    expect(res.body.version).toBe('2.10.0');
    expect(res.body.endpoints.auth).toMatch(/POST \/google/);
  });

  // UPDATE 2026-09-30 (3fbf84e): Finding 37 fixed — server.ts now derives both endpoints from a
  // single `APP_VERSION` constant, so `GET /api` and `GET /api/health` can no longer drift apart.
  // Confirmed live: "expected to fail, but passed"; converted to a normal `it`.
  //
  // UPDATE 2026-09-30 (21b96d5): version bumped again to 2.6.0 for the v2.6.0 release; hard-coded
  // expectation updated to match. The two endpoints still agree (confirmed live), which is the
  // actual point of this test — the exact version number is secondary.
  // UPDATE 2026-11-02 (464aa4d): bumped 2.8.0 -> 2.9.0 for the v2.9.0 release.
  // UPDATE 2026-11-04 (a5d5aff): bumped 2.9.0 -> 2.10.0 for the v2.10.0 release.
  it('the health endpoint and the base info endpoint report the same service version (Finding 37, fixed)', async () => {
    const root = await api.get('');
    const health = await api.get('/health');
    expect(health.body.version).toBe(root.body.version);
    expect(root.body.version).toBe('2.10.0');
  });
});
