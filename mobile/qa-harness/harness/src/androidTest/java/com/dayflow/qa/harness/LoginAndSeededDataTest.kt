package com.dayflow.qa.harness

import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 1 validation: logs in to the real, unmodified DayFlow debug app — through whatever
 * https://10.0.2.2:443 actually resolves to at the time (the guest-side iptables redirect from
 * mobile/docs/NETWORK_ISOLATION.md §4, pointed at the real QA backend stack rather than a stub
 * listener) — using a user + schedule slot seeded via
 * mobile/qa-harness/backend/seed-qa-data.mjs, then confirms the seeded data actually renders.
 *
 * Credentials are read from instrumentation arguments (passed by
 * scripts/run-login-smoke-test.sh), not hardcoded, so this test has no coupling to any specific
 * seeded run.
 */
@RunWith(AndroidJUnit4::class)
class LoginAndSeededDataTest {

    private val targetAppPackage = "com.dayflow.app"

    private fun arg(name: String): String =
        InstrumentationRegistry.getArguments().getString(name)
            ?: throw IllegalStateException("Missing instrumentation argument: $name")

    @Test
    fun loginRendersSeededSchedule() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = arg("qaEmail")
        val password = arg("qaPassword")
        val plannedTask = arg("qaPlannedTask")

        context.packageManager.getLaunchIntentForPackage(targetAppPackage)!!
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            .let(context::startActivity)

        assertTrue(
            "App did not come to the foreground",
            device.wait(Until.hasObject(By.pkg(targetAppPackage).depth(0)), 45_000)
        )

        // Two EditText-equivalent nodes on the default "Sign In" tab: Email, then Password.
        val fields = device.wait(
            Until.findObjects(By.clazz("android.widget.EditText")),
            15_000
        )
        assertTrue("Expected at least 2 input fields on the auth screen", fields != null && fields.size >= 2)
        fields[0].text = email
        fields[1].text = password

        // "Sign In" appears twice: the already-selected tab label near the top, and the actual
        // submit button below the input fields. By.text() alone can't tell them apart (both
        // report clickable=false at the TextView leaf — Compose exposes the real click target on
        // a merged parent node UiAutomator doesn't surface separately here), so disambiguate by
        // screen position and take the bottom-most match, which is the submit button.
        val signInCandidates = device.wait(Until.findObjects(By.text("Sign In")), 10_000)
        assertTrue("Could not find any \"Sign In\" node", signInCandidates != null && signInCandidates.isNotEmpty())
        val signInButton = signInCandidates.maxByOrNull { it.visibleBounds.top }!!
        signInButton.click()

        // First run after a fresh install triggers the POST_NOTIFICATIONS system permission
        // dialog (targetSdk 35) on top of the schedule screen — a real, expected one-time system
        // interaction, not an app bug — but its timing relative to the login response and screen
        // transition isn't fixed (observed anywhere from under a second to several seconds after
        // the login tap), so a single fixed-window check before waiting for the seeded data isn't
        // reliable: a one-shot "wait 5s for the dialog" can miss it if it appears later, after
        // which nothing ever dismisses it and the seeded-task wait below just times out. Poll for
        // either condition across the whole budget instead, dismissing the dialog as many times
        // as it appears (observed to not recur more than once in practice, but the loop doesn't
        // assume that).
        var sawSeededTask = false
        val deadline = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < deadline) {
            if (device.hasObject(By.textContains(plannedTask))) {
                sawSeededTask = true
                break
            }
            device.findObject(By.text("Allow"))?.click()
            Thread.sleep(500)
        }
        assertTrue(
            "Expected to see the QA-seeded task \"$plannedTask\" on the schedule screen after login",
            sawSeededTask
        )
        assertEquals(targetAppPackage, device.currentPackageName)
    }
}
