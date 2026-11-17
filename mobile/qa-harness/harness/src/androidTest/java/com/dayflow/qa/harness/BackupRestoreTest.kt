package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.UUID

/**
 * Phase 8 (Backup & restore) — SettingsBottomSheet.kt's "Data Backup & Restore" card and its
 * two dialogs (the export-success confirmation, and RestoreBackupDialog), on top of
 * BackupRepositoryImpl (zero coverage before this phase, like every repository this plan has
 * closed so far).
 *
 * Every test registers its own fresh, disposable account — no backend seeding, since restore is
 * a purely LOCAL operation (BackupRepositoryImpl.restoreBackupJson writes straight into Room via
 * DAO upsert, never touching the network) and a brand-new account's local schedule/todos start
 * empty, so there's no risk of colliding with other QA data.
 *
 * Restore's known-good payload is built directly as JSON here (matching
 * BackupRepositoryImpl.exportBackupJson's own schema) and pushed onto the system clipboard via
 * [TestSupport.setClipboardText], then fed into the real UI via its own "Paste from Clipboard"
 * button — this exercises the identical inspectBackupJson/restoreBackupJson code paths a user
 * pasting a real exported file would hit, without this test needing to fight the Export flow's
 * Android share chooser just to manufacture its own fixture.
 *
 * Only a todo is used as the "distinct seeded data" for the restore tests (not a schedule slot):
 * creating one via the Todos tab's own add-todo UI is a single EditText fill + a button tap
 * (already proven in Phase 2's HabitsAndTodosTest), with no risk of landing outside the Compose
 * LazyColumn's initially-composed viewport the way a schedule slot picked at the wrong time of
 * day could. The Settings gear is reachable from every bottom-nav tab (it lives in MainActivity's
 * shared topBar, not per-screen), so these tests never need to navigate back to the Schedule tab
 * at all.
 */
@RunWith(AndroidJUnit4::class)
class BackupRestoreTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun currentWeekStart(): String =
        LocalDate.now()
            .with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            .format(DateTimeFormatter.ofPattern("uuuu-MM-dd"))

    /** Matches BackupRepositoryImpl's "direct arrays" schema with only a single todo populated. */
    private fun singleTodoBackupJson(todoTitle: String): String {
        val root = JSONObject()
        root.put("exportDate", java.time.Instant.now().toString())
        root.put("version", "2.9.0")
        root.put("platform", "Android")
        val todosArr = JSONArray()
        val todoObj = JSONObject()
        todoObj.put("id", UUID.randomUUID().toString())
        todoObj.put("weekStart", currentWeekStart())
        todoObj.put("title", todoTitle)
        todoObj.put("isCompleted", false)
        todoObj.put("priority", "Medium")
        todoObj.put("category", "General")
        todosArr.put(todoObj)
        root.put("todos", todosArr)
        return root.toString()
    }

    private fun createTodoViaUi(device: UiDevice, title: String) {
        TestSupport.clickTextContains(device, "Todos")
        assertTrue(
            "Expected the Todos screen to load",
            device.wait(Until.hasObject(By.text("Weekly Todos & Strategy")), 10_000)
        )
        val titleField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 10_000)
        assertTrue("Expected the new-todo input field", titleField != null)
        titleField!!.text = title
        TestSupport.clickTextContains(device, "Add")
        assertTrue(
            "Expected the new todo \"$title\" to appear in the list",
            TestSupport.pollUntilVisible(device, title)
        )
    }

    private fun openRestoreDialogAndPasteFromClipboard(device: UiDevice, expectedCountsSubstring: String) {
        TestSupport.openSettingsAtTop(device)
        assertTrue(
            "Expected to scroll down to the Export JSON button",
            TestSupport.scrollUntilVisible(device, "Export JSON", maxSteps = 80, scrollPercent = 0.3f)
        )
        TestSupport.clickTextContains(device, "Restore Data")
        assertTrue(
            "Expected the Restore Data from Backup dialog to open",
            device.wait(Until.hasObject(By.textContains("Restore Data from Backup")), 8_000)
        )

        TestSupport.clickTextContains(device, "Paste from Clipboard")
        assertTrue(
            "Expected the pasted payload to be recognized as a valid DayFlow backup",
            device.wait(Until.hasObject(By.textContains("Valid DayFlow Backup")), 10_000)
        )
        assertTrue(
            "Expected the inspection banner to report the exact counts in the known payload ($expectedCountsSubstring)",
            device.wait(Until.hasObject(By.textContains(expectedCountsSubstring)), 5_000)
        )
    }

    private fun confirmRestoreAndCloseSettings(device: UiDevice) {
        TestSupport.clickTextContains(device, "Confirm Restore")
        assertTrue(
            "Expected the Restore dialog to close once the restore completed",
            device.wait(Until.gone(By.textContains("Restore Data from Backup")), 15_000)
        )
        assertTrue(
            "Expected to scroll down to the Close Settings button",
            TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f)
        )
        TestSupport.clickTextContains(device, "Close Settings")
    }

    @Test
    fun exportingABackupShowsTheReadyConfirmationWithACharacterCount() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Backup Export QA",
            "backup-export-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        TestSupport.openSettingsAtTop(device)
        assertTrue(
            "Expected to scroll down to the Export JSON button",
            TestSupport.scrollUntilVisible(device, "Export JSON", maxSteps = 80, scrollPercent = 0.3f)
        )
        TestSupport.clickTextContains(device, "Export JSON")

        // The Export button also launches an Android share chooser (ACTION_SEND) outside the app;
        // this dismisses it if one actually appeared, then confirms the real target either way.
        TestSupport.dismissShareChooserAndConfirmExportReady(device)
        assertTrue(
            "Expected the confirmation to report a character count",
            device.hasObject(By.textContains("characters"))
        )

        TestSupport.clickTextContains(device, "Done")
        assertTrue(
            "Expected the confirmation dialog to close",
            device.wait(Until.gone(By.textContains("Backup Export Ready")), 5_000)
        )
    }

    @Test
    fun restoringWithoutWipeMergesTheRestoredTodoAlongsideTheExistingOne() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Backup Merge QA",
            "backup-merge-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        val preExistingTitle = "QA-PREEXISTING-TODO-MERGE"
        val restoredTitle = "QA-RESTORED-TODO-MERGE"
        createTodoViaUi(device, preExistingTitle)
        assertTrue(
            "Expected exactly 1 todo before restoring",
            device.wait(Until.hasObject(By.textContains("0/1 goals completed")), 10_000)
        )

        TestSupport.setClipboardText(singleTodoBackupJson(restoredTitle))
        openRestoreDialogAndPasteFromClipboard(device, "Found: 0 slots, 0 habits, 1 todos, 0 categories")

        // Wipe checkbox deliberately left unchecked — this is the merge (non-destructive) path.
        confirmRestoreAndCloseSettings(device)

        assertTrue(
            "Expected the pre-existing todo to survive a non-wipe restore",
            TestSupport.pollUntilVisible(device, preExistingTitle)
        )
        assertTrue(
            "Expected the restored todo to also appear alongside it",
            TestSupport.pollUntilVisible(device, restoredTitle)
        )
        assertTrue(
            "Expected both todos to be counted (0/2 goals completed)",
            device.wait(Until.hasObject(By.textContains("0/2 goals completed")), 10_000)
        )
    }

    @Test
    fun restoringWithWipeDestroysExistingLocalDataButKeepsTheRestoredTodo() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "Backup Wipe QA",
            "backup-wipe-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

        val toBeWipedTitle = "QA-WIPE-SHOULD-DISAPPEAR"
        val toSurviveTitle = "QA-WIPE-SHOULD-SURVIVE"
        createTodoViaUi(device, toBeWipedTitle)
        assertTrue(
            "Expected exactly 1 todo before restoring",
            device.wait(Until.hasObject(By.textContains("0/1 goals completed")), 10_000)
        )

        TestSupport.setClipboardText(singleTodoBackupJson(toSurviveTitle))
        openRestoreDialogAndPasteFromClipboard(device, "Found: 0 slots, 0 habits, 1 todos, 0 categories")

        // This is the destructive path the plan specifically calls out: wipe existing local data
        // (every todo, habit, slot and note — see BackupRepositoryImpl.restoreBackupJson) before
        // applying the restored payload.
        TestSupport.clickTextContains(device, "Wipe existing data")
        confirmRestoreAndCloseSettings(device)

        assertTrue(
            "Expected the restored todo to be present after a wipe-then-restore",
            TestSupport.pollUntilVisible(device, toSurviveTitle)
        )
        assertFalse(
            "Expected the pre-existing todo to have been wiped, not silently retained",
            TestSupport.pollUntilVisible(device, toBeWipedTitle, timeoutMs = 5_000)
        )
        assertTrue(
            "Expected only the surviving restored todo to be counted (0/1 goals completed)",
            device.wait(Until.hasObject(By.textContains("0/1 goals completed")), 10_000)
        )
    }
}
