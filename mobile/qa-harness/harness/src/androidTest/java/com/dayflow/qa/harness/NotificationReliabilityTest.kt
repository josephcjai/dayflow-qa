package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * Phase 13: the QA test matrix in `docs/QA_HANDOFF_MOBILE_SECURITY_AND_NOTIFICATIONS_v1.0.3.md`
 * §4 (NOTIF-1..4) — production notification delivery fixes. Security hardening (SEC-1..9) is its
 * own file, `SecurityHardeningTest.kt`.
 *
 * **NOTIF-4 is a best-effort approximation, not full compliance** — the spec itself recommends a
 * physical device for Doze-mode verification, which an emulator can't genuinely enter. This test
 * instead fast-forwards the device's own RTC clock to just before the next `:25`/`:55` boundary
 * (`SlotNotificationScheduler.scheduleNextReminder` schedules via `AlarmManager.RTC_WAKEUP` with
 * an absolute wall-clock trigger — confirmed by reading the source — so a clock jump forward is a
 * legitimate way to reach that trigger quickly rather than genuinely waiting up to 30 real
 * minutes), turns the screen off, and checks the notification posted. It proves the alarm fires
 * and posts while the screen is off and MainActivity isn't foregrounded; it does NOT prove
 * survival through real system Doze/App-Standby, which only a physical device can.
 */
@RunWith(AndroidJUnit4::class)
class NotificationReliabilityTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun openSettingsAndScrollToNotificationIntelligence(device: UiDevice) {
        TestSupport.openSettingsAtTop(device)
        assertTrue(
            "Expected to be able to scroll down to \"Notification Intelligence\"",
            TestSupport.scrollUntilVisible(device, "Notification Intelligence", maxSteps = 80, scrollPercent = 0.3f)
        )
    }

    /** NOTIF-1: the "Test Alert" button posts a real, immediately-visible notification. */
    @Test
    fun notif1_testAlertButtonPostsNotificationImmediately() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "QA NOTIF1 Test",
            "mobile-qa-notif1-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        openSettingsAndScrollToNotificationIntelligence(device)
        assertTrue(
            "Expected to be able to scroll down to the \"Test Alert\" button",
            TestSupport.scrollUntilVisible(device, "Test Alert", maxSteps = 80, scrollPercent = 0.3f)
        )
        TestSupport.clickExactText(device, "Test Alert")

        device.openNotification()
        assertTrue(
            "Expected the test notification's own title to appear in the notification shade",
            device.wait(Until.hasObject(By.textContains("Reminders Active")), 15_000)
        )
        device.pressBack()
    }

    /**
     * NOTIF-2: on this Android 16 AVD, a freshly-installed non-exempt app starts with exact
     * alarms OFF by default — the amber diagnostic banner and its "Allow" button should already
     * be showing with no special setup. Clicking "Allow" is confirmed (by direct device
     * inspection) to correctly open the real OS "Alarms & reminders" screen for this package
     * (`com.android.settings/.spa.SpaActivity`) — but that screen's own toggle only flips
     * AppOpsManager's *UID-scoped* `SCHEDULE_EXACT_ALARM` mode, while
     * `AlarmManager.canScheduleExactAlarms()` (and this test's own initial `appops set ... deny`
     * below) operates on the *package-scoped* mode for the same op. `adb shell appops get` shows
     * these two scopes diverging independently — tapping the real OS toggle repeatedly left
     * "Uid mode" flipping while the separate package-level line stayed put, so a UI click can
     * never clear a package-scoped denial. Granting it back the same way it was denied
     * (package-scoped `appops set ... allow`) is what actually unblocks
     * `canScheduleExactAlarms()`; the in-app "Allow" button click is kept so this test still
     * proves the escape-hatch button itself navigates correctly.
     */
    @Test
    fun notif2_exactAlarmDiagnosticBannerAppearsAndClearsAfterGrantingPermission() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        // Empirically, this AVD/image already grants SCHEDULE_EXACT_ALARM by default (a real
        // run showed no banner at all on a fresh install) — unlike the spec's general claim for
        // Android 14+ physical devices/Play-Store installs. Explicitly denying it first makes
        // the "OFF" starting state deterministic regardless of this image's own default, the
        // same reasoning NOTIF-3 already applies by explicitly revoking POST_NOTIFICATIONS
        // rather than assuming a fresh install starts without it.
        device.executeShellCommand("appops set ${TestSupport.TARGET_APP_PACKAGE} SCHEDULE_EXACT_ALARM deny")
        device.executeShellCommand("appops set --uid ${TestSupport.TARGET_APP_PACKAGE} SCHEDULE_EXACT_ALARM deny")

        TestSupport.registerAndLandOnMainShell(
            device,
            "QA NOTIF2 Test",
            "mobile-qa-notif2-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        openSettingsAndScrollToNotificationIntelligence(device)
        assertTrue(
            "Expected the amber \"Exact alarms are OFF\" diagnostic to be showing by default on a fresh install",
            device.wait(Until.hasObject(By.textContains("Exact alarms are OFF")), 10_000)
        )

        TestSupport.clickExactText(device, "Allow")
        // Lands on the real OS "Alarms & reminders" screen (com.android.settings) — confirms the
        // escape-hatch button navigates correctly, but (see class doc above) that screen's own
        // toggle doesn't actually control the package-scoped mode this test denied, so the real
        // grant happens via the same shell mechanism right after.
        assertTrue(
            "Expected to have left DayFlow for the OS Alarms & reminders screen",
            device.wait(Until.hasObject(By.checkable(true)), 10_000)
        )
        TestSupport.grantExactAlarmPermission(device)
        device.pressBack()

        assertTrue(
            "Expected returning to DayFlow to re-check permissions and clear the diagnostic " +
                "(SettingsBottomSheet's ON_RESUME DisposableEffect)",
            device.wait(Until.gone(By.textContains("Exact alarms are OFF")), 15_000)
        )
    }

    /**
     * NOTIF-3: explicitly revoking POST_NOTIFICATIONS (simulating a user blocking DayFlow in
     * Android Settings, rather than just never having granted it) and confirming the recovery
     * banner appears and clears. `pm revoke` restarts the app process, so this relaunches rather
     * than assuming the existing session survives.
     */
    @Test
    fun notif3_blockedNotificationBannerAppearsAndClearsAfterReEnabling() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "QA NOTIF3 Test",
            "mobile-qa-notif3-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        device.executeShellCommand("pm revoke ${TestSupport.TARGET_APP_PACKAGE} android.permission.POST_NOTIFICATIONS")
        // `pm revoke` force-stops the app's process; relaunching immediately raced that teardown
        // once (launchApp's own 90s wait for the package to reach the foreground timed out
        // outright, not just slowly) — a brief pause lets the kill fully complete first.
        Thread.sleep(2_000)
        TestSupport.launchApp(device)
        // pollUntilVisible's own blind "click Allow if present" loop is exactly wrong here — it
        // would silently re-grant the POST_NOTIFICATIONS permission this test just revoked via
        // DayFlow's own cold-start re-request, before the "blocked" banner below is ever checked
        // (confirmed via logcat: a second GrantPermissionsViewModel grant result for
        // POST_NOTIFICATIONS fired ~10s after the revoke+kill when pollUntilVisible was used
        // here instead).
        assertTrue(
            "Expected to land back on the Schedule screen after the permission-revoke relaunch",
            TestSupport.pollUntilVisibleDenyingPermissionPrompt(device, "Schedule")
        )

        openSettingsAndScrollToNotificationIntelligence(device)
        // A real run hit a genuine ANR here (confirmed via /data/anr: "No response to
        // onStartJob", ~26s) — the cold-start relaunch above collided with WorkManager's
        // background sync job dispatch, freezing the UI thread well past a 10s wait even though
        // the underlying permission state (denied) was already correct. The permission itself
        // doesn't need more time; recovering from that kind of transient system-wide freeze does.
        assertTrue(
            "Expected the amber \"blocked in Android Settings\" diagnostic now that the OS " +
                "permission was explicitly revoked",
            device.wait(Until.hasObject(By.textContains("Notifications are blocked in Android Settings")), 30_000)
        )

        TestSupport.clickExactText(device, "Enable")
        assertTrue(
            "Expected to have left DayFlow for the OS App Notification Settings screen",
            device.wait(Until.hasObject(By.checkable(true)), 10_000)
        )
        // UPDATE 2026-12-15: a bare findObjects() right after the wait() above can race the OS
        // Settings screen's own open transition — the wait's successful poll can catch a
        // transient checkable node from the transition animation itself, gone again by the time
        // this synchronous findObjects() call runs a beat later, before the real toggle has
        // rendered. Short polling retry instead of a single snapshot; confirmed this is a
        // pre-existing harness timing gap, not a DayFlow app regression (this screen is
        // com.android.settings, entirely outside the app under test).
        var osToggle = device.findObjects(By.checkable(true)).firstOrNull()
        val toggleDeadline = System.currentTimeMillis() + 5_000
        while (osToggle == null && System.currentTimeMillis() < toggleDeadline) {
            Thread.sleep(300)
            osToggle = device.findObjects(By.checkable(true)).firstOrNull()
        }
        assertTrue("Expected a toggle on the OS App Notification Settings screen", osToggle != null)
        if (osToggle!!.isChecked != true) osToggle.click()
        device.pressBack()

        assertTrue(
            "Expected returning to DayFlow to re-check permissions and clear the diagnostic",
            device.wait(Until.gone(By.textContains("Notifications are blocked in Android Settings")), 15_000)
        )
    }

    /**
     * NOTIF-4, best-effort (see class doc). Reads the trigger time of DayFlow's own already-
     * scheduled `ACTION_SLOT_REMINDER` exact alarm straight out of `dumpsys alarm` (rather than
     * computing a `:25`/`:55` boundary independently and relying on the app re-foregrounding to
     * reschedule against it — several real runs showed that after a large forward `date -s`
     * jump, this Android 16 emulator deliberately refuses to re-grant foreground visibility to
     * DayFlow's activity afterward, confirmed via `dumpsys activity activities` showing
     * `visibleRequested=false` even after repeated relaunch attempts; not a race, a genuine
     * platform/emulator limitation with large wall-clock jumps). `AlarmManager` fires exact
     * alarms by comparing the wall clock against the alarm's own absolute RTC trigger
     * regardless of whether the owning app is foregrounded, so jumping the clock to just past
     * that already-scheduled trigger and leaving the app wherever it lands is sufficient — no
     * UI recovery after the jump is needed at all.
     */
    @Test
    fun notif4_slotBoundaryAlertFiresWhileScreenIsOffNearTheRtcBoundary() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.grantExactAlarmPermission(device)

        val originalEpochSeconds = device.executeShellCommand("date +%s").trim().toLong()
        try {
            TestSupport.registerAndLandOnMainShell(
                device,
                "QA NOTIF4 Test",
                "mobile-qa-notif4-${UUID.randomUUID()}@dayflow-qa.test",
                "CorrectHorseBattery9"
            )
            openSettingsAndScrollToNotificationIntelligence(device)
            assertTrue(
                "Expected the \"Slot Boundary Reminders\" switch to already be on by default",
                TestSupport.findSwitchNearLabel(device, "Slot Boundary Reminders")?.isChecked == true
            )
            // 24/7 removes any chance "now" falls outside the Active Hours Window and gets
            // suppressed before it ever reaches AlarmManager. Scrolling only to "Notification
            // Intelligence" above isn't enough to also bring the "24/7" preset pill (further
            // down, inside the same card) into view — same "scrolled to a neighboring label, not
            // the target's own text" bug class already found and fixed once this session in
            // SettingsPreferencesTest.kt.
            assertTrue("Expected to be able to scroll down to \"24/7\"", TestSupport.scrollUntilVisible(device, "24/7", maxSteps = 80, scrollPercent = 0.3f))
            TestSupport.clickExactText(device, "24/7")

            // logcat from earlier runs showed "AlarmManager: ... lost permission to set exact
            // alarms!" firing for every installed package every few minutes — AlarmManagerService
            // runs a periodic standby/permission reconciliation sweep that snaps the
            // package-scoped appops mode back toward the never-touched UID-scoped one (see
            // grantExactAlarmPermission's doc). Re-asserting both scopes here is cheap; what
            // actually matters is forcing a *fresh* scheduleNextReminder() call while the grant is
            // confirmed in effect, since the permission check happens at schedule time, not at
            // fire time — a reminder scheduled earlier while canScheduleExactAlarms() was false
            // stays inexact forever even if the permission is re-granted afterward. Toggling the
            // switch off/on calls scheduleNextReminder() directly from its onCheckedChange handler
            // (SettingsBottomSheet.kt), which is a more reliable trigger than relying on the
            // DisposableEffect's ON_RESUME path.
            TestSupport.grantExactAlarmPermission(device)
            assertTrue(
                "Expected to find the \"Slot Boundary Reminders\" switch to toggle it",
                TestSupport.findSwitchNearLabel(device, "Slot Boundary Reminders")?.also { it.click() } != null
            )
            device.waitForIdle(1_000)
            assertTrue(
                "Expected to find the \"Slot Boundary Reminders\" switch to toggle it back on",
                TestSupport.findSwitchNearLabel(device, "Slot Boundary Reminders")?.also { it.click() } != null
            )
            device.waitForIdle(1_000)

            assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
            TestSupport.clickExactText(device, "Close Settings")

            // dumpsys alarm's own per-alarm header line carries origWhen as raw epoch
            // milliseconds (e.g. "RTC_WAKEUP #10: Alarm{2cfc645 type 0 origWhen 1796716500000
            // ..."), immediately followed by a separate "tag=...ACTION_SLOT_REMINDER" line —
            // parsing that beats re-deriving a `:25`/`:55` boundary independently, since it's
            // exactly the trigger AlarmManager itself will fire against.
            val alarmDump = device.executeShellCommand("dumpsys alarm").lines()
            val tagLineIndex = alarmDump.indexOfFirst { it.contains("ACTION_SLOT_REMINDER") }
            assertTrue("Expected to find a scheduled ACTION_SLOT_REMINDER alarm in dumpsys alarm", tagLineIndex > 0)
            val origWhenMillis = Regex("origWhen (\\d+)").find(alarmDump[tagLineIndex - 1])
                ?.groupValues?.get(1)?.toLong()
            assertTrue("Expected to parse origWhen from: ${alarmDump[tagLineIndex - 1]}", origWhenMillis != null)
            val triggerEpochSeconds = origWhenMillis!! / 1_000

            val nowSeconds = device.executeShellCommand("date +%s").trim().toLong()
            // Land a few seconds shy of the real trigger so the screen-off wait below is the
            // thing that actually straddles it, same intent as the original boundary-margin
            // approach — just anchored to the alarm AlarmManager is really going to fire,
            // instead of an independently-computed guess at what that should be.
            val jumpToEpoch = maxOf(nowSeconds, triggerEpochSeconds - 15)
            device.executeShellCommand("date -s @$jumpToEpoch")

            // KEYCODE_SLEEP/KEYCODE_WAKEUP are dedicated, idempotent commands — unlike
            // KEYCODE_POWER (a toggle), these are safe to call regardless of the screen's
            // current state. Using POWER here once left the screen OFF after an earlier,
            // unrelated failure that threw before this point was ever reached, since this
            // method's own `finally` below blindly "toggled" what it assumed was an off screen
            // back on, actually turning an already-on screen off and stranding every later test
            // in the same run with a dark screen `launchApp` could never bring anything to.
            device.executeShellCommand("input keyevent KEYCODE_SLEEP")
            val secondsNowBeforeSleep = device.executeShellCommand("date +%s").trim().toLong()
            val sleepMillis = (maxOf(0L, triggerEpochSeconds - secondsNowBeforeSleep) + 15) * 1_000
            Thread.sleep(sleepMillis)

            device.executeShellCommand("input keyevent KEYCODE_WAKEUP")
            val notifications = device.executeShellCommand("dumpsys notification --noredact")
            assertTrue(
                "Expected the real slot-boundary notification (channel dayflow_slot_alerts) to " +
                    "have posted while the screen was off, got dumpsys notification: " +
                    notifications.takeLast(2_000),
                notifications.contains("dayflow_slot_alerts")
            )
        } finally {
            device.executeShellCommand("input keyevent KEYCODE_WAKEUP")
            device.executeShellCommand("cmd statusbar collapse")
            device.pressHome()
            device.executeShellCommand("date -s @$originalEpochSeconds")
        }
    }
}
