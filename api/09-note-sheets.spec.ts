/**
 * Added 2026-09-07 for the new multiple-categorized-note-sheets feature
 * (`schedule_weeks.note_sheets` JSONB, commit 6fb7686) — replacing the single weekly scratchpad
 * with up to N named/iconed sheets, one of which (`id: 'journal'`) still mirrors the legacy
 * `weekly_notes` column for backward compatibility. Default shape and sync behavior confirmed
 * live against the running stack while writing this file.
 *
 * One shared user for most of the file (via beforeAll), each test using its own `weekStart` so
 * sharing a user doesn't let one test's saved sheets bleed into another's "brand new week" checks.
 * Only the cross-user test needs two genuinely separate registrations. See
 * 07-date-bounds.spec.ts's header for why this matters for the suite's shared rate-limit budget.
 *
 * UPDATE 2026-12-09: added tests for the new application-level size caps from commit 839d2b2's
 * security-hardening release (H1/H3) — `MAX_SHEET_CONTENT_CHARS` (50,000 chars/sheet or per daily
 * entry), `MAX_NOTES_TOTAL_BYTES` (150,000 bytes serialized across all sheets), and
 * `MAX_NOTE_SHEETS_PER_WEEK` (20 sheets). All three reject with a clean 4xx (413 for the two size
 * caps, 400 for the sheet-count cap) rather than silently truncating user content — confirmed by
 * reading todoRoutes.ts's `POST /todos/notes` handler directly.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerTestUser, type TestUser } from '../shared/testUser.js';

const DEFAULT_SHEET_IDS = ['journal', 'tech', 'backlog', 'scratchpad'];

describe('note sheets', () => {
  let user: TestUser;
  beforeAll(async () => {
    user = await registerTestUser();
  });

  it('a brand-new week with no saved notes synthesizes the 4 default sheets', async () => {
    const view = await user.client.get('/todos/week/2026-09-07');

    expect(view.status).toBe(200);
    expect(view.body.noteSheets).toHaveLength(4);
    expect(view.body.noteSheets.map((s: any) => s.id)).toEqual(DEFAULT_SHEET_IDS);
    expect(view.body.noteSheets.every((s: any) => s.isDefault === true)).toBe(true);
  });

  it('saving custom noteSheets round-trips every field exactly, including emoji icons', async () => {
    const weekStart = '2026-09-14';
    const sheets = [
      { id: 'journal', title: 'Weekly Journal', icon: '📓', content: 'Monday reflections', isDefault: true },
      { id: 'tech', title: 'Tech & Architecture', icon: '💻', content: 'Chose Postgres over Mongo', isDefault: true },
      { id: 'custom1', title: 'Sprint Retro', icon: '🚀', content: 'Went well: shipped on time', isDefault: false },
    ];

    const saved = await user.client.post('/todos/notes', { weekStart, noteSheets: sheets });
    expect(saved.status).toBe(200);

    const view = await user.client.get(`/todos/week/${weekStart}`);
    expect(view.body.noteSheets).toHaveLength(3);
    const journal = view.body.noteSheets.find((s: any) => s.id === 'journal');
    const custom = view.body.noteSheets.find((s: any) => s.id === 'custom1');
    expect(journal.content).toBe('Monday reflections');
    expect(journal.icon).toBe('📓'); // exercises real UTF-8 round-trip, not just ASCII
    expect(custom.title).toBe('Sprint Retro');
    // UPDATE 2026-12-09: commit 839d2b2's new noteSheets sanitizer (todoRoutes.ts) spreads
    // `isDefault` into the cleaned sheet only when truthy, so an explicit `isDefault: false` is now
    // omitted from the stored/returned object (`undefined`) rather than kept as a literal `false`.
    // Confirmed harmless: the only client-side read (src/js/notes.js:1422) is `if (!sheet.isDefault)`,
    // a falsy check that treats `undefined` and `false` identically — so this is a benign API
    // contract change, not a functional regression. Assertion loosened to match.
    expect(custom.isDefault).toBeFalsy();
  });

  it("the journal sheet's content syncs into the legacy `notes` field", async () => {
    const weekStart = '2026-09-21';
    await user.client.post('/todos/notes', {
      weekStart,
      noteSheets: [
        { id: 'journal', title: 'Weekly Journal', icon: '📓', content: 'This should appear in legacy notes too', isDefault: true },
        { id: 'tech', title: 'Tech & Architecture', icon: '💻', content: 'irrelevant to legacy notes', isDefault: true },
      ],
    });

    const view = await user.client.get(`/todos/week/${weekStart}`);
    expect(view.body.notes).toBe('This should appear in legacy notes too');
  });

  it('legacy-only save (plain `notes` string, no noteSheets) still works for backward compatibility', async () => {
    const weekStart = '2026-09-28';
    const saved = await user.client.post('/todos/notes', { weekStart, notes: 'Just the old-style notes' });
    expect(saved.status).toBe(200);

    const view = await user.client.get(`/todos/week/${weekStart}`);
    expect(view.body.notes).toBe('Just the old-style notes');
    // No noteSheets were ever saved for this week, so the default set is synthesized again —
    // confirming a legacy-only save doesn't corrupt or block the sheets feature.
    expect(view.body.noteSheets.map((s: any) => s.id)).toEqual(DEFAULT_SHEET_IDS);
  });

  it('a single sheet over 50,000 characters is rejected with 413, naming the offending sheet', async () => {
    const weekStart = '2026-12-01';
    const res = await user.client.post('/todos/notes', {
      weekStart,
      noteSheets: [{ id: 'journal', title: 'Too Big', icon: '📓', content: 'x'.repeat(50001) }],
    });
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/too big/i);
    expect(res.body.error).toMatch(/50,000-character limit/);
  });

  it('exactly 50,000 characters in a sheet is accepted (boundary is inclusive)', async () => {
    const weekStart = '2026-12-02';
    const res = await user.client.post('/todos/notes', {
      weekStart,
      noteSheets: [{ id: 'journal', title: 'Exactly At Limit', icon: '📓', content: 'x'.repeat(50000) }],
    });
    expect(res.status).toBe(200);
  });

  it('a dailyContent entry over 50,000 characters is rejected with 413 as well', async () => {
    const weekStart = '2026-12-03';
    const res = await user.client.post('/todos/notes', {
      weekStart,
      noteSheets: [{ id: 'journal', title: 'Daily Overflow', icon: '📓', content: 'fine', dailyContent: { '2026-12-03': 'y'.repeat(50001) } }],
    });
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/daily note/i);
  });

  it('several sheets each under the per-sheet cap, but summing past 150,000 bytes total, are rejected with 413', async () => {
    const weekStart = '2026-12-04';
    const sheets = [0, 1, 2, 3].map((i) => ({ id: `big${i}`, title: `Big Sheet ${i}`, icon: '📚', content: 'z'.repeat(45000) }));
    const res = await user.client.post('/todos/notes', { weekStart, noteSheets: sheets });
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/payload exceeds maximum allowed size/i);
  });

  it('more than 20 note sheets in one save is rejected with 400, not truncated', async () => {
    const weekStart = '2026-12-05';
    const sheets = Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, title: `Sheet ${i}`, icon: '📝', content: '' }));
    const res = await user.client.post('/todos/notes', { weekStart, noteSheets: sheets });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/maximum 20 note sheets/i);
  });

  it("cross-user: B's GET never includes any of A's note sheet content", async () => {
    const weekStart = '2026-10-05';
    const userA = await registerTestUser();
    const userB = await registerTestUser();

    await userA.client.post('/todos/notes', {
      weekStart,
      noteSheets: [{ id: 'journal', title: 'Weekly Journal', icon: '📓', content: "A's private journal entry", isDefault: true }],
    });

    const bView = await userB.client.get(`/todos/week/${weekStart}`);
    const bJournal = bView.body.noteSheets.find((s: any) => s.id === 'journal');
    expect(bJournal?.content ?? '').not.toContain("A's private journal entry");
    expect(bView.body.notes ?? '').not.toContain("A's private journal entry");
  });
});
