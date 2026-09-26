# DayFlow QA — UI Revamp Final Verification — 2026-09-26

Retest against the dev team's reply to the production-readiness review
(`temp/2026-09-26-qa-ui-revamp-production-readiness-reply.md`). One commit landed:
`8ebf89a` ("chore(release): bump asset version to 2.9.7 and harden ResizeObserver for production
readiness").

**Verdict: still recommend promoting to production. The cache-busting fix is confirmed clean. The
"ResizeObserver hardening" is a partial, unreliable mitigation, not the resolved item the reply
describes — but it doesn't change the promotion recommendation, because it only affects a synthetic
scenario nothing in the current app actually triggers. Also: the `v2.5.0` tag the reply describes
under "Next Steps" does not exist yet.**

| | |
|---|---|
| **Prepared** | 2026-09-26 |
| **Commit tested** | `8ebf89af3f21aba44e85e4373b1ee2808da21293` (`main`, eight commits past tag `v2.4.1`) |
| **Previous pin** | `b16314dd56880d0733d646dfa934e20515324d48` |
| **Dev reply reviewed** | `temp/2026-09-26-qa-ui-revamp-production-readiness-reply.md` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 190 checks passing** (126 API + 64 E2E), each run twice. The primary, real-world
scenario (header behavior across a full browser-resize range) is re-confirmed clean via the same
322-width sweep used every round of this saga. `contract:check` and `schema:check` clean.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **1** | Missed cache-busting version bump | Resolved (`v=2.9.7`) | ✅ **Fixed** — confirmed across `index.html` and all 10 internal module imports, zero stale `2.9.6` references |
| **2** | ResizeObserver hardening for content-driven overflow | Resolved | ⚠️ **Partially — not reliably resolved.** See below: fires correctly only ~2 of 9 times in repeated identical testing |
| **3** | Release tag `v2.5.0` | "Scheduled" / listed under Next Steps as done | ❌ **Does not exist yet** — checked `git ls-remote --tags`, still only `v2.3.0`/`v2.4.0`/`v2.4.1` |

---

## Item 1 — Cache-busting version bump: CONFIRMED FIXED

`?v=2.9.7` applied consistently across `index.html` (stylesheet and module script) and all 10
internal ES module import specifiers. Grepped the entire codebase for `2.9.6` — zero remaining
references. This closes the gap flagged in the production-readiness review.

## Item 2 — ResizeObserver hardening: PARTIALLY effective, not reliably resolved as claimed

**What changed:** `initHeaderLayoutManager()`'s `ResizeObserver` now also observes `.header-actions`
and `.view-nav` directly, in addition to `.app-header`. The stated intent (per the reply) is to
catch a button's dimensions changing "independently of window geometry" — the exact gap flagged in
the previous round's synthetic testing.

**Verification, and why the claim doesn't fully hold up:** re-ran the identical synthetic test from
the previous round — artificially widen only `#importBtn` (leaving every other control at its
normal size), with **no accompanying viewport resize and no manually-dispatched event of any kind**
— **9 times in a row** on fresh page loads. Results:

| Run | Compaction applied? |
|---|---|
| 1 | ✅ Yes |
| 2 | ❌ No |
| 3 | ❌ No |
| 4 | ✅ Yes |
| 5 | ❌ No |
| 6 | ❌ No |
| 7 | ❌ No |
| 8 | ❌ No |
| 9 | ❌ No |

**2 of 9 (~22%) actually engaged the compaction classes; the other 7 left the header in its
overflowing state with no correction at all.** This is not test flakiness in the sense of "our
script is unreliable" — separately confirmed, with an independent `ResizeObserver` instance
registered purely for verification, that the browser's underlying observer genuinely does fire
reliably on `.header-actions` every time its content grows (confirmed via a dedicated counter that
incremented consistently across the same scenario). The unreliability is specifically in whether
`initHeaderLayoutManager()`'s own callback, once triggered, measures a layout state that's actually
been committed — a race condition between the observer firing and the geometry it reads, not a
missing observer registration. Not root-caused further; pinning down the exact rendering-pipeline
timing responsible for this is server/client-instrumentation territory beyond what black-box testing
can establish, but the reproducible ~78% failure rate across 9 independent trials is itself
conclusive that this is a real, systematic issue rather than one-off noise.

**Why this doesn't change the production recommendation:** the scenario this stress-tests — a
header button's rendered width growing for a reason *other than* the viewport changing (a future
longer label, asynchronously-loaded content, a different locale's text) — does not currently occur
anywhere in the app. Nothing in DayFlow today changes header-button content after initial render
without also being tied to a `switchView`/render cycle that doesn't touch button widths. The
*actual*, currently-relevant scenario — a real user resizing their browser window across any width
from 316px to 1600px — remains, as it has every time it's been checked this round and the last, 100%
clean (re-confirmed via the full 322-width sweep on this exact commit).

**Recommendation:** don't treat this item as closed. It's a reasonable, directionally-correct
attempt at the right kind of hardening, but as implemented it provides unreliable protection against
the specific case it was meant to cover. Worth a proper fix (e.g., reading geometry inside a
`requestAnimationFrame` callback after the observer fires, or debouncing/re-checking after a short
delay to ensure the layout has settled) whenever header content handling is touched again — just not
something that should hold up this release, since it doesn't protect against anything the current
app can actually produce.

## Item 3 — Release tag: NOT YET CUT

The reply's "Production Deployment Next Steps" section states "Tagging release `v2.5.0` for
production container orchestration" and "Changes committed to `main` and pushed to remote
repository" in a way that reads as already-done. Checked directly: `git ls-remote --tags origin`
shows only `v2.3.0`, `v2.4.0`, `v2.4.1` — no `v2.5.0`. Not a blocker (the commit itself is real and
present on `main`), but worth a direct confirmation before treating this as complete, since the
reply's phrasing could be read either way.

## Full regression: CONFIRMED CLEAN

126 API + 64 E2E = 190 checks, run twice, identical results both times, zero known-defect markers
remaining anywhere in the suite.

---

## Overall recommendation, given everything across this engagement

**Proceed with the production promotion.** Every functional finding raised across this entire
engagement (29 through 36, plus 30/31/32/34) is confirmed fixed, the header is thoroughly verified
clean across the full realistic resize range on this exact commit, the cache-busting gap from the
last round is closed, and the regression/production-mode suites are fully green.

The one item to carry forward, not to block on: the ResizeObserver hardening should be understood
internally as "best-effort, not yet reliable" rather than "resolved" — worth a follow-up fix
whenever header content is next touched, and worth confirming the `v2.5.0` tag actually gets cut
once the deploy happens, but neither changes today's go/no-go.

## Method

Diffed the commit before testing, confirmed the version bump by direct grep across the whole
codebase (not just the files the reply named), and confirmed the tag's absence by querying the
remote directly rather than trusting the reply's phrasing. For the ResizeObserver claim, re-ran the
exact synthetic scenario from the previous round's testing multiple times rather than once, given
the previous round's finding was itself surprising and a single confirming or denying run wouldn't
have been enough to characterize it either way; the resulting ~78% failure rate across 9 trials is
what elevated this from "worth a source-level look" to "actively communicated as not resolved,"
consistent with this engagement's practice of not accepting a stated fix at face value. Re-confirmed
the primary, real-world scenario (the full 322-width sweep) is unaffected by any of this — that
result has now been independently reproduced clean across five consecutive commits.
`e2e/responsive-ui.spec.ts`'s header comment updated with the precise trial results; no test
behavior changes were needed, since the existing 24-test suite (built around the real-world
scenario, which remains solid) continues to pass.

## Recommended next steps

1. Proceed with production promotion — no blocking issues found.
2. Cut the `v2.5.0` tag at the actual deployed commit (confirm it lands; it hadn't as of this
   check).
3. File the ResizeObserver timing issue as a follow-up, non-blocking item for whenever header
   content logic is next touched — not urgent, since nothing currently exercises the failure path.
