# DayFlow QA — Multi-Slot Selection, Bulk Actions, and Day Templates Cloud Persistence — 2026-10-04

One new commit landed on `main` since the last pin (`21b96d5`, the `v2.6.0` tag): `0b76ab3`
("feat(grid,templates): add multi-slot selection, bulk actions, and day template cloud persistence").
This is a substantial feature commit — ~2,000 lines across 22 files — covering three distinct pieces of
new functionality:

1. **Multi-slot selection and bulk actions**: Ctrl+Click and Shift+Click (2D range) selection on the
   schedule grid, a floating bulk-action bar (status, category, assign task, clear), and Ctrl+Z/Ctrl+Y
   undo/redo for all of it.
2. **Day Templates cloud persistence**: templates moved from `localStorage`-only (flagged as a known
   limitation in the 2026-09-30 follow-up report) to a real PostgreSQL-backed REST API
   (`/api/templates`, table `user_day_templates`).
3. **Two smaller fixes**: an unwanted grid scroll-jump during slot updates, and a duration auto-rule
   tightening ("Done" now always sets the full planned duration; "Pending" now resets it to 0).

No test coverage existed for any of this before today — all of it was written this round, specifically to
cover the new functionality, before running the full pass.

**Verdict: multi-select, bulk actions, undo/redo, the scroll-jump fix, and the duration auto-rules are all
correctly implemented — confirmed live, no issues found.** Day Templates cloud persistence has a real
High-severity data-loss defect in the same shape as Finding 41, in a code path Finding 41's fix didn't
reach. One Medium server-side validation gap was also found. Details below.

| | |
|---|---|
| **Prepared** | 2026-10-04 |
| **Commit tested** | `0b76ab385ee6bc7bb271966c145dec5f11a8bb7e` (`main`) |
| **Previous pin** | `21b96d5ba5a6b99afb766195c4a0ab1f3f6898bd` (tag `v2.6.0`) |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 248 checks passing** (146 API + 102 E2E across 9 batches), run twice with identical
results, with 2 known-defect markers (Finding 44 ×2 — each asserts the correct behaviour and will flip
loudly when fixed) and one in the API suite (Finding 43, via `it.fails()`). **Production-mode suite: 14/14.**
`contract:check` and `schema:check` clean (7 tables now, `user_day_templates` added). Cache-busting:
`?v=2.9.20` consistent across all references.

| # | Item | Severity | Verdict |
|---|---|---|---|
| **44** | Editing or deleting an existing day template during an outage is undone on reload | **High** | ❌ **New — open** |
| **43** | A template slot's time key is validated by digit-shape only, not real range/grid-alignment | Medium | ❌ **New — open** |
| — | Multi-slot selection (Ctrl+Click, Shift+Click 2D range) | — | ✅ Works |
| — | Bulk actions (status, category, assign task, clear) + Ctrl+Z/Ctrl+Y undo/redo | — | ✅ Works |
| — | Bulk actions reuse the Finding 41 pending-save safety net | — | ✅ Works |
| — | Grid scroll-jump fix | — | ✅ Works |
| — | Duration auto-rules (Done→full, Partially Done→half, Pending→0) | — | ✅ Works |
| — | Day Templates cloud API — CRUD, validation, user isolation | — | ✅ Works (except Finding 43) |
| — | Day Templates first-login migration (local → cloud) | — | ✅ Works |
| — | `docs/API_DOCUMENTATION.md` not updated for the new `/api/templates` endpoints | — | ⚠️ Process gap, noted below |

---

## Finding 44 (High, New) — Editing or deleting an existing day template during an outage is undone on reload

**Where:** `src/js/settings.js`, `syncDayTemplatesFromApi()`.

**What a user sees.** Rename or delete one of their day templates while the connection to the server is
briefly down (or the request otherwise fails). The change applies instantly and looks successful. The next
time the app syncs — on the very next reload, or the next login — the rename silently reverts, or the
"deleted" template reappears, with no error and no indication anything went wrong.

**Confirmed live**, by aborting `**/api/templates` requests mid-action and reloading:

| Action | Local state right after | State after reload |
|---|---|---|
| Rename an existing template | "Renamed During Outage" | **"Productive Workday" (reverted)** |
| Delete an existing template | Removed from the list | **Reappears** |
| *(for comparison)* Create a brand-new template | "Created During Outage" | **Survives correctly** |

**Root cause.** `saveDayTemplate()` and `deleteDayTemplate()` both update local state and the UI
immediately, then sync to the server in the background with only a `console.warn` on failure — no pending-
save tracking, unlike the fix this project shipped for Finding 41. The real exposure is in
`syncDayTemplatesFromApi()`, which runs on every login:

- If the server has templates for this user (the normal case after the first login), it fetches them,
  uploads any **local-only** template whose `id` isn't yet known to the server, and then
  **unconditionally replaces local state with that merged list.**
- A *new* template survives this because its `id` isn't on the server yet, so the "upload if unknown"
  step catches it and re-uploads it on the very next sync — a real, working safety net for that one case.
- An *edit* to an *already-synced* template, or a *delete* of one, does **not** get this protection: the
  `id` is already known to the server (just with the pre-edit data, or still present after a failed
  delete), so the merge step's condition never fires. The next sync just pulls the server's stale
  record and overwrites local state with it — reverting the edit, or resurrecting the delete.

This is the exact same class of defect as Finding 41 (optimistic UI + a background save that can silently
fail + a later sync that trusts the server over an un-flagged local change) — just in a sibling feature that
Finding 41's fix never touched, since that fix only covers `src/js/state.js`'s schedule-slot
`pendingSlotSaves` map, not day templates.

**Suggested fix direction.** Apply the same pattern already proven for schedule slots: track
unconfirmed template saves/deletes in a small pending map, have `syncDayTemplatesFromApi()` keep (or
re-apply) any pending change instead of trusting the server unconditionally, and retry it on the next sync.

**Coverage added.** Two `test.fail()` markers in `e2e/day-templates.spec.ts` (rename-during-outage,
delete-during-outage), plus a normal test confirming the create-during-outage case already works correctly
via the existing "upload unknown id" retry. Stable across two runs.

## Finding 43 (Medium, New) — A template slot's time key is validated by shape only, not by actual range

**Where:** `server/src/routes/templateRoutes.ts`, `sanitizeSlots()`.

Every slot key is checked against `/^\d{2}:\d{2}$/` — two digits, a colon, two digits — and nothing else.
Confirmed live that all of these are accepted and stored as-is:

| Key sent | What's wrong with it | Accepted? |
|---|---|---|
| `25:99` | Hour and minute both out of any valid range | ✅ Accepted |
| `24:00` | Hour one past the valid 0–23 range | ✅ Accepted |
| `09:15` | A real clock time, but not one of the grid's 30-minute-aligned slots (`00:00`, `00:30`, `01:00`, …) | ✅ Accepted |

**Impact.** `applyDayTemplate()` (`app.js`) iterates every key in a template's `slots` object with no
further validation of its own, building `` `${dateStr}_${timeKey}` `` directly. A template containing one of
these keys would create a schedule slot the grid has no row for — present in the user's week data and
counted by analytics, but invisible and unreachable through the UI. Currently the only way such a key
could get into a template is a direct API call (the UI's own template editor only offers the real
30-minute options), so the practical exposure today is low, but the validation gap is real and would bite
immediately if any future feature (bulk import, a public template library, etc.) accepts more flexible
input.

**Coverage added.** `it.fails()` in `api/16-day-templates.spec.ts` asserting all three bad keys above are
rejected or dropped — currently all three pass through.

## Multi-slot selection and bulk actions: works correctly

Tested directly, all passing first try and stable across two full runs:

- **Ctrl+Click** toggles individual slots in and out of a multi-selection; the floating bulk-action bar
  appears once 2+ slots are selected and shows the right count and total duration.
- **Shift+Click** selects a contiguous 2D range — verified both within a single day (multiple time slots)
  and across multiple days in week view (a day × time rectangle).
- **Bulk status** (Done / In Progress / Pending), **bulk category**, **bulk assign task** (via its own
  modal), and **bulk clear** (behind a themed confirm modal, matching the app's established delete-modal
  pattern) all correctly apply to every selected slot, not just one.
- **Ctrl+Z / Ctrl+Y** undo and redo a bulk action atomically across every slot it touched, for both a
  status-change action and a clear action.
- Plain, un-modified clicks still behave exactly as before (select, then open the modal on a second click)
  — no regression to the existing single-slot interaction.
- Bulk edits correctly reuse the Finding 41 `pendingSlotSaves` safety net: aborting the background save for
  a bulk status change still leaves the change intact after a reload, the same guarantee single-slot quick
  edits already have.

**Coverage added.** New `e2e/multi-select-bulk-actions.spec.ts`, 12 tests, own `test:e2e:batch9`.

## Duration auto-rules and the scroll-jump fix: both confirmed working

- **Duration auto-rules.** Moving a slot through Partially Done (sets actual to half the planned duration)
  and then straight to Done now correctly resets actual to the *full* planned duration — previously it only
  did this if actual was already 0, so an in-progress slot moved to Done kept its stale partial value.
  Reverting to Pending now also correctly resets actual to 0. Confirmed via the status quick-menu's full
  Pending → Partially Done → Done → Pending cycle. One thing worth knowing while writing this test: selecting
  "Partially Done" from the quick-menu automatically opens the inline duration editor a moment later (a
  deliberate UX touch, not a bug) — a test asserting on the badge's *text* right after that selection needs
  to close that editor (Escape) first, or it's racing a real, intentional feature.
- **Scroll-jump fix.** Updating a slot while scrolled down the grid no longer resets the scroll position.
  Confirmed by scrolling the grid container, triggering an update via a direct DOM `click()` dispatch rather
  than Playwright's own `.click()` — Playwright auto-scrolls a target into view before clicking it, which
  would have scrolled the container back up as an artifact of the *test*, not a real interaction (a real
  user only clicks something already on their screen).

**Coverage added.** Both folded into `e2e/grid-quick-actions.spec.ts`.

## Day Templates cloud API: correct, except Finding 43

`server/src/routes/templateRoutes.ts` (`GET`/`POST /api/templates`, `PUT`/`DELETE /api/templates/:id`)
tested directly against the real database:

- A brand-new user has zero templates until they create one (no server-side seeding — the two built-in
  defaults are seeded client-side on first sync, not by the API).
- `POST` creates with an auto-generated id when none is given, and correctly rejects an empty or
  whitespace-only name with 400.
- `POST`ing with an existing id **upserts** rather than duplicating — confirmed only one row results.
- `PUT` updates only the fields actually provided (`COALESCE`), leaving the rest untouched; an empty name
  is rejected with 400 and does **not** clear the existing name; a non-existent id is a clean 404.
- `DELETE` removes the template; repeating it, or deleting an id that never existed, is a clean 404.
- **User isolation** (added to `api/02-isolation.spec.ts`, per this project's standing rule that every new
  endpoint gets an isolation case added there first): user B cannot see user A's templates in a list, cannot
  update one by a known id (404, not silently ignored), and cannot delete one by a known id (404; it
  survives).

**Coverage added.** New `api/16-day-templates.spec.ts` (12 tests) plus 4 new cases in
`api/02-isolation.spec.ts`.

## Day Templates first-login migration: works correctly

The one-time migration that seeds a user's cloud templates from whatever they had locally (either their own
custom templates, or the two built-in defaults for a brand-new account) ran correctly and was verified
end-to-end against the real database, not just read from source.

## Process note: `docs/API_DOCUMENTATION.md` was not updated for the new endpoints

`server/src/server.ts` (the root endpoint listing) and `server/src/swagger.ts` were both updated for the new
`/api/templates` routes; `docs/API_DOCUMENTATION.md` — the markdown doc this suite's `contract:check`
diffs against — was not. `contract:check` reports clean because both sides are equally stale; there's
nothing to diff against yet for these four endpoints. Not a product defect, and `api/16-day-templates.spec.ts`
covers the actual contract directly, but worth flagging since it's the one place in this commit where
documentation visibly lagged the code.

## Method

Read the full diff (`git diff 21b96d5 0b76ab3`) file by file before writing any test — that's what
surfaced that `docs/API_DOCUMENTATION.md` wasn't touched (only `swagger.ts` was), and what led to writing
the cloud-sync tests around the exact asymmetry in `syncDayTemplatesFromApi()` (new templates get a retry
path via the "unknown id" merge; edits and deletes to existing ones don't) rather than guessing at random
failure scenarios. Verified that asymmetry live with three separate outage scripts (create, edit, delete)
before writing any permanent test, which is what caught that create genuinely survives while edit and
delete don't — a detail easy to miss if Finding 41's pattern were assumed to generalize automatically. The
server-side time-key validation gap (Finding 43) was found by testing boundary and off-grid values
(`25:99`, `24:00`, `09:15`) against the sanitizer's regex, not just a single "obviously wrong" input — the
first two are what a naive fuzz attempt would try, but `09:15` (a real, valid clock time that simply isn't
one of the app's own 30-minute slots) is the one most likely to occur by accident. One new test
(`grid-quick-actions.spec.ts`'s duration-rule check) flaked on its first full-suite run; root-caused via
repeated isolated runs and a direct read of `startInlineDurationEdit()`'s source, rather than assumed to be
environmental and retried away — the test was racing a real, intentional 60ms auto-edit-open behavior, and
needed to dismiss it (Escape) before asserting, the same way the project's own pre-existing status-popover
test already does.
