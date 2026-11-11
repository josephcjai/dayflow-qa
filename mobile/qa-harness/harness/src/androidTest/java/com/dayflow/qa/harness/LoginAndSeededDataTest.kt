package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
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
 * seeded run. UI interaction is shared via [TestSupport] — see that file for why each step is
 * written the way it is.
 */
@RunWith(AndroidJUnit4::class)
class LoginAndSeededDataTest {

    @Test
    fun loginRendersSeededSchedule() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val email = TestSupport.arg("qaEmail")
        val password = TestSupport.arg("qaPassword")
        val plannedTask = TestSupport.arg("qaPlannedTask")

        TestSupport.launchApp(device)
        TestSupport.submitLogin(device, email, password)

        assertTrue(
            "Expected to see the QA-seeded task \"$plannedTask\" on the schedule screen after login",
            TestSupport.pollUntilVisible(device, plannedTask)
        )
    }
}
