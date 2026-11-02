# DayFlow QA — Account Deletion, Admin CLI, Legal Pages, and a Node Runtime Revert — 2026-11-02

The largest batch of commits yet landed on `main` since the last pin (`d2554d5`) — 9 commits spanning
roughly three weeks of work: self-service account deletion, a new server-side admin CLI, full-page legal
documentation (About/Terms/Privacy), a layout bug fix, and a deliberate revert of the host Node version
from 22 back to 20. This round tests all of it and assesses production readiness.

**Verdict: account deletion and every admin CLI command work correctly, including full data-cascade,
verified by direct database inspection rather than trusting a success response. Three new findings — one
High, two Low — none of which block the parts of this batch that aren't the High finding's own feature.**

| | |
|---|---|
| **Prepared** | 2026-11-02 |
| **Commit tested** | `fe8dde3adfa9ea9ef5315ee777dbaf9f89d191ec` (`main`, the latest dev code) |
| **Previous pin** | `d2554d5a976bad1a3ccb29b8068ba4f7343aad81` |
| **New commits reviewed** | `464aa4d`, `7450865`, `7c6e27d` (v2.9.0 release docs), `0c9b584` (Node 20 revert), `6b6e0b8` (admin CLI), `33fea05` (account deletion + legal pages), `558899b` (layout fix), `9e9d66b`, `fe8dde3` (legal page polish) |
| **Environment** | `dayflow-qa` isolated stack rebuilt on Node 20 (matching the dev's reverted Dockerfile), plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 334 checks passing** (188 API across 5 batches + 146 E2E across 13 batches), run twice
with identical results and zero flakiness, with 2 known-defect markers (Finding 48 in E2E, Finding 49 in
API). **Production-mode suite: 14/14**, including a live re-verification of account suspension against a
real `NODE_ENV=production` container. Contract check clean after refresh. Schema check **fails** — see
Finding 50. `npm audit`: 2 vulnerabilities (not introduced by this batch — see Production Readiness).

| # | Item | Severity | Verdict |
|---|---|---|---|
| **48** | Suspending an account (meant to be reversible) permanently destroys locally-pending, not-yet-synced data | **High** | ❌ **New — open** |
| **49** | A disabled account's login response time leaks that it is suspended | Low | ❌ **New — open** |
| **50** | The dev repo's own `schema.sql` is missing the new `users.is_disabled` column | Low | ❌ **New — open** |
| — | Self-service account deletion (`DELETE /api/auth/account`, alias `/me`) — password & Google-only paths | — | ✅ Works, full cascade verified |
| — | Admin CLI: `stats`/`users`/`user`/`disable`/`enable`/`reset-password`/`delete-user` | — | ✅ All work correctly |
| — | Legal pages (About/Terms/Privacy) — in-app modal and standalone pages, instant tab switching | — | ✅ Works |
| — | Layout fix (`558899b`) | — | ✅ No regression (confirmed by the full suite) |
| — | Node 22 → 20 revert | — | ✅ Functionally safe, confirmed live |
| — | Legal content consistency across the 4 places it's duplicated | — | ⚠️ Not currently drifted, but structurally fragile (see below) |

## Finding 48 (High, New) — Suspension destroys data it has no business touching

**Where:** `src/js/app.js`'s `dayflow:session-expired` handler, `src/js/apiClient.js`'s
`checkUnauthorized()`, `src/js/state.js`'s `purgeAllUserData()`.

**What a user sees.** An admin suspends their account via the new CLI (`npm run admin -- disable
<email>`), which the CLI itself describes as reversible: `enable`'s own help text is "Reactivate a
suspended user account," and `disable`'s success message says only "The user will be denied access on
all subsequent API requests" — nothing about data loss. But if that user had anything pending-but-not-yet-
synced locally (the exact scenario Finding 46's fix was built to protect — e.g. a category created during
a brief network interruption), suspension silently and permanently destroys it, with no way to recover it
even after the admin reactivates the account.

**Root cause.** `checkUnauthorized()` now treats a 403 (added for suspension) the same as a 401 (real
session expiry), dispatching `dayflow:session-expired` with `isSuspended: true`. The handler for that event
branches on `isSuspended` and calls `purgeAllUserData(userId, userEmail)` — the SAME function the
account-**deletion** flow uses to permanently wipe every localStorage key containing the user's id or
email, reset all in-memory state, and clear cookies. That function is correct and necessary for account
deletion (irreversible by design). Suspension is not irreversible by design — reusing the identical
destructive routine for both conflates two very different admin actions.

**Confirmed live**, by creating a category during a simulated outage (protected by Finding 46's
pending-save queue, confirmed present in localStorage), then suspending the account via the admin CLI,
then observing the next request:

```
pending categories key BEFORE suspension: PRESENT
--- disabling via admin CLI ---
✅ User account "..." has been SUSPENDED.
page shows login screen now: true
pending categories key AFTER suspension: WIPED
--- re-enabling via admin CLI ---
✅ User account "..." has been REACTIVATED.
offline category survived re-enable + re-login: false
```

**Suggested fix direction.** The suspended branch of the session-expired handler should do what the
*normal* (401) branch already does — clear the auth token and in-memory `STATE`, show the login screen —
without calling `purgeAllUserData()`. That function should be reserved for the one action that is actually
irreversible: the user's own confirmed account deletion.

**Coverage added.** `e2e/account-deletion-and-legal.spec.ts`'s `test.fail()` asserts the correct
(non-destructive) behaviour and will flip loudly once fixed.

## Finding 49 (Low, New) — Login timing reveals suspension status

**Where:** `server/src/routes/authRoutes.ts`'s `POST /login`.

`/login`'s new `is_disabled` check returns `403` immediately, before the bcrypt-compare step Finding 26's
fix made unconditional for every other case (unknown email, wrong password on an active account). That
unconditional compare exists specifically to prevent timing-based user enumeration — this new check
bypasses it for exactly one case.

**Confirmed live** (curl timing, 5 runs each):

| Case | Response time |
|---|---|
| Disabled account, any password | ~6-19ms |
| Nonexistent email | ~65-70ms |
| Active account, wrong password | ~78-103ms |

An attacker trying a guessed email with any password can distinguish "this email belongs to a suspended
DayFlow account" from every other case purely by response time, without needing a correct password.
`forgot-password` does **not** have this problem — its `if (!user || user.is_disabled)` merges the
disabled case into the same slow, generic path as a truly unknown email, which is the correct pattern
`/login` should also use.

**Suggested fix direction.** Have `/login` run the same dummy/real bcrypt compare for a disabled account
that it already runs for every other case, and only return the 403 afterward.

**Coverage added.** `api/15-password-management.spec.ts`'s new `it.fails()` (mirroring the existing
Finding 26 test's exact statistical method — 12 interleaved pairs, medians, ratio threshold) will flip
loudly once fixed.

## Finding 50 (Low, New) — `schema.sql` drifted from `migrate.ts`

**Where:** `server/src/db/schema.sql`, documented in `docs/DATABASE_SCHEMA.md` as the "Primary Schema
File."

`migrate.ts` adds `users.is_disabled` via `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_disabled BOOLEAN
NOT NULL DEFAULT false` — but `schema.sql`'s own `CREATE TABLE users (...)` was never updated to include
it. This is exactly the drift class this project's `schema:check` guard was built to catch, per its own
code comment: *"this is exactly how forgot-password ended up returning 500 for every existing account"* —
a real past incident.

```
❌ schema.sql is missing column(s) that migrate.ts adds: users.is_disabled
```

**Why this matters, and why it doesn't (yet) reach production.** `docker-compose.prod.yml`'s API service
runs `node dist/db/migrate.js && node dist/server.js` — migrate.ts always runs first in the one deployment
path that matters, so `is_disabled` always exists before the server starts handling requests. This
specific gap is not currently exploitable in the documented production flow. But `schema.sql` is also
QA's own `postgres-qa`'s `initdb` hook source (applied automatically on first container creation,
confirmed in `docker-compose.test.yml`), and is the file a new environment or a future scripted-setup path
would reasonably be expected to rely on being complete on its own. Any authenticated request against a
database built from `schema.sql` alone — without ever running `migrate.ts` — would hit an unguarded
`SELECT token_version, is_disabled FROM users` and get a raw Postgres "column does not exist" error,
which is precisely the failure mode the guard exists to prevent repeating.

**Suggested fix direction.** Add `is_disabled BOOLEAN NOT NULL DEFAULT false` to `schema.sql`'s `users`
table definition, matching `migrate.ts`.

## Account deletion: verified correct for every path

**Password-based accounts** (`DELETE /api/auth/account`): missing password → 400; wrong password → 400
("Incorrect password"); correct password → 200, and the token is unusable on the very next request.

**Google-only accounts** (no `password_hash`, simulated via `shared/googleOnlyAccount.ts` since this
environment has no real Google credential): missing/wrong confirmation → 400; `"DELETE"` → 200; the
account's own email, case-insensitive → 200.

**Both the `/account` and `/me` aliases** behave identically.

**Cascade verified by direct Postgres inspection, not just a 200 response** — seeded a user with a
category, a schedule slot, a todo, and a habit log, deleted the account, and confirmed zero rows remain
under that `user_id` in every related table (`schedule_weeks`, `user_categories`, `todo_items` joined
through `schedule_weeks`). The same email can immediately re-register as a genuinely new user (a different
`id`), with no trace of the deleted account's data visible to it.

## Admin CLI: every command verified live

Run via `docker exec dayflow-qa-api node dist/admin/cli.js <command>` — the same way a real operator would
run it on the host (`npm run admin -- <command>`), since it has zero HTTP surface by design
(`docs/ADMIN_OPERATIONS_ROADMAP.md`'s "Zero-Attack-Surface" Phase 1).

- **`disable`** blocks login, Google sign-in, and password reset with 403, and immediately invalidates
  the existing session (every subsequent authenticated request also gets 403) — confirmed for all three
  routes plus `authMiddleware`'s own direct check. **`enable`** fully restores access. Disabling an
  already-disabled account, or enabling an already-active one, both report a no-op cleanly rather than
  erroring.
- **`forgot-password`** on a disabled account correctly returns the same generic response as an unknown
  email (no enumeration) — confirmed as a direct contrast to Finding 49's `/login` bug.
- **`reset-password`** updates the credential and invalidates every prior session (the stale token is
  rejected afterward).
- **`delete-user`** without `--confirm` is a genuine dry run — prints the safety warning, touches nothing,
  the account logs in normally afterward. With `--confirm`, it cascades fully (verified the same way as
  the self-service route: seeded data across tables, confirmed zero rows remain).
- **`stats`**, **`users`**, **`user`** all return correct, well-formed output; `user <unknown>` and
  `users <limit>` handle their edge cases cleanly.

## Legal pages: verified live

- From the landing (login) page, clicking **About Us** / **Terms & Conditions** / **Privacy Policy**
  opens the in-app modal — intercepted via `e.preventDefault()` — rather than navigating away, and
  switching tabs within the modal updates content instantly.
- Navigating directly to a standalone page (`/terms.html`) shows the right section by default; clicking
  another tab switches instantly via `display` toggling and `history.replaceState` (confirmed no actual
  navigation occurred — a marker planted on `window` before the click survived it).

**Content-consistency risk, not a live bug (Low, informational).** This content exists in up to 4 places:
the in-app modal's own copy in `app.js`, and a full copy of ALL THREE sections embedded in EACH of the 3
standalone pages (to support their own instant tab-switching without a page reload — confirmed: `diff
about.html terms.html` shows only cosmetic differences, title/active-tab/initial-display, otherwise
byte-identical). All 3 standalone pages are currently in sync with each other. The in-app modal, however,
is a condensed, independently-authored summary — `terms.html`'s canonical Terms has 8 numbered sections
(including a full Acceptable Use Policy and a dedicated Modifications clause); the in-app modal's version
has only 4, and omits both. Not a factual contradiction today, but a real risk that the two will drift
apart on a future edit to only one of the up-to-4 copies — worth either keeping the modal in sync
deliberately or having it load the standalone page's actual content instead of its own independent copy,
especially given this is explicitly a Google Play Store compliance feature.

## Node 22 → 20 revert: confirmed functionally safe

The revert (`0c9b584`) is deliberate and well-reasoned: avoiding a host Node-version mismatch with the
coexisting HelpFinder4U app on the same Lightsail instance, with an explicit runbook instruction (`7c6e27d`)
not to run `nvm alias default` for exactly that reason. `google-auth-library@11.0.2` declares `engines:
node >=22`, producing an `EBADENGINE` warning during `npm ci` — confirmed this is advisory-only and does
not affect runtime: the full `api/11-google-auth.spec.ts` suite (5 tests) passes unchanged on Node 20, and
a live probe against a malformed Google credential returns the correct, specific error rather than
crashing. QA's own harness Dockerfile (`docker/api.Dockerfile`) reverted to `node:20-alpine` to match.

## Production readiness

| Check | Result |
|---|---|
| Cache-busting consistency | ✅ `?v=2.10.2`, every reference checked across `index.html`, the 3 legal pages, and every `src/js/*.js` import — none stale |
| `npm audit --omit=dev` (server image) | ⚠️ 2 vulnerabilities — see below |
| Production-mode suite (`NODE_ENV=production`) | ✅ 14/14, plus a live re-verification of Finding-free suspension behavior against a real production-mode container |
| `contract:check` | ✅ Clean after refresh (new §1.9 for account deletion) |
| `schema:check` | ❌ Fails — Finding 50 |
| Live `dayflow-api-prod` health | ✅ `online`, `database: connected`, `version: 2.8.0` (unchanged — this batch hasn't been promoted yet) |

**Dependency hygiene (not introduced by this batch):** `npm audit` now reports 2 vulnerabilities not seen
in the 2026-10-10 round — `body-parser` <1.20.9 (DoS via trailing bytes after a compressed body, High) and
`qs` 6.7.0-6.16.0 (DoS via a crafted `arrayFormat: 'comma'` value, Moderate), both transitive through
Express. These read as newly-disclosed advisories against already-pinned versions rather than anything
this batch's commits changed (no `package-lock.json` diff touches either). Flagging for the next
dependency-hygiene pass rather than blocking this batch's own findings.

## QA housekeeping (what went wrong on our side this round, and was fixed)

- **The nginx mount in `docker-compose.test.yml` only allow-listed `index.html` and `src/`.** The new
  standalone pages (`about.html`, `privacy.html`, `terms.html`) sit at the repo root alongside
  `index.html` but weren't in that list, so `/terms.html` silently returned a `200` with `index.html`'s
  own content (the SPA fallback) instead of 404ing or serving its own page — caught because the E2E test
  checked for a specific element rather than just the status code. Confirmed this is QA-only: production's
  own nginx (`docs/DEPLOYMENT_LIGHTSAIL.md`) uses a generic `root /var/www/dayflow;` over the whole
  deployed tree, so it was never at risk. Fixed by adding explicit mounts for the 3 new files, with a
  comment explaining why each new root-level static page needs its own line here.
- **A hardcoded cache-busting version string went stale.** `e2e/notification-quiet-hours.spec.ts` (written
  last round) hardcoded `?v=2.9.29` in several dynamic `import()` calls used to reach the live app's own
  module instance. This round's version bump to `2.10.2` made those imports silently resolve a separate,
  stale-cached module with its own disconnected `USER_SETTINGS`, failing 7 of that file's 20 tests in a
  way that looked like a real regression at first. Fixed by reading the version from the live page's own
  `<script>` tag at runtime instead of a literal, so this can't recur on the next version bump.
- **Running an isolated single-test rerun concurrently with the full regression suite corrupted that
  run** (both restarted `api-qa` at the same time) — caught by the resulting file-level failures not
  matching any real symptom, discarded, and the full suite re-run cleanly without any concurrent commands.

## Recommendation

**Fix Finding 48 before promoting** — it's a High-severity, directly demonstrated data-loss bug that
undermines the entire point of having a reversible "suspend" action distinct from permanent deletion.
Findings 49 and 50 are both Low and don't block promotion on their own, but are cheap, well-understood
fixes worth including in the same pass. Everything else in this batch — account deletion, the admin CLI,
the legal pages, the layout fix, and the Node 20 revert — is solid and verified.

## Method

Read every commit's diff before testing anything, in dependency order: the Node revert first (smallest,
answers whether the environment itself is sound), then the admin CLI (new, security-sensitive, no HTTP
surface to black-box so read `cli.ts` in full), then account deletion (reads `authRoutes.ts`'s new route
and `settings.js`'s modal wiring together before touching either), then the layout fix and legal pages.
Noticed the `checkUnauthorized()` 403-as-401 change was global to every API call, not just login, and
specifically checked every other `403` in the server codebase (`git grep`) to rule out an unrelated
business-rule response being caught by the same new logic before concluding the change itself was safe —
it was; only the suspended-account payload is ever `403` anywhere in this server. That same reading is
what led to finding Finding 48: tracing `isSuspended` through to `purgeAllUserData()` and recognizing it
as the identical function account deletion uses, which is a stronger way to find this than waiting to
notice symptoms. Verified Finding 48 live with the exact outage-simulation pattern already proven for
Finding 46, extended through a real admin-CLI suspend/re-enable cycle. Found Finding 49 by comparing the
new `is_disabled` checks in `/login` and `/forgot-password` side by side and testing the one that skips
the Finding 26 protection. Found Finding 50 by running this project's own existing `schema:check` guard,
which is exactly what it's for. Verified every fix claim and every new command against the live stack
before writing a single permanent test, and converted the two throwaway probes that confirmed Findings 48
and 49 into the permanent `test.fail()`/`it.fails()` markers once confirmed, rather than leaving them as
one-off scripts.
