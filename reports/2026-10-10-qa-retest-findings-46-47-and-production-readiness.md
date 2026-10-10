# DayFlow QA — Retest of Findings 46 & 47, Dev Reply Verification, and Production Readiness — 2026-10-10

Engineering replied to the 2026-10-07 custom-categories report with fix commit `17f3ca4` on `main`
(one commit past the `bbb209f` the reply names — the tip also includes an unrelated, out-of-scope
one-line CSS fix for a number-input `appearance` property, reviewed and found harmless). The reply
claims both High findings fixed, UUID validation on categories made unconditional, a new deployment
runbook step for host Node version, a new `API_DOCUMENTATION.md` section for `/api/categories`, and
a cache-busting bump. This round verifies every claim against the live, rebuilt-and-migrated stack
rather than trusting the description, and assesses production readiness of the build under test.

**Verdict: both findings are fixed and verified, comprehensively. Recommend promoting.** No new
defects found. One pre-existing documentation nit noted (non-blocking, see below).

| | |
|---|---|
| **Prepared** | 2026-10-10 |
| **Commit tested** | `17f3ca4d65f587ffa36ee9011a1cec76deeac1f8` (`main`, the latest dev code) |
| **Previous pin** | `75f28e2eee42eedfb03126d83c717d1d97622311` |
| **Environment** | `dayflow-qa` stack rebuilt and migrated at the new commit, the opt-in `NODE_ENV=production` containers, and read-only inspection of `dayflow-api-prod` |

## Summary of results

| # | Item | Severity | Verdict |
|---|---|---|---|
| **46** | A category change made during an outage is silently undone on the next sync | High | ✅ **Fixed, verified** — all 5 mutation types, not just the 2 originally reported |
| **47** | `PUT /api/categories/:id` could archive the protected system "General" category | High | ✅ **Fixed, verified** |
| — | Category UUID validation unconditional (was gated to production only) | — | ✅ Fixed, verified — incl. against a real `NODE_ENV=production` container |
| — | `docs/API_DOCUMENTATION.md` §7 (`/api/categories`) | — | ✅ Added; matches live behavior exactly |
| — | Deployment runbook Step 5.3.1 (host Node version check) | — | ✅ Added; correctly placed before the build/`pm2 reload` steps |
| — | Cache-busting `?v=2.9.28` | — | ✅ Consistent across `index.html` and every `src/js/*.js` import |
| — | Production-mode suite | — | ✅ 14/14 |
| — | Full regression | — | ✅ 296/296, two runs, identical |

**Regression: 176 API + 120 E2E = 296 checks, two full runs, both fully passing** (up from 292 in the
previous round — 1 new API test for the unconditional UUID check, 3 new E2E tests for the
previously-unverified outage paths). Production-mode: 14/14. Contract and schema checks clean.
`npm audit --omit=dev` on the server image: 0 vulnerabilities.

## Finding 46 (High) — Fixed, verified for all 5 mutation types

**Dev fix.** `syncCategoriesWithApi()` (`src/js/state.js`) now uses the exact mutex +
pending-save-queue + final-merge pattern already proven for day templates (Finding 44):

- A new `dayflow_pending_categories_<userId>` queue, written by `markCategoryPendingSave()` /
  cleared by `clearCategoryPendingSave()`. Every one of the 5 mutation handlers in `settings.js`
  (create, rename, archive, restore, productive-toggle) now marks a pending save before its
  background `ApiClient.*Category(...)` call and clears it on success.
- `syncCategoriesWithApi()` itself gained the same in-flight mutex (`categoriesSyncInFlight` /
  `categoriesSyncPendingRerun`) already used for day templates, serializing concurrent sync calls
  (e.g. from `initSettingsUI` and `onAuthSuccess` both firing at login) into one run plus at most one
  queued re-run.
- `mergeCategoriesWithPending(serverCategories)` matches pending entries to the server's list by
  `id`, then by `_originalName` (covers renames), then by current `name`; it overlays pending fields
  when a match is found, or **synthesizes a brand-new category object when it isn't** — the harder
  case this finding specifically called out as unprotected, since a new category has no server
  record to merge onto at all.
- This merge is applied at every point `STATE.categories` is assigned from a fetch — the sync's own
  final commit, the week-data sync path (`syncWeekDataWithApi`), and the storage-load path
  (`loadCategoriesFromStorage`) — closing the gap comprehensively rather than at one call site.

**Verified live**, by aborting `**/api/categories/**` requests mid-action and reloading, for every
mutation type the fix claims to protect — including the 3 that weren't part of the original report
(archive, restore, productive-toggle):

| Action | Local state right after | State after reload | Server state |
|---|---|---|---|
| Rename an existing category | "Renamed During Outage" | **Survives** | ✅ reached server |
| Create a brand-new category | "Created During Outage" | **Survives** | ✅ reached server |
| Archive an existing category | Removed from active list | **Stays archived** | ✅ `isArchived: true` |
| Restore an archived category | Back in active list | **Stays restored** | ✅ `isArchived: false` |
| Toggle productive status | Badge flips | **Stays flipped** | ✅ `isProductive` matches |

Stable across 3 isolated zero-retry repeats with a stack reset between each (no flakiness) — one
early combined run across all 5 showed a false failure, root-caused to the auth rate-limit budget
from running too many registrations back-to-back without a reset, not the fix itself; isolated with
resets, all 5 passed cleanly every time.

**Coverage.** Converted the 2 existing `test.fail()` markers in `e2e/custom-categories.spec.ts`
(rename, create) to normal tests, and added 3 new tests for archive, restore, and productive-toggle
during an outage — all 5 now live in a single describe block, each asserting both the UI state after
reload and the server's own record via a direct authenticated `GET`.

## Finding 47 (High) — Fixed, verified

**Dev fix.** `PUT /api/categories/:id` (`server/src/routes/categoryRoutes.ts`) now carries the same
`current.isSystem && isArchived === true` guard `DELETE` already had, returning the identical
`{"error": "Cannot delete the system default category \"General\""}`. Read the diff directly rather
than trusting the reply's snippet (which only showed the Postgres-path check) and confirmed the
identical guard was also added to the in-memory-fallback branch.

**Verified live** against the real database:

```
General id: a4a9421b-5ae3-4601-a78d-50f5462678cf
PUT General {isArchived:true} -> HTTP 400 {"error":"Cannot delete the system default category \"General\""}
General still active: true
```

## UUID validation consistency — Fixed, verified

The previous report noted (non-blocking) that `categoryRoutes.ts`'s malformed-id check was gated
behind `NODE_ENV === 'production'`, unlike the habit and todo routes, which validate unconditionally.
That gate is now removed — a malformed, non-UUID-shaped category id returns a clean `400` in every
environment:

```
PUT malformed id -> HTTP 400
DELETE malformed id -> HTTP 400
```

**Verified twice**: once against the QA stack's default (non-production) environment, and again
directly against a real `NODE_ENV=production` container (`docker-compose.prodcheck.yml`'s
`api-qa-prodcheck`), confirming the fix isn't itself accidentally scoped to a single environment:

```
--- PUT malformed id (prod) ---
{"error":"Invalid UUID format for category id"}  HTTP 400
--- DELETE malformed id (prod) ---
{"error":"Invalid UUID format for category id"}  HTTP 400
--- PUT General isArchived:true (prod) ---
{"error":"Cannot delete the system default category \"General\""}  HTTP 400
```

**Coverage added.** A new permanent test in `api/18-custom-categories.spec.ts` asserting both `PUT`
and `DELETE` return `400` for a malformed id, replacing the implicit environment-gated behavior with
an explicit, unconditional assertion.

## Documentation: both additions reviewed and accurate

- **`docs/API_DOCUMENTATION.md` §7 ("Custom Task Categories Endpoints")**: documents all 4 endpoints
  with request/response shapes and error codes. Checked every documented error response against live
  behavior (the UUID-validation and system-category-protection messages in particular) — matches
  exactly, including the detail that `id` is now "Validated unconditionally."
- **`docs/DEPLOYMENT_v2.8.0_PRODUCTION.md` Step 5.3.1 ("Host Node.js Runtime Version Check")**: checks
  `node --version` on the host running PM2 and gives the NVM upgrade commands, addressing the gap the
  previous report raised (a Docker-only Node bump doesn't reach the actual PM2-on-host deployment).
  Correctly sequenced — it sits before the `npm ci` / `npm run build` / `pm2 reload dayflow-api` steps
  later in the same runbook, so a stale host Node version is caught before the step that would need
  it, not after.
- **Minor pre-existing nit, not introduced this round (Low, non-blocking):** the same runbook's §9
  maintenance backlog still lists "Docker Node Runtime Alignment ... will be evaluated in v2.9.0" as
  an open item, which is now stale given Step 5.3.1 immediately above already addresses the host side
  of that gap. Worth a cleanup pass next time that doc is touched, not blocking this release.

## Production readiness

| Check | Result |
|---|---|
| Cache-busting consistency | ✅ `?v=2.9.28` on `index.html`'s stylesheet/script tags and every `import` in every `src/js/*.js` module — no stale references |
| `npm audit --omit=dev` (server image) | ✅ 0 vulnerabilities |
| Production-mode suite (`NODE_ENV=production`) | ✅ 14/14 |
| UUID-validation & Finding 47 fix, re-verified against a real `NODE_ENV=production` container | ✅ Both confirmed (see above) — not just the QA stack's default environment |
| `contract:check` (`contract/API_CONTRACT.md` vs. dev's `API_DOCUMENTATION.md`) | ✅ Clean after refresh |
| `schema:check` | ✅ Clean, 8 tables |
| Live `dayflow-api-prod` health | ✅ `online`, `database: connected`, `version: 2.8.0`, healthy since 2026-10-07 |

**Note on the live production state:** `dayflow-api-prod` is still running the last-promoted release
(`v2.8.0`, from before the categories feature existed) — expected, since the 2026-10-07 report
recommended holding promotion pending these two fixes, and promotion has not yet happened. This
round's job was to confirm the fixes are ready to promote, not to check an already-deployed build.

**Not independently re-verifiable from this environment:** whether the actual Lightsail host's
`node --version` currently meets the new runbook's check — that requires host access this QA setup
doesn't have. The runbook step itself is reviewed above and is correctly written and placed.

## Recommendation

**Promote.** Both High findings are fixed and comprehensively verified live — Finding 46 across all 5
mutation types it could affect, not just the 2 originally demonstrated, and Finding 47 together with
the related UUID-validation consistency fix, confirmed in both a normal and a real production-mode
environment. Documentation and the deployment runbook were both checked against actual behavior
rather than taken on description. Full regression is clean across two runs with no flakiness.

## Method

Read `src/js/state.js`'s fix in full before testing anything, specifically checking that
`mergeCategoriesWithPending()` is applied at every point `STATE.categories` is assigned from a fetch
(not just the one path the original repro exercised), which is what motivated testing all 5 mutation
types instead of only the 2 the original report demonstrated. Read `categoryRoutes.ts`'s diff
directly rather than trusting the reply's snippet, which surfaced that the in-memory-fallback branch
needed its own check of the diff to confirm (the reply only quoted the Postgres path). Verified every
claim live before touching any test file: a throwaway probe script for Finding 47 and the UUID fix
first (deleted after use), then the existing Finding 46 `test.fail()` markers run directly, then a
throwaway Playwright spec for the 3 previously-untested outage paths (also deleted after use) before
writing their permanent equivalents. Treated the single rate-limit-induced test failure during an
unthrottled batch of repeats as worth investigating rather than dismissing, since distinguishing
"real flake in the fix" from "test-harness artifact" is exactly the kind of thing that would make a
result untrustworthy if left unexamined. Compared the live production API's reported version and
health against expectations rather than assuming the promotion-hold from the last report was still
in effect.
