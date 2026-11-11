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

- Create `mobile/qa-harness/` as an independent Gradle project (own `settings.gradle.kts`, own `build.gradle.kts`) — **not** a module inside the dev checkout. Declares `androidx.test` (JUnit4 runner, Espresso, UI Automator) as its only app-facing dependencies.
- Script to build the dev's debug APK from the pinned, read-only checkout (the same `.dev-checkout/DayFlow` + pinned-ref mechanism web QA already uses — see root `docs/GROUND_RULES.md` rule 4), i.e. `./gradlew :app:assembleDebug` run from inside the read-only checkout, with the resulting `app-debug.apk` copied out to a QA-owned build-artifacts location. This is "building from source you can read," not "modifying the dev repo" — nothing is written back into the checkout.
- QA-owned AVD creation/teardown script (`avdmanager create avd ... --package "system-images;android-35;google_apis;x86_64"`), analogous to the web suite's `docker-compose.test.yml` lifecycle scripts.
- First empirical validation of the `NETWORK_ISOLATION.md` §4 design: `adb root`, apply the guest-side `iptables` DNAT rule, confirm a request from the installed debug APK actually lands on a QA-owned listener on the redirected port, with zero changes to host networking and zero effect on the host's real port 443 (verify `dayflow-web-prod`, if running, is completely unaffected throughout).
- First empirical validation of cross-app instrumentation: a minimal QA test APK with `targetPackage="com.dayflow.app"`, installed alongside the dev's unmodified debug APK on the QA AVD, successfully launches `MainActivity` and asserts on *something* visible (even just "the welcome screen appeared") via `adb shell am instrument`.
- **Done when**: a single script spins up a fresh QA AVD, installs both APKs, redirects debug-build traffic to a QA-owned stub listener (not yet the real backend), runs one trivial instrumented assertion, and tears the AVD down — all while a `curl https://localhost/` against the dev's real `dayflow-web-prod` (if running) returns unaffected, confirming no disturbance occurred.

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

## Open questions to resolve empirically in Phase 0 (flagged honestly, not assumed away)

- Does Google Sign-In's Credential Manager / GoogleID flow work against a "Google APIs" (non-Play) system image with a QA-owned test Google account, or does it require "Google Play" images (which can't be rooted for the network redirect)? If it doesn't work on Google APIs images, auth testing may need a second, non-rooted AVD plus a different network-isolation approach scoped to just that one flow.
- Does cross-app instrumentation (§`ARCHITECTURE.md` §4) hit any hard blockers with Compose's semantics tree access that Espresso/UI Automator's `UiObject2`-based fallback can't work around cleanly? If so, document the specific flows affected and the workaround cost.
- Confirm empirically that the guest-side `iptables` DNAT rule survives app restarts within a single AVD session (it should, since it's a kernel-level rule in the guest, not tied to any one process) and gets correctly cleared when the AVD is wiped.
