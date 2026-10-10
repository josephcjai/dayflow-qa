# DayFlow QA — New Feature: Notification Active Hours, Quiet Hours, Weekend Mute, Productive Filter — 2026-10-10

One new commit landed on `main` since the last pin (`17f3ca4`): `d2554d5` ("feat(notifications): add
active hours window, quiet hours, weekend mute, and productive task filter"). This round does complete
functional and regression testing of the new feature and assesses production readiness.

**Verdict: no defects found. The feature works correctly in every path tested — recommend promotion.**
New test coverage was written before grading the feature, per the standing rule that new functionality
gets tests before it gets graded.

| | |
|---|---|
| **Prepared** | 2026-10-10 |
| **Commit tested** | `d2554d5a976bad1a3ccb29b8068ba4f7343aad81` (`main`, the latest dev code) |
| **Previous pin** | `17f3ca4d65f587ffa36ee9011a1cec76deeac1f8` |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 316 checks passing** (176 API + 140 E2E across 12 batches), run twice with identical
results and zero flakiness. **Production-mode suite: 14/14.** Contract and schema checks clean (this
feature adds no server route, so `contract/API_CONTRACT.md` needed no refresh). `npm audit` on the
server image: 0 vulnerabilities. Cache-busting `?v=2.9.29` applied consistently to all 43 references
across `index.html` and every `src/js/*.js` import, none stale.

| # | Item | Severity | Verdict |
|---|---|---|---|
| — | Customizable notification active-hours window + 4 quick presets | — | ✅ Works |
| — | Quiet Hours mode (Full Silence vs. Sound Muted Only) | — | ✅ Works, distinct code paths both verified |
| — | Weekend Silence toggle | — | ✅ Works, correct precedence over the productive filter |
| — | Productive-Only task alert filter | — | ✅ Works |
| — | Header bell icon moon indicator during quiet hours / weekend mute | — | ✅ Works |
| — | All 5 new settings persist correctly (localStorage) | — | ✅ Works |
| — | Overnight active-hours window (start hour > end hour) | — | ✅ Works — only reachable by manual hour selection, no preset produces it |

## What this feature is, and what that means for test scope

This is an entirely **client-side, localStorage-only** feature. `USER_SETTINGS` (in `src/js/settings.js`)
has no server-side counterpart at all — there is no `/api/settings` route, and the commit touches no
server code. That means none of the outage/pending-save-queue concerns that applied to categories,
day templates, or schedule slots (Findings 41/44/46) are relevant here: there is nothing to sync, so
nothing to lose in an outage. This narrowed what needed testing to: the suppression logic itself, the
settings UI that configures it, and the bell icon / actual alert dispatch that reads it.

## Suppression logic — verified directly, for every case

`getNotificationSuppressionState()` and `isQuietHoursActive()` (`src/js/notifications.js`) both take the
"current time" as an explicit, optional parameter — written that way specifically to make them testable
without depending on real wall-clock time. Called directly via a live `import()` of the already-running
module inside the page (resolving to the exact same module instance the app itself uses, so it reflects
whatever was last saved through the real Settings UI), every case was verified:

| Case | Result |
|---|---|
| Weekday daytime hour inside the default 8AM–10PM window | Not suppressed |
| Weekday night hour outside the window, default "Full Silence" mode | Suppressed, `soundOnly: false` |
| Same night hour, "Sound Muted Only" mode | Suppressed, `soundOnly: true` |
| Manually-configured overnight window (e.g. 10PM–6AM) — inside it | Not suppressed |
| Same overnight window — outside it | Suppressed |
| Active-hours window disabled entirely | Never suppressed by hour, any time |
| Weekend Silence on, Saturday, during active hours, **productive task** | Suppressed, `reason: 'weekend'` — correctly overrides the productive filter |
| Weekend Silence on, but a weekday | Not suppressed |
| Weekend Silence off, on a weekend | Not suppressed |
| Productive-Only filter on, non-productive task, active hours | Suppressed, `reason: 'non_productive'` |
| Productive-Only filter on, productive task, active hours | Not suppressed |
| Productive-Only filter on, **no slot context** (e.g. the bell icon's own check) | Not suppressed — the filter only applies when there's an actual task to judge |

**The overnight window is worth calling out specifically.** None of the 4 built-in quick presets (8–22,
9–18, 7–23, 0–24) ever produce a start hour greater than the end hour — that shape only exists if a user
manually picks, say, 10 PM and 6 AM independently via the two hour dropdowns. It's a distinct branch in
the suppression function (`startHour <= endHour` vs. the overnight `||` branch) that would have gone
completely untested by only exercising the presets. Verified both directions of it live.

## Real alert-dispatch path — not just the helper function

`checkScheduleAlerts()` is exported specifically to allow direct testing. A schedule slot was injected
into `STATE.scheduleData` for "right now" (under a controlled clock) and the function called directly, to
confirm the settings actually gate the real toast, not just the pure suppression helper in isolation:

- **Weekend Silence on, Saturday, a slot starting at this exact moment:** zero toasts appear.
- **Same slot, same moment, Weekend Silence off:** the toast appears, containing the task name.
- **"Sound Muted Only" mode, during quiet hours:** the toast **still appears** — only the audio chime is
  suppressed. This is a genuinely different code path from the Weekend Silence tests above (which only
  exercise `reason: 'weekend'`, always `soundOnly: false`): the trigger functions gate the toast/desktop
  dispatch on `suppressed && !soundOnly`, and gate only the sound call on `notificationSound && !soundOnly`
  — confirmed live that "Sound Muted Only" does exactly what its label says and nothing more.

## Settings UI and bell icon — verified live

- Clicking a quick preset pill updates both hour dropdowns, highlights that pill, and updates the summary
  text (including the "24/7 Always Active" wording for the 0–24 preset); manually picking a differing hour
  combination correctly deselects every preset pill.
- All 5 new settings (active-window toggle, start/end hour, quiet-hours mode, weekend mute, productive
  filter) persist correctly across a reload.
- Turning off the active-hours toggle entirely persists and is reflected correctly on reload.
- The header bell icon shows the moon (🌙) with the correct tooltip during quiet hours and during a
  weekend-muted Saturday (even though the Saturday noon hour used in the test is well inside the default
  active window — Weekend Silence is checked first and wins), and shows the normal bell during an
  unsuppressed weekday daytime hour.

## Production readiness

| Check | Result |
|---|---|
| Cache-busting consistency | ✅ `?v=2.9.29`, 43 references, none stale |
| `npm audit --omit=dev` (server image) | ✅ 0 vulnerabilities |
| Production-mode suite (`NODE_ENV=production`) | ✅ 14/14 (unaffected by this change — client-only) |
| `contract:check` / `schema:check` | ✅ Clean, no change needed (no new/changed API surface) |
| Live `dayflow-api-prod` health | ✅ `online`, `database: connected`, `version: 2.8.0` (unchanged — this feature hasn't been promoted yet) |

No production-readiness concerns specific to this feature: it ships entirely in the static frontend
bundle, is unaffected by the backend's `NODE_ENV`, and requires no migration or deployment-runbook change.

## Test-infrastructure quirks found and worked around (not product defects)

Two Playwright/Chromium-specific issues had to be worked around while writing coverage. Both are
documented in code comments at the point they're worked around, and neither reflects a real product bug:

1. **`context.grantPermissions(['notifications'])` doesn't reach `Notification.permission`.** Chromium
   under Playwright auto-denies the Notification permission prompt (there's no UI to interact with in
   headless automation), so `Notification.permission` is `'denied'` by default. Playwright's documented
   `grantPermissions` API is supposed to simulate a user who granted it — confirmed live that it correctly
   updates `navigator.permissions.query({name:'notifications'})` to `'granted'`, but the legacy
   `Notification.permission` getter (which this app, like most apps, actually reads) stays `'denied'`
   regardless. Worked around with an init-script stub (`Object.defineProperty(Notification, 'permission',
   { get: () => 'granted' })`) injected before the app loads. Without this, the bell icon's `perm ===
   'denied'` check unconditionally overrides the moon display, which would make every "notifications
   granted" scenario untestable through the real UI in this harness.
2. **Every `.switch-toggle` checkbox in this app is intentionally zero-size by CSS** (`.switch-toggle
   input { opacity: 0; width: 0; height: 0; }` in `src/css/styles.css` — a standard pattern where the
   visible control is the adjacent `.slider` span, not the native input). This is pre-existing,
   app-wide styling, not something new to this commit. Playwright correctly reports the native input as
   not-visible (it has no bounding box at all), so `page.check()`/`page.uncheck()` on it directly times
   out — confirmed this fails even with `force: true` ("Element is outside of the viewport"). The fix,
   and the more realistic interaction, is clicking the visible `.slider` sibling instead, which is what a
   real user's click actually lands on.

## Recommendation

**Promote.** The feature works correctly across every suppression rule, the real alert-dispatch path, the
settings UI, and the bell icon, with no new regressions anywhere else in the suite. It carries no
outage/sync risk of the kind found in prior rounds, since it has no server component at all.

## Method

Read `src/js/notifications.js` and `src/js/settings.js` in full before testing anything, which is what
surfaced that `getNotificationSuppressionState()`/`isQuietHoursActive()` both accept an explicit `now`
parameter — designed for exactly this kind of direct, deterministic testing — and that none of the 4
built-in presets can produce the overnight-window code branch. Wrote tests for every suppression case
found while reading the code, then the settings-UI and bell-icon tests, then the real-dispatch
integration tests, before judging the feature. When the settings-UI tests first failed with a hidden
native-checkbox element, read the actual CSS rather than assuming a product bug, which correctly
identified it as a pre-existing, app-wide styling pattern my test was interacting with wrong — not a
regression. When the bell-icon tests first failed with the wrong icon, investigated why rather than
forcing the assertion to match, which surfaced the Playwright/Chromium permission-plumbing gap and led to
a documented, deliberate workaround instead of a weaker test. Ran the full regression suite twice at each
meaningful checkpoint (296, then 316 after the final test was added) to keep the "two full green runs"
claim honest against the actual final state of the suite, not an earlier one.
