# DayFlow QA — UI Revamp Retest 3 — 2026-09-24

Third retest against the dev team's reply to the second retest
(`temp/2026-09-24-qa-ui-revamp-retest-2-reply.md`). One commit landed: `f0605e3` ("fix(ui): resolve
1280px nav overlap, demo mode seed mismatches, and mobile month view column visibility"). Same
brief, unchanged since it keeps finding real issues: sweep continuously, check breakpoint edges the
dev team's own numbers don't cover, and don't take a reported measurement at face value if it can
be independently re-measured.

**Verdict: Finding 35 (the original nav/user-badge overlap), Finding 34 (demo content), and the
Month-view mobile fix are all genuinely fixed. But the fix for Finding 35 introduced a new, equally
severe defect (Finding 36, High): two large bands — roughly 1141–1311px and 1351–1505px — where the
header's action buttons (Export, Import, Logout, the notification bell) render completely outside
the viewport, invisibly, with `document.documentElement.scrollWidth` reporting no overflow at all.**
This is the fourth time in this engagement that a header-overflow fix has left a gap at an untested
breakpoint edge, and this round's evidence is a strong argument for a structural fix over a fifth
patch. Dev's own verification table in the reply happened to sample points that dodge both bands
entirely.

| | |
|---|---|
| **Prepared** | 2026-09-24 |
| **Commit tested** | `f0605e32d4a2f29514ab0e5593c58ba467b16909` (`main`, three commits past tag `v2.4.1`) |
| **Previous pin** | `06b91a19c07b1b339fceca0ce20c2f0f2033ba68` |
| **Dev reply reviewed** | `temp/2026-09-24-qa-ui-revamp-retest-2-reply.md` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 189 checks passing** (126 API + 63 E2E), each run twice. All of
Finding 34's and Finding 35's `test.fail` markers converted to normal passing tests (all reported
"Expected to fail, but passed" on first verification, per Playwright's own bookkeeping). 3 new
`test.fail` markers added for the new Finding 36. `contract:check` and `schema:check` clean.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **35** | Nav overlaps user badge at 1280–1330px | Resolved | ✅ **Fixed** — confirmed live, "Expected to fail, but passed"; `change-password.spec.ts`'s 4 tests pass again |
| **34** | Demo-mode content (duration, habit pts/time, journal) | Resolved | ✅ **Fixed** — all 3 sub-issues confirmed live |
| **Month Mobile** | Month view columns clipped on mobile | Resolved (unprompted) | ✅ **Fixed** — confirmed at 375px and 320px, 0 columns need scrolling |
| **Ver** | Cache-busting version bump | Bumped to `2.9.5` | ✅ **Fixed** — confirmed, no stale `2.9.4` references |
| **—** | *(not claimed — found this round)* | — | ❌ **Finding 36 (new, High):** header action buttons render off-screen at 1141–1311px and 1351–1505px, undetected by page-level overflow checks |

---

## Finding 36 (NEW, High) — Header actions render off-screen at 1141–1311px and 1351–1505px

**Severity:** High · `src/css/styles.css` — a direct side effect of this commit's Finding 35 fix

The Finding 35 fix reverted `.view-nav` to `flex-shrink: 0` (good — it can no longer be squeezed
below its content). But combined with `.brand` and `.header-actions` already being
`flex-shrink: 0`, and `.app-header` using `justify-content: space-between` with no wrapping, the
header now has **zero degrees of freedom**: if the combined natural width of brand + nav + actions
exceeds the viewport at a given breakpoint, the excess has nowhere to go and simply renders past
the header's own box.

This happens at exactly the two places where one side of the header's compaction and the other's
don't line up:

- **1141px–~1311px**: the nav-text-hiding breakpoint (`<=1140px`) has just turned OFF (nav needs
  its full ~732px again), but the action-compaction breakpoint (widened to `<=1350px` this commit)
  is still ON (actions stay in their narrower, icon-only width). The combined total doesn't fit
  until ~1312px.
- **1351px–~1505px**: the reverse — the action-compaction breakpoint has just turned OFF (actions
  jump to their full-text width, ~512px), and the combined total doesn't fit again until ~1506px.

Confirmed by direct measurement — the Import button's right edge is **pinned at a fixed pixel
value regardless of viewport width** across most of each band (a clear sign the content isn't
resizing at all, just sitting outside a viewport too narrow to contain it):

| Viewport width | Import button's right edge | Fits? |
|---|---|---|
| 1140px | scales with viewport | yes |
| 1141px | 1310.7px (jumps ~187px for a 1px width change) | **no** |
| 1150–1300px | 1312.4px (fixed) | **no** |
| 1312–1348px | scales with viewport | yes (narrow safe window) |
| 1350px | 1330.0px | yes |
| 1360px | 1504.6px (jumps ~175px for a 10px width change) | **no** |
| 1400–1505px | ~1507.1px (fixed) | **no** |
| 1510px+ | scales with viewport | yes |

A third, much smaller instance of the same mechanism exists at **768px–~784px** (the mobile→tablet
breakpoint edge), where import's right edge sits at a fixed 787.3px against a 768–784px viewport.

**Why this wasn't caught by the existing "does the page overflow" checks (ours or the dev team's):**
`document.documentElement.scrollWidth` reports **no overflow at any of these widths** —
`scrollWidth` and `clientWidth` come back equal even while a button's own `getBoundingClientRect()`
places it more than 100px past the visible edge. `.app-header` is `position: sticky` with
`overflow: visible`; the exact browser mechanics of why this specific combination doesn't propagate
overflowing children to the document's scrollable area weren't fully run to ground (black-box
convention — this is a browser layout/rendering detail, not app logic), but the practical
consequence is clear and reproducible: **`scrollWidth` is not a reliable signal for this class of
bug.** Every sweep test in this engagement that relied on it — including the dev team's own "Test 6"
verification table in their reply, which checked `scrollWidth` at six widths and reported all
clean — would say this is fine. It isn't. This round's tests now check each button's own
`getBoundingClientRect()` directly instead.

**On the dev team's own verification table:** "Test 5" in the reply checked whether the *Settings
nav button* overlaps `.header-actions`' left edge, at nine widths from 1280 to 1440, and correctly
found no overlap at any of them — but that's a narrower question than "is `.header-actions` itself,
and everything inside it, within the viewport?" `.header-actions` can be (and is, at 1200px)
positioned entirely past the right edge of the page while still not overlapping `.view-nav`'s left
edge, because there's simply nothing to its left within the visible area at all. None of the nine
widths tested (1280, 1290, 1300, 1315, 1330, 1345, 1350, 1360, 1440) happens to fall inside either
broken band, which is why the table reports "No" overlap at all nine — a fact this round's own
history should make particularly hard to write off as coincidence a fourth time.

**Impact:** on a wide range of ordinary laptop/browser widths — the second band in particular
(1351–1505px) sits right where a maximized browser window on many common 1440–1600px-wide laptop
screens would NOT land, but a non-maximized window, or an exact 1366×768 laptop display (a
genuinely very common resolution, and squarely inside the first band) would — Export, Import,
Logout, and the notification bell are completely unreachable, with no visual indication they exist.

**Suggested fix, said for the fourth time this engagement:** stop coordinating this with paired
breakpoints that have to line up exactly. Either let `.nav-btn`/`.header-actions .btn` truncate or
wrap gracefully so a mismatch in compaction state on either side degrades instead of overflowing,
or — more robustly — use a single source of truth for "is the header in compact mode" (one class
toggled by one measurement, e.g. via a resize observer comparing available width to needed width)
rather than two independent `@media` breakpoints that only work when their chosen pixel values
happen to add up correctly. Given this is the fourth occurrence of the same underlying issue in
four consecutive rounds, we'd recommend that structural fix over a fifth breakpoint patch.

Three `test.fail` markers are included in `e2e/responsive-ui.spec.ts` — one per band, using direct
bounding-box checks (not `scrollWidth`) since that's the only reliable signal here. The general
regression-guard sweep test was also rewritten to check bounding boxes instead of `scrollWidth`, so
this class of bug can't hide from it again the way it hid from `scrollWidth`-based checks this
round.

## Finding 35 — Nav/user-badge overlap at 1280–1330px: CONFIRMED FIXED

`.view-nav`'s `flex-shrink: 1; min-width: 0;` was reverted to `flex-shrink: 0;`, so it can no
longer be compressed below its own content's width. Verified live: the Settings button no longer
overlaps `#userBadge` at 1280×720 (this suite's fixture display name, 'QA E2E User', which
previously triggered the click-block), a real click on Settings succeeds, and a sweep from
1280–1349px in 5px steps shows zero overlap anywhere in that range. Both `test.fail` markers in
`e2e/responsive-ui.spec.ts` reported "Expected to fail, but passed" and are now normal tests. The 4
previously-broken tests in `e2e/change-password.spec.ts` (which run at this suite's default 1280x720
viewport and click Settings directly) all pass again — reverted their `test.fail` markers and the
artificial 5-second click timeouts that were needed only to make the known failure classify
correctly under Playwright's `test.fail()` bookkeeping.

Worth noting for the record: this specific fix is sound, but it's also *why* Finding 36 exists —
`.view-nav` no longer being squeezable is exactly what removes the header's only remaining slack,
which is what turns the next breakpoint mismatch into a hard overflow instead of an absorbed one.

## Finding 34 — Demo-mode content: CONFIRMED FIXED (all three sub-issues)

Verified live at `/?demo=true` for all three previously-broken content types:

- **Schedule slot durations:** the seed now also sets `planned`/`actual` (matching what `grid.js`
  actually reads) alongside the original `plannedDuration`/`actualDuration`. Confirmed: "Sprint
  Planning & Objectives" now shows `60m | 60m`; all six seeded slots show their real, distinct
  durations, not the generic `30m | 0m` default.
- **Habit log:** the seed now uses the log-entry shape `habits.js` actually renders (`pts`, `time`,
  `name`, `notes`) instead of a habit-definition shape (`category`, `targetDays`, `history`).
  Confirmed: all three rows show `+15 pts` and a real formatted timestamp (e.g. `23/09/2026 07:30`)
  — zero occurrences of `undefined` or `—`.
- **Journal note:** the dev team's root cause (an unrelated `flushCurrentNoteEditor()` timing issue
  — the initial `switchView()` call on startup ran before the notes view was ever active, so the
  empty, not-yet-rendered textarea's value was read back and clobbered the seeded content) is fixed
  by gating that dirty-check and write-back on `STATE.activeView === 'notes'`. Confirmed: the
  journal textarea shows the full 237-character seeded markdown note on load, not empty.

Given this last fix touches `flushCurrentNoteEditor()` — the exact function behind several
hard-won findings earlier in this engagement (08, 09, 10, 12, all about notes save timing and
per-week dirty tracking) — this round paid particular attention to
`e2e/notes-save-behavior.spec.ts` in the full regression run rather than assuming the demo-mode fix
was scoped safely. **Result: all 4 tests in that file passed cleanly on both full-suite runs** — the
narrower `isNotesViewActive`-gated dirty check does not appear to have disturbed the existing
per-week retry/persistence logic.

All three `test.fail` markers in `e2e/responsive-ui.spec.ts` converted to normal tests.

## Month view mobile fix: CONFIRMED FIXED (not a filed finding, but proactively addressed)

The original report's "also noticed" section flagged Month view's rightmost column as partially
clipped on mobile (with a partial-peek affordance, so not filed as a defect). This commit gives
Month view a proper responsive layout rather than relying on scroll — confirmed at both 375px and
320px: `#monthViewContainer`'s `scrollWidth` equals its `clientWidth` at both widths, meaning all 7
day columns genuinely fit without needing to scroll at all, not merely "scrollable." A permanent
regression test was added since this is now real, load-bearing behavior worth protecting going
forward.

## Version bump: CONFIRMED FIXED

`?v=2.9.5` consistently applied; zero stale `2.9.4` references anywhere in the codebase.

---

## Method

Diffed the single new commit (`f0605e3`) file-by-file before verifying anything, including reading
`flushCurrentNoteEditor()`'s full before/after diff line-by-line (not just skimming the demo-mode
seed change) given its history in this engagement. For Finding 35, verified with the exact fixture
display name and a real click, not just geometry. For Finding 36, the discovery process is worth
recording: a full fine-grained sweep (4px steps, 316–1440px) using the *previous* round's
bounding-box-based offscreen check flagged a wide, seemingly-implausible set of widths; rather than
assume the check was broken (as a similar-looking false positive turned out to be last round), this
round escalated with direct visual screenshots and precise before/after measurements at handpicked
widths, which confirmed the effect was real, then bisected to find both bands' exact edges. Also
directly cross-checked the dev team's own reported "Test 5" and "Test 6" verification numbers by
re-measuring the same quantities independently, rather than accepting a reported table at face
value — this is what surfaced that their overlap check and our overflow check were each answering a
narrower question than "is this control on-screen at all."

`e2e/responsive-ui.spec.ts` updated substantially: Finding 35's two `test.fail` markers converted
to normal tests; Finding 34's three converted to normal tests; a new Finding 36 describe block
added with three `test.fail` markers (one per band); the "desktop navigation" describe block's
expectations updated to match the intentionally-widened `<=1350px` breakpoint (action labels are
now icon-only at 1280px by design, not a regression — this test's old assertion was simply
outdated); the general regression-guard sweep rewritten from a `scrollWidth` check to per-button
`getBoundingClientRect()` checks, since Finding 36 proved the former unreliable, with its width list
adjusted to exclude the two now-known-bad bands (each independently covered by Finding 36's
dedicated tests); and a new permanent test added for the Month-view mobile fix.
`e2e/change-password.spec.ts` reverted to its pre-Finding-35 state (no `test.fail`, no artificial
click timeouts) now that the click succeeds again. All new/changed tests run twice for stability.
Full suite (API + all four E2E batches) run twice, with particular attention paid to
`e2e/notes-save-behavior.spec.ts` given this round's `flushCurrentNoteEditor()` change — clean on
both runs.

## Recommended next steps

1. **Fix Finding 36 — and this time, favor the structural fix over a fifth breakpoint patch.** The
   same class of bug has now recurred four times across four consecutive commits, each fix moving
   the gap rather than closing the underlying cause (paired, independently-tuned breakpoints with
   no shrink/wrap fallback). A resize-observer-driven single compaction toggle, or real
   truncation/wrapping on both `.nav-btn` and `.header-actions .btn`, would make this entire class
   of regression structurally impossible rather than requiring a fifth round of pixel-hunting.
2. No action needed on 35, 34, the Month-view fix, or the version bump — all confirmed fixed and
   verified independently, not just re-checked against the dev team's own reported numbers.
