# Technical Plan

Companion to [ARCHITECTURE.md](ARCHITECTURE.md) (the *what/where*) — this is the *build order* and
*done criteria* for each phase.

## Phase 0 — Repo & environment scaffold (this commit)
- Repo structure, ground rules doc, pinned-ref mechanism, `docker-compose.test.yml` with isolated
  ports/DB/hostname (see ARCHITECTURE §4).
- **Done when:** `npm run stack:up && curl http://localhost:5100/api/health` succeeds from a clean
  clone with nothing manually configured beyond Docker + the one hosts-file entry.

**Pinned to a raw commit SHA as of 2026-09-20, not `v2.3.0`.** Fourteen feature/fix commits have
now landed on `main` after `v2.3.0` was tagged (`75e65e7`) — multi-sheet Markdown notes, todo due
dates, server-side date-range validation (1800–2200), the Finding 04 and 05 fixes, Google Sign-In,
an extensively-rewritten `PATCH /api/todos/:id`, several localStorage-only UI persistence features,
a large "production hardening" push (Helmet, CORS, a decoupled migration script, HTTPS reverse
proxy config, graceful shutdown, error-message masking), a new date-specific Daily Journal note
sheet, and as of this round the Finding 06/07 fixes plus a Month-view prefetch perf fix — with no
new tag cut for any of them yet, despite the dev team's own 2026-09-20 reply saying "Tag `v2.4.0`
is ready to be cut." `DAYFLOW_PINNED_REF` now holds the exact 40-char commit SHA (`448ea06`);
`checkout-dev-ref.mjs` fetches an exact SHA directly (`git fetch --depth 1 origin <sha>`) since
`git clone --branch` doesn't accept one. **Resolved 2026-09-20:** after being asked nine times, the
dev team cut tag `v2.4.0` (= `91a595c`); `DAYFLOW_PINNED_REF` now holds `v2.4.0` and the SHA-fetch
path in `checkout-dev-ref.mjs` remains available for any future untagged pin.

**CI automation removed (2026-09-02) — run these by hand instead.** A GitHub Actions workflow
existed here (checkout pinned ref → stack up → `test:api`/`test:e2e` → teardown, plus
`docs-check`/`contract-check` jobs) but every run failed before a runner was ever assigned — 13/13
runs, on every trigger, since the very first push, confirmed to be an Actions
availability/billing issue on the account, not a real content or test failure (verified by diffing
the actual committed bytes directly — they matched). Removed rather than leave a red X that never
reflects anything real. Run `npm run test:api`, `npm run test:e2e`, `npm run contract:check`, and
`npm run docs:test-inventory` locally instead; re-add a workflow file if/when Actions is usable on
this account again — nothing else here depends on it existing.

## Phase 1 — API/integration suite (priority — build first)
Per the onboarding doc, nearly every real bug found in this app so far has been at this layer:
auth correctness, cross-user isolation, and persistence across a real restart. Files are numbered
and **must run in that order** — the API's auth rate limiter is one shared in-memory bucket per
container lifetime, and the last file deliberately exhausts it (see vitest.config.ts):
1. `api/01-auth.spec.ts` — checklist items 1, 2, 3.
2. `api/02-isolation.spec.ts` — checklist item 4. Highest-value file in the repo; every new
   endpoint the dev team ships gets an isolation case added here before anything else.
3. `api/03-schedule.spec.ts` — checklist items 10 (duplicate-safety/upsert) and 11
   (category/status round-trip + malformed-input handling). **Not** item 9 (time-lock) — confirmed
   against `scheduleRoutes.ts` that the lock is UI-only, never enforced server-side, so it belongs
   in `e2e/time-lock.spec.ts` instead.
4. `api/04-habits.spec.ts`, `api/05-todos.spec.ts` — checklist item 5, plus habit-log CRUD
   equivalents.
5. `api/06-restart-persistence.spec.ts` — checklist item 6. Deliberately restarts the QA
   Postgres container mid-suite (real restart, not a re-fetch) — this is the class of bug that
   only shows up against a freshly restarted real database, per the onboarding history.
6. `api/07-date-bounds.spec.ts` — added 2026-09-07 for the new `isValidDateRange` checks
   (`server/src/utils/dateValidation.ts`) added across `schedule`/`habits`/`todos` GET/POST/DELETE
   routes: out-of-range (before 1800 / after 2200), malformed, and boundary-exact dates.
7. `api/08-todo-due-dates.spec.ts` — added 2026-09-07 for the new `dueDate` field on todos: create,
   validate, patch, clear (`null`), cross-user isolation — plus a confirmed-live regression this
   file exists specifically to catch (see the findings note below).
8. `api/09-note-sheets.spec.ts` — added 2026-09-07 for the new multiple-categorized-note-sheets
   feature (`schedule_weeks.note_sheets` JSONB): default-sheet synthesis for a brand-new week,
   custom sheet save/fetch round-trip, the journal-sheet-content syncs to the legacy `notes` field,
   cross-user isolation.
9. `api/11-google-auth.spec.ts` — added 2026-09-09 for the new Google Sign-In feature (commit
   `d922a30`): `/auth/config`, and `/auth/google`'s failure/validation paths only — a genuine
   successful Google login can't be black-box tested (see the file's own header for the full
   reasoning) and isn't attempted. `docker-compose.test.yml` sets a fake-but-shaped
   `GOOGLE_CLIENT_ID` so these paths exercise real verification-library code, not just the
   "unconfigured" short-circuit.
10. `api/12-todo-patch-fields.spec.ts` — added 2026-09-09 for the same-commit rewrite of `PATCH
    /api/todos/:id` into a general dynamic-field updater (`text`, `priority`, `category`, alongside
    the existing `completed`/`dueDate`), built by hand-assembling `$1, $2, ...` SQL parameters —
    exactly the kind of code worth testing each field alone and several together, not just
    individually.
11. `api/13-proxy.spec.ts` — checklist items 7 (rate limiting through the real nginx path) and 8
    (CORS), run against nginx-qa on `localhost:8280` (not `dayflow-qa.local` — that hostname only
    matters to the frontend's own hostname-sniffing JS, which this file never loads; see
    `shared/env.ts`'s `proxyBaseUrl`), so proxy header handling is actually exercised without
    pulling in the e2e layer's hosts-file dependency. Renumbered twice now (07 → 10 → 13) as new
    files needed to slot in ahead of it — always runs last, on purpose, see file-level comments.
12. `api/14-production-hardening.spec.ts` — added 2026-09-17 for commit `1be7769`'s Helmet headers,
    the new structured 404 fallback for an unmatched `/api` route, the richer `GET /api/health`
    (now a real `SELECT 1` against Postgres, not just process liveness), and the 200kb request body
    limit — everything from that commit observable regardless of `NODE_ENV`. The parts that only
    activate under `NODE_ENV=production` (error-message masking, and the removed in-memory-store
    fallback on a DB failure) need a dedicated environment instead — see
    `prodcheck/15-production-mode.spec.ts` and `docker-compose.prodcheck.yml` below.

   **Side effect to know about before sharing an environment:** this file deliberately exhausts
   the auth rate limiter. Before the 2026-08-31 fix (see below) that lockout was shared by
   *everyone* hitting the environment through nginx, not just the test — as of `trust proxy` being
   set, a spoofed/different client no longer shares another client's bucket in the way that used to
   demonstrate, but the exhaustion itself is still real and still shared by anything without a
   distinguishing IP, so `npm run stack:reset-api` (restarts only `api-qa`, no data lost) is still
   good practice before handing a shared environment to a manual tester.

**Three findings confirmed live against `DAYFLOW_PINNED_REF` on 2026-08-23 — all three confirmed
FIXED on retest against `v2.3.0` (commit `75e65e7`) on 2026-08-31.** See
[reports/2026-08-31-qa-retest.md](../reports/2026-08-31-qa-retest.md) for the full retest account,
including two e2e test bugs (not app bugs) the retest surfaced and fixed along the way.

1. ~~`02-isolation.spec.ts`'s delete-by-known-ID case~~ — **fixed.** `DELETE`/`PATCH` on
   `/api/todos/:id` and `DELETE /api/habits/:id` now check `rowCount` and return `404` when nothing
   matched. Verified live: full `02-isolation.spec.ts` run, 14/14 pass.
2. ~~The proxy suite's second-client case~~ (numbered `07-proxy.spec.ts` at the time, now
   `13-proxy.spec.ts`) — **fixed.** `server.ts` now calls `app.set('trust
   proxy', 1)`. The original test could never have validated this properly (see the retest report —
   it had no way to simulate two genuinely different client IPs from one test machine); rewritten
   to assert the thing that setting actually guarantees: a client can't dodge the limit by forging
   its own `X-Forwarded-For`. Verified live, including a from-scratch trust-proxy-semantics
   walkthrough to confirm the new test is actually correct, not just passing.
3. ~~Unhandled `pg.Pool` error crashing the process~~ — **fixed.** `db.ts` now has a `pool.on('error',
   ...)` listener. Verified live: restarted `postgres-qa` alone (no longer also restarting `api-qa`
   as the old workaround did) and confirmed `api-qa` stays up, reconnects on its own, and serves a
   real DB-backed request afterward.

`06-restart-persistence.spec.ts`'s old api-qa-restart workaround for finding #3 has been removed
now that it's confirmed fixed — the test now only restarts `postgres-qa`, which also makes it a
live regression guard: if the crash-on-disconnect bug ever comes back, this is the test that would
catch it.

~~**Finding 04**~~ — confirmed live 2026-09-07, **fixed** 2026-09-08 (commit `f0d3ebb`). `PATCH
/api/todos/:id` with an empty body used to silently set `is_completed = false` regardless of
current state; the handler now has a dedicated no-op branch (existence-check only) when neither
`completed` nor `dueDate` is provided. Verified live: `08-todo-due-dates.spec.ts`'s regression case
passes now, full suite 90/90. See
[reports/2026-09-08-qa-retest.md](../reports/2026-09-08-qa-retest.md).

~~**Finding 05**~~ — identified 2026-09-09 (via source review + an isolated bcryptjs test, not a
live reproduction — see `api/11-google-auth.spec.ts`'s header for the full reasoning on why a real
Google-linked test user can't be self-provisioned through the public API), **fixed** 2026-09-16
(commit `967a679`, `fix(auth): guard login against missing password_hash for Google-only users`).
`authRoutes.ts`'s `/login` handler now checks `if (!passwordHash) return res.status(401)...`
before ever calling `bcrypt.compare`, closing off exactly the null-hash throw confirmed in the
original finding, and returns an actionable message ("This account was created with Google
Sign-In..."). Confirmed via source diff (a minimal, direct fix, matching the guard the report
suggested almost verbatim) plus the full regression suite staying green — same as the finding
itself, this fix cannot be live-reproduced/black-box-confirmed against a real Google-linked
account for the same self-provisioning reason. See
[reports/2026-09-16-qa-retest.md](../reports/2026-09-16-qa-retest.md).

**Finding 06, identified 2026-09-17 — PARTIALLY fixed 2026-09-20 (commit `432ce86`), confirmed by
a live network-request diagnostic, not just re-running the suite until green.** Original issue:
every notes save fired `ApiClient.saveNotes(...)` without awaiting it, and marked the UI "Saved"
instantly regardless. Dev's fix made `flushCurrentNoteEditor`/`flushNotesToApi` genuinely `async`,
awaited by their own caller, with every navigation handler now awaiting the flush before changing
`STATE.selectedDate`/`currentWeekStart` — that specific mechanism is real and confirmed working via
source diff. **But a fresh diagnostic (a small standalone script logging every
`/api/todos/notes` request/response with timestamps) showed the underlying race survives in a more
general form:** nearly every UI action that touches notes (the date picker, the view-mode buttons,
the notes nav tab, blur) fires its *own independent* `flushCurrentNoteEditor()` call. Awaiting
inside one handler only orders that handler's own request relative to itself — it does nothing to
order it relative to a *different* handler's already-in-flight request. Three-plus independent,
unsequenced saves firing within the same second or two (exactly what normal rapid navigation
produces) can still resolve out of order and let an earlier, stale/empty save overwrite a later,
real one. Reproduced at roughly the same ~30% rate as before the fix across 10 repeated runs of
`e2e/daily-journal.spec.ts`'s reload-persistence case — not a regression in QA's own test, the
diagnostic confirmed it directly against the running app. Suggestion: sequence saves for the same
week/sheet (a simple per-key promise chain/mutex around `ApiClient.saveNotes`, or a
monotonic version/timestamp the server rejects a stale write against) rather than relying on each
individual call site awaiting only its own request.

**Finding 07, identified 2026-09-17 — fixed and confirmed 2026-09-20 (commit `432ce86`).**
`docker-compose.prod.yml`'s `JWT_SECRET: ${JWT_SECRET:-dayflow_prod_secret_key_2026_94bec832_secure}`
fallback silently satisfied `authMiddleware.ts`'s fail-fast guard with a value committed in this
public repo. Now reads `JWT_SECRET: ${JWT_SECRET:?JWT_SECRET must be set — see
server/.env.example}` — Compose's own required-variable syntax. Verified directly, not just by
reading the diff: ran `docker compose -f docker-compose.prod.yml config` with `JWT_SECRET` unset —
refuses with `required variable JWT_SECRET is missing a value: ...`; with it set, interpolates
clean. Closed.

**UPDATE 2026-09-20 (second retest, commit `7dfa287`; pin now `7dfa287`):** Finding 08 — **fixed**
(0 saves on 6 nav clicks). Finding 06 — **still not resolved**, and the diagnosis above was
incomplete: write ordering is now fixed (per-week queue), but the residual loss (7/12 zero-wait
runs) is a *read-clobbers-local-edit* race — `syncWeekDataWithApi` (3 sequential GETs)
unconditionally assigns `weekData.noteSheets` from the server, replacing text typed before the
response lands. New **Finding 09**: `saveNotes` never throws (returns `false`), so
`flushCurrentNoteEditor`'s catch is unreachable — a failed save reads "Saved" and is never
retried. See [reports/2026-09-20-qa-retest-2.md](../reports/2026-09-20-qa-retest-2.md).

**UPDATE 2026-09-22 (third retest, commit `448ea06`; pin now `448ea06`):** **18, 25, 26, 27, 28 all
fixed and verified.** This closes every finding raised across the whole password-management review
(13 through 28) — `api/15-password-management.spec.ts` has zero `it.fails` markers left. No new
findings, despite deliberately probing the edges of each fix (a wrong long password against a
simulated legacy account, boundary email lengths, higher-concurrency token races, three-way login
timing). Two bugs were found and fixed in QA's own new tests along the way (a non-unique boundary
email across runs, and a token-ordering mistake) — recorded in the report, not app defects. See
[reports/2026-09-22-qa-password-management-retest-3.md](../reports/2026-09-22-qa-password-management-retest-3.md).

**UPDATE 2026-09-21 (second retest, commit `165bd81`; pin then `165bd81`):** 17, 19, 23, 24 **fixed and
verified**; 18 one doc string short. New: **25** (login now rejects >72-byte passwords, locking out accounts that
predate the rule — only their first 72 chars work), **26** (login timing ~20× reveals registered emails),
**27** (register email >255 chars → 500), **28** (a reset token can be spent 2–7× concurrently — 14/14 tokens
at 8 parallel requests; **this corrects QA's earlier "single-use even under a race" claim**, which used only 5).
See [reports/2026-09-21-qa-password-management-retest-2.md](../reports/2026-09-21-qa-password-management-retest-2.md).
`shared/legacyAccount.ts` is the one documented exception to "public API only" (models data that predates a rule).

**UPDATE 2026-09-21 (retest, commit `0563993`; pin then `0563993`):** findings 13, 14, 15, 16, 20, 21,
22 **fixed and verified** (see [reports/2026-09-21-qa-password-management-retest.md](../reports/2026-09-21-qa-password-management-retest.md));
**17** (timing, still ~2.2×), **18** (§1.8 doc strings don't match the API) not resolved; **19** partly (72 limit counts
characters, bcrypt counts bytes); new **23** (register displayName unvalidated) and **24** (session-version check fails
open on DB error). `api-qa` is back to a `schema.sql`-only DB; `schema:check` now covers columns; prodcheck gained a
no-`APP_URL` container (must exit at boot) — restart prodcheck containers between `test:prodmode` runs (shared 50-attempt limiter).

**UPDATE 2026-09-21 (commit `8fbc404`, pin then `8fbc404`): change / forgot / reset password.**
Strict pre-production review — see [reports/2026-09-21-qa-password-management.md](../reports/2026-09-21-qa-password-management.md).
Findings **13–22**: `password_reset_tokens` missing from `schema.sql` (forgot-password 500s; guard:
`npm run schema:check`), reset-link host from `Origin`/`Referer` when `APP_URL` unset (mitigated
when set), sessions survive change/reset, non-string inputs → 500, live tokens in logs without a
mail key, forgot-password timing channel, docs drift, bcrypt 72-byte truncation, `hasPassword` not
delivered to the UI, token left in URL. New: `api/15-password-management.spec.ts`,
`prodcheck/16-password-production.spec.ts`, `e2e/forgot-password.spec.ts`,
`e2e/change-password.spec.ts`, `shared/mailbox.ts` (reads the emailed link from the API log — QA
has no mail server). Known defects are held as `it.fails`/`test.fail` markers that flip loudly when
fixed. `api-qa` now runs `migrate.js` before the server (mirrors production compose); `test:e2e`
is three batches.

**UPDATE 2026-09-20 (fifth retest, commit `74dda2b`; `DAYFLOW_PINNED_REF` is a SHA again because
the dev team's named target `v2.4.1` has not been tagged):** **Finding 12 fixed** and verified
against reload-during-outage, two-failed-weeks, recover-then-reload and per-user-storage edge
cases; its expected-failure marker flipped and is now a normal test, plus a new persistence guard.
No new findings — findings 06–12 (the notes-saving saga) are all closed. See
[reports/2026-09-20-qa-retest-5.md](../reports/2026-09-20-qa-retest-5.md).

**UPDATE 2026-09-20 (fourth retest, tag `v2.4.0` = `91a595c`; `DAYFLOW_PINNED_REF` now holds the
tag name):** the dev team finally cut `v2.4.0`, after this had been raised nine times — the pin is
a name again, not a SHA. Findings **06, 10, 11 fixed** and verified (15/15 zero-wait loop clean;
`note-sheets` custom-sheet test 8/8 with retries off; `daily-journal` waits removed, 8/8 stable).
New narrower **Finding 12**: the failed-save marker is per-week but the retry always saves the
*current* week and any success clears it, so a note whose save failed is never re-sent if the user
leaves that day before the server recovers (status reads "Saved"; note gone after reload).
Expected-failure test in `e2e/notes-save-behavior.spec.ts`. See
[reports/2026-09-20-qa-retest-4.md](../reports/2026-09-20-qa-retest-4.md).

**UPDATE 2026-09-20 (third retest, commit `63498c7`; pin then `63498c7`):** Finding 09 — **fixed**.
Finding 06 — much improved (zero-wait loss 7/12 → 1/15) but the fix introduced **Finding 10**
(global `STATE.isNotesDirty` suppresses sync/render for *any* week while set, held through every
in-flight save and forever after a failure — a failed save on day A leaves A's text in day B's
editor and later saves it there) and **Finding 11** (regression: `note-sheets.spec.ts`'s
custom-sheet test now fails first-attempt ~50%, showing the journal sheet's text on the custom
sheet after reload). Finding 10 is an expected-failure test in `e2e/notes-save-behavior.spec.ts`.
See [reports/2026-09-20-qa-retest-3.md](../reports/2026-09-20-qa-retest-3.md).

**Finding 08 (new), identified 2026-09-20 — a real performance regression introduced BY the
Finding 06 fix, confirmed live with a network-trace diagnostic.** `flushCurrentNoteEditor()` has no
dirty-check: it unconditionally calls `ApiClient.saveNotes(...)` every time it runs, and it now
runs — awaited, i.e. blocking — before *every* navigation action app-wide (`navigateDate`, the
date-picker handler, the view-mode button handler, `switchView`, `handleSwitchToDayView`), not just
ones that touch notes. A diagnostic script clicking through view-mode buttons and week navigation
without ever opening the Notes tab still fired exactly one `POST /api/todos/notes` per click — 6
redundant saves for 6 clicks that never touched a note. Before the fix this was harmless because it
was fire-and-forget (never blocked navigation); now every one of those navigation actions
genuinely waits on a network round trip that saves nothing new. Consistent with a real, measured
slowdown across this round's *entire* e2e suite (not just notes-related specs) — runs that
previously completed in ~30s now take ~50s+ with no other change to explain it. Suggestion: skip
the save when the active sheet's content hasn't actually changed since the last successful save
(a simple dirty flag set on input/`setSheetContent`, cleared on a successful save, checked at the
top of `flushCurrentNoteEditor`).

**Done when:** all 11 items in the onboarding's §7 regression checklist have a corresponding
automated assertion, and the suite's outcome (pass, or a red test with a filed issue behind it) is
understood — not necessarily 100% green, per the findings above.

## Production-mode verification (new 2026-09-17)
Commit `1be7769` made several behaviors conditional on `NODE_ENV=production` specifically (error
masking, no silent memory-store fallback on a DB failure) that the regular `api-qa` container never
exercises — it deliberately stays on `NODE_ENV=test` so the rest of this suite's assertions on
exact error messages keep working. `docker-compose.prodcheck.yml` adds two opt-in containers
(`api-qa-prodcheck` — correct DB credentials; `api-qa-prodcheck-baddb` — deliberately wrong DB
password, to force every DB-touching route to fail) sharing postgres-qa's network, tested by
`prodcheck/15-production-mode.spec.ts` (its own Vitest config, its own `npm run test:prodmode` —
deliberately NOT swept into `npm run test:api`, so the regular regression count stays stable
whether or not a production-mode check happens to run that round). Bring up with `npm run
prodcheck:up` (after `stack:up`), tear down with `npm run prodcheck:down`. Confirmed live
2026-09-17: masked 500s on the broken-DB container, normal happy-path behavior (including
un-masked 400-level validation messages) on the healthy one — see
[reports/2026-09-17-qa-production-readiness.md](../reports/2026-09-17-qa-production-readiness.md).

## e2e rate-limit budget (new 2026-09-17)
The e2e suite has grown enough (24 registration/login attempts across 9 files, once this round's 3
new files were added) that a single clean `test:e2e` run started brushing up against the same
shared 50-attempts/15-min auth rate limit `api/13-proxy.spec.ts` deliberately exhausts — confirmed
live with a direct 429 probe against nginx-qa immediately after a run that failed several unrelated
tests with the "registration never completes" symptom this exact budget exhaustion has always
produced (not a DayFlow bug — the limiter doing exactly its job against more traffic than before).
Fixed by splitting `npm run test:e2e` into `test:e2e:batch1`/`batch2` with a `stack:reset-api`
between them (see package.json and README.md's Quick Start section) — confirmed clean and
noticeably faster (no retries needed) across two repeated runs. Keep the two batches roughly
balanced by registration count as new e2e files are added, or this will quietly resurface.

**UPDATE 2026-09-30:** the budget model itself was wrong — `authRateLimiter` sits on the whole
`/api/auth` router, and `setupGoogleAuth()` calls `GET /api/auth/config` on every single app load
(registration or not), so each `registerAndLoginViaUI()` call spends 2 attempts, not 1, and even a
bare demo-mode page load spends 1. `e2e/responsive-ui.spec.ts` had quietly drifted to exactly 50
spent attempts (24 registrations × 2) and was passing on luck; adding one more registration (for
Finding 40) pushed it to 52 and produced a deterministic, reproducible 429 on whichever test ran
last. Root-caused by counting real `POST /api/auth/register` and `GET /api/auth/config` hits in
nginx's access log during a live run, not by re-guessing from the test file. Fixed by moving the
four tests that need a real (non-default) display name — the two Finding 38 checks, the new
Finding 40 check, and the version-badge check — into their own `e2e/header-layout.spec.ts` /
`test:e2e:batch7`, now seven batches total. Going forward, budget a batch at 2 attempts per
`registerAndLoginViaUI()` call plus 1 per other authenticated page load, not 1 per registration.

## Phase 2 — Web E2E (Playwright, kept small)
Only what genuinely needs a rendered DOM, per the onboarding's scoping call:
- `e2e/login-gate.spec.ts` — unauthenticated → login redirect/gate, then successful login lands on
  the grid.
- `e2e/todo-persistence.spec.ts` — UI state survives a real page reload (browser-level version of
  checklist item 5).
- `e2e/view-modes.spec.ts` — Day/Week/Month navigation, category filter, "NOW" slot highlight.
- `e2e/time-lock.spec.ts` — checklist item 9. This is the one genuinely DOM-only checklist item:
  the Planned Task field's lock state lives entirely in the frontend, never enforced by the API
  (see Phase 1 note above), so it can only be verified by driving the actual modal.
- `e2e/note-sheets.spec.ts` — added 2026-09-07: the multiple-categorized-note-sheets UI (tab bar,
  create/switch/delete a sheet, per-sheet content persisting across reload). Default-sheet
  synthesis and the save/fetch contract itself are covered in `api/09-note-sheets.spec.ts`; this
  file is only the tab-switching and modal interactions an API test can't reach.
- `e2e/todo-due-date.spec.ts` — added 2026-09-07: the due-date quick-set buttons (Today/Tomorrow/
  Clear) and the resulting badge classes (`.todo-due-today` etc.) in the todo list — UI-rendering
  behavior that `api/08-todo-due-dates.spec.ts`'s contract coverage doesn't reach.
- `e2e/view-mode-persistence.spec.ts` — added 2026-09-09: Day/Month view selection surviving a
  real reload. Purely a `localStorage` preference, confirmed against `app.js` — no API surface at
  all, so this is the *only* coverage for this feature, not a DOM-only supplement to something
  already tested in `api/`.
- `e2e/login-gate.spec.ts`'s new Google sign-in visibility case — added 2026-09-09: confirms the
  Google option appears on the login screen once the server reports itself configured. Explicitly
  does not click the button or attempt a real sign-in — see `api/11-google-auth.spec.ts`'s header
  for why that specifically can't be automated.
- `e2e/daily-journal.spec.ts` — added 2026-09-17 for the new date-specific Daily Journal note sheet
  (commit `5330565`): switching to Day view auto-activates it (and switching away reverts to the
  regular Weekly Journal), and each day's content is isolated from every other day and survives a
  reload. Surfaced Finding 06 (see above) while writing the reload-persistence case, and — after
  2026-09-20's partial fix — still needs explicit `waitForTimeout` calls between navigation steps
  to stay reliably green, since the underlying race (see Finding 06's updated writeup) is narrowed
  but not closed. Not a workaround QA is comfortable calling permanent; revisit once dev sequences
  saves properly.
- `e2e/month-view-data.spec.ts` — added 2026-09-17 for a real bug fix bundled into the same commit:
  Month view's day cells used to read every day's task count from whichever ONE week happened to
  already be loaded, so any other week's days always showed "No tasks" regardless of what was
  actually scheduled. Creates tasks in two different weeks of the same month and confirms both
  render correctly — the actual regression the fix addresses, not just "Month view is active."
- `e2e/note-sheets.spec.ts`'s first test — updated 2026-09-17: now asserts on 5 default sheets, not
  4. The 5th (`daily_journal`) is injected client-side only — the server's own `defaultSheets()` in
  `todoRoutes.ts` was NOT updated and still returns 4, so `api/09-note-sheets.spec.ts` (which
  asserts on the raw API response) correctly did **not** need the same update. See the "also
  noticed" section of the 2026-09-17 report for why that split is fine, not a bug.
- `e2e/responsive-ui.spec.ts` — added 2026-09-23 for the UI revamp commit (`5298d9e`, three new CSS
  breakpoints, a mobile bottom nav, and a mobile "bottom sheet" modal pattern). Uses per-`describe`
  `test.use({ viewport })` overrides (375×812 mobile, 1280×800 desktop, 900×1000 tablet) since
  `playwright.config.ts`'s default desktop viewport sits above every new breakpoint and is
  structurally blind to this commit. Covers mobile bottom-nav visibility/navigation, the bottom-sheet
  vs. centered-dialog modal split, desktop nav-label visibility, and tablet icon-only collapse; two
  `test.fail` known-defect markers cover Findings 29 (tablet header overflow) and 30 (broken demo
  mode) — see the 2026-09-23 report. Placed in its own `test:e2e:batch4` after first landing in the
  password-management batch reliably exhausted the shared auth rate limiter partway through its own
  later tests (see `README.md`'s batching note) — a QA-suite scaling issue, not a product bug, same
  class as the one that produced `batch1`/`batch2` in the first place.

  UPDATE 2026-09-24 (`5db4afe`): retested per the dev reply. Findings 30–32 confirmed fixed — their
  `test.fail` markers (30) and known-issue assertions are now normal tests, with the demo-mode test
  strengthened (longer observation window, asserts zero 401s, not just immediate visibility).
  Finding 29 was NOT fixed — this round's brief was explicitly to sweep a continuous range of
  widths rather than re-check the three original spot widths (768/820/900px), and that sweep found
  the identical defect relocated to 1024px–~1227px (immediately above the new breakpoint this
  commit introduced) plus a new, much smaller residual at 320px (Finding 33). Added: a `test.fail`
  at 1100px for the relocated Finding 29, a `test.fail` at 320px for Finding 33, coverage for the
  new quick-day-jump bar and notes-tab/toolbar/filter-pill fixes, and — the important structural
  addition — a normal, permanently-green **sweep test** (14 representative widths from 340px to
  1440px, excluding the two currently-known-bad windows) asserting no header overflow anywhere in
  the ranges already confirmed clean. This is meant to catch a third occurrence of this exact
  whack-a-mole pattern automatically rather than requiring a fourth manual round-trip with another
  ad-hoc spot-check. See the 2026-09-24 report.

  UPDATE 2026-09-24 (`06b91a1`), second retest: Findings 29 (relocated) and 33 are now confirmed
  fixed — re-verified with a FINER sweep (4px steps, not 8px) explicitly targeting the two new
  breakpoints' own edges (1140/1141px, 1279/1280px), since that's exactly where this bug hid twice
  before. Zero overflow found anywhere from 316px to 1440px. Their `test.fail` markers are now
  normal tests, and the regression-guard sweep no longer needs to exclude any known-bad window — it
  covers the full range unconditionally. (One correction to our own prior work, recorded rather than
  quietly fixed: an early pass of this round's sweep with too short a resize-settle wait falsely
  flagged 316px/320px; re-verified with longer waits and confirmed clean — see the report's Method
  section.) New Finding 34: the demo-mode content seeding added this same commit renders wrong for
  3 of its 4 content types (schedule-slot duration, habit points/time, and the journal note all use
  the wrong field name or otherwise don't reach their renderer; only the seeded todos work, because
  that shape happens to match `ApiClient.addTodo`'s real response). Three new `test.fail` markers
  added, one per broken content type.

  Also new this commit — Finding 35 (High), found by the *existing* suite failing, not by new
  coverage: the same commit's fix for Finding 29 added unconditional (no `@media`) `flex-shrink`/
  `min-width` rules to `.view-nav`/`.brand`/`.header-actions`, which lets the top nav overflow its
  own box and visually overlap `#userBadge` at 1280px–~1330px — Playwright's own default desktop
  viewport and a very common real width. This made the Settings nav button unclickable and broke 4
  previously-green tests in `e2e/change-password.spec.ts` (all of which click that exact button at
  the default viewport). Those 4 tests are now `test.fail`-marked with a file-header explanation,
  deliberately not worked around with a different click target — their `.click()` calls needed an
  explicit 5-second timeout added, since otherwise the click's actionability retry loop runs to the
  full 45-second test timeout, which Playwright records as `timedOut` rather than `failed`, and
  `test.fail()`'s expected-failure bookkeeping only matches the latter (confirmed empirically: the
  4 tests were hard failures without the explicit timeout, expected-failures immediately after).
  Two new `test.fail` markers added to `e2e/responsive-ui.spec.ts` for the same finding: a direct
  click reproduction using this suite's real fixture display name (the bug is display-name-length
  dependent — a short name can coincidentally leave the button's clickable center exposed), and an
  overlap sweep across 1280–1349px.

  UPDATE 2026-09-24 (`f0605e3`), third retest: Finding 35 confirmed fixed (`.view-nav` reverted to
  `flex-shrink: 0`) — both markers now normal tests, `e2e/change-password.spec.ts` reverted to its
  original state (no `test.fail`, no artificial click timeout). Finding 34 (all 3 sub-issues) and
  the unfiled Month-view mobile clipping also confirmed fixed.

  But removing `.view-nav`'s last bit of shrink flexibility left the header with zero degrees of
  freedom, opening Finding 36 (High): with `.brand`/`.view-nav`/`.header-actions` now ALL
  `flex-shrink: 0` and no wrapping, `.header-actions` renders completely off-screen at
  **1141–1311px** and **1351–1505px** — exactly the two ranges where one side's compaction
  breakpoint has toggled but the other's hasn't yet, so their combined width exceeds the viewport
  with nothing able to give way. Critically, `document.documentElement.scrollWidth` reports NO
  overflow at any width in either band (`.app-header` is `position: sticky` with `overflow:
  visible`; the precise browser mechanics weren't fully run to ground, but the practical effect is
  that scrollWidth is not a reliable signal here) — meaning every prior scrollWidth-based check in
  this test file, and the dev team's own reported verification table, would call this clean. It
  isn't. The general regression-guard sweep test was rewritten from a `scrollWidth` check to direct
  per-button `getBoundingClientRect()` checks against the viewport, which is what actually caught
  this; its width list now excludes the two known-bad bands (each covered by Finding 36's own
  dedicated `test.fail` markers). The "desktop navigation" describe block's assertions were also
  updated — action-button labels are now intentionally icon-only at 1280px (Breakpoint 0 widened to
  `<=1350px` this same commit), which is a deliberate behavior change, not a regression; the old
  assertion was simply stale. See the 2026-09-24 retest-3 report, which recommends a structural fix
  (real shrink/wrap on the header buttons, or a single resize-observer-driven compaction toggle)
  given this is the fourth consecutive round a header-overflow fix has relocated rather than closed
  the same underlying gap.

  UPDATE 2026-09-26 (`e341984`), fourth retest: Finding 36 confirmed fixed — this time with the
  requested structural approach. `src/js/app.js` gained `initHeaderLayoutManager()`, a
  `ResizeObserver`-driven backstop that measures a button's live position against
  `window.innerWidth` and applies `.actions-compact`/`.nav-compact`/`.brand-compact` classes with
  hysteresis, layered on top of CSS breakpoints retuned wider (`<=1510px` actions, `<=1315px` nav,
  new `<=800px` tablet tier). Verified with an exhaustive 322-width sweep (316–1600px, 4px steps):
  zero off-screen controls anywhere, including at every breakpoint edge by name. The JS backstop's
  own compact classes never actually engage anywhere in that sweep — the retuned CSS alone is
  sufficient, meaning the backstop is currently dormant. That's worth knowing because it has a real
  latent bug: `const rightmostBtn = logoutBtn || importBtn || ...` always resolves to `logoutBtn`
  (never null once signed in), so the backstop would not reliably catch a future overflow whose
  actual cause is `#importBtn` (the DOM's true rightmost `.header-actions` child) rather than
  `#logoutBtn`. Not filed as a defect — nothing currently exercises this path — but flagged in the
  spec file and report given how much of this engagement this exact class of bug has consumed.
  `e2e/responsive-ui.spec.ts`'s general regression-guard sweep was widened from a curated list of
  representative widths (needed while Finding 36 was open, to exclude its two known-bad bands) to a
  genuinely continuous 8px-step sweep across the full 316–1600px range — a hand-picked list has now
  missed this bug class multiple times, so only continuous coverage is trusted for it going
  forward. See the 2026-09-26 retest-4 report.

  UPDATE 2026-09-26 (`b16314d`), production-readiness review: the `logoutBtn`-preference bug above
  is fixed — `getRightmostActionEdge()` now measures every visible button/badge in `.header-actions`
  and takes the true maximum. Confirmed via the same 322-width sweep (still clean) plus a targeted
  synthetic test (artificially widened only `#importBtn`, dispatched `resize`, confirmed the
  backstop correctly compacts based on it) proving the fix targets the right element, not just that
  existing behavior coincidentally still passes. One secondary, non-blocking observation from that
  same synthetic testing: pairing the identical injection with a real `page.setViewportSize()` call
  instead of a direct `resize` dispatch didn't reliably trigger the backstop, despite the resize
  event separately confirmed to fire — not root-caused, flagged in the spec file's header comment
  since it bears on the backstop's reliability for a content-driven (not viewport-driven) overflow.
  This round also went beyond the header specifically, being an explicit production-readiness
  review: ran the opt-in `NODE_ENV=production` suite (13/13, not otherwise exercised by this
  six-round UI thread since none of those commits touched server code) and a fresh screenshot/
  interaction sanity pass across every main view at three viewport tiers — nothing new found. Also
  flagged as a process gap, not a functional defect: `b16314d` changed `app.js`'s content without
  bumping its `?v=` cache-busting string in `index.html`, so a browser with a cached prior copy
  would not receive this fix — recommended fixing before the planned production deploy. See the
  2026-09-26 production-readiness report.

  UPDATE 2026-09-26 (`8ebf89a`), final verification: the cache-busting bump (`v=2.9.7`) is
  confirmed clean across the whole codebase. The dev team's reply also added `ResizeObserver`
  coverage of `.header-actions`/`.view-nav` (not just `.app-header`) intending to close the
  content-driven-overflow gap noted above — re-testing found this does NOT reliably work: the
  identical synthetic scenario (widen `#importBtn` only, no viewport change) re-run 9 times in a
  row triggered correct compaction only 2 of 9 times, despite independently confirming the
  underlying `ResizeObserver` itself fires every time (a race between the observer firing and
  `updateHeader()` reading fully-committed layout, not a missing-observer problem). Not
  root-caused further; flagged as a real, reproducible issue in the spec file and report, but
  explicitly NOT blocking — nothing in the current app produces this scenario, and the real,
  actually-exercised scenario (browser resize) remains clean on a fifth independent 322-width
  sweep. Also confirmed via `git ls-remote --tags` that the `v2.5.0` tag the dev reply describes
  under its "Next Steps" does not exist on the remote yet. Overall recommendation stands: proceed
  with the production promotion. See the 2026-09-26 final-verification report.

  UPDATE 2026-09-28 (`2565f4b`), first review after `v2.5.0` reached production: added
  `e2e/now-indicator.spec.ts` (6 tests, own `test:e2e:batch5`) for the live NOW indicator, driven by
  Playwright's clock control (`page.clock.install` + `fastForward`) so time can be advanced deterministically
  — covers Week/Day/Month, populated vs empty cells, scroll preservation, parity of the vacated cell with an
  untouched neighbour, and midnight rollover. Also found and pinned three defects: **38 (High, live in
  production)** — the header layout manager oscillates compact/expanded on an idle page for display names
  longer than ~11 characters at ~1520px+ (its "release" branch un-compacts by viewport width without checking
  the expanded header fits); this was the real cause of the "2 of 9" observation earlier reported as a timing
  race, and the correction is recorded in `e2e/responsive-ui.spec.ts`. **39 (Medium)** — Swagger UI reachable
  anonymously under `NODE_ENV=production` (`prodcheck/15`, `it.fails`; already in the dev team's own deploy log).
  **37 (Low)** — `/api/health` reports 2.4.0 while `/api` reports 2.5.0 (`api/14`, `it.fails`). The E2E
  registration fixture (`e2e/fixtures.ts`) now takes an optional `displayName`, because its fixed 11-character
  default masked Finding 38 for five rounds — header-layout tests should use a realistic longer name. The
  continuous-width sweep guard now measures once per width and has a 120s timeout after it started timing out on
  a slow machine. Batching lesson repeated (README): balance batches by total auth calls, not registrations.

  UPDATE 2026-09-30 (`6594984`), latest-main sweep plus usability/production-readiness pass: three new
  commits landed since the last pin (`3fbf84e` Finding 38/37/39 fixes, `a718312` grid quick status/inline
  editing, `6594984` reusable Day Templates). **Findings 37, 38, 39 all confirmed fixed live** —
  `server.ts` now derives both version endpoints from one `APP_VERSION` constant, Swagger is a clean 404
  under `NODE_ENV=production`, and the header no longer oscillates on an idle page (converted all three
  known-defect markers to normal tests). Two new findings: **40 (High)** — the same release logic Finding
  38 fixed has a narrower defect: once `nav-compact` engages, it can never release at any window width,
  because the edge measurement it releases on sits inside a `justify-content: space-between` row and stays
  pinned near the viewport edge regardless of window width — a widened window leaves the header stuck
  compact until a full reload; new `test.fail()` marker in `e2e/header-layout.spec.ts`. **41 (High)** —
  the three new grid quick-edit save paths (`changeSlotStatus`, `saveInlineTaskTitle`, `saveInlineDuration`
  in `app.js`) reintroduce the exact silent-save-failure pattern this project spent Findings 08-12 fixing
  for Notes: success toast and UI update fire before `ApiClient.saveSlot()` resolves, and a failure is only
  `console.error`'d — confirmed live by aborting the save request and reloading, which silently reverts the
  change. New `e2e/grid-quick-actions.spec.ts` (own `test:e2e:batch6`), 5 normal tests plus 3 `test.fail()`
  markers for Finding 41. Day Templates (new Settings CRUD + apply-to-day flow) tested positively: the
  "Least Priority Rule" (never overwrite an occupied slot) is correctly implemented and clearly
  communicated in the UI (banner + live per-slot preview + stats); not filed as a defect, but templates are
  `localStorage`-only like all settings, never synced to the server. **42 (Low, added after being asked
  directly whether delete matched the app's theme)** — deleting a day template uses the browser's native
  `confirm()` dialog (`settings.js`), the only delete flow in the app that doesn't use the themed modal
  every other delete action (preset action, habit log entry, note sheet, priority goal) uses; confirmed via
  `page.on('dialog')`, which only fires for native dialogs. New permanent `e2e/day-templates.spec.ts` (own
  `test:e2e:batch8`) — a normal test for the Least Priority Rule (previously only verified in a throwaway
  script) plus a `test.fail()` marker for Finding 42. Suite-housekeeping finding, not a
  product defect: the shared auth rate limiter also gates `GET /api/auth/config` (fired on every app load
  by `setupGoogleAuth()`), so a registration costs 2 attempts against the 50-per-15-min budget, not 1 —
  see the "e2e rate-limit budget" section above; fixed by splitting header/version tests into their own
  `e2e/header-layout.spec.ts` / `test:e2e:batch7` (eight batches total, with `test:e2e:batch8` for the new
  `e2e/day-templates.spec.ts`). See the 2026-09-30 follow-up report.

  UPDATE 2026-09-30 (`d4fd8ef`), same-day retest: dev shipped a fix for all three findings above in one
  commit. **All three confirmed fixed live**, and all `test.fail()` markers converted to normal tests —
  zero known defects remain from this thread. **40**: the release branch now measures real slack
  (`availableWidth - (brandWidth + navWidth + actionsWidth)`, each via `getBoundingClientRect()`) instead
  of the `space-between`-pinned edge; confirmed compact-then-widen (1620px→1900px) now releases correctly
  (the original 1350px repro width stopped compacting this name at all under the fixed build's corrected
  math — re-swept widths to find one that still reproduces compaction, then verified the release). **41**:
  a thorough fix mirroring the Notes save-behaviour pattern — all three quick-edit saves (plus the original
  full-modal save in `modal.js`, which had the same latent gap) now `await` before toasting, a new
  `pendingSlotSaves` map (persisted to its own `localStorage` key) tracks unconfirmed saves, and
  `syncWeekDataWithApi()`'s reload-time sync merges pending edits over stale server data and auto-retries
  them; a failed save now shows a warning toast instead of a false success. **42**: delete-template opens a
  new `#deleteDayTemplateConfirmModal` matching the app's other four delete-confirmation modals exactly;
  extended the retest past the original repro to also verify Cancel and Confirm both work correctly, not
  just that no native dialog fires. Bonus fix caught while re-reading the diff, not separately filed: the
  empty-template-name validation's `alert()` (the same native-dialog anti-pattern as Finding 42) is now a
  themed toast — given a permanent test since it's new, real behavior from this commit. 212/212 checks
  twice, 14/14 production-mode. See the 2026-09-30 retest report.

  UPDATE 2026-09-30 (`21b96d5`, tag `v2.6.0`), production-readiness review of the tagged release:
  **recommends promoting.** This is `d4fd8ef` (already fully retested above) plus a pure version bump — no
  functional changes. Confirmed the tag itself points exactly at `main`'s tip (`git rev-parse v2.6.0` ==
  `git rev-parse origin/main`), closing out the tag-drift problem seen at the `v2.5.0` release (three
  commits behind `main` at the time, causing a stale production badge). Every version string agrees at
  `2.6.0` (API root, API health, header badge, `server/package.json`); cache-busting consistent (`?v=2.9.14`,
  39 references, no stragglers); `contract:check`/`schema:check` clean, confirming the new deployment
  runbook's (`docs/DEPLOYMENT_v2.6.0_PRODUCTION.md`) claim that no DB migration is needed. Independently
  re-ran that runbook's own documented smoke-test `curl` commands against the QA production-mode container
  and matched every expected output, including unshallowing the dev checkout to verify its rollback
  section's claimed `v2.5.0` asset version (`2.9.7`) against that tag directly. One expected, non-regression
  fix: `api/14-production-hardening.spec.ts` had two hard-coded `'2.5.0'` assertions (the same
  version-bump-breaks-a-hardcoded-test pattern as the `v2.5.0` release) — updated to `'2.6.0'`. 212/212
  checks twice, 14/14 production-mode. See the 2026-09-30 production-readiness report.

  UPDATE 2026-10-04 (`0b76ab3`), complete testing of a new feature commit — multi-slot selection,
  bulk actions, undo/redo, and day templates moving to cloud persistence. All new/modified test
  coverage was written before running the full pass, per the standing rule that new functionality
  gets tests before it gets graded. **Multi-slot selection** (Ctrl+Click toggle, Shift+Click 2D range
  — verified both same-day and cross-day in week view), the **floating bulk-action bar** (status,
  category, assign-task modal, clear-confirm modal), and **Ctrl+Z/Ctrl+Y undo/redo** for all of it are
  all correctly implemented, including correctly reusing the Finding 41 `pendingSlotSaves` safety net
  (a bulk edit still survives a reload even if its background sync failed). The **grid scroll-jump
  fix** and the **duration auto-rules** tightening (Done always sets the full planned duration,
  Pending resets to 0) are also both confirmed working. Two new findings: **44 (High)** — day
  templates moved from `localStorage`-only to a real `/api/templates` REST API
  (`user_day_templates` table), but `syncDayTemplatesFromApi()`'s unconditional
  "replace local state with the server's response" on every login means an edit or delete of an
  *already-synced* template is silently undone if its background save/delete failed — the exact
  defect class Finding 41 fixed for schedule slots, in a sibling code path that fix never reached. A
  *new* template created during the same outage correctly survives, via a different ("upload if the
  id is unknown to the server") retry path — confirmed live for all three. **43 (Medium)** — the
  server's template slot-key sanitizer (`sanitizeSlots()` in `templateRoutes.ts`) validates digit
  *shape* only (`/^\d{2}:\d{2}$/`), so `25:99`, `24:00`, and `09:15` (a real clock time, just not
  30-minute-grid-aligned) all pass through unfiltered. Also noted, not a functional defect:
  `docs/API_DOCUMENTATION.md` wasn't updated for the four new endpoints (only `swagger.ts` and the
  root endpoint listing were) — `contract:check` can't catch this since both sides are equally stale.
  New `api/16-day-templates.spec.ts` (12 tests), 4 new isolation cases in `api/02-isolation.spec.ts`,
  new `e2e/multi-select-bulk-actions.spec.ts` (12 tests, own `test:e2e:batch9`), and updates to
  `e2e/day-templates.spec.ts` (3 new tests for Finding 44 and the working create-retry path) and
  `e2e/grid-quick-actions.spec.ts` (2 new tests for the duration rules and the scroll fix). One new
  test flaked on its first full-suite run — root-caused to the test itself racing a real, intentional
  60ms auto-open of the inline duration editor when "Partially Done" is selected, not environmental
  flakiness; fixed by dismissing that editor before asserting, the same way an existing pre-commit
  test already does. 248/248 checks twice, 14/14 production-mode. See the 2026-10-04 report.

  UPDATE 2026-10-07 (`75f28e2`), complete retest of the largest change set yet — custom task
  categories (`8e8ee1a`) replacing the fixed, hard-coded category list used throughout the app with
  a real per-user PostgreSQL-backed CRUD resource (`user_categories`), plus a security fix
  (`0dcc21b`: the `proxy-addr` critical advisory, backend UUID validation, Node 22) and two
  follow-up fixes (`b0ce8c2` for a login-blocking syntax error the categories commit shipped with,
  `75f28e2` for category isolation across a user switch without reload). **Everything works except
  two new High findings.** Category CRUD, soft-delete/restore, system protection (General cannot be
  renamed or deleted), dynamic integration (task modal, bulk menu, cascading rename to existing
  slots/todos), and the login-gate and isolation fixes all confirmed working live. **46 (High)** —
  `syncCategoriesWithApi()` has *no* pending-save protection at all (not even the kind
  `syncDayTemplatesFromApi()` uses for day templates), so any category change made during an outage
  — including creating a brand-new one — is silently undone on the very next login; more exposed
  than Finding 44 ever was. **47 (High)** — `PUT /api/categories/:id` can archive the protected
  system "General" category via `{isArchived: true}`, even though `DELETE` correctly refuses to.
  Also noted: the Node 22 Docker upgrade doesn't reach real production, which deploys via PM2
  directly on the host per the deployment runbooks, not this Docker image — recommend the runbook
  check the host's own Node version. New `api/18-custom-categories.spec.ts` (11 tests, including the
  Finding 47 `it.fails()` marker), 3 new isolation cases in `api/02-isolation.spec.ts`, 2 new UUID-
  validation tests in `api/04-habits.spec.ts`/`api/05-todos.spec.ts`, new
  `e2e/custom-categories.spec.ts` (8 tests, own `test:e2e:batch11`, including 2 `test.fail()`
  markers for Finding 46). One pre-existing API test's 404-on-malformed-id expectation was stale
  against the new, more correct 400 — updated. Two pre-existing E2E tests broke on intentional UI
  changes, not regressions: `.category-tag` now prefixes an icon (updated to `toContainText`), and
  the old "Productive Categories" pills UI was fully replaced by a per-category toggle in the new
  Category Manager (test rewritten against the new control). `test:api` itself needed batching for
  the first time — the suite had quietly grown past its own 50-attempt auth budget; split into four
  batches with resets between them, the same pattern already used for the E2E chain. Caught and
  corrected a near-miss where this round's testing would otherwise have silently run against the
  in-memory fallback store instead of the real (unmigrated) database. 292/292 checks twice, 14/14
  production-mode. See the 2026-10-07 report.

  UPDATE 2026-10-10 (`17f3ca4`), retest of the dev team's reply to the 2026-10-07 report. Both High
  findings are fixed and confirmed live. **46** — `syncCategoriesWithApi()` (`src/js/state.js`) now
  carries the same mutex + pending-save-queue + final-merge pattern already proven for day templates
  (Finding 44): every mutation handler in `settings.js` marks a pending save before its background
  API call, and `mergeCategoriesWithPending()` overlays any still-pending entries over the server's
  response at every point `STATE.categories` gets assigned from a fetch — the sync's own final
  commit, the week-data sync path, and the storage-load path — including synthesizing a brand-new
  category that never reached the server at all. Confirmed live for all 5 mutation types (rename,
  create, archive, restore, productive-toggle), not just the 2 originally reported; 3 isolated
  zero-retry repeats showed no flakiness. **47** — `PUT /api/categories/:id` now carries the same
  `isSystem`/`isArchived` guard `DELETE` already had, in both the Postgres path and the in-memory
  fallback; confirmed live against the real database. A related consistency fix also verified: the
  category routes' malformed-id check, previously gated behind `NODE_ENV === 'production'`, is now
  unconditional like the habit and todo routes — confirmed with a 400 in both a normal and a real
  `NODE_ENV=production` container. Converted both known-defect markers (the `it.fails()` in
  `api/18-custom-categories.spec.ts`, 2 `test.fail()`s in `e2e/custom-categories.spec.ts`) to normal
  tests, and added 3 new E2E tests for the previously-unverified outage paths (archive, restore,
  productive-toggle) plus 1 new API test for the unconditional UUID check. Also reviewed this round:
  the new `docs/API_DOCUMENTATION.md` §7 (`/api/categories`) matches live behavior exactly, and the
  new deployment-runbook Step 5.3.1 (host Node version check via NVM) is correctly placed before the
  build/`pm2 reload` steps that would need it. 296/296 checks twice (up from 292 — the 4 new tests),
  14/14 production-mode. See the 2026-10-10 report.

  UPDATE 2026-10-10 (`d2554d5`), new feature: customizable notification active-hours window, quiet
  hours (full silence or sound-muted-only), weekend silence, and a productive-tasks-only alert
  filter (`src/js/notifications.js`, `src/js/settings.js`). Entirely client-side - `USER_SETTINGS`
  is localStorage-only, no server route exists for it at all, so none of the outage/pending-save
  concerns that apply to categories/templates/slots are relevant here. No defects found; everything
  tested works as designed. Verified the suppression logic
  (`getNotificationSuppressionState`/`isQuietHoursActive`) directly via the module's own exported
  functions (both take an explicit, optional "now" parameter made for exactly this) for every case:
  default window, sound-only mode, a manually-configured overnight window (unreachable via any of
  the 4 quick presets, only by picking the two hour dropdowns independently), the window disabled
  entirely, weekend mute (including its precedence over the productive filter), and the
  productive-only filter itself. Verified the real alert-dispatch path too (`checkScheduleAlerts()`
  called directly against an injected schedule slot), confirming weekend mute actually blocks the
  toast and that "Sound Muted Only" mode still shows it (only full-silence mode blocks the toast
  itself; sound-only only gates the audio chime) - a real, distinct code path from the weekend-mute
  tests. Settings UI (presets, custom hour selection, persistence of all 5 new fields) and the header
  bell icon's moon indicator both verified live. Found and worked around two Playwright/Chromium
  test-infrastructure quirks along the way, neither a product defect: `context.grantPermissions`
  updates the Permissions API but not the legacy `Notification.permission` getter this app actually
  reads (worked around with an init-script stub); and this app's `.switch-toggle` checkboxes are
  intentionally zero-size by CSS app-wide (the visible control is the sibling `.slider` span) and
  must be clicked via that visible sibling, not `.check()`/`.uncheck()` on the native input. New
  `e2e/notification-quiet-hours.spec.ts` (20 tests, own `test:e2e:batch12`). 316/316 checks twice
  (up from 296), 14/14 production-mode. See the 2026-10-10 notification-quiet-hours report.

  UPDATE 2026-11-02 (`fe8dde3`), the largest batch yet — 9 commits: self-service account deletion
  (`33fea05`, GDPR/Google Play compliance — `DELETE /api/auth/account`, alias `/me`), a new
  server-side admin CLI (`6b6e0b8`, `server/src/admin/cli.ts`: `stats`/`users`/`user`/`disable`/
  `enable`/`reset-password`/`delete-user`, zero HTTP surface by design), full-page legal docs
  (About/Terms/Privacy) with instant client-side tab switching (`33fea05`/`9e9d66b`/`fe8dde3`), a
  layout bug fix (`558899b`), and a deliberate Node 22 → 20 revert (`0c9b584`/`7c6e27d`) to match
  the real Lightsail host and avoid impacting the coexisting HelpFinder4U app — QA's own harness
  Dockerfile reverted to match. **Account deletion (both the password and Google-only/no-password
  confirmation paths) and every admin CLI command verified live, including full cascade across all
  8 related tables** — confirmed by direct Postgres inspection, not just a 200 response. Three new
  findings. **48 (High)** — `purgeAllUserData()`, which the account-DELETION flow correctly uses to
  irrecoverably wipe local data, is ALSO invoked when a mere suspension (403) is detected
  client-side; the admin CLI's own `enable` command and help text describe suspension as reversible,
  but any locally-pending, not-yet-synced edit (e.g. a category created during an outage,
  Finding 46's protected case) is permanently destroyed the moment the next request 403s, with no
  way back even after re-enabling. **49 (Low)** — `/login`'s new `is_disabled` check returns 403
  before the bcrypt-compare step Finding 26 made unconditional, so a disabled account's login
  response is ~10x faster (~10ms vs ~70-100ms) than any other case, leaking suspension status via
  timing — a narrower repeat of Finding 26's own bug class; `forgot-password`'s equivalent check
  does NOT have this problem (correctly merged into the same slow path as an unknown email).
  **50 (Low)** — the dev repo's own `server/src/db/schema.sql`, documented as the "Primary Schema
  File", is missing the new `users.is_disabled` column `migrate.ts` adds via `ALTER TABLE ... ADD
  COLUMN IF NOT EXISTS` — exactly the drift class `schema:check` was built to catch after a past
  real incident ("this is exactly how forgot-password ended up returning 500 for every existing
  account"); not currently reachable in production (its `docker-compose.prod.yml` always runs
  `migrate.js` before `server.js`, never schema.sql directly) but a real risk for any environment
  that initializes from schema.sql alone. Also noted: 2 dependency vulnerabilities newly disclosed
  against pre-existing pinned versions (`body-parser` DoS, high; `qs` DoS, moderate) — not
  introduced by this batch, flagged for the next dependency-hygiene pass. Node 22 → 20 confirmed
  functionally safe live (Google Auth's `engines: node >=22` is advisory-only; the full
  `api/11-google-auth.spec.ts` suite and a live malformed-credential probe both pass unchanged).
  New `api/19-account-management.spec.ts` (11 tests, own `test:api:batch5`), 1 new `it.fails()` for
  Finding 49 in `api/15-password-management.spec.ts`, and `e2e/account-deletion-and-legal.spec.ts`
  (6 tests including 1 `test.fail()` for Finding 48, own `test:e2e:batch13`). New shared helpers
  `shared/adminCli.ts` and `shared/googleOnlyAccount.ts` (the latter the same kind of deliberate
  black-box exception as `shared/legacyAccount.ts`, simulating a Google-OAuth-only account this
  environment has no real Google credential to produce). Caught and fixed two QA-side gaps: the
  nginx mount in `docker-compose.test.yml` only allow-listed `index.html`/`src/` (production's own
  nginx serves the whole tree, so this never bit production) — `/terms.html` was silently 200-ing
  with `index.html`'s content instead of 404ing or serving its own; and
  `e2e/notification-quiet-hours.spec.ts` hardcoded the previous round's `?v=2.9.29` cache-busting
  string, which silently started resolving a stale, separately-cached module instance once this
  round bumped the version to `2.10.2`, failing 7 of its 20 tests — fixed by reading the live
  page's own script tag at runtime instead, so it can't drift again. 334/334 checks twice (up from
  316), 14/14 production-mode. See the 2026-11-02 account-admin-and-legal-pages report.

  UPDATE 2026-11-03 (`c4de0d9`), retest of the dev team's reply to the 2026-11-02 report. All three
  findings fixed and confirmed live. **48** — `purgeAllUserData()` removed from the suspended
  branch of `app.js`'s `dayflow:session-expired` handler; suspension now clears only the token and
  in-memory `STATE` (the same cleanup the ordinary 401 branch already did), leaving every
  user-scoped localStorage key untouched. Confirmed with the exact same disable → reload →
  re-enable → re-login cycle that first demonstrated the bug: the offline-created category now
  survives all the way through. **49** — `/login`'s `is_disabled` check moved to AFTER the
  unconditional bcrypt compare; a wrong password on a disabled account now gets a generic 401
  indistinguishable from any other wrong-password case (reveals nothing about suspension at all),
  and only a correct password ever reaches the 403. Confirmed live: all 4 scenarios (disabled+wrong,
  disabled+correct, unknown email, active+wrong) cluster within the same ~65-140ms band, including
  re-verified against a real `NODE_ENV=production` container. **50** — `is_disabled` added to
  `schema.sql`'s `users` table; `schema:check` now passes. Also verified live, though not something
  QA had reported: a "NOW" cell auto-centering fix (the grid previously silently stayed scrolled to
  the top on login/reload because the centering timer's captured DOM node got detached by the very
  next sync-triggered re-render) — `scrollToCurrentSlot()` now re-queries the live DOM instead of
  using a stale reference, and `history.scrollRestoration = 'manual'` stops the browser's own
  scroll memory from fighting it on reload. Converted both known-defect markers (the `it.fails()`
  for Finding 49 in `api/15-password-management.spec.ts`, the `test.fail()` for Finding 48 in
  `e2e/account-deletion-and-legal.spec.ts`) to normal tests, and added 2 new tests for the
  NOW-centering fix in `e2e/now-indicator.spec.ts` (settled via a poll-until-stable helper, not a
  flat wait — the scroll itself is `behavior: 'smooth'`, so a value sampled too early can catch it
  mid-animation; confirmed live, two consecutive runs landed on different-but-both-plausible
  non-zero values before this fix). `npm audit`'s 2 vulnerabilities (`body-parser`, `qs`) are
  unchanged — this commit didn't touch dependencies, as expected for a fix-only pass. 336/336
  checks twice, 14/14 production-mode. See the 2026-11-03 retest report.

  UPDATE 2026-11-04 (`a5d5aff`, tag `v2.10.0`), final pre-promotion round. Findings 48/49/50
  re-confirmed fixed on the tagged release commit. **New: Finding 51 (Low)** — the "NOW"-centering
  fix from the round above has its own defect, found by this round's more skeptical retest after
  the original pair of tests turned out to be intermittent (~2/3 of isolated reload-test runs
  failed) rather than the deterministic pass they first appeared to be. Root cause: `grep -n
  "scrollToCurrentSlot(" src/js/app.js src/js/grid.js` shows every call site passes only the
  `smooth` argument — `scrollToCurrentSlot(true)` — never `force: true`, so `force` (which exists
  specifically to let a caller override a stale prior scroll) is permanently `false` everywhere,
  and the explicit "re-center once the real data syncs in" calls in `onAuthSuccess` silently no-op
  once any earlier render has already set `hasAutoScrolledToNow`. Confirmed deterministically (not
  by chasing the race): calling the app's own exact signature on a deliberately-scrolled-away grid
  leaves it untouched every time; calling it with `force: true` — which nothing in the app does —
  fixes it immediately, every time. Replaced the two racy tests (which this project's conventions
  don't tolerate leaving in as "usually passes") with one `test.fail()` proving the dead-code call
  and one normal test proving the underlying mechanism is otherwise sound.

  Also notable this round, both flagged directly rather than quietly worked around: (1) the local
  `dayflow-api-prod`/`dayflow-web-prod` containers already reported `v2.10.0` with `dayflow-api-prod`
  restarted only ~9 minutes before testing began — surfaced to the user immediately, since it means
  this round is also a post-deployment check, not purely pre-promotion staging, which the user
  should know given they'd described promotion as still pending; (2) the new
  `docs/DEPLOYMENT_v2.10.0_PRODUCTION.md` runbook's Smoke Tests 1 and 4 document an API-root and
  admin-CLI-`stats` output shape that doesn't match what the server actually returns — confirmed
  live side-by-side — a documentation-only drift, not a functional defect, but exactly the kind of
  mismatch that causes confusion mid-deployment. Migration ordering, the rollback plan, and the
  `v2.10.0` git tag itself (`git rev-parse "v2.10.0^{commit}"`) were all independently verified
  correct. `npm audit`'s 2 vulnerabilities (`body-parser`, `qs`) remain unaddressed across 3
  consecutive rounds now. One abnormally slow run of the full suite (individual batches 2-4x their
  usual duration, non-deterministic) was traced to general system load on the test machine during
  this session, not a code regression — confirmed by a second, fully clean run at normal speed
  immediately after. 336/336 checks twice, 14/14 production-mode. See the 2026-11-04 report.

  UPDATE 2026-11-04 (`b10155f`), same-day retest of the dev team's reply. **Finding 51 fixed**:
  `app.js`'s two call sites now pass `scrollToCurrentSlot(true, true)`, and `scrollToCurrentSlot()`
  itself additionally clears any pending `autoScrollTimeout` before proceeding. Re-wrote the test
  suite from the ground up rather than just flipping the known-defect marker: the deterministic
  unit-level proof (calling the exact app signature vs. calling it with `force: true`) is kept as a
  fast, precise regression guard, a NEW regression-guard test pins down that the OLD, pre-fix call
  signature still behaves the old way (so a future accidental revert of the call sites would be
  caught immediately and explained, not just surfaced as a vague symptom), and the original
  end-to-end login+reload test is restored now that it's genuinely reliable — confirmed across 9
  isolated `--workers=1 --retries=0` runs (0 failures, versus ~2/3 failing before this fix) plus 2
  full-suite runs at default parallelism. **`npm audit` now reports 0 vulnerabilities** —
  `body-parser` 1.20.9, `qs` 6.16.2, both outside their advisories' vulnerable ranges — confirmed
  against the normal stack AND a real `NODE_ENV=production` container. **Runbook Smoke Tests 1, 2,
  and 4 now closely match live output** (Smoke Test 1 adds the real `endpoints` map in place of the
  old placeholder `docs` field; Smoke Test 2 correctly drops a `uptime` field the real response
  never had; Smoke Test 4 now shows the real boxed-table CLI format) — re-verified live,
  side-by-side with actual `curl`/CLI output. No open findings remain. 337/337 checks twice (up
  from 336 — one new regression-guard test), 14/14 production-mode. **Recommend promotion.** See
  the 2026-11-04 sign-off report.

Not yet covered, lower priority than the above (noted so it's a decision, not an oversight):
Markdown edit/split/preview modes and the formatting toolbar (`src/js/markdown.js`, "Phase 4"),
and the `dateFormat` display setting — both are purely client-side rendering/localStorage
preferences with no API surface, per source review on 2026-09-07.

Explicitly **not** duplicating Layer 1 coverage here — if a case can be asserted over HTTP, it
belongs in `api/`, not `e2e/`.

**Done when:** the specs above are green against `dayflow-qa.local:8280` (run locally — see
the CI note above), using the hostname strategy in ARCHITECTURE §4 (not `localhost`, so the real
proxy path is exercised).

## Phase 3 — Mobile UI (future, gated on dev's Flutter app shipping)
Not started — DayFlow's Phase 3 mobile app doesn't exist yet. Reserved so it's additive later:
1. When the Flutter app has a first build, pick the driver (Maestro vs. Appium — see
   [mobile/README.md](../mobile/README.md)) based on what CI/device-matrix support actually turns
   out to be needed.
2. Reuse `shared/` fixtures as-is for setting up test users/data through the API before driving the
   mobile UI — no new backend test infrastructure required.
3. Add a `test:mobile` npm script alongside `test:api`/`test:e2e`; fold it into a CI workflow if/when
   GitHub Actions is usable on this account again (see the Phase 0 note above).

Do not build this early speculatively — the onboarding doc is explicit that Phase 3 isn't built and
"no mobile app" isn't a bug to chase. This phase exists in the plan so that when it *is* built, QA
isn't redesigning the repo to fit it in.

## Phase 4 — Multi-device sync (future, gated on dev's Phase 4)
Real-time multi-device sync/push notifications aren't built either. No action until the dev roadmap
ships it; noted here only so it isn't forgotten when it does.

## Out of scope (per onboarding §6)
Load/performance testing, visual regression/screenshot diffing. Revisit only if the bug history
starts showing a class of bug these would actually catch — they aren't free, and the onboarding
doc's own bug history doesn't currently justify them.

## Contract drift
[contract/API_CONTRACT.md](../contract/API_CONTRACT.md) holds QA's pinned copy of the dev team's
published contract. `npm run contract:check` (run by hand on every pinned-ref bump — no CI right
now, see the Phase 0 note above) diffs it against the copy inside the checked-out dev ref and fails
loudly on drift, per onboarding §8 — the goal is QA discovering a breaking API change from an
explicit check failure, not from a mysteriously red assertion three files away.

**Worth knowing: `contract:check` passing doesn't mean the docs are current, only that they haven't
drifted from what QA already pinned.** The `/auth/config`, `/auth/google`, and
`text`/`priority`/`category` PATCH fields gap flagged on 2026-09-09 was fixed 2026-09-16 (commit
`967a679` documents all of it, confirmed by direct diff against the actual API — see
[reports/2026-09-16-qa-retest.md](../reports/2026-09-16-qa-retest.md)) — the second time in a row
this exact lag-then-catch-up pattern has played out (`dueDate`/`noteSheets` was the first, flagged
2026-09-07, fixed 2026-09-08). `contract/API_CONTRACT.md` has been refreshed to the current pin
accordingly.

As of 2026-09-17 (commit `6474194`), `docs/API_DOCUMENTATION.md` was updated in the SAME commit as
the health-check change it documents (version bump, the richer health/degraded response shapes) —
confirmed accurate against the live API. Not documented there, deliberately not flagged as a gap:
Helmet's headers, the 200kb payload limit, and the structured 404 fallback — none of those are
really part of a REST *contract* in the sense this doc otherwise covers (request/response shapes),
so their absence isn't the same kind of drift as a missing endpoint or field.
