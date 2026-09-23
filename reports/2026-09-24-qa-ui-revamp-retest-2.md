# DayFlow QA — UI Revamp Retest 2 — 2026-09-24

Second retest against the dev team's reply to the first retest
(`temp/2026-09-24-qa-ui-revamp-retest-reply.md`). One commit landed: `06b91a1` ("fix(responsive):
resolve 1024-1228px header overflow, 320px button clipping, and seed demo content"). Same brief as
last round, repeated because it keeps paying off: sweep continuously, don't just re-check the
widths the dev team happened to spot-check, because **no useful control should ever be hidden when
the browser is resized** — and specifically check the *edges* of any new breakpoint, since that's
exactly where this bug has hidden twice already.

**Verdict: the header-overflow bug (Findings 29 and 33) is genuinely fixed. But this same commit
introduced a new, more serious regression (Finding 35, High) at the single most common desktop
width there is — 1280px, which is both Playwright's own default test viewport and one of the most
common real laptop/browser widths in the world.** At that width, the top navigation overflows its
own container and visually spills under the header's user avatar badge, which then intercepts
clicks meant for the Settings tab (and, from the same mechanism, likely Notes & Todo too). This is
exactly why the *existing*, previously-green `change-password.spec.ts` suite — which runs at the
default viewport and has passed every round until now — started failing on its very first click.
Also new this round: the demo-mode content seeding is broken for 3 of its 4 content types.

| | |
|---|---|
| **Prepared** | 2026-09-24 |
| **Commit tested** | `06b91a19c07b1b339fceca0ce20c2f0f2033ba68` (`main`, two commits past tag `v2.4.1`) |
| **Previous pin** | `5db4afee92491506aec086ec32a35563e8272a2b` |
| **Dev reply reviewed** | `temp/2026-09-24-qa-ui-revamp-retest-reply.md` |
| **Environment** | `dayflow-qa` isolated stack |

## Summary of results

**Regular suite: 184 checks passing** (126 API + 58 E2E), each run twice. 9 of the E2E checks are
known-defect markers (`test.fail`): 2 new ones for Finding 35, 3 new ones for Finding 34, and 4
**pre-existing tests in `change-password.spec.ts`** newly converted to known-defect markers because
Finding 35 genuinely broke them — not test bugs, a real regression against previously-passing
coverage. `contract:check` and `schema:check` clean.

| # | Item | Claimed | QA verdict |
|---|---|---|---|
| **29** | Header overflow, relocated to 1024–~1227px | Resolved | ✅ **Fixed** — verified with a 4px-step sweep (316–1440px), including both new breakpoint edges (1140/1141px, 1279/1280px) |
| **33** | 320px header button clipping | Resolved | ✅ **Fixed** — confirmed with a ~5.6px safety margin at 320px |
| **U-1 polish** | Quick-day pill dual-active flicker | Resolved | ✅ **Fixed** — confirmed exactly 1 active pill at all times, including mid-animation |
| **Demo content** | Empty demo schedule/habits/todos/notes | "Resolved" (seeded) | ❌ **Broken for 3 of 4 content types** — Finding 34 (new, Medium) |
| **Ver** | Cache-busting version bump | Bumped to `2.9.4` | ✅ **Fixed** — confirmed, no stale `2.9.3` references anywhere |
| **—** | *(not claimed — found this round)* | — | ❌ **Finding 35 (new, High):** nav buttons overlap the user badge and become unclickable at 1280–~1330px, breaking 4 previously-passing tests |

---

## Finding 35 (NEW, High) — Top nav overlaps the user badge at 1280px–~1330px

**Severity:** High · `src/css/styles.css` — unconditional (not inside any `@media` query) rules
added this commit

While fixing Finding 29, this commit added four CSS properties to the header's *base*, always-on
rules — not inside any breakpoint:

```css
.brand          { flex-shrink: 0; }              /* NEW */
.view-nav       { flex-shrink: 1; min-width: 0; } /* NEW */
.header-actions { flex-shrink: 0; }               /* NEW */
```

The intent is reasonable (let the nav give up space first when the header is tight). The problem:
`.nav-btn` children have no shrink, wrap, or truncation behavior of their own. So when `.view-nav`
is squeezed below its content's natural width, its five buttons don't get smaller — they just
overflow their own container's box and spill visually into whatever sits next to it, which is
`.header-actions` (protected by `flex-shrink: 0`, so it never gives ground). Confirmed live at
1280×720 with a freshly registered account:

```
.view-nav box width:      513.2px
.view-nav content needs:  563px      ← squeezed 50px below what it actually needs
Settings button right edge: 824.7px
.header-actions left edge:  733.0px  ← the overlap: Settings' box extends ~92px into header-actions
```

This reproduces from **1280px up to ~1330px** — confirmed by sweeping in 5px steps and checking
where the Settings button's right edge stops exceeding `.header-actions`' left edge. It is
**display-name-length dependent**: a short name (5 characters, used in an early manual check) left
enough of the button's clickable center point exposed that a real click still landed; this suite's
own fixture default (`'QA E2E User'`, 11 characters — a perfectly ordinary length) makes
`#userBadge` wide enough to cover the button's center too, so a real click genuinely fails:

```
page.click: Timeout 5000ms exceeded.
  - waiting for locator('.nav-btn[data-view="settings"]')
  - <div id="userBadge" class="user-badge">…</div> intercepts pointer events
```

A screenshot at exactly 1280×720 (this suite's default desktop viewport) shows it plainly — the
word "Settings" is visibly truncated and covered by the user's name badge sitting on top of it.

**This is why 4 previously-passing tests in `change-password.spec.ts` started failing this round.**
That file runs at `playwright.config.ts`'s default viewport (1280×720 — Playwright's own
`devices['Desktop Chrome']` default) and clicks `.nav-btn[data-view="settings"]` directly, exactly
the interaction this regression breaks. This is not a test-suite artifact: it is the existing
regression suite doing exactly its job and catching a real, newly-introduced defect the moment it
shipped — one that also, going by the exact width, most likely affects a meaningful share of real
users on a 1280–1330px-wide window right now.

**Impact:** on one of the most common desktop/laptop widths in existence, a signed-in user with an
ordinary-length display name cannot open Settings by clicking it. The same mechanism likely also
partly covers the adjacent "Notes & Todo" tab, though Settings is the one confirmed unclickable via
a real click in this round's testing.

**Suggested fix:** don't let `.view-nav` compress below its own content's width without also
letting its buttons shrink/truncate/wrap — either remove `min-width: 0` from `.view-nav` and let the
header instead move into its existing icon-only compact mode earlier (there's already a `<=1279px`
breakpoint for exactly this), or add real shrink/truncation handling to `.nav-btn` (e.g., hide each
button's own label at a container-query-style threshold) so overflow can't happen even when the
nav is compressed.

Two `test.fail` markers are included in `e2e/responsive-ui.spec.ts` (one reproduces the real click
failure directly with the exact fixture display name; the other sweeps 1280–1349px checking for
overlap between the Settings button and `.header-actions`). The 4 broken tests in
`change-password.spec.ts` are now also `test.fail`-marked, with a file-header note explaining why —
deliberately not worked around with a different click target, since the whole point is that this
breaks the *real* interaction a user would perform.

## Findings 29 & 33 — Header overflow: CONFIRMED FIXED

**Verification method (deliberately stricter than the dev team's own table):** their reply's
verification table spot-checks 1024/1100/1200/1224/1280px — none of which land exactly on either
*new* breakpoint this fix introduces (`<=1279px`, `<=1140px`). Given the bug has now hidden at an
untested breakpoint edge twice in a row, this round's sweep specifically targeted those edges:

- Full sweep: 316px to 1440px, **every 4px** (finer than either previous round's 8px step),
  checking `document.documentElement.scrollWidth` vs. `clientWidth` at each width, with a 150ms
  settle wait after each resize.
- Explicit edge checks: 1140px, 1141px, 1279px, 1280px, plus the full 320px/300px/310px
  neighborhood.

**Result: zero page-level overflow anywhere in the swept range.** Both the relocated Finding 29
(1024–1227px) and Finding 33 (320px) are genuinely fixed for the specific "does the header fit the
viewport" question this sweep checks. (Finding 35 above is a *different* kind of bug — an internal
overlap between two header children that never causes the page itself to overflow, which is exactly
why this same sweep didn't catch it; a dedicated overlap check was needed and has now been added.)

**A note on our own process, not a product issue:** an early, faster version of this round's sweep
(40ms settle time between viewport resizes, versus the 150ms used for the result above) briefly
flagged 316px and 320px as still broken. Isolating those two widths and re-checking with longer
settle times (up to 1000ms) showed zero clipping at either — this was resizing faster than a CSS
transition could settle before measuring, not a real defect. Re-ran the full sweep at 150ms and got
a clean result across all 282 checked widths. Noted here rather than silently corrected, consistent
with how this project handles its own testing mistakes.

Both `test.fail` markers in `e2e/responsive-ui.spec.ts` are now normal passing tests, and the
regression-guard sweep test no longer needs to exclude any "known-bad window" — it now covers the
full realistic range (316px–1440px, including both breakpoint edges) unconditionally.

## Usability Polish U-1 — Quick-day pill dual-active flicker: CONFIRMED FIXED

Verified live at tablet width (900px): clicked a day pill and checked the active-pill count both
immediately (50ms, mid-scroll-animation) and after the animation fully settles (700ms) — exactly
one pill is active at both points. The `isNavPillScrolling` lock correctly suppresses the
scroll-position listener's own active-pill recalculation while a click-triggered scroll is in
flight.

## Finding 34 (NEW, Medium) — Demo-mode seeded content renders incorrectly for 3 of 4 content types

**Severity:** Medium · `src/js/state.js`'s `ensureSampleDataForCurrentWeek()`

The dev reply's fix for the "empty demo shell" follow-up from the last round seeds schedule slots,
habits, todos, and a journal note — but the seed data doesn't match the shape each renderer
actually reads, so most of it displays wrong or broken rather than not displaying at all. Verified
live at `/?demo=true` for each of the four content types:

| Content type | Seed uses | Renderer reads | Result |
|---|---|---|---|
| Schedule slots | `plannedDuration`, `actualDuration` | `planned`, `actual` (`grid.js`) | Every seeded slot shows the generic **"30m \| 0m"** default instead of its real duration |
| Habit log | `category`, `targetDays`, `history` | `pts`, `time` (`habits.js`) | Every row literally renders **"+undefined pts"** and a **"—"** timestamp |
| Journal note | `weekData.noteSheets[0].content` set directly | (unclear — see below) | Content never reaches the editor; confirmed via `localStorage`: `journal` sheet's `contentLen: 0` |
| Todos | `{id, text, priority, category, dueDate, completed}` | Same shape (matches `ApiClient.addTodo`'s real response) | ✅ **Renders correctly** — the one seed that happens to match its consumer's shape |

The habit log result is the most visible: "+undefined pts" is a literal, unmistakable
programmer-error string, not a subtle mismatch — anyone opening demo mode and clicking into Habit
Ledger sees it immediately in the "Habit History Log" table. The schedule-slot duration mismatch is
more subtle (the task titles and categories DO show correctly — only the "30m | 0m" badge is
wrong) but still visibly generic across every seeded slot. The journal note issue means the
"Weekly Journal & Scratchpad" panel — one of the four things the reply specifically says demo mode
now showcases — is empty on load, same as before this fix, just without an obvious reason why.

**Not fully root-caused on our end** (black-box testing convention — we verify behavior, not step
through server/client internals line by line beyond what's needed to name a location): the journal
content mismatch in particular could be the seed running before the editor's own initial-render
step, which may write the (empty) textarea's current value back into state and clobber the seed —
but that's a hypothesis, not confirmed. Worth a look on the dev side.

**Impact:** demo mode now stays up reliably (Finding 30 remains fixed) and one of four content
categories (todos) genuinely showcases the product. The other three either look unfinished (empty
journal, generic durations) or actively broken ("undefined pts"), which undercuts the entire point
of adding sample content in the first place — a visitor is now more likely to conclude the app has
a bug than that it has no data.

Three `test.fail` markers are included in `e2e/responsive-ui.spec.ts`, one per broken content type.

## Version bump: CONFIRMED FIXED

`?v=2.9.4` consistently applied across `index.html` and all ~20 internal ES module import
specifiers — same thorough check as last round, zero stale `2.9.3` references found anywhere.

---

## Usability & Aesthetic follow-up

Per this round's explicit brief, the primary usability lens was continuous-resize coverage. The
specific *page-level overflow* class of bug is now clean: no control was found hidden or clipped at
any of the 282 widths checked between 316px and 1440px for that failure mode. But Finding 35 shows
the same underlying principle — "no useful control should ever be hidden when the browser is
resized" — has a second failure mode that overflow-checking alone doesn't catch: two elements can
each individually fit the viewport while still overlapping *each other*. Both checks now have
dedicated, permanent coverage in `e2e/responsive-ui.spec.ts`.

The demo-mode content issue (Finding 34) is the other open usability-adjacent item: the *intent*
(showcase a populated, realistic dashboard) is sound and worth keeping, but its current execution
actively hurts first impressions for 3 of 4 sections. If this ships as-is, a visitor's first
experience of "Habit Ledger" in demo mode is a table full of "+undefined pts" — worse, from a pure
first-impressions standpoint, than the empty state it replaced.

## Method

Diffed the single new commit (`06b91a1`) file-by-file before verifying anything, including the base
(non-media-query) CSS rules — which is exactly where Finding 35 was hiding, and easy to miss if only
the new `@media` blocks are read closely. For Findings 29 and 33, used a finer sweep (4px steps vs.
the previous round's 8px) and explicitly targeted the two new breakpoints' own edges (1140/1141px,
1279/1280px). Caught and corrected a false positive in our own sweep script before trusting its
result, by isolating the flagged widths and re-testing with progressively longer settle times.
Finding 35 was found by the *existing* regression suite failing outright, not by this round's new
sweep — a reminder that a full regression run is doing real work here, not just confirming what's
already known; it was then root-caused by reading the diff's unconditional CSS changes, reproduced
with direct geometry measurements, and confirmed display-name-length-dependent by testing with both
a short name and this suite's actual fixture name. For Finding 34, checked each of the four seeded
content types against its actual renderer's field reads (`grid.js`, `habits.js`), then confirmed
each predicted mismatch live — including inspecting `localStorage` directly for the journal-content
issue, since the on-screen symptom (empty editor) was ambiguous between "never seeded" and "seeded
then cleared" without checking the persisted state directly.

`e2e/responsive-ui.spec.ts` updated: Finding 29 and 33's `test.fail` markers converted to normal
tests, the regression-guard sweep widened to the full range without exclusions, two new `test.fail`
markers added for Finding 35 (a direct click reproduction and an overlap sweep), and three new
`test.fail` markers added for Finding 34. `e2e/change-password.spec.ts` updated: its 4
Finding-35-affected tests marked `test.fail` with a file-header explanation, and their
`.nav-btn[data-view="settings"]` clicks given an explicit 5-second timeout — without it, the click's
default actionability retry loop runs until the test's full 45-second timeout, which Playwright
records as a `timedOut` outcome rather than a `failed` one, and only the latter is compatible with
`test.fail()`'s expected-failure bookkeeping; confirmed this empirically (the 4 tests reported as
hard failures until the explicit timeout was added, then as expected failures immediately after,
stable across two runs). All new/changed tests run twice for stability. Full suite (API + all four
E2E batches) run twice.

## Recommended next steps

1. **Fix Finding 35 first.** It's the highest-severity, widest-blast-radius defect found in this
   entire engagement — it breaks basic navigation at an extremely common real desktop width, and it
   broke 4 previously-solid tests the moment it shipped.
2. Fix Finding 34's three field-name mismatches (schedule duration, habit pts/time) and investigate
   why the seeded journal content doesn't survive to the editor.
3. No action needed on 29, 33, U-1, or the version bump — all confirmed fixed and holding up under
   a stricter check than the original reports used.
