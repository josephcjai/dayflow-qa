# DayFlow QA — Custom Task Categories, Security Hardening, and Complete Retest — 2026-10-07

Six new commits landed on `main` since the last pin (`7b4dd01`), the largest of which — `8e8ee1a`
("feat(categories): implement custom task categories with soft-deletion, system protection, and
color/icon customization") — replaces the fixed, hard-coded category list used throughout the app with a
real, per-user, PostgreSQL-backed CRUD resource. Two follow-up commits fix a login-blocking bug and a
cross-user isolation issue the feature introduced. A separate commit (`0dcc21b`) resolves the `proxy-addr`
advisory from the last round, adds backend UUID validation, and upgrades the dependency's Docker base image
to Node 22.

**Verdict: the categories feature works correctly in every path tested, but it carries two High-severity
defects that need fixing before promotion, and the Node 22 fix does not reach real production as
deployed.** All new and modified test coverage was written before running the full pass, per the standing
rule that new functionality gets tests before it gets graded.

| | |
|---|---|
| **Prepared** | 2026-10-07 |
| **Commit tested** | `75f28e2eee42eedfb03126d83c717d1d97622311` (`main`, the latest dev code) |
| **Previous pin** | `7b4dd012fc5808df23463b603d32ec71c2a32b39` |
| **New commits reviewed** | `09cdc17` (docs), `0dcc21b` (security/UUID fix), `8e8ee1a` (categories feature), `839f882` (docs), `b0ce8c2` (login-gate fix), `75f28e2` (isolation/restore fix) |
| **Environment** | `dayflow-qa` stack rebuilt on Node 22 (matching the dev Dockerfile), with migrations applied |

## Summary of results

**Regular suite: 292 checks passing** (175 API across 4 batches + 117 E2E across 11 batches), run twice
with identical results, with 2 known-defect markers in the API suite (Finding 47) and 2 in E2E (Finding
46 ×2 — rename and create during an outage). Production-mode suite: 14/14. Contract and schema checks
clean (8 tables now). `npm audit` on the server image: 0 vulnerabilities (was 1 critical, 3 moderate).

| # | Item | Severity | Verdict |
|---|---|---|---|
| **46** | A category change made during an outage is silently undone on the next sync — including a brand-new category | **High** | ❌ **New — open** |
| **47** | `PUT /api/categories/:id` can archive the protected system "General" category; `DELETE` correctly refuses | **High** | ❌ **New — open** |
| — | Node 22 Docker upgrade does not reach real production (PM2-on-host deployment) | — | ⚠️ Process gap, see below |
| — | `proxy-addr` critical advisory | — | ✅ Fixed, verified (0 vulnerabilities) |
| — | Backend UUID 400 validation (habits, todos) | — | ✅ Fixed, verified |
| — | Login-gate-blocking syntax/reference error (`b0ce8c2`) | — | ✅ Fixed, regression holds |
| — | Category isolation across a user switch without reload (`75f28e2`) | — | ✅ Fixed, verified |
| — | Category CRUD, soft-delete/restore, system protection (everything except Finding 47) | — | ✅ Works |
| — | Dynamic category integration (task modal, bulk menu, cascading rename) | — | ✅ Works |
| — | `docs/API_DOCUMENTATION.md` does not cover `/api/categories` | — | ⚠️ Doc gap, not blocking |

## Finding 46 (High, New) — A category change made during an outage is silently undone on the next sync

**Where:** `src/js/state.js`, `syncCategoriesWithApi()`, called on every login.

**What a user sees.** Rename a category, archive one, restore one, or even create a brand-new one, during
a brief network interruption. It applies instantly and looks successful. The very next login — not even an
outage-specific event, just the normal login flow — silently reverts it, with no error.

**Confirmed live**, by aborting `**/api/categories/**` requests mid-action and reloading:

| Action | Local state right after | State after reload |
|---|---|---|
| Rename an existing category | "Renamed During Outage" | **Reverted to the original name** |
| Create a brand-new category | "Created During Outage" | **Gone entirely** |

**Root cause.** `syncCategoriesWithApi()` fetches the server's list and does
`STATE.categories = serverCategories` unconditionally, with **no pending-save queue at all** — not even the
kind `syncDayTemplatesFromApi()` now uses to protect a template created during an outage (the fix for the
earlier Finding 44). Every category mutation (create, rename, archive, restore, toggle-productive) follows
the same pattern: update local state optimistically, show a success toast, then sync to the server in the
background with only `console.warn` on failure. There is no mechanism of any kind to protect that change
from being overwritten by a later sync. This makes the categories feature **more exposed than the
pre-fix Finding 44 was** — that one at least protected a brand-new template via an "upload if the id is
unknown to the server" check; nothing analogous exists here.

**Suggested fix direction.** Apply the exact pattern already proven twice in this codebase (schedule slots,
then day templates): a small pending-changes queue, checked and re-applied by `syncCategoriesWithApi()`
before it commits the server's response to local state, with automatic retry on the next sync.

**Coverage added.** Two `test.fail()` markers in `e2e/custom-categories.spec.ts` (rename-during-outage,
create-during-outage). Stable across two full runs.

## Finding 47 (High, New) — `PUT` can archive the protected system category; `DELETE` correctly refuses

**Where:** `server/src/routes/categoryRoutes.ts`.

`DELETE /api/categories/:id` correctly blocks archiving the system default category ("General"):

```json
{"error": "Cannot delete the system default category \"General\""}
```

But `PUT /api/categories/:id` has no equivalent check. Sending `{ "isArchived": true }` archives it anyway,
through the same generic `COALESCE` update that handles ordinary field edits — confirmed live against the
real database:

```
PUT /categories/<General's id> {"isArchived":true} -> HTTP 200
{"category":{"name":"General","isSystem":true,"isArchived":true,...}}
```

Once archived this way, "General" disappears from every category select in the app (it is the one category
every existing task/todo implicitly falls back to), which is a worse outcome than the rename protection
`PUT` already correctly enforces for the same category.

**Suggested fix direction.** Add the same `isSystem` check `DELETE` already has, to the `isArchived: true`
branch of the `PUT` handler.

**Coverage added.** `it.fails()` in `api/18-custom-categories.spec.ts`.

## Security fixes (`0dcc21b`): verified

- **`proxy-addr` critical advisory:** fixed. `npm audit --omit=dev` on the server image now reports 0
  vulnerabilities (previously 1 critical, 3 moderate).
- **Backend UUID validation for habits and todos:** a malformed id on `DELETE /api/habits/:id` and on
  `PATCH`/`DELETE /api/todos/:id` now returns a clean `400`, confirmed live. Before this fix, a
  client-generated temporary id (previously `Date.now()`, now a real UUID via the new `generateUUID()`
  helper) used while a create was still in flight could reach these routes and fall through to an unguarded
  database query. One pre-existing test in `api/12-todo-patch-fields.spec.ts` asserted the *old* behaviour
  (404 from the unguarded-query fallback) and needed updating to the new, more correct `400` — an expected
  consequence of an intentional fix, not a regression.
- **Note on consistency:** the new `categoryRoutes.ts` gates its own malformed-id check on
  `NODE_ENV === 'production'` (outside production, a bad id falls through to a DB error and becomes a 404
  instead), while the habit and todo routes validate unconditionally. Not filed as a defect — the practical
  difference is only the status code for malformed input outside production — but worth aligning for
  consistency.

## Node 22 Docker upgrade: does not reach the real deployment

The dev `server/Dockerfile` now builds on `node:22-alpine`. But per that file's own neighboring
documentation and the deployment runbooks reviewed in earlier rounds, **DayFlow's actual production
deployment runs directly on the host via PM2** (`pm2 reload dayflow-api`), not inside this Docker image.
Bumping the Docker base image has no effect on the Node version the Lightsail host actually runs, and
none of the runbooks check or upgrade the host's Node version. The dependency fix itself is real and
verified (see above) — the concern is that the *host* environment, which is what production actually runs,
was never addressed and isn't verified by this change.

**Recommendation:** add a step to the deployment runbook that checks the host's `node --version` and
upgrades it if needed, independent of this Docker-only change.

**QA housekeeping:** this suite's own harness (`docker/api.Dockerfile`, owned by `dayflow-qa`, never copied
into the dev repo) was still pinned to `node:20-alpine`, which meant this round's testing would otherwise
have silently run against a different Node version than what the dev team's own Docker image now specifies.
Updated to `node:22-alpine` to match, and confirmed `node --version` inside the running container reports
`v22.23.3`.

## Everything else re-verified

- **Login-gate fix (`b0ce8c2`):** `8e8ee1a` shipped with a syntax/reference error that blocked the login
  gate; `b0ce8c2` fixes it. Confirmed holding — `e2e/login-gate.spec.ts` passes in both full regression
  runs.
- **Category isolation across a user switch without reload (`75f28e2`):** registered as User A, created a
  custom category, logged out (no page reload), registered as User B in the same tab, and confirmed User
  B's category list and task-modal select show no trace of User A's category.
- **Dynamic category integration:** creating a category makes it appear immediately in the task modal's
  category select and the bulk-action category menu (both now rendered from the live category list, not a
  hard-coded one). Renaming a category cascades to every existing schedule slot and todo that used the old
  name — verified directly against the database, not just the UI.
- **System category protection (UI):** "General"'s archive button is disabled, and its name field is
  disabled in the edit modal, both confirmed live.
- **Duplicate name rejection:** creating a category with a name that already exists shows a toast and
  leaves the modal open rather than silently failing.

## Suite housekeeping (what went wrong on the QA side this round)

- **Nearly tested against the in-memory fallback by mistake.** After rebuilding the QA stack at the new
  commit, `GET /api/categories` silently fell back to an in-memory store because `user_categories` didn't
  exist yet — migrations only run via an explicit `npm run migrate` step (confirmed in an earlier round;
  this stack rebuild doesn't run it automatically, and I forgot to run it manually this time). Caught by
  checking the API container's logs rather than trusting a 200 response, and by noticing the returned
  category ids had the `mem_cat_` prefix the in-memory path uses. Findings 46 and 47 were re-verified
  against the real, migrated database afterward — the results were identical either way, but they are only
  reported here because they were re-confirmed against the real path.
- **`test:api` exceeded its own rate-limit budget.** `vitest run` (no batching) ran every `api/*.spec.ts`
  file against one shared container with no reset in between — safe while the suite was small, but a
  careful count found 47 `/api/auth/*` hits (every route under `/api/auth`, not just register/login) across
  just the non-isolated files once this round's additions landed, too close to the 50-attempt edge to
  trust as the suite keeps growing. Split into four batches (`test:api:batch1`-`batch4`) with a
  `stack:reset-api` between each — the same pattern already used for the E2E chain, now applied to `test:api`
  for the first time.
- **Two pre-existing E2E tests broke on intentional UI changes, not regressions.** `.category-tag` now
  renders an icon before the category name (e.g. "🏃 Health"), which broke two exact-text assertions in
  `e2e/multi-select-bulk-actions.spec.ts` — updated to `toContainText`. The dedicated "Productive
  Categories" pills UI from an earlier round was fully replaced by a per-category toggle inside the new
  Category Manager — the corresponding test in `e2e/productive-classification.spec.ts` was rewritten
  against the new control rather than patched to limp along against a UI that no longer exists.

## Method

Read every commit's diff individually before testing anything, starting with the security fix (smaller,
and directly answers the previous round's open items) and then the categories feature (the large one).
Mapped the categories feature's full surface — schema, server routes, client state, and every UI
integration point — before writing any test, which is what surfaced the sync's unconditional-overwrite
pattern (Finding 46) from reading `syncCategoriesWithApi()` alongside every mutation handler, rather than
guessing at a failure scenario. Verified that hypothesis live with two separate outage scripts (rename,
create) before writing any permanent test. Found Finding 47 by directly comparing `DELETE`'s system-category
guard against `PUT`'s field-update logic and testing the gap between them. Treated the in-memory-fallback
near-miss as worth disclosing rather than quietly re-running and moving on, since it's exactly the kind of
thing that would make a result untrustworthy if left unmentioned.
