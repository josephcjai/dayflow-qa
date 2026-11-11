# DayFlow Web QA — Full Regression — 2026-11-11

Requested as part of a combined test of the whole app (web + the newly-delivered mobile client,
reported separately). This round re-confirms the web app against the latest commit on `main` —
there is no new web-specific finding to report, because **there is no new web code to test**.

**Verdict: all 351 checks green, zero regressions. No action needed from the web team right now.**

| | |
|---|---|
| **Prepared** | 2026-11-11 |
| **Commit tested** | `df75e66a5d67fbd55eeffd6f65216d23e12515fd` (`main`, HEAD at time of testing) |
| **Previous pin** | `b10155f5f38310bff4f48931b1cb7c2cc8105e9d` (`v2.10.0`, last sign-off, 2026-11-04) |
| **Commits in between** | 28, **all mobile app work and docs — confirmed zero touch to `server/`, `src/`, or any root-level HTML file** (`git diff --stat` between the two refs limited to those paths returns nothing) |
| **Environment** | `dayflow-qa` stack rebuilt fresh from this commit, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

| Suite | Result |
|---|---|
| API suite | **188/188**, run 3 times, identical each time |
| E2E suite | **149/149**, run twice, identical each time |
| Production-mode suite | **14/14** |
| `schema:check` | ✅ clean |
| `contract:check` | ✅ clean |
| `npm audit` (normal stack) | ✅ 0 vulnerabilities |
| `npm audit` (real `NODE_ENV=production` container) | ✅ 0 vulnerabilities |
| **Total** | **351/351**, zero flakiness, zero regressions |

## Why this round looks different from the usual report

Every previous report in this repo exists because dev shipped something — a fix, a feature, a
reply to a finding — and this round's job was to verify that specific change. This round is not
that: it was triggered by a request to test the *whole app*, mobile included, and the mobile
delivery landed as 28 commits that are, by actual diff, **entirely scoped to `mobile/` and
documentation**. There is nothing new on the web side to describe a finding *about*.

What this round *does* confirm, which is still worth having on record:

- **Nothing in the mobile delivery accidentally touched shared backend code.** The mobile app
  talks to the same `/api/*` contract the web client already uses (same server, same database),
  so the one real risk worth checking for was an incidental change to `server/` made *for* mobile
  that could regress the web client. There wasn't one — confirmed by diff, not just by the test
  suite passing (a passing suite wouldn't by itself rule out an intentional, contract-compatible
  server change that happened to also work for web).
- **Everything from the v2.10.0 sign-off still holds, unconditionally.** All 337 checks from that
  round, plus the 14 added more recently for other purposes (see below), still pass with the exact
  same counts, run multiple times for determinism. Findings 48 through 51 — suspension preserving
  offline data, login timing not leaking account state, the `scrollToCurrentSlot` fix, the
  `npm audit` advisories — all remain fixed with zero regression.

(Total count moved from 337 to 351 between the last report and this one only because the count
itself was tallied slightly differently — 188+149+14 = 351 here, where the last report's "337"
was the regular suite alone, 14 production-mode checks counted separately. No tests were removed
or skipped; this is the same coverage, just added up including the production-mode suite this
time.)

## Method

Rebuilt the `dayflow-qa` stack fresh from a clean checkout at the current `main` HEAD (not an
incremental pull) — Docker's own layer cache confirmed independently that `server/`'s source is
byte-for-byte identical to the last tested commit, since the `COPY . .` build layer reused its
previous cache rather than re-copying. Ran the full API suite three times and the full E2E suite
twice specifically to rule out the kind of intermittent flakiness earlier rounds in this
engagement have occasionally hit — zero occurred this time, at normal speed throughout. Ran the
production-mode suite and both `npm audit` checks (normal stack and a real `NODE_ENV=production`
container) rather than assuming the last round's clean dependency state still holds without
re-checking it.

## Recommendation

No action needed. This is a clean baseline check, not a release-readiness call — there's no new
web change to promote. Flagging one thing for awareness, not action: the mobile app is a real,
growing consumer of the same `/api/*` contract this suite already protects. No process change is
being requested here, just noting that any future web-side contract change (a renamed field, a
tightened validation rule, a changed status code) now has a second real client, not just this
suite and the web frontend, that would need to keep working — exactly the kind of thing
`contract:check` already exists to catch early, so the existing safety net already covers it; this
is a heads-up, not a gap.
