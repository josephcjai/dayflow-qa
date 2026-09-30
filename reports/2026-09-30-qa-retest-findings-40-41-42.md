# DayFlow QA — Retest of Findings 40, 41, 42 — 2026-09-30

The dev team pushed a same-day fix (`d4fd8ef`, "fix(header,grid,templates): fix header uncompaction,
quick-edit save persistence, and delete template modal (Findings 40, 41, 42)") directly addressing all
three findings from this morning's report. This round pulls it, verifies each fix live against the exact
mechanism previously diagnosed (not just the reported symptom), and updates the permanent test suite to
match.

**Verdict: all three findings are genuinely fixed, verified live. No new defects found.** One bonus fix
in the same commit (an `alert()` in template-name validation, the same native-dialog anti-pattern as
Finding 42) was also caught and given test coverage, since it's new testable behavior from this commit even
though it wasn't a separately filed finding.

| | |
|---|---|
| **Prepared** | 2026-09-30 |
| **Commit tested** | `d4fd8ef205f5883fc39a5a2103b1806c6830f34a` (`main`) |
| **Previous pin** | `6594984ed1c14659041815facc683cb7aff79e17` |
| **Environment** | `dayflow-qa` isolated stack, plus the opt-in `NODE_ENV=production` containers |

## Summary of results

**Regular suite: 212 checks passing** (127 API + 85 E2E across 8 batches), run twice with identical
results — **zero known-defect markers remain** for Findings 40/41/42 (all converted to normal tests).
**Production-mode suite: 14/14.** `contract:check` and `schema:check` clean (this commit is frontend-only,
no API changes). Cache-busting: `?v=2.9.14` bumped correctly across all 38 references.

| # | Item | Verdict |
|---|---|---|
| **40** | Compacted header never releases at any width | ✅ **Fixed, confirmed live** |
| **41** | Grid quick-edit saves silently lose data on failure | ✅ **Fixed, confirmed live** |
| **42** | Delete-template uses a native dialog, not the app theme | ✅ **Fixed, confirmed live** |
| — | Bonus: empty-template-name validation used `alert()` | ✅ Also fixed, same commit |

---

## Finding 40 (was High) — confirmed fixed

**The fix.** The release branch of `initHeaderLayoutManager()` no longer measures the
`justify-content: space-between`-pinned edge. It now computes real slack directly:

```js
const availableWidth = header.clientWidth - (paddingLeft + paddingRight);
const brandWidth = brand.getBoundingClientRect().width;
const navWidth = nav.getBoundingClientRect().width;
const actionsWidth = headerActions.getBoundingClientRect().width;
let slack = availableWidth - (brandWidth + navWidth + actionsWidth);
```

Each release step now checks `slack >= delta + 28` instead of the old, permanently-unsatisfiable
`currentEdge + delta <= windowWidth - 28`. This directly targets the root cause diagnosed this morning:
measuring actual unused space inside the header instead of an edge position that `space-between` keeps
pinned to the viewport regardless of width.

**Confirmed live.** Compacted the header at 1620px (a display name long enough to trip `actions-compact`
under the current build), then widened to 1900px:

| Step | Width | Header classes |
|---|---|---|
| Compact | 1620px | `actions-compact` |
| Widened | **1900px** | **(released — no compact classes)** |

**One re-test note, not a new finding.** My original repro used 1350px as the starting (compact) width.
Under the fixed build, 1350px no longer compacts this display name at all — the corrected width math
means this specific name/width combination genuinely doesn't overflow anymore, so there's nothing to
release. This isn't evasive; it's just a different point in the same state space. I re-swept a range of
widths (800–1800px) to find one that still reliably compacts under the current build (1600–1650px does),
and re-ran the release test from there. I could not get `nav-compact` to engage at all for any
width/name-length combination tried in the realistic range (it either resolves via `actions-compact` alone,
or via CSS's own `≤1315px` breakpoint) — the original finding's "both classes stuck together" scenario
appears to have been specific to the old buggy release logic; the fix's slack calculation is generic to
either class, so I'm confident this isn't a gap, but noting it for the record since I couldn't reproduce that
exact combined state this round.

**Test updated.** `e2e/header-layout.spec.ts`'s Finding 40 `test.fail()` converted to a normal test, using
the corrected 1620px→1900px repro. Stable across two runs.

## Finding 41 (was High) — confirmed fixed

**The fix** is more thorough than a minimal patch — it's the same durable pattern this project's Notes
save-behavior fix used (Findings 08-12), applied here directly:

1. **Await before toasting.** All three quick-edit functions (and, as a bonus, the original full-modal
   `saveSlotTask()` in `modal.js`, which had the same underlying gap without ever having a false-success
   toast) now `await ApiClient.saveSlot(...)` and only show the success toast if it returns `true`. On
   failure, a new warning toast appears: *"⚠️ Server save failed. \[X\] updated locally."*
2. **Persistent pending-save tracking.** A new `pendingSlotSaves` map, mirrored to its own `localStorage`
   key, records any slot whose save hasn't yet been confirmed by the server.
3. **The reload-time sync now protects pending edits.** `syncWeekDataWithApi()` — which runs on every
   reload — merges pending-save slots over the server's response instead of trusting the server
   unconditionally, and auto-retries the save for anything still pending. So an edit made during an outage
   survives a reload during the outage, and self-heals (silently re-saves and clears itself) once the
   server recovers.

**Confirmed live**, repeating the exact repro from this morning's report (abort `**/api/schedule/slot`,
make the edit, unroute, reload) for all three quick-edit paths:

| Save path | Toast on failure | Survives reload |
|---|---|---|
| Status change | "⚠️ Server save failed..." | ✅ Survives |
| Inline title edit | "⚠️ Server save failed..." | ✅ Survives |
| Inline duration edit | "⚠️ Server save failed..." | ✅ Survives |

All three `test.fail()` markers in `e2e/grid-quick-actions.spec.ts` showed "expected to fail, but passed"
before conversion. Converted to normal tests, now also asserting the new warning toast appears (new,
meaningful behavior worth locking in, not just the absence of the old bug). Stable across two full-suite
runs.

## Finding 42 (was Low) — confirmed fixed

**The fix.** `.delete-day-template-btn` now opens a new `#deleteDayTemplateConfirmModal`, built with the
exact same markup pattern (`.modal-card-confirm`, `.confirm-icon-badge`, `.confirm-actions`) as the app's
other four delete-confirmation modals, with matching "Keep Template" / "Yes, Delete Template" buttons.

**Confirmed live**, and extended the check beyond the original finding: no `dialog` event fires on delete
(confirming it's the themed modal, not a disguised native one), **Cancel correctly keeps the template**,
and **Confirm correctly deletes it** with a themed toast ("🗑️ Deleted template...") rather than any dialog.

**Bonus fix in the same commit, not separately filed:** saving a new template with an empty name
previously called `alert('Please enter a template name.')` — the identical native-dialog anti-pattern as
Finding 42, just in a different spot. It's now a themed error toast. Caught while re-reading the diff for
Finding 42 and confirmed live; given a permanent test since it's new, real, testable behavior from this
commit.

`e2e/day-templates.spec.ts`'s Finding 42 `test.fail()` converted to a normal test (extended to cover
Cancel and Confirm, not just "no dialog"), and a new test added for the empty-name-validation toast. Stable
across two runs.

## Method

Read the fix commit's diff directly (`git diff <previous-pin> d4fd8ef`) before touching any test, which is
what surfaced the bonus `alert()`→toast fix in `settings.js` that wasn't mentioned in the commit message's
three bullet points. For each finding, re-ran the exact original `test.fail()` repro first and confirmed
"expected to fail, but passed" before converting anything — a converted marker that never actually failed
first proves nothing. For Finding 40, when the original 1350px repro width no longer reproduced compaction
at all, treated that as a fact to investigate rather than a reason to force the old width to "work" — swept
a wide range of widths and confirmed the underlying mechanism (slack-based release) with the width that
does still compact, rather than assuming the fix was incomplete just because one specific parameter
combination changed. For Finding 41, verified not just "does the toast wording change" but the actual
mechanism the fix commit describes (pending-save persistence + reload-time merge + auto-retry) by reading
`state.js`'s diff before writing any assertion. For Finding 42, extended the test past the minimum bar
("no native dialog") to cover the full Cancel/Confirm flow, since a themed modal that opens but doesn't
work correctly on Cancel or Confirm would be a regression the original finding's narrow repro wouldn't have
caught.
