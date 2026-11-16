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
 * Phase 5 validation: the rest of the Auth screen that Phase 1's login test doesn't touch —
 * Registration, Forgot Password, and Google Sign-In's graceful-failure path. Together with
 * LoginAndSeededDataTest, this closes out item 1 of Phase 2's original scope as far as this
 * environment can take it: Instant Demo Mode has no UI entry point to test (see
 * mobile/docs/TECHNICAL_PLAN.md's Phases 5-11 note — reported as a finding, not testable), and
 * Google Sign-In's real success path needs a live Google credential this environment doesn't
 * have, so only its failure/cancellation handling is in scope.
 *
 * No backend seeding needed for registration specifically — the account doesn't exist until the
 * test itself creates it, with a unique email per run so re-running this test never collides with
 * an earlier run's account.
 */
@RunWith(AndroidJUnit4::class)
class AuthCompletionTest {

    // All three @Test methods below run in one am instrument process with no pm clear between
    // them, and JUnit's default method order isn't guaranteed to be declaration order — without
    // this, the registration test's logged-in session could carry into whichever test runs next,
    // landing it on the main shell instead of the Auth screen it expects. See
    // TestSupport.resetAppState's own doc comment for the full reasoning.
    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    @Test
    fun registrationCreatesAnAccountAndLogsStraightIn() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.launchApp(device)

        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-register-$uniqueSuffix@dayflow-qa.test"
        val password = "CorrectHorseBattery9"
        TestSupport.submitRegistration(device, "QA Register Test", email, password)

        assertTrue(
            "Expected registration to log straight into the main app shell (no separate " +
                "verification step), the same way AuthViewModel.register() sets " +
                "isAuthenticated = true directly",
            TestSupport.pollUntilVisible(device, "Schedule")
        )
    }

    @Test
    fun forgotPasswordShowsTheGenericSuccessMessage() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.launchApp(device)

        // The dialog pre-fills its own email field from whatever's already typed into the main
        // Sign In screen's email field, so typing it there first avoids any ambiguity about
        // which EditText to target once the dialog is open (the screen behind the dialog is
        // still in the accessibility tree, just visually covered, so "any EditText on screen"
        // would otherwise match more than one node).
        val emailField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 15_000)
        assertTrue("Expected the Email Address field on the Sign In tab", emailField != null)
        emailField!!.text = "mobile-qa-forgot-${System.currentTimeMillis()}@dayflow-qa.test"

        TestSupport.clickTextContains(device, "Forgot password?")
        assertTrue(
            "Expected the Reset Password dialog to open",
            device.wait(Until.hasObject(By.text("Reset Password")), 10_000)
        )
        TestSupport.clickTextContains(device, "Send Reset Link")

        // Exact text per contract/API_CONTRACT.md §1.7 — a generic message regardless of whether
        // the email is actually registered (prevents account-enumeration), so this assertion
        // holds whether or not the address above happens to exist.
        assertTrue(
            "Expected the generic forgot-password success banner on the main Auth screen",
            device.wait(Until.hasObject(By.textContains("password reset link has been dispatched")), 15_000)
        )
    }

    @Test
    fun googleSignInFailsGracefullyWithoutACrashOrConfiguredGoogleAccount() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        TestSupport.launchApp(device)

        TestSupport.clickTextContains(device, "Sign in with Google")

        // This AVD has no Google account configured, so the real Credential Manager flow cannot
        // succeed here — the point of this test is specifically that it doesn't crash or strand
        // the user on a broken screen. Whatever the exact failure (no credentials available, the
        // picker being cancelled, etc.), the app should settle back on a screen where the normal
        // Sign In fields are still present and usable.
        assertTrue(
            "Expected the app to still be on a usable Auth screen (Email Address field present) " +
                "after a Google Sign-In attempt with no configured Google account — not crashed, " +
                "not stuck on an unresponsive screen",
            device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 20_000)
        )
        assertTrue(
            "Expected the app process to still be alive and in the foreground after the attempt",
            device.wait(Until.hasObject(By.pkg(TestSupport.TARGET_APP_PACKAGE).depth(0)), 5_000)
        )
    }
}
