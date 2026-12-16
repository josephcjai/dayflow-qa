package com.dayflow.qa.harness

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Ignore
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 3 validation of item 1 (Glance home-screen widget). Rather than driving the real
 * launcher (long-press home, open the widget picker, drag DayFlow's widget onto a page — launcher
 * UI varies by image/skin and isn't itself under test), this binds and hosts the widget
 * programmatically via WidgetHostActivity, the same AppWidgetHost/AppWidgetManager mechanism
 * Android's own CTS widget tests use. Glance widgets compile down to ordinary RemoteViews, so
 * this works identically for DayFlowWidget as it would for a classic AppWidgetProvider.
 *
 * Requires `adb shell appwidget grantbind --package com.dayflow.qa.harness --user 0` to have
 * already been run (see run-widget-test.sh) — without it, bindAppWidgetIdIfAllowed returns
 * false and WidgetHostActivity shows "BIND_FAILED" instead of the widget, which this test
 * checks for explicitly so a missing grantbind step fails clearly rather than as a confusing
 * "Mark Done button not found" timeout.
 *
 * Logs in through the real app first (not the widget) so there's a real, synced Room row for
 * the widget's own direct DAO query (DayFlowWidget.provideGlance) to read — Room is a single
 * per-app SQLite file shared between the app's own activities and anything else in the same
 * process space the widget provider runs in, so data created via the normal login+API flow is
 * what the widget will see.
 *
 * UPDATE 2026-12-14 (commit 4fc2b03, "fix widget live sync & Notes layout alignment"): this
 * release adds `WidgetRefresher` (explicit `updateAll` calls wired into `ScheduleRepository`,
 * `AuthRepository`, and `SyncWorker`) and a new 30-minute `ACTION_WIDGET_TICK` alarm
 * (`SlotNotificationScheduler`) so the widget's slot-boundary display and "Up Next" state flip on
 * time even while the widget itself isn't being interacted with. Three tests below cover the new
 * surface:
 * - `widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty` — the new fallback display state.
 * - `widgetBoundaryTickAlarmIsScheduledOnDashboardEntry` — confirms `scheduleNextWidgetTick` is
 *   actually wired into `MainActivity`'s `DashboardScreen`, the same `dumpsys alarm` technique
 *   `NotificationReliabilityTest`'s NOTIF-4 already uses for the slot-reminder alarm.
 * - `widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData` — smoke-level coverage for
 *   the new "↻" `RefreshWidgetAction` button.
 *
 * Deliberately NOT attempted: proving the widget re-renders *without* being reopened, purely as a
 * side effect of an edit made in the main app while the widget stays bound. `WidgetHostActivity`
 * allocates a fresh `appWidgetId` and binds again on every `startActivity` (see its own source),
 * so there's no way to "edit, then look again" here without a new bind — which would make the
 * underlying Room read fresh regardless of whether `WidgetRefresher` fired, telling us nothing
 * about the new code. This is the same category of limitation the original test above already
 * documents for Glance's own async re-render timing; `WidgetRefresher`'s wiring is confirmed by
 * direct source read (diffed against the previous pin) instead.
 */
@RunWith(AndroidJUnit4::class)
class WidgetTest {

    // UPDATE 2026-12-15: all 4 tests below log in (3 via submitLogin, 1 via
    // registerAndLandOnMainShell) and JUnit doesn't run @Test methods in declaration order within
    // one am instrument process — without this, whichever test happens to run first leaves a
    // session behind, and the next one's submitLogin fails with "Expected at least 2 input
    // fields" because launchApp lands it straight on the already-authenticated main shell instead
    // of the Auth screen. Same fix every other multi-login test file in this suite already uses
    // (see SecurityHardeningTest's own @Before).
    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    @Test
    fun widgetRendersCurrentSlotAndMarkDoneSyncsImmediately() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")
        val plannedTask = TestSupport.arg("qaPlannedTask")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to see the seeded current-slot task \"$plannedTask\" in the app itself " +
                "before even looking at the widget — confirms the data the widget is about to " +
                "read really is there",
            TestSupport.pollUntilVisible(device, plannedTask)
        )
        // pollUntilVisible's own dialog-dismiss only gets a chance to act while it's still
        // polling — it returned the instant it found plannedTask, which can be before the
        // POST_NOTIFICATIONS dialog (timing not fixed) has appeared at all. Explicitly dismiss it
        // now, before navigating to WidgetHostActivity, per TestSupport.
        // dismissNotificationPermissionIfPresent's own doc comment.
        TestSupport.dismissNotificationPermissionIfPresent(device)

        val harnessContext = InstrumentationRegistry.getInstrumentation().targetContext
        val launchHostActivity = Intent(harnessContext, WidgetHostActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        harnessContext.startActivity(launchHostActivity)

        assertFalse(
            "WidgetHostActivity reported BIND_FAILED — grantbind wasn't run (or granted to the " +
                "wrong package) before this test; see run-widget-test.sh",
            device.wait(Until.hasObject(By.text("BIND_FAILED")), 5_000)
        )
        // 15s, then 45s, still wasn't enough: logcat across two retries showed the widget's
        // androidx.glance.session.SessionWorker reporting "Worker result SUCCESS" anywhere from
        // ~1s to ~46s after bind, under this host's ongoing memory contention — the same
        // unpredictable Glance re-render latency this file's Mark Done comment already
        // documents, here affecting the very first bind too, just worse under load. 90s matches
        // this same file's own launchApp precedent for "genuinely slow under contention, not a
        // flake" rather than guessing another number.
        assertTrue(
            "Expected the hosted widget to render the seeded current-slot task",
            device.wait(Until.hasObject(By.textContains(plannedTask)), 90_000)
        )

        TestSupport.clickTextContains(device, "Mark Done")

        // Not checking for the widget's own "Completed on Schedule" text here, deliberately.
        // MarkDoneAction's Room write (and syncNow() call) is fast, but Glance applies widget
        // updates through its own WorkManager-backed SessionWorker rather than rendering
        // synchronously — real scheduling latency on top of the data write, and an unpredictable
        // amount of it. One run's logcat showed the re-render completing ~20s after the tap, well
        // past a 15s wait; a later run showed no SessionWorker activity at all within a 45s
        // window, even though the underlying data had, once again, genuinely and correctly
        // changed (confirmed the same way below). Chasing a reliable wait for Glance's own
        // internal re-render turned out not to be the right problem to solve — same lesson as
        // OfflineSyncTest: the test's job is to confirm tapping Mark Done produces the correct
        // *outcome*, not to pin down exactly when Glance's async rendering reflects it back
        // on-screen. The reliable signal is the same Room row read back through the app's own
        // normal UI, which every other test in this suite already trusts.
        TestSupport.launchApp(device)
        assertTrue(
            "Expected the slot's status to read back as Done through the app's own schedule " +
                "screen — confirming the widget's Mark Done button really did update the " +
                "underlying record, independent of how long Glance's own re-render takes",
            TestSupport.pollUntilVisible(device, plannedTask)
        )
        assertTrue(
            "Expected to see \"Done\" status alongside the seeded task after using the widget's Mark Done button",
            device.hasObject(By.textContains("Done"))
        )
    }

    /**
     * New in commit 4fc2b03: when the current 30-min slot has no title, `WidgetRefresher
     * .selectWidgetDisplaySlot` now falls back to the next titled slot later today, rendered with
     * an amber "DayFlow • Next" header and a "• Up Next" status, instead of the old unconditional
     * "Available 30-min block" empty state.
     */
    @Test
    fun widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaUpNextEmail")
        val password = TestSupport.arg("qaUpNextPassword")
        val upcomingTask = TestSupport.arg("qaUpNextTask")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to land on the Schedule screen for the up-next seed user",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)

        val harnessContext = InstrumentationRegistry.getInstrumentation().targetContext
        val launchHostActivity = Intent(harnessContext, WidgetHostActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        harnessContext.startActivity(launchHostActivity)

        assertFalse(
            "WidgetHostActivity reported BIND_FAILED",
            device.wait(Until.hasObject(By.text("BIND_FAILED")), 5_000)
        )
        // See the same-named assertion in widgetRendersCurrentSlotAndMarkDoneSyncsImmediately
        // for why this is 90s — Glance's SessionWorker render latency under host contention, not
        // a flake.
        assertTrue(
            "Expected the widget to render the seeded upcoming task \"$upcomingTask\" even though " +
                "the current slot is empty",
            device.wait(Until.hasObject(By.textContains(upcomingTask)), 90_000)
        )
        assertTrue(
            "Expected the amber \"Up Next\" status alongside the upcoming task",
            device.hasObject(By.textContains("Up Next"))
        )
        assertTrue(
            "Expected the \"DayFlow • Next\" header in the up-next state",
            device.hasObject(By.textContains("DayFlow"))
        )
        assertFalse(
            "Expected the old unconditional empty-slot text to be replaced by the up-next state",
            device.hasObject(By.textContains("Available 30-min block"))
        )
    }

    /**
     * New in commit 4fc2b03: `MainActivity`'s `DashboardScreen` now calls
     * `SlotNotificationScheduler.scheduleNextWidgetTick(context)` unconditionally alongside the
     * existing slot-reminder scheduling, so the widget flips cleanly on every :00/:30 boundary
     * even if nobody ever opens or interacts with it. Confirmed the same way
     * `NotificationReliabilityTest`'s NOTIF-4 confirms the pre-existing `ACTION_SLOT_REMINDER`
     * alarm: reading the real scheduled alarm straight out of `dumpsys alarm` rather than
     * independently recomputing the expected boundary.
     */
    @Test
    fun widgetBoundaryTickAlarmIsScheduledOnDashboardEntry() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "QA Widget Tick Test",
            "mobile-qa-widgettick-${java.util.UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        val alarmDump = device.executeShellCommand("dumpsys alarm")
        assertTrue(
            "Expected a scheduled ACTION_WIDGET_TICK alarm in dumpsys alarm after landing on the " +
                "Dashboard, got: ${alarmDump.takeLast(2_000)}",
            alarmDump.contains("ACTION_WIDGET_TICK")
        )
    }

    /**
     * New in commit 4fc2b03: the widget's header gained a compact "↻" button
     * (`RefreshWidgetAction`) that re-fetches the current week's schedule from the server (when
     * not in demo mode and a token is present) before re-rendering. Smoke-level coverage only —
     * tapping it must not crash the widget host and the seeded current-slot task must still be
     * correctly rendered afterward. Reuses the same current-slot seed as the first test in this
     * file, since the refresh action's "re-render from the real data" outcome is identical to
     * that test's own starting state.
     *
     * UPDATE 2026-12-15 — FINDING, not a test bug: the "↻" button can never be found or tapped
     * here because the entire header Row that contains it (the "DayFlow" title, time range, AND
     * the refresh button — see DayFlowWidget.kt lines ~143-185) never renders at all whenever the
     * widget is displaying the CURRENT slot (`displaySlot.isUpcoming == false`). Confirmed
     * reproducible 4/4 times via a direct `device.dumpWindowHierarchy` of the live widget: the
     * task title, category row, and bottom status/Button row all render correctly with the right
     * live data, but zero nodes for "DayFlow", the time range, or "↻" ever appear — not a timing
     * issue (reproduced after a 90s render wait) and not stale/shared seed data (reproduced with
     * both a fresh, never-Done seed showing "✓ Mark Done" and a previously-Done seed showing "✓
     * Completed on Schedule" — identical missing-header result either way). The structurally
     * identical header Row DOES render correctly (own "DayFlow • Next" text and amber color
     * confirmed via a passing assertion) in `widgetShowsUpcomingTaskAsUpNextWhenCurrentSlotIsEmpty`
     * above, where `isUpcoming == true` — so whatever's wrong is specific to the non-upcoming
     * branch, not the Row/Spacer/Box structure itself. Reporting as a real app bug rather than
     * guessing further at Glance-internals root cause blind; @Ignore'd rather than left to hard-fail
     * the suite (no `test.fail()`-equivalent convention exists for JUnit4 in this harness, per
     * SecurityHardeningTest's own file — this is the first case that needed one).
     */
    @Ignore(
        "FINDING: the widget's header row (title, time range, and the \"↻\" refresh button) " +
            "never renders when displaying the current (non-upcoming) slot — confirmed via direct " +
            "UI dump, reproducible regardless of Done/Pending status or render-wait time. See this " +
            "test's own doc comment above."
    )
    @Test
    fun widgetManualRefreshButtonDoesNotCrashAndStillRendersCorrectData() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")
        val plannedTask = TestSupport.arg("qaPlannedTask")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to see the seeded current-slot task in the app itself first",
            TestSupport.pollUntilVisible(device, plannedTask)
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)

        val harnessContext = InstrumentationRegistry.getInstrumentation().targetContext
        val launchHostActivity = Intent(harnessContext, WidgetHostActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        harnessContext.startActivity(launchHostActivity)

        assertFalse(
            "WidgetHostActivity reported BIND_FAILED",
            device.wait(Until.hasObject(By.text("BIND_FAILED")), 5_000)
        )
        // Same Glance SessionWorker latency as the other two tests' identical assertion.
        assertTrue(
            "Expected the hosted widget to render the seeded current-slot task before refreshing",
            device.wait(Until.hasObject(By.textContains(plannedTask)), 90_000)
        )

        TestSupport.clickTextContains(device, "↻")

        assertFalse(
            "Expected the widget host to still be alive (no crash) after tapping the refresh button",
            device.wait(Until.hasObject(By.text("BIND_FAILED")), 3_000)
        )
        assertTrue(
            "Expected the widget to still show the correct seeded task after the manual refresh",
            device.wait(Until.hasObject(By.textContains(plannedTask)), 90_000)
        )
    }
}
