# Mobile Ground Rules — Access & Change Boundaries

This is the mobile-specific counterpart to the root [`docs/GROUND_RULES.md`](../../docs/GROUND_RULES.md), which governs web QA. Rules 1-4 below are the same operating contract, restated for the mobile context since "the dev codebase" now spans both a web repo and a mobile source tree, and "the dev environment" now includes an Android build/signing toolchain and (potentially) a developer's own emulator or physical device. Rules 5-8 are new, specific to what native Android testing makes possible and risky.

## 1. QA never modifies the dev codebase
Not `mobile/app/src/...`, not `mobile/app/build.gradle.kts`, not the dev team's own `androidTest`/`test` source sets, not CI, not signing config. All mobile QA test code, fixtures, CI config, and tooling live exclusively in `dayflow-qa/mobile/` — a separate Gradle project, never a module added to the dev checkout.

**Why this rule forces a specific architecture, not just a policy**: Jetpack Compose's most convenient testing API (`createAndroidComposeRule`) requires test code to be compiled into the *same* app module as the Activity under test. Following that convenience would mean writing QA test files inside the dev team's own `mobile/app/src/androidTest/`, which rule 1 forbids outright. The resolution — a fully separate QA Gradle project whose test APK cross-app-instruments the dev's already-built, unmodified APK via `targetPackage` — is explained in [`ARCHITECTURE.md`](ARCHITECTURE.md) §4. This is not a nice-to-have; it is the only approach that satisfies this rule while still using native Android tooling.

## 2. QA's access to `DayFlow` (including `mobile/`) is read-only
Clone/browse/view-history only — no push, no branch creation, no merge rights, exactly as for the web side. That access exists so testers can read the app's source to tell a test bug from an app bug, reference the dev team's own `docs/MOBILE_APP_ARCHITECTURE.md` / `MOBILE_APP_ONBOARDING.md` for business-rule questions (Golden Time-Lock Rule, slot-key format, category rules), and **build** the debug APK from a pinned checkout — building from source you can read is not the same as modifying it, and is the only way to obtain an APK to test without relying on an artifact the dev team would have to hand QA directly (which would be a push-based dependency, forbidden by rule 4).

## 3. Bugs are reported, never fixed by QA
Same as web: file against the `DayFlow` issue tracker with repro steps, expected vs. actual, and environment (device/AVD, API level, app build variant, commit). For mobile specifically, a repro must also state whether the issue reproduces for both the native cross-app instrumentation harness **and** manual interaction on the same AVD — a bug that only shows up under instrumentation first needs to be confirmed as a real app bug, not a harness artifact (see rule 6).

## 4. Minimal, one-directional coupling only
Same two dependencies as web, applied to the mobile source tree:
- a pinned commit/tag of `DayFlow` (the same `DAYFLOW_PINNED_REF` mechanism already used for web — a single pinned ref should cover both trees unless the dev team ever splits mobile into its own repo),
- the same versioned API contract under `contract/` that web QA already pins — mobile does not maintain a second, independently-invented copy of the contract (see [`ARCHITECTURE.md`](ARCHITECTURE.md) §7).

Never a live push-based dependency, and never a shared running instance — of the backend, of an emulator, or of a physical device — with anything a developer is using.

## 5. QA owns its own disposable AVD(s); never a developer's environment
All mobile testing runs on AVDs created, named, and torn down by QA's own tooling (e.g. `dayflow-qa-avd`), using QA-controlled `avdmanager`/`emulator` invocations. QA must never:
- install its test APK or the app-under-test onto a developer's own running emulator instance,
- install anything onto a physical device that isn't a QA-owned test device,
- assume a developer's emulator happens to be running and reachable.

**Why**: the entire premise of this QA track — "never disturb the dev environment" — depends on QA's Android environment having no overlap with the dev team's. A shared emulator would be exactly the kind of coupling rule 4 forbids, just at the device layer instead of the network layer.

## 6. The rootable/`adb root` AVD technique is confined to QA-owned emulators, never a physical device
[`NETWORK_ISOLATION.md`](NETWORK_ISOLATION.md) relies on `adb root` and guest-side `iptables` rules inside a "Google APIs" (non-Play) system image AVD. This technique:
- is applied **only** inside an AVD QA created for this purpose,
- is never attempted on a "Google Play" system image AVD (which can't be rooted anyway) or on a physical test device (rooting a physical device is a much higher-risk, harder-to-reverse action and is out of scope entirely),
- never modifies host-machine networking (no host-side `iptables`, no host hosts-file edits, no host port binding) — the redirect happens entirely inside the guest's own network namespace, which is why it cannot collide with the dev stack's host port 443 binding. See `NETWORK_ISOLATION.md` for the full reasoning.

## 7. QA never touches real release signing
Release-build testing (see [`ARCHITECTURE.md`](ARCHITECTURE.md) §5) uses a QA-owned, locally-generated debug/throwaway keystore only — never the dev team's real `key.properties`/release keystore, never anything uploaded to or downloaded from the Google Play Console. If `key.properties` is absent (the normal state for a read-only QA checkout, since it's gitignored in the dev repo), Gradle already falls back to the debug signing config for release builds, per `mobile/app/build.gradle.kts` — QA relies on this existing fallback rather than requesting or handling real signing credentials at all.

## 8. A harness bug is not an app bug — verify before filing
Cross-app instrumentation (rule 1) and guest-side network redirection (rule 6) are both QA-built mechanisms sitting between the test and the real app behavior. Before filing a finding, confirm the behavior also reproduces through the most direct available path (manual interaction on the same AVD, or a narrower single-request check) so that a harness quirk — a timing issue in `adb shell am instrument`, a redirect rule not yet applied — is never mistaken for, or reported as, a defect in the dev team's app.
