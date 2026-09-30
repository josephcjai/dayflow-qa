# DayFlow QA — Follow-up on v2.5.0 Fixes, New Grid Quick-Actions, and Day Templates — 2026-09-30

Three commits have landed on `main` since the last pin (`2565f4b`): `3fbf84e` (fixes for Findings 37, 38,
39), `a718312` (grid quick status actions and inline title/duration editing), and `6594984` (reusable Day
Templates). This round verifies all three fixes live, does complete functional and regression testing of
the two new features, and — per the request that triggered it — gives dedicated usability and
production-readiness commentary.

**Verdict: the three previously-reported findings are genuinely fixed, and Day Templates is a well-built,
well-communicated feature. But this round found two new High-severity defects, both introduced in the same
two commits that shipped the new functionality: the header's fix for Finding 38 has a narrower defect where
it can now get stuck compact forever (Finding 40), and all three new grid quick-edit paths silently lose
data on a save failure while claiming success (Finding 41) — the exact defect class this project spent five
rounds fixing for Notes, reintroduced fresh in new code.** I'd fix Finding 41 before this ships; it's the
same shape of bug that caused real user-reported pain last time. Details, evidence, and comments below.

| | |
|---|---|
| **Prepared** | 2026-09-30 |
| **Commit tested** | `6594984ed1c14659041815facc683cb7aff79e17` (`main`) |
| **Previous pin** | `2565f4bad63dd2363560c7b3821b393d6efc7195` |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 211 checks passing** (127 API + 84 E2E across 8 batches), run twice with identical
results, with 5 known-defect markers (Finding 40, Finding 41 ×3, Finding 42 — each asserts the correct
behaviour and will flip loudly when fixed). **Production-mode suite: 14/14.** `contract:check` and
`schema:check` clean. Cache-busting: `?v=2.9.13` applied to all 38 references, none stale.

| # | Item | Severity | Verdict |
|---|---|---|---|
| **41** | Grid quick-edit save paths show success and silently lose data on failure | **High** | ❌ **New — open** |
| **40** | Compacted header never releases once `nav-compact` engages, at any width | **High** | ❌ **New — open** |
| **42** | Deleting a day template uses a native browser dialog, not the app theme | Low | ❌ **New — open** |
| **38** | Header oscillates when the display name isn't short | High | ✅ **Fixed, confirmed live** |
| **39** | Swagger UI publicly reachable in production | Medium | ✅ **Fixed, confirmed live** |
| **37** | `GET /api/health` and `GET /api` report different versions | Low | ✅ **Fixed, confirmed live** |
| — | Day Templates ("Least Priority Rule" apply flow) | — | ✅ Works, well-communicated |
| — | Grid quick status/inline editing (happy path) | — | ✅ Works |

---

## Findings 37, 38, 39: confirmed fixed

All three verified against the actual running stack, not the commit message:

- **Finding 37** — `server.ts` now derives both `GET /api` and `GET /api/health` from a single exported
  `APP_VERSION = '2.5.0'` constant (previously two separate hard-coded strings that had drifted). Both
  endpoints now agree. `api/14-production-hardening.spec.ts`'s marker converted to a normal test; confirmed
  "expected to fail, but passed" before converting.
- **Finding 39** — Swagger UI (`/docs`, `/api-docs`) now returns a clean 404 under `NODE_ENV=production`,
  and the root endpoint's response no longer advertises `interactiveDocs` in production.
  `prodcheck/15-production-mode.spec.ts`'s marker converted; reconfirmed on the dedicated prodcheck
  container (14/14 passing).
- **Finding 38** — the header layout manager's "release" branch now measures actual content width
  (`scrollWidth` vs `clientWidth` on the display-name element) per compaction tier and only releases when
  the expanded layout will genuinely fit, instead of releasing by viewport width alone. The idle-oscillation
  loop (previously ~22 class-toggles/second at 1536px with a 16-character name) is gone. Both `test.fail()`
  markers in the old `e2e/responsive-ui.spec.ts` converted to normal tests (now in `e2e/header-layout.spec.ts`,
  see housekeeping below) and reconfirmed stable across two independent runs.

## Finding 40 (High, New) — Compacted header can get stuck compact forever

**Where:** `src/js/app.js`, `initHeaderLayoutManager()`'s release branch — the very code that fixed Finding
38.

**What a user sees.** Sign in with a longish display name, resize/maximize the browser to a width that
triggers compaction (roughly 1300-1450px), then widen the window back out — to full-screen on a 1920px or
even an ultrawide monitor. The header's Logout/Export/Import text labels and nav labels never come back.
The only way out is a full page reload.

**Reproduced and measured directly** (`page.evaluate` reading `header.className` and
`getBoundingClientRect()`):

| Step | Window width | Header classes |
|---|---|---|
| Baseline | 1700px | (none — uncompacted) |
| Narrowed | 1350px | `actions-compact nav-compact` |
| Widened back out | **1900px** | **`actions-compact nav-compact` — unchanged** |

**Root cause, from the source.** The release logic is gated in strict sequence — `nav-compact` can only
release if `actions-compact`'s own release condition doesn't need it, and vice versa is also gated:

```js
// Release Step 2: Nav compact
if (header.classList.contains('nav-compact') && !header.classList.contains('brand-compact')) {
  const navDelta = 420;
  if (currentEdge + navDelta <= windowWidth - 28) { header.classList.remove('nav-compact'); ... }
}
// Release Step 1: Actions compact — only runs if nav-compact is NOT active
if (header.classList.contains('actions-compact') && !header.classList.contains('nav-compact')) {
  ...
}
```

`currentEdge` comes from `getRightmostActionEdge()`, which measures the bounding-box right edge of the
rightmost button inside `.header-actions`. But `.header-actions` sits inside `.app-header`, a flex row with
`justify-content: space-between` — a CSS property whose entire purpose is to push the last child's right
edge flush against the container's right edge, regardless of how much slack that child's own internal
content has. The practical effect: `currentEdge` is always approximately `windowWidth - 24` (the header's
own right padding), no matter how narrow the window is or how wide it later becomes. Release Step 2's
condition is `currentEdge + 420 <= windowWidth - 28`, which given the above collapses to
`windowWidth - 24 + 420 <= windowWidth - 28`, i.e. `396 <= -28` — **never true, at any width.** Since
`nav-compact` can never release, and Step 1 (`actions-compact`) is itself gated on `!nav-compact`, both
classes are stuck together the moment `nav-compact` ever engages.

This is a narrower defect than Finding 38, in the same code, introduced by the same fix — Finding 38's fix
correctly made the *initial* release conditional on measured content fit, but the measurement it uses
(`getRightmostActionEdge()`) was never designed to shrink as the window widens, because the row's own
`space-between` layout hides that. It only actually manifests once `nav-compact` gets engaged alongside
`actions-compact` (i.e., a long enough name at a narrow enough width to need both) — the two Finding-38
regression tests never hit this path because they test recovery at a fixed idle width, not a
compact-then-widen sequence.

**Suggested fix direction.** Measure something that actually reflects available room after a hypothetical
release — e.g., temporarily remove the compact class, measure overflow in the same frame, and put it back
if it doesn't fit (which the compact *branch* already does, via its own re-check-and-rollback), rather than
trying to predict fit from an edge measurement that `space-between` keeps pinned to the viewport width.

**Coverage added.** `test.fail()` marker in `e2e/header-layout.spec.ts` (compact at 1350px with a
34-character name, widen to 1900px, assert both compact classes are gone) — flips loudly once fixed.

## Finding 41 (High, New) — Grid quick-edit saves show success and silently lose data on failure

**Where:** `src/js/app.js` — `changeSlotStatus()`, `saveInlineTaskTitle()`, `saveInlineDuration()` (all new
in `a718312`, the grid quick-actions commit).

**What a user sees.** Click a slot's status button, edit its title inline, or edit its actual-duration
badge inline, during a network blip or a server-side error. The success toast appears immediately and the
UI updates immediately — there is nothing to suggest anything went wrong. If the user then reloads (or the
app's own periodic server sync runs), the edit is silently gone, with no error, no retry prompt, and no
record that it was ever attempted.

**Confirmed live**, once per save path, by intercepting `**/api/schedule/slot` with
`page.route(...).abort('failed')`, performing the edit, then removing the interception and reloading:

| Save path | Toast on failure | Survives reload |
|---|---|---|
| Status change (click/right-click) | Shows success | ❌ Reverts silently |
| Inline title edit (Enter to commit) | Shows success | ❌ Reverts silently |
| Inline duration edit (Enter to commit) | Shows success | ❌ Reverts silently |

**Root cause, from the source.** All three functions call `showToast('success', ...)` and update
localStorage/UI state synchronously, *before* `await ApiClient.saveSlot(...)` has resolved, and the
`catch` block for that call does only `console.error(...)` / `console.warn(...)` — no error toast, no
dirty-flag, no retry. The optimistic update does land in localStorage, but a subsequent reload re-syncs
from the server (which never received the change) and silently overwrites it — the identical root cause and
identical anti-pattern as Findings 08-12, which this project spent several rounds getting fixed for Notes
saves in mid-2026. That lesson does not appear to have carried over to this new feature; the day-template
"apply to day" save loop (`6594984`) reads the same way on inspection (`showToast` before the `await`, bare
`console.error` on failure) though I did not additionally reproduce it live this round given the pattern is
already established across three sibling code paths in the same commit family.

**Suggested fix direction.** Same fix that resolved this for Notes: await the save, only toast success
after it resolves, and on failure show an error toast plus either a retry affordance or a persistent
"unsaved" marker on the affected cell so a reload can't silently discard it.

**Coverage added.** Three `test.fail()` markers in the new `e2e/grid-quick-actions.spec.ts` (own
`test:e2e:batch6`), one per save path, asserting the correct behaviour (edit survives a reload after an
aborted save). Also five normal tests covering the happy path for all three new interactions (toggle-done,
right-click status popover, inline title edit commit/cancel, inline duration edit, and that the new controls
don't also pop open the full task modal) — all passing, confirming the feature works correctly when nothing
goes wrong.

## Day Templates (`6594984`): works well, and communicated clearly

New Settings-page CRUD for reusable day templates (two seeded defaults — "Productive Workday" and "Weekend
Reset & Leisure" — plus create/edit/delete), and an "Apply to Day" flow governed by a **Least Priority
Rule**: applying a template never overwrites a slot that already has a task; it only fills genuinely empty
slots.

- **Correctly implemented.** Verified directly: applying a template to a day with some slots already
  occupied fills only the empty ones; occupied slots are untouched.
- **Clearly communicated** — a rarity worth calling out. The apply modal shows an in-modal banner stating
  the rule in plain language, plus a live per-slot preview tagged "Will Apply" or "Kept (Occupied)", and a
  summary stats line. A user doesn't have to guess what will happen before committing.
- **Create/edit/delete all functionally correct** through the Settings UI — but see Finding 42 below:
  delete works, it just doesn't look like the rest of the app while doing it.
- **Not a filed defect, but worth knowing:** like all settings, templates are stored in `localStorage`
  only — never synced to the server. This is pre-existing, unchanged behaviour for the whole settings
  system, but a user who invests time building several custom templates and then switches devices or clears
  browser storage loses them with no warning. Worth a product decision on whether templates in particular
  (as opposed to e.g. date-format preference) deserve server-side sync, given the greater investment users
  are likely to put into them.

## Finding 42 (Low, New) — Deleting a day template uses a native browser dialog, not the app's theme

**Where:** `src/js/settings.js`, the `.delete-day-template-btn` click handler.

**What a user sees.** Click the 🗑️ button on any day template in Settings, and the browser's own unstyled
`confirm()` dialog appears — plain OS chrome, no dark theme, no icon, none of the app's styling:

```js
if (confirm(`Are you sure you want to delete the template "${tmpl?.name || 'this template'}"?`)) {
  deleteDayTemplate(id);
}
```

This is the odd one out. Every *other* delete action in the app — delete preset action, delete habit log
entry, delete note sheet, delete priority goal — uses the app's own themed modal pattern: a warning icon, a
heading, an explanatory paragraph, and "Keep X" / "Yes, Delete X" buttons styled to match the rest of the
UI. Day Templates is the only delete flow that falls back to the browser's native dialog instead.

**Confirmed live** via Playwright's `page.on('dialog', ...)` handler, which fires only for native
`alert`/`confirm`/`prompt` dialogs and is never invoked for an in-page HTML/CSS modal — it fired on this
click, conclusively showing this is a real native dialog and not a themed one that merely looks plain.

**Impact.** Purely a consistency/polish issue, not a functional one — deletion works correctly either way,
and there's no data-loss or usability-blocking risk (if anything, a native `confirm()` is a safe, familiar
pattern). Filed as Low severity for that reason. It's included because it's a visible, easily-noticed
inconsistency in an otherwise carefully polished feature — see the Day Templates section above, which
praises this same feature's UI for clearly communicating the Least Priority Rule.

**Suggested fix direction.** Give Day Templates its own themed "Delete Template?" confirmation modal,
following the exact pattern already used for the other four delete flows in the app.

**Coverage added.** New `test.fail()` marker in `e2e/day-templates.spec.ts` asserting no native dialog
fires on delete — flips loudly once fixed.

## Grid quick status actions and inline editing (`a718312`): happy path works well

Beyond Finding 41 above, the actual interaction design is solid: a status quick-button toggles Done on
click, right-click opens a small popover for the other statuses, inline click-to-edit works for both the
task title and the actual-duration badge (Enter commits, Escape discards), and clicking any of these
controls correctly does **not** also pop open the full task-edit modal — a real usability risk for a
feature that layers quick actions onto an existing click target, avoided cleanly here.

## Usability comments

1. **The new quick-edit controls are a genuine usability improvement** — being able to toggle status or fix
   a typo without opening the full modal removes real friction from a 30-minute-slot grid where users will
   make many small corrections per day. The discoverability is reasonable: hovering the status button shows
   a title tooltip explaining all three interaction modes (click/right-click/alt-click).
2. **Finding 41 undermines trust in exactly the feature meant to reduce friction.** A quick-edit feature's
   whole value proposition is "fast and low-risk"; a save that silently fails while showing success is the
   opposite — a user has no reason to ever double-check a quick edit, which is precisely when they're least
   likely to notice it didn't take.
3. **The Day Templates apply-preview is a good pattern worth reusing elsewhere** — showing exactly what will
   and won't change before the user commits, rather than after, is the kind of clarity import/bulk-action
   features elsewhere in the app could benefit from.
4. **Finding 40 is a real but lower-frequency annoyance** — it needs a compact-then-widen sequence to
   trigger (e.g., a laptop user briefly shrinking a window, or docking/undocking an external monitor), and a
   reload fully recovers it. Less severe than Finding 38's constant strobing, but the same class of "header
   forgets how to be normal" problem a user can't self-diagnose.

## Production-readiness comments

1. **Ship the three fixes (37/38/39) with confidence** — all independently reconfirmed live against the
   actual running behaviour, not just the commit diff.
2. **Do not ship Finding 41 as-is if avoidable.** This is a data-loss bug in new functionality, not a
   pre-existing one; it's the same category of defect that previously caused a multi-round remediation
   effort for Notes. Fixing it now, in three small functions, is far cheaper than the equivalent post-launch
   fallout.
3. **Finding 40 can reasonably wait for the next release** — it degrades gracefully (a reload fully
   recovers it) and needs a specific interaction sequence, unlike Finding 38 which fired continuously and
   needed no user action.
4. **Day Templates is ready.** Functionally correct, and the UI does the hard part (communicating a
   non-obvious conflict-resolution rule) well.

## Suite housekeeping (what went wrong on the QA side this round)

- **A genuinely new lesson about the rate limiter's real cost.** Investigating a reproducible (not flaky)
  429 failure at the tail of `e2e/responsive-ui.spec.ts`, I found that `authRateLimiter` gates the *entire*
  `/api/auth` router, including `GET /api/auth/config` — which `setupGoogleAuth()` calls on every single app
  load, registration or not. So each `registerAndLoginViaUI()` call spends **2** of the shared 50 attempts
  (the config check, then the register call), not 1, and I had been budgeting by registration count alone.
  `e2e/responsive-ui.spec.ts` had quietly reached exactly 50 spent attempts (24 registrations × 2) and had
  been passing on luck; adding one more registration for Finding 40's test pushed it to 52 and produced a
  deterministic failure. Root-caused by counting real `POST /api/auth/register` and `GET /api/auth/config`
  hits in nginx's own access log during a live run (`docker logs dayflow-qa-nginx`) rather than re-guessing
  from the test file — the log showed a `GET /api/auth/config` immediately preceding every registration
  attempt, both returning 429 once the budget was spent. Fixed by moving the four tests that need a
  non-default display name (Finding 38 ×2, the new Finding 40, and the version-badge check) into their own
  `e2e/header-layout.spec.ts` / `test:e2e:batch7`; both files now pass cleanly and independently, confirmed
  across two runs each, and the full suite (now seven batches) passed identically twice. README.md and
  `docs/TECHNICAL_PLAN.md` updated with the corrected budgeting rule.
- **A test I had to make more robust, not the app.** My first draft of the three Finding 41 tests asserted
  the exact wording of the success toast as part of the known-defect check; a toast that auto-dismisses on
  its own timer made that assertion flaky (it passed or failed depending on exactly when it was read; two
  otherwise-identical runs disagreed on the title-edit test). The defect these tests exist to catch is data
  loss on reload, which is deterministic — removed the toast-wording assertion and kept only that, and the
  file has since been stable across four consecutive runs.
- **Day Templates had no permanent test coverage until asked about it directly.** The "Least Priority Rule"
  verification and a delete-flow check were both done live during the initial pass, but only in throwaway
  scripts deleted immediately afterward, per this project's convention for one-off exploration — the report
  claimed "Create/edit/delete all functioned correctly" based on a *functional* check (does delete remove
  the template) without a dedicated visual/theme-consistency pass, and without cross-checking it against the
  app's own established pattern for delete confirmations elsewhere. Finding 42 (the native `confirm()`
  dialog) was only caught when asked directly whether delete matched the theme. Fixed on both counts: added
  a permanent `e2e/day-templates.spec.ts` (own `test:e2e:batch8`) with a normal test for the Least Priority
  Rule and a `test.fail()` marker for Finding 42, both stable across two runs. Recorded here because it's a
  gap in this round's own process, not just a new product finding — a "positive" verification is only as
  good as what it actually checked, and functional correctness is not the same thing as matching the app's
  own established UI conventions.

## Method

Fetched and diffed all three new commits directly rather than trusting the commit messages, which is what
surfaced that Finding 41's pattern appears in all three new save functions, not just one. For each of
Findings 37/38/39 I re-ran the exact repro that originally found the bug against the current build before
converting any marker, rather than accepting the commit message's claim. For Finding 38's fix I
deliberately tested the *inverse* direction (widening after compaction, not just idle stability at a fixed
width) on the theory that a fix narrowly targeted at the reported symptom often leaves the surrounding state
space unexplored — that's what surfaced Finding 40. For Finding 41 I recognized the shape of the bug from
this project's own history (the Notes save-behaviour saga, Findings 08-12) by reading the diff, then
confirmed it empirically with network interception on all three paths rather than trusting the pattern
match alone. The rate-limiter housekeeping issue was root-caused by reading nginx's own access log during a
live, monitored run rather than re-deriving expected behaviour from source reading a second time — the
first source-reading pass (counting `registerAndLoginViaUI` call sites) undercounted by exactly half, and
only direct measurement caught it. Finding 42 came from being asked directly whether a specific control
matched the app's theme, which is a useful prompt in general: a "verified working" note in a report is only
as strong as the specific properties it checked, and it's worth periodically asking about properties that
weren't the focus of the original pass (visual consistency, in this case) rather than assuming "functions
correctly" already covers them.
