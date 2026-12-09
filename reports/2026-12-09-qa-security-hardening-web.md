# DayFlow Web QA — Security Hardening Release (`839d2b2`) — 2026-12-09

Companion to the mobile team's sign-off (`mobile/reports/2026-12-09-qa-security-hardening-mobile.md`)
for the same commit. That release is titled "security(mobile): ..." but a large share of it is
shared `server/` code plus several web-client-only changes (`src/js/apiClient.js`, `app.js`,
`notes.js`, `utils.js`) that had **zero** automated coverage until this round — this report closes
that gap and verifies the whole release against the web client and the shared backend.

**Verdict: one real, confirmed regression found and reported (not fixed, per
`docs/GROUND_RULES.md`) — a silent note-save data-loss bug on reload during an outage. Everything
else in this release works correctly on the web side, with two more findings worth your awareness
that are NOT bugs (one benign API contract change, one minor/cosmetic status-text bug).**

| | |
|---|---|
| **Prepared** | 2026-12-09 |
| **Commit tested** | `839d2b2670562f1d05f1970645a8152983e1c13a` (`main`) |
| **Previous pin** | `df75e66a5d67fbd55eeffd6f65216d23e12515fd` (last full regression, 2026-11-11) |
| **Environment** | `dayflow-qa` stack rebuilt fresh from this commit |

## Summary of results

| Suite | Result |
|---|---|
| API suite | **200/200** (188 previously + 12 new this round) |
| E2E suite | **152/152** (149 previously + 3 new this round; includes 1 deliberate `test.fail()` marker — see Finding 1) |
| `typecheck` | ✅ clean |
| `contract:check` | ✅ clean (re-pinned `contract/API_CONTRACT.md` — dev's `docs/API_DOCUMENTATION.md` had grown the new `/auth/logout` section since the last pin) |
| `schema:check` | ✅ clean |
| `npm audit` (dev server deps) | ✅ 0 vulnerabilities |

## New coverage added this round

Closing the gap for this release's backend and web-client changes that had no prior test:

- **`POST /api/auth/logout`** (new) — `api/20-session-management.spec.ts`: single-device
  revocation (a second session for the same account is unaffected), `allDevices: true` global
  revocation (every token dies, including the one that called it), unauthenticated rejection, and
  a double-logout no-op. Plus `e2e/login-gate.spec.ts`: the real "Log Out" button genuinely
  revokes server-side (re-injecting the pre-logout token and reloading is refused), not just a
  client-side `localStorage` wipe.
- **Category hex-color validation** — `api/18-custom-categories.spec.ts`: `#RRGGBB` enforced on
  both create and update, malformed values rejected with 400.
- **Category quota** (`MAX_CATEGORIES_PER_USER`, 50) — same file: the 51st category is rejected.
- **Note-sheet size caps** (`MAX_SHEET_CONTENT_CHARS` 50k/sheet, `MAX_NOTES_TOTAL_BYTES` 150KB
  total, `MAX_NOTE_SHEETS_PER_WEEK` 20) — `api/09-note-sheets.spec.ts`: each cap triggers a clean
  413/400 rather than silent truncation, boundary (exactly 50,000 chars) is accepted. Plus
  `e2e/note-sheets.spec.ts`: the client's own 45k/50k character counter (amber warning, then red
  "Limit exceeded!" + toast) and the real 413 it gets back from the live backend on save — no MITM
  proxy needed here, unlike the mobile app's equivalent, since this is a plain same-origin fetch.
- **Todo quota** (`MAX_TODOS_PER_WEEK`, 200) — `api/05-todos.spec.ts`: the 201st todo in one week
  is rejected; a different week for the same user is unaffected.
- **Forgot-password 60s resend cooldown** (client-side, `app.js`) — new test in
  `e2e/forgot-password.spec.ts`: button disables with a countdown, and survives a reload
  (`sessionStorage`-backed).

`email_verified` tracking (new DB column) was reviewed but not given a dedicated test: it's a
passive attribute with no enforcement surface reachable from the web client today (regular
login doesn't check it; the only consumer is `/auth/google`'s anti-pre-hijacking logic, which
needs a real Google credential to exercise — the same category of limitation the mobile report
flagged for its own Google-dependent checks).

## Findings

### 1. Confirmed regression (not fixed, reported per ground rules): a note whose save failed during an outage is silently lost if the page reloads before the server recovers

**What:** `e2e/notes-save-behavior.spec.ts`'s existing "Finding 12 persistence" test — added in an
earlier round specifically to guard this exact scenario — now fails 100% of the time (confirmed
in the full suite run, then 3/3 in isolated repeats; not flaky). It's been converted to a
`test.fail()` marker (this repo's established convention for a known, unfixed regression) rather
than left as an unexplained red failure, so the suite stays informative without hiding the issue.

**Root cause**, confirmed by diffing `src/js/app.js` and `src/js/notes.js` against the
previously-tested commit: this release adds `resetNotesEditorContext()` (`notes.js`), which clears
`STATE.failedNotesWeekKeys` — the per-week "this note's save failed, retry later" queue a prior
fix (commit `74dda2b`) added. The new function is called unconditionally from `onAuthSuccess`
(`app.js`), and `onAuthSuccess` runs on **every page load with a still-valid session**, not only a
genuine login or logout. The intent, per its own doc comment, was narrowly about privacy — don't
let a stale pre-login textarea bleed into the next logged-in user, a real concern — but wiring it
into ordinary session restore means: a note fails to save (e.g. a network blip) → the user reloads
the page before the blip clears, which is a completely ordinary thing to do → the retry queue is
wiped on that reload → once the server recovers, nothing resends the lost edit, and it is gone for
good. This is the same bug class the Finding 12 fix was written to prevent, re-opened by this
release's own code.

**Scope:** confirmed narrow — the equivalent "pending save survives a reload" tests for schedule
slots and todos (the general `Finding 41` safety net, `grid-quick-actions.spec.ts` and
`multi-select-bulk-actions.spec.ts`) still pass, because those use a separate state field
(`STATE.pendingSlotSaves`) that `resetNotesEditorContext()` doesn't touch. This is specific to the
notes/scratchpad feature.

**Suggested direction** (not a QA fix, just the shape of it from reading the code): scope
`resetNotesEditorContext()`'s call site to actual user-identity transitions (a different user
logging in, or logout) rather than every `onAuthSuccess`, or have it skip clearing
`failedNotesWeekKeys` when the restored session belongs to the same user who already had pending
failures — `onAuthSuccess` already receives the `user` object, so there's enough information
there to tell "same user reloading" apart from "a different user just signed in."

### 2. Benign API contract change, not a bug: `isDefault: false` on a note sheet is now omitted instead of kept literal

The new `noteSheets` sanitizer this release adds (`todoRoutes.ts`, part of the legitimate
size-cap/validation work) spreads `isDefault` into the cleaned sheet object only when truthy, so a
sheet explicitly saved with `isDefault: false` now comes back without that key at all
(`undefined`) rather than a literal `false`. Confirmed harmless: the only place the web client
reads this field (`src/js/notes.js:1422`, `if (!sheet.isDefault)`) is a falsy check that treats
`undefined` and `false` identically. `api/09-note-sheets.spec.ts`'s existing round-trip test was
updated to assert `toBeFalsy()` rather than the old literal `toBe(false)`. No action needed — flagged
here only so the behavior change is on record, not because it needs fixing.

### 3. Minor, cosmetic UI bug: the dedicated "note too large" save-status text never actually displays

When a save is rejected for being oversized, `notes.js`'s `dayflow:notes-too-large` handler
correctly sets `#notesSavedStatus` to the specific `"Limit exceeded (not saved)"` — but
`flushCurrentNoteEditor` (the caller) unconditionally overwrites that same element with the
generic `"Save failed"` a few lines later, in the same synchronous save flow, before a user ever
sees the more specific text. The toast that fires alongside it is a separate, independent element
and **is** correct (carries the real server message, e.g. "...exceeds the 50,000-character
limit...") — only the persistent status-pill text is affected. Low severity (the toast already
tells the user what actually happened); `e2e/note-sheets.spec.ts`'s new test asserts the real,
current behavior (`"Save failed"`) with a comment explaining this is a known, reported issue
rather than the originally-intended text.

## Method

Rebuilt the `dayflow-qa` stack fresh from this commit. Added 12 new API tests and 3 new/updated
E2E tests for every area of this release's own diff that had zero prior coverage (confirmed by
reading `authRoutes.ts`, `categoryRoutes.ts`, `todoRoutes.ts`, `rateLimiter.ts`, and
`authMiddleware.ts` directly rather than assuming behavior from the commit message alone). Ran the
full API suite and the full E2E suite (all 13 batches) twice each for determinism, re-running any
batch that showed a failure in isolation (3 repeats) before concluding whether it was flakiness or
a real, reproducible regression. Diffed every touched web-client file
(`src/js/{app,notes,state,apiClient,utils}.js`) against the previously-tested commit to root-cause
Finding 1 at the source level rather than stopping at "a test now fails." Re-pinned
`contract/API_CONTRACT.md` and regenerated `docs/TEST_INVENTORY.md`. Skipped the `prodcheck` suite
this round: its fixed port (5101) is currently held by a long-running container from this
engagement's own separate mobile-testing track, and tearing down another track's environment
without being asked wasn't this round's call to make — noted here as a gap, not silently worked
around.

## Recommendation

**Finding 1 is worth fixing before this release reaches real users** — it's a genuine, silent
data-loss path for anyone who reloads the page during a network blip, which is an ordinary thing
to do, not an edge case. Findings 2 and 3 need no action (2 is harmless by design; 3 is cosmetic
and the toast already carries the correct message) but are recorded here for completeness. Every
other security-hardening item verified on the web side — logout revocation, hex-color validation,
all three new size/quota caps, and the resend cooldown — works exactly as the release intends.
