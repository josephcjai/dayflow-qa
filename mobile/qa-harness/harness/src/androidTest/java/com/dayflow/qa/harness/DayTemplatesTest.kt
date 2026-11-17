package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * Phase 9 (Day Templates) — ApplyTemplateBottomSheet.kt / TemplateRepository (previously zero
 * coverage): capture today's schedule as a blueprint, apply a blueprint to a day with some slots
 * already filled (confirming the Least Priority Rule — ApplyTemplateUseCase — actually holds
 * through the real UI, not just the dev team's own isolated use-case unit test), edit a blueprint,
 * and delete a non-default one.
 *
 * Every test registers its own disposable account and operates entirely on "today" — the one
 * slot every test needs filled before capturing is always the live CURRENT slot (the row showing
 * "+ Log current task", unique on screen at any moment), never a slot picked by a guessed clock
 * time, for the same reason every seed script in this harness stays close to "now": the schedule
 * screen auto-scrolls to "now" and a slot picked far from it needs unreliable deep scrolling just
 * to become visible/clickable. Likewise, when adding a *second* slot to a template (for the Least
 * Priority Rule test), this never computes a specific target time either — it just accepts
 * EditDayTemplateDialog's own auto-picked default (guaranteed to not collide with an already-used
 * slot), then locates the resulting task by its own distinctive title text rather than by time,
 * which works regardless of how far from "now" that slot lands since [TestSupport.pollUntilVisible]
 * (unlike [TestSupport.scrollUntilVisible]) is scroll-aware for the Schedule screen's own list.
 *
 * `ApplyTemplateBottomSheet` is itself a `ModalBottomSheet`, the same Material3 component Phase
 * 7 found could be dismissed outright by an UP-direction scroll even with real content still
 * above to reveal (see `TestSupport.scrollUntilVisible`'s own doc). That risk applies here too, so
 * every scroll of the template list uses `scrollUntilVisible` with its DOWN-first default (never
 * passing `preferDownFirst = false`), starting from the sheet's freshly-opened top position —
 * never the generic `pollUntilVisible` (which always scans UP first), which is reserved for
 * checks made after the sheet has already closed. Multiple template cards can share identically
 * worded "Edit"/"Apply Blueprint" buttons, so those are always clicked via
 * [TestSupport.clickTextNearLabel], proximity-disambiguated against that specific blueprint's own
 * name — never a plain text click that could land on the wrong card.
 */
@RunWith(AndroidJUnit4::class)
class DayTemplatesTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun fillCurrentSlotTask(device: UiDevice, title: String) {
        TestSupport.clickExactText(device, "+ Log current task")
        // TaskEditorBottomSheet (also a ModalBottomSheet) can take a moment to render after the
        // click — findInputFieldBelowLabel is a one-shot, non-waiting lookup, so without this it
        // was observed racing ahead of the sheet and failing before "Planned Task" even existed.
        assertTrue(
            "Expected the Task Editor sheet to open with its Planned Task field",
            device.wait(Until.hasObject(By.text("Planned Task")), 10_000)
        )
        val field = TestSupport.findInputFieldBelowLabel(device, "Planned Task")
        assertTrue("Expected the Planned Task input field", field != null)
        field!!.text = title
        // "Save Slot" sits near the very bottom of this sheet's content, below the fold often
        // enough that a plain, non-scrolling click misses it — scrolling DOWN only, the same
        // empirically-safe direction Phase 7 established for this ModalBottomSheet component.
        assertTrue(
            "Expected to scroll down to the Save Slot button",
            TestSupport.scrollUntilVisible(device, "Save Slot", maxSteps = 20, scrollPercent = 0.3f)
        )
        TestSupport.clickExactText(device, "Save Slot")
        assertTrue(
            "Expected \"$title\" to appear on the Schedule screen",
            TestSupport.pollUntilVisible(device, title)
        )
    }

    private fun openTemplateSheet(device: UiDevice) {
        TestSupport.clickTextContains(device, "⚡ Template")
        assertTrue(
            "Expected the Day Templates sheet to open",
            device.wait(Until.hasObject(By.textContains("Day Templates & Blueprints")), 8_000)
        )
    }

    /** Captures today as a blueprint via the sheet's own "Capture" card + Save dialog. */
    private fun captureTodayAsBlueprint(device: UiDevice, blueprintName: String, expectedTaskCount: Int) {
        openTemplateSheet(device)
        TestSupport.clickExactText(device, "Capture")
        assertTrue(
            "Expected the Save Day as Blueprint dialog to open",
            device.wait(Until.hasObject(By.textContains("Save Day as Blueprint")), 8_000)
        )
        assertTrue(
            "Expected the dialog to report capturing $expectedTaskCount task(s)",
            device.hasObject(By.textContains("Capturing $expectedTaskCount task"))
        )
        // NOT findInputFieldBelowLabel("Blueprint Name") here: unlike every other field this
        // harness has filled so far, this one starts pre-filled with a non-blank default
        // ("$dayName Routine"), so Material3 floats its label onto the border from the very
        // first render instead of sitting clearly above an empty field. That shifts the field's
        // own top bound above the label's bottom bound, failing that helper's `top >= label.bottom`
        // filter — confirmed via a logcat dump showing it silently fell through to the
        // Description field below instead (its default text, "Template captured from ...",
        // ended up submitted as the blueprint's own name). The Blueprint Name field is simply the
        // topmost of the dialog's two EditTexts, so picking that directly sidesteps the ambiguity
        // entirely rather than fixing the shared, otherwise-correct helper for this one caller.
        val nameField = device.findObjects(By.clazz("android.widget.EditText")).minByOrNull { it.visibleBounds.top }
        assertTrue("Expected the Blueprint Name field", nameField != null)
        nameField!!.text = blueprintName
        TestSupport.clickExactText(device, "Save Blueprint")

        // Saving closes the whole sheet; the Schedule screen's own feedback banner names it.
        assertTrue(
            "Expected a save confirmation naming \"$blueprintName\"",
            TestSupport.pollUntilVisible(device, blueprintName)
        )
    }

    @Test
    fun capturingTodayAsABlueprintThenEditingItAddsASlot() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Day Templates QA",
            "day-templates-capture-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-CAPTURE-TASK")

        val blueprintName = "QA-CAPTURED-BLUEPRINT"
        captureTodayAsBlueprint(device, blueprintName, expectedTaskCount = 1)

        openTemplateSheet(device)
        assertTrue(
            "Expected \"$blueprintName\" listed after capture",
            TestSupport.scrollUntilVisible(device, blueprintName, maxSteps = 50, scrollPercent = 0.3f)
        )
        assertTrue(
            "Expected the freshly captured blueprint to show exactly 1 slot",
            device.hasObject(By.textContains("1 slots"))
        )

        TestSupport.clickTextNearLabel(device, "Edit", blueprintName)
        assertTrue(
            "Expected the Edit Blueprint dialog to open",
            device.wait(Until.hasObject(By.textContains("Edit Blueprint")), 8_000)
        )

        // Not findInputFieldBelowLabel("Task Title") here: this field starts blank, and a
        // logcat dump showed Material3 nesting its label AS A CHILD of the EditText itself in
        // that state, so the label's bounds fall within the field's own bounds instead of above
        // them. Task Title is the only currently-blank EditText in this dialog (Blueprint Name
        // and Description both already have content), so that's the robust way to find it.
        val titleField = TestSupport.findBlankInputField(device)
        assertTrue("Expected the Task Title field", titleField != null)
        titleField!!.text = "QA-EDITED-SLOT-TASK"
        TestSupport.clickExactText(device, "+ Add Slot")
        assertTrue(
            "Expected the slot count inside the dialog to become 2 after adding a slot",
            device.hasObject(By.textContains("Schedule Slots (2)"))
        )
        TestSupport.clickExactText(device, "Save Changes")

        // Saving an edit does NOT close the outer sheet — still inside it here.
        assertTrue(
            "Expected \"$blueprintName\" to now show 2 slots after editing",
            TestSupport.scrollUntilVisible(device, blueprintName, maxSteps = 50, scrollPercent = 0.3f)
        )
        assertTrue(device.hasObject(By.textContains("2 slots")))
    }

    @Test
    fun applyingATemplatePreservesExistingPlannedTasksAndFillsOnlyEmptySlots() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Day Templates QA",
            "day-templates-apply-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        // The ONE slot that must survive the apply untouched (Least Priority Rule).
        fillCurrentSlotTask(device, "QA-PRESERVED-TASK")

        val blueprintName = "QA-LPR-BLUEPRINT"
        captureTodayAsBlueprint(device, blueprintName, expectedTaskCount = 1)

        openTemplateSheet(device)
        assertTrue(
            "Expected \"$blueprintName\" listed after capture",
            TestSupport.scrollUntilVisible(device, blueprintName, maxSteps = 50, scrollPercent = 0.3f)
        )

        // Add a SECOND slot to the blueprint at whatever time the dialog's own picker defaults to
        // (guaranteed empty/unoccupied) — this is the slot the Least Priority Rule must FILL,
        // since today's live schedule never had a task planned there.
        TestSupport.clickTextNearLabel(device, "Edit", blueprintName)
        assertTrue(
            "Expected the Edit Blueprint dialog to open",
            device.wait(Until.hasObject(By.textContains("Edit Blueprint")), 8_000)
        )
        val titleField = TestSupport.findBlankInputField(device)
        assertTrue("Expected the Task Title field", titleField != null)
        titleField!!.text = "QA-NEW-FILL-TASK"
        TestSupport.clickExactText(device, "+ Add Slot")
        assertTrue(
            "Expected the slot count inside the dialog to become 2",
            device.hasObject(By.textContains("Schedule Slots (2)"))
        )
        TestSupport.clickExactText(device, "Save Changes")

        assertTrue(
            "Expected \"$blueprintName\" to show 2 slots after editing",
            TestSupport.scrollUntilVisible(device, blueprintName, maxSteps = 50, scrollPercent = 0.3f)
        )
        assertTrue(device.hasObject(By.textContains("2 slots")))

        TestSupport.clickTextNearLabel(device, "Apply Blueprint", blueprintName)

        // Applying closes the sheet entirely — 1 slot already had a planned task (preserved),
        // 1 slot was empty (applied/filled) — exactly ApplyTemplateUseCase's own Least Priority
        // Rule, now confirmed through the real UI rather than only the dev team's isolated
        // use-case unit test.
        assertTrue(
            "Expected the Least Priority Rule feedback: 1 applied, 1 preserved",
            TestSupport.pollUntilVisible(device, "Applied 1 slots (1 preserved)")
        )
        assertTrue(
            "Expected the pre-existing planned task to survive, strictly preserved and unchanged",
            device.hasObject(By.textContains("QA-PRESERVED-TASK"))
        )
        assertTrue(
            "Expected the previously-empty slot to now be filled in by the template",
            TestSupport.pollUntilVisible(device, "QA-NEW-FILL-TASK")
        )
    }

    @Test
    fun deletingACustomBlueprintRemovesItFromTheList() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Day Templates QA",
            "day-templates-delete-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        fillCurrentSlotTask(device, "QA-DELETE-SOURCE-TASK")

        val blueprintName = "QA-DELETE-ME-BLUEPRINT"
        captureTodayAsBlueprint(device, blueprintName, expectedTaskCount = 1)

        openTemplateSheet(device)
        assertTrue(
            "Expected \"$blueprintName\" listed after capture",
            TestSupport.scrollUntilVisible(device, blueprintName, maxSteps = 50, scrollPercent = 0.3f)
        )

        TestSupport.clickDescNearLabel(device, "Delete Template", blueprintName)
        assertTrue(
            "Expected the delete confirmation dialog",
            device.wait(Until.hasObject(By.textContains("Delete Blueprint?")), 8_000)
        )
        assertTrue(
            "Expected the confirmation to name the blueprint being deleted",
            device.hasObject(By.textContains(blueprintName))
        )

        TestSupport.clickExactText(device, "Delete")
        // Not pollUntilVisible: the sheet (a ModalBottomSheet) is still open here, and that
        // helper always scans UP first, which Phase 7 found can dismiss this kind of sheet
        // outright even with real content above. A short settle wait plus a direct, non-scrolling
        // check is sufficient — the deleted card simply disappears from the current scroll
        // position, nothing further to scroll to or away from.
        Thread.sleep(1_500)
        assertFalse(
            "Expected the deleted blueprint to no longer be listed",
            device.hasObject(By.textContains(blueprintName))
        )
    }
}
