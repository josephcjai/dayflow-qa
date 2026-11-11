# dayflow-qa

Independent QA test repository for [DayFlow](https://github.com/josephcjai/DayFlow) — a personal
productivity / time-blocking web app.

This repository is owned and operated entirely by the QA team. It is **not** a fork, a workspace,
or a submodule of the `DayFlow` dev repo, and it never writes to it. See
[docs/GROUND_RULES.md](docs/GROUND_RULES.md) for the boundary contract this repo operates under,
and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the test stack is isolated from dev.

## What's in here

| Layer | Location | Tool | Status |
|---|---|---|---|
| API / integration | [api/](api/) | Vitest + native `fetch` | **Priority — build first** |
| Web E2E | [e2e/](e2e/) | Playwright | Small, targeted set |
| Mobile (separate track) | [mobile/](mobile/) | AndroidX Test (UI Automator + Espresso) — own Gradle project | Strategy/architecture docs complete; no test code yet |
| Contract pin | [contract/](contract/) | Markdown + drift script | Tracks dev's published API contract |
| Shared fixtures | [shared/](shared/) | TS helpers | Used by every layer above |

Read [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md) for the phased build-out plan and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full system diagram, port map, and the
hostname/routing detail that matters once you get to browser-level tests.

**What's actually covered right now:** [docs/TEST_INVENTORY.md](docs/TEST_INVENTORY.md) — every
test title, grouped by file, regenerated straight from the test source with `npm run
docs:test-inventory` (never hand-edited — no CI to enforce that automatically right now, see
[docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md)'s Phase 0 note, so re-run it by hand after adding
or renaming a test).

## Reports

Dated findings reports for the dev team live in [reports/](reports/) — repro steps, evidence, and
suggestions for whatever the suite turned up on a given run.

- [2026-11-04-qa-v2.10.0-sign-off.md](reports/2026-11-04-qa-v2.10.0-sign-off.md) — final retest of the dev
  team's reply to the production-readiness report, same day. **Finding 51 fixed and verified**: `app.js`'s
  two call sites now pass `scrollToCurrentSlot(true, true)`, confirmed stable across 9 isolated runs where
  the pre-fix version failed ~2/3 of the time. **`npm audit` now reports 0 vulnerabilities** (`body-parser`
  1.20.9, `qs` 6.16.2), confirmed against both the normal stack and a real `NODE_ENV=production` container.
  Runbook Smoke Tests 1, 2, and 4 now closely match live output. **Recommend promotion** — no open findings
  remain. 337/337 checks twice, 14/14 production-mode.
- [2026-11-04-qa-v2.10.0-production-readiness.md](reports/2026-11-04-qa-v2.10.0-production-readiness.md) —
  final pre-promotion round on the tagged `v2.10.0` release commit. Findings 48, 49, 50 re-confirmed fixed.
  **One new finding: Finding 51 (Low)** — the "NOW" cell centering fix from the 2026-11-03 round has its own
  bug: every call site passes `scrollToCurrentSlot(true)` (only the `smooth` argument), never `force: true`,
  so the "re-center after the real data syncs in" calls are permanently dead code once an earlier render has
  already set the auto-scrolled flag — confirmed deterministically (calling the app's own signature leaves a
  stale scroll untouched; passing `force: true`, which nothing in the app does, fixes it immediately).
  **Also discovered live, read-only: the local `dayflow-api-prod`/`dayflow-web-prod` containers already
  report `v2.10.0`**, with `dayflow-api-prod` restarted only ~9 minutes before this round started — flagged
  directly to the user rather than assumed, since it means this round doubles as a post-deployment check,
  not pre-promotion staging. Also reviewed the new `docs/DEPLOYMENT_v2.10.0_PRODUCTION.md` runbook in full:
  migration ordering, rollback plan, and the `v2.10.0` git tag all check out, but its Smoke Tests 1 and 4
  document an API-root-response shape and admin-CLI-`stats`-output format that don't match what the server
  actually returns (cosmetic doc drift, not a functional issue — flagged so deployment engineers aren't
  confused mid-rollout). `npm audit`'s 2 vulnerabilities (`body-parser`, `qs`) still unaddressed across 3
  consecutive rounds. 336/336 checks twice, 14/14 production-mode.
- [2026-11-03-qa-retest-findings-48-49-50.md](reports/2026-11-03-qa-retest-findings-48-49-50.md) — retest of
  the dev team's reply to the 2026-11-02 report. **All three findings fixed and verified live: Finding 48**
  (suspension destroyed pending offline data) — `purgeAllUserData()` removed from the suspension branch,
  confirmed a category created offline now survives a full disable/re-enable cycle; **Finding 49** (login
  timing leaked suspension status) — the `is_disabled` check now runs after the unconditional bcrypt
  compare, confirmed all 4 login scenarios cluster within the same ~65-140ms band, including against a
  real `NODE_ENV=production` container; **Finding 50** (`schema.sql` drift) — `is_disabled` added, confirmed
  via `schema:check`. Also verified, live, a "NOW" cell auto-centering fix engineering found and fixed on
  its own initiative (not something QA had reported) — the grid no longer silently stays scrolled to the
  top on login or page reload. 336/336 checks twice, 14/14 production-mode. **Recommend promotion.**
- [2026-11-02-qa-account-admin-and-legal-pages.md](reports/2026-11-02-qa-account-admin-and-legal-pages.md)
  — the largest batch yet, 9 commits: self-service account deletion (GDPR/Google Play compliance), a new
  server-side admin CLI (`disable`/`enable`/`reset-password`/`delete-user`/`stats`/`users`/`user`), full-page
  legal docs (About/Terms/Privacy) with instant client-side tab switching, a layout bug fix, and a
  deliberate Node 22 → 20 revert to match the real production host. **Account deletion and every admin CLI
  command work correctly and fully cascade. Three new findings: Finding 48 (High)** — suspending an account
  (meant to be reversible) destroys any locally-pending, not-yet-synced data by reusing the same
  irreversible purge routine as permanent account deletion; **Finding 49 (Low)** — a disabled account's
  login response is ~10x faster than any other case, leaking suspension status via timing, a narrower
  repeat of Finding 26; **Finding 50 (Low)** — the dev repo's own `schema.sql` (documented as the "Primary
  Schema File") is missing the new `users.is_disabled` column `migrate.ts` adds, the exact drift class a
  standing guard was built to catch after a prior real incident. 334/334 checks twice, 14/14 production-mode.
- [2026-10-10-qa-notification-quiet-hours.md](reports/2026-10-10-qa-notification-quiet-hours.md) — new
  feature test of commit `d2554d5`: customizable active-hours notification window, quiet hours (full
  silence or sound-muted-only), weekend silence, and a productive-tasks-only alert filter. **No defects
  found — recommend promotion.** Purely client-side/localStorage, no server route at all. Found and
  worked around two Playwright/Chromium test-infrastructure quirks (CDP permission grants don't reach
  the legacy `Notification.permission` getter; this app's custom toggle switches are intentionally
  zero-size by CSS) — both are testing-environment issues, not product bugs. New
  `e2e/notification-quiet-hours.spec.ts` (20 tests, own `test:e2e:batch12`). 316/316 checks twice, 14/14
  production-mode.
- [2026-10-10-qa-retest-findings-46-47-and-production-readiness.md](reports/2026-10-10-qa-retest-findings-46-47-and-production-readiness.md)
  — retest of the dev team's reply to the 2026-10-07 report. **Both High findings fixed and verified
  live: Finding 46** (category outage/sync data loss) now protected by the same pending-save-queue
  pattern used for day templates, confirmed for all 5 mutation types, not just the 2 originally
  reported; **Finding 47** (`PUT` bypassing system-category archive protection) now carries the same
  guard `DELETE` already had. Also verified: UUID validation on categories is now unconditional
  (matching habits/todos), the new API docs section and deployment-runbook Node-version step are
  both accurate. **Recommend promotion.** 296/296 checks twice, 14/14 production-mode.
- [2026-10-07-qa-custom-categories-and-security-hardening.md](reports/2026-10-07-qa-custom-categories-and-security-hardening.md)
  — complete retest of the largest change set yet: custom task categories (full CRUD, soft-delete/restore,
  system protection, color/icon customization), replacing the fixed hard-coded category list everywhere in
  the app, plus a security fix (the `proxy-addr` critical advisory, backend UUID validation, Node 22). **Two
  new High findings block promotion: Finding 46** — a category change made during an outage (even creating
  a brand-new one) is silently undone on the next login, because `syncCategoriesWithApi()` has no
  pending-save protection at all, unlike the fix already shipped for day templates; **Finding 47** — `PUT`
  can archive the protected system "General" category even though `DELETE` correctly refuses. Everything
  else — dynamic category integration, cascading rename, cross-user isolation across a user switch without
  reload, the login-gate-blocking bug fix, and the security fixes — all confirmed working. Also noted: the
  Node 22 Docker upgrade doesn't reach real production, which deploys via PM2 directly on the host, not
  this Docker image. 292/292 checks twice, 14/14 production-mode.
- [2026-10-06-qa-productive-classification-release.md](reports/2026-10-06-qa-productive-classification-release.md)
  — **hold promotion of `ff54b82`.** Productive classification, the bulk toggle, the Work Effectiveness KPI and
  the Settings pills all work in the UI, and regression is clean (152 API + 109 E2E ×2, no retries). Blocking:
  Finding 45 (an API save that omits `isProductive` erases the stored choice), the asset version was not bumped
  (`2.9.22`) so cached old JavaScript keeps triggering it, and the runbook does not cover the new column
  migration (the schedule fails to load until `npm run migrate` runs). The `v2.7.0` tag was moved again and no
  longer contains this feature.
- [2026-10-04-qa-v2.7.0-promotion-readiness.md](reports/2026-10-04-qa-v2.7.0-promotion-readiness.md) — **not
  ready to promote v2.7.0.** The release code change is version-only and the migrations are idempotent, but
  the day-template outage-recovery path (Finding 44's fix) fails intermittently: a template can reappear
  after reload or a rename can revert on screen, even though the server ends up correct. Probable cause is
  two concurrent template syncs at startup, with a fetch-before-pending-read window. Also: the runbook's
  tag-verification step expects `c28e3f9`, but the tag is `ecb20a5`, and `ls-remote` shows the tag object,
  not the commit.
- [2026-10-04-qa-retest-findings-43-44-and-production-readiness.md](reports/2026-10-04-qa-retest-findings-43-44-and-production-readiness.md)
  — retest of dev's fix `cbb27fd` for Findings 43 and 44. **Both fixed and verified live**: template edits and
  deletes made during an outage now survive reload and reach the server after recovery; out-of-range and
  off-grid slot keys are dropped. Production containers verified read-only (compiled code matches the QA
  build). One Low doc inaccuracy remains: over-long template names are truncated, not rejected as the doc
  states. Recommends promoting. 249/249 checks, 14/14 production-mode.
- [2026-10-04-qa-multi-select-bulk-actions-cloud-templates.md](reports/2026-10-04-qa-multi-select-bulk-actions-cloud-templates.md)
  — complete testing of a new feature commit (`0b76ab3`): multi-slot selection (Ctrl+Click,
  Shift+Click 2D range), a floating bulk-action bar (status/category/assign/clear) with Ctrl+Z/Ctrl+Y
  undo-redo, a grid scroll-jump fix, tightened duration auto-rules, and Day Templates moving from
  `localStorage`-only to a real PostgreSQL-backed `/api/templates` REST API. **Multi-select, bulk
  actions, undo/redo, the scroll fix, and the duration rules all confirmed working correctly — no
  issues.** Two new findings: **44 (High)** — editing or deleting an *existing* day template during
  an outage is silently undone on the next reload (the same class of bug as Finding 41, in a sibling
  code path — `syncDayTemplatesFromApi()` — that Finding 41's fix never touched; a *new* template
  created during an outage correctly survives via a different retry path, confirmed working); **43
  (Medium)** — the server's template slot-key validation checks digit *shape* only
  (`/^\d{2}:\d{2}$/`), so `25:99`, `24:00`, and `09:15` (a real clock time, just not 30-minute
  aligned) all pass through unfiltered. Also noted: `docs/API_DOCUMENTATION.md` wasn't updated for
  the four new endpoints (only Swagger was) — a process gap, not a functional defect. All new/updated
  tests written before running the full pass, per the standing rule that new functionality gets
  covered before being graded: new `api/16-day-templates.spec.ts`, new
  `e2e/multi-select-bulk-actions.spec.ts` (own `test:e2e:batch9`), 4 new isolation cases in
  `api/02-isolation.spec.ts`, and updates to `e2e/day-templates.spec.ts` and
  `e2e/grid-quick-actions.spec.ts`. 248/248 checks twice, 14/14 production-mode.
- [2026-09-30-qa-production-readiness-v2.6.0.md](reports/2026-09-30-qa-production-readiness-v2.6.0.md) —
  production-readiness review of the tagged release `v2.6.0` (`21b96d5`, one commit past the `d4fd8ef` fix
  build retested below — purely a version bump, no functional changes). **Recommends promoting.** Tag
  hygiene is clean this time (`v2.6.0` points exactly at `main`'s tip, unlike the `v2.5.0` tag which sat
  three commits behind at release time). Every version string agrees (`2.6.0`: API root, API health, header
  badge, `server/package.json`); cache-busting consistent (`?v=2.9.14`, 39 references); no DB migration
  needed. Independently re-ran the new deployment runbook's own smoke-test commands against the QA
  production-mode container and confirmed every documented expected output, including its rollback
  section's claimed `v2.5.0` asset version (verified `2.9.7` directly against that tag). One expected,
  non-regression fix: two hard-coded `'2.5.0'` version assertions in `api/14-production-hardening.spec.ts`
  updated to `'2.6.0'`. 212/212 checks twice, 14/14 production-mode. Findings 37-42 all confirmed still
  fixed; no new findings.
- [2026-09-30-qa-retest-findings-40-41-42.md](reports/2026-09-30-qa-retest-findings-40-41-42.md) — same-day
  retest of dev's fix (`d4fd8ef`) for all three findings from the follow-up report below. **All three
  confirmed fixed live: Finding 40** (header release now measures real slack — brand/nav/actions widths
  vs. available space — instead of the `space-between`-pinned edge); **Finding 41** (quick-edit saves now
  `await` before toasting, track unconfirmed saves in a persisted `pendingSlotSaves` map, and the
  reload-time sync merges pending edits over stale server data and auto-retries them — the same durable
  pattern used for the Notes save-behaviour fix); **Finding 42** (delete-template now opens a themed modal
  matching the app's other four delete confirmations). Also caught and covered a bonus fix in the same
  commit: an `alert()` in empty-template-name validation, the identical native-dialog anti-pattern as
  Finding 42, also replaced with a themed toast. All `test.fail()` markers converted to normal tests;
  212/212 checks twice, 14/14 production-mode, zero known defects remaining from this thread.
- [2026-09-30-qa-followup-v2.5.0-plus-templates.md](reports/2026-09-30-qa-followup-v2.5.0-plus-templates.md)
  — follow-up covering three new commits (`6594984`): **Findings 37, 38, 39 all confirmed fixed live.**
  Two new High findings: **41** — the new grid quick status/inline-editing save paths
  (`changeSlotStatus`, `saveInlineTaskTitle`, `saveInlineDuration`) show a success toast and silently
  lose the edit on a save failure — the identical anti-pattern this project spent Findings 08-12
  fixing for Notes, reintroduced fresh; **40** — Finding 38's own fix has a narrower defect where a
  compacted header can get stuck compact forever at any width, because the edge it measures for
  release sits in a `justify-content: space-between` row that keeps it pinned near the viewport edge
  regardless of window width. One new Low finding, added after being asked directly whether it matched
  the app's theme: **42** — deleting a day template uses the browser's native `confirm()` dialog, the
  only delete flow in the app that doesn't use the themed modal every other delete action uses. Day
  Templates otherwise tested positively — the "Least Priority Rule" is correctly implemented and
  clearly communicated in the UI. Also: a rate-limiter housekeeping lesson (a registration actually
  costs 2 auth-budget attempts, not 1, because `GET /api/auth/config` fires on every app load) that had
  let one E2E file quietly reach exactly the 50-attempt edge; fixed by splitting it into a 7th batch.
  211/211 checks twice, 14/14 production-mode.
- [2026-09-28-qa-post-release-v2.5.0.md](reports/2026-09-28-qa-post-release-v2.5.0.md) — first
  review after `v2.5.0` went to production (2026-09-27), covering three later commits on `main`
  (`2565f4b`): the new live NOW indicator **works** (Week/Day/Month, populated cells, midnight;
  6 new tests, 200/200 checks twice), but the review found **a High defect that is live in production today (38)**: the
  header layout manager oscillates between compact and expanded on an *idle* page for display names
  longer than ~11 characters at widths from ~1520px (measured on the exact `v2.5.0` commit as well as
  `main`) — the earlier "2 of 9" observation was this, not the timing race it was reported as, and
  the report corrects that. Also: **39** Swagger UI is publicly reachable in production (already in
  the dev team's own deploy log; now pinned by a test), **37** `/api/health` still says 2.4.0 while
  `/api` says 2.5.0, and production ships the header badge "v2.4.1 Web" because the `v2.5.0` tag
  predates the fix.
- [2026-09-26-qa-ui-revamp-final-verification.md](reports/2026-09-26-qa-ui-revamp-final-verification.md)
  — final verification (`8ebf89a`) of the dev team's reply to the production-readiness review.
  **Still recommends promoting to production.** The cache-busting bump (`v=2.9.7`) is confirmed
  clean. The claimed "ResizeObserver hardening" for content-driven header overflow is **not
  reliably resolved** — the identical synthetic stress test from the prior round, re-run 9 times in
  a row, only triggered correct compaction on 2 of 9 attempts (confirmed via an independent observer
  that the underlying `ResizeObserver` itself fires every time; the app's own callback appears to
  sometimes read layout state before it's fully committed). Doesn't change the recommendation,
  because nothing in the current app actually produces that scenario, and the real, thoroughly-
  exercised scenario (a user resizing their browser) remains 100% clean across a fifth independent
  322-width sweep. Also noted: the `v2.5.0` tag the dev reply describes under "Next Steps" does not
  exist on the remote yet. 190/190 checks (126 API + 64 E2E) each run twice, plus a clean 13/13
  production-mode pass.
- [2026-09-26-qa-ui-revamp-production-readiness.md](reports/2026-09-26-qa-ui-revamp-production-readiness.md)
  — production-readiness review ahead of the dev team's planned deploy (`b16314d`, seven commits
  since `v2.4.1`). **Recommends promoting, after bumping the cache-busting version string** — the
  final header fix (`getRightmostActionEdge()`) is confirmed correct for real browser resizes
  (independently re-verified with a synthetic stress test beyond the dev team's own reply), but
  `b16314d` itself missed bumping `app.js`'s `?v=` despite changing its content — a returning
  user's cached copy would never receive the fix just verified. Also flagged: still no release tag
  cut, seven commits into this revamp. Full regression (190/190, ×2) plus, for the first time in
  this UI-revamp thread, the opt-in `NODE_ENV=production` suite (13/13) and a fresh screenshot/
  interaction sanity pass across every main view at three viewport tiers, since the last six rounds'
  attention was almost entirely on the header — nothing new or regressed found anywhere else.
- [2026-09-26-qa-ui-revamp-retest-4.md](reports/2026-09-26-qa-ui-revamp-retest-4.md) — fourth
  retest of dev's fixes (`e341984`): **Finding 36 confirmed fixed with a structural approach** — a
  `ResizeObserver`-driven JS layout manager backstopping retuned CSS breakpoints — closing out a
  header-overflow defect class that recurred across five consecutive commits. Verified with an
  exhaustive 322-width sweep (316–1600px, 4px steps) plus real clicks at the three formerly-broken
  widths; zero exceptions found. One latent (not currently observable) issue flagged: the new JS
  backstop's overflow check always reads `#logoutBtn`'s position, never the DOM's actual rightmost
  button (`#importBtn`) — harmless today only because the CSS breakpoints alone are generous enough
  that the backstop never needs to engage. The regression-guard sweep test was widened from a
  curated width list to a genuinely continuous 8px-step sweep across the full range, since a
  hand-picked list has now missed this exact bug class multiple times. 190/190 checks (126 API +
  64 E2E), each run twice.
- [2026-09-24-qa-ui-revamp-retest-3.md](reports/2026-09-24-qa-ui-revamp-retest-3.md) — third
  retest of dev's fixes (`f0605e3`): **35, 34, and the unfiled Month-view mobile clipping all
  confirmed fixed.** But fixing 35 (reverting `.view-nav` to `flex-shrink: 0`) removed the header's
  only remaining slack, opening **1 new finding (36, High)**: Export/Import/Logout/the notification
  bell render completely off-screen at **1141–1311px and 1351–1505px** — two large bands covering
  many ordinary laptop widths (including the very common 1366×768) — with
  `document.documentElement.scrollWidth` reporting no overflow at all, meaning every prior
  scrollWidth-based check (ours and the dev team's own reported verification table) missed it. This
  is the fourth consecutive round where a header-overflow fix relocated rather than closed the
  underlying gap; the report recommends a structural fix (real shrink/wrap, or a single
  resize-observer-driven compaction toggle) over a fifth breakpoint patch. The regression-guard
  sweep test was rewritten to check button bounding boxes directly instead of `scrollWidth`, since
  that's what actually missed this. 189/189 checks (126 API + 63 E2E, 3 known-defect markers), each
  run twice.
- [2026-09-24-qa-ui-revamp-retest-2.md](reports/2026-09-24-qa-ui-revamp-retest-2.md) — second
  retest of dev's fixes (`06b91a1`): **29 and 33 both confirmed fixed** with a finer 4px-step sweep
  (316–1440px) specifically targeting the two new breakpoints' own edges (1140/1141px,
  1279/1280px) — no useful control hidden anywhere in that range now for the page-overflow failure
  mode. But this same commit introduced **2 new findings**: **35 (High)** — unconditional CSS added
  while fixing 29 lets the top nav overflow its own box and overlap the user badge at
  **1280–~1330px** (Playwright's own default viewport and one of the most common real desktop
  widths), making Settings unclickable and breaking 4 previously-green tests in
  `change-password.spec.ts`; and **34 (Medium)** — the demo-mode content seeding added to fix the
  "empty shell" follow-up renders wrong for 3 of 4 content types (generic "30m | 0m" durations,
  literal "+undefined pts" in the habit log, and a seeded journal note that never reaches the
  editor — only the seeded todos render correctly). 184/184 checks (126 API + 58 E2E, 9
  known-defect markers, 4 of them newly-broken pre-existing tests), each run twice.
- [2026-09-24-qa-ui-revamp-retest.md](reports/2026-09-24-qa-ui-revamp-retest.md) — retest of dev's
  fixes (`5db4afe`): **30 (demo mode), 31 (cache version), 32 (badge) all fixed**, plus both
  usability enhancements (grid scroll, notes tab/toolbar) verified working well. **29 is NOT
  fixed — it relocated** from 768–900px to 1024–~1227px (same root cause, one breakpoint over),
  found via a full 320–1440px width sweep rather than re-checking the original spot widths; **1 new
  minor finding** (33: the narrowest phone width, 320px, still clips a header button by ~10px).
  179/179 checks (126 API + 53 E2E, 2 known-defect markers), each run twice.
- [2026-09-23-qa-ui-revamp-responsive.md](reports/2026-09-23-qa-ui-revamp-responsive.md) — first
  round after production deployment: dedicated coverage plus a usability/aesthetic review for the
  UI revamp commit (`5298d9e`, responsive design system). **4 new findings**: header action buttons
  unreachable on tablet widths 768–900px (29, High — contradicts the commit's own goal), the new
  `?demo=true` preview mode never actually shows the app (30), a missed cache-busting version bump
  (31), and a stale "v2.3" version badge (32); 174/174 checks (126 API + 48 E2E, 2 new known-defect
  markers), each run twice.
- [2026-09-22-qa-password-management-retest-3.md](reports/2026-09-22-qa-password-management-retest-3.md)
  — third retest (`448ea06`): **18, 25, 26, 27, 28 all verified fixed**. This closes every finding
  raised across the whole password-management review (13–28); zero known-defect markers remain;
  166 checks, prod-mode 13/13, no new findings.
- [2026-09-21-qa-password-management-retest-2.md](reports/2026-09-21-qa-password-management-retest-2.md)
  — second retest (`165bd81`): **17, 19, 23, 24 verified fixed**, 18 one string short; **4 new findings**
  incl. a reset token that can be spent several times concurrently (28 — also corrects an earlier QA
  claim) and legacy long-password accounts locked out by the new login rule (25); 165 checks, prod-mode 13/13.
- [2026-09-21-qa-password-management-retest.md](reports/2026-09-21-qa-password-management-retest.md)
  — retest of dev's fixes (`0563993`): the **blocking defects (13, 14, 15, 16, 20, 21, 22) are fixed
  and verified**; **17 (timing) and 18 (docs) are not resolved, 19 only partly**; **2 new lower-severity
  findings** (23 displayName validation, 24 session check fails open); 160 checks + 6 known-defect
  markers, prod-mode 13/13.
- [2026-09-21-qa-password-management.md](reports/2026-09-21-qa-password-management.md) — strict
  pre-production review of change/forgot/reset password (commit `8fbc404`): **verdict — not ready to
  deploy as-is**; **10 new findings** incl. reset-link poisoning via Origin/Referer (14), a missing
  `schema.sql` table that 500s forgot-password (13), sessions surviving resets (15); 151 checks + 11
  known-defect markers.
- [2026-09-20-qa-retest-5.md](reports/2026-09-20-qa-retest-5.md) — fifth retest: **Finding 12
  confirmed fixed**, verified against reload-during-outage, two-failed-weeks and launch-retry edge
  cases; **no new findings, no expected-failure markers left**, 119/119 checks, no flakes.
- [2026-09-20-qa-retest-4.md](reports/2026-09-20-qa-retest-4.md) — fourth retest against the new
  **`v2.4.0` tag**: Findings **06, 10, 11 confirmed fixed**, waits removed from the daily-journal
  test, **1 new narrower finding** (12: a failed note save is dropped if you leave that day before
  the server recovers); 118/118 checks, no flakes.
- [2026-09-20-qa-retest-3.md](reports/2026-09-20-qa-retest-3.md) — third retest: **Finding 09
  fixed**, Finding 06 much improved (7/12 → 1/15), but the fixes introduced **2 new data-corruption
  findings** (10, 11: notes land in the wrong day/sheet); 117 checks, 1 first-attempt flake.
- [2026-09-20-qa-retest-2.md](reports/2026-09-20-qa-retest-2.md) — second retest: **Finding 08
  confirmed fixed**, **Finding 06 still not resolved** (root cause corrected: a late sync GET
  overwrites unsaved edits), **1 new finding** (failed notes saves read "Saved"), 116/116 checks.
- [2026-09-20-qa-retest.md](reports/2026-09-20-qa-retest.md) — retest against the dev team's fix:
  **Finding 07 confirmed resolved**, **Finding 06 only partially resolved** (narrowed, not closed —
  confirmed by a live network-trace diagnostic), plus **1 new finding** (a performance regression
  introduced by the Finding 06 fix), 114/114 regular-suite checks passing.
- [2026-09-17-qa-production-readiness.md](reports/2026-09-17-qa-production-readiness.md) —
  coverage for the "production ready" round (Helmet/CORS/error-masking hardening, migration
  decoupling, HTTPS reverse proxy, Daily Journal), a full end-to-end smoke test of the actual
  production Docker deployment, plus **2 new findings**, 114/114 regular-suite checks passing.
- [2026-09-16-qa-retest.md](reports/2026-09-16-qa-retest.md) — retest against the dev team's fix:
  **Finding 05 confirmed resolved**, docs gap confirmed closed, 106/106 checks passing.
- [2026-09-09-qa-new-features.md](reports/2026-09-09-qa-new-features.md) — coverage for 5 new
  commits (Google Sign-In, rewritten todo PATCH, UI persistence features) plus **1 new finding**,
  106/106 checks passing.
- [2026-09-08-qa-retest.md](reports/2026-09-08-qa-retest.md) — retest against the dev team's fix:
  **Finding 04 confirmed resolved**, 90/90 checks passing.
- [2026-09-07-qa-new-features.md](reports/2026-09-07-qa-new-features.md) — coverage for 3 new
  feature commits (due dates, note sheets, date-range validation) plus **1 new finding**, 89/90
  checks passing.
- [2026-08-31-qa-retest.md](reports/2026-08-31-qa-retest.md) — retest against the dev team's fix:
  **all 3 prior findings confirmed resolved**, 48/48 checks passing.
- [2026-08-23-qa-findings.md](reports/2026-08-23-qa-findings.md) — original findings (3 issues,
  46/48 checks passing).

## Quick start (local)

Requires: Node 20+, Docker Desktop.

```bash
npm install

# 1. Pull a read-only, pinned copy of the dev repo's source (never modified, never committed)
npm run checkout:dev-ref

# 2. Bring up the QA stack: its own Postgres, its own API container, its own nginx —
#    all on ports that never collide with a dev's local DayFlow instance.
npm run stack:up

# 3. Run the suites
npm run test:api
npm run test:e2e

# 4. Tear down
npm run stack:down
```

See [docs/ARCHITECTURE.md#local-hostname-setup](docs/ARCHITECTURE.md#local-hostname-setup) before
running `test:e2e` for the first time — one one-line hosts-file entry is required for the browser
tests to exercise the app the same way production does.

**Sharing a running environment with a manual tester?** `api/13-proxy.spec.ts` deliberately
exhausts the auth rate limiter as part of checklist item #7 — that's the point of the test, not a
bug, but it means anyone else hitting the same environment through nginx right after will also see
"Too many authentication attempts" until the window resets. Run `npm run stack:reset-api` after
`test:api` before handing the environment to someone for manual use — it only restarts the API
container, no data is lost. (This used to also mean one client's lockout leaked to a *different*
client — a real DayFlow gap, fixed 2026-08-31, see
[reports/2026-08-31-qa-retest.md](reports/2026-08-31-qa-retest.md). What's left is just the
limiter doing its job against a shared environment, not a bug.)

**`npm run test:e2e` now runs in four batches (three from 2026-09-21, two until then) with a
`stack:reset-api` in between**, as of 2026-09-17. The suite has grown enough (24 registrations/logins
across 9 files at last count) that a single clean run started brushing up against the very same
shared 50-attempts/15-min budget `api/13-proxy.spec.ts` exercises above — confirmed live with a
direct 429 probe against nginx-qa immediately after a run that failed several unrelated tests with
the exact "registration never completes" symptom this same budget exhaustion has always produced.
Not a DayFlow bug (the limiter is doing exactly its job) — a QA-suite scaling issue, fixed by
splitting `test:e2e` into `test:e2e:batch1`/`batch2` (see package.json) with a reset between them.
Keep the batches roughly balanced by registration count as new e2e files are added, or this will
quietly resurface — confirmed resurfacing 2026-09-23 when `e2e/responsive-ui.spec.ts` (7
registrations) was first dropped into the already-dense password-management batch (`forgot-password.spec.ts`
+ `change-password.spec.ts`, which each make several *non-registration* auth calls — wrong
passwords, resets — against the same shared budget): its later, desktop/tablet-viewport tests
started reliably timing out waiting for `#app` after registration. Fixed by giving it its own
`test:e2e:batch4` rather than rebalancing the password batch.

**Update 2026-09-28 — five batches now, and balance by *total* auth calls, not registrations.**
`e2e/now-indicator.spec.ts` (6 registrations) was first placed in batch 3 on the reasoning that batch 3
had the fewest registrations. It failed at registration anyway, because the two password specs in that
batch spend the shared 50-per-15-minutes budget on many non-registration calls (wrong passwords, resets).
It now has its own `test:e2e:batch5`. When adding an e2e file, count every `/api/auth/*` request it (and its
neighbours) will make, and put it where the total stays comfortably under 50.

**Update 2026-09-30 — seven batches now, and a registration costs 2 attempts, not 1.**
`authRateLimiter` is mounted on the whole `/api/auth` router, and `setupGoogleAuth()` calls
`GET /api/auth/config` on *every* app load (registration or not) to check for a configured Google
client ID — so `registerAndLoginViaUI()`'s single `page.goto('/')` + register actually spends 2 of
the shared 50 attempts, and even a bare page load with no registration (e.g. a `?demo=true` test)
spends 1. `e2e/responsive-ui.spec.ts` had drifted to 24 registrations (48 attempts) plus 4 demo-mode
loads (4 attempts) = 52, silently over budget the moment a 25th test was added to it — it had been
passing at exactly 50 by luck. Fixed by moving the four header-layout/version tests it also held
(Finding 38, Finding 40, the version badge — all needing a real display name, unlike most of the
file) into their own `e2e/header-layout.spec.ts` / `test:e2e:batch7`. When counting a batch's budget
going forward, count 2 per `registerAndLoginViaUI()` call and 1 per bare authenticated-app page load,
not 1 per registration.

**Update 2026-10-07 — the same lesson applies to `test:api`, not just the E2E batches.** `vitest run`
(no batching) ran every `api/*.spec.ts` file against one shared container with no reset in between,
which was safe while the suite was small. It quietly grew past the 50-attempt budget once
`api/18-custom-categories.spec.ts` and the other additions landed: a careful recount found 47 total
`/api/auth/*` hits across just the non-isolated files (every call under `/api/auth`, not only
`register`/`login` — `/auth/me`, `/auth/config`, `/auth/google` all share the same limiter), which is
too close to the edge to trust as the suite keeps growing. `api/13-proxy.spec.ts` and
`api/15-password-management.spec.ts` were already known to need isolation (see above); `test:api` is
now four batches (`test:api:batch1`-`batch4`) with a `stack:reset-api` between each, the same pattern
as the E2E chain. When adding a new `api/` file, count every `/api/auth/*` hit it makes (including
ones reached via a shared helper like `registerTestUser()`) and keep each batch comfortably under 50.

**Verifying `NODE_ENV=production`-only behavior** (error-message masking, and the removal of every
route's fallback to the in-memory store on a DB failure — see commit 1be7769) needs two extra,
opt-in containers neither `test:api` nor `test:e2e` bring up: `npm run prodcheck:up` (after
`stack:up`), then `npm run test:prodmode`, then `npm run prodcheck:down` when done. See
`docker-compose.prodcheck.yml` and `prodcheck/15-production-mode.spec.ts` for exactly what these
check and why they need a dedicated environment.

## Ground rules (short version)

1. This repo never pushes to, branches, or PRs against `DayFlow`. Access to it is read-only,
   for source reference and pinning a commit/tag to test against.
2. Bugs are filed as issues against `DayFlow`, with repro steps — QA does not fix them here or there.
3. No shared database, no shared ports, no shared running instance with dev. Ever.

Full detail: [docs/GROUND_RULES.md](docs/GROUND_RULES.md).
