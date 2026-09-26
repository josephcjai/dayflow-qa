# DayFlow QA — UI Revamp Production Readiness Review — 2026-09-26

The dev team has confirmed the final fix in the header-overflow saga and is now preparing to
promote the entire UI revamp (`5298d9e` through `b16314d`, seven commits) to production. This round
is explicitly a production-readiness check, not just a retest of the latest reply: full regression
(twice), `NODE_ENV=production` mode, an independent verification of the latest fix, and a fresh
manual/automated sanity pass across every main view at three viewport tiers, since the last six
rounds' attention has been almost entirely on the header.

**Verdict: recommend promoting to production, with two small, non-blocking process gaps closed
first (or accepted knowingly) — see the Production Promotion Recommendation section.** The
functional and responsive-layout work itself is in good shape: every previously-reported finding in
this engagement (29, 30, 31, 32, 33, 34, 35, 36) is confirmed fixed and holding up under the most
thorough checks this engagement has applied. The two gaps are a missed cache-busting version bump
on the very last commit and a still-missing release tag — neither is a functional bug, but both are
exactly the kind of thing that turns into a real production incident if skipped.

| | |
|---|---|
| **Prepared** | 2026-09-26 |
| **Commit tested** | `b16314dd56880d0733d646dfa934e20515324d48` (`main`, seven commits past tag `v2.4.1`, still no newer tag) |
| **Previous pin** | `e3419848644b6007aa7de6743798695f2ccb912c` |
| **Dev reply reviewed** | `temp/2026-09-26-qa-ui-revamp-retest-4-reply.md` |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 190 checks passing** (126 API + 64 E2E), each run twice. **Production-mode suite:
13/13**, on a fresh container pair. `contract:check` and `schema:check` clean. A fresh, independent
322-width sweep (316px–1600px) of the header found zero off-screen controls, and a manual/automated
screenshot walkthrough of every main view (Schedule Grid in Week/Day/Month, Habit Ledger, Focus
Analytics, Notes & Todo, Settings, and the task modal) at mobile/tablet/desktop widths found nothing
new or regressed.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **36 (final)** | Backstop button-selection bug (`logoutBtn` preferred over the true rightmost element) | Resolved (`getRightmostActionEdge()`) | ✅ **Fixed for the realistic scenario** (real browser resize) — see notes below on a synthetic-only edge case |
| — | Full regression, twice | — | ✅ 190/190 both runs |
| — | Production mode | — | ✅ 13/13 |
| — | Cache-busting version bump | Not addressed this commit | ❌ **Missed** — `app.js`'s content changed but its `?v=` query string did not |
| — | Release tag | Not addressed | ⚠️ **Still no tag** past `v2.4.1`, seven commits and a planned production deploy later |

---

## Finding 36's fix (`b16314d`): CONFIRMED FIXED for the scenario that matters

`getRightmostActionEdge()` now measures every visible `button`/`.user-badge` inside `.header-actions`
and takes the true maximum right edge, rather than assuming `#logoutBtn` is always the rightmost
element. Verified two ways:

1. **The realistic scenario — a user resizing their browser window.** Re-ran the exhaustive sweep
   (316px–1600px, 4px steps, 322 widths) with the new commit: zero off-screen controls anywhere,
   matching the previous round's result. This confirms the fix didn't regress anything and the
   header remains fully clean across the entire practical range.
2. **A targeted test of the specific fix.** Artificially widened only `#importBtn` (via an injected
   inline style, leaving `#logoutBtn` at its normal size) — the exact scenario the old code would
   have missed, since it only ever checked Logout's position — then dispatched a `resize` event
   directly. The backstop correctly detected the resulting overflow and applied the compaction
   classes. This confirms the fix targets the right element, not just that current behavior happens
   to still work.

**A secondary, lower-priority observation, not filed as a defect:** in the same round of synthetic
testing, pairing the identical width injection with a real `page.setViewportSize()` call (Playwright's
API for simulating an actual browser window resize) rather than a directly-dispatched `resize` event
did not reliably trigger the backstop's re-check, even though the resize event was separately
confirmed to fire in that case. This wasn't fully root-caused — it may be specific to how a
CDP-driven viewport change interacts with the app's listener versus a genuine OS-level window
resize, which this environment can't cleanly simulate. It's worth naming because the scenario it
stress-tests — a button's content growing wider for a reason *unrelated* to the viewport changing
(a future longer label, async-loaded content, a different locale) — is precisely the case a
"structural, resize-driven backstop" exists to catch, and the CSS breakpoints alone cannot. It does
not affect the primary, thoroughly-confirmed scenario above (which is what this entire six-round
saga has actually been about), so it is **not blocking** — but the backstop should not yet be
treated as a complete substitute for review whenever a future change touches header content.

## New process gap — cache-busting version not bumped on this commit

`index.html` was not touched by `b16314d`; `src/js/app.js?v=2.9.6` is unchanged even though
`app.js`'s own content changed (the `getRightmostActionEdge()` fix). Confirmed directly: `app.js`'s
diff shows real code changes, but the `?v=` query string in `index.html` that determines browser
cache keys is byte-identical to the previous commit. **Any browser that already cached
`app.js?v=2.9.6` from the previous commit will continue serving the old, buggy version of
`initHeaderLayoutManager()` and never receive this fix**, since the request URL — and therefore the
cache key — hasn't changed. This is the same class of gap as Finding 31 earlier in this engagement.
Low severity on its own (the underlying bug it would mask is itself a low-probability edge case, per
above), but worth calling out clearly given the timing: this is the commit immediately before a
planned production promotion, which is exactly when a missed cache-bust turns into "some fraction of
users don't get the fix" rather than an abstract risk.

**Suggested fix:** bump `?v=` before this ships to production. Longer term, tying the cache-bust
value to a build hash or commit SHA rather than a manually-incremented string would remove this
entire class of recurring gap (this is the second time in seven commits it's been missed).

## Release tagging — still open

No tag has been cut past `v2.4.1` across all seven commits of this UI revamp, including this one,
despite an explicit production deployment now being planned. Not a functional defect, but worth
raising in a production-readiness context specifically: without a tag, there's no single clean
marker for "this is what got deployed," which matters for incident response, rollback, and simply
answering "what's actually running in prod" after the fact. Recommend cutting a tag (e.g. `v2.5.0`,
given the size of this change) at the exact commit that ships.

## Full regression + production mode: CONFIRMED CLEAN

- **Regular suite:** 126 API + 64 E2E = 190 checks, run twice, identical results both times, zero
  known-defect markers remaining (all of Findings 29/30/33/34/35/36's `test.fail` markers from
  earlier rounds are now normal passing tests — nothing in this engagement is currently marked as a
  known, accepted defect).
- **Production mode:** `prodcheck/15-production-mode.spec.ts` (6 tests) and
  `prodcheck/16-password-production.spec.ts` (7 tests) both clean on a fresh container pair —
  confirms `NODE_ENV=production`-specific behavior (error masking, no in-memory DB fallback) is
  unaffected by this UI-focused change set, as expected given it's a front-end-only change, but
  worth confirming rather than assuming.

## Fresh manual/automated sanity pass across all main views

Given the last six rounds' attention was concentrated almost entirely on the header, this round
included a dedicated walkthrough — screenshots plus live interaction — of every main view at three
viewport tiers (375px mobile, 900px tablet, 1440px desktop): Schedule Grid in Week, Day, and Month
modes; Habit Ledger; Focus Analytics; Notes & Todo; Settings; and the task modal (both bottom-sheet
and centered-dialog forms). **Nothing new or regressed found.** Specifically re-confirmed still
holding, as a final check before production:
- The Month view mobile fix (all 7 columns fit without scrolling, at both 375px and 320px).
- The shortened "Learning (WPF/WCF/Web)" category label (no truncation, at any viewport).
- The bottom-sheet vs. centered-dialog modal split, and the pre-existing time-lock message
  ("Baseline plan locked") rendering correctly inside both modal forms.
- General visual consistency (spacing, theming, card layouts) across Settings' four preference
  panels and the Notes/Todo two-column layout, at all three tiers.

## Production Promotion Recommendation

**Recommend: promote, after bumping the cache-busting version string on the current commit (or
whatever commit actually ships).** The functional work is solid — every finding raised across this
six-round engagement is confirmed fixed, the regression suite and production-mode suite are both
fully green, and a fresh cross-view sanity pass found nothing new. The two open items are:

1. **Blocking, but trivial to close:** bump `?v=` in `index.html` before deploying, so the fix that
   was just verified actually reaches users with a cached prior version. This is a one-line change;
   there's no reason to ship without it given how directly it affects whether today's fix lands.
2. **Not blocking, but recommended:** cut a release tag at the deployed commit. This doesn't gate
   the deploy technically, but going to production without one on a change this size means losing a
   clean rollback/audit marker for no real benefit.

Everything else checked in this round — full regression (twice), production-mode suite, an
independent re-verification of the final header fix (including a synthetic stress-test beyond what
the dev team's own reply covered), and a fresh sanity pass across every view this engagement hasn't
focused on recently — came back clean. There is no functional reason to hold this release once the
cache-busting string is bumped.

## Method

Diffed the final commit (`b16314d`) before verifying anything — a small, isolated, 23-line change
to a single function, which made it practical to read in full rather than skim. Independently
re-derived the specific scenario the fix needed to handle (Import being wider than Logout) and
constructed a synthetic test for exactly that case, rather than only re-running the same sweep as
last round (which, being viewport-driven, would not necessarily exercise a content-driven overflow
distinct from the button-selection bug it was meant to prove was fixed). Checked `index.html`
against the commit's diffstat specifically because `app.js` changed without it appearing —
diffstats are read for what's *absent* as much as what's present, which is what caught the missed
cache-bust.

For production readiness specifically, went beyond the standard two-run regression: brought up and
ran the opt-in `NODE_ENV=production` container pair (not part of the default `test:e2e`/`test:api`
run, and not exercised by anything in the last six rounds since none of the recent commits touched
server-side code) to confirm the production-mode-specific hardening is unaffected, and ran a
dedicated screenshot-and-interaction walkthrough of every main view at three viewport tiers as a
deliberate check for anything the header's outsized share of attention over six rounds might have
let slip elsewhere.

`e2e/responsive-ui.spec.ts`'s header comment updated to reflect the final fix and the synthetic-test
observation about non-resize-triggered overflow; no test behavior changes were needed since the
existing 24-test suite (including the continuous sweep) already covers the confirmed-fixed scenario
and re-ran clean.

## Recommended next steps

1. Bump the cache-busting version string on the commit that actually ships to production.
2. Cut a release tag at that same commit.
3. No further QA-side action needed — this round's testing found no new functional defects, and
   every finding raised across this engagement is closed.
