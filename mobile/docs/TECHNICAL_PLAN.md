# Mobile Technical Plan

Companion to [`ARCHITECTURE.md`](ARCHITECTURE.md) (the *what/where/why*) and [`NETWORK_ISOLATION.md`](NETWORK_ISOLATION.md) (the hardest single piece of §Phase 0) — this is the *build order* and *done criteria* for each phase. Mirrors the structure of the root [`docs/TECHNICAL_PLAN.md`](../../docs/TECHNICAL_PLAN.md), adapted for Android. **No phase below has been started — this document is the plan for a subsequent round, after these documents are reviewed.**

## Test pyramid for this track

Before phasing, it's worth being explicit about what layer each kind of mobile test belongs to, since "mobile testing" is often used loosely to mean several different things with very different costs and failure modes:

| Layer | Owner | What it covers | Where it runs |
|---|---|---|---|
| Unit tests (pure Kotlin/JVM) | Dev team (already exists per their own roadmap — domain-layer tests with zero Android framework dependency) | Business logic in isolation: slot-key parsing, Golden Time-Lock rule, week-key calculation | Dev's own CI/local, not QA's concern — QA reads these to avoid duplicating coverage, never rewrites them |
| Instrumented UI tests (cross-app, black-box) | **QA (this track)** | Real user flows through the real, compiled app: login, schedule grid interaction, habit logging, offline sync, widget, notifications | QA-owned AVD, via `mobile/qa-harness`'s own test APK (see `ARCHITECTURE.md` §4) |
| Contract tests | **QA (this track), reusing web's fixtures** | Does the app's actual network traffic match the published API contract | QA-owned backend stack, same contract source as web `api/` suite |
| Release-build smoke checks | **QA (this track)** | Read-only verification that a release-signed build actually talks to real production correctly | Against real `dayflowlive.com`, non-mutating only (see `NETWORK_ISOLATION.md` §6) |

QA owns the middle two layers and the release smoke layer. It does not duplicate dev's own unit tests, and it does not touch production with anything that writes.

## Phase 0 — Harness scaffold & network isolation proof-of-concept

**Status: complete and empirically validated (2026-11-11), not just designed.** Everything below was
actually built and run, not merely planned — see the validation log at the end of this section for
exactly what was executed and observed.

- `mobile/qa-harness/` exists as an independent Gradle project (own `settings.gradle.kts`, own
  `build.gradle.kts`, own version catalog) — **not** a module inside the dev checkout. Its one
  module (`:harness`) depends only on `androidx.test` (JUnit4 runner, Espresso, UI Automator).
- `scripts/build-dev-apk.sh` builds the dev's debug APK from the pinned, read-only checkout (the
  same `.dev-checkout/DayFlow` + pinned-ref mechanism web QA already uses — see root
  `docs/GROUND_RULES.md` rule 4): `./gradlew :app:assembleDebug` run from inside the read-only
  checkout, with the resulting `app-debug.apk` copied out to `qa-harness/artifacts/`. This is
  "building from source you can read," not "modifying the dev repo" — the only file written into
  the checkout is a gitignored, machine-local `local.properties` (SDK path), exactly as an IDE
  would write; no tracked file is touched.
- `scripts/avd-create.sh`, `scripts/avd-boot.sh`, `scripts/avd-teardown.sh` manage a QA-owned AVD
  (`dayflow_qa_avd`, `system-images;android-36;google_apis;x86_64` — API 36 rather than the
  34/35 guessed at in `ARCHITECTURE.md` §6, because that's the image actually available locally;
  the reasoning in §6 about why a small, deliberate API-level set beats exhaustive coverage still
  holds). Boots headless (`-no-window -gpu swiftshader_indirect`) — a windowed boot was tried
  first and got stuck indefinitely on `UpdateLayeredWindowIndirect` errors in this non-interactive
  environment, confirming headless is also the *correct* choice here, not just a CI nicety.
- `scripts/network-isolation-poc.sh` is the empirical validation of the `NETWORK_ISOLATION.md` §4
  design: `adb root` (confirmed `uid=0`), apply the guest-side `iptables` DNAT rule, start a
  QA-owned stub listener, and prove a raw request sent from *inside* the guest to `10.0.2.2:443`
  (the app's literal hardcoded target) is actually redirected to the stub — while the dev's real
  `dayflow-web-prod` container stays bound to host port 443 throughout and keeps answering
  normally. Rule is flushed at the end of the script.
- `scripts/run-smoke-test.sh` is the empirical validation of cross-app instrumentation: installs
  the dev's unmodified debug APK, the QA harness app, and its test APK side by side, then runs
  `com.dayflow.qa.harness.CrossAppLaunchSmokeTest` via `adb shell am instrument`. **This confirmed
  a simpler mechanism than `ARCHITECTURE.md` §4 first proposed**: plain UI Automator
  (`UiDevice`/`By`/`Until`), with the harness self-instrumenting (no `targetPackage` manifest
  override needed at all), was sufficient to launch and detect the dev's app. The one real fix
  required: Android 11+ package visibility blocks `PackageManager.getPackageInfo`/
  `getLaunchIntentForPackage` for another app unless a `<queries>` element names it — added to
  `harness/src/main/AndroidManifest.xml`, scoped to exactly one package, with no effect on
  `com.dayflow.app` itself.
- **Done when** (met): running `avd-boot.sh` → `network-isolation-poc.sh` (prints `PASS`) →
  `run-smoke-test.sh` (prints `OK (2 tests)`) → `avd-teardown.sh`, each as a standalone script
  invocation, succeeds end to end, while `docker ps` and a direct `curl` against the dev's real
  `dayflow-web-prod` on host port 443 are confirmed unaffected before, during, and after.

**Validation log (2026-11-11):**
1. `build-dev-apk.sh` equivalent (run manually first, then confirmed via the script): debug APK
   built successfully offline from cached Gradle/dependency state.
2. `dayflow_qa_avd` created — confirmed it sits alongside, and never touches, the pre-existing
   `Medium_Phone_API_36.0` and `Pixel_6` AVDs already on this machine.
3. Cold boot succeeded headless; `adb root` returned `uid=0(root)`.
4. `iptables -t nat` DNAT rule applied; a request from inside the guest to `10.0.2.2:443` returned
   the QA stub's response (`QA-STUB-LISTENER-OK`), not a connection failure — proving the redirect
   is real, not just plausible on paper.
5. Throughout, `docker ps` showed `dayflow-web-prod` continuously `Up`, and
   `curl https://localhost:443/` continuously returned `HTTP 200` — the dev environment was never
   disturbed.
6. Cross-app instrumentation smoke test: first run failed both assertions due to package
   visibility (fixed with `<queries>`); second run's launch assertion failed on a 15s timeout even
   though `dumpsys window` showed the app *had* become focused — cold start (Hilt/Room/KSP init,
   Compose JIT warmup, software-rendered emulator) was just slower than the arbitrary 15s guess;
   raised to 45s and reran from a true cold start (`am force-stop` first) — passed in ~20s.
7. Full scripted lifecycle (`avd-boot.sh` → `network-isolation-poc.sh` → `run-smoke-test.sh` →
   `avd-teardown.sh`) re-run end to end as standalone script invocations (not manual commands) to
   confirm the scripts themselves work, not just the hand-run commands that produced them. One bug
   found and fixed in `avd-teardown.sh`: its belt-and-suspenders PowerShell cleanup step matched
   processes by command-line substring, which included its *own* `powershell.exe` invocation (the
   AVD name was embedded in that same command line) — it would self-terminate mid-loop before
   reaching the actual leftover process. Fixed by excluding PowerShell's own `$PID` from the match.

## Phase 1 — QA backend stack & contract reuse

**Status: complete and empirically validated (2026-11-11).**

- `mobile/qa-harness/backend/docker-compose.mobile-qa.yml` stands up a QA-owned backend stack — its own Postgres, its own API container (built from the same pinned checkout + `Dockerfile.qa` the web stack already uses), and a TLS-terminating nginx reverse proxy (`nginx-mobile-tls`) with a throwaway self-signed cert (`generate-tls-cert.sh`). Run as its own `docker compose` project (`-p dayflow-mobile-qa`), confirmed to run alongside both the dev stack and the web QA stack with zero port or container-name collisions.
- `backend/seed-qa-data.mjs` registers a QA test user and seeds one schedule slot through the public API only (same black-box approach as `shared/testUser.ts`, same endpoint/payload shapes as `api/03-schedule.spec.ts` — not a second, independently-invented fixture convention), writing the result to `artifacts/seeded-user.json`.
- `scripts/backend-up.sh` / `backend-down.sh` manage the stack's lifecycle; `scripts/run-login-smoke-test.sh` points the Phase 0 guest-side iptables redirect at the real TLS proxy (instead of a stub listener) and runs a real on-device login against it.
- **Done when** (met): the installed debug APK, running on the QA AVD with the redirect pointed at the real backend, logs in with the seeded user and the schedule screen renders the seeded task — confirmed passing three consecutive runs — with the dev's real environment (`dayflow-web-prod` on host port 443) and the separate web-QA stack both confirmed unaffected throughout.

**Debugging story worth keeping** (the failure modes were real and instructive, not just scaffolding friction):

1. **First real failure: `javax.net.ssl.SSLException: Unable to parse TLS packet header`.** The redirect rule was confirmed present and correct; nginx's own logs showed a malformed/empty request logged at the same moment (once), then nothing at all (on a later attempt) — inconsistent symptoms pointing at something upstream of nginx, not nginx itself. A `tcpdump` capture on the guest (bounded packet count, run truly in the background — an `adb shell "cmd &"` string does not reliably background on this setup) caught the smoking gun: the "response" was an HTML error page from Python's `http.server`, with the real TLS ClientHello bytes visibly UTF-8-mangled inside a "Bad request syntax" message. **Root cause: the Phase 0 PoC's throwaway stub listener (`network-isolation-poc.sh`) was still bound to host port 8543** — its `kill "$STUB_PID"` cleanup never actually worked, for the same class of reason `avd-teardown.sh`'s PID-based cleanup didn't (a backgrounded process's PID captured in one shell invocation doesn't reliably map to anything killable from a later, separate invocation on this platform). Windows + Docker Desktop's WSL2 port-forwarding apparently tolerated a second raw process also binding `0.0.0.0:8543`, so connections were racing between the real nginx container and the dead-but-still-listening stub — explaining why the exact failure point varied between attempts. Fixed by killing the stray process and, more importantly, flagged as a standing operational risk: **anything that redirects a fixed port needs to verify nothing else already holds that port before trusting a script's own cleanup logic.** `-netfast` (an unverified, speculatively-added emulator flag) was suspected first and ruled out by removal — it wasn't the cause, but removing it was still the right call since it was never verified to do anything beneficial in the first place.
2. **Second failure, after the above was fixed: `By.text("Sign In")` matched two nodes** (the already-selected tab label and the actual submit button; both report `clickable=false` at the Compose TextView leaf UiAutomator sees), and the first match — the no-op tab — got clicked. Fixed by disambiguating on screen position (bottom-most match).
3. **Third failure: a system `POST_NOTIFICATIONS` permission dialog** (a different package, `com.google.android.permissioncontroller`, not `com.dayflow.app`) can appear on top of the schedule screen after login, and its timing relative to the login response isn't fixed — a single fixed-window check for it (e.g. "wait 5s, then stop checking") misses it if it appears later, after which nothing dismisses it and the real assertion times out looking at a blocked screen. Fixed with a polling loop that checks for either the expected content or the dialog across the whole wait budget. The same system dialog, appearing *instead of* the app's own window becoming focused, also breaks a *strict* "did the app launch" check that requires `com.dayflow.app` to own the focused window — worth remembering for any future test that might hit a system dialog immediately on launch (an already-authenticated run skips the auth screen and can hit the permission prompt almost immediately).
4. **Fourth fix, for repeatability rather than a failure per se**: an already-authenticated app (token persisted in `EncryptedSharedPreferences` across `force-stop`, not just a fresh install) skips the login screen entirely on a second run, defeating a test that specifically exercises login. `run-login-smoke-test.sh` now runs `adb shell pm clear com.dayflow.app` before every run — the per-test analog of the backend stack's own "disposable, not staged" principle.

Net effect: the whole chain — guest-side network redirect → real QA backend → real on-device login → seeded data rendering — now has three consecutive clean passes, and every failure along the way was a genuine, correctly-diagnosed issue (a stray leftover process, an ambiguous UI selector, dialog timing, stale app state), not a flaky retry masking something unresolved.

## Phase 2 — Core instrumented UI suite (priority — build first among UI flows)

Mirrors the web suite's own prioritization logic (auth and isolation first, since that's historically where real bugs cluster): per the dev team's own roadmap, Phases 3-5 of their build (auth/biometrics, the core schedule grid, habits/todos) are the features with the most user-facing surface area and the most complex interaction logic, so QA coverage should land there first, in this order:
1. **Auth & Demo Mode** — login, registration, Instant Demo Mode, Google Sign-In (Credential Manager) smoke path, biometric prompt dismissal/fallback behavior.
2. **Schedule grid & Golden Time-Lock Rule** — the single most business-critical rule in the app (per `MOBILE_APP_ARCHITECTURE.md`): editing a past slot must lock `plannedTask` while leaving `actualTask`/`actualDuration`/`status`/`notes`/`category` editable; editing a future slot must allow full edits. This is the mobile equivalent of why the web suite treats isolation tests as its highest-value file — get this wrong and the app's core value proposition breaks silently.
3. **Habits & Todos** — 1-tap logging, productivity score calculation, todo checklist toggling.
4. **Offline-first sync** — airplane-mode mutation queuing, `WorkManager` sync-on-reconnect, exponential backoff behavior. Requires the AVD's network to be toggled off/on mid-test (via `adb shell svc wifi/data`), which is itself guest-only and has no host-network effect.
- **Done when**: each flow above has at least one passing cross-app-instrumented test against the QA backend stack, and the Golden Time-Lock Rule specifically has both a "past slot" and "future slot" case, since that asymmetry is the whole point of the rule.

**All of Phase 2 is now complete and empirically validated (2026-11-11).** Item 1 (Auth) was
already substantially covered by Phase 1's `LoginAndSeededDataTest`, now refactored to share
helpers (`TestSupport.kt`) with every test that followed it. Item 2 (Golden Time-Lock Rule) is
covered by `GoldenTimeLockTest`; items 3 and 4 (Habits & Todos, offline-first sync) are covered
below. Registration, Instant Demo Mode, and the Google Sign-In/biometric smoke paths from item 1's
original scope are not yet covered and would be reasonable candidates for a future round, but
aren't blocking — login (the path every other test already depends on) is the part of item 1 that
mattered most to get solid first.

- `harness/.../TestSupport.kt` is a new shared object extracted once `LoginAndSeededDataTest` and
  the new `GoldenTimeLockTest` started needing the same fragile selector logic: `launchApp`,
  `submitLogin`, `pollUntilVisible` (handles the permission dialog **and**, now, scrolling a
  far-off-screen slot into view), `clickTextContains` (retries through staleness), and
  `findInputFieldBelowLabel` (locates an OutlinedTextField's input node by position, since Compose
  exposes no label-to-field association UiAutomator can query directly).
- `backend/seed-golden-time-lock.mjs` seeds a past slot and a future slot — both with a non-blank
  `plannedTask`, the exact precondition for the lock — through the public API only.
- `GoldenTimeLockTest` logs in, opens the past slot and asserts the "Baseline Plan Locked" banner
  is shown and the Planned Task field is disabled, then opens the future slot and asserts neither.
  Confirmed passing three consecutive runs.

**Debugging story:** the first design seeded fixed clock-time slots (00:00 "always past",
23:00 "almost always future" barring a run in the last hour of the day) for a clean,
date-independent past/future classification. This traded one small, well-understood timing risk
for a much bigger practical problem: the schedule screen auto-scrolls to "now" and its 48-slot
LazyColumn only composes items near the current scroll position, so a slot far from "now" needs
real, repeated scrolling just to exist in the accessibility tree at all — and that turned out to
be genuinely unreliable against this specific Compose list, through several layers of failure:

1. `By.scrollable(true)` correctly distinguishes the tall vertical slot list from the short
   horizontal day-selector row (pick the tallest match), but a first attempt using raw full-screen
   `swipe()` coordinates was too blunt — enough repeated swipes ended up interacting with
   something other than the slot list entirely (landed on an unrelated settings-looking screen).
   Switched to `UiObject2.scroll()`, which only acts within that specific node's own bounds.
2. `UiObject2.scroll()`'s own return value (whether it believes it can scroll further) was
   observed to report `false` after a single step, even though the list visibly had far more
   content in that direction — a mismatch between UiAutomator's classic View-based "did this
   scroll do anything" heuristic and Compose's semantics-based scrolling. Stopped trusting that
   signal; made a fixed, generous number of scroll attempts instead, checking after every one.
3. Finding a scrollable node at all intermittently failed even with a retry window, apparently
   because the screen can briefly be mid-transition (a `ProgressBar` was observed in the tree at
   exactly that point once) when the check runs.
4. After a scroll search found the target, clicking it intermittently threw
   `StaleObjectException` (the list was still settling — fling momentum, recomposition — between
   confirming presence and the click executing) or, worse, failed with "not found at all" (the
   same fling momentum carrying the target back out of the composed range). The real bug here:
   the first retry wrapper only caught `StaleObjectException` — "not found" fell straight through
   the one-shot `?: throw` with **no retry at all**, silently defeating the retry budget for
   exactly the failure mode it was meant to guard against. Fixed by catching broadly and adding
   `device.waitForIdle()` before each attempt.

Each of those fixes made the deep-scroll approach *more* reliable, but never fully reliable —
eventually the right fix was to stop needing deep scrolling at all: both slots are now chosen
*relative to "now"* (exactly one 30-minute step before and after "now"'s own slot, with "now"
itself rounded to its slot boundary first so the offsets are exact), landing within or very close
to the auto-scrolled viewport essentially every time. The scroll-and-search machinery in
`pollUntilVisible` stays in place as a fallback (and is exercised correctly when needed — confirmed
during this debugging), but is no longer load-bearing for this test. A real, independent bug was
also fixed along the way: both seed scripts computed "today" via `Date.toISOString()`, which is
UTC — IST is UTC+5:30, so any run between 00:00 and 05:29 local time would have silently seeded
the wrong calendar day relative to the device's own local-timezone `LocalDate.now()`. Fixed to use
local date components everywhere.

**Items 3 (Habits & Todos) and 4 (offline-first sync) status: complete and empirically validated
(2026-11-11).**

- `HabitsAndTodosTest` needs **no backend seeding at all** — a fresh user's quick-habit presets
  are hardcoded client-side defaults (`HabitsViewModel.DEFAULT_PRESETS`, e.g. "Deep Focus Block",
  +15 pts) and the todo list simply starts empty. It logs in, taps a default habit preset, and
  confirms both the points total (`"0 / 50 pts"` → `"15 / 50 pts"`) and the Logged Ledger update;
  then adds a todo, confirms the completion counter (`"0/0"` → `"0/1"`), toggles its checkbox, and
  confirms it becomes `"1/1"`. Confirmed passing three consecutive runs (re-seeding a fresh user
  each time, since logged habits/todos sync to the backend — reusing the same user on a second run
  would start from whatever the first run left there, not a genuine "fresh user" case).
- `OfflineSyncTest` toggles connectivity via `UiDevice.executeShellCommand("svc wifi/data
  disable")`, creates a todo while offline, watches the real `SyncStatus.OFFLINE` "Offline Mode"
  banner (`ScheduleTimelineScreen.kt`) appear, reconnects, and watches the banner clear. The
  Kotlin test only proves the *local* behavior looks right — `TodoRepository.createTodo` writes to
  Room unconditionally, offline or not, so the UI alone can't distinguish "saved locally" from
  "reached the server." The real check is `run-offline-sync-test.sh` querying the QA backend
  directly afterward for the todo the test created. Confirmed passing three consecutive runs.

**Debugging story:**

1. **The same permission-dialog timing gap bit two different tests, in two different phases of
   `pollUntilVisible`.** Phase 1 fixed it for the no-scroll phase (poll for either the target text
   or the dialog, across the whole budget); what hadn't been hit yet was the *scroll* phase, which
   had no dialog-handling at all. `LoginAndSeededDataTest` — passing reliably for two phases —
   failed here for the first time once a seeded slot's time happened to land far enough from "now"
   that the scroll phase activated while the dialog was still up, blocking everything including
   the scrollable-node search itself. Fixed by checking for and dismissing the dialog inside both
   the scrollable-node wait loop and each `scanDirection` step, not just the no-scroll phase.
2. **A real contract fact worth having on record**: `OfflineSyncTest`'s server-side verification
   needed the todo's actual wire field name, which is `text` (`TodoItemDto.title` maps via
   `@SerialName("text")`), not `title` — confirmed against `DtoModels.kt` before it could cause a
   false failure, the same way the web client already expects it.
3. **A long, mostly wrong detour chasing a timing problem that turned out to be a quoting bug.**
   `run-offline-sync-test.sh`'s server-side check reported `NOT_FOUND` no matter how long it
   waited — first 30s, then 80s, then a deliberately-tuned 30s *offline* wait plus 200s of
   verification patience, escalating each time a longer wait "almost" fixed it. Direct manual
   checks moments after each "failure" kept finding the todo already there, which should have been
   the tell. The real bug had nothing to do with timing: `node -e "..." EXPECT_TITLE="$TODO_TITLE"`
   puts the assignment *after* the command, which bash treats as a positional argument to the node
   script, not an environment variable — `process.env.EXPECT_TITLE` was silently `undefined` for
   every single attempt, so the comparison could never match regardless of how patiently it
   polled. The fix is one word of placement (`EXPECT_TITLE="$TODO_TITLE" node -e "..."`, assignment
   *before* the command). The timing investigation wasn't entirely wasted, though — logcat
   captured along the way genuinely showed the create request's own retry/resolution timing is
   variable (roughly 10-45s observed), which is why a modest poll (10 attempts × 3s) still belongs
   in the fixed version, just not the ever-growing one that was chasing the wrong cause.

## Phase 3 — Native integrations

- Glance home-screen widget: verify it renders the current slot and that its "Done" button mutation round-trips through the QA backend.
- Notification/alert scheduling (`SlotAlertReceiver`, `AlarmManager`): verify a scheduled alert fires at the expected time using `adb shell` time manipulation on the QA AVD, and that boot-completed rescheduling logic runs without requiring an actual device reboot (simulate via broadcasting `android.intent.action.BOOT_COMPLETED` to the AVD, which is safe precisely because it's QA's own disposable AVD, never a developer's).
- **Done when**: widget and notification flows are covered with the same black-box, cross-app approach as Phase 2, with no AVD-reboot or host-level dependency.

**Status: complete and empirically validated (2026-11-11), including the widget — a scoping
question going in was whether `AppWidgetHost` programmatic binding was worth the added complexity
versus deferring it; it was, and it worked.**

- `NotificationAndAlarmTest` drives `SlotAlertReceiver` via `adb shell am broadcast -a
  android.intent.action.BOOT_COMPLETED`, not by waiting for a real `AlarmManager`-scheduled alarm
  or manipulating the device clock as originally sketched above. `onReceive()` doesn't branch on
  which action it was called for — reschedule the next alarm, refresh the widget, then show the
  notification subject to suppression settings — so broadcasting the well-known, manifest-
  registered action directly exercises the exact same code a real boot or a real alarm firing
  would, deterministically, without the added flakiness risk of real clock manipulation for
  comparatively little extra confidence. Confirms (via `dumpsys alarm`) that a new alarm is
  scheduled and (via `device.openNotification()`) that the slot-transition notification appears.
  Confirmed passing three consecutive runs, no fixes needed beyond the dialog-timing one below.
- The widget **is** covered, via `WidgetHostActivity` — a new, minimal Activity added to the
  harness app that binds and hosts `DayFlowWidgetReceiver` programmatically with
  `AppWidgetHost`/`AppWidgetManager`, the same mechanism Android's own CTS widget tests use, rather
  than driving the real launcher (long-press home, open the widget picker, drag the widget onto a
  page — launcher UI varies by image/skin and isn't itself under test). Glance widgets compile
  down to ordinary RemoteViews, so this works identically for `DayFlowWidget` as it would for a
  classic `AppWidgetProvider`. `WidgetTest` logs in (so there's a real, synced Room row for the
  widget's own direct DAO query to read), binds and renders the widget, taps "Mark Done", and
  confirms the underlying slot's status updated. Confirmed passing three consecutive runs.

**Why the widget was worth implementing, not deferring:** the mechanism turned out to be concretely
available on this AVD (`adb shell appwidget grantbind --package <pkg> --user 0` — see the
debugging note below) and the additional code was one focused Activity, not a sprawling new
subsystem. Given that, actually binding and driving the real widget is far more informative than
a black-box test could get any other way — it exercises the literal `GlanceAppWidget` rendering
and `ActionCallback` code paths a real home-screen user would hit, which nothing else in this
suite touches at all.

**Debugging story:**

1. `adb shell cmd appwidget grantbind ...` (the form tried first, modeled on other `cmd <service>`
   shell commands used elsewhere in Android) returned "No shell command implementation." The
   correct form, found from the tool's own usage output, is `adb shell appwidget grantbind
   --package <PACKAGE> --user <USER_ID>` — no `cmd` prefix, since `appwidget` is its own shell
   command on this build, not dispatched through the generic `cmd` tool.
2. The example in that same usage text uses `--user current`, which hung indefinitely on this
   AVD's build (killed after a long wait, no error message) — `--user 0` (explicit numeric ID)
   works immediately. Documented directly in `WidgetHostActivity.kt`'s own comment so it's not
   silently reintroduced.
3. **The permission dialog's timing gap found another test it hadn't hit yet.**
   `NotificationAndAlarmTest` is the third test (after `LoginAndSeededDataTest` in Phase 1) to run
   into the POST_NOTIFICATIONS dialog appearing well outside a short fixed window — by this point
   `TestSupport.dismissNotificationPermissionIfPresent` and the dialog-check inside
   `clickTextContains`'s retry loop already existed and this test just needed to call them in the
   right place; no new fix was required, just confirmation the existing machinery covered it.
4. **The widget's initial createView() logs a benign "Resource ID #0x0" / "Error inflating
   AppWidget" warning** — a well-known, harmless default/loading-placeholder inflation step that
   happens before the real RemoteViews content arrives; it looks alarming in logcat but isn't the
   cause of anything. Worth recording so it isn't mistaken for a real bug in a future debugging
   session.
5. **The real finding: Glance applies widget updates through its own
   `androidx.glance.session.SessionWorker` (a WorkManager job), not synchronously, and the latency
   on top of that is both real and unpredictable** — `MarkDoneAction`'s own Room write and
   `syncManager.syncNow()` call are fast, but the widget's visual re-render lagged behind by
   wildly different amounts across runs: one run's logcat showed the `SessionWorker` only
   completing roughly 20 seconds after the tap (past an initial 15s wait); a later run showed no
   `SessionWorker` activity at all within a subsequent 45s window, even though the underlying data
   had — once again, correctly — changed. Chasing a reliable wait for Glance's own internal
   re-render turned out not to be the right problem to solve, the same lesson `OfflineSyncTest`
   already taught: the test's job is to confirm tapping "Mark Done" produces the correct outcome,
   not to pin down exactly when Glance's async rendering reflects it back on-screen. The fix was
   to verify the outcome through the reliable path instead — relaunching the real app and
   confirming the same Room row reads back as `"Done"` there, independent of the widget's own
   rendering latency.

## Phase 4 — Release-build smoke suite

- A small, deliberately narrow suite that builds the `release` variant (QA-owned throwaway keystore, per `GROUND_RULES.md` rule 7) and runs **read-only only** checks against real production: login with a QA-owned test account, fetch schedule/habits/todos, confirm no write-path test ever executes against this variant.
- **Done when**: the release-build smoke suite runs green against real `dayflowlive.com` with a QA test account, and a code review of the suite confirms there is no mutating call anywhere in it (this should be enforced structurally, e.g. by the suite only wiring in read-only repository methods, not just by convention).

## Phases 5-11 — Closing the functional coverage gap

Triggered by a direct question (2026-11-16): "do we have adequate QA coverage on the mobile app
code?" The honest answer was no. An audit of the app's 62 main Kotlin files against both the dev
team's own unit tests and this suite's instrumented tests found real gaps: 3 of 8 domain use cases
(`GetWeekScheduleUseCase`, `LogHabitUseCase`, `ToggleTodoUseCase`) and 5 of 7 repositories
(`AuthRepository`, `CategoryRepository`, `HabitRepository`, `TemplateRepository`,
`TodoRepository`) with zero test coverage anywhere; all 5 ViewModels with zero unit test coverage;
and entire screens — Registration, Forgot Password, all of Settings, Day Templates, multi-slot
bulk actions, the Notes/Markdown scratchpad — never opened by an automated test at all.

"Complete coverage" splits into two things with different owners: **functional coverage** (every
screen and major user action has at least one black-box test) is fully achievable by QA alone with
the existing toolchain, and is what Phases 5-11 below deliver. A literal line/branch coverage
*percentage* would require enabling JaCoCo on the dev team's own debug build — editing their
`build.gradle.kts`, which `GROUND_RULES.md` rule 1 forbids outright — so that stays an optional
future ask to the dev team, not something QA does unilaterally.

One finding surfaced during the audit, reported to the dev team rather than built as a test:
**Instant Demo Mode has no UI entry point.** `AuthViewModel.enterDemoMode()` and its full backing
logic (local sandbox seeding, `isDemoMode` plumbing through every repository) are implemented, but
nothing in `AuthScreen.kt` ever calls it — confirmed by a repo-wide search. Dead code from a real
user's perspective; no test can exercise a button that doesn't exist.

- **Phase 5 — Auth completion**: Registration, Forgot Password, Google Sign-In's graceful-failure
  path only (no live Google credential available in this environment, same category of limit as
  Phase 4's real-production dependency).
- **Phase 6 — Account & security**: Change Password, Delete Account (its own phase, not folded
  into Settings generally, because it's destructive — same reasoning the web QA track already
  applies to account deletion there), Logout (both entry points).
- **Phase 7 — Settings: categories, theme, notifications, formatting**: the lower-stakes bulk of
  `SettingsBottomSheet.kt` — custom category create/delete, all 4 themes, the 4
  notification-intelligence toggles, 12h/24h + timeline-window formatting, the daily points goal.
- **Phase 8 — Backup & restore**: its own phase, not folded into Phase 7, because "wipe existing
  data before restore" is explicitly destructive and deserves the same deliberate attention as
  Phase 6.
- **Phase 9 — Day Templates**: capture, apply (confirming the Least Priority Rule holds through
  the real UI, not just the dev team's own isolated use-case unit test), edit, delete a blueprint.
- **Phase 10 — Multi-slot bulk actions**: selection mode, bulk Done/Category/Clear, Copy/Paste —
  confirming the real UI wiring on top of logic `BulkSlotActionsTest`/`CopyPasteSlotActionsTest`
  already prove in isolation.
- **Phase 11 — Notes/Markdown scratchpad**: edit, Preview toggle, Save, multi-sheet management.

**Done when**: every flow listed above has at least one passing cross-app-instrumented test,
validated the same way every phase before it was — 3 consecutive clean runs against a fresh AVD
and fresh backend seed, full existing regression suite re-confirmed green before moving to the
next phase, dev environment and host port 443 confirmed unaffected after every single run.

**Status**: Phase 5 done (`AuthCompletionTest.kt`). Phase 6 done (`AccountSecurityTest.kt`) —
Change Password, Delete Account, and the main-header Logout pill each validated against real
re-login/deletion checks server-side, not just UI theater. A second finding surfaced here,
different in kind from Instant Demo Mode's dead code: the **"Biometric App Lock" toggle in
Settings is reachable and fully functional (flips, persists, shows its own confirmation) but
doesn't actually gate anything** — `MainActivity.kt`'s biometric re-entry screen is shown solely
based on `BiometricHelper.isBiometricAvailable()` (device-level screen lock/biometric enrollment),
never based on this persisted setting. A user can enable it expecting DayFlow to require
re-authentication and get no enforcement at all. The biometric-lock screen's own "Log Out" button
is out of scope for the same reason Google Sign-In's real success path is: reaching it needs a
device-level PIN/biometric this AVD doesn't have configured, independent of and unrelated to the
app's own toggle.

Phase 7 done (`SettingsPreferencesTest.kt`) — all 4 theme palettes, the 4 notification-intelligence
toggles plus the Active Hours Window presets, custom category create/delete, 12h/24h time
formatting, the Timeline Window presets, and the Daily Points Goal selector, each validated either
against the Settings sheet's own state or (where the setting's effect is only visible elsewhere)
against the real downstream screen — time format and timeline window against the Schedule grid's
actual rendered slot labels, the points goal against the Habits screen's own Daily Discipline Goal
card — the same "verify the real effect" rigor as Phase 6's re-login checks. A third finding
surfaced here: of the 7 pre-seeded default categories (`CategoryItem.DEFAULTS` in
`DomainModels.kt`), only **"General" is actually locked (`isSystem = true`)** — the other 6 (Work,
Learning, Health, Household, Family, Travel) are ordinary, fully deletable categories despite being
defaults, confirmed by proximity-based assertions (not a global count, since multiple identically
labeled "Delete"/"Protected" icons exist on screen at once) rather than guessed from the UI alone.
Not necessarily a bug — plausibly intentional, since only one fallback category needs to always
exist — but worth confirming with the dev team, since nothing in the Settings UI itself distinguishes
"default" from "locked" for a user deciding whether a category is safe to delete.

Also found and fixed during this phase, in `TestSupport.kt` (shared infrastructure, so every test
using it benefits): SettingsBottomSheet's `ModalBottomSheet` can be dismissed outright by scrolling
its content in the Direction.UP sense (a swipe-down gesture — the natural dismiss gesture for a
bottom sheet) even starting from a position with genuine content still above to reveal, confirmed
via a logged accessibility-tree dump showing the sheet gone (back to the Schedule screen) right
after a single such scan. `scrollUntilVisible` now defaults to scanning DOWN first and
`openSettingsAtTop()` (a new helper alongside `openSettings()`) opens the sheet without any
scrolling at all, so every Settings-sheet caller can reach any section by scrolling DOWN only — the
one direction empirically confirmed safe, even at a long distance (which separately needed a
smaller `scrollPercent` and a real settle wait, since a large-velocity swipe on this sheet's long
`verticalScroll` Column was observed to fling well past where a target was transiently detected,
before the content fully settled).

Phase 8 done (`BackupRestoreTest.kt`) — Export (confirming the "Backup Export Ready" confirmation
with its character-count message), restore from a known-good JSON payload merged alongside
existing local data, and the destructive wipe-then-restore path specifically, exercising
`BackupRepositoryImpl` (previously zero coverage, like every repository this plan has closed so
far). The restore payload is built directly in the test (matching `exportBackupJson`'s own schema)
and pushed onto the system clipboard rather than round-tripped through the app's own Export flow —
restore is a purely local Room operation (`restoreBackupJson` upserts straight into the DAOs, never
touching the network), so a fresh disposable account's empty local state is all that's needed, and
driving "Paste from Clipboard" exercises the identical `inspectBackupJson`/`restoreBackupJson` code
path a real pasted backup would. One distinct todo, created via the Todos tab's own add-todo UI, is
used as the "existing local data" the plan calls for seeding beforehand, confirming exactly what
does and doesn't survive each path: a non-wipe restore merges the restored todo alongside the
pre-existing one; wipe-then-restore removes the pre-existing todo entirely (confirmed via
`BackupRepositoryImpl.restoreBackupJson`: `wipeExisting` unconditionally clears every todo, habit,
slot, and note, regardless of whether the restored payload itself contains that data type) while
the restored todo survives.

The Export flow's own Android share chooser (`Intent.createChooser` on `ACTION_SEND`) turned out to
be the hard part, and is now shared infrastructure in `TestSupport.kt`
(`dismissShareChooserAndConfirmExportReady`) for the one test that exercises it directly. Two real,
logcat-confirmed failure modes were found and fixed in turn, not guessed: pressing Back on a fixed
timer wasted presses while the chooser's window had no focus yet to receive them (confirmed via
`InputDispatcher: ... no window has focus ... will wait for 5000ms`, and the chooser's own target
loading took several real seconds by itself); and even pacing those presses several seconds apart
wasn't safe, because Android can queue back-equivalent input against a frozen/busy process and
release several at once the instant it unfreezes — one run's accessibility dump showed the
foreground window was the device's Home launcher afterward, meaning a single intended dismissal had
cascaded straight through the chooser, through this confirmation dialog (whose own `Dialog`
component also closes on Back), through the Settings sheet, and out of the app entirely. The fix
sends **at most one** Back press, only once `UiDevice.currentPackageName` confirms focus has
actually left `com.dayflow.app` — never a retry loop — which proved stable across 3 consecutive
clean runs after two prior attempts (a 10s timeout, then a 30s timeout with 3s-spaced presses)
still intermittently failed the same way.

Phase 9 done (`DayTemplatesTest.kt`) — capture today's schedule as a blueprint, apply a blueprint
back to a day with one slot already planned (confirming `ApplyTemplateUseCase`'s Least Priority
Rule — fill only empty slots, strictly preserve anything already planned — actually holds through
the real UI, not just the dev team's own isolated use-case unit test), edit a blueprint (adding a
slot), and delete a non-default one, exercising `TemplateRepository` (previously zero coverage).
Every test stays anchored to the live "current" slot (the row showing "+ Log current task",
unique on screen at any moment) rather than a guessed clock time, for the Least Priority Rule test
specifically pairing that with whatever empty slot `EditDayTemplateDialog`'s own time picker
happens to default to for the second, "should get filled in" slot — since `pollUntilVisible` is
scroll-aware for the Schedule screen's own list, there was no need to compute or care which exact
time that lands on, only that the resulting task's own distinctive title text shows up.

`TaskEditorBottomSheet` and `ApplyTemplateBottomSheet` are both `ModalBottomSheet`s too, so every
scroll of their own content follows the same DOWN-first discipline Phase 7 established for the
Settings sheet (`scrollUntilVisible`'s default), and checks made while either is still open use
that instead of the generic `pollUntilVisible` (which always scans UP first and risks dismissing
them the same way).

Two real, logcat-confirmed bugs in the shared `findInputFieldBelowLabel` helper itself (not the
app) were found and fixed this phase — both only on fields using Compose's `label` parameter
(every field this harness had filled before used a separate heading `Text` + `placeholder`
instead, which doesn't have either problem): a field that starts **pre-filled** floats its label
onto the border from the very first render, which can push the field's own top bound above the
label's bottom and make the helper fall through silently to the next field down (confirmed when
`SaveDayTemplateDialog`'s "Blueprint Name" field's intended text ended up in "Description"
instead, worked around locally by picking that dialog's topmost `EditText` directly); a field that
starts **blank** can instead render its label as a child of the `EditText` node itself, failing
the same filter from the other direction and returning no match at all (confirmed via an
accessibility-tree dump on `EditDayTemplateDialog`'s "Task Title" field). The general-purpose fix,
now in `TestSupport.kt` as `findBlankInputField`, sidesteps both: pick the one `EditText` whose
own text is currently blank, when exactly one such field is expected on screen.

Phase 10 done (`BulkSlotActionsTest.kt`) — `ScheduleTimelineScreen`'s selection mode and
`ScheduleViewModel`'s bulk/copy/paste functions, previously exercised only by the dev team's own
use-case-level unit tests (`BulkSlotActionsTest.kt`/`CopyPasteSlotActionsTest.kt` under
`app/src/test`), now through the real UI end to end: entering selection mode via the explicit
"☑ Select" affordance (which auto-selects whichever slot already has a task, confirmed to be
`enterSelectionMode`'s own deterministic starting point), multi-select by tapping additional
slots, "Select All" selecting every one of the day's 48 generated slots, bulk Mark Done and bulk
Category (via `BulkCategoryPickerBottomSheet`) each confirmed to update only the slot that
actually has a task — not an empty slot swept into the same selection — bulk Clear removing both a
real task and an empty slot together, and single-slot Copy followed by the per-row "📥 Paste"
quick-action on a different empty slot (`pasteToSlot`, a distinct code path from the bulk
selection's own "Paste" button, `bulkPasteToSelectedSlots`).

A genuine test-design bug (not an app bug) surfaced while writing the bulk-clear test: filling
*two* separate task slots and assuming "☑ Select" would auto-select the one just filled by name
was wrong — `enterSelectionMode`'s firstKey always resolves to whichever filled slot is
chronologically *earliest* in the day, which could be either one depending on where the second
task happened to land relative to "now". Tapping that same task's text again then toggled it
*off* (dropping the selection to empty, which `toggleSlotSelection` treats as exiting selection
mode entirely), rather than adding a second slot as intended — surfacing as an inconsistent
"`<n> selected>` header not visible" failure. Fixed by not depending on which of two named tasks
gets auto-selected at all: the test now fills one real task plus selects one generic empty slot,
the same safe pattern already used for the Mark-Done/Category test.

One finding worth flagging to the dev team, confirmed by reading `ScheduleViewModel` and
`TokenManager` together rather than guessed: `selectAllCurrentDaySlots()` always calls
`DateTimeUtils.generateDaySlotKeys(date)` with its default `(0, 23)` bounds, while the rendered
timeline uses whatever window `TokenManager`'s `timelineStartHourFlow`/`timelineEndHourFlow`
currently hold. Those two happen to agree for every account in this phase's own tests (both
default to 0/23, 48 slots, for a brand-new account), so it isn't reproduced here — but for any
account that has narrowed its Timeline Window via Settings (e.g. the "Work (9-18)" preset, ~22
visible slots), "Select All" would still silently select all 48 generated slots, well beyond what
the user can actually see on screen.

Also fixed in `BulkSlotActionsTest.kt` itself (test-local, not shared `TestSupport.kt`, since
nothing else needed it this phase): `parseSelectedCount`'s one-shot read of the "`<n> selected`"
header text hit a `StaleObjectException` once, right after a tap that both toggles a slot's
selection and triggers that same header's own recomposition — the same class of race
`TestSupport.submitLogin` already retries around for its own repeatedly-recomposing target. Now
retries on that specific exception rather than failing outright.

This phase's own validation runs also surfaced two purely environmental issues, unrelated to any
test or app code, worth recording since they cost real debugging time before being ruled out:
sustained heavy load on the long-uptime AVD (observed `/proc/loadavg` climbing past 30, and once
all the way to 74) traced back to genuine host-RAM exhaustion with active swapping — not just a
transient spike — eventually tipping `system_server` into an outright crash
(`pm list packages` failing with "Can't find service: package"); and, separately, a wedged
`NotificationShade` window stuck holding input focus after the AVD had otherwise recovered, which
no amount of Back/Home key events could clear. A plain `adb reboot` (not a full AVD
teardown/recreate) resolved both within about two minutes each time. Three regression scripts
(`LoginAndSeededDataTest`, `GoldenTimeLockTest`, `WidgetTest`) also failed during this phase's own
regression pass for an unrelated, ordinary reason: their seed scripts
(`seed-qa-data.mjs`/`seed-golden-time-lock.mjs`/`seed-widget-test.mjs`) write slot times relative
to "now" at seeding time, and enough real wall-clock time had passed since they were last run
(across a new calendar week, in one case) that those slots no longer qualified as
today's/current/future relative to the live clock. Re-running each seed script immediately before
its corresponding test resolved all three; this is the same "stay anchored to now" principle
every self-registering test in this harness already follows, just at the seed-script level for
these three specific, non-self-registering fixtures.

Phase 11 done (`NotesScratchpadTest.kt`) — the "Notes" sub-tab of `TodosScreen.kt`
(`TodosViewModel`'s noteSheets/activeSheetId/activeContent state), previously never opened by any
automated test: editing a note and toggling Edit/Preview, with a real check that Markdown rendering
actually happened (the heading's `#` prefix genuinely disappears once rendered, not just that the
raw text survived — `MarkdownRenderer.kt` strips it), the explicit Save button, and switching
between note sheets confirmed to keep each sheet's own content genuinely distinct, both in-memory
(switching away and immediately back) and after a real save round-trip.

**Known gap**: adding and deleting a custom note sheet is *not* covered. The sheet tab row (5
default sheets + "+ Add Sheet") overflows a single screen width and needs horizontal scrolling to
reach "Sprint Backlog", "Quick Scratchpad", or "Add Sheet" — and every gesture-injection approach
tried from inside the instrumented test process against this specific `Modifier.horizontalScroll`
Row (`UiObject2.scroll()`, `UiDevice.swipe()` at several distances and with content-anchored start
coordinates, a shelled `input swipe` command with its output stream properly drained, and
`UiObject2.swipe()` on the row object itself) converged on the identical short-of-target scroll
position, despite two *manual* `adb shell input swipe` gestures — run outside the instrumented
process, verified by screenshot — reliably scrolling the same row all the way to reveal "+ Add
Sheet". This points at something about gesture injection from inside this specific instrumented
process on this one row, not a parameter-tuning problem — flagged as a dev/tooling finding rather
than a code bug. With the user's explicit sign-off, the test file stays entirely within the three
sheets already visible without scrolling (Weekly Journal, Daily Journal, Tech & Architecture),
sufficient to prove sheet-switching keeps content genuinely distinct; the add/delete-custom-sheet
flow itself remains unverified by automation.

Phase 11's own validation and regression pass hit unusually heavy AVD/host instability this
session, distinct from anything found in prior phases and worth recording as a session-specific
observation, not an app-code finding: a severe host-RAM crisis (free memory down to 516MB, worse
than Phase 10's own 976MB episode) that resurfaced repeatedly until the user freed host memory; a
genuine boot-timing race where `sys.boot_completed` reported true before `SystemUIService` had
actually finished initializing (confirmed via logcat: `ActivityManager: Timeout executing service
... SystemUIService, waited 25534ms`, followed by an ANR) — launching tests immediately after
`boot_completed` raced that still-initializing service and reliably triggered a SystemUI ANR that
then blocked every subsequent foreground transition for the rest of that run; and recurring,
unrelated background-app crashes (`com.google.android.gms.persistent`, `com.google.android.as`,
`com.google.android.bluetooth`) independent of anything this harness does. Each was resolved with
an `adb reboot` plus, for the boot-timing race specifically, actively polling
`dumpsys window | grep mCurrentFocus` for the launcher (not just `sys.boot_completed`) before
proceeding. All 13 pre-existing regression scripts (`run-smoke-test.sh` through
`run-bulk-slot-actions-test.sh`) were ultimately reconfirmed clean this pass, including
`WidgetTest`, which needed 6 attempts across this instability before passing.

## Phase 12 — CI / repeatability (evaluate after Phases 0-11 prove out manually)

Per the lesson already learned on the web side (`docs/TECHNICAL_PLAN.md` Phase 0 note: a prior CI workflow here failed 13/13 times for account/billing reasons unrelated to actual test content, and was removed rather than leave a misleading red X) — **do not** stand up mobile CI automation speculatively. Once Phases 0-11 are proven reliable when run by hand, evaluate whether a CI runner can actually host an Android emulator (nested virtualization support varies a lot by runner) before investing in automating it. If it can't, document the manual run procedure clearly and move on, the same way web QA did.

By the end of Phase 11 there will be roughly 13 separate `run-*-test.sh` scripts — re-running them
one at a time by hand (the way the most recent full-regression round did it) stops being practical
at that count, so a `scripts/run-all-mobile-tests.sh` chaining all of them against one AVD boot
(mirroring how `npm run test:api` already chains the web suite's batches) is added alongside this
phase, independent of whether CI itself ends up viable.

## Open questions resolved in Phase 0

- ~~Does cross-app instrumentation hit hard blockers requiring a `targetPackage` manifest
  override?~~ **Resolved: no.** Plain UI Automator, self-instrumenting (harness app instrumenting
  itself, driving the dev app only through `UiDevice`), was sufficient for launch-and-detect.
  `ARCHITECTURE.md` §4 is updated accordingly — the `targetPackage` override path documented there
  is now a fallback to reach for only if a future flow genuinely needs it, not the primary plan.
- ~~Does the guest-side `iptables` DNAT rule actually redirect real traffic, not just apply
  without erroring?~~ **Resolved: yes**, confirmed with a real request/response round trip, not
  just `iptables -L` showing the rule present.

## Open questions still to resolve in later phases

- Does Google Sign-In's Credential Manager / GoogleID flow work against a "Google APIs" (non-Play) system image with a QA-owned test Google account, or does it require "Google Play" images (which can't be rooted for the network redirect)? If it doesn't work on Google APIs images, auth testing may need a second, non-rooted AVD plus a different network-isolation approach scoped to just that one flow.
- Does asserting on specific Compose UI elements (not just "is the app foregrounded") hit friction without `testTag`/semantics properties on the dev app's composables? None are set today, so matching will likely have to rely on text/content-description — worth a low-effort recommendation to the dev team (same spirit as `NETWORK_ISOLATION.md` §7) once Phase 2 UI assertions are actually being written and the friction is concrete rather than hypothetical.
- Confirm the guest-side `iptables` DNAT rule survives app restarts within a single AVD session (expected to, since it's a kernel-level rule in the guest, not tied to any one process) and gets correctly cleared when the AVD is wiped — not yet exercised across an app restart, only across one request.
