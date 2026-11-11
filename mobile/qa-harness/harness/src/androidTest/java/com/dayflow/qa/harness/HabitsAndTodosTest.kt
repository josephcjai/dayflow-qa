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
 * Phase 2 validation of item 3 (Habits & Todos). Unlike the Golden Time-Lock Rule, neither flow
 * needs any backend seeding: a fresh user's quick-habit presets are hardcoded client-side
 * defaults (HabitsViewModel.DEFAULT_PRESETS — "Deep Focus Block" etc.), and the todo list starts
 * empty. Any already-registered QA user's credentials work; this test reuses whatever
 * seed-qa-data.mjs most recently produced (see run-habits-and-todos-test.sh), ignoring the
 * schedule slot it also seeds.
 *
 * Both checks run in one login/AVD session rather than as separate tests — each would otherwise
 * need its own fresh pm clear + login, and the two flows are independent enough within a single
 * run (Habits first, then Todos) that there's no real interaction risk worth the extra cost of
 * splitting them.
 */
@RunWith(AndroidJUnit4::class)
class HabitsAndTodosTest {

    @Test
    fun oneTapHabitLoggingAndTodoChecklistBothUpdateImmediately() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        // Any post-login content confirms we're past the auth screen and the permission dialog
        // (if any) has been handled — "Schedule" is the bottom nav's own label, always present.
        assertTrue(
            "Expected to land on the main app shell after login",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)

        // --- Habits: one-tap logging ---
        TestSupport.clickTextContains(device, "Habits")
        assertTrue(
            "Expected the Habits screen to load",
            device.wait(Until.hasObject(By.text("Quick 1-Tap Routines")), 10_000)
        )
        assertTrue(
            "Expected a fresh user's points total to start at 0",
            device.wait(Until.hasObject(By.textContains("0 / 50 pts")), 5_000)
        )

        TestSupport.clickTextContains(device, "Deep Focus Block") // a DEFAULT_PRESETS entry, +15 pts
        assertTrue(
            "Expected the points total to reflect the logged habit (0 -> 15 / 50 pts)",
            device.wait(Until.hasObject(By.textContains("15 / 50 pts")), 10_000)
        )
        // "Logged Ledger" sits below the 6 quick-tap preset cards in the LazyColumn and isn't
        // composed within the initial viewport — same off-screen-means-not-in-the-tree situation
        // as the schedule screen's slot list, so this needs the scroll-aware helper, not a plain
        // wait (confirmed by a dump showing content up to the preset cards and nothing past them).
        assertTrue(
            "Expected \"Deep Focus Block\" to also appear in the Logged Ledger, not just the preset card",
            TestSupport.pollUntilVisible(device, "Logged Ledger (1)")
        )

        // --- Todos: add then toggle ---
        TestSupport.clickTextContains(device, "Todos")
        assertTrue(
            "Expected the Todos screen to load",
            device.wait(Until.hasObject(By.text("Weekly Todos & Strategy")), 10_000)
        )
        assertTrue(
            "Expected a fresh user to start with 0 todos",
            device.wait(Until.hasObject(By.textContains("0/0 goals completed")), 5_000)
        )

        val todoTitle = "QA-TODO-ITEM"
        val titleField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 10_000)
        assertTrue("Expected the new-todo input field", titleField != null)
        titleField!!.text = todoTitle
        TestSupport.clickTextContains(device, "Add")

        assertTrue(
            "Expected the new todo to appear and the count to become 0/1",
            device.wait(Until.hasObject(By.textContains("0/1 goals completed")), 10_000)
        )
        assertTrue(
            "Expected to see the todo's own title in the list",
            device.hasObject(By.textContains(todoTitle))
        )

        val checkbox = device.wait(Until.findObject(By.clazz("android.widget.CheckBox")), 10_000)
        assertTrue("Expected a checkbox for the new todo", checkbox != null)
        checkbox!!.click()

        assertTrue(
            "Expected completing the todo to update the count to 1/1",
            device.wait(Until.hasObject(By.textContains("1/1 goals completed")), 10_000)
        )
    }
}
