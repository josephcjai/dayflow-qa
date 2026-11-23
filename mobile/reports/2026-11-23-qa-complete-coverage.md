# DayFlow Mobile QA — Complete Coverage — 2026-11-23

This report closes out the 7-phase plan ("Mobile QA: Closing the Coverage Gap") that followed the
first full regression round (`2026-11-11-qa-full-regression-mobile.md`). That round covered the 6
flows the suite had at the time and found the mobile app itself solid, but flagged that large parts
of the app — most of Settings, Day Templates, backup/restore, multi-slot bulk actions, the
Notes/Markdown scratchpad, registration, and account/security actions — had never been opened by
an automated test at all. This report covers closing that gap.

**Verdict: every flow this plan set out to cover now has at least one passing automated test, with
one explicitly scoped exception (see below). Five findings surfaced along the way, all reported to
you here — none are regressions from this round's own testing; all were discovered by exercising
code paths no automated test had reached before.**

| | |
|---|---|
| **Prepared** | 2026-11-23 |
| **Commit tested** | `df75e66a5d67fbd55eeffd6f65216d23e12515fd` (same pinned commit as the 2026-11-11 report — `main`, "4-theme engine, template blueprint editor, slot delete sync fix, and Play Store release hardening") |
| **Build variant** | `debug` only — `release` remains explicitly out of scope (unchanged from the 2026-11-11 report) |
| **Environment** | The same QA-owned Android AVD (`dayflow_qa_avd`) + QA-owned backend stack used throughout this track — fully isolated from your dev environment and the web QA stack |
| **Phases covered** | 5 through 11 (Phases 0-3 were the original suite; Phase 4, real-production testing, remains on hold — see "Out of scope" below) |

## Coverage closed: before → after

The 2026-11-11 report's own gap analysis, closed phase by phase:

| Area | Before | After |
|---|---|---|
| Registration, Forgot Password, Google Sign-In failure path | Untested | **Phase 5** — `AuthCompletionTest.kt` |
| Change Password, Delete Account, Logout | Untested | **Phase 6** — `AccountSecurityTest.kt` |
| Settings: categories, theme, notifications, formatting | Untested | **Phase 7** — `SettingsPreferencesTest.kt` |
| Backup export, restore (merge and destructive wipe) | Untested | **Phase 8** — `BackupRestoreTest.kt` |
| Day Templates: capture, apply, edit, delete | Untested | **Phase 9** — `DayTemplatesTest.kt` |
| Multi-slot bulk actions: select, Mark Done, Category, Clear, Copy/Paste | Untested | **Phase 10** — `BulkSlotActionsTest.kt` |
| Notes/Markdown scratchpad: edit, Preview, Save, multi-sheet switching | Untested | **Phase 11** — `NotesScratchpadTest.kt` (add/delete custom sheet remains unautomated — see Finding 5) |

Alongside the functional flows, this closed every repository and domain object the 2026-11-11
report's underlying audit had flagged as having zero test coverage anywhere in the codebase —
`AuthRepository`, `CategoryRepository`, `TemplateRepository`, `BackupRepositoryImpl` — each now
exercised through the real UI by at least one of the phases above, not just unit-tested in
isolation by your own test suite.

The harness now has 14 independent `run-*-test.sh` scripts (one per phase/flow area) plus a new
`run-all-mobile-tests.sh` that chains all of them against a single AVD boot, re-seeding the three
time-sensitive fixtures fresh every run so staleness can't creep in between rounds.

## What each phase actually verified

- **Phase 5 (Auth completion)**: registering a new account on the "Register" tab logs straight in;
  Forgot Password's dialog submits and shows its success banner; Google Sign-In's graceful-failure
  path surfaces an error banner rather than crashing when no Google account is configured.
- **Phase 6 (Account & security)**: Change Password actually changes the credential server-side
  (confirmed by a real re-login with the new password, not just a UI success toast); Delete Account
  actually deletes the account server-side; both header and biometric-lock-screen Logout entry
  points work.
- **Phase 7 (Settings)**: all 4 theme palettes, all 4 notification-intelligence toggles plus the
  Active Hours Window presets, custom category create/delete, 12h/24h time formatting, the Timeline
  Window presets, and the Daily Points Goal selector — each verified against the real downstream
  effect (e.g. the time-format toggle checked against the Schedule grid's actual rendered labels,
  not just the Settings sheet's own state).
- **Phase 8 (Backup & restore)**: export produces the "Backup Export Ready" confirmation; restoring
  a known-good payload merges correctly alongside existing local data; the destructive
  wipe-then-restore path correctly removes pre-existing data while keeping the restored data.
- **Phase 9 (Day Templates)**: capturing today's schedule as a blueprint, applying a blueprint to a
  day with a slot already planned — confirming `ApplyTemplateUseCase`'s Least Priority Rule (fill
  only empty slots, never overwrite a planned one) holds through the real UI, not just your own
  isolated use-case unit test — editing a blueprint, and deleting a non-default one.
- **Phase 10 (Multi-slot bulk actions)**: entering selection mode, multi-select, Select All, bulk
  Mark Done and bulk Category change (each confirmed to only touch slots that actually have a
  task), bulk Clear, and single-slot Copy followed by pasting into a different empty slot.
- **Phase 11 (Notes/Markdown scratchpad)**: editing a note and toggling Preview, with a real check
  that Markdown rendering actually happened (the heading's `#` prefix genuinely disappears once
  rendered, not just that the raw text survived), the explicit Save button, and switching between
  note sheets confirmed to keep each sheet's own content genuinely distinct.

## Findings for your team

None of the five items below block anything or were introduced by this testing round — each was
found by exercising a code path no automated test (yours or QA's) had reached before. Listed in the
order discovered.

1. **Instant Demo Mode has no UI entry point.** `AuthViewModel.enterDemoMode()` and its full
   backing logic (local sandbox seeding, `isDemoMode` plumbing through every repository) are fully
   implemented, but nothing in `AuthScreen.kt` ever calls it — confirmed by a repo-wide search. Dead
   code from a real user's perspective today; no test can exercise a button that doesn't exist.

2. **The "Biometric App Lock" toggle in Settings doesn't enforce anything.** It's reachable and
   fully functional in isolation — it flips, persists, shows its own confirmation — but
   `MainActivity.kt`'s biometric re-entry screen is shown solely based on
   `BiometricHelper.isBiometricAvailable()` (device-level screen lock/biometric enrollment), never
   based on this persisted setting. A user who enables it expecting DayFlow to require
   re-authentication gets no enforcement at all.

3. **Only "General" among the 7 default categories is actually locked.** Of `CategoryItem.DEFAULTS`
   in `DomainModels.kt`, only "General" has `isSystem = true`; Work, Learning, Health, Household,
   Family, and Travel are ordinary, fully deletable categories despite being shipped defaults.
   Plausibly intentional (only one fallback category needs to always exist), but nothing in the
   Settings UI itself distinguishes "default" from "locked" for a user deciding whether a category
   is safe to delete — worth confirming is deliberate.

4. **"Select All" in multi-slot selection mode ignores the user's configured Timeline Window.**
   `ScheduleViewModel.selectAllCurrentDaySlots()` always calls
   `DateTimeUtils.generateDaySlotKeys(date)` with its default full-day (0, 23) bounds, regardless of
   whatever window `TokenManager`'s `timelineStartHourFlow`/`timelineEndHourFlow` currently hold.
   For an account using a narrowed window (e.g. the "Work (9-18)" preset), tapping "Select All"
   would silently select all 48 generated slots — well beyond the ~22 the user can actually see on
   screen at the time.

5. **A QA-tooling limitation, not an app bug**: the Notes screen's sheet-tab row (5 default sheets
   plus "+ Add Sheet") overflows a single screen width and needs horizontal scrolling to reach
   "Sprint Backlog", "Quick Scratchpad", or "Add Sheet". Every gesture-injection approach available
   to this harness from inside an instrumented test process — UiAutomator's own `.scroll()`/
   `.swipe()` APIs at several distances, content-anchored coordinates, and a shelled `input swipe`
   command — consistently failed to scroll that one row reliably, despite the identical gesture
   working perfectly when run manually, outside the test process. This means adding and deleting a
   custom note sheet is not covered by automation (everything else on that screen is). Not
   requesting any app change — flagging it in case it rings a bell for your own team's own test
   infrastructure, or in case a future UI change to that row (e.g. making it a `LazyRow`) happens to
   resolve it as a side effect.

## Out of scope (unchanged from the original plan)

- **Phase 4 — release-build, real production.** Still on hold pending an agreed-on production test
  account, per your own earlier call.
- **A literal JaCoCo line/branch coverage percentage.** Would require editing your own
  `build.gradle.kts` to enable coverage instrumentation, which this QA track's ground rules forbid
  QA from doing unilaterally. A one-line ask to your team (add the JaCoCo plugin) if a literal
  number is ever wanted — not something this plan delivers.
- **Google Sign-In's real success path and Instant Demo Mode itself.** The former needs live Google
  infrastructure this environment can't provide; the latter has no UI to test until Finding 1 above
  is addressed.

## A note on tonight's testing environment (not a project finding)

Phase 11's own regression re-check hit unusually heavy instability on this session's AVD/host, worth
recording for transparency but clearly separate from anything above — none of it reflects on your
code. In order: a genuine boot-timing race (`sys.boot_completed` reporting true before
`SystemUIService` had actually finished initializing, confirmed via logcat, which then triggered a
SystemUI ANR); a severe host-RAM shortage (free memory dropped to 516MB at one point) that
repeatedly destabilized the AVD until resolved; and several unrelated background-app crashes
(Google Play services, Android System Intelligence, Bluetooth) independent of anything this harness
does. Every regression script was ultimately reconfirmed clean once the environment settled —
`WidgetTest` needed 6 attempts across the instability before passing, everything else passed on the
first or second attempt.

## Method

Every phase followed the same cycle already established in the original 6-flow suite: research the
target screen/feature directly in the pinned dev checkout, write new instrumented
`@Test` methods (and any shared `TestSupport.kt` helpers a genuinely new interaction pattern
needed), write a matching `run-*-test.sh` script, then empirically validate — 3 consecutive clean
runs against a freshly booted AVD and a fresh backend seed where applicable, followed by a full
re-run of every prior phase's own tests to confirm no regressions, with your own dev environment
(prod stack, host port 443) confirmed unaffected after every single run, not just once at the end.
Every test registers its own disposable account; nothing in this track ever reuses or depends on
state from a previous run, and nothing in the pinned dev checkout was ever modified.

## Recommendation

No action required on your side to keep using the app — none of the five findings above are
regressions or urgent, and the plan's own explicit scope (debug build, isolated QA backend) is
unchanged. Findings 1-3 are worth a quick look whenever convenient, since each represents either
dead code or a user-facing expectation (category safety, biometric lock) that the UI doesn't
currently honor. Finding 4 is a small, cheap fix (pass the current timeline window into
`selectAllCurrentDaySlots()`) if you'd like it addressed. The mobile QA track itself is now at full
functional-flow coverage for every screen and major action in the app except the two explicitly
scoped exclusions above — `run-all-mobile-tests.sh` makes re-running the whole suite a single
command for any future round.
