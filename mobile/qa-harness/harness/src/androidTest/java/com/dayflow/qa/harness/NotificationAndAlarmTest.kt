package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 3 validation of item 2 (notification/alert scheduling).
 *
 * Updated for the 2026-12-07 security hardening release (see `docs/MOBILE_SECURITY_HANDOFF.md`
 * item 6 / audit `M6-d`): `SlotAlertReceiver` no longer handles `BOOT_COMPLETED` at all. The two
 * actions that receiver's `onReceive()` used to treat identically are now split across two
 * components — a dedicated, still-exported `BootCompletedReceiver` that only reschedules the next
 * alarm, and `SlotAlertReceiver` itself (now `android:exported="false"`, internal-only) that does
 * the widget refresh + suppression checks + notification post for its own `ACTION_SLOT_REMINDER`.
 * `SlotAlertReceiver` now rejects anything else, `BOOT_COMPLETED` included — confirmed as a
 * dedicated test in `SecurityHardeningTest.kt` (SEC-6), not here.
 *
 * That split means this test can no longer verify "a notification actually appears" by forging
 * `BOOT_COMPLETED` at the old unified receiver the way it used to — `BootCompletedReceiver`
 * deliberately does only the reschedule, nothing else, and `SlotAlertReceiver`'s own internal
 * action can no longer be broadcast from outside the app at all (that lockdown is the whole
 * point of SEC-6). The notification-appears assertion moved to `NotificationReliabilityTest.kt`
 * (NOTIF-1), which uses the new in-app "Test Alert" button (`SlotNotificationScheduler.
 * sendTestNotification()`, an in-process call, not a broadcast) instead.
 *
 * This test drives `BootCompletedReceiver` via `adb shell am broadcast`, not by waiting for a
 * real AlarmManager-scheduled alarm to fire — broadcasting the well-known, manifest-registered
 * action directly is itself a legitimate black-box trigger (the same event a real boot would
 * deliver), and is deterministic where waiting for a real `setExactAndAllowWhileIdle` alarm or
 * manipulating the device clock would add real flakiness risk for comparatively little extra
 * confidence: this still exercises the exact same onReceive() code path either way. See
 * mobile/docs/TECHNICAL_PLAN.md for the reasoning on why this was chosen over clock manipulation.
 */
@RunWith(AndroidJUnit4::class)
class NotificationAndAlarmTest {

    @Test
    fun bootCompletedReschedulesAlarm() {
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

        val beforeAlarmDump = device.executeShellCommand("dumpsys alarm")
        val hadAlarmBefore = beforeAlarmDump.contains(TestSupport.TARGET_APP_PACKAGE)

        val broadcastResult = device.executeShellCommand(
            "am broadcast -a android.intent.action.BOOT_COMPLETED " +
                "-n ${TestSupport.TARGET_APP_PACKAGE}/.notification.BootCompletedReceiver"
        )
        assertTrue(
            "Expected BootCompletedReceiver's broadcast to be delivered (it is exported=true, " +
                "unlike SlotAlertReceiver), got: $broadcastResult",
            broadcastResult.contains("Broadcast completed")
        )

        // Give the receiver a moment to call SlotNotificationScheduler.scheduleNextReminder() —
        // fire-and-forget from the broadcast's perspective, no goAsync() needed for this
        // synchronous call (unlike SlotAlertReceiver's own coroutine-launched work).
        Thread.sleep(2_000)

        val afterAlarmDump = device.executeShellCommand("dumpsys alarm")
        assertTrue(
            "Expected AlarmManager to have a scheduled alarm for ${TestSupport.TARGET_APP_PACKAGE} " +
                "after BOOT_COMPLETED triggers SlotNotificationScheduler.scheduleNextReminder() " +
                "(had one before broadcasting: $hadAlarmBefore)",
            afterAlarmDump.contains(TestSupport.TARGET_APP_PACKAGE)
        )
    }
}
