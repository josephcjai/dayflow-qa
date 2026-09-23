# DayFlow QA — UI Revamp Retest — 2026-09-24

Retest against the dev team's reply to the 2026-09-23 UI-revamp report
(`temp/2026-09-23-qa-ui-revamp-responsive-reply.md`). One commit landed: `5db4afe` ("fix(mobile):
resolve grid horizontal scroll visibility and notes controls accessibility"). This round was run to
the standard the user asked for explicitly: don't just check the four numbered findings in
isolation — **sweep the browser across a continuous range of widths and confirm no useful control
is ever hidden at any resize point**, not just the handful of widths the original report happened
to sample.

**Verdict: 3 of 4 findings fixed and verified; Finding 29 is not resolved — it's relocated.** The
originally-reported tablet overflow (768–900px) is genuinely fixed, confirmed with a continuous
320–1440px sweep in 8px steps rather than re-checking the original three spot widths. That same
sweep is what caught the bad news: the identical defect — header content wider than its own box,
with `overflow-x: hidden` on both `body` and `html` so there's no scrollbar to reach it — now
recurs at **1024px–~1227px**, immediately above the breakpoint this fix introduced. Demo mode, the
cache-busting version, and the version badge are all confirmed fixed. Both usability enhancements
(the schedule-grid quick-day-jump bar, the notes-tab/toolbar accessibility fixes) are well
implemented and verified live. One new, minor residual: the narrowest realistic phone width (320px)
still clips the rightmost header button by about 10px.

| | |
|---|---|
| **Prepared** | 2026-09-24 |
| **Commit tested** | `5db4afee92491506aec086ec32a35563e8272a2b` (`main`, one commit past tag `v2.4.1`) |
| **Previous pin** | `5298d9e07a0af732b19e454ff548da97df8de0d6` |
| **Dev reply reviewed** | `temp/2026-09-23-qa-ui-revamp-responsive-reply.md` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 179 checks passing** (126 API + 53 E2E), each run twice. `e2e/responsive-ui.spec.ts`
grew from 8 to 13 tests: the original tablet-overflow marker converted to a normal passing test,
the demo-mode marker converted to a normal passing test, two new `test.fail` known-defect markers
added (the reopened overflow at 1024–1227px, and the minor 320px residual), plus new coverage for
the quick-day-jump bar and the notes-tab/toolbar fixes. `contract:check` and `schema:check` clean.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **29** | Tablet header overflow (768–1023px) | Resolved | ❌ **Not resolved — reopened at a different width range** (1024–~1227px), same mechanism |
| **30** | `?demo=true` never shows the app | Resolved | ✅ **Fixed** — verified live, zero 401s, app stays up |
| **31** | Cache-busting version not bumped | Resolved | ✅ **Fixed** — every reference bumped to `2.9.3`, none missed |
| **32** | Stale "v2.3 Web" version badge | Resolved | ✅ **Fixed** — now reads "v2.4.1 Web" (dev's reply says "v2.5 Responsive"; actual text differs but is accurate) |
| **U-1** | Grid horizontal scroll visibility | Resolved | ✅ **Fixed** — quick-day-jump bar, always-visible scrollbar, edge fade all verified working |
| **U-2** | Notes tab/toolbar accessibility | Resolved | ✅ **Fixed** — Add Sheet button, tab scroll buttons, wrapped toolbar, wrapped filter pills all verified working |
| **33** | *(new)* Narrowest phone width (320px) clips header button by ~10px | — | Low severity, filed this round |

---

## Finding 29 (REOPENED) — Header overflow relocated to 1024px–~1227px

**Severity:** High · `src/css/styles.css`

The fix correctly closes the originally-reported gap: at `<=1023px`, `.nav-btn .nav-btn-text` now
collapses to icon-only alongside the header action buttons (previously only the action buttons did,
which was the root cause). Verified clean across a full sweep from 320px to 1023px in 8px
increments — no overflow anywhere in that range now, a real improvement over the original three
spot-checks.

But `>=1024px` is exactly where every media query stops applying, reverting the header to its
original, never-updated desktop layout: full-text nav (`Schedule Grid`, `Habit Ledger`, `Focus
Analytics`, `Notes & Todo`, `Settings`) plus full-text action buttons (`Logout`, `Export`,
`Import`) plus the notification bell plus the avatar. That combination does not fit in a viewport
until roughly **1228px** wide — confirmed by measuring the Import button's own right edge, which
sits at a fixed **1227.8px** regardless of viewport width from 1024px up through 1224px (i.e. it
doesn't shrink or reflow — the content is just wider than its container and spills over):

| Viewport width | Import button's right edge | Fits? |
|---|---|---|
| 1016px | scales with viewport | yes |
| 1024px | 1227.8px | **no** |
| 1100px | 1227.8px | **no** |
| 1200px | 1227.8px | **no** |
| 1224px | 1227.8px | **no** |
| 1232px | 1227.8px | yes (just barely) |
| 1264px+ | scales with viewport | yes |

This is not a new mechanism — it's the same one as the original Finding 29, just relocated to a
range nobody had reason to test before this bug existed (Playwright's own default desktop viewport,
~1280×720, and most manual "check it on a laptop" testing both sit comfortably above 1228px, which
is exactly why this was never caught before). If anything, it's slightly worse now: this commit
added `overflow-x: hidden` to `<html>` itself (previously only `<body>` had it), closing the one
loophole the original report used to demonstrate partial scroll-reachability. Re-ran the same
check this round: a real mouse-wheel horizontal scroll gesture now moves `scrollLeft` by **zero**
pixels at any width in the broken range (previously it moved by 81px, even though that didn't help
either since the sticky header doesn't track page scroll). This range is not reachable by any input
method — not scroll, not resize-to-reveal, nothing short of maximizing the window past ~1228px.

**Impact:** any real laptop or desktop browser window between roughly 1024px and 1228px wide —
which includes old 1024×768 displays, a browser window snapped to half of a 2560px monitor
(1280px, borderline-safe) or half of a 2200px one (1100px, broken), or simply a window someone
hasn't maximized — cannot reach Logout, Export, Import, or the notification bell, with zero visual
indication they still exist.

**Suggested fix:** the same suggestion as the original report, just retargeted — either extend the
icon-only/compact header treatment further up (e.g. keep it through 1279px, or make it scale
continuously with available width via `clamp()`/`flex-shrink` rather than a hard breakpoint), or
move to an overflow/kebab menu for the action buttons at these widths. Given this exact
whack-a-mole pattern has now happened twice, a structural fix (the header's content genuinely never
exceeds its own box, verified continuously, not fixed one discrete breakpoint at a time) is worth
more than a third patch aimed at the next specific pixel range.

Two automated regression guards now exist in `e2e/responsive-ui.spec.ts`, matching how this project
tracks known-open defects:
- A `test.fail` marker at 1100px (inside the reopened range) — will flip loudly the moment this is
  fixed.
- A normal, permanently-green **sweep test** that checks a wide, representative set of widths
  (340–1440px, excluding the two currently-known-bad windows) for any header overflow at all. This
  is the test that should catch it early if this pattern recurs a third time somewhere else, rather
  than relying on someone thinking to spot-check the right pixel value again.

## Finding 30 — Demo mode: FIXED

**Severity:** was Medium · `src/js/apiClient.js`, `src/js/app.js`, `src/js/state.js`

Verified thoroughly, not just re-checked at face value. The fix is layered (defense in depth, not
just a single patch): `isDemoMode()` short-circuits **every** `ApiClient` method to avoid making a
real network call at all in demo mode (returning `null`/`true`/local mock values instead), and
`syncWeekDataWithApi` and `checkUnauthorized` both separately also check `isDemoMode()` as
backstops. Confirmed live at `/?demo=true`: the app becomes visible, stays visible for 3+ seconds
(the original bug's teardown happened within ~1 second), and **zero** `401` responses occur at any
point — the root cause (a 401 tripping the global session-expired handler) simply never has the
chance to fire anymore, rather than being caught after the fact.

**One overstatement in the reply worth flagging (not a defect):** the reply describes demo mode as
supplying "rich in-memory sample data" for schedule, habits, todos, and notes. In the actual
implementation, the data-fetching methods return `null` (schedule/habits/todos) rather than mock
content, and the app falls back to its existing empty-account defaults (`ensureSampleDataForCurrentWeek()`,
unchanged by this commit) — 5 empty note-sheet tabs and zero scheduled slots/habits/todos. Confirmed
live: the Week grid renders all 336 structural cells with no task data in any of them. The core
functional promise — "the app shows and stays up without a real account" — is genuinely delivered.
The "rich sample data" characterization is not; worth deciding whether demo mode should actually
seed some example content before it's used anywhere customer-facing, since an empty grid is a
fairly unconvincing "instant preview." See the Usability section below.

Converted the `test.fail` marker to a normal passing test, with an added assertion that no `401`s
occur during a longer observation window.

## Finding 31 — Cache-busting version: FIXED

**Severity:** was Medium · `index.html`, all `src/js/*.js` module import specifiers

Confirmed thoroughly: grepped every file in the repo for the old `2.8.11` string — zero remaining
references anywhere, including the ~20 internal ES module import specifiers (`./state.js?v=...`
etc.) that the original finding didn't even ask about but which needed the same bump to actually be
effective (a stale internal import would have kept serving cached module code even with the
top-level `<script>` tag's version bumped). All now consistently `2.9.3`.

## Finding 32 — Version badge: FIXED (different text than the reply describes)

**Severity:** was Low · `index.html:130`

The reply states the badge was updated to `"v2.5 Responsive"`. The actual commit sets it to
`"v2.4.1 Web"` — which is arguably a *better* fix (it matches the real, current tag exactly, rather
than introducing a new, unofficial "v2.5" label that isn't a real release), but it's worth flagging
that the reply's own description of its change doesn't match the shipped code. Functionally
resolved either way: the badge is no longer stale.

## Usability Enhancement U-1 — Grid horizontal scroll: FIXED, verified working well

**File(s):** `index.html`, `src/css/styles.css`, `src/js/grid.js`

Verified live at mobile width (375px) in Week view:
- The quick-day-jump bar renders 7 day pills (Mon–Sun) with working `◀`/`▶` arrows.
- Clicking a day pill smoothly scrolls the timeline table to that column — confirmed the target
  day's `<th>` bounding box lands fully inside the viewport after the scroll.
- The always-visible horizontal scrollbar is present above the bottom nav bar, and the right-edge
  gradient fade is present and shown/hidden based on scroll position, as designed.
- This is also correctly shown at tablet width (`<=1023px`), not just mobile — slightly broader
  than the reply's "on mobile viewports (`<=767px`)" description, which undersold it; it works at
  both.

**Small polish note, not filed as a defect:** immediately after a pill click, both the clicked pill
and the previously-active pill briefly appear active together (a race between the click handler
setting the new active pill and the scroll-position listener re-deriving "active" from scroll
position mid-animation) before settling to just one once the smooth-scroll finishes. Purely
cosmetic, self-corrects within the same animation, not disruptive enough to warrant a fix on its
own — mentioned for completeness.

## Usability Enhancement U-2 — Notes tab bar & markdown toolbar: FIXED, verified working well

**File(s):** `index.html`, `src/css/styles.css`, `src/js/notes.js`

Verified live at mobile width (375px):
- The `➕ Add Sheet` button's bounding box is fully within the viewport (previously it was pushed
  off-screen).
- The markdown toolbar's bounding box is fully within the viewport width and visibly wraps into
  multiple rows (measured height taller than a single toolbar row, confirming wrap rather than
  horizontal scroll).
- The todo priority-filter pill row (`All`/`High`/`Medium`/`Low`/`Pending`/`Done`) — flagged as a
  usability concern in the original report, though not one of the four numbered findings — is also
  fixed: it now wraps onto two rows with every pill fully visible, confirmed both visually and via
  `flex-wrap: wrap` in its computed style. This wasn't explicitly claimed as fixed in the reply's
  table (it's folded into the "Card & Filter Constraints" implementation note) but is confirmed
  working.

## Finding 33 (new, minor) — Narrowest phone width (320px) clips the rightmost header button

**Severity:** Low · `src/css/styles.css`'s `@media (max-width: 767px)` block

Found via the width sweep this round's instructions asked for, not from re-checking a known bad
width. At exactly 320px (iPhone SE 1st/2nd-gen, iPhone 5 — still a real, if shrinking, device
class), the Import button's right edge sits at ~338px, clipping by about 10px. Fixed again by
336px. This is a much smaller version of the same "header content doesn't quite fit its box"
pattern as Finding 29, at the opposite end of the width spectrum. Given how small the margin is
(10px, one pixel range, only the single narrowest common device width), this is Low severity — but
it's the same class of bug, so it's filed rather than waved off, especially given this round's
explicit brief.

A `test.fail` marker is included in `e2e/responsive-ui.spec.ts`.

---

## Usability & Aesthetic follow-up

Requested again this round: keep an eye on usability, specifically "no useful controls should be
hidden when we resize the browser." That's the lens the whole retest was run through, not just the
four numbered findings — hence the continuous sweep rather than spot-checks, which is what actually
caught Finding 29's relocation and the new 320px residual.

**Confirmed resolved from the original review's usability notes:**
- The borderline WCAG contrast on the mobile bottom nav (previously ~3.75:1/~4.00:1, below the
  4.5:1 AA minimum) is now excellent: re-measured at **12.02:1** (inactive) and **8.96:1** (active)
  against the nav's own background — both comfortably clear even AAA's 7:1 threshold. This wasn't
  one of the four numbered findings or explicitly claimed in the reply, but it's fixed.
- The systemic "horizontal-scroll-with-no-affordance" pattern flagged for the week grid and the
  todo filter pills is resolved by U-1 and U-2 respectively (day-jump bar + always-visible
  scrollbar; pill wrapping). Only the month view's minor day-column peek (never filed as a defect)
  remains as-is, which is fine — it already had a partial affordance.
- The "Category Tag (WPF/WCF/React/Angular)" select-text truncation noted in the original review is
  also fixed, unprompted: the label was shortened to "Learning (WPF/WCF/Web)" and no longer
  truncates on any tested width.

**Still open / worth a look:**
- Demo mode's empty-shell content (see Finding 30 above) — not a defect, but worth a product
  decision on whether an "instant preview" should actually preview something.
- The two-visually-similar-date-controls observation (schedule grid's own Day/Week/Month bar
  staying visible, and irrelevant, on Habits/Analytics/Notes) is unchanged by this commit — still
  standing from the original review, not reintroduced or worsened.

**Net take:** the team clearly took "don't just patch the reported width, verify the whole range"
on board for the usability items (U-1/U-2 both work well across the ranges tested, not just the
example widths from the original report) — the gap is specifically that Finding 29's *own* fix
wasn't verified the same way, which is what let the identical bug reopen one breakpoint over. The
sweep-based regression guard now added to the test suite should catch a third occurrence
automatically rather than requiring another manual round-trip.

## Method

Diffed the single new commit (`5db4afe`) file-by-file before writing or verifying anything,
covering all 13 changed files (including 7 files whose only change was the `?v=` import-specifier
bump, confirming Finding 31's fix was applied consistently, not just at the two spots the original
report named). For Finding 29, specifically avoided re-checking only the three original spot widths
(768/820/900px) — instead ran a continuous sweep from 320px to 1440px in 8px increments, checking
`document.documentElement.scrollWidth` against `clientWidth` plus each header control's own
bounding box at every step. This is what surfaced the relocated overflow (1024–1227px) and the new
320px residual; neither would have been found by re-testing only the originally-reported range.
For Finding 30, verified with a longer observation window (3+ seconds, vs. the original bug's
~1-second teardown) and a network listener asserting zero `401`s, not just a single visibility
check immediately after navigation. For the contrast and select-truncation usability items,
re-measured live (WCAG relative-luminance formula, `getComputedStyle`) rather than trusting the
reply's or the CSS comments' own stated numbers. `e2e/responsive-ui.spec.ts` updated: two
known-defect markers flipped to normal tests (30, and the *originally-reported* window of 29), two
new known-defect markers added (29's reopened window, and 33), new coverage added for the
quick-day-jump bar and the notes-tab/toolbar/filter-pill fixes, and a new sweep-based regression
guard added across the ranges now confirmed clean. All new/changed tests run twice for stability
(stable both times). Full suite (API + all four E2E batches) run twice.

## Recommended next steps

1. Fix Finding 29 properly this time — ideally with a structural approach (continuous
   `clamp()`/flex-shrink scaling, or an overflow menu) rather than a third breakpoint-specific
   patch, given the same bug has now recurred once already.
2. Fix Finding 33 while touching the same CSS (it's the same underlying issue at the opposite end
   of the range, and cheap to close alongside 29).
3. Decide on demo mode's actual content: keep it as an empty shell (fine, just don't call it "rich
   sample data" in future communications) or seed a small example schedule/habits/notes so it
   actually previews something.
4. No action needed on 30, 31, 32, U-1, or U-2 — all confirmed fixed and working well.
