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
 * Phase 0 proof-of-concept: confirms that a QA-owned instrumentation test APK, built and
 * installed entirely independently of the DayFlow mobile source tree, can launch and observe
 * the already-installed, unmodified app-under-test (com.dayflowapp.mobile — renamed from
 * com.dayflow.app in the 2026-12-07 security hardening release) using only UiAutomator.
 *
 * This validates the architecture decision in mobile/docs/ARCHITECTURE.md §4: black-box,
 * cross-app instrumentation without a manifest-level targetPackage override and without any
 * compile-time dependency on the dev team's source.
 */
@RunWith(AndroidJUnit4::class)
class CrossAppLaunchSmokeTest {

    private val targetAppPackage: String =
        InstrumentationRegistry.getArguments().getString("targetAppPackage", "com.dayflowapp.mobile")

    @Test
    fun targetAppIsInstalled() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val info = context.packageManager.getPackageInfo(targetAppPackage, 0)
        assertEquals(targetAppPackage, info.packageName)
    }

    @Test
    fun targetAppLaunchesAndBecomesForeground() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

        val launchIntent = context.packageManager.getLaunchIntentForPackage(targetAppPackage)
        assertTrue("No launch intent found for $targetAppPackage", launchIntent != null)
        launchIntent!!.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launchIntent)

        // Cold start (first launch after install, Hilt/Room/KSP init, Compose JIT warmup) on a
        // headless, software-rendered (-gpu swiftshader_indirect) emulator is slow — 45s observed
        // empirically in Phase 0 vs. the ~15s that would be reasonable on hardware-accelerated
        // rendering. Generous on purpose; later phases should tighten this once a warm-boot/
        // snapshot strategy is in place.
        val becameForeground = device.wait(
            Until.hasObject(By.pkg(targetAppPackage).depth(0)),
            45_000
        )
        assertTrue(
            "Expected $targetAppPackage to become the foreground app within 45s",
            becameForeground
        )
        assertEquals(targetAppPackage, device.currentPackageName)
    }
}
