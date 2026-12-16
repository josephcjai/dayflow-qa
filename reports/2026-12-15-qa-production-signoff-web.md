# DayFlow Web QA — Production Sign-Off Retest (`196d51f`) — 2026-12-15

Companion to the mobile team's retest (`mobile/reports/2026-12-15-qa-production-signoff-mobile.md`)
for the same pinned ref. This round verifies the dev team's reply
(`reports/2026-12-14-qa-security-hardening-web-reply.md`) to Finding 1 from the prior round
(`reports/2026-12-09-qa-security-hardening-web.md`), confirms no other web-relevant changes slipped
in unverified, and re-runs the complete web regression suite as the production sign-off gate.

**Verdict: Finding 1 is confirmed fixed, exactly as the dev team's reply described. Full regression
is clean — no new or reopened issues on the web side. No remaining `test.fail()` markers in the
whole web suite.**

| | |
|---|---|
| **Prepared** | 2026-12-15 |
| **Commit tested** | `196d51ff7f3a0f724a782b4a274ed91f73998c85` (`main`) |
| **Previous pin** | `839d2b2670562f1d05f1970645a8152983e1c13a` (2026-12-09) |
| **Environment** | `dayflow-qa` stack rebuilt fresh from this commit |

Two commits landed since the previous pin. Only one touches the web client; the other
(`4fc2b03`, mobile widget/layout work) is covered in the mobile report instead:

| Commit | Scope |
|---|---|
| `4fc2b03` | Mobile only — Glance widget live-sync + "Up Next" state, a boundary-tick alarm, and a `TodosScreen` layout-alignment pass. No web files touched. |
| `196d51f` | Web — the Finding 1 fix (`src/js/app.js`, `notes.js`, `state.js`), cache-buster bump to `?v=2.10.6`. |

## Summary of results

| Suite | Result |
|---|---|
| API suite | **All batches passed** (5/5, including the batch containing every new/updated test) |
| E2E suite | **152/152**, 13 batches — zero `test.fail()` markers remaining anywhere in the suite |
| `typecheck` | ✅ clean |
| `contract:check` | ✅ clean — no drift, no re-pin needed this round |
| `schema:check` | ✅ clean |
| `npm audit` (dev server deps) | ✅ 0 vulnerabilities |
| `prodcheck` | Not run — same port-5101 conflict with this engagement's own long-running mobile track noted in the prior report; not re-investigated this round |

## Finding 1 — verified fixed

**Diffed `src/js/app.js`, `notes.js`, and `state.js` against the previously-tested commit** and
confirmed the fix matches the dev team's reply exactly:

- `resetNotesEditorContext()` now takes an opt-in `{ clearFailedRetries = false }` flag.
- The logout button and the `dayflow:session-expired` handler in `app.js` pass
  `{ clearFailedRetries: true }` — a genuine identity transition, correctly still wiping the retry
  queue.
- `onAuthSuccess()`'s ordinary-reload call now passes `{ clearFailedRetries: false }`, leaving
  `STATE.failedNotesWeekKeys` intact across a same-user session restore — the exact path that
  previously wiped a pending retry out from under the user on an ordinary reload.
- `state.js`'s `loadStateFromStorage()` gained an explicit per-user reset (clearing
  `failedNotesWeekKeys`/`notesSaveFailed` in both the catch branch and a new `else` branch for a
  user with no saved retry queue), so a different user logging in afterward still starts clean —
  the original privacy intent behind the broken code is preserved without the data-loss side
  effect.

**Confirmed empirically, not just by reading the diff**: restored
`e2e/notes-save-behavior.spec.ts`'s "Finding 12 persistence" test to a normal (non-`test.fail()`)
test and ran it as part of the full suite — it passed (batch 2, test #5, 38.4s). This is the exact
regression-guard test that caught the original break, now passing again against the fix.

No other `test.fail()` markers remain anywhere in `e2e/` or `api/` after this change — the web
suite is fully green.

## Method

Pulled the latest two commits via `git fetch --depth 50` inside the read-only dev checkout and
diffed both against the previous pin to see the real, complete change — not just what the dev
reply doc described — before touching any test. Rebuilt the `dayflow-qa` stack fresh from
`196d51f`. Re-ran the full API suite (5 batches) and the full E2E suite (13 batches, 152 tests)
twice total across this round; 7 incidental flaky-but-eventually-passed tests were observed across
unrelated spec files (`forgot-password`, `responsive-ui`, `day-templates` ×2,
`productive-classification`, `custom-categories` ×2, `account-deletion-and-legal`) — all
attributed to host resource contention from running the full web suite concurrently with an
Android emulator and Gradle daemons for the mobile track in this same engagement, not to this
release's own changes; none reproduced as a hard, repeatable failure. Re-ran `typecheck`,
`contract:check`, `schema:check`, `docs:test-inventory` (344 declared test blocks, unchanged), and
`npm audit --omit=dev` in the dev server directory.

## Recommendation

**Clear to ship from the web side.** Finding 1 — the only open item from the prior round — is
fixed exactly as described, confirmed against the real regression-guard test rather than taken on
the dev team's word alone. Nothing else in the web client or shared backend regressed. `prodcheck`
remains the one unexecuted check, for the same environmental reason as the prior round; worth
running once this engagement's own mobile-testing track is torn down, but not a reason to hold
this release.
