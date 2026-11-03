# DayFlow QA — Retest of Findings 48, 49, 50, and a "NOW" Cell Centering Fix — 2026-11-03

Engineering replied to the 2026-11-02 report with a single fix commit, `c4de0d9` (`v2.10.3`), addressing
all three findings plus a self-discovered UX issue (schedule auto-centering on login/reload) not reported
by QA. This round verifies every claimed fix against the live, rebuilt stack.

**Verdict: all three findings are genuinely fixed, and the self-discovered centering fix works correctly
too. Recommend promotion.**

| | |
|---|---|
| **Prepared** | 2026-11-03 |
| **Commit tested** | `c4de0d98c5fc5ab754c24c50e9d1d13611374f26` (`main`, the latest dev code) |
| **Previous pin** | `fe8dde3adfa9ea9ef5315ee777dbaf9f89d191ec` |
| **Environment** | `dayflow-qa` stack rebuilt on Node 20, with migrations applied, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 336 checks passing** (188 API across 5 batches + 148 E2E across 13 batches), run twice
with consistent results (one unrelated pre-existing test flaked on its first retry in round 1 — see
Method — and was clean on both counts afterward). **Production-mode suite: 14/14**, including a live
re-verification of the Finding 49 fix against a real `NODE_ENV=production` container. `schema:check` and
`contract:check` both clean.

| # | Item | Severity | Verdict |
|---|---|---|---|
| **48** | Suspending an account destroyed locally-pending, not-yet-synced data | **High** | ✅ **Fixed, verified** |
| **49** | A disabled account's login response time leaked suspension status | Low | ✅ **Fixed, verified** |
| **50** | `schema.sql` was missing the new `users.is_disabled` column | Low | ✅ **Fixed, verified** |
| — | "NOW" cell not centered on login / page reload (engineering-discovered, not QA-reported) | — | ✅ **Fixed, verified** |
| — | Cache-busting `?v=2.10.3` | — | ✅ Consistent across all files |
| — | `npm audit` (2 pre-existing vulnerabilities: `body-parser`, `qs`) | — | ⚠️ Unchanged — out of scope for this fix-only commit |

## Finding 48 (High) — Fixed, verified

**Dev fix.** Removed the `purgeAllUserData()` call from the suspended branch of `app.js`'s
`dayflow:session-expired` handler. Suspension now runs the identical cleanup the ordinary 401 (real
session expiry) branch already used — clear the token, reset in-memory `STATE`, show the login screen —
without touching any localStorage key. The destructive purge is now reserved for the one action that
actually is irreversible: the user's own confirmed account deletion.

**Verified live**, repeating the exact sequence that first demonstrated the bug:

```
pending categories key BEFORE suspension: PRESENT
--- disabling via admin CLI ---
page shows login screen now: true
pending categories key AFTER suspension: [unchanged — still present]
--- re-enabling via admin CLI ---
offline category survived re-enable + re-login: true
```

The permanent E2E test (previously a `test.fail()` asserting the correct behaviour) now reports
"Expected to fail, but passed" when deliberately re-run against the old assertion shape, confirming the
fix; converted to a normal test.

## Finding 49 (Low) — Fixed, verified

**Dev fix.** Moved the `is_disabled` check in `/auth/login` to *after* the unconditional `bcrypt.compare`
call. A wrong password on a disabled account now falls through to the same generic `401 Invalid email or
password` every other wrong-password case gets — it reveals nothing about suspension at all. Only a
*correct* password on a disabled account ever reaches the 403, by which point the real account owner
already knows their own credential works; an attacker guessing a password gets no information either way.

**Verified live** (curl timing, 5 runs each, this round's QA stack):

| Case | Response time | Status |
|---|---|---|
| Disabled account, wrong password | ~66-139ms | 401 |
| Disabled account, correct password | ~66-85ms | 403 |
| Nonexistent email | ~68-79ms | 401 |
| Active account, wrong password | ~69-83ms | 401 |

All four cluster in the same band with no systematic gap — a sharp contrast to the previous round's
~6-19ms (disabled) vs ~65-100ms (everything else). **Re-verified against a real `NODE_ENV=production`
container** for extra rigor, since this is a security-sensitive timing property: disabled+wrong 72ms/401,
disabled+correct 69ms/403, nonexistent 65ms/401 — consistent.

The permanent API test (previously `it.fails()`, mirroring Finding 26's own statistical method) now
passes normally; converted.

## Finding 50 (Low) — Fixed, verified

**Dev fix.** Added `is_disabled BOOLEAN NOT NULL DEFAULT false,` to `schema.sql`'s `users` table
definition, matching `migrate.ts`'s `ALTER TABLE` addition.

**Verified** via this project's own `schema:check` guard:

```
✅ schema.sql contains all 8 tables (and every added column) migrate.ts creates.
```

## "NOW" cell auto-centering — a self-discovered fix, verified live

Not something QA had reported, but a real functional change worth verifying rather than taking on faith.
Previously, the grid could silently stay scrolled to the top on login or a page reload, because the
centering `setTimeout`'s closure captured the specific `currentActiveTd` DOM node from that render pass —
and the very next render triggered by `syncCategoriesWithApi()`/`syncWeekDataWithApi()` on login replaced
`scheduleTableBody.innerHTML`, detaching that node before the timeout fired. The new `scrollToCurrentSlot()`
re-queries the live DOM for `.slot-cell.current-active-slot` at call time instead of using a stale
reference, is wired into the actual completion callback of the sync that causes the detaching re-render,
and `history.scrollRestoration = 'manual'` stops the browser's own scroll memory from fighting the
programmatic centering on a real reload.

**Verified live**, at a clock time where the active slot is deep enough in the day's list that "centered"
is meaningfully distinguishable from "stuck at the top":

```
scrollTop after login: 1454        (previously would have silently stayed near 0)
active cell offsetTop: 1674
scrollTop after reload: 1454       (re-centers on the exact same slot, not left wherever it was)
```

**Coverage added.** 2 new tests in `e2e/now-indicator.spec.ts`, settled via a poll-until-stable helper
rather than a flat wait — the scroll itself is `behavior: 'smooth'`, so a value sampled immediately after
it turns non-zero can catch it mid-animation rather than at its final resting position (confirmed live:
two consecutive runs of a flat-wait version of this test landed on different-but-both-plausible non-zero
values, e.g. 1183 vs 1219, before switching to settle-polling).

## Production readiness

| Check | Result |
|---|---|
| Cache-busting consistency | ✅ `?v=2.10.3`, every reference checked across `index.html`, the 3 legal pages, and every `src/js/*.js` import — none stale |
| `schema:check` | ✅ Clean (Finding 50's fix) |
| `contract:check` | ✅ Clean, no change needed (this commit touches no API surface) |
| Production-mode suite | ✅ 14/14, plus a live re-verification of Finding 49 against a real production-mode container |
| `npm audit --omit=dev` | ⚠️ 2 vulnerabilities, unchanged from the 2026-11-02 round (`body-parser` DoS High, `qs` DoS Moderate) — this commit is a scoped fix-only pass and doesn't touch dependencies; still flagged for the next dependency-hygiene pass |
| Live `dayflow-api-prod` health | ✅ `online`, `database: connected`, `version: 2.9.0` (unchanged — this fix hasn't been promoted yet) |

## Recommendation

**Promote.** All three findings are fixed and verified live against the real behaviour, not just the
dev's description — including a security-sensitive timing property re-checked against a real
`NODE_ENV=production` container. The self-discovered centering fix also works correctly. No new issues
found this round.

## Method

Read the full diff of the single fix commit before testing anything — specifically read `authRoutes.ts`'s
new login flow in full (not just the diff hunk) to confirm the exact new behaviour (a wrong password on a
disabled account now reveals nothing, not just "fixed timing with the same 403") before writing the
timing probe. Verified Finding 48 by repeating the identical live sequence that originally demonstrated
it, rather than a new, different scenario that might miss a partial fix. Verified Finding 49 twice — once
against the normal QA stack, once against a real production-mode container — since a timing property is
exactly the kind of fix that could plausibly differ between environments. Found the NOW-centering fix's
own test needed settle-polling, not a flat wait, after a flat-wait version intermittently failed with
plausible-but-different non-zero scrollTop values — recognized this as the scroll's own `smooth` animation
not having finished, not flakiness to paper over with a longer sleep. One pre-existing, unrelated test
(`notes-save-behavior.spec.ts`'s Finding 12 persistence check) flaked on its first retry in round 1 of the
regression suite — confirmed via a second full clean run that this was transient (matches this project's
own documented Docker Desktop resource-contention history under 2-worker parallelism, not a regression
from this round's changes), rather than either dismissing it unexamined or treating a single flake as a
new finding.
