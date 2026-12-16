package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestName
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/**
 * Phase 13: the QA test matrix in `docs/QA_HANDOFF_MOBILE_SECURITY_AND_NOTIFICATIONS_v1.0.3.md`
 * §3 (SEC-1..9), covering the 2026-12-07 security hardening release
 * (`docs/MOBILE_SECURITY_HANDOFF.md`). Notification reliability (NOTIF-1..4) is its own file,
 * `NotificationReliabilityTest.kt`.
 *
 * Every test here registers (or is handed, by its run script) its own disposable account — same
 * reasoning as every other security-sensitive phase: these flows permanently mutate account state
 * (suspend, logout-everywhere, password change) in ways a shared seeded user can't tolerate.
 *
 * **What's deliberately NOT covered here, and why** (same honesty standard as the rest of this
 * harness's known-gaps sections):
 *  - **SEC-7** (`TokenManager` release-keystore hardening): the spec itself calls for a release
 *    APK on a physical device. [sec7_debugBuildUsesThePlaintextDevPrefsFallbackAsDesigned] below
 *    is the closest this harness can get — it confirms the *debug*-build fallback path
 *    (`TokenManager.kt`'s own `BuildConfig.DEBUG || isEmulator` branch) behaves as that code
 *    intends, which is a real but much narrower claim than SEC-7 itself.
 *  - **SEC-1's HTTP 429 half** (triggering the real IP rate limit): needs 6+ requests inside one
 *    15-minute window. The cooldown-UI half (this file's own SEC-1 test) is driven by the client
 *    unconditionally after a single successful send, so it's fully covered without needing to
 *    actually exhaust the limiter — forcing the limiter itself is a backend-level concern already
 *    exercised by the dev team's own rate-limiter tests, not something worth a slow/flaky 6-minute
 *    UI test here.
 *  - **SEC-8's 429 MutationDrainer backoff half**: needs the QA backend to return a fault-injected
 *    429 on demand, which this stack has no lever for. The hex-color half is covered.
 *  - **SEC-9's network-payload-inspection half** (confirming `notes: null` in the wire payload,
 *    and forcing a real HTTP 413): needs a MITM proxy between the app and the QA backend, and a
 *    single sheet's content alone can't reach the 150KB/sheet 413 threshold the spec describes
 *    (50k chars is the client-side display warning; 413 is a much larger multi-sheet backend cap).
 *    The counter/banner UI half (this file's own SEC-9 test) is covered.
 *  All five are already covered dev-side per the handoff doc's own §5 (81/81 unit tests passing,
 *  including `SecurityHardeningTest`/`MutationDrainerTest` on the engineering side — a same-named
 *  but entirely different file from this one).
 */
@RunWith(AndroidJUnit4::class)
class SecurityHardeningTest {

    @get:Rule
    val testName = TestName()

    // SEC-3's step 2 and 3 are deliberately sequenced (by `run-security-hardening-test.sh`)
    // against the SAME still-running app process left behind by step 1 — no pm clear/relaunch in
    // between, since step 2 needs the still-offline, still-logged-in session and pending mutation
    // step 1 created, and step 3 needs step 2's forced-logout state. Running the blanket
    // resetAppState() here before those two methods (as it does for every other @Test) silently
    // wiped all of that via pm clear before the test body even started — a real run's logcat
    // during a step 2 failure showed "Force stopping com.dayflowapp.mobile ... clear data" at the
    // very start of that instrumentation run, which is why the reconnect-triggered sync had
    // nothing to reconnect: there was no session left to retry.
    private val sec3ContinuationTests = setOf(
        "sec3_step2_reconnectingAfterSuspensionForcesLogoutWithTheSuspensionMessage",
        "sec3_step3_reactivatedAccountLogsBackInNormally"
    )

    @Before
    fun resetAppState() {
        if (testName.methodName in sec3ContinuationTests) return
        TestSupport.resetAppState()
    }

    /** SEC-1: the "Forgot password?" link and its dialog both reflect the 60s resend cooldown. */
    @Test
    fun sec1_forgotPasswordShowsSixtySecondResendCooldownAfterASuccessfulSend() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = "mobile-qa-forgotpw-${UUID.randomUUID()}@dayflow-qa.test"

        TestSupport.launchApp(device)
        TestSupport.clickTextContains(device, "Forgot password?")
        assertTrue(
            "Expected the Reset Password dialog to open",
            device.wait(Until.hasObject(By.textContains("Reset Password")), 10_000)
        )

        val emailField = TestSupport.findBlankInputField(device)
        assertTrue("Expected the Email Address field in the Reset Password dialog", emailField != null)
        emailField!!.text = email
        TestSupport.clickExactText(device, "Send Reset Link")

        // The dialog closes immediately on submit (AuthScreen.kt does not wait for the async
        // result before dismissing) — the cooldown is driven by AuthViewModel's own state, which
        // the still-visible link on the main Auth screen reflects independently of the dialog.
        assertTrue(
            "Expected the \"Forgot password?\" link to switch to showing a resend countdown",
            device.wait(Until.hasObject(By.textContains("Forgot password? (Resend in")), 15_000)
        )

        // Re-open the dialog (substring match still finds the link even with its new countdown
        // text) and confirm it also reflects the active cooldown, not just the outer link.
        TestSupport.clickTextContains(device, "Forgot password?")
        assertTrue(
            "Expected the dialog to show its own \"Resend available in\" cooldown message",
            device.wait(Until.hasObject(By.textContains("Resend available in")), 10_000)
        )
        assertTrue(
            "Expected the dialog's submit button to read \"Resend in Xs\", not \"Send Reset Link\", while on cooldown",
            device.hasObject(By.textContains("Resend in"))
        )
        assertFalse(
            "Expected \"Send Reset Link\" to be gone while the cooldown is active",
            device.hasObject(By.text("Send Reset Link"))
        )
    }

    /**
     * SEC-2: changing the password mid-session must persist a fresh JWT (`POST
     * /api/auth/change-password` per `AuthInterceptor`/`AuthRepository`) and keep the session
     * alive — the real risk this guards against is the OLD pre-change JWT still being used for
     * the very next request and getting a forced 401 logout before the new one is ever saved.
     */
    @Test
    fun sec2_changingPasswordKeepsTheSessionAliveForTheNextApiCallWithNoForcedLogout() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = "mobile-qa-sec2-${UUID.randomUUID()}@dayflow-qa.test"
        val oldPassword = "CorrectHorseBattery9"
        val newPassword = "DifferentHorseBattery7"

        TestSupport.registerAndLandOnMainShell(device, "QA SEC2 Test", email, oldPassword)
        TestSupport.openSettings(device)
        TestSupport.scrollUntilVisible(device, "Change")
        TestSupport.clickExactText(device, "Change")
        assertTrue(
            "Expected the Change Password dialog to open",
            device.wait(Until.hasObject(By.textContains("Change Account Password")), 10_000)
        )

        val fields = device.wait(Until.findObjects(By.clazz("android.widget.EditText")), 10_000)
        assertTrue("Expected 3 fields (Current/New/Confirm) on the Change Password dialog", fields != null && fields.size >= 3)
        fields!![0].text = oldPassword
        fields[1].text = newPassword
        fields[2].text = newPassword
        TestSupport.clickExactText(device, "Update")
        assertTrue(
            "Expected the Change Password dialog to close after a successful update",
            device.wait(Until.gone(By.textContains("Change Account Password")), 15_000)
        )

        // The real check: WITHOUT logging out, immediately make another authenticated call and
        // confirm it succeeds — no forced trip back to the Auth screen, which is what a stale
        // pre-change JWT still being used would cause (AuthInterceptor forces logout on any
        // 401/403, which a now-invalid old token would trigger on the very next request).
        TestSupport.clickExactText(device, "Close Settings")
        TestSupport.clickExactText(device, "Habits")
        assertTrue(
            "Expected the Habits screen to load normally on the first API call after changing " +
                "the password — a forced logout here would mean the refreshed JWT wasn't persisted",
            device.wait(Until.hasObject(By.textContains("Daily Discipline Goal")), 15_000)
        )
        assertFalse(
            "Expected to NOT have been bounced back to the Auth screen",
            device.hasObject(By.clazz("android.widget.EditText"))
        )
    }

    /**
     * SEC-4 (Sign Out All Devices half; single-device Logout + the UI trigger itself are already
     * covered by `AccountSecurityTest.logoutFromTheMainHeaderPillReturnsToTheAuthScreen`). The
     * real claim under test — "revokes all sessions, including Web" — can't be observed by
     * watching this one UI session alone (it would look identical to an ordinary single-device
     * logout from the inside); `sec4Token`, a second, independently-obtained JWT for the SAME
     * account that this test never touches, is what the run script checks server-side afterward
     * via `GET /api/auth/me` to confirm it got revoked too, not just this session's own token.
     */
    @Test
    fun sec4_signOutAllDevicesReturnsToAuthScreen() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = TestSupport.arg("sec4Email")
        val password = TestSupport.arg("sec4Password")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected to land on the Schedule screen after login",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)

        TestSupport.openSettings(device)
        TestSupport.scrollUntilVisible(device, "Sign Out All Devices")
        TestSupport.clickExactText(device, "Sign Out All")
        assertTrue(
            "Expected the Sign Out All Devices confirmation dialog to open",
            device.wait(Until.hasObject(By.textContains("Sign Out All Devices?")), 10_000)
        )
        TestSupport.clickExactText(device, "Sign Out All")

        assertTrue(
            "Expected signing out of all devices to return to the Auth screen",
            device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 15_000)
        )
    }

    /** SEC-5: no UI at all — a pure manifest/package-state assertion. */
    @Test
    fun sec5_allowBackupIsDisabledInTheInstalledPackage() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val dump = device.executeShellCommand("dumpsys package ${TestSupport.TARGET_APP_PACKAGE}")
        assertTrue(
            "Expected dumpsys package to report ALLOW_BACKUP among the app's flags " +
                "(its ABSENCE from the flags list is what android:allowBackup=\"false\" produces), got: $dump",
            !dump.contains("ALLOW_BACKUP")
        )
    }

    /**
     * SEC-6: `SlotAlertReceiver` must be `android:exported="false"` now, while
     * `BootCompletedReceiver` stays exported. No UI.
     *
     * A real run first tried this via `adb shell am broadcast -a ... -n ...` against each
     * receiver, expecting the non-exported one to be rejected. Both broadcasts "completed"
     * normally instead — `adb shell`'s `am` command runs with shell (or, after this harness's own
     * `adb root`, literal root) privilege, and Android's component-export check explicitly exempts
     * the shell/root UID so `am start`/`am broadcast -n` can reach ANY component for
     * debugging, exported or not. That's by design, not a hole a real third-party app (an
     * ordinary UID) could exploit — but it also means this mechanism can never observe
     * `exported=false` actually doing anything. `PackageManager.getReceiverInfo` reads the
     * manifest-declared flag directly instead, the same authoritative source `adb shell`'s
     * elevated privilege was bypassing, and is the same kind of pure manifest/package-state
     * assertion SEC-5 already uses for `allowBackup`.
     */
    @Test
    fun sec6_slotAlertReceiverRejectsExternalBroadcastButBootCompletedReceiverStaysExported() {
        val packageManager = InstrumentationRegistry.getInstrumentation().targetContext.packageManager

        val slotAlertReceiver = packageManager.getReceiverInfo(
            android.content.ComponentName(TestSupport.TARGET_APP_PACKAGE, "${TestSupport.TARGET_APP_PACKAGE}.notification.SlotAlertReceiver"),
            0
        )
        assertFalse(
            "Expected SlotAlertReceiver's manifest-declared exported flag to be false",
            slotAlertReceiver.exported
        )

        val bootCompletedReceiver = packageManager.getReceiverInfo(
            android.content.ComponentName(TestSupport.TARGET_APP_PACKAGE, "${TestSupport.TARGET_APP_PACKAGE}.notification.BootCompletedReceiver"),
            0
        )
        assertTrue(
            "Expected BootCompletedReceiver to stay exported=true",
            bootCompletedReceiver.exported
        )
    }

    /**
     * SEC-7, debug-build approximation only (see class doc). `TokenManager.kt`'s own `prefs`
     * accessor takes the `BuildConfig.DEBUG || isEmulator` branch straight to the plaintext
     * `dayflow_dev_prefs` file by design — this confirms that intended fallback actually happens
     * (and that the encrypted file is correspondingly absent) on exactly the build/device
     * combination this harness runs on, not the release-build claim SEC-7 itself makes.
     */
    @Test
    fun sec7_debugBuildUsesThePlaintextDevPrefsFallbackAsDesigned() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = "mobile-qa-sec7-${UUID.randomUUID()}@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA SEC7 Test", email, "CorrectHorseBattery9")

        val sharedPrefsDir = "/data/data/${TestSupport.TARGET_APP_PACKAGE}/shared_prefs"
        val listing = device.executeShellCommand("ls $sharedPrefsDir")
        assertTrue(
            "Expected the plaintext dayflow_dev_prefs.xml file on this debug/emulator build, found: $listing",
            listing.contains("dayflow_dev_prefs.xml")
        )
        assertFalse(
            "Expected NO EncryptedSharedPreferences file to exist alongside it on this build, found: $listing",
            listing.contains("encrypted") || listing.contains("dayflow_prefs.xml")
        )

        val tokenPresent = device.executeShellCommand("cat $sharedPrefsDir/dayflow_dev_prefs.xml")
        assertTrue(
            "Expected the plaintext prefs file to actually contain the saved jwt_token entry, got: $tokenPresent",
            tokenPresent.contains("jwt_token")
        )
    }

    /**
     * SEC-8 (hex-color half only, see class doc). The in-app color picker only ever offers
     * pre-validated 6-digit hex swatches (`AddCategoryDialog`'s own `colors` list), so this can't
     * exercise malformed input through the UI — it instead confirms the full pipe end-to-end: a
     * category created through the real dialog is persisted server-side as a strict `#RRGGBB`
     * value, via `CategoryColorValidator.normalizeToHex6`. The run script does the actual
     * server-side regex check against `GET /api/categories` using the credentials written below.
     */
    @Test
    fun sec8_customCategoryColorIsPersistedAsStrictSixDigitHex() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = "mobile-qa-sec8-${UUID.randomUUID()}@dayflow-qa.test"
        val password = "CorrectHorseBattery9"
        val categoryName = "QA Hex Category ${System.currentTimeMillis()}"

        TestSupport.registerAndLandOnMainShell(device, "QA SEC8 Test", email, password)
        TestSupport.openSettingsAtTop(device)
        assertTrue(
            "Expected to be able to scroll down to \"+ Add Category\"",
            TestSupport.scrollUntilVisible(device, "+ Add Category", maxSteps = 80, scrollPercent = 0.3f)
        )
        TestSupport.clickExactText(device, "+ Add Category")
        assertTrue(
            "Expected the Add Custom Category dialog to open",
            device.wait(Until.hasObject(By.textContains("Add Custom Category")), 10_000)
        )
        val nameField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 5_000)
        assertTrue("Expected a category name input field", nameField != null)
        nameField!!.text = categoryName
        TestSupport.clickExactText(device, "Create")
        assertTrue(
            "Expected the dialog to close after creating the category",
            device.wait(Until.gone(By.textContains("Add Custom Category")), 10_000)
        )

        // Hand credentials + the category name to the run script for the server-side regex check
        // — the same "Kotlin drives the UI, the script verifies the real backend state" split
        // OfflineSyncTest already established, since there's no HTTP client wired into this test.
        val targetContext = InstrumentationRegistry.getInstrumentation().targetContext
        File(targetContext.filesDir, "sec8-category-check.txt").writeText("$email\n$password\n$categoryName")
    }

    /**
     * SEC-9 (counter/banner UI half only, see class doc). Exact thresholds and text from
     * `TodosViewModel.WARN_SHEET_CHARS`/`MAX_SHEET_CHARS` (45,000 / 50,000) and `TodosScreen.kt`'s
     * footer/banner composables.
     */
    @Test
    fun sec9_notesCounterTransitionsAmberAtFortyFiveThousandAndBannersPastFiftyThousand() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.registerAndLandOnMainShell(
            device,
            "QA SEC9 Test",
            "mobile-qa-sec9-${UUID.randomUUID()}@dayflow-qa.test",
            "CorrectHorseBattery9"
        )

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

        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 8_000)
        assertTrue("Expected the note editor's text field", field != null)

        // Injecting tens of thousands of characters via the accessibility SET_TEXT action and
        // waiting for Compose to recompose off the result is genuinely slow and variable under
        // load. Diagnostic UI dumps captured at the moment a 10-20s wait timed out, pulled from
        // several real failing runs, consistently showed the correct, fully up-to-date text
        // (editor content intact at the full 46,000/51,000 chars, footer/counter already showing
        // the right message) — the content was never lost and nothing was covering it; Compose
        // simply hadn't finished recomposing within the wait's margin yet on that particular run.
        // A 45s margin still had a single real timeout (139s total run) in a later batch, so the
        // margin below is 90s — generous against real observed lag, not guessed.
        field!!.text = "a".repeat(46_000)
        assertTrue(
            // UPDATE 2026-12-14 (commit 4fc2b03): TodosScreen's counter/footer copy was shortened
            // as part of a layout-alignment pass ("Approaching 50,000-char sheet limit" -> "Near
            // 50k limit") — purely cosmetic, same WARN_SHEET_CHARS threshold and color change.
            "Expected the footer to warn once past the 45,000-char WARN threshold",
            device.wait(Until.hasObject(By.textContains("Near 50k limit")), 90_000)
        )
        assertTrue(
            "Expected the live counter to read 46,000 / 50,000 chars",
            device.wait(Until.hasObject(By.textContains("46,000 / 50,000 chars")), 90_000)
        )
        assertFalse(
            "Expected no over-limit banner yet at 46,000 chars",
            device.hasObject(By.textContains("exceeds the 50,000-character cloud limit"))
        )

        // Re-fetching the EditText node here rather than reusing `field` (captured before the
        // 46,000-char write above) matters: that write triggers a Compose recomposition which
        // can recreate the underlying accessibility node, leaving `field` stale — a real run's
        // diagnostic confirmed a stale UiObject2 reading back garbage (183 chars) right after a
        // write landed correctly. Writing 51,000 chars through a stale reference risks the SET_TEXT
        // action silently landing on a node Compose has already discarded.
        val fieldForSecondWrite = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 8_000)
        assertTrue("Expected the note editor's text field to still be present", fieldForSecondWrite != null)
        fieldForSecondWrite!!.text = "a".repeat(51_000)
        assertTrue(
            "Expected the over-limit warning banner once past 50,000 chars",
            device.wait(Until.hasObject(By.textContains("exceeds the 50,000-character cloud limit")), 90_000)
        )
        assertTrue(
            "Expected the banner's own \"+ New Sheet\" shortcut",
            device.wait(Until.hasObject(By.textContains("New Sheet")), 90_000)
        )

        // The footer Row sits at the very bottom of the screen, right where the soft keyboard can
        // cover it when shown. dismissImeIfShown only acts if the IME is actually open (checked via
        // dumpsys input_method's mInputShown), avoiding the regression an unconditional pressBack()
        // caused (navigating away when the IME wasn't shown).
        TestSupport.dismissImeIfShown(device)
        assertTrue(
            "Expected the footer to switch to the limit-exceeded message",
            device.wait(Until.hasObject(By.textContains("Limit exceeded")), 90_000)
        )
        assertTrue(
            "Expected the live counter to read 51,000 / 50,000 chars",
            device.wait(Until.hasObject(By.textContains("51,000 / 50,000 chars")), 90_000)
        )
    }

    /**
     * SEC-3, step 1 of 3 (see `run-security-hardening-test.sh`, which sequences all three against
     * the SAME still-running app process — the suspend/reactivate calls in between are host-side
     * `node dist/admin/cli.js disable|enable` invocations with no safe way to interleave them
     * inside one blocking `am instrument` call). This step creates a pending offline mutation
     * (same proven "go offline, create a todo" trigger `OfflineSyncTest` already validated) and
     * deliberately leaves the device offline and the app running — the script disables the
     * account next, before step 2 reconnects.
     */
    @Test
    fun sec3_step1_createsPendingMutationWhileOfflineBeforeSuspension() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = TestSupport.arg("sec3Email")
        val password = TestSupport.arg("sec3Password")

        TestSupport.registerAndLandOnMainShell(device, "QA SEC3 Test", email, password)

        device.executeShellCommand("svc wifi disable")
        device.executeShellCommand("svc data disable")
        assertTrue(
            "Expected the \"Offline Mode\" banner once connectivity drops",
            device.wait(Until.hasObject(By.textContains("Offline Mode")), 20_000)
        )

        TestSupport.clickTextContains(device, "Todos")
        assertTrue(
            "Expected the Todos screen to load",
            device.wait(Until.hasObject(By.text("Weekly Todos & Strategy")), 10_000)
        )
        val todoTitle = "QA-SEC3-PENDING-${System.currentTimeMillis()}"
        val titleField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 10_000)
        assertTrue("Expected the new-todo input field", titleField != null)
        titleField!!.text = todoTitle
        TestSupport.clickTextContains(device, "Add")
        assertTrue(
            "Expected the offline-created todo to appear immediately (optimistic local write)",
            device.wait(Until.hasObject(By.textContains(todoTitle)), 10_000)
        )

        val targetContext = InstrumentationRegistry.getInstrumentation().targetContext
        File(targetContext.filesDir, "sec3-pending-todo-title.txt").writeText(todoTitle)

        // Deliberately left offline, on the Todos screen, with the mutation still queued — the
        // run script suspends the account now, before step 2 reconnects.
    }

    /**
     * SEC-3, step 2 of 3. Picks up still offline, now suspended (the run script called
     * `node dist/admin/cli.js disable` in between). Reconnecting should force an immediate logout
     * with the exact 403 message `AuthInterceptor`/`authMiddleware.ts` both produce — AND Room's
     * `mutation_queue` must NOT be wiped, which step 3 (after reactivation) is what actually
     * proves, not this step by itself.
     */
    @Test
    fun sec3_step2_reconnectingAfterSuspensionForcesLogoutWithTheSuspensionMessage() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        device.executeShellCommand("svc wifi enable")
        device.executeShellCommand("svc data enable")

        // Generous timeout: this depends on SyncManager's reconnect-triggered drain attempt
        // actually firing and getting the 403 back, the same genuinely-variable-timing gap
        // OfflineSyncTest's own reconnect check documents (observed 20-45s there).
        assertTrue(
            "Expected the suspension error message once a sync attempt hits the now-403'd account",
            device.wait(Until.hasObject(By.textContains("suspended")), 60_000)
        )
        assertTrue(
            "Expected to land back on the Auth screen (its EditText fields present)",
            device.hasObject(By.clazz("android.widget.EditText"))
        )
    }

    /**
     * SEC-3, step 3 of 3. Picks up logged out, now reactivated (the run script called
     * `node dist/admin/cli.js enable` in between). Logging back in with the SAME credentials
     * proving the account isn't permanently bricked; the run script's own follow-up check (same
     * direct-API-query style `OfflineSyncTest` established) confirms the todo queued back in
     * step 1 actually reached the server once reconnected post-reactivation — the real proof the
     * offline mutation queue was preserved through the 403, not silently dropped.
     */
    @Test
    fun sec3_step3_reactivatedAccountLogsBackInNormally() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val email = TestSupport.arg("sec3Email")
        val password = TestSupport.arg("sec3Password")

        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected logging back in with the reactivated account to succeed",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
    }
}
