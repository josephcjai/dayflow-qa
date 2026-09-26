# DayFlow QA — UI Revamp Retest 4 — 2026-09-26

Fourth retest against the dev team's reply to the third retest
(`temp/2026-09-24-qa-ui-revamp-retest-3-reply.md`). One commit landed: `e341984` ("fix(header):
implement structural layout manager, align responsive thresholds, and resolve linter warnings").
This is the round where the dev team's response finally matches the ask from three consecutive
prior reports: rather than a fifth manually-tuned breakpoint pair, they shipped a structural fix —
a `ResizeObserver`-driven JavaScript layout manager as a live backstop on top of retuned CSS
thresholds.

**Verdict: Finding 36 (and, by extension, the whole four-round header-overflow saga) is genuinely
fixed.** An exhaustive continuous sweep (316px–1600px, 4px steps, 322 widths, then re-run as a
permanent 8px-step regression test) found zero off-screen header controls anywhere. One thing is
worth flagging even though it isn't currently causing any observable problem: the new JS layout
manager's own overflow check reads the wrong button (always `#logoutBtn`, never the DOM's actual
rightmost element, `#importBtn`) — harmless today only because the retuned CSS breakpoints are
generous enough that the JS backstop never actually needs to engage. Also independently re-verified
several numbers in the dev team's own reply that didn't add up internally, and confirmed the
reported figures don't match live measurement in one case (see Method) — the conclusion is the
same either way (fixed), but it's worth continuing to verify rather than transcribe reported tables.

| | |
|---|---|
| **Prepared** | 2026-09-26 |
| **Commit tested** | `e3419848644b6007aa7de6743798695f2ccb912c` (`main`, four commits past tag `v2.4.1`) |
| **Previous pin** | `f0605e32d4a2f29514ab0e5593c58ba467b16909` |
| **Dev reply reviewed** | `temp/2026-09-24-qa-ui-revamp-retest-3-reply.md` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 190 checks passing** (126 API + 64 E2E), each run twice. All of Finding
36's `test.fail` markers converted to normal passing tests, plus a new test added confirming real
clicks succeed at all three formerly-broken widths. The general regression-guard sweep was widened
from a curated list of ~26 representative widths to a genuinely continuous sweep (every 8px,
316–1600px, ~161 widths) — this class of bug has hidden in an untested pixel range five times now,
so a curated list is no longer trusted for it. `contract:check` and `schema:check` clean.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **36** | Header actions off-screen at 1141–1311px, 1351–1505px, 768–784px | Resolved (structural fix) | ✅ **Fixed** — confirmed with a 322-width exhaustive sweep, real clicks at 3 representative widths, zero exceptions |
| **Ver** | Cache-busting version bump | Bumped to `2.9.6` | ✅ **Fixed** — confirmed, no stale `2.9.5` references |

---

## Finding 36 — Header actions off-screen: CONFIRMED FIXED (structural approach)

**What changed:** `src/js/app.js` gained `initHeaderLayoutManager()`, invoked once on auth success
and re-run on `resize` and via a `ResizeObserver` on `.app-header`. It measures a chosen button's
`getBoundingClientRect().right` against `window.innerWidth` and, if it's within 4px of the edge,
progressively adds `.actions-compact` → `.nav-compact` → `.brand-compact` classes (each with its
own CSS rule); it releases them again once the viewport clears a 50px-buffered threshold (hysteresis
to avoid jitter at the boundary). Independently, the three `@media` breakpoints were also retuned
wider: actions compact at `<=1510px` (was `<=1350px`), nav compact at `<=1315px` (was `<=1140px`/
`<=1279px` split), and a new `<=800px` tier hides the header badge.

**Verification:** ran a fine-grained sweep from 316px to 1600px in 4px steps (322 widths),
checking `#notificationBellBtn`, `#exportBtn`, `#importBtn`, `#logoutBtn`, and `#userBadge`'s own
bounding boxes directly against the viewport (not `document.documentElement.scrollWidth`, which
Finding 36's original report established is not a reliable signal for this failure mode). **Zero
widths flagged.** Additionally:
- Precisely re-measured the tightest transition points by hand (1314–1320px around the nav
  breakpoint, 1509–1515px around the actions breakpoint, 780–805px around the new tablet tier) —
  all clean, with the previously-fixed-position "stuck" overflow pattern from Finding 36 no longer
  present anywhere.
- Performed real (non-trial) clicks on `#importBtn` at the three previously-broken representative
  widths (1200px, 1400px, 775px) — all three succeed.
- Confirmed the JS layout manager's `.actions-compact`/`.nav-compact`/`.brand-compact` classes are
  **never actually added** anywhere across the full 316–1600px sweep — the retuned CSS breakpoints
  alone are sufficient at every width tested; the JS backstop is present but currently dormant.

**A latent issue worth flagging, not filed as a defect (not currently observable):**
`initHeaderLayoutManager()`'s overflow check is:
```js
const rightmostBtn = logoutBtn || importBtn || headerActions.lastElementChild;
```
`document.getElementById('logoutBtn')` always resolves to a real element once the user is signed
in, so this `||` chain always evaluates to `logoutBtn` — `importBtn` (the DOM's actual rightmost
header-actions child, per `index.html`'s markup order: bell → logout → export → import) is never
consulted, regardless of whether it's the one actually closest to overflowing. Today this doesn't
matter because the CSS breakpoints alone keep every button on-screen without the JS ever needing to
intervene (confirmed above — the compact classes never engage). But the whole point of a
"structural, single-source-of-truth" backstop is to catch a *future* case the CSS breakpoints
don't anticipate, and as written, it would not reliably do that for a scenario where Import
specifically — not Logout — is the element that starts to overflow (e.g., if Import's own label or
icon ever grows wider than Logout's). Worth a source-level fix (check the actual rightmost
`.header-actions` child, not a hardcoded preference for one named button) given how much attention
this exact class of bug has taken across this engagement, even though there's nothing to reproduce
against current behavior.

**Impact of the fix:** confirmed — no header control is unreachable at any width from 316px to
1600px, closing out a defect class that recurred across five consecutive commits (Findings 29, 33,
35, 36, and 36's own recurrence within this round's verification).

All Finding 36 `test.fail` markers converted to normal tests, plus a new test confirming real
clicks succeed at the three formerly-broken representative widths. The general regression-guard
sweep was rewritten from a curated ~26-width list (with two large exclusion bands, needed while
Finding 36 was open) to a genuinely continuous sweep — every 8px from 316px to 1600px, ~161 widths
— run as a standing, permanent guard. Given this defect class's history, a hand-picked list of
"looks representative" widths has repeatedly proven untrustworthy for this specific bug; continuous
coverage is the only thing that's actually caught every occurrence so far.

## Version bump: CONFIRMED FIXED

`?v=2.9.6` consistently applied; zero stale `2.9.5` references anywhere in the codebase. Also
confirmed the other 8 files touched by this commit (`grid.js`, `habits.js`, `notes.js`, `state.js`,
`modal.js`, `notifications.js`, `settings.js`, `analytics.js`) contain no changes beyond this
version-string bump, ruling out incidental regressions from files whose diffstat looked non-trivial
at first glance.

---

## Method

Diffed the single new commit (`e341984`) file-by-file before verifying anything, reading
`initHeaderLayoutManager()`'s full implementation line-by-line rather than trusting the reply's
prose summary of it — this is what surfaced the `logoutBtn || importBtn` short-circuit issue before
any live testing began. Independently re-derived expected behavior from the retuned CSS thresholds
(nav needs ~731px full-text, actions need ~512px full-text, from prior rounds' measurements) before
sweeping, to have a prediction to check the live results against rather than just reading pass/fail.

Cross-checked several of the dev team's own reported numbers rather than accepting the reply's
tables at face value, continuing this engagement's practice from every prior round. Two things
stood out on inspection: their Band 1 table shows the nav-to-actions gap collapsing from 265.5px to
22.2px between 1315px and 1320px — consistent with the nav-compaction breakpoint firing exactly
there — but their Band 2 table shows the *rightmost button's own position moving backward* by over
120px (from 1395.9px to 1273.6px) at the 1510px→1511px transition, alongside headroom *increasing*
by the same amount, even though that transition is supposed to *expand* the action buttons to full
text (which should need more width, not less). That direction is backwards for what "labels turning
on" should do to the rightmost edge. Independently re-measuring the same transition live did not
reproduce this specific anomaly — our own numbers move in the expected direction (buttons shift
right as their content grows) with no backward jump. The bottom-line conclusion (Band 2 is clean)
matches the reply's either way, so this wasn't pursued further as a discrepancy worth its own
finding, but it reinforces why this project doesn't treat a reported verification table as
sufficient on its own.

`e2e/responsive-ui.spec.ts` updated substantially: the header comment condensed to a summary of the
five-commit saga rather than accumulating a full blow-by-blow (which had grown unwieldy across four
rounds), with the dormant `logoutBtn`/`importBtn` issue documented there since it isn't tied to a
specific numbered finding; Finding 36's three `test.fail` markers converted to normal tests, plus a
new real-click test; the "desktop navigation" describe block's assertions updated for the new
breakpoint values (both nav text and action labels are now icon-only at 1280px, given the widened
`<=1315px`/`<=1510px` thresholds — a deliberate, expected consequence of this commit, not a
regression); the general sweep guard rewritten from a curated width list to a continuous 8px-step
sweep across the full 316–1600px range. All new/changed tests run twice for stability (stable both
times). Full suite (API + all four E2E batches) run twice.

## Recommended next steps

1. No action required for Finding 36 or the version bump — both confirmed fixed and holding up
   under the most thorough check this engagement has applied to this defect class.
2. Optional, low-priority: fix `initHeaderLayoutManager()`'s button-selection logic to check the
   actual rightmost `.header-actions` child rather than a hardcoded `logoutBtn` preference, so the
   backstop it's meant to provide is reliable if a future content change (e.g. a longer Import
   label, a new header action) shifts which button is genuinely closest to the edge.
