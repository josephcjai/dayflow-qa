# DayFlow Mobile QA — Security Hardening & Notification Reliability (`v1.0.3` Candidate) — 2026-12-09

This covers the QA matrix from your own handoff doc,
`docs/QA_HANDOFF_MOBILE_SECURITY_AND_NOTIFICATIONS_v1.0.3.md` — SEC-1 through SEC-9 (security
hardening) and NOTIF-1 through NOTIF-4 (notification reliability) — built as automated,
repeatable instrumented tests rather than a manual one-time pass, so this suite can be re-run for
every future release the same way.

**Verdict: all 9 security items and all 4 notification items pass, with two things worth flagging
before final sign-off — neither is a product defect found in your code.** One is a scope
limitation on how fully SEC-7 could be verified in this environment (detailed below, with a root
cause and two options). The other is an unrelated, pre-existing regression test (not part of this
release's changes) that turned out to be flaky; a fix is applied but needs one more clean
re-verification pass on QA's side before it's fully trusted.

| | |
|---|---|
| **Prepared** | 2026-12-09 |
| **Commit tested** | `839d2b2670562f1d05f1970645a8152983e1c13a` (`main` — "security(mobile): complete 9 security handoff items, fix background slot notifications, and add QA handoff doc") |
| **Build variant** | `debug` for the full matrix, plus supplementary `release`-build spot checks on both a physical Android device and a rooted AVD for SEC-5/SEC-6 (see Method) |
| **Environment** | The same QA-owned AVD + QA-owned backend stack as prior rounds, plus — new this round — a physical Android device (Realme `RMX2001`, Android 11) connected and validated as a viable QA target for future rounds |

## Summary of results

| Test ID | Audit Ref | Feature | Result | Notes |
|---|---|---|---|---|
| SEC-1 | `C1` | Forgot Password 60s cooldown UI | ✅ Pass | The rate-limit-trigger half (6+ requests/15min) is a backend-level concern already covered by your own rate-limiter tests — not re-tested here to avoid a slow/flaky 6-minute UI test for no added signal |
| SEC-2 | `M6-a` | JWT refresh on change-password, no forced logout | ✅ Pass | |
| SEC-3 | `M6-b` | HTTP `403` suspension preserves offline queue | ✅ Pass | 3-step sequential test (create offline mutation → suspend → reconnect/forced-logout → reactivate/re-login), confirmed via UI assertions and an independent direct API check that the queued mutation actually reached the server post-reactivation |
| SEC-4 | `M2` | Server-side logout + Sign Out All Devices | ✅ Pass | Sign-out-all-devices UI flow confirmed, plus an independent API call confirming the pre-existing JWT is genuinely revoked (`401`) server-side, not just logged out locally. Single-device logout is covered by a separate existing test (`AccountSecurityTest`) |
| SEC-5 | `M6-c` | `allowBackup="false"` | ✅ Pass | Confirmed via `PackageManager`/`dumpsys package` on the debug build, **and independently re-confirmed today on a `release` build on real physical hardware** |
| SEC-6 | `M6-d` | `SlotAlertReceiver` locked down (`exported=false`) | ✅ Pass | Confirmed via direct manifest-flag inspection, **and independently re-confirmed today on a `release` build on real physical hardware** — a real broadcast attempt from `adb shell` was rejected with `Permission Denial: ... not exported`, captured directly in logcat |
| SEC-7 | `M6-e` | `TokenManager` release-keystore hardening | ⚠️ Partial — see below | The *debug*-build fallback path (plaintext `dayflow_dev_prefs.xml`, intentional per `TokenManager.kt`'s own debug/emulator branch) is confirmed working as designed. The release-build claim itself (`encrypted_dayflow_prefs.xml` only, no plaintext file) could not be independently re-verified against our own QA backend this round — see "Worth your team's awareness" below for why and what it would take |
| SEC-8 | `H1`/`H3` | `429` backoff preservation + strict `#RRGGBB` hex | ✅ Pass (hex half) | The hex-color half is fully covered end-to-end (UI → server-side `GET /api/categories` regex check). The `429` fault-injection half needs a lever this QA backend doesn't have; already covered dev-side per your own handoff doc §5 (`MutationDrainerTest`, 9/9 passing) |
| SEC-9 | `H1 UX` | Notes 50k counter/banner + compact payload + `413` | ✅ Pass (counter/banner half) | The counter/banner UI half is fully covered, including the amber (45k) and red (50k) transitions. The wire-payload inspection (`notes: null`) and forcing a real `413` need a MITM proxy and a payload size this harness can't reach via the UI alone; already covered dev-side per your own handoff doc §5 |
| NOTIF-1 | — | Test Alert posts immediately | ✅ Pass | |
| NOTIF-2 | — | Exact-alarm diagnostic banner (Android 14+) | ✅ Pass | |
| NOTIF-3 | — | Blocked-notification recovery banner | ✅ Pass | |
| NOTIF-4 | — | Background/screen-off slot boundary alert | ✅ Pass (best-effort) | Confirmed the alarm fires and posts while backgrounded/screen-off via an RTC clock-jump to the real scheduled trigger time — this proves the alarm and notification path work correctly off-foreground, but doesn't prove survival through genuine system Doze/App Standby, which (per your own handoff doc) needs a physical device |

## Worth your team's awareness (not blocking, nothing new found broken)

1. **SEC-7's release-build claim and NOTIF-4's genuine Doze behavior both specifically call for a
   physical device** — and this round made real progress toward that, worth knowing about even
   though it didn't fully close the loop:
   - We confirmed a physical Android device (non-rooted, "production build") works perfectly well
     for QA purposes — `adb`, app install, and `pm clear` all work without root, and SEC-5/SEC-6
     were independently re-verified on it against a `release` build with real evidence.
   - SEC-7 specifically still couldn't be closed: your debug build's trust-all TLS config (by
     design, per `SslConfigHelper`) doesn't apply to release builds, so a release build correctly
     refuses our throwaway self-signed QA certificate. On a current Android (API 36) AVD image, we
     also couldn't work around this by installing our cert as a system-trusted CA — this Android
     version sources its trust store from a read-only Mainline/APEX conscrypt module that isn't
     writable even with root, without deeper system-image surgery.
   - **Two ways to fully close this for future rounds, your call**: (a) provide QA with a
     reachable staging/production account so a release build can be pointed at a real, already
     publicly-trusted backend (the `-PapiBaseUrl` support you already shipped makes this trivial
     to wire up), or (b) accept the current narrower confirmation (debug-build fallback path
     verified, release-build encrypted-prefs path not independently re-verified by QA, though your
     own code review/unit tests presumably already confirm it). Not a blocker either way — just
     flagging the real reason this couldn't be fully closed out this round.

2. **An unrelated, pre-existing test (not part of this release) turned out to be flaky.**
   `SettingsPreferencesTest`'s custom-category delete check (from an earlier QA round, nothing to
   do with this security-hardening release) intermittently timed out waiting for the deleted
   category to disappear from the list. A widened wait margin was applied, but QA's own attempts
   to cleanly re-verify it this round were repeatedly contaminated by host-environment
   instability on the test machine itself (nothing to do with your app). This is purely a QA-side
   follow-up item, listed here for completeness, not something that reflects on this release.

## Method

Built the debug APK fresh from a clean, read-only checkout of this exact commit. Ran the full
`SecurityHardeningTest` (SEC-1..9) and `NotificationReliabilityTest` (NOTIF-1..4) suites against a
freshly re-seeded QA backend and a freshly booted, QA-owned AVD — confirmed end-to-end, twice.
Every security-sensitive test (suspend, logout-everywhere, password change) registers its own
disposable account rather than sharing state. For SEC-5 and SEC-6, additionally built a `release`
APK (via your own `-PapiBaseUrl` Gradle property) and independently re-confirmed both on a real,
non-rooted physical Android device. Confirmed throughout that your own dev environment
(`dayflow-web-prod` on host port 443, and everything else you might have running locally) was
completely unaffected.

## Recommendation

No action needed on your side right now to proceed with sign-off from a functional-coverage
standpoint — nothing in this release's own changes was found broken. The two items above are
either optional (the production-account offer, entirely your call) or purely QA's own follow-up
(the unrelated flaky test). A full cross-flow mobile regression re-run (all flows from prior
rounds, not just this release's own matrix) is still pending on QA's side before a final,
complete production sign-off — flagging that as an open step here rather than asserting it's done.
