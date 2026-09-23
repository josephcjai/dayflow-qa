# DayFlow QA — UI Revamp: Responsive Design System — 2026-09-23

Post-production-deployment round. One commit landed since the last pin: `5298d9e`
("feat(ui): implement responsive design system for mobile, tablet, and desktop"), one commit past
the `v2.4.1` tag. This is a full front-end rewrite of the app's layout for three new breakpoints
(`<=1023px`, `<=767px`, `<=480px`) — a mobile bottom navigation bar, an icon-only header mode on
tablet, sticky schedule-grid headers, and a mobile "bottom sheet" modal pattern — plus a new
`?demo=true` instant-preview mode. Requested for this round: dedicated test coverage for the UI
revamp with usability specifically in mind, and — for the first time in this engagement — the
tester's own opinions on the usability and aesthetics of the UI, not just pass/fail results.

**Verdict: functionally solid on mobile and desktop, but the tablet range is broken in a way that
directly contradicts this commit's own stated goal.** Between 768px and ~900px — a width band that
covers real devices (iPad Mini portrait, most Android tablets, many small laptops/2-in-1s) — the
header's own action buttons (Export, Import, Logout) and the notification bell are laid out beyond
the visible viewport with no way for a real user to reach them (Finding 29). A new, likely
customer-facing preview feature (`?demo=true`) is completely non-functional (Finding 30). Cache
invalidation for this release also appears to have been missed (Finding 31), and a leftover version
badge shows a two-releases-stale number (Finding 32). None of this is present on the plain mobile
(<=767px) or desktop (>=1024px) ranges, which are in good shape.

| | |
|---|---|
| **Prepared** | 2026-09-23 |
| **Commit tested** | `5298d9e07a0af732b19e454ff548da97df8de0d6` (`main`, one commit past tag `v2.4.1`) |
| **Previous pin** | `448ea0686ca24571c0fe18b766d6f183bccf30b4` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 174 checks passing** (126 API + 48 E2E), each run twice. 2 of the E2E checks are
new **known-defect markers** (`test.fail`) for Findings 29 and 30 below — they assert the correct
behaviour and are expected to fail today; they'll flip loudly the moment dev fixes either one. No
regressions in any existing feature: the entire pre-existing 166-check suite is blind to this
commit by construction (Playwright's default desktop viewport, ~1280×720, sits above every new
breakpoint), so a dedicated `e2e/responsive-ui.spec.ts` was added with explicit per-test viewports
to actually exercise mobile, tablet, and desktop behaviour.

| # | Finding | Severity |
|---|---|---|
| **29** | Header action buttons (Export/Import/Logout) and the notification bell overflow the viewport with **no way for a real user to reach them**, from 768px up to ~900px wide | **High** |
| **30** | The new `?demo=true` / `#demo` instant-preview mode **never actually shows the app** — it flashes straight back to the login screen | **Medium** |
| **31** | Cache-busting query string (`?v=2.8.11`) **was not bumped** despite a +713-line CSS rewrite plus HTML/JS changes | **Medium** |
| **32** | The header's version badge still reads **"v2.3 Web"**, two tagged releases behind (`v2.4.1`) | **Low** |

---

## Finding 29 — Header action buttons and the notification bell are unreachable on tablet widths

**Severity:** High · `src/css/styles.css`'s two tablet media queries (`@media (max-width: 1023px)`,
`@media (max-width: 767px)`)

The `<=1023px` breakpoint correctly shrinks header padding and hides the header action buttons'
text labels (`.header-actions .btn-label { display: none }`, icon-only mode). But it does **not**
also shrink or collapse the five-item desktop top navigation (`.view-nav`) — that only happens at
the much narrower `<=767px` breakpoint, where it's hidden entirely in favor of the new mobile bottom
bar. Between those two breakpoints, the header's total content (logo + full-text nav + icon-only
actions + avatar + bell) is simply wider than the viewport it's rendered in, and it overflows to the
right, past the edge of the screen.

Confirmed empirically at three widths inside this range and two just outside it:

| Viewport width | `document.documentElement.scrollWidth` | Import button's right edge | Clipped? |
|---|---|---|---|
| 768px | (overflow confirmed) | beyond viewport | **yes** |
| 820px | 901px | 901px (81px past the edge) | **yes** |
| 900px | 901px | 901px (1px past the edge) | **yes** |
| 910px | — | 901px | no |
| 960–1023px | matches viewport | scales with viewport | no |
| 767px (mobile breakpoint) | matches viewport | — | no (`.view-nav` hidden, bottom nav shown) |

The overflowing buttons are not merely *hard to see* — they are **unreachable by a real user** in
this range:

- `body { overflow-x: hidden }` is a pre-existing, unrelated global rule, but the actual scrolling
  box the browser uses is `<html>`, not `<body>` (`html`'s own `overflow-x` computes to `visible`),
  so the page's horizontal scroll position genuinely can be moved — confirmed by dispatching a real
  wheel event (`mouse.wheel(500, 0)`) and observing `document.scrollingElement.scrollLeft` change
  from `0` to `81`.
- That doesn't help, though: `.app-header` is `position: sticky`, and — separately from the
  overflow — its **own box is correctly capped to the viewport's width** (measured `820px` wide at a
  `820px` viewport, not `901px`). Only its overflowing *children* bleed out past its right edge.
  Because a sticky element only pins its *vertical* position, one might expect its horizontal
  position to track the page's scroll — but it doesn't move at all: the Import button's bounding box
  was measured at the same on-screen position (`x ≈ 862`) both before and after the scroll gesture
  above. Scrolling the page does not bring the header's own overflowing content back into view.
- Playwright's `trial: true` click mode reported both `#logoutBtn` and `#importBtn` as "clickable"
  at 820px width, which looked like a contradiction of the above at first. It isn't one: a real
  (non-trial) `.click()` also *succeeds* — but only because Playwright auto-scrolls its target into
  view programmatically before clicking, which a real mouse, trackpad, or touchscreen cannot do here
  for the reason above. Actionability checks (and trial clicks) don't require a target to already be
  within the visible viewport; they're not a substitute for the bounding-box/viewport comparison
  used above, which is what should be trusted for "can a real user reach this."

**Impact:** on any real tablet or small laptop in roughly the 768–900px range — a width this very
commit claims to newly support — a user cannot sign out, export their schedule, import a backup, or
see/open notifications, with zero visual indication that those controls still exist.

**Suggested fix:** extend the icon-only/compact treatment to `.view-nav` starting at the same
`1023px` breakpoint (or a new intermediate one), rather than only collapsing it at `767px`; or
collapse the header actions into an overflow/kebab menu earlier. Either way, `.app-header`'s content
needs to fit its own box at every width from 1023px down to 768px, not just at the two endpoints.

A regression guard is included as a `test.fail` marker in `e2e/responsive-ui.spec.ts` (tablet
breakpoint describe block) — it will flip to a hard failure the moment this is fixed, at which point
it should be converted to a normal passing test.

## Finding 30 — `?demo=true` / `#demo` instant-preview mode never shows the app

**Severity:** Medium · `src/js/app.js`'s `checkUserSessionGate()`, interacting with the pre-existing
`checkUnauthorized()` (`src/js/apiClient.js`) and the global `dayflow:session-expired` listener

The new demo mode sets a fake token/user pair directly in `localStorage` and calls `onAuthSuccess()`,
skipping real login. But the app's very next step — its first data fetch (e.g.
`GET /api/todos/week/...`) — is made with that fake token, and the server correctly rejects it with
`401`. `apiClient.js`'s `checkUnauthorized()` reacts to *any* `401` by dispatching a global
`dayflow:session-expired` event; the app's pre-existing listener for that event (unchanged by this
commit, and apparently not accounted for when demo mode was added) immediately clears
`localStorage` and calls `showLoginScreen()`.

Net effect: navigating to `/?demo=true` briefly sets up a fake session, then within roughly a second
tears it down again and shows the login screen — the app is never actually visible. Confirmed via
console/network capture: the fake token is set, the app container becomes visible momentarily, a
`401` arrives on the first data call, and the login screen returns.

**Impact:** demo mode does not work at all today. If this URL is meant to be shared (e.g. in a
README, a marketing link, or an app-store "try before you sign up" flow), every visitor hits a
dead end.

**Suggested fix:** either give demo mode its own client-side data path that never calls the real
API (so there's nothing to 401), or have the session-expired handler check for the demo flag/token
before tearing the session down.

A `test.fail` marker is included in `e2e/responsive-ui.spec.ts` (demo mode describe block).

## Finding 31 — Cache-busting version not bumped for this release

**Severity:** Medium · `index.html`'s `?v=` query strings on `styles.css` and `app.js`

`?v=2.8.11` is byte-for-byte unchanged from the previous pinned commit (`448ea06`), despite +713
lines of CSS and real markup/JS changes in this one. This project has bumped that string every
round until now. A returning user whose browser has `styles.css?v=2.8.11` cached will keep serving
the *old* stylesheet indefinitely (until the cache entry naturally expires or they hard-refresh) —
meaning some real users may not receive this release's responsive design system at all, silently,
with no error to report.

**Suggested fix:** bump the `?v=` string as part of this release (and ideally tie it to the build/CI
process so it can't be missed again, rather than relying on someone remembering).

## Finding 32 — Header version badge reads "v2.3 Web", two releases stale

**Severity:** Low · `index.html:130`

```html
<span class="badge">v2.3 Web</span>
```

The actual latest tag is `v2.4.1` (this commit is one past it). The badge text is a hardcoded
literal, unrelated to the cache-busting version above (Finding 31) — both are stale, independently,
which suggests versioning isn't currently tied to any single source of truth. Purely cosmetic/
informational, but worth fixing alongside Finding 31 since both are about the same underlying gap.

---

## Also noticed — not filed as defects

- **Month view's rightmost (Sunday) column is partially clipped on mobile**, but *with* a visible
  partial-column peek hinting that more content exists — reachable by an ordinary touch swipe on a
  real touchscreen device, which is a normal, expected mobile interaction (unlike Finding 29's
  header, which sits inside a `position: sticky` container that a page-level scroll can't bring back
  into view, and which most users don't think to "swipe" in the first place). Noted in the usability
  section below rather than filed as a functional bug.
- The originally-suspected "blank/missing mobile header icons" (seen at first in a mobile
  screenshot) was walked back after a like-for-like desktop screenshot showed the same icons
  rendering correctly — almost certainly a legibility/size issue at small screen scale, not a
  rendering defect. Folded into the usability notes below instead of filed separately.
- The Habits view's own "Logging Date: Today / Yesterday / Day Before" control, sitting underneath
  the schedule grid's own (irrelevant, in this view) Day/Week/Month + date-range bar, is a
  deliberate, pre-existing, cross-view pattern — not new to this commit, and not a bug. Its overlap
  with the schedule-grid header is a polish note, covered below.

## Usability & Aesthetic Review

Requested for this round: opinions, not just pass/fail — evidence-backed where possible. Based on
side-by-side screenshots taken at matched viewports (375×812 mobile, 820×1180 tablet, 1440×900
desktop) walking the same sequence of views, plus direct measurements (contrast ratios, touch-target
sizes) via Playwright.

**What's working well:**
- The mobile **"bottom sheet" modal pattern** (slide up from the bottom, flat bottom corners,
  `max-height: 88vh` so it never fully swallows the screen) is genuinely well executed and reads as
  a native, idiomatic mobile pattern rather than a shrunk-down desktop dialog. The desktop version of
  the same modal correctly reverts to a centered dialog with uniform corner rounding — the two are
  clearly, deliberately distinct, not just one layout squeezed to fit.
- The **mobile bottom tab bar** (Grid / Habits / Stats / Notes / Settings, icon + label) is an
  appropriate, familiar pattern for a daily-use personal app, and its touch targets measured
  72×45px — comfortably at/above the commonly-cited 44×44px minimum (Apple HIG / WCAG / Google
  Material guidance).
- Content reflows cleanly to single- and two-column layouts on mobile (Settings, Analytics stat
  cards, Habit cards) without visible cramming or overlap, and without losing any functionality —
  a real, non-trivial rewrite that was clearly executed with care in the ranges it targeted.
- The dark theme itself (navy/slate backgrounds, indigo/purple accents, semantic red/yellow/green
  priority colors) is visually cohesive across every view and every breakpoint tested — this reads
  as a considered design system, not an ad-hoc per-page skin.

**Concerns:**
- **Contrast on the new mobile bottom nav is borderline.** Measured against its own background:
  inactive label ≈ **3.75:1**, active label ≈ **4.00:1** — both below WCAG AA's 4.5:1 minimum for
  normal-size text. This is the app's primary navigation on mobile; worth revisiting the color
  values even though it isn't a functional break.
- **A systemic "horizontally-scrollable-with-no-visual-affordance" pattern.** The week grid shows
  only Mon–Wed at mobile width with the remaining four days reachable solely by an undiscoverable
  sideways swipe — no partial-column peek, no scrollbar, no fade/chevron hint that there's more to
  the right. The Notes/Todo priority-filter pill row (All / High / Medium / Low / Pending) has the
  identical problem, visibly cut off mid-pill with no cue. The month view does this better (a
  partial peek of the next column), but even that stops short of an explicit affordance like a
  gradient fade or a scroll arrow. None of this is as severe as Finding 29 (these are all reachable
  by an ordinary touch swipe, unlike the sticky header), but a first-time user has no way to *know*
  to swipe rather than assume that's all the content there is — worth a consistent, low-cost fix
  (even just a subtle edge-fade) across all three occurrences rather than one at a time.
- **Two visually-similar date controls stack on one screen in non-Grid views.** The schedule grid's
  own Day/Week/Month toggle and date-range bar stays visible (and irrelevant) at the top of Habits,
  Analytics, and Notes, while Habits additionally has its own, differently-styled
  "Logging Date: Today/Yesterday/Day Before" control directly beneath it. Functionally each is
  correct and deliberate, but the visual similarity (two rows of pill-shaped date controls, stacked)
  reads as accidental duplication rather than two distinct, purposeful features — this is more
  noticeable on mobile, where the vertical space cost is higher.
- **Select-dropdown text truncation.** The "Category Tag" dropdown ("Learning (WPF/WCF/React/Ar…")
  truncates awkwardly mid-word on both mobile and desktop rather than using a shorter label or
  wrapping — small, but noticeable on a form that's otherwise clean.
- The stale **"v2.3 Web"** badge (Finding 32) is a small but real trust ding on top of being wrong —
  a visible, incorrect version number undercuts confidence in a personal-productivity tool where
  users may reasonably check "what changed."

**Net take:** the responsive rewrite's *mechanics* — breakpoints, reflow, the bottom sheet, the
bottom nav — are well-designed and mostly well-implemented at the two extremes (mobile, desktop).
The tablet middle ground is where it falls down, both functionally (Finding 29) and, more mildly,
in the horizontal-scroll-affordance and duplicated-date-control observations above. If this were my
call, I'd block on Finding 29 before calling the tablet breakpoint done, treat Findings 30/31 as
should-fix-soon, and queue the usability notes as polish for a follow-up pass rather than blockers.

## Method

Diffed the single new commit file-by-file (`index.html`, `src/js/app.js`, `src/js/grid.js`, then
`src/css/styles.css` in sequential chunks) before writing any test or forming any opinion. Ran the
full pre-existing 166-check suite first, unmodified, to confirm zero regressions and to establish
that it is structurally blind to this commit (default Playwright viewport sits above all three new
breakpoints). Added `e2e/responsive-ui.spec.ts` with explicit per-`describe` viewport overrides
(375×812 mobile, 1280×800 desktop, 900×1000 tablet) covering: mobile bottom nav visibility and
navigation, the bottom-sheet vs. centered-dialog modal pattern, desktop nav-label visibility, tablet
icon-only collapse, and the two known-defect markers above. Took matched three-viewport screenshot
walkthroughs (login → each view → modal) specifically so visual observations could be
cross-checked against each other before being trusted (one initial "blank icon" suspicion was
correctly walked back this way, see "Also noticed" above). The tablet header-overflow finding was
investigated in escalating layers — visual inspection, then `scrollWidth`/bounding-box measurement
across eight widths, then a real wheel-scroll gesture plus a header-position check — specifically to
resolve an apparent contradiction between `boundingBox()` overflow evidence and Playwright's
`trial: true` click reporting the same element "clickable" (explained above: trial/real clicks
auto-scroll their target into view, which is not something a real user can replicate against a
`position: sticky` header). Contrast ratios were computed from live `getComputedStyle` color values
in Node (not in-page, to avoid an esbuild helper-injection error hit mid-session) using the standard
WCAG relative-luminance formula. New tests run twice for stability (all 8 stable both times); the
new file was placed in its own `test:e2e:batch4` after its first placement (alongside the
password-management batch) reliably tripped the shared auth rate limiter on its own later tests —
see `README.md`'s updated batching note. Full suite (API + all four E2E batches) run twice.

## Recommended next steps

1. Fix Finding 29 first — it's the one genuine functional defect, and it directly contradicts
   this release's own stated purpose.
2. Fix Finding 30 (demo mode) or pull the feature from anything user-facing until it's fixed.
3. Bump the cache-busting version string (31) and the header badge (32) — both are quick, and 31 in
   particular means some users may not be getting this release at all.
4. Consider the usability notes above for a follow-up pass; none are blocking.
