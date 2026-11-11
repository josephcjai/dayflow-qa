# Mobile QA Architecture

Status: design document, no implementation yet. Companion to [`GROUND_RULES.md`](GROUND_RULES.md), [`NETWORK_ISOLATION.md`](NETWORK_ISOLATION.md), and [`TECHNICAL_PLAN.md`](TECHNICAL_PLAN.md).

## 1. Design goals

These are the same four goals the web QA architecture (`docs/ARCHITECTURE.md` at the repo root) was built around, carried over because they are still the right goals — only the mechanism changes:

1. **Zero shared infrastructure with the dev environment.** QA's emulator, QA's backend stack, QA's test runner — none of it touches anything the dev team runs or depends on.
2. **Black-box only.** QA tests the app as an installed artifact and a network boundary, never by reading or modifying app source, never by linking test code into the app's own build.
3. **Disposable, not staged.** A QA emulator (AVD) is created, used, and torn down per run (or per session), the same way the web suite's Docker containers are ephemeral. Nothing QA sets up is meant to persist as "the" environment anyone relies on.
4. **One-directional, minimal coupling to the dev repo.** QA pulls a pinned commit/tag from the dev repo to build from; it never pushes, never shares a mutable branch, never assumes dev's own dev-time state (running emulator, local servers, etc.).

## 2. What was actually delivered (correcting an earlier assumption)

Before this app was delivered, `docs/ARCHITECTURE.md` (web) carried a short forward-looking note (§5, "Accommodating future mobile UI testing") that assumed the mobile app would be built with **Flutter**, tested with **Maestro or Appium**, and reachable via a simple **hosts-file redirect** the way the web app is. That note has now been superseded — see the note left in its place — because none of those three assumptions match what was actually delivered. Reading the dev repo's own source directly (not its docs, which in places lag the code — e.g. `MOBILE_APP_ONBOARDING.md` still cites a `10.0.2.2:5000` URL the code no longer uses) establishes the following facts:

- **Platform**: Native Android. Kotlin, Jetpack Compose (Material 3), no Flutter/Dart anywhere in the tree.
- **Architecture**: Clean Architecture (Presentation / Domain / Data), Hilt for DI, Room for local persistence (offline-first — the local DB is the source of truth, synced via `WorkManager`), Retrofit + OkHttp + kotlinx.serialization for networking.
- **Build**: Gradle Kotlin DSL, `compileSdk`/`targetSdk` 35, `minSdk` 26, JVM 17, applicationId `com.dayflow.app`.
- **Already-declared (unused) test dependencies**: `androidx.test.ext:junit`, `androidx.test.espresso:espresso-core`, `androidx.compose.ui:ui-test-junit4`, `androidx.compose.ui:ui-test-manifest`, with `testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"` already wired into `app/build.gradle.kts`. No test source files exist in `androidTest/` yet — this is scaffolding the dev team left in place for whoever writes instrumented tests, but it was never used.
- **Network**: the debug build's base URL is a hardcoded literal, `https://10.0.2.2/api/`, with no hostname-sensing logic and no build variant that points anywhere else. This is the single biggest architectural problem for QA and is covered in full in `NETWORK_ISOLATION.md`.

### Why this changes the tooling recommendation

The old assumption (Maestro/Appium driving a Flutter app) was reasonable for a cross-platform app where the UI framework's own semantics tree is opaque to native tooling. It is the wrong choice here:

- The app **already ships** the Compose/Espresso test dependencies, declared by the dev team, unused. Choosing Maestro or Appium instead would mean ignoring tooling the project is already set up for and adding an entirely separate automation stack (a YAML-driven driver process, or a WebDriver-protocol server) on top of a native Android app that doesn't need one.
- **UI Automator / Espresso are Google's own first-party instrumentation frameworks** for Android, run in-process on the device via `adb shell am instrument`, with no extra agent, no extra app installed on the device beyond the test APK, and direct access to the Compose semantics tree (`SemanticsNodeInteraction`) rather than accessibility-tree scraping. For a project that is Android-only (no current iOS target, no cross-platform parity requirement), there is no advantage to a cross-platform automation layer, and real costs (slower, flakier, an extra moving part, no insight into Compose-specific state like animation completion).
- Maestro/Appium remain a reasonable fallback recommendation *if the project ever adds iOS or needs business-readable YAML flows for non-engineers to write tests*, but neither applies today.

**Decision: instrumented UI tests use AndroidX Test (UI Automator + Espresso, with Compose Testing APIs where cross-app constraints allow — see §4), not Maestro/Appium.**

## 3. System diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│  QA-owned Windows/CI host                                           │
│                                                                      │
│  ┌───────────────────────┐        ┌──────────────────────────────┐ │
│  │ .dev-checkout/DayFlow │ build  │ mobile/qa-harness (this repo) │ │
│  │ (pinned ref, read-    │──Gradle│  - instrumentation test APK   │ │
│  │  only, same mechanism │ assemble│ - targetPackage=com.dayflow. │ │
│  │  web QA already uses) │  Debug │   app (cross-app instrumen-   │ │
│  │                       │        │   tation, see §4)             │ │
│  └───────────────────────┘        │  - UiAutomator / Espresso /   │ │
│         │ produces                │    Compose Testing test code  │ │
│         │ app-debug.apk           └──────────────┬─────────────────┘ │
│         ▼                                        │ adb install (both APKs)
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │  QA-owned AVD ("dayflow-qa-avd", rootable Google APIs image) │    │
│  │                                                               │   │
│  │   com.dayflow.app (debug)  <──instrumented by──  qa test APK │    │
│  │         │ HTTPS to 10.0.2.2:443                               │   │
│  │         ▼ (guest-side iptables DNAT — see NETWORK_ISOLATION) │   │
│  │   redirected to 10.0.2.2:<QA port>                            │   │
│  └─────────────────────────────┬─────────────────────────────────┘  │
│                                 │ loopback only, never leaves host    │
│                                 ▼                                    │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │  QA-owned backend stack (its own docker-compose project,      │   │
│  │  entirely separate from dayflow-web-prod / dayflow-api-prod,  │   │
│  │  reuses the SAME API contract fixtures the web `api/` suite   │   │
│  │  already maintains — see §6)                                  │   │
│  └─────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────┘

   Dev's real environment (dayflow-web-prod on :443, dev's own emulator/
   device, any running dev server) is never touched, never shares a port,
   never shares a container, never shares a database.
```

## 4. A necessary refinement: cross-app instrumentation, not same-module Compose testing

This point deserves its own section because it resolves a real tension between two constraints that otherwise look like they conflict:

- **Ground Rule (carried over from web)**: QA never modifies or builds test code into the dev team's own module/source tree.
- **Natural tooling choice**: Jetpack Compose's `createAndroidComposeRule<MainActivity>()` is the idiomatic way to write Compose UI tests — but it requires the test to be compiled as part of the **same** app module/APK as the Activity under test (same `androidTest` source set, same Gradle module). That would mean QA's test code living inside `mobile/app/src/androidTest/`, inside the dev team's own checkout — a direct violation of the first constraint.

The resolution is the classic (and still fully supported) Android instrumentation model: a **separate test APK** that declares a `targetPackage` pointing at an **already-installed, independently-built** app APK, via `<instrumentation android:targetPackage="com.dayflow.app" .../>` in the test APK's own manifest. This is exactly how Android instrumentation testing worked before same-module `androidTest` source sets became the common convenience default — the mechanism never went away, and tools like UI Automator are explicitly designed around it (UI Automator's whole purpose is driving apps *other than* the one your test code ships in — e.g. testing how your app interacts with the system launcher, the notification shade, or another app).

**Decision, confirmed empirically in Phase 0 (2026-11-11):** `mobile/qa-harness` is its own, independent Gradle project (not a module added to the dev checkout), with one module (`:harness`) that has no UI of its own and depends only on `androidx.test` (JUnit4 runner, Espresso, UI Automator). It installs alongside the dev-built `app-debug.apk` on the same disposable AVD and drives it **entirely through UI Automator** (`UiDevice`, `By`, `Until`) — launching it via `PackageManager.getLaunchIntentForPackage("com.dayflow.app")` and asserting on it through the Accessibility/WindowManager layer, which by design operates across app boundaries. The harness self-instruments (its test APK targets itself, the normal default) — no `targetPackage` manifest override turned out to be necessary at all, which is simpler than the alternative originally described below. `adb shell am instrument -w com.dayflow.qa.harness.test/androidx.test.runner.AndroidJUnitRunner` runs QA's tests; a passing run was observed launching the real, unmodified dev APK and detecting it in the foreground.

One real fix was required and is worth knowing about: Android 11+ package-visibility rules mean `PackageManager.getPackageInfo`/`getLaunchIntentForPackage` for another app's package silently fail with `NameNotFoundException` unless the calling app's manifest declares a `<queries>` element naming that package. `harness/src/main/AndroidManifest.xml` declares `<queries><package android:name="com.dayflow.app" /></queries>` — scoped to exactly one package, not a `QUERY_ALL_PACKAGES` permission, with zero effect on `com.dayflow.app` itself.

This is the direct mobile analog of how the web suite already works: Playwright doesn't get compiled into the DayFlow web server, it drives an already-running, independently-built instance of it from the outside. The same black-box principle, applied with the native-Android-correct mechanism.

**Fallback, not currently needed:** if a future flow genuinely needs same-module-style Compose semantics-tree access that plain UI Automator can't express conveniently (UI Automator matches on resource-id/text/content-description, not Compose's richer semantics properties), the classic manifest `targetPackage` override (a separate test APK explicitly instrumenting another already-installed app by package name) remains available as a documented fallback — it just wasn't needed for the Phase 0 smoke test and shouldn't be reached for by default.

## 5. Build variants and what each means for testing

| Variant | Base URL | TLS | What this means for QA |
|---|---|---|---|
| `debug` | hardcoded `https://10.0.2.2/api/` | trust-all (`X509TrustManager` accepts anything, hostname verifier always returns true) | The variant QA builds and tests against for all functional/regression testing. Network redirection (see `NETWORK_ISOLATION.md`) targets this variant. The trust-all TLS behavior is actually convenient for QA (a self-signed cert on the QA backend needs no special installation) but is also worth flagging to the dev team as a latent security smell in its own right (a sideloaded debug APK in the wild would accept any MITM cert) — noted in `NETWORK_ISOLATION.md` §5, not actioned by QA. |
| `release` | real production, `https://dayflowlive.com/api` | normal certificate/hostname validation | Cannot be redirected the same way — it validates real certs against a real hostname. QA testing of the release variant is therefore scoped to **non-destructive, read-only smoke verification against the real production API** (login, read schedule, read habits — nothing that mutates data), mirroring exactly how the web QA engagement already treats production as "reference only, never a target for mutating tests." Full release-build functional coverage is achieved indirectly, with high confidence, because the release variant's only code difference from debug is the base URL and TLS trust config — everything else (UI, business logic, Room schema, WorkManager sync logic) is identical, and that shared code is what the debug-variant suite exercises exhaustively. |

## 6. Device / emulator matrix

`minSdk 26` (Android 8.0) to `targetSdk 35` (Android 15) is an 9-year OS span. Testing every intermediate API level is not a good use of QA time; the standard, reasoned approach is a small deliberately-chosen set:

- **One "golden" baseline AVD**: a recent, common API level (API 34 or 35, "Google APIs" — not "Google Play" — system image, x86_64, rootable). This is where the full regression suite runs every time, and where `adb root` + the iptables network-isolation technique (`NETWORK_ISOLATION.md`) is used.
- **A minSdk floor check AVD**: API 26, run periodically (not every cycle) specifically to catch `minSdk`-sensitive issues — missing permission-runtime-request handling, deprecated API usage that still compiles but behaves differently on old OS versions, resource/theme fallback issues.
- **Why not more**: Android's behavioral differences cluster around a handful of real OS-level changes (runtime permissions model, background execution limits, notification channels, scoped storage) rather than being evenly spread across every API level — picking the floor and the current target catches the two ends where risk actually concentrates, which is the same reasoning the web suite already applies when it tests against a small deliberately-chosen browser/viewport matrix rather than every possible combination.

A "Google APIs" (AOSP-based, no Play Store) system image is required, not "Google Play", because only the former ships a rootable, `adb root`-capable userdebug build — necessary for the guest-side iptables technique in `NETWORK_ISOLATION.md`. This has no effect on test fidelity for this app: DayFlow does not depend on Google Play Services for its core functionality tested here (Google Sign-In via Credential Manager is the one exception, and Credential Manager's Google ID provider does work on Google APIs images with a configured test account — to be validated in Phase 0).

## 7. Relationship to the web QA stack

The original insight in the old `docs/ARCHITECTURE.md` §5 — that mobile and web hit the *same backend contract*, so the backend-behavior half of mobile testing doesn't need to be reinvented — is still correct and still valuable, independent of the Flutter/native correction. Concretely:

- The QA-owned backend stack mobile tests run against should be built from the **same API contract fixtures and seed-data conventions** the web `api/` suite already maintains, not a second, independently-invented mock backend. This keeps one source of truth for "what does a valid DayFlow API response look like" across both QA tracks.
- It should **not** be the literal same running containers/ports as the web suite's stack — per Ground Rule 1 (zero shared infrastructure) and because the two suites must be runnable fully independently (a developer should be able to run mobile QA with the web QA stack torn down, and vice versa).
- Where contract tests overlap (e.g., "does `/api/schedule/week` return the right shape"), mobile QA should link to or reuse the web suite's contract definitions rather than re-deriving them, while still running its own independent instance of the backend.

## 8. Explicitly out of scope for now

- **iOS**: does not exist. Nothing in this document assumes an iOS target; if one is ever added, Maestro/Appium become the right re-evaluation point (see §2).
- **macOS desktop client**: listed as a future milestone in the dev team's own roadmap (`MOBILE_APP_ROADMAP.md`, Milestone 6), explicitly deferred, not addressed here. When it exists, it will need its own architecture document — it is likely to be a Compose Multiplatform or Kotlin Multiplatform target with a materially different testing story (desktop UI automation, not Android instrumentation).
- **Play Store release automation / store listing QA**: out of scope for this document; `GROUND_RULES.md` explicitly forbids QA from touching real signing keys or the Play Console.
