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

/**
 * Phase 6: Change Password and Delete Account get their own deliberate phase, separate from the
 * rest of Settings (Phase 7), because both are genuinely destructive/security-sensitive — the
 * same reasoning the web QA track already applies to account deletion there. Logout (the main
 * header pill) rides along as a small, low-risk addition.
 *
 * Every test registers its own disposable account rather than reusing seed-qa-data.mjs's shared
 * seeded user — Change Password and Delete Account both permanently mutate the account they act
 * on, and that shared user is relied on by other phases (Habits & Todos, Notification/Alarm,
 * Offline Sync). No backend seeding needed at all, same as Phase 5.
 *
 * Out of scope: the biometric-lock re-entry screen's own "Log Out" button (MainActivity.kt). That
 * screen only ever renders when `BiometricHelper.isBiometricAvailable()` is true, which requires
 * a device-level screen lock or enrolled biometric — unrelated to, and not reachable through, the
 * in-app "Biometric App Lock" toggle (see the toggle test below, and the finding it documents).
 * Setting up a PIN on the AVD just to reach that screen is a device-provisioning concern, not an
 * app-behavior one, and out of proportion to what it would validate here.
 */
@RunWith(AndroidJUnit4::class)
class AccountSecurityTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    private fun registerAndLandOnMainShell(device: UiDevice, displayName: String, email: String, password: String) {
        TestSupport.launchApp(device)
        TestSupport.submitRegistration(device, displayName, email, password)
        assertTrue(
            "Expected registration to log straight into the main app shell",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
        TestSupport.dismissNotificationPermissionIfPresent(device)
    }

    private fun openSettings(device: UiDevice) {
        TestSupport.clickDescContains(device, "Settings")
        assertTrue(
            "Expected the Settings sheet to open and scroll down to its Account & App Security section",
            device.wait(Until.hasObject(By.textContains("Account & App Security")), 8_000)
                .let { it || TestSupport.scrollUntilVisible(device, "Account & App Security") }
        )
    }

    @Test
    fun changePasswordUpdatesCredentialsAndTheNewPasswordActuallyWorks() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-changepw-$uniqueSuffix@dayflow-qa.test"
        val oldPassword = "CorrectHorseBattery9"
        val newPassword = "DifferentHorseBattery7"

        registerAndLandOnMainShell(device, "QA ChangePW Test", email, oldPassword)
        openSettings(device)

        TestSupport.scrollUntilVisible(device, "Change")
        TestSupport.clickExactText(device, "Change")
        assertTrue(
            "Expected the Change Password dialog to open",
            device.wait(Until.hasObject(By.textContains("Change Account Password")), 10_000)
        )

        // The dialog's 3 fields have no individual labels, just placeholders — index into the
        // EditTexts directly, the same way submitRegistration does for its own 3-field form.
        val fields = device.wait(Until.findObjects(By.clazz("android.widget.EditText")), 10_000)
        check(fields != null && fields.size >= 3) {
            "Expected 3 input fields (Current/New/Confirm Password) on the Change Password dialog"
        }
        fields[0].text = oldPassword
        fields[1].text = newPassword
        fields[2].text = newPassword
        TestSupport.clickExactText(device, "Update")

        // Success dismisses the dialog (no persistent on-screen confirmation — just a Toast,
        // which is too short-lived with LENGTH_LONG's ~3.5s window to reliably assert on here).
        // The dialog's own title disappearing is a reliable signal the submit succeeded instead
        // of silently failing validation.
        assertTrue(
            "Expected the Change Password dialog to close after a successful update",
            device.wait(Until.gone(By.textContains("Change Account Password")), 15_000)
        )

        TestSupport.clickExactText(device, "Close Settings")
        TestSupport.clickExactText(device, "Logout")
        assertTrue(
            "Expected logging out to return to the Auth screen",
            device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 15_000)
        )

        // The real check: the OLD password must no longer work, and the NEW one must.
        TestSupport.submitLogin(device, email, oldPassword)
        assertTrue(
            "Expected the old password to be rejected after it was changed",
            device.wait(Until.hasObject(By.textContains("Invalid email or password")), 15_000)
        )

        // Still on the Auth screen from the failed attempt above — no need to relaunch, just
        // overwrite the fields and submit again.
        TestSupport.submitLogin(device, email, newPassword)
        assertTrue(
            "Expected the new password to log in successfully",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
    }

    @Test
    fun deleteAccountRemovesTheAccountFromTheServer() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-delete-$uniqueSuffix@dayflow-qa.test"
        val password = "CorrectHorseBattery9"

        registerAndLandOnMainShell(device, "QA Delete Test", email, password)
        openSettings(device)

        TestSupport.scrollUntilVisible(device, "Delete")
        TestSupport.clickExactText(device, "Delete")
        assertTrue(
            "Expected the Delete Account dialog to open",
            device.wait(Until.hasObject(By.textContains("Delete DayFlow Account")), 10_000)
        )

        // A password-registered account (not Google-only) has hasPassword == true, so the dialog
        // asks for the account password rather than a typed "DELETE"/email confirmation.
        val passwordField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 10_000)
        assertTrue("Expected the Account Password confirmation field", passwordField != null)
        passwordField!!.text = password
        // Exact text "Delete Account" is shared with the settings row's own (now-covered) label
        // behind this dialog — clickExactText's bottom-most-of-ties rule picks the dialog's own
        // submit button, not the label sitting higher up in the still-scrolled settings sheet.
        TestSupport.clickExactText(device, "Delete Account")

        assertTrue(
            "Expected deleting the account to return to the Auth screen",
            device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 15_000)
        )

        // The real check: the account must actually be gone server-side, not just logged out
        // client-side — attempting to log back in with the same credentials must fail.
        TestSupport.submitLogin(device, email, password)
        assertTrue(
            "Expected login to fail for a deleted account",
            device.wait(Until.hasObject(By.textContains("Invalid email or password")), 15_000)
        )
    }

    @Test
    fun logoutFromTheMainHeaderPillReturnsToTheAuthScreen() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-logout-$uniqueSuffix@dayflow-qa.test"
        val password = "CorrectHorseBattery9"

        registerAndLandOnMainShell(device, "QA Logout Test", email, password)

        // No confirmation dialog — a single tap logs out immediately. A generous timeout here,
        // not just on launchApp: this environment has shown occasional system-wide slowness
        // (pollUntilVisible needing its scroll-and-search fallback just to see "Schedule" at all)
        // that isn't specific to any one screen transition.
        TestSupport.clickExactText(device, "Logout")
        assertTrue(
            "Expected logging out to return to the Auth screen (Sign In fields present)",
            device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 30_000)
        )
    }

    /**
     * The "Biometric App Lock" toggle itself: confirms it flips and persists (re-opening
     * Settings still shows the new state) — exercising
     * SettingsViewModel.setBiometricsEnabled/TokenManager, previously zero coverage.
     *
     * This does NOT and cannot confirm the toggle actually locks anything — by reading
     * MainActivity.kt, the biometric re-entry screen is gated solely by
     * `BiometricHelper.isBiometricAvailable()` (device-level screen lock/biometric enrollment),
     * never by this persisted setting. A user can enable "Biometric App Lock" expecting it to
     * require unlocking DayFlow and get no enforcement at all if there's also no device-level
     * lock configured. Flagged as a finding for the dev team in the closing report, not something
     * a black-box UI test can itself assert (there's no on-screen signal that "the app would have
     * been reachable without authenticating" — the absence of a screen that never appears either
     * way).
     */
    @Test
    fun biometricAppLockToggleFlipsAndPersists() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-biolock-$uniqueSuffix@dayflow-qa.test"
        val password = "CorrectHorseBattery9"

        registerAndLandOnMainShell(device, "QA BioLock Test", email, password)
        openSettings(device)
        TestSupport.scrollUntilVisible(device, "Biometric App Lock")

        val toggle = TestSupport.findSwitchNearLabel(device, "Biometric App Lock")
        assertTrue("Expected a Switch next to \"Biometric App Lock\"", toggle != null)
        val wasChecked = toggle!!.isChecked
        toggle.click()

        // The onCheckedChange callback also fires a Toast, but Toast windows are too unreliable
        // to assert on through UiAutomator (short-lived, and not every OEM/emulator surface
        // exposes them to the accessibility tree the same way as app windows) — the Switch's own
        // state flipping is the direct, reliable signal that the click took effect.
        device.waitForIdle(2_000)
        assertTrue(
            "Expected the Switch's checked state to flip after clicking it",
            TestSupport.findSwitchNearLabel(device, "Biometric App Lock")?.isChecked != wasChecked
        )

        TestSupport.clickExactText(device, "Close Settings")
        openSettings(device)
        TestSupport.scrollUntilVisible(device, "Biometric App Lock")
        val toggleAfterReopen = TestSupport.findSwitchNearLabel(device, "Biometric App Lock")
        assertTrue("Expected the Switch to still be present after reopening Settings", toggleAfterReopen != null)
        assertTrue(
            "Expected the toggle's new state to have persisted across closing and reopening Settings",
            toggleAfterReopen!!.isChecked != wasChecked
        )
    }
}
