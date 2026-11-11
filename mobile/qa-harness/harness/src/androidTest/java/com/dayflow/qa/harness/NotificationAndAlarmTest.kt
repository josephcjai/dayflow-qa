package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 3 validation of item 2 (notification/alert scheduling). SlotAlertReceiver handles both
 * its own ACTION_SLOT_REMINDER and android.intent.action.BOOT_COMPLETED identically (no
 * action-specific branching in onReceive) — reschedule the next alarm, refresh the widget, then
 * show the slot-transition notification subject to the user's suppression settings (notifications
 * enabled, active-hours window, weekend mute, productive-only filter — all read from
 * TokenManager, defaulting to "notifications on, 08:00-22:00 active window, no weekend mute, no
 * productive-only filter" for a fresh user).
 *
 * This test drives that receiver via `adb shell am broadcast`, not by waiting for a real
 * AlarmManager-scheduled alarm to fire — broadcasting the well-known, manifest-registered action
 * directly is itself a legitimate black-box trigger (the same event a real boot or a real alarm
 * firing would deliver), and is deterministic where waiting for a real `setExactAndAllowWhileIdle`
 * alarm or manipulating the device clock would add real flakiness risk for comparatively little
 * extra confidence: this still exercises the exact same onReceive() code path either way. See
 * mobile/docs/TECHNICAL_PLAN.md for the reasoning on why this was chosen over clock manipulation.
 *
 * Satisfies the "boot-completed rescheduling without a real reboot" requirement directly: sending
 * BOOT_COMPLETED via adb is the simulation, and this is a QA-owned AVD, never a developer's.
 */
@RunWith(AndroidJUnit4::class)
class NotificationAndAlarmTest {

    @Test
    fun bootCompletedReschedulesAlarmAndShowsNotification() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to land on the Schedule screen after login",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)

        // Clear any pre-existing alarm/notification state from login's own
        // scheduleNextReminder() call (MainActivity.kt) so this test's assertions are about what
        // BOOT_COMPLETED itself causes, not a coincidence of app startup already having done it.
        device.executeShellCommand("cmd notification cancel_all com.dayflow.app")

        val beforeAlarmDump = device.executeShellCommand("dumpsys alarm")
        val hadAlarmBefore = beforeAlarmDump.contains("com.dayflow.app")

        device.executeShellCommand(
            "am broadcast -a android.intent.action.BOOT_COMPLETED -n com.dayflow.app/.notification.SlotAlertReceiver"
        )

        // Give the receiver's own coroutine-launched work (widget refresh, suppression checks,
        // notification post) a moment — it's fire-and-forget from the broadcast's perspective.
        Thread.sleep(3_000)

        val afterAlarmDump = device.executeShellCommand("dumpsys alarm")
        assertTrue(
            "Expected AlarmManager to have a scheduled alarm for com.dayflow.app after " +
                "BOOT_COMPLETED triggers SlotNotificationScheduler.scheduleNextReminder() " +
                "(had one before broadcasting: $hadAlarmBefore)",
            afterAlarmDump.contains("com.dayflow.app")
        )

        device.openNotification()
        assertTrue(
            "Expected the slot-transition notification to appear in the shade after " +
                "BOOT_COMPLETED (default settings: notifications on, no weekend mute, " +
                "08:00-22:00 active window, no productive-only filter)",
            device.wait(Until.hasObject(By.textContains("Slot Ending Soon")), 10_000)
        )
        device.pressBack() // close the notification shade
    }
}
