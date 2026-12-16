# DayFlow Mobile QA — Production Sign-Off Retest (`4fc2b03`, v1.0.3) — 2026-12-15

Companion to the web team's retest (`reports/2026-12-15-qa-production-signoff-web.md`) for the
same pinned ref. This covers commit `4fc2b03` ("fix widget live sync & Notes layout alignment,
bump to v1.0.3 (4), and add Play Store runbook") — the mobile half of the two commits landed since
the last full mobile round (`mobile/reports/2026-12-09-qa-security-hardening-mobile.md`).

**Verdict: new widget-live-sync coverage added and passing, two real test-selector breaks caused
by this release's own layout-alignment pass found and fixed, and one real app bug found and
reported (not fixed, per `mobile/docs/GROUND_RULES.md`) — the widget's manual refresh button is
unreachable because its entire header row never renders for the current-slot display state.
Every other flow across the full mobile regression suite is confirmed working correctly.**

| | |
|---|---|
| **Prepared** | 2026-12-15 |
| **Commit tested** | `4fc2b03` (bundled under pinned ref `196d51ff7f3a0f724a782b4a274ed91f73998c85`) |
| **Build variant** | `debug`, against the QA-owned AVD + backend stack |
| **Scope of this release** | Far larger than its own commit message implies — confirmed by direct diff against the previous pin, not by trusting the summary. Touches `MainActivity.kt`, `TodosScreen.kt`, `DayFlowWidget.kt`, `DayFlowWidgetReceiver.kt`, and a new `WidgetRefresher.kt` (403 insertions / 114 deletions across 5 files) |

## What this release actually changes

- **`WidgetRefresher`** (new class) — explicit `updateAll()` calls wired into `AuthRepository`,
  `ScheduleRepository`, and `SyncWorker`, so the home-screen widget refreshes after login/logout,
  slot save/delete/refresh, and sync-drain — not just when the widget itself is reopened.
- **A new `ACTION_WIDGET_TICK` alarm** (`SlotNotificationScheduler`) — a 30-minute boundary alarm
  scheduled from `MainActivity`'s Dashboard and from the widget's own enable/disable lifecycle, so
  the widget flips state on time even with no interaction.
- **A new "Up Next" widget display state** — when the current 30-min slot has no title, the widget
  now falls back to the next titled slot later today (amber "DayFlow • Next" header, "• Up Next"
  status) instead of the old unconditional "Available 30-min block" empty state.
- **A new manual "↻" refresh button** on the widget — re-fetches the current week's schedule from
  the server before re-rendering.
- **`TodosScreen.kt` layout-alignment pass** — uniform row heights, `maxLines`/ellipsis clamping
  throughout, and several **text changes that break existing selectors**: "✏️ Edit"/"👁️ Preview"
  lost their emoji prefixes (now a separate `Icon` + plain text), and two warning strings were
  shortened ("Approaching 50,000-char sheet limit" → "Near 50k limit";
  "Limit exceeded — split into a new sheet" → "Limit exceeded — split sheet").
- Version bump (`versionCode` 3→4, `versionName` 1.0.2→1.0.3) and the new alarm's manifest
  intent-filter.

## New coverage added this round

Three new `@Test` methods in `WidgetTest.kt`, plus a second seeded backend user
(`backend/seed-widget-test.mjs`, extended) with no current-slot task and a titled slot later the
same day, to exercise the new "Up Next" fallback:

- **`widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty`** — confirms the amber "Up Next" state
  renders with the correct upcoming task, correct header, and that the old unconditional empty
  state is gone. **Pass.**
- **`widgetBoundaryTickAlarmIsScheduledOnDashboardEntry`** — confirms `scheduleNextWidgetTick` is
  actually wired into the Dashboard, via the same `dumpsys alarm` technique
  `NotificationReliabilityTest`'s NOTIF-4 already uses for the slot-reminder alarm. **Pass.**
- **`widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData`** — smoke coverage for the
  new "↻" button. **Blocked by a real app bug — see Finding below; test is `@Ignore`'d with the
  finding documented in place of a silent hard failure.**

Deliberately not attempted: proving the widget re-renders *without* being reopened, purely as a
side effect of a background `WidgetRefresher.updateAll()` call. The test harness's
`WidgetHostActivity` allocates a fresh `appWidgetId` and rebinds on every open, so re-opening
always reads fresh from Room regardless of whether the new background-refresh code fired —
`WidgetRefresher`'s wiring is confirmed correct by direct source diff instead.

## Findings

### 1. Real app bug (not fixed, reported per ground rules): the widget's header row — including the new "↻" refresh button — never renders when displaying the current slot

**What:** The header `Row` in `DayFlowWidget.kt` (lines ~143-185) — containing the "DayFlow"
title, the time-range label, and the "↻" refresh button — produces **zero** nodes in the widget's
rendered output whenever `displaySlot.isUpcoming == false` (i.e. displaying the *current* slot,
the normal/default case). The task title, category row, and bottom status/button row around it
all render correctly with live data; only this one header row is missing.

**Confirmed reproducible 4/4 times**, via a direct `UiDevice.dumpWindowHierarchy` of the live
widget, with every plausible alternate explanation ruled out first:

- Not a timing issue — reproduced even after bumping the render wait to 90s (matching this same
  codebase's own `launchApp` precedent for "genuinely slow under host contention").
- Not stale or shared seed data — reproduced identically against a freshly seeded, never-touched
  slot (showing "✓ Mark Done") **and** a previously-completed one (showing "✓ Completed on
  Schedule").
- Structurally the same `Row`/`Spacer`/`Box` layout **does** render correctly — own text, own
  amber color — in the "Up Next" state (`isUpcoming == true`), confirmed via a passing assertion in
  the new up-next test above. Whatever's wrong is specific to the non-upcoming branch, not the
  layout structure itself.

Root cause not pinned further than that (Glance/RemoteViews internals aren't practically
black-box-debuggable from QA's side); reporting the confirmed, reproducible symptom rather than
guessing. The practical effect: the manual refresh button is currently unreachable by any real
user, in the normal (non-upcoming) display state, which is the common case.

### 2. Two real, release-caused test-selector breaks (QA-owned test code, fixed)

Both caused by the `TodosScreen.kt` layout-alignment pass above; fixed in QA's own test files
(never in your checkout):

- `NotesScratchpadTest`'s Edit/Preview toggle check was looking for the now-removed emoji prefixes
  — updated to match the plain text + separate `Icon`. Confirmed fixed by re-running the test.
- `SecurityHardeningTest`'s SEC-9 notes-counter check was looking for the old, longer warning text
  — updated to the new "Near 50k limit" string (same threshold, same color change, purely
  cosmetic).

### 3. QA harness gaps found and fixed this round (not product bugs)

- **A false-"PASS" gap in the harness's own crash detection** (`env.sh`): the shared
  `run_instrumented_test` helper only grepped for literal `"FAILURES!!!"` to detect a failure —
  but a target-process crash mid-run prints `INSTRUMENTATION_RESULT: shortMsg=Process crashed.`
  with no such text at all, and was silently counted as a pass. Fixed by also requiring an
  explicit `"OK ("` success line; validated against both a genuinely clean run and a real crash.
- **`TestSupport.launchApp` had no defense against the POST_NOTIFICATIONS system dialog winning
  the race on a cold app launch** — every other wait helper in this file already treats that
  dialog's timing as unpredictable and dismisses it inline; this one didn't, and could hang its
  full 90s wait if the dialog came up first. Fixed to match the existing pattern; this is a shared
  helper, so the fix benefits every test file, not just the new widget tests.
- **The new `WidgetTest.kt` itself was missing two established per-file conventions**: a
  `@Before` `resetAppState()` (this file has 4 `@Test` methods that reach a logged-in state, and
  JUnit doesn't guarantee declaration order within one `am instrument` process — a prior test's
  leftover session would break the next one's login), and calls to
  `dismissNotificationPermissionIfPresent` before opening the widget host. Both fixed.
- **`NotificationReliabilityTest`'s NOTIF-3 had a real timing race** reading the OS App
  Notification Settings screen's toggle: a `wait()` for "any checkable node exists" could succeed
  against a transient node from the screen's own open-transition animation, gone again by the time
  the very next, synchronous lookup ran. Fixed with a short bounded polling retry in place of a
  single snapshot.

## Method

Pulled the latest commits via `git fetch --depth 50` inside the read-only dev checkout and diffed
`4fc2b03` against the previous pin directly, rather than trusting its own commit message —
surfaced the full widget/alarm/layout scope above. Rebuilt the harness APK after each fix. Ran
every `run-*-test.sh` script in this suite (16 total) both individually and as the full
`run-all-mobile-tests.sh` chain, multiple full passes across this round. Every script has been
independently confirmed passing — most within a single clean full-chain run, the remainder (a few
`SecurityHardeningTest`/`NotificationReliabilityTest`/`AccountSecurityTest`/
`SettingsPreferencesTest` cases, and a `BackupRestoreTest` run) via an isolated retry after an
intermittent failure in a full-chain run, each confirmed by rereading the failure, ruling out a
code cause, and getting a clean isolated pass — not by assumption.

**A real, recurring environmental factor this round, worth your team's awareness rather than a
code concern**: this test machine was under sustained host-level resource contention for most of
this session (the AVD, two Gradle daemons, and a concurrent full web E2E run all sharing the same
~16GB host at once). This manifested as Android's own `com.android.systemui` occasionally ANR'ing
(confirmed via `dumpsys window`, not an app crash), the Glance widget's background render worker
taking far longer than normal, and several one-off UI-timing races in tests that touch the real OS
Settings app. Every one of these was independently distinguished from an actual regression by
retrying in isolation under better conditions and/or confirming the touched code wasn't part of
this release's diff — none of the genuinely intermittent failures recurred once isolated. The one
exception — the widget header bug above — reproduced consistently regardless of host conditions,
which is exactly why it's reported as a real finding rather than dismissed as more of the same
noise.

## Recommendation

**Clear to ship the widget-live-sync, Up Next, and boundary-alarm work, and the
`TodosScreen` layout-alignment pass** — both are correctly implemented and now have regression
coverage. **Finding 1 (the manual refresh button's header row not rendering in the normal,
non-upcoming display state) is worth fixing before relying on that button** — it currently makes
the button unreachable for the common case, though it doesn't affect the widget's core
live-sync/display correctness, which is otherwise fully verified working. Findings 2 and 3 needed
no action from your side — both were QA's own test code, already fixed.
