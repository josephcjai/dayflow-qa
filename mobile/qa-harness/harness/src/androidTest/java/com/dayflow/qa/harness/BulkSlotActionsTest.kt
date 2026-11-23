package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * Phase 10 (Multi-slot bulk actions) — ScheduleTimelineScreen.kt's selection mode and
 * ScheduleViewModel's bulk / copy / paste functions, previously exercised only by the dev team's
 * own use-case-level unit tests (BulkSlotActionsTest.kt, CopyPasteSlotActionsTest.kt under
 * app/src/test), never through the real UI end to end.
 *
 * Every test registers its own disposable account and stays anchored to "today", filling tasks
 * via the live CURRENT slot ("+ Log current task", unique on screen at any moment) or the first
 * composed empty "Available slot" row, for the same reason established since Phase 5: the
 * schedule screen's LazyColumn only composes rows near "now", so anything picked by a guessed
 * clock time risks not being in the tree at all without unreliable deep scrolling.
 *
 * Selection-mode entry always goes through the explicit "☑ Select" affordance (never a simulated
 * long-press), which — per ScheduleViewModel.enterSelectionMode — auto-selects whichever slot
 * already has a task if one exists on the day, giving every test a deterministic starting
 * selection count of 1 without needing to tap the just-filled row a second time.
 *
 * Confirmed by reading ScheduleViewModel/TokenManager together: selectAllCurrentDaySlots() always
 * calls DateTimeUtils.generateDaySlotKeys(date) with its default (0, 23) bounds, while the
 * rendered timeline uses whatever window TokenManager's timelineStartHourFlow/timelineEndHourFlow
 * currently hold. Those two happen to agree (both default to 0/23, 48 slots) for a brand-new
 * account, so "Select All" selecting 48 is exercising the intended behavior here, not a mismatch
 * — but the mismatch is real for any account that has customized the timeline window via Settings
 * (e.g. the "Work (9-18)" preset), where Select All would still silently select all 48 slots
 * instead of just the ~22 actually visible. Not asserted here (reproducing it depends on the
 * account also having a non-default Settings window, outside this phase's scope), but worth
 * flagging to the dev team alongside this phase's other findings.
 */
@RunWith(AndroidJUnit4::class)
class BulkSlotActionsTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun fillCurrentSlotTask(device: UiDevice, title: String) {
        TestSupport.clickExactText(device, "+ Log current task")
        // This session's AVD has been running under sustained heavy load (observed via
        // /proc/loadavg in the 10-14 range, well above the 24+-hour-uptime-but-otherwise-idle
        // baseline documented in Phase 9) — the TaskEditorBottomSheet (a ModalBottomSheet) was
        // observed twice taking longer than 10s to actually open under it. 25s gives real margin
        // without masking a genuine functional break, the same reasoning behind launchApp's own
        // generous 90s cold-start timeout.
        assertTrue(
            "Expected the Task Editor sheet to open with its Planned Task field",
            device.wait(Until.hasObject(By.text("Planned Task")), 25_000)
        )
        // The "Planned Task" label text can be in the tree (satisfying the wait above) slightly
        // before the EditText below it has actually laid out — observed under the same heavy
        // load as findInputFieldBelowLabel's one-shot lookup returning null right after the wait
        // succeeded. Give it a few retries rather than trusting the very first snapshot.
        var field: UiObject2? = null
        val deadline = System.currentTimeMillis() + 10_000
        while (field == null && System.currentTimeMillis() < deadline) {
            field = TestSupport.findInputFieldBelowLabel(device, "Planned Task")
            if (field == null) Thread.sleep(300)
        }
        assertTrue("Expected the Planned Task input field", field != null)
        field!!.text = title
        assertTrue(
            "Expected to scroll down to the Save Slot button",
            TestSupport.scrollUntilVisible(device, "Save Slot", maxSteps = 30, scrollPercent = 0.3f)
        )
        TestSupport.clickExactText(device, "Save Slot")
        assertTrue(
            "Expected \"$title\" to appear on the Schedule screen",
            TestSupport.pollUntilVisible(device, title)
        )
    }

    /**
     * Reads the "<n> selected" selection-mode header and returns n. Retries on
     * StaleObjectException — observed once right after tapping a slot's own title text to toggle
     * its selection: that same tap also triggers the header's recomposition (the count changing),
     * and the just-found node reference can be invalidated between `findObject` returning it and
     * `getText()` being called a moment later, the same class of race [TestSupport.submitLogin]
     * already retries around for its own repeatedly-recomposing target.
     */
    private fun parseSelectedCount(device: UiDevice): Int {
        var lastError: Throwable? = null
        repeat(10) {
            try {
                val node = device.wait(Until.findObject(By.textContains(" selected")), 8_000)
                    ?: throw IllegalStateException("Expected a \"<n> selected\" header to be visible")
                return node.text.trim().substringBefore(" ").toInt()
            } catch (e: androidx.test.uiautomator.StaleObjectException) {
                lastError = e
                Thread.sleep(300)
            }
        }
        throw lastError ?: IllegalStateException("Could not read the \"<n> selected\" header")
    }

    @Test
    fun enteringSelectionModeSupportsMultiSelectAndSelectAll() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Bulk Actions QA",
            "bulk-select-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-BULK-SEED-TASK")

        TestSupport.clickTextContains(device, "☑ Select")
        assertTrue(
            "Expected the selection header to appear",
            device.wait(Until.hasObject(By.textContains(" selected")), 8_000)
        )
        assertEquals(
            "Expected entering selection mode to auto-select the slot that already has a task",
            1,
            parseSelectedCount(device)
        )

        TestSupport.clickTextContains(device, "Available slot")
        assertEquals(
            "Expected tapping a second, empty slot to grow the selection to 2",
            2,
            parseSelectedCount(device)
        )

        TestSupport.clickExactText(device, "Select All")
        assertEquals(
            "Expected Select All to select every one of the day's 48 generated slots",
            48,
            parseSelectedCount(device)
        )

        TestSupport.clickDescContains(device, "Cancel")
        assertTrue(
            "Expected the normal (non-selection) header to return after cancelling",
            device.wait(Until.hasObject(By.text("☑ Select")), 8_000)
        )
        assertFalse(
            "Expected the selection count header to be gone after cancelling",
            device.hasObject(By.textContains(" selected"))
        )
    }

    @Test
    fun bulkMarkAsDoneAndBulkCategoryOnlyAffectTheSlotThatActuallyHasATask() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Bulk Actions QA",
            "bulk-done-category-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-BULK-DONE-TASK")

        TestSupport.clickTextContains(device, "☑ Select")
        assertEquals(1, parseSelectedCount(device))
        TestSupport.clickTextContains(device, "Available slot")
        assertEquals(2, parseSelectedCount(device))

        TestSupport.clickExactText(device, "Done")
        assertTrue(
            "Expected feedback confirming only the 1 real task was marked done, not the empty slot too",
            TestSupport.pollUntilVisible(device, "Marked 1 slots as Done")
        )

        // bulkMarkAsDone() clears the selection; re-enter via the same "☑ Select" affordance,
        // which again auto-selects the (now Done) task slot, then add the same empty slot back in.
        TestSupport.clickTextContains(device, "☑ Select")
        assertEquals(1, parseSelectedCount(device))
        TestSupport.clickTextContains(device, "Available slot")
        assertEquals(2, parseSelectedCount(device))

        TestSupport.clickExactText(device, "Category")
        assertTrue(
            "Expected the Bulk Category Picker sheet to open, naming the 2 selected slots",
            device.wait(Until.hasObject(By.textContains("Applying to 2 selected slots")), 8_000)
        )
        TestSupport.clickExactText(device, "Family")
        assertTrue(
            "Expected feedback confirming only the 1 real task's category was updated",
            TestSupport.pollUntilVisible(device, "Updated category to 'Family' for 1 slots")
        )
        assertTrue(
            "Expected the task's own category label to now show Family",
            TestSupport.pollUntilVisible(device, "Family")
        )
    }

    @Test
    fun bulkClearRemovesEveryParticipatingSlotEvenAnEmptyOne() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Bulk Actions QA",
            "bulk-clear-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-BULK-CLEAR-TASK")

        TestSupport.clickTextContains(device, "☑ Select")
        assertEquals(1, parseSelectedCount(device))
        TestSupport.clickTextContains(device, "Available slot")
        assertEquals(2, parseSelectedCount(device))

        TestSupport.clickExactText(device, "Clear")
        assertTrue(
            "Expected feedback confirming both the real task and the empty slot were cleared",
            TestSupport.pollUntilVisible(device, "Cleared 2 slots")
        )
        assertFalse(
            "Expected the cleared task to be gone",
            device.hasObject(By.textContains("QA-BULK-CLEAR-TASK"))
        )
    }

    @Test
    fun copyingASingleSelectedSlotAndPastingItDuplicatesTheTaskIntoAnEmptySlot() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Bulk Actions QA",
            "bulk-copy-paste-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-BULK-COPY-TASK")

        TestSupport.clickTextContains(device, "☑ Select")
        assertEquals(
            "Expected only the single filled slot to be selected, since the Copy button only " +
                "appears for a selection of exactly 1 slot that has a task",
            1,
            parseSelectedCount(device)
        )

        TestSupport.clickExactText(device, "Copy")
        assertTrue(
            "Expected feedback confirming the slot was copied to the clipboard",
            TestSupport.pollUntilVisible(device, "Copied 'QA-BULK-COPY-TASK'")
        )

        TestSupport.clickDescContains(device, "Cancel")
        assertTrue(
            "Expected the normal header to return after exiting selection mode",
            device.wait(Until.hasObject(By.text("☑ Select")), 8_000)
        )

        // Outside selection mode, any empty slot's own row swaps its "Available slot" prompt for
        // a "📥 Paste" affordance once something is on the clipboard — a different code path
        // (pasteToSlot) from the bulk-selection "Paste" button (bulkPasteToSelectedSlots).
        TestSupport.clickExactText(device, "Paste")
        assertTrue(
            "Expected feedback confirming the clipboard task was pasted into the new slot",
            TestSupport.pollUntilVisible(device, "Pasted task into")
        )
        assertEquals(
            "Expected the pasted task's title to now appear in two separate slots",
            2,
            device.findObjects(By.textContains("QA-BULK-COPY-TASK")).size
        )
    }
}
