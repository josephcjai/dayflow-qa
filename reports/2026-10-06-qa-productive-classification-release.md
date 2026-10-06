# DayFlow QA — Productive Classification, Work Effectiveness, and Release Readiness — 2026-10-06

**Verdict: Hold promotion of `ff54b82`.** The new features work as designed in every UI path I tested, and
the regression suite is clean. But the release has one data-loss defect at the API, the cached-asset version
was not bumped, and the deployment runbook does not cover the new column migration. Those three need fixing
before promotion.

| | |
|---|---|
| **Prepared** | 2026-10-06 |
| **Commit tested** | `ff54b82266180e8698a9ea39d5a7e828cc1944ac` (`main`, the latest dev code) |
| **Previously tested** | `1090cd1` (sync-race fix) |
| **Release tag** | `v2.7.0` now resolves to `a094f6b`, which is **before** this feature commit. It does not contain the productive feature. |

## What is new in this commit

- **Per-slot productive flag** (`isProductive`): a checkbox in the task editor, a bulk toggle in the bulk-action
  bar, and a new `schedule_slots.is_productive` column.
- **Work Effectiveness KPI** on the analytics view: productive actual minutes as a share of total actual minutes.
- **Productive categories** in Settings (pills), with a "⚡ High Impact" badge in analytics.
- **Two-column Settings layout**.

## Results

| Area | Result |
|---|---|
| Full regression, run 1 | ✅ 152 API + 109 E2E, no retries |
| Full regression, run 2 | ✅ 152 API + 109 E2E, no retries |
| Finding 44 recovery tests (sync-race fix) with retries disabled, 4 runs × 2 tests | ✅ 8 of 8. The settings change did not touch the sync code. |
| Productive checkbox persists to the server and survives reload | ✅ |
| Explicit "not productive" saved as `false`, not as the category default | ✅ |
| Bulk productive toggle (first press clears, second press marks) | ✅ Expected behaviour: New Learning slots start productive by category, so the first press clears them. |
| Work Effectiveness KPI: productive share, `50%` case, `0%` when nothing is logged (not NaN) | ✅ |
| Productive category pills persist across reload | ✅ |
| Quick status change keeps an explicit productive choice (UI path) | ✅ |
| Production-mode suite | ✅ 14/14 |
| Migrations re-run on QA database | ✅ Idempotent |
| Contract, schema, typecheck | ✅ |
| Production-named endpoints (read-only) | ✅ `version 2.7.0`, unauthenticated `/api/templates` → 401, `/docs` → 404 |

## Finding 45 (Medium, API): a save that omits `isProductive` erases the stored choice

**Confirmed live** (`POST /api/schedule/slot`, then `GET /api/schedule/week/...`):

| Save sent | Stored value afterward |
|---|---|
| `isProductive: true` | `true` |
| *(field omitted)* | **`undefined`** (true was erased) |
| `isProductive: false` | `false` |
| *(field omitted)* | **`undefined`** (false was erased) |
| `isProductive: "yes"` (non-boolean) | **`undefined`** |

**Why it matters.** A slot with no stored value uses the category default (Work and Learning count as productive).
So an explicit "not productive" choice reverts to productive, and it silently changes the Work Effectiveness figure.

**Cause.** The upsert sets `is_productive = EXCLUDED.is_productive` on every save, and the route passes `null` when
the field is missing or not a boolean. An omitted field should mean "leave unchanged".

**Who is exposed.** Any client that does not send the field. The current UI always sends it, which is why the
UI tests pass. But a browser still running the previous JavaScript does not send it, so any save from that
browser erases classifications. That is what makes Finding 45 a release issue, combined with the next finding.

**Fix direction.** Only write the column when the field is a boolean. Use `COALESCE($n, is_productive)` in the
upsert so an omitted value keeps the stored one. Add an explicit way to clear the flag if that is needed.

**Coverage.** `api/17-productive-classification.spec.ts`. The defect is an `it.fails()` marker, and it will flip
loudly once fixed.

## Release risk: the cached asset version was not bumped (blocking)

The feature changes five JavaScript files (`analytics.js`, `app.js`, `grid.js`, `modal.js`, `settings.js`), but the
cache-busting version is still `?v=2.9.22`, the same value as the previous build. Returning users can keep running the previous JavaScript, which does not send the flag. Their
saves then trigger Finding 45 on every edit. The fix is to bump the asset version (for example to `2.9.23`) across
`index.html` and all modules, consistent with the convention used in earlier releases.

## Deployment risk: the schedule fails to load until the migration runs (blocking)

**Confirmed live.** Before the migration ran on the QA database, `GET /api/schedule/week/...` returned
`{"error":"column s.is_productive does not exist"}`. The schedule would not load at all. Migrations are not run at
server startup; they run only through `npm run migrate`.

Re-running the migration fixed it, and the migration is idempotent. But the **v2.7.0 runbook documents only the
`user_day_templates` migration**, not `schedule_slots.is_productive`. The runbook must:

- list the new column and its migration;
- require the migration to run **before** the API reload (the runbook currently orders it correctly for the
  templates table, which must also be kept);
- include the new column in the rollback notes. Rolling back to `v2.6.0` leaves the column in place, which is
  harmless because `v2.6.0` never reads it.

## Tag: the release does not contain this feature

`v2.7.0` now resolves to `a094f6b`, which is one commit before `ff54b82`. Anyone who deploys the tag does not get the
productive feature. This tag has now been moved twice after QA sign-off. Please cut a new tag at the commit you
intend to ship (for example `v2.8.0`, since this adds a user-visible feature) and do not move `v2.7.0` again.

## Documentation gap

`docs/API_DOCUMENTATION.md` does not describe the `isProductive` field on `POST /api/schedule/slot` or on
`GET /api/schedule/week/...`. Contract checks cannot catch this, since they compare the copy with the same stale
document.

## Recommendation

**Hold promotion of `ff54b82` until these are done:**

1. Fix Finding 45 server-side (an omitted field keeps the stored value), or explicitly accept the risk in writing.
2. Bump the cache-busting asset version across `index.html` and all modules.
3. Document the `is_productive` migration and its ordering in the runbook, and update the rollback notes.
4. Cut a new release tag at the intended commit, and stop moving tags.
5. Document `isProductive` in the API documentation.

After those, QA will re-run the regression (two full runs), the zero-retry recovery checks, the production-mode suite,
and the read-only production checks on the final commit.

## Method

Pulled the latest dev commits and read the server and migration diffs before testing. Confirmed the
omitted-field behaviour with direct API probes, then built the QA stack from the pinned commit. Wrote the
productive-classification tests before running them. Investigated each unexpected result before drawing a conclusion:
a bulk-toggle failure traced to a wrong assumption in my test (the default category counts as productive), and the
UI data-loss test that I expected to fail actually passed, which meant the defect is API-level, not UI-level.
Checked which JavaScript build ships the flag, and confirmed the cache-version gap against the diff. The
production-named containers were checked read-only.
