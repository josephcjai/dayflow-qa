# DayFlow QA — Post-Release Review of v2.5.0 and Latest `main` — 2026-09-28

The dev team deployed `v2.5.0` to production on 2026-09-27 (their execution log:
`docs/DEPLOYMENT_v2.5.0_EXECUTION_LOG.md`). Three commits have landed on `main` since the last QA pin
(`8ebf89a`): `514bd42` (the release commit — deployment docs only), `447e27e` (live "NOW" indicator),
and `2565f4b` (mobile-app onboarding doc, debounce on the header `ResizeObserver`, version bumps to
`2.5.0` / asset `2.9.8`). This round tests all of it, and — because production is already live — also
asks the question the previous rounds could not: *what is production actually running, and does it have
the problems we're finding?*

**Verdict: the new NOW indicator is solid, but this round found a High-severity defect that is live in
production today, and it is one my own earlier testing missed.** The header layout manager that was
declared "structurally fixed" oscillates continuously on an idle page for users whose display name is
longer than ~11 characters, at viewport widths from about 1520px up (including 1536px, a very common
laptop width). Everything else checked is either fixed, working, or minor. Details, evidence and a
fix direction below. I'd treat Finding 38 as the thing to fix next; nothing here calls for a rollback.

| | |
|---|---|
| **Prepared** | 2026-09-28 |
| **Commit tested** | `2565f4bad63dd2363560c7b3821b393d6efc7195` (`main`, three commits past tag `v2.5.0`) |
| **Production runs** | `v2.5.0` = `514bd422f179599245d26747cfd0b3c11c9081c7` (also measured directly, see Finding 38) |
| **Previous pin** | `8ebf89af3f21aba44e85e4373b1ee2808da21293` |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 200 checks passing** (127 API + 73 E2E), run twice with identical results and no retries, with
4 known-defect markers (Findings 37, 38 ×2, 39 — each asserts the correct behaviour and will flip loudly when
fixed). **Production-mode suite: 14/14** (13 + one new known-defect marker).
`contract:check` and `schema:check` clean. Cache-busting: `?v=2.9.8` applied to all 38 references, none stale.

| # | Item | Severity | Verdict |
|---|---|---|---|
| **38** | Header layout manager oscillates when the display name isn't short (live in production) | **High** | ❌ **New — open** |
| **39** | Swagger UI publicly reachable in production (`/docs`, `/api-docs`) | Medium | ❌ Open — already known to dev, independently confirmed |
| **37** | `GET /api/health` reports version `2.4.0`; `GET /api` reports `2.5.0` | Low | ❌ New — open |
| — | Live NOW indicator (`447e27e`) | — | ✅ Works (Week, Day, Month; populated cells; midnight) |
| — | `v2.5.0` tag / production badge | Low | ⚠️ Production shows "v2.4.1 Web" (fixed on `main`, not in the tag) |
| — | Cache-busting on latest commit | — | ✅ Bumped correctly (`2.9.8`), unlike `b16314d` |

---

## Finding 38 (High) — Header oscillates between compact and expanded on an idle page

**Where:** `src/js/app.js`, `initHeaderLayoutManager()`, the "release" branch. **Live in production** (present in `v2.5.0`).

**What a user sees.** Sign in with an ordinary display name — "Jaisankar Joseph" (16 characters) is enough —
at a 1536px-wide window, and then do *nothing*. The Logout / Export / Import text labels strobe on and off
about 22 times a second, and the rightmost buttons repeatedly jump off the right edge of the screen. It
never settles; it stops only if the window is resized.

**Measured, not inferred.** Frame-by-frame sampling of an idle page at 1536px, 16-character name:

| Build | Frames sampled | Label visible in | Import off-screen in | Label on/off flips |
|---|---|---|---|---|
| **Production `v2.5.0` (`514bd42`)** — stack rebuilt at that exact commit and verified by badge + asset version before measuring | 25 | 14 | 6 | **22** |
| Latest `main` (`2565f4b`, adds the rAF debounce) | 24 | 12 | 8 | **21** |
| Control: 11-character name at 1600px | — | — | — | 0 class changes in 2s |

Header class changes counted with a `MutationObserver` over an idle 1.2s window, by display-name length
(rows) and viewport width (columns) — every cell is a page where the user is doing nothing:

| name length \ width | 1520 | 1600 | 1700 | 1800 | 1920 |
|---|---|---|---|---|---|
| 16 | 28 | 0 | 0 | 0 | 0 |
| 22 | 31 | 0 | 0 | 0 | 0 |
| 28 | 28 | 28 | 0 | 0 | 0 |
| 34 | 31 | 26 | 0 | 0 | 0 |
| 44 | 30 | 26 | 18 | 0 | 0 |

The API accepts display names up to 100 characters, so all of these are valid input. Chrome's own counters
show 27–42 forced layouts per second on these pages versus 0 for a short name. (I could *not* show a
meaningful rise in main-thread CPU in this environment — about 8% busy either way — so I'm not claiming a
performance problem; the harm is the visible strobing and the buttons leaving the screen.)

**Root cause, from the source.** The manager compacts when the rightmost button is within 4px of the
viewport edge, and un-compacts in a separate branch keyed only on window width:

```js
if (windowWidth >= 1520 && header.classList.contains('actions-compact')) header.classList.remove('actions-compact');
if (windowWidth >= 1320 && header.classList.contains('nav-compact'))     header.classList.remove('nav-compact');
```

It never checks whether the *un-compacted* header would actually fit. With a long enough name the expanded
header overflows → the manager compacts it → it now fits → the next `ResizeObserver` callback sees "not
overflowing", releases it by width → it overflows again → repeat. Changing the class changes the header's
size, which fires the observer again, so the loop needs nothing from the user.

**Why nothing caught it for so long — and the mistake in my own earlier reports.** Every sweep, click test and
regression test in this engagement used the shared fixture's display name, `QA E2E User` (11 characters),
which is just short enough to never trigger this. I also previously reported that the manager engaged
correctly in "only 2 of 9" synthetic content-injection runs and attributed it to "a race between the observer
firing and the layout being committed". **That diagnosis was wrong.** Those runs were sampling a header that
never settles — the state I read was simply whichever phase of the oscillation happened to be on screen (a
run of this round's injection test on the debounced build gave 3 of 9, the same scatter). The corrected note
is recorded in `e2e/responsive-ui.spec.ts`. I'm calling it out rather than quietly editing it because two
earlier reports (`…final-verification`, `…production-readiness`) carry the wrong explanation and the wrong
"not blocking" judgement that followed from it: they treated this as a hypothetical edge case; it is a
common, real one.

**Suggested fix direction.** Make the release conditional on fit — e.g. before removing a compact class,
measure what the width would be without it (or remove it, check for overflow in the same frame, and put it
back synchronously if it overflows, before the browser paints), and/or give the two states a small
hysteresis *in pixels of measured content width* rather than a hard-coded viewport width. The `<=1510px` /
`<=1315px` CSS media queries already handle the common case without any JS, so the JS backstop should only
ever *add* compaction when needed and remove it only when the expanded layout is known to fit.

**Coverage added.** Two `test.fail` markers in `e2e/responsive-ui.spec.ts` (16-char name @1536px and
34-char name @1600px, asserting the header's class list doesn't change over an idle 1.2s), and the E2E
registration fixture now accepts an optional `displayName` so header-layout tests can stop using the short
default. They flip loudly once fixed.

## Finding 39 (Medium) — Interactive API docs are public in production

`server.ts` mounts Swagger UI at `/docs` and `/api-docs` with no `NODE_ENV` gate and no authentication.
Confirmed on the `NODE_ENV=production` container: an anonymous `GET /docs/` and `/api-docs/` both return
`200` and serve Swagger UI, whose document lists every route (register, login, password reset, schedule,
habits, todos…). The dev team's own execution log (§8, item 2) already lists this as carried forward from the
`v2.4.1` deploy and unresolved; QA is independently confirming it and pinning it with an `it.fails` marker in
`prodcheck/15-production-mode.spec.ts` so it's tracked by a test rather than only by a note. It's not an
authentication bypass — the routes are still protected — but it hands an attacker a complete, interactive map
of the attack surface (including the reset/forgot-password endpoints) for free. Fix is small: don't mount it
when `NODE_ENV=production`, or put it behind auth.

## Finding 37 (Low) — Two different version strings

`server.ts` reports the service version in two places and only one was bumped for `v2.5.0`:
`GET /api` → `"version": "2.5.0"`, `GET /api/health` → `"version": "2.4.0"` (confirmed live). In production
(`v2.5.0` tag) the picture is worse: the root endpoint says `2.4.0`, the health endpoint says `2.4.0`, and
`server/package.json` says `2.4.1` — none say `2.5.0`. `api/14-production-hardening.spec.ts` hard-coded the
root version and failed on the intentional bump; updated it, and added an `it.fails` marker asserting the two
endpoints agree.

## The `v2.5.0` tag versus what's on `main`

The tag points at `514bd42`, a docs-only commit. Two functional commits then landed on `main` *after* it
(`447e27e` NOW indicator, `2565f4b` debounce + version strings). Consequences worth knowing:
- Production ships the header badge **"v2.4.1 Web"** on a `v2.5.0` release (verified by rebuilding the QA
  stack at exactly `514bd42`). `main` fixes the badge, but only after the tag.
- The deploy log's follow-up ("bump `server/package.json` to 2.5.0") was done on `main`, again after the tag.
- `main` is now a de-facto next release (`v2.5.1`) that hasn't been tagged; there's no tag that corresponds to
  what QA just tested. If the intent is to ship these, cut a new tag at the commit that ships.

## The live NOW indicator (`447e27e`): works

`updateCurrentSlotIndicator()` patches the DOM every 10s (plus on tab visibility and window focus) instead of
re-rendering. Tested with Playwright's clock control (time advanced deterministically) against the risks of
that approach — a patch-in-place can drift from what a fresh render would produce:
- **Week view:** NOW moves 09:00 → 09:30 → 11:30 as time advances; always exactly one `.current-active-slot`
  and one `.now-pill`.
- **No re-render side effects:** the grid's scroll position is unchanged after an update, and the cell NOW
  just left is byte-identical (classes and content) to an untouched empty neighbour — no leftover prompt.
- **Populated cell:** NOW entering a cell that holds a task inserts the pill inside its status indicator and
  the task text is untouched; leaving removes only the pill.
- **Midnight:** NOW rolls onto the next day's first slot; in Month view the TODAY tag moves to the new date
  and stays unique.
- **Day view:** the "+ Click to log task for current 30-min slot" prompt follows the clock.
Six permanent tests in the new `e2e/now-indicator.spec.ts` (batch 3).

One observation, not a defect: in Day view, after the clock passes midnight the view keeps showing the day
the user was on, so no NOW marker is visible until they navigate to the new day (observed in exploration; I
did not separately test a Sunday-to-Monday week rollover). Behaviour of the selected date is unchanged by this
commit; it just means an app left open overnight won't show NOW until the user moves.

## Everything else re-verified

- **Cache-busting:** `?v=2.9.8` on all 38 references, zero stale `2.9.7` — the commit that changed `app.js`
  this time also bumped the version (the gap flagged on `b16314d` did not recur).
- **Header sweep, default name:** unchanged clean on this commit (see the regression guard, now measuring in
  one round-trip per width and given explicit headroom after it began timing out on this machine — it had
  been finishing in ~30s against a 45s limit, and a slower machine pushed it over; not an app issue).
- **Regression:** see the summary table; one API assertion needed updating for the intentional `2.5.0` bump.
- **Production mode:** 13/13 pre-existing + the new marker.

## Suite housekeeping (what went wrong on the QA side this round)

Recording these because several tell you how much to trust a red or green result:

- **A stale assertion, not a regression.** The first API run failed `14-production-hardening` because it
  hard-coded the root endpoint's version as `2.4.0`; the bump to `2.5.0` was intentional. Updated the test.
- **My batching mistake.** I added `e2e/now-indicator.spec.ts` (6 registrations) to E2E batch 3, which already
  holds the two password specs — they make many *non-registration* auth calls against the same shared
  50-per-15-minutes limiter. Three of the new tests then failed at registration (`#app` never appears — the
  limiter's known signature). I'd written this exact lesson into the README on 2026-09-23 and still balanced
  by registration count alone. The file now has its own batch (`test:e2e:batch5`) and the README says to
  balance by *total* auth calls.
- **A guard test with too little headroom.** The continuous-width sweep began timing out (45s limit) on a
  slower machine; it was finishing in ~30s. It now does one measurement round-trip per width instead of four
  and has an explicit 120s timeout. The app was fine (the same sweep as a plain script takes ~18s).
- **One transient failure I could not reproduce.** In one full run the password-management API spec took 125s
  (normally ~31s) and three tests failed with `fetch failed` / `ECONNRESET`, while at the same time Playwright
  tests elsewhere were running many times slower — the machine was stalling. I tested my first theory (Node's
  fetch reusing stale keep-alive sockets after the API restarts) directly: 0 of 4 trials reproduced it, so I did
  **not** change our helper on the strength of it. The spec then passed 3 of 3 alone at ~31s, and both
  subsequent full runs were clean. Logged as a transient environment stall, cause unproven.
- **A measurement I had to throw away.** While measuring what production runs, the first rebuild at the
  `v2.5.0` commit silently failed and the stack kept serving `main`; I noticed because the badge and asset
  version were wrong, discarded that sample, and redid it.
- **Sampling a whole-header oscillation as a "timing race".** Covered under Finding 38 — the wrong
  explanation in two earlier reports is corrected there.

## Comments on production

1. **Finding 38 is live now and worth prioritising.** It doesn't lose data or block sign-in, but the header
   visibly strobes for any user with a name over roughly 11–16 characters on common laptop widths (I can't tell
   you what share of real accounts that is — worth checking the display-name lengths in your user table) and
   buttons flicker off-screen. I'd fix it before the next release and
   consider a quick hotfix if you hear complaints; there is no data risk in waiting a short while.
2. **Fix Finding 39 (public Swagger) at the next opportunity.** Small change, and it's been carried across two
   deploys.
3. **Tag hygiene:** cut a tag at whatever commit ships next; don't rely on `v2.5.0` as a description of `main`.
4. **A lesson for how we test this area:** header-layout tests must use realistic, longer display names. The
   fixture now supports it; the two new markers use it.

## Method

Fetched and diffed every commit since the last pin, reading the diffs rather than the messages — that's what
showed `2565f4b` touching the server's version strings and `447e27e` patching the DOM in place. The API
regression failing on first run was traced to a hard-coded version in *our* test (intentional bump), not a
product regression. For the NOW indicator I designed tests around what could go wrong with an in-place
patch rather than re-testing the happy path: scroll preservation, parity of the vacated cell with an
untouched one, populated cells, and month/day/midnight. For Finding 38 I first suspected the mechanism from
reading the release branch and the earlier 17-fires-in-half-a-second observation, then proved it by counting
class mutations on an idle page, mapped it across name length and width, sampled it per animation frame, and
— because production was already live — rebuilt the QA stack at the exact `v2.5.0` commit to measure that
instead of assuming it matched `main`. That rebuild silently failed the first time and was still serving
`main` (noticed from the badge text and asset version); I discarded that sample and redid it after
confirming the stack was serving `514bd42`. I also stress-tested my own conclusion on CPU: it does not show
a measurable main-thread cost here, so I've stated only what was measured.
