package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 2 validation of the single most business-critical rule in the app (per the dev team's
 * own docs/MOBILE_APP_ARCHITECTURE.md): once a 30-minute slot's scheduled time has passed, a
 * plannedTask it already had becomes immutable ("Baseline Plan Locked"); a future slot's
 * plannedTask stays fully editable. See
 * mobile/app/.../domain/util/DateTimeUtils.kt#isSlotTimePassed and
 * .../presentation/schedule/TaskEditorBottomSheet.kt's isPlannedTaskLocked.
 *
 * Data is seeded by backend/seed-golden-time-lock.mjs: one slot exactly one 30-minute step before
 * "now"'s own slot, one exactly one step after. See that script's header comment for why the
 * slots are deliberately close to "now" rather than fixed clock times like 00:00/23:00 (the
 * first design tried) — a slot far from "now" needs the schedule screen's LazyColumn to be
 * scrolled a long way to even become visible, which turned out to be genuinely unreliable in
 * practice against this Compose list.
 */
@RunWith(AndroidJUnit4::class)
class GoldenTimeLockTest {

    @Test
    fun pastSlotLocksPlannedTaskAndFutureSlotStaysEditable() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")
        val pastTask = TestSupport.arg("qaPastTask")
        val futureTask = TestSupport.arg("qaFutureTask")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to see the seeded past-slot task \"$pastTask\" after login",
            TestSupport.pollUntilVisible(device, pastTask)
        )

        // --- Past slot: must be locked ---
        TestSupport.clickTextContains(device, pastTask)
        assertTrue(
            "Expected the editor to open for the past slot",
            device.wait(Until.hasObject(By.text("Planned Task")), 10_000)
        )
        assertTrue(
            "Expected the \"Baseline Plan Locked\" banner on a past slot that already had a planned task",
            device.hasObject(By.textContains("Baseline Plan Locked"))
        )
        val pastPlannedField = TestSupport.findInputFieldBelowLabel(device, "Planned Task")
        assertTrue("Expected to find the Planned Task input field", pastPlannedField != null)
        assertFalse(
            "Expected the Planned Task field to be disabled for a past, already-planned slot",
            pastPlannedField!!.isEnabled
        )
        device.pressBack() // dismiss the bottom sheet

        // --- Future slot: must stay fully editable ---
        // pollUntilVisible is reused rather than a plain wait, in case closing the past slot's
        // editor left the list scrolled slightly away from the future slot's position.
        assertTrue(
            "Expected to see the seeded future-slot task \"$futureTask\" after closing the past slot's editor",
            TestSupport.pollUntilVisible(device, futureTask)
        )
        TestSupport.clickTextContains(device, futureTask)
        assertTrue(
            "Expected the editor to open for the future slot",
            device.wait(Until.hasObject(By.text("Planned Task")), 10_000)
        )
        assertFalse(
            "Expected no \"Baseline Plan Locked\" banner on a future slot",
            device.hasObject(By.textContains("Baseline Plan Locked"))
        )
        val futurePlannedField = TestSupport.findInputFieldBelowLabel(device, "Planned Task")
        assertTrue("Expected to find the Planned Task input field", futurePlannedField != null)
        assertTrue(
            "Expected the Planned Task field to stay enabled for a future slot",
            futurePlannedField!!.isEnabled
        )
    }
}
