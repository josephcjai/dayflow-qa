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

- Stand up a QA-owned backend/reverse-proxy stack (own `docker-compose` project under `mobile/qa-harness/` or a shared `backend/` used by both this redirect and future suites), listening on the QA-chosen port from Phase 0, serving the same contract fixtures the web `api/` suite already uses (see `ARCHITECTURE.md` §7) — not a second, independently-invented mock.
- Point the Phase 0 redirect at this real stack instead of the stub listener.
- **Done when**: the installed debug APK, running on the QA AVD with the redirect active, successfully completes a login against the QA-owned backend and the schedule grid renders QA-seeded data — with the dev's real environment still provably untouched.

## Phase 2 — Core instrumented UI suite (priority — build first among UI flows)

Mirrors the web suite's own prioritization logic (auth and isolation first, since that's historically where real bugs cluster): per the dev team's own roadmap, Phases 3-5 of their build (auth/biometrics, the core schedule grid, habits/todos) are the features with the most user-facing surface area and the most complex interaction logic, so QA coverage should land there first, in this order:
1. **Auth & Demo Mode** — login, registration, Instant Demo Mode, Google Sign-In (Credential Manager) smoke path, biometric prompt dismissal/fallback behavior.
2. **Schedule grid & Golden Time-Lock Rule** — the single most business-critical rule in the app (per `MOBILE_APP_ARCHITECTURE.md`): editing a past slot must lock `plannedTask` while leaving `actualTask`/`actualDuration`/`status`/`notes`/`category` editable; editing a future slot must allow full edits. This is the mobile equivalent of why the web suite treats isolation tests as its highest-value file — get this wrong and the app's core value proposition breaks silently.
3. **Habits & Todos** — 1-tap logging, productivity score calculation, todo checklist toggling.
4. **Offline-first sync** — airplane-mode mutation queuing, `WorkManager` sync-on-reconnect, exponential backoff behavior. Requires the AVD's network to be toggled off/on mid-test (via `adb shell svc wifi/data`), which is itself guest-only and has no host-network effect.
- **Done when**: each flow above has at least one passing cross-app-instrumented test against the QA backend stack, and the Golden Time-Lock Rule specifically has both a "past slot" and "future slot" case, since that asymmetry is the whole point of the rule.

## Phase 3 — Native integrations

- Glance home-screen widget: verify it renders the current slot and that its "Done" button mutation round-trips through the QA backend.
- Notification/alert scheduling (`SlotAlertReceiver`, `AlarmManager`): verify a scheduled alert fires at the expected time using `adb shell` time manipulation on the QA AVD, and that boot-completed rescheduling logic runs without requiring an actual device reboot (simulate via broadcasting `android.intent.action.BOOT_COMPLETED` to the AVD, which is safe precisely because it's QA's own disposable AVD, never a developer's).
- **Done when**: widget and notification flows are covered with the same black-box, cross-app approach as Phase 2, with no AVD-reboot or host-level dependency.

## Phase 4 — Release-build smoke suite

- A small, deliberately narrow suite that builds the `release` variant (QA-owned throwaway keystore, per `GROUND_RULES.md` rule 7) and runs **read-only only** checks against real production: login with a QA-owned test account, fetch schedule/habits/todos, confirm no write-path test ever executes against this variant.
- **Done when**: the release-build smoke suite runs green against real `dayflowlive.com` with a QA test account, and a code review of the suite confirms there is no mutating call anywhere in it (this should be enforced structurally, e.g. by the suite only wiring in read-only repository methods, not just by convention).

## Phase 5 — CI / repeatability (evaluate after Phase 0-4 prove out manually)

Per the lesson already learned on the web side (`docs/TECHNICAL_PLAN.md` Phase 0 note: a prior CI workflow here failed 13/13 times for account/billing reasons unrelated to actual test content, and was removed rather than leave a misleading red X) — **do not** stand up mobile CI automation speculatively. Once Phases 0-4 are proven reliable when run by hand, evaluate whether a CI runner can actually host an Android emulator (nested virtualization support varies a lot by runner) before investing in automating it. If it can't, document the manual run procedure clearly and move on, the same way web QA did.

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
