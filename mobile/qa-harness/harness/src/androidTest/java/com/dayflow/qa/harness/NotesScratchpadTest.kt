package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * Phase 11 (Notes/Markdown scratchpad) — the "Notes" sub-tab of `TodosScreen.kt`
 * (`TodosViewModel`'s noteSheets/activeSheetId/activeContent state), previously never opened by
 * any automated test. Covers editing a note and toggling Preview (confirming real Markdown
 * rendering happened, not just that the raw text is still on screen), the explicit Save button,
 * and switching between sheets (confirming each sheet's content stays genuinely distinct, both
 * in-memory and after navigating away and back).
 *
 * Every test registers its own disposable account and reaches the Notes tab via the bottom nav's
 * "Todos" item (`MainActivity.kt`'s `NavigationBarItem`, label "Todos") then the "Notes" sub-tab
 * pill inside `TodosScreen.kt` — a plain `Scaffold` screen, not a `ModalBottomSheet`, so none of
 * the UP-scroll-dismiss care other phases' bottom sheets needed applies here; `pollUntilVisible`
 * is used freely.
 *
 * The note editor's `OutlinedTextField` uses a separate `placeholder`, not Compose's `label`
 * parameter, so it is unaffected by either of the two `label`-only bugs `findInputFieldBelowLabel`
 * documents (Phase 9) — it is simply the one `EditText` on screen whenever Edit mode is active,
 * found directly rather than through that helper.
 *
 * **Known gap, not covered by this file**: adding a custom note sheet and deleting it. The sheet
 * tab row (5 default sheets + "+ Add Sheet") overflows a single screen width and needs horizontal
 * scrolling to reach "Sprint Backlog", "Quick Scratchpad", or "Add Sheet" — and every
 * gesture-injection approach tried against this specific `Modifier.horizontalScroll` Row
 * (`UiObject2.scroll()`, `UiDevice.swipe()` at several distances and with content-anchored start
 * coordinates, a shelled `input swipe` command with its output stream properly drained, and
 * `UiObject2.swipe()` on the row object itself) converged on the identical short-of-target scroll
 * position, despite two *manual* `adb shell input swipe` gestures (run outside the instrumented
 * process, verified by screenshot) reliably scrolling the same row all the way to reveal
 * "+ Add Sheet". This points at something about gesture injection from inside this specific
 * instrumented test process on this row, not a parameter-tuning problem — flagged as a dev/tooling
 * finding rather than spending further effort chasing it here. This test file instead stays
 * entirely within the three sheets already visible without any scrolling (Weekly Journal, Daily
 * Journal, Tech & Architecture), which is sufficient to prove sheet-switching keeps each sheet's
 * content genuinely distinct — the add/delete-custom-sheet flow itself remains unverified by
 * automation.
 */
@RunWith(AndroidJUnit4::class)
class NotesScratchpadTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun openNotesTab(device: UiDevice) {
        TestSupport.clickExactText(device, "Todos")
        assertTrue(
            "Expected the Todos screen to open",
            device.wait(Until.hasObject(By.textContains("Weekly Todos & Strategy")), 10_000)
        )
        TestSupport.clickExactText(device, "Notes")
        assertTrue(
            "Expected the Notes & Scratchpad sub-tab to open",
            device.wait(Until.hasObject(By.textContains("Multi-sheet Markdown journal")), 10_000)
        )
    }

    /** The note editor's single content field — only present while Edit mode (not Preview) is active. */
    private fun noteEditorField(device: UiDevice): UiObject2 {
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 8_000)
        assertTrue("Expected the note editor's text field", field != null)
        return field!!
    }

    @Test
    fun editingANoteAndTogglingPreviewRendersTheMarkdownDistinctlyFromTheRawSource() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Notes QA",
            "notes-preview-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        openNotesTab(device)

        noteEditorField(device).text = "# QA-NOTE-HEADING\n\nQA-NOTE-BODY-TEXT"

        // UPDATE 2026-12-14 (commit 4fc2b03): the Edit/Preview view-switcher dropped its emoji
        // prefix as part of a layout-alignment pass ("👁️ Preview" -> a separate Icon + plain
        // "Preview" text; same for "✏️ Edit" below) — purely cosmetic, same toggle behavior.
        TestSupport.clickExactText(device, "Preview")
        assertTrue(
            "Expected the rendered heading to appear without its markdown '#' prefix",
            device.wait(Until.hasObject(By.text("QA-NOTE-HEADING")), 8_000)
        )
        assertFalse(
            "Expected the raw '# QA-NOTE-HEADING' markdown source to not appear verbatim once rendered",
            device.hasObject(By.textContains("# QA-NOTE-HEADING"))
        )
        assertTrue(
            "Expected the body text to still be visible in Preview",
            device.hasObject(By.textContains("QA-NOTE-BODY-TEXT"))
        )

        TestSupport.clickExactText(device, "Edit")
        assertTrue(
            "Expected the raw markdown source (with its '#' prefix) to be back once in Edit mode",
            device.wait(Until.hasObject(By.textContains("# QA-NOTE-HEADING")), 8_000)
        )

        TestSupport.clickExactText(device, "Save")
        assertTrue(
            "Expected the save-status pill to report Saved",
            device.wait(Until.hasObject(By.textContains("Saved")), 8_000)
        )
    }

    @Test
    fun switchingBetweenNoteSheetsPreservesEachSheetsOwnDistinctContent() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Notes QA",
            "notes-sheets-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        openNotesTab(device)

        assertTrue(
            "Expected the default active sheet to be the Weekly Journal with its own default content",
            device.wait(Until.hasObject(By.textContains("Weekly Focus & Objectives")), 8_000)
        )

        // "Daily Journal" and "Tech & Architecture" both sit within the sheet tab row's initial,
        // unscrolled viewport (unlike "Sprint Backlog"/"Quick Scratchpad"/"Add Sheet" further
        // right — see this file's own class doc for why reaching those isn't automated here), so
        // no scrolling is needed to reach either.
        TestSupport.clickExactText(device, "Tech & Architecture")
        assertTrue(
            "Expected switching sheets to show the Tech sheet's own distinct default content",
            device.wait(Until.hasObject(By.textContains("System Architecture & Notes")), 8_000)
        )
        assertFalse(
            "Expected the previous sheet's content to be gone after switching",
            device.hasObject(By.textContains("Weekly Focus & Objectives"))
        )

        noteEditorField(device).text = "# QA-TECH-EDIT\n\nUnique tech note content."
        TestSupport.clickExactText(device, "Save")
        assertTrue(
            "Expected the save-status pill to report Saved",
            device.wait(Until.hasObject(By.textContains("Saved")), 8_000)
        )

        TestSupport.clickExactText(device, "Daily Journal")
        assertTrue(
            "Expected the Daily Journal sheet's own distinct content, not the edited Tech content",
            device.wait(Until.hasObject(By.textContains("Daily Reflection")), 8_000)
        )
        assertFalse(
            "Expected the Tech sheet's edited content to not leak into the Daily Journal sheet",
            device.hasObject(By.textContains("QA-TECH-EDIT"))
        )

        TestSupport.clickExactText(device, "Tech & Architecture")
        assertTrue(
            "Expected the Tech sheet's edit to have persisted after navigating away and back",
            device.wait(Until.hasObject(By.textContains("QA-TECH-EDIT")), 8_000)
        )
    }
}
