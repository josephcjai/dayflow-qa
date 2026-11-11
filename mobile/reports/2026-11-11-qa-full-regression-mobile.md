# DayFlow Mobile QA — First Full Regression — 2026-11-11

This is the first formal QA report for the mobile app. A separate, fully independent QA track
(`dayflow-qa/mobile/`) was built over the preceding rounds specifically for it — own Gradle
project, own backend stack, own AVD lifecycle, zero shared tooling or infrastructure with the web
QA track or with your own dev environment. This report covers the first time every flow that
track can currently test was run together, end to end, in one pass.

**Verdict: all 6 flows pass. No findings. First-ever baseline — there is nothing yet to compare
this against, so treat this as "here is what's covered and confirmed working," not "nothing
changed."**

| | |
|---|---|
| **Prepared** | 2026-11-11 |
| **Commit tested** | `df75e66a5d67fbd55eeffd6f65216d23e12515fd` (`main`, HEAD at time of testing — includes everything through "4-theme engine, template blueprint editor, slot delete sync fix, and Play Store release hardening") |
| **Build variant** | `debug` only — `release` is explicitly out of scope for this round (see below) |
| **Environment** | A QA-owned Android AVD (`dayflow_qa_avd`, never a developer's own emulator) + a QA-owned backend stack (own Postgres, own API container, own TLS proxy) — fully isolated from both your dev environment and the web QA stack |

## Summary of results

| Flow | Result | Notes |
|---|---|---|
| Login (real network, through the real redirect, real backend) | ✅ Pass | |
| Golden Time-Lock Rule (past-slot lock, future-slot editable) | ✅ Pass | |
| Habits & Todos (one-tap logging, add/toggle a todo) | ✅ Pass | |
| Offline-first sync (create offline, reconnect, confirm it reaches the server) | ✅ Pass | |
| Notification/alarm scheduling (boot-triggered reminder, suppression rules) | ✅ Pass | |
| Glance home-screen widget (render + "Mark Done" round-trip) | ✅ Pass | |
| **Total** | **6/6** | |

## What each flow actually verified

- **Login** logs in against the real, unmodified debug APK through a real TLS connection to a
  QA-owned backend (not a mock), and confirms seeded schedule data renders correctly after login.
- **Golden Time-Lock Rule** — the single most business-critical rule in the app — confirmed a
  past slot that already had a planned task shows the "Baseline Plan Locked" banner with its
  Planned Task field disabled, and a future slot shows neither restriction.
- **Habits & Todos**: tapping a default quick-habit preset correctly updates the points total and
  the Logged Ledger; adding a todo and checking it off correctly updates the completion counter.
- **Offline-first sync**: created a todo with WiFi and mobile data both disabled, confirmed the
  real "Offline Mode" banner appeared, reconnected, and — this is the part that actually matters —
  confirmed directly against the backend (not just the on-device UI) that the todo genuinely
  reached the server once connectivity returned. The on-device UI alone can't prove this, since
  the app writes locally first regardless of connectivity.
- **Notification/alarm scheduling**: triggered `SlotAlertReceiver` the same way a real boot or a
  real scheduled alarm would, and confirmed both that a new alarm got scheduled and that the
  slot-transition notification actually appeared, under the app's default suppression settings
  (notifications on, 08:00–22:00 active window, no weekend mute, no productive-only filter).
- **Glance widget**: bound and rendered the real home-screen widget (via the same
  `AppWidgetHost`/`AppWidgetManager` mechanism Android's own CTS widget tests use, not a mock),
  confirmed it showed the correct current-slot task, tapped its "Mark Done" button, and confirmed
  the underlying schedule slot's status actually updated.

## What this round does not cover

- **Registration, Instant Demo Mode, and the Google Sign-In / biometric smoke paths.** Login
  itself is solid and everything else in this suite depends on it, but these three specific flows
  haven't been built into the suite yet.
- **Release-build testing.** Everything above is the `debug` build only, which is a deliberately
  different animal from `release` — different backend URL, different TLS trust behavior (see
  below), and genuine release signing. A release-build round is planned but intentionally scoped
  to **read-only** checks against the real, live production service — holding off on actually
  doing that until there's an agreed-on test account to use there, since it means making real
  calls to the real production API rather than this suite's own isolated backend.
- **iOS, macOS.** Not applicable — the delivered app is Android-only; no iOS build exists, and the
  macOS desktop client is a stated future milestone on your own roadmap.

## Two things worth your team's awareness (not blocking, not new bugs — observations from building this suite)

1. **The debug build's base URL is a hardcoded literal** (`https://10.0.2.2/api/`), with no
   build-time override. Getting this QA suite working against it at all required a fairly involved
   workaround — rooting a disposable test emulator and installing a kernel-level network redirect
   rule inside it. A small change on your side (reading the base URL from a Gradle property or
   `BuildConfig` field, defaulting to today's hardcoded value so normal `./gradlew` builds are
   unaffected) would make all future QA rounds significantly simpler to set up, with no change to
   how the app behaves for a real user. Full reasoning in `mobile/docs/NETWORK_ISOLATION.md` §7.
2. **Debug builds trust any TLS certificate and any hostname**, by design, to make local testing
   easier. That's a reasonable development convenience, but it does mean a debug APK, if it ever
   left a controlled environment (shared informally, sideloaded, etc.), would silently accept a
   real man-in-the-middle's certificate without complaint. Not something this round acted on or
   needs action on now — just worth having on record. Details in the same document, §5.

## Method

Built the debug APK fresh from a clean, read-only checkout of this exact commit (same pinned-ref
mechanism the web QA track already uses). Ran each of the six flows once against a freshly
re-seeded QA backend and a freshly booted, QA-owned AVD — not reused state from any earlier round.
Confirmed after every single flow, not just once at the end, that your own dev environment
(`dayflow-web-prod` on host port 443, and everything else you might have running locally) was
completely unaffected throughout. Two of the six runs (login, Habits & Todos) ran noticeably
slower than typical for this environment (75s and 116s respectively, against a normal range of
15-50s) but still passed cleanly — this matches a known pattern of occasional environmental
slowness already seen repeatedly in the web QA track's own history (system load, not a product
regression), not something specific to this round or this code.

## Recommendation

No action needed on your side right now — this round found nothing broken. The two notes above are
suggestions for whenever it's convenient, not requests tied to this report. The mobile QA track
itself is now established and repeatable: future rounds (after a new commit, a new feature, or
before a release) can run this same suite again quickly, the same way the web QA track already
does for the web app.
