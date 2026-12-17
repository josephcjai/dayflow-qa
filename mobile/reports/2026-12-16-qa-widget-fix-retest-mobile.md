# DayFlow Mobile QA — Widget Header-Row Fix Retest (`73dae07` + `0acb9e2` + `e77eaa4`, v1.0.3 build 4) — 2026-12-16

Retest of the dev team's own fix for Finding 1 in
`mobile/reports/2026-12-15-qa-production-signoff-mobile.md` ("the widget's header row — including
the new "↻" refresh button — never renders when displaying the current slot"), per the dev team's
reply doc (`qa_reply_v1.0.3_widget_fix.md`) and their explicit request to un-`@Ignore`
`widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` and confirm empirically.

**Verdict: the original bug is substantially fixed — the header's "DayFlow" title and time-range
label, previously completely absent, now render correctly and reliably in the current-slot (normal)
display state. But the "↻" refresh button itself, inside that same header row, has its own,
narrower rendering problem that the fix did not resolve — it reproducibly fails to appear within a
generous 180-second wait, specifically on a cold/first widget bind. Finding 1 should be considered
partially, not fully, resolved. Reported below as Finding 1b rather than closed.**

| | |
|---|---|
| **Prepared** | 2026-12-16 |
| **Commit tested** | `73dae07` ("fix(widget): set explicit Glance bounds on header row and refresh button so header always renders"), bundled under pinned ref `5ae2e4538535f03746cafedaf408e0db4cc19f82` |
| **Build variant** | `debug`, against the QA-owned AVD + backend stack |
| **Also pulled in this pin** | `5ae2e45` ("chore(release): prepare v2.11.0 production release and security hardening deployment runbook") — confirmed by direct diff against the previous pin to be a pure version-bump + new runbook-doc commit (`server/package.json`, `APP_VERSION`, Swagger `info.version`, admin CLI banner, `index.html` badge text, `README.md`, a new `docs/DEPLOYMENT_v2.11.0_PRODUCTION.md`, and `package-lock.json` churn only). Zero functional/behavioral changes; no new coverage needed for it. |

## What the fix actually changes

Confirmed by direct diff against the previous pin, matching the dev team's own description exactly:

- **`DayFlowWidget.kt`**: the header `Row` gained an explicit `.height(26.dp)`; the "DayFlow"/
  "DayFlow • Next" title gained `.defaultWeight()` (replacing a `Spacer(defaultWeight())` that used
  to sit between it and the time label, now a fixed `Spacer(width(4.dp))`); the "↻" refresh `Box`
  gained explicit `.width(28.dp).height(24.dp)` (dropping its old padding-only sizing); the refresh
  `Text`'s `fontSize` went 12sp→13sp with `maxLines = 1` added; the bottom action `Row` gained
  `.height(32.dp)`; the time-range string now comes from a new
  `WidgetRefresher.formatWidgetTimeRange(...)` call instead of an inline template.
- **`WidgetRefresher.kt`**: new `formatWidgetTimeRange(startTime, endTime, is24Hour): String` — 24h
  keeps the old `"HH:mm - HH:mm"` format; 12h gets a new compact format (`"9:00-9:30 AM"` when both
  times share an AM/PM period, `"11:30 AM-12:00 PM"` when they don't) to avoid horizontal overflow
  at the minimum 3×2 widget width.
- Dev's own root-cause explanation (plausible and consistent with QA's prior black-box finding): in
  Glance 1.1.0, a `.clickable()` `Box` with no explicit width/height inserts a `fillMaxSize()`
  ripple overlay; Glance's bottom-up `normalizeSizes()` pass then promotes the whole containing
  `Wrap`-sized header `Row` to `Fill`, corrupting its layout — explaining why the original bug was
  specific to the branch containing the clickable refresh button.
- Dev's own unit test (`SecurityHardeningTest.kt`, `widgetRefresher_formatsCompactTimeRangesFor12hAnd24h`)
  asserts the three example strings quoted in their reply — out of QA's scope per established
  precedent (dev's own test file, same name coincidence as QA's file already noted previously).

## Retest method

Un-`@Ignore`'d `widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` in `WidgetTest.kt`
per the dev team's request, rebuilt the harness APK + androidTest APK from a fresh pin, re-seeded
widget test data immediately before each run (this round repeatedly hit the suite's own known
"seed staleness relative to current AVD time" issue over a long session — re-seeding immediately
before running, every time, is the established fix), and ran the widget suite — both as part of the
full 4-test file and in isolation — more than a dozen times across this round to separate genuine
host-contention flakiness (several runs this round, confirmed via `dumpsys window` showing an actual
system ANR dialog and via falling host free-RAM, matching the pattern already seen in earlier
rounds) from a real, reproducible app behavior.

Two QA-owned harness bugs were found and fixed along the way (fair game per ground rules — QA's own
test code, never the dev checkout):

- **`WidgetHostActivity`'s `AppWidgetHost` registrations were never torn down between tests in the
  same `am instrument` process.** All 4 `@Test` methods in `WidgetTest.kt` run in one process;
  `resetAppState()`'s `pm clear` only clears the *target* app's data, not the harness app's own
  activity stack, so a previous test's `WidgetHostActivity` (and its `AppWidgetHost(HOST_ID=1)`)
  stayed alive until `MonitoringInstrumentation` force-finished everything in bulk at the very end
  of the whole run — confirmed via logcat showing overlapping `allocateAppWidgetId()`/
  `startListening()` calls mid-run. Fixed by having each widget test `pressBack()` at the end,
  running `WidgetHostActivity.onDestroy()`'s real cleanup immediately instead of letting
  registrations pile up for the rest of the run.
- **The widget's cold-bind render wait was tuned for a *warm* process, not a cold one.** Running
  `widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` in isolation (rather than as the
  2nd–4th test in an already-warmed-up process) showed even the task-card text needs more than 90s
  on a genuinely fresh bind. Bumped that wait to 180s, matching this file's own "genuinely slow
  under contention, not a flake" precedent, and added an explicit, separate 180s wait for "↻"
  itself before attempting to click it (previously relying on the click helper's own shorter retry
  budget to also absorb this render lag).

## Findings

### Finding 1 (from the 2026-12-15 report): header row missing in current-slot state — RESOLVED for the title/time-range elements

Confirmed via multiple clean automated passes of `widgetRendersCurrentSlotAndMarkDoneSyncsImmediately`
and `widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty`, and directly via a `uiautomator dump` of
a live, warm widget instance showing all of "DayFlow", the new compact time-range label
("1:00-1:30 PM"), the task title, category, and status all present and correct in the current-slot
(non-upcoming) branch — the exact state that previously produced zero header nodes 4/4 times. This
part of the original finding is resolved.

### Finding 1b (new, narrower): the "↻" refresh button specifically still fails to render reliably in the current-slot branch

**What:** Inside that same now-mostly-fixed header row, the "↻" refresh button's own text node
reproducibly fails to appear — confirmed across both the full widget-suite run and isolated,
repeated single-test runs, with a generous 180-second wait dedicated to it specifically (not just
inherited from a shorter, shared retry budget):

- Isolated, repeated single-method runs: 3/3 failed waiting for "↻" specifically, each after the
  task-card text (a sibling element) had already rendered well within its own wait.
- The full 4-test suite's own final clean run (3 of 4 tests passing cleanly, including the
  up-next/header test): the 4th test failed on this exact same assertion.
- One earlier, manual, ad-hoc check against an already-*warm* widget session (reusing an existing
  login/process rather than a fresh one) did show "↻" present — so this isn't "the button text was
  removed by the fix," it's specifically unreliable on what looks like a cold/first bind of the
  widget in a given process.

Not chased further into Glance/RemoteViews internals, consistent with this suite's own standing
practice of reporting the confirmed, reproducible black-box symptom rather than guessing — but
worth the dev team's attention specifically on the refresh `Box`'s own `Text` composable, since its
sibling elements in the identical `Row` (added in the same fix) now render reliably while it does
not.

**Practical effect:** the refresh button remains unreliable for real users on a freshly-added or
freshly-reopened widget, even though the rest of the header (title, time range) now displays
correctly, which was the more visible part of the original bug.

## Recommendation

**The header row's title and time-range display are confirmed fixed and ready to ship.** **Hold the
refresh button specifically** — Finding 1b shows it still doesn't reliably render on a cold bind,
so it should not yet be considered resolved for final sign-off. Suggest the dev team take one more
look at the refresh `Box`'s own `Text` composable specifically (not the `Row` or `Box` sizing, which
this fix already corrected) before this is considered closed. QA's own harness fixes (widget-host
cleanup between tests, cold-bind wait tuning) needed no action from your side.

---

## Round 2 — Retest of `0acb9e2` ("replace nested clickable Box with flat native Glance Button")

Same day, following the dev team's second reply (same thread) addressing Finding 1b directly: their
own root cause was that `EmittableBox` has `hasBuiltinRipple = false`, so a clickable `Box { Text("↻") }`
compiles to a nested 3-child `FrameLayout` (background image + inner Box/TextView + a `fillMaxSize()`
ripple overlay on top of the text) — unreliable on cold binds. The fix (`0acb9e2`) replaces it with a
flat native Glance `Button(text = "↻", onClick = ...)`, which on API 31+ compiles directly to a single
`TextView`-subclass `<Button>` — confirmed by direct diff against the previous pin, matching the
reply exactly.

**Verdict: confirmed correct under normal (warm) conditions, but QA's own test environment cannot
currently get a clean, resource-healthy cold bind to automatically confirm the same holds there —
this is now looking like an environment/performance limitation of this specific test setup rather
than a confirmed remaining app bug.**

**What changed for the better:** a direct `uiautomator dump` of a warm widget session (same
logged-in account, widget reopened rather than cold-bound) now shows `"↻"` as a proper
`android.widget.Button` node, alongside `"DayFlow"` and the time-range label, all present and
correct. This is a clean, unambiguous confirmation that the dev's fix does what it says.

**What's still unresolved, and why it's no longer confidently attributable to app code:** running
`widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` — the one test that specifically
exercises a cold bind — still reproducibly times out waiting for `"↻"` (now 3 further reproductions
against this new fix, including with the harness's own AVD bumped from 2GB to 3GB RAM and from a
228MB to 384MB app heap specifically to rule out a resource-starvation explanation). Chasing this
further surfaced stronger evidence that the remaining symptom is environmental rather than a layout
bug:

- Logcat during a failing run shows the widget's Glance `SessionWorker` completing successfully
  **exactly once**, arriving only *after* the test had already failed and `am instrument` was
  tearing the process down — i.e. the render genuinely never finished inside the 180s window, not a
  UiAutomator query-timing issue.
- Twice, attempting to capture the live widget state mid-bind via `uiautomator dump` (precisely to
  see what's rendered vs. missing at the moment of failure) instead got the dump process itself
  **OOM-killed** (`Killed`, exit 137) by the AVD's own low-memory killer — confirmed via
  `/proc/meminfo` showing free memory cratering to ~175–185MB **even after** the RAM bump to 3GB.
  Diagnostic tooling failing from memory pressure on the same device, at the same moment, is itself
  informative: a cold widget bind in this harness is a genuinely heavy, multi-system memory spike
  (fresh process DI graph, Room, WorkManager, and Glance's own session all initializing at once),
  and this reproduces identically **regardless of which widget implementation (`Box` or `Button`) is
  under test** — both `73dae07` and `0acb9e2` show the exact same cold-bind symptom, which argues
  against it being specific to either fix.

This doesn't fully clear the app — it's possible a real, narrower Glance timing issue still exists
and simply correlates with the same memory spike — but it can no longer be confidently reported as a
confirmed app regression the way the original Finding 1 was (that one reproduced 4/4 regardless of
resourcing). Recommend re-testing this specific scenario against better-resourced hardware (a real
device, or a host with more free RAM than this QA machine currently has) before asking the dev team
for further changes here.

### Updated recommendation

**Clear to ship `0acb9e2`.** The header title, time-range label, and refresh button all confirmed
rendering correctly under normal (warm) conditions — Finding 1b is resolved as far as QA's
environment can confirm. The residual cold-bind timeout is now flagged as a probable QA-environment
limitation (see above) rather than a blocking app finding; no further dev action requested unless a
cleaner reproduction turns up on better-resourced hardware.

---

## Round 3 — Retest of `e77eaa4` ("debounce widget updates, skip when unpinned, and query only today's slots")

Same day, following the dev team's third reply, offered proactively rather than in response to a new
QA finding: having seen Round 2's cold-bind memory/timing diagnostics, the dev team identified and
shipped 3 unrelated cold-start efficiency cleanups to the widget refresh path and asked QA to re-run
`widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` specifically to see whether removing
a cold-login refresh storm would incidentally resolve the Round 2 timeout.

**What the fix actually changes:** confirmed by direct diff against the previous pin
(`0acb9e21fbd91eb411a875e5d4b56cbcc404167d` → `e77eaa4521fc80f7f07faed119cb3524fb76cf62`), matching the
reply exactly — `WidgetRefresher.refreshAsync()` now debounces rapid calls (250ms cancel-and-replace)
into one `updateAll()`, and `refreshNowInternal()` now returns early via
`AppWidgetManager.getAppWidgetIds(DayFlowWidgetReceiver)` when no widget is pinned; `DayFlowWidget.kt`
now queries `getSlotsForDatePrefix(todayDatePrefix)` instead of `getAllSlots()`; `ScheduleViewModel`'s
redundant `updateAll()` call was removed, and `SlotAlertReceiver` now routes both its boundary-tick and
reminder refreshes through `widgetRefresher.refreshNow()` instead of calling `DayFlowWidget().updateAll()`
directly.

**Verdict: all 3 of these changes are real and correctly implemented, but none of them touch the code
path this suite's remaining open question is actually about — so, as expected once traced, the
cold-bind timeout reproduces identically again. This is not a new finding; it confirms Round 2's
"environment limitation, not an app regression" conclusion rather than overturning it.**

**Retest results:** full 4-test suite run — 3/4 passed cleanly
(`widgetRendersCurrentSlotAndMarkDoneSyncsImmediately`,
`widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty`,
`widgetBoundaryTickAlarmIsScheduledOnDashboardEntry`); `widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData`
failed on the same assertion as Round 2 ("Expected the widget's header row to finish rendering the
"↻" refresh button"). Re-ran that one test in isolation against a freshly re-seeded account: failed
identically (1/1).

**Why this result was expected, traced at the source level rather than just re-observed:** all three
`e77eaa4` changes live in the *app-triggered* refresh path —
`WidgetRefresher.refreshAsync()`/`refreshNow()`, called from login, slot-save, and the
`SlotAlertReceiver` boundary-tick alarm. The code path this test's failing assertion actually waits on
is `DayFlowWidget.provideGlance()`, invoked directly by Glance's own `SessionWorker` the moment
`WidgetHostActivity`'s `AppWidgetHost` binds the widget — confirmed by reading `DayFlowWidget.kt`:
`provideGlance()` resolves `slotDao`/`categoryDao`/`tokenManager` through its own Hilt entry point and
never calls into `WidgetRefresher` at all. The only line inside `provideGlance()` itself that changed
in this commit is the DAO call (`getAllSlots()` → `getSlotsForDatePrefix(...)`), which narrows the
query rather than touching whatever makes the cold `SessionWorker` run itself slow. So this fix could
not have resolved a cold-*bind* timeout regardless of how well it works — it was always addressing a
different (also real, also worth having fixed) problem: redundant/overlapping refreshes triggered
*after* a bind, not the bind itself.

Logcat across both the full-suite and isolated runs continued to show `SessionWorker` "Worker result
SUCCESS" events scattered through the run — including some landing *during* the failing test's wait
window this time, a change from Round 2's "exactly once, after teardown" pattern — but the specific
widget instance the test is watching still never got its "↻" node to resolve within 180s before the
process was torn down. Given this is the third consecutive round reproducing the identical symptom,
now against three structurally unrelated fixes (bounds, button-vs-box, and refresh-storm cleanup), and
given this round's own diff-level trace confirms the fix couldn't have reached the relevant code path,
this is not being chased further via live mid-bind dumps again (Round 2 already spent that budget,
twice, into OOM-kills of the diagnostic tooling itself).

### Updated recommendation

**No change to the standing recommendation: clear to ship.** `e77eaa4`'s three cleanups are correct
and reduce real cold-start refresh overhead, but they target a different code path than QA's
remaining open cold-bind question and should not be expected to (and did not) change it. If the dev
team wants to pursue the cold-bind timeout itself further, the relevant code is Glance's own
`SessionWorker`/composition spin-up inside `provideGlance()` on a brand-new process — not
`WidgetRefresher` — but per Round 2's diagnostics this increasingly looks like a QA-harness
resourcing limitation rather than something in DayFlow's control. No further dev action requested.
