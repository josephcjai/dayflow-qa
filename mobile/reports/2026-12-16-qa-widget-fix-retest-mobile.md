# DayFlow Mobile QA — Widget Header-Row Fix Retest (`73dae07`, v1.0.3 build 4) — 2026-12-16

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
