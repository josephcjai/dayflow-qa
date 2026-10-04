# DayFlow QA — Retest of Findings 43 & 44, Dev Reply Verification, and Production Readiness — 2026-10-04

Engineering replied to the 2026-10-04 multi-select/bulk/cloud-templates report with fix commit
`cbb27fd` ("fix(templates,api): fix offline day template persistence and slot key validation (Findings 43,
44)"). This round verifies each claimed fix against the live stack, checks the accompanying documentation,
and assesses production readiness of the deployed build.

**Verdict: both findings are fixed and verified. Recommend promoting.** One documentation inaccuracy
remains (over-long template names), which is low-severity and does not block release.

| | |
|---|---|
| **Prepared** | 2026-10-04 |
| **Commit tested** | `cbb27fdf8379e754276e99d52ec737d00ab8b362` (`main`) |
| **Previous pin** | `0b76ab385ee6bc7bb271966c145dec5f11a8bb7e` |
| **Environment** | `dayflow-qa` isolated stack, the opt-in `NODE_ENV=production` containers, and read-only inspection of `dayflow-api-prod` / `dayflow-web-prod` |

## Summary of results

| # | Item | Severity | Verdict |
|---|---|---|---|
| **44** | Editing or deleting an existing day template during an outage is undone on reload | High | ✅ **Fixed, verified** (incl. server-side recovery) |
| **43** | Template slot key validated by digit shape only | Medium | ✅ **Fixed, verified** |
| — | `docs/API_DOCUMENTATION.md` for `/api/templates` | — | ✅ Added; ⚠️ one inaccuracy (see below) |
| — | Cache-busting `?v=2.9.21` | — | ✅ Consistent (39 references) |
| — | Production containers serve the fix | — | ✅ Verified |
| — | Production-mode suite | — | ✅ 14/14 |
| — | Full regression | — | ✅ 249/249, two runs |

**Regression: 147 API + 102 E2E = 249 checks, two full runs, both fully passing.** The two runs overlapped
for part of the second run because of an accidental concurrent launch on my side; both still passed, but
the timings in run 2 are inflated. A clean single-run confirmation is not required given identical results.

## Finding 44 (High) — Fixed

**Dev fix.** Added a per-user `dayflow_pending_templates_<user>` queue. Edits and deletes are recorded
before the background sync. `syncDayTemplatesFromApi()` now:
- removes pending-delete templates from the server list before merging, so they cannot resurrect;
- overlays pending-save local versions over stale server copies;
- retries both against the server on each sync;
- treats a fetch failure as "do nothing" (no overwrite).

**Verified.**
- Renaming an existing template during an outage: the name survives reload, and the **server copy is
  updated after recovery** (checked directly against `GET /api/templates`, not only the UI).
- Deleting an existing template during an outage: it stays deleted after reload, and is **removed from
  the server after recovery**.
- Creating a new template during an outage still survives (regression check, unchanged).
- Stable across three repeated runs of the Finding 44 tests.

## Finding 43 (Medium) — Fixed

**Dev fix.** Slot-key regex tightened from `/^\d{2}:\d{2}$/` to `/^(?:[01]\d|2[0-3]):(?:00|30)$/`.

**Verified live** with a template containing `25:99`, `24:00`, `09:15`, `14:45`, `00:00`, `23:30`, `09:00`:
only `00:00`, `09:00`, and `23:30` were kept. Out-of-range hours, and times not aligned to the 30-minute
grid, are dropped; both grid boundaries are retained.

## Documentation

Section 6 of `docs/API_DOCUMENTATION.md` now documents all four `/api/templates` endpoints with request
and response shapes, error codes, and user-isolation behavior. Good coverage.

**One inaccuracy to correct (Low):** section 6.2 lists a `400` error with the message
"Template name is required (max 100 characters)" for over-long names. The server does not reject these. It
silently truncates the name to 100 characters and returns `201 Created`. Verified live with a 150-character
name, which came back as 100 characters. Either the doc should describe truncation, or the server should
reject over-long names. The current code truncates, and the QA suite asserts that behavior.

## Production readiness

Read-only checks against the running production stack (no containers were modified by QA):

| Check | Result |
|---|---|
| `dayflow-api-prod` health (`https://localhost/api/health`) | ✅ `online`, `database: connected`, `version: 2.6.0` |
| `dayflow-api-prod` status | ✅ `Up (healthy)` |
| Compiled `templateRoutes.js`: production vs QA build of the pinned commit | ✅ Logically identical. Only difference is CRLF line endings from the Windows build, which is harmless. |
| `dayflow-web-prod` serves the new frontend | ✅ `app.js?v=2.9.21`; `settings.js` contains the pending-templates queue |
| `/api/templates` unauthenticated on production | ✅ `401` |
| Cache-busting across the checkout | ✅ `?v=2.9.21`, 39 references, none stale |
| Production-mode suite (`NODE_ENV=production`) | ✅ 14/14 (Swagger gated, version consistency, password flows) |
| `contract:check` / `schema:check` | ✅ Clean |

**Note on the deployed build:** `dayflow-api-prod` runs code equivalent to the reviewed commit, so
production is not running an unreviewed variant. This is confirmed by comparing the compiled output, not by
trusting the deployment notes.

**Notes for the dev team (not blocking):**
- The Windows build produces CRLF line endings in compiled output, while the Linux production build does
  not. Harmless, but it means byte-level checksums of artifacts will differ across environments.
- `APP_VERSION` remains `2.6.0` while the asset version is `2.9.21`. This is consistent with the
  project's convention of bumping the version only at release tags, so no change is required.

## Recommendation

**Promote.** Both findings are fixed and verified against the live behavior, the production build matches
the reviewed code, and the production-mode suite passes. The only open item is the doc inaccuracy on
over-long names, which is documentation-only and can be corrected in the next doc pass.

## Method

Read the fix diff first and reviewed the pending-queue logic for failure paths. Specifically checked that a
failed fetch cannot overwrite local state and that a failed retry keeps the local version. Verified each
finding with a live probe before changing any test. Converted the two Finding 44 `test.fail()` markers and
the Finding 43 `it.fails()` marker to normal tests. Added a server-side assertion to each recovery test,
because a fix that only updates local storage would still leave the cloud out of date. Compared production
artifacts against the QA build read-only, and used a line-ending-insensitive diff to confirm they match.
