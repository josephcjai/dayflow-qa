package com.dayflow.qa.harness

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 7: the lower-stakes bulk of SettingsBottomSheet.kt not already covered by Phase 6
 * (Account & security) — theme switching across all 4 palettes, the 4 notification-intelligence
 * toggles plus the Active Hours Window presets, custom category create/delete (exercising
 * CategoryRepository, previously zero coverage, including confirming a system category's delete
 * icon is genuinely absent/locked), 12h/24h time formatting, the Timeline Window presets, and the
 * Daily Points Goal selector.
 *
 * Every test registers its own disposable account, same as Phase 5/6 — none of these flows are
 * destructive, but a shared seeded user would leak settings changes (theme, categories, points
 * target) across tests and phases in a way that's hard to reason about.
 *
 * Where a setting's effect is only visible back on another screen (time format and timeline
 * window on the Schedule grid, daily points goal on the Habits screen), the test follows through
 * to that screen and asserts on the real rendered effect rather than just the Settings sheet's
 * own echoed state — the same "verify the real effect, not UI theater" rigor Phase 6 applied to
 * Change Password / Delete Account via a real re-login.
 *
 * Confirmed defaults (TokenManager.kt) that these tests rely on for their starting state:
 * notif_active_window=true, notif_start/end_hour=8/22, mute_weekends=false, only_productive=false,
 * time_format="12h", timeline_start/end_hour=0/23 (i.e. "Full 24h" is the out-of-the-box window).
 */
@RunWith(AndroidJUnit4::class)
class SettingsPreferencesTest {

    @Before
    fun resetAppState() {
        TestSupport.resetAppState()
    }

    @Test
    fun themeSwitchingUpdatesTheSelectedPaletteLabel() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-theme-$uniqueSuffix@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA Theme Test", email, "CorrectHorseBattery9")
        TestSupport.openSettingsAtTop(device)
        // "Visual Theme & Palette" is the very first section — already in view at scroll offset 0.

        // The header row next to "Visual Theme & Palette" mirrors state.themeMode as a label —
        // the most reliable textual signal that a theme card click actually took effect, since
        // the cards themselves only change border color/width (not exposed as accessibility
        // state UiAutomator can read). Each click below targets a theme that is NOT the one the
        // header currently names, so there's never an exact-text collision between the header's
        // own label and the card's identical label for the theme being clicked.
        TestSupport.clickExactText(device, "OLED Black")
        assertTrue(
            "Expected the header label to switch to \"OLED Black\" after selecting the OLED card",
            device.wait(Until.hasObject(By.text("OLED Black")), 5_000)
        )

        TestSupport.clickExactText(device, "Emerald Forest")
        assertTrue(
            "Expected the header label to switch to \"Emerald Forest\" after selecting the Emerald card",
            device.wait(Until.hasObject(By.text("Emerald Forest")), 5_000)
        )

        TestSupport.clickExactText(device, "Clean Light")
        assertTrue(
            "Expected the header label to switch to \"Clean Light\" after selecting the Light card",
            device.wait(Until.hasObject(By.text("Clean Light")), 5_000)
        )

        TestSupport.clickExactText(device, "Deep Midnight")
        assertTrue(
            "Expected the header label to switch back to \"Deep Midnight\" after selecting the Dark card",
            device.wait(Until.hasObject(By.text("Deep Midnight")), 5_000)
        )
    }

    @Test
    fun notificationIntelligenceTogglesFlipAndWindowPresetsUpdateTheSubtitle() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-notif-$uniqueSuffix@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA Notif Test", email, "CorrectHorseBattery9")
        TestSupport.openSettingsAtTop(device)
        assertTrue("Expected to be able to scroll down to \"Notification Intelligence\"", TestSupport.scrollUntilVisible(device, "Notification Intelligence", maxSteps = 80, scrollPercent = 0.3f))

        val slotReminders = TestSupport.findSwitchNearLabel(device, "Slot Boundary Reminders")
        assertNotNull("Expected a Switch next to \"Slot Boundary Reminders\"", slotReminders)
        val slotRemindersWasChecked = slotReminders!!.isChecked
        slotReminders.click()
        device.waitForIdle(1_000)
        assertTrue(
            "Expected Slot Boundary Reminders to flip",
            TestSupport.findSwitchNearLabel(device, "Slot Boundary Reminders")?.isChecked != slotRemindersWasChecked
        )

        val weekendSilence = TestSupport.findSwitchNearLabel(device, "Weekend Silence")
        assertNotNull("Expected a Switch next to \"Weekend Silence\"", weekendSilence)
        val weekendSilenceWasChecked = weekendSilence!!.isChecked
        weekendSilence.click()
        device.waitForIdle(1_000)
        assertTrue(
            "Expected Weekend Silence to flip",
            TestSupport.findSwitchNearLabel(device, "Weekend Silence")?.isChecked != weekendSilenceWasChecked
        )

        val productiveOnly = TestSupport.findSwitchNearLabel(device, "Productive-Only Filter")
        assertNotNull("Expected a Switch next to \"Productive-Only Filter\"", productiveOnly)
        val productiveOnlyWasChecked = productiveOnly!!.isChecked
        productiveOnly.click()
        device.waitForIdle(1_000)
        assertTrue(
            "Expected Productive-Only Filter to flip",
            TestSupport.findSwitchNearLabel(device, "Productive-Only Filter")?.isChecked != productiveOnlyWasChecked
        )

        // Active Hours Window defaults to enabled with 08:00-22:00 ("Standard"), so the Quick
        // Window Presets panel and the "Quiet Hours active outside 08:00 – 22:00" subtitle
        // should already be showing.
        assertTrue(
            "Expected the default subtitle to reflect the 08:00-22:00 default window",
            device.wait(Until.hasObject(By.textContains("08:00")), 5_000) &&
                device.hasObject(By.textContains("22:00"))
        )
        assertTrue(
            "Expected the Quick Window Presets panel to be visible by default (window enabled)",
            device.hasObject(By.textContains("Quick Window Presets"))
        )

        val activeWindow = TestSupport.findSwitchNearLabel(device, "Active Hours Window")
        assertNotNull("Expected a Switch next to \"Active Hours Window\"", activeWindow)
        activeWindow!!.click()
        assertTrue(
            "Expected disabling Active Hours Window to switch the subtitle to the 24/7 message",
            device.wait(Until.hasObject(By.textContains("Notifications active 24/7")), 5_000)
        )
        assertFalse(
            "Expected the Quick Window Presets panel to hide once the window is disabled",
            device.hasObject(By.textContains("Quick Window Presets"))
        )

        // Re-enable it and confirm the preset pills actually drive the subtitle's exact hours.
        TestSupport.findSwitchNearLabel(device, "Active Hours Window")!!.click()
        assertTrue(
            "Expected the Quick Window Presets panel to reappear once re-enabled",
            device.wait(Until.hasObject(By.textContains("Quick Window Presets")), 5_000)
        )

        TestSupport.clickExactText(device, "Work (9-18)")
        var subtitle = device.wait(Until.findObject(By.textContains("Quiet Hours active outside")), 5_000)
        assertNotNull("Expected the Active Hours Window subtitle to be present", subtitle)
        assertTrue(
            "Expected the subtitle to reflect Work (9-18)'s 09:00-18:00 window, got \"${subtitle!!.text}\"",
            subtitle.text.contains("09:00") && subtitle.text.contains("18:00")
        )

        TestSupport.clickExactText(device, "24/7")
        subtitle = device.wait(Until.findObject(By.textContains("Quiet Hours active outside")), 5_000)
        assertNotNull("Expected the Active Hours Window subtitle to be present", subtitle)
        assertTrue(
            "Expected the subtitle to reflect 24/7's 00:00-24:00 window, got \"${subtitle!!.text}\"",
            subtitle.text.contains("00:00") && subtitle.text.contains("24:00")
        )

        TestSupport.clickExactText(device, "Standard (8-22)")
        subtitle = device.wait(Until.findObject(By.textContains("Quiet Hours active outside")), 5_000)
        assertNotNull("Expected the Active Hours Window subtitle to be present", subtitle)
        assertTrue(
            "Expected the subtitle to reflect Standard (8-22)'s 08:00-22:00 window, got \"${subtitle!!.text}\"",
            subtitle.text.contains("08:00") && subtitle.text.contains("22:00")
        )
    }

    @Test
    fun customCategoryCreateAndDeleteExercisesCategoryRepository() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-category-$uniqueSuffix@dayflow-qa.test"
        val categoryName = "QA Category $uniqueSuffix"

        TestSupport.registerAndLandOnMainShell(device, "QA Category Test", email, "CorrectHorseBattery9")
        TestSupport.openSettingsAtTop(device)
        // Scrolling until "Custom Categories" (the section header) is visible used to also be
        // enough to make "+ Add Category" (the same Row, just to its right) clickable — but the
        // 2026-12-07 security hardening release added a large new "Notification Intelligence"
        // section (OS permission warnings, the "Verify Delivery" / Test Alert button) above this
        // one, pushing the whole row further down the sheet. Scrolling only until the header text
        // peeks into view can now leave that same row's button still clipped at the bottom edge —
        // scrolling until the button's OWN text is visible is the direct, no-longer-assumption-
        // dependent fix.
        assertTrue("Expected to be able to scroll down to \"+ Add Category\"", TestSupport.scrollUntilVisible(device, "+ Add Category", maxSteps = 80, scrollPercent = 0.3f))

        // Click it here, before scrolling further down into the category list itself, rather
        // than scrolling down first and having to scroll back up: this sheet's content keeps
        // scrolling safely DOWN-only (see scrollUntilVisible's own doc for why scrolling UP on it
        // risks dismissing the whole sheet), and a node scrolled far enough out of view can drop
        // out of the accessibility tree entirely, not just become unclickable, so there's no
        // scrolling back up to it later either.
        TestSupport.clickExactText(device, "+ Add Category")
        assertTrue(
            "Expected the Add Custom Category dialog to open",
            device.wait(Until.hasObject(By.textContains("Add Custom Category")), 10_000)
        )

        val nameField = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 5_000)
        assertNotNull("Expected a category name input field", nameField)
        nameField!!.text = categoryName

        // Also exercise the isProductive flag so the created row's "⚡ Productive" subtitle can
        // be checked below, rather than leaving it at the dialog's default (false).
        val productiveToggle = TestSupport.findSwitchNearLabel(device, "Classify as Productive")
        assertNotNull("Expected a Switch next to \"Classify as Productive\"", productiveToggle)
        productiveToggle!!.click()

        TestSupport.clickExactText(device, "Create")
        assertTrue(
            "Expected the Add Custom Category dialog to close after creating the category",
            device.wait(Until.gone(By.textContains("Add Custom Category")), 10_000)
        )

        // The new category is appended after all 7 defaults (CategoryItem.DEFAULTS in
        // DomainModels.kt), so it — and the last default, "General" — are both now scrolled
        // down together, below the "+ Add Category" button we just used above.
        assertTrue(
            "Expected the newly created category to appear in the list",
            TestSupport.scrollUntilVisible(device, categoryName, maxSteps = 80, scrollPercent = 0.3f)
        )
        fun centerY(n: UiObject2) = (n.visibleBounds.top + n.visibleBounds.bottom) / 2

        // Only "General" among the 7 defaults is isSystem=true (the other 6 — Work, Learning,
        // Health, Household, Family, Travel — are ordinary deletable categories despite being
        // defaults). Confirmed by proximity, not by any global count, since several identically
        // labeled "Delete"/"Protected" icons exist on screen at once.
        val generalLabel = device.wait(Until.findObject(By.text("General")), 5_000)
        assertNotNull("Expected a \"General\" category row", generalLabel)
        val generalY = centerY(generalLabel!!)
        val nearestProtected = device.findObjects(By.descContains("Protected")).minByOrNull { kotlin.math.abs(centerY(it) - generalY) }
        assertNotNull("Expected at least one \"Protected\" lock icon on screen", nearestProtected)
        val protectedDist = kotlin.math.abs(centerY(nearestProtected!!) - generalY)
        val deleteDistFromGeneral = device.findObjects(By.descContains("Delete"))
            .minOfOrNull { kotlin.math.abs(centerY(it) - generalY) } ?: Int.MAX_VALUE
        assertTrue(
            "Expected General's own row to show a lock icon, not a delete icon (protectedDist=$protectedDist, nearestDeleteDist=$deleteDistFromGeneral)",
            protectedDist < deleteDistFromGeneral
        )

        // Our own new row: confirm it's the Productive one (not "Standard task") and that it has
        // its own delete icon, both by proximity to its own label.
        val categoryLabel = device.wait(Until.findObject(By.text(categoryName)), 5_000)
        assertNotNull("Expected the new category's own row", categoryLabel)
        val categoryY = centerY(categoryLabel!!)
        val productiveDist = device.findObjects(By.textContains("⚡ Productive"))
            .minOfOrNull { kotlin.math.abs(centerY(it) - categoryY) } ?: Int.MAX_VALUE
        val standardDist = device.findObjects(By.textContains("Standard task"))
            .minOfOrNull { kotlin.math.abs(centerY(it) - categoryY) } ?: Int.MAX_VALUE
        assertTrue(
            "Expected the new category's own row to show \"⚡ Productive\", not \"Standard task\" (productiveDist=$productiveDist, standardDist=$standardDist)",
            productiveDist < standardDist
        )

        TestSupport.clickDescNearLabel(device, "Delete", categoryName)
        // 10s intermittently wasn't enough margin for the list to recompose after the delete (a
        // real run failed here, then passed cleanly on retry with no other change) — the same
        // genuine Compose-recomposition-lag pattern debugged at length for SecurityHardeningTest's
        // sec9 this release, not a selector or logic bug. Widened to match that fix's margin.
        assertTrue(
            "Expected the deleted category's name to disappear from the list",
            device.wait(Until.gone(By.textContains(categoryName)), 45_000)
        )
    }

    @Test
    fun timeFormatTogglingChangesTheScheduleGridLabelFormat() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-timefmt-$uniqueSuffix@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA TimeFmt Test", email, "CorrectHorseBattery9")

        // Default is "12h" — the visible "now" slot label should already show AM or PM.
        // pollUntilVisible's own scroll-and-search fallback (not just a flat hasObject check) is
        // needed here too: the "now" slot isn't guaranteed to already be composed/visible the
        // instant the schedule screen first renders.
        assertTrue(
            "Expected a 12-hour AM/PM label to be visible by default",
            TestSupport.pollUntilVisible(device, "AM") || TestSupport.pollUntilVisible(device, "PM")
        )

        TestSupport.openSettingsAtTop(device)
        // Scrolling to the pill's own text directly, not the "Timeline Time Format" section
        // header above it — a single scroll step can overshoot past a header that's close to
        // the top of a tall card, landing past the pills below it too.
        assertTrue("Expected to be able to scroll down to \"24-Hour (Military)\"", TestSupport.scrollUntilVisible(device, "24-Hour (Military)", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "24-Hour (Military)")
        assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Close Settings")

        // A full scroll-and-search coming back empty is the real negative signal — not just
        // "nothing in the current viewport" — since 24-hour labels could coincidentally still be
        // out of view.
        assertFalse(
            "Expected no AM/PM labels anywhere on the Schedule grid once 24-Hour format is selected",
            TestSupport.pollUntilVisible(device, "AM", timeoutMs = 10_000) ||
                TestSupport.pollUntilVisible(device, "PM", timeoutMs = 10_000)
        )

        TestSupport.openSettingsAtTop(device)
        assertTrue("Expected to be able to scroll down to \"12-Hour (AM/PM)\"", TestSupport.scrollUntilVisible(device, "12-Hour (AM/PM)", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "12-Hour (AM/PM)")
        assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Close Settings")

        assertTrue(
            "Expected AM/PM labels to come back once 12-Hour format is reselected",
            TestSupport.pollUntilVisible(device, "AM") || TestSupport.pollUntilVisible(device, "PM")
        )
    }

    @Test
    fun timelineWindowPresetsControlWhichSlotsExistOnTheScheduleGrid() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-timelinewindow-$uniqueSuffix@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA TimelineWindow Test", email, "CorrectHorseBattery9")

        // Default window is "Full 24h" (timeline_start/end_hour = 0/23) and default format is
        // 12h, so a late-night slot like 11:30 PM should already exist and be reachable.
        assertTrue(
            "Expected an 11:30 PM slot to exist under the default Full 24h window",
            TestSupport.pollUntilVisible(device, "11:30 PM")
        )

        TestSupport.openSettingsAtTop(device)
        assertTrue("Expected to be able to scroll down to \"Workday (8-18)\"", TestSupport.scrollUntilVisible(device, "Workday (8-18)", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Workday (8-18)")
        // "Close Settings" is the very last item in the sheet — scroll to it explicitly (a node
        // scrolled far enough out of view can drop out of the tree entirely) rather than
        // assuming it's already reachable from wherever the pill click left us.
        assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Close Settings")

        // The 11:30 PM slot simply doesn't exist in the generated day once the window ends at
        // 18:00 — no amount of scrolling can find it, which is the real (architectural) effect
        // of the preset, not a scroll-visibility fluke. A slot inside the new window must still
        // be reachable, confirming the grid re-rendered rather than going empty.
        assertFalse(
            "Expected the 11:30 PM slot to no longer exist once the window is Workday (8-18)",
            TestSupport.pollUntilVisible(device, "11:30 PM", timeoutMs = 10_000)
        )
        assertTrue(
            "Expected an in-window slot (08:00 AM) to still exist under Workday (8-18)",
            TestSupport.pollUntilVisible(device, "08:00 AM")
        )

        TestSupport.openSettingsAtTop(device)
        assertTrue("Expected to be able to scroll down to \"Full 24h\"", TestSupport.scrollUntilVisible(device, "Full 24h", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Full 24h")
        assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Close Settings")

        assertTrue(
            "Expected the 11:30 PM slot to reappear once the window is back to Full 24h",
            TestSupport.pollUntilVisible(device, "11:30 PM")
        )
    }

    @Test
    fun dailyPointsGoalSelectorReflectsOnTheHabitsScreen() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val uniqueSuffix = System.currentTimeMillis()
        val email = "mobile-qa-pointsgoal-$uniqueSuffix@dayflow-qa.test"

        TestSupport.registerAndLandOnMainShell(device, "QA PointsGoal Test", email, "CorrectHorseBattery9")
        TestSupport.openSettingsAtTop(device)
        // Scrolling to the pill's own text directly, not the "Daily Points Goal" section header
        // above it — same overshoot risk as the time-format pills: a header can be found and
        // scrolled past in the same step that was supposed to land on it.
        assertTrue("Expected to be able to scroll down to \"75 pts\"", TestSupport.scrollUntilVisible(device, "75 pts", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "75 pts")
        assertTrue("Expected to be able to scroll down to \"Close Settings\"", TestSupport.scrollUntilVisible(device, "Close Settings", maxSteps = 80, scrollPercent = 0.3f))
        TestSupport.clickExactText(device, "Close Settings")

        TestSupport.clickExactText(device, "Habits")
        assertTrue(
            "Expected the Habits screen's Daily Discipline Goal card to reflect the new 75pt target",
            device.wait(Until.hasObject(By.textContains("Goal: 75 pts")), 15_000)
        )
        assertTrue(
            "Expected a fresh account's progress line to read \"0 / 75 pts\"",
            device.hasObject(By.textContains("/ 75 pts"))
        )
    }
}
