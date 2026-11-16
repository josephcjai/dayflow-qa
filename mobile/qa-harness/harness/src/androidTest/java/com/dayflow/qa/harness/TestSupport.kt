package com.dayflow.qa.harness

import android.content.Context
import android.content.Intent
import android.os.ParcelFileDescriptor
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until

/**
 * Shared, black-box UI-interaction helpers for driving the unmodified com.dayflow.app via
 * UiAutomator only — see mobile/docs/ARCHITECTURE.md §4. Extracted here once the same fragile
 * selector logic (disambiguating Compose's merged/unlabeled accessibility nodes) started getting
 * duplicated across test files; every quirk documented here was found the hard way against the
 * real app, not guessed.
 */
object TestSupport {

    const val TARGET_APP_PACKAGE = "com.dayflow.app"

    fun arg(name: String): String =
        InstrumentationRegistry.getArguments().getString(name)
            ?: throw IllegalStateException("Missing instrumentation argument: $name")

    /**
     * Clears com.dayflow.app's data (same effect as the run scripts' own `adb shell pm clear`,
     * callable from inside a test). Needed by any test file with more than one @Test method that
     * reaches the logged-in state — JUnit's default method order isn't declaration order, and
     * `am instrument` runs every matching @Test in one process without a `pm clear` between them,
     * so without this, a test that logs in can leave a session token behind that makes a
     * *different* test (expecting the logged-out Auth screen) land on the main shell instead.
     * `executeShellCommand` returns before the command necessarily finishes — draining its output
     * stream is the documented way to block until it actually has.
     */
    fun resetAppState() {
        val pfd = InstrumentationRegistry.getInstrumentation().uiAutomation
            .executeShellCommand("pm clear $TARGET_APP_PACKAGE")
        ParcelFileDescriptor.AutoCloseInputStream(pfd).use { it.readBytes() }
    }

    fun launchApp(device: UiDevice) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.packageManager.getLaunchIntentForPackage(TARGET_APP_PACKAGE)!!
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .let(context::startActivity)
        // 45s was enough for every Phase 0-3 test, none of which launch right after a pm clear.
        // Phase 5's resetAppState()-then-launchApp pattern hit a real, logcat-confirmed first
        // launch of "Displayed com.dayflow.app/.presentation.MainActivity for user 0: +52s854ms"
        // — a fresh DB/DI cold start after data is cleared is genuinely slower than a normal
        // launch, not a flake. 90s covers that with margin.
        check(device.wait(Until.hasObject(By.pkg(TARGET_APP_PACKAGE).depth(0)), 90_000)) {
            "App did not come to the foreground"
        }
    }

    /**
     * Fills the default "Sign In" tab's two fields and taps the real submit button. Does NOT
     * wait for the result — callers decide what "logged in" looks like for their own screen
     * (see [pollUntilVisible], which should be used right after this to handle the
     * POST_NOTIFICATIONS dialog whose timing isn't fixed).
     */
    fun submitLogin(device: UiDevice, email: String, password: String) {
        val fields = device.wait(Until.findObjects(By.clazz("android.widget.EditText")), 15_000)
        check(fields != null && fields.size >= 2) { "Expected at least 2 input fields on the auth screen" }
        fields[0].text = email
        fields[1].text = password

        // "Sign In" appears twice: the already-selected tab label (no-op if tapped) and the real
        // submit button below the fields. Both report clickable=false at the TextView leaf
        // UiAutomator sees (Compose exposes the real click target on a merged parent node this
        // tree doesn't surface separately) — disambiguate by position; the submit button is the
        // bottom-most match.
        val candidates = device.wait(Until.findObjects(By.text("Sign In")), 10_000)
        check(candidates != null && candidates.isNotEmpty()) { "Could not find any \"Sign In\" node" }
        candidates.maxByOrNull { it.visibleBounds.top }!!.click()
    }

    /**
     * Switches to the "Register" tab and submits it. Unlike [submitLogin], the submit button's
     * text ("Create Account") is unique on screen here — the tab label itself reads "Register",
     * not "Create Account" — so no position-based disambiguation is needed the way Sign In's
     * button required.
     */
    fun submitRegistration(device: UiDevice, displayName: String, email: String, password: String) {
        clickTextContains(device, "Register")
        // Until.findObjects resolves as soon as it sees ANY match, not a stable count — right
        // after the tab switch, that can be the Sign In tab's 2 leftover fields mid-crossfade,
        // before the Register tab's 3rd (Display Name) field has composed. Poll for the full
        // count instead of trusting the first non-empty result.
        val deadline = System.currentTimeMillis() + 15_000
        var fields = device.findObjects(By.clazz("android.widget.EditText"))
        while (fields.size < 3 && System.currentTimeMillis() < deadline) {
            Thread.sleep(300)
            fields = device.findObjects(By.clazz("android.widget.EditText"))
        }
        check(fields.size >= 3) {
            "Expected 3 input fields (Display Name, Email, Password) on the Register tab, found ${fields.size}"
        }
        fields[0].text = displayName
        fields[1].text = email
        fields[2].text = password
        clickTextContains(device, "Create Account")
    }

    /**
     * Waits briefly for, and dismisses, the POST_NOTIFICATIONS system permission dialog if it
     * appears. Unlike [pollUntilVisible]'s inline dialog handling (which only gets a chance to
     * act while it's still polling for *some other* target text), this is for callers whose
     * "did we land on the main shell" signal is always-present text like a bottom nav label —
     * `By.textContains("Schedule")` matches regardless of whether a dialog is overlaying it, so
     * a caller relying on that alone would move on to tap further UI while the dialog still
     * blocks input. Call this once, right after confirming the main shell loaded, before any
     * navigation.
     */
    fun dismissNotificationPermissionIfPresent(device: UiDevice, timeoutMs: Long = 25_000) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val allow = device.findObject(By.text("Allow"))
            if (allow != null) {
                allow.click()
                return
            }
            Thread.sleep(300)
        }
    }

    /**
     * Polls for [targetText] to appear, for up to [timeoutMs], dismissing the
     * POST_NOTIFICATIONS system permission dialog (a different package,
     * com.google.android.permissioncontroller, not com.dayflow.app) if it appears in the
     * meantime — its timing relative to whatever triggered it isn't fixed, so a one-shot check
     * before this loop can miss it.
     *
     * The schedule screen auto-scrolls to "now" on open and renders a 48-slot LazyColumn, which
     * only composes items near the current scroll position — an off-screen slot simply isn't in
     * the accessibility tree at all, not just visually hidden. A seeded slot placed near "now"
     * (as every seed script in this harness now deliberately does, after an earlier design using
     * fixed clock times like 00:00/23:00 turned out to need unreliable deep scrolling just to
     * become visible) will usually be found in the no-scroll phase below; the scroll-and-search
     * phase exists as a fallback for anything further away. Returns true if [targetText] was seen
     * either way.
     */
    private const val TAG = "QaHarness"

    fun pollUntilVisible(device: UiDevice, targetText: String, timeoutMs: Long = 30_000): Boolean {
        Log.d(TAG, "pollUntilVisible: looking for '$targetText'")
        val noScrollDeadline = System.currentTimeMillis() + minOf(timeoutMs, 8_000)
        while (System.currentTimeMillis() < noScrollDeadline) {
            if (device.hasObject(By.textContains(targetText))) {
                Log.d(TAG, "pollUntilVisible: found '$targetText' during no-scroll phase")
                return true
            }
            device.findObject(By.text("Allow"))?.click()
            Thread.sleep(400)
        }
        Log.d(TAG, "pollUntilVisible: no-scroll phase exhausted for '$targetText'")

        // A first attempt at this used raw full-screen swipe() coordinates, which is too blunt:
        // on a screen with a bottom nav bar and other chrome, enough repeated full-screen swipes
        // ended up interacting with something other than the slot list (observed landing on an
        // unrelated settings-looking screen). UiObject2.scroll() on the specific scrollable node
        // only acts within that node's own bounds, and its return value tells you when you've
        // hit the end — no guessing a swipe count.
        // The screen also has a horizontal day-selector row, which is scrollable too — picking
        // the tallest scrollable node is a simple, reliable way to get the main vertical slot
        // list instead (the day-selector is a short horizontal strip; the slot list spans most
        // of the screen height).
        fun mainScrollable(): UiObject2? =
            device.findObjects(By.scrollable(true)).maxByOrNull { it.visibleBounds.height() }

        // The schedule screen can briefly show a loading state (a ProgressBar was observed in
        // the tree at this point once) during which the slot list isn't composed yet, so a
        // single immediate check for a scrollable node can false-negative. Retry briefly rather
        // than give up on the first miss.
        val scrollableDeadline = System.currentTimeMillis() + 15_000
        while (mainScrollable() == null && System.currentTimeMillis() < scrollableDeadline) {
            // The permission dialog's appearance isn't reliably within the no-scroll phase's own
            // window above (observed appearing well past it) — if it's still here blocking
            // everything once the scroll phase starts, nothing finds a scrollable node at all
            // until it's dismissed.
            device.findObject(By.text("Allow"))?.click()
            Thread.sleep(300)
        }
        val found = mainScrollable()
        Log.d(TAG, "pollUntilVisible: mainScrollable=${found?.visibleBounds}, all scrollables=${device.findObjects(By.scrollable(true)).map { it.visibleBounds }}")
        if (found == null) return device.hasObject(By.textContains(targetText))

        // UiObject2.scroll()'s own return value (whether it believes it can scroll further) was
        // observed to report false after a single step on this Compose LazyColumn even though
        // the list visibly has much more content in that direction — a known class of mismatch
        // between UiAutomator's classic View-based "did the scroll do anything" heuristic and
        // Compose's semantics-based scrolling. Don't trust that signal: just make a generous,
        // fixed number of scroll attempts in each direction, checking after every one, rather
        // than stopping the moment the API claims it's reached an end.
        fun scanDirection(direction: Direction): Boolean {
            if (device.hasObject(By.textContains(targetText))) return true
            repeat(25) { step ->
                device.findObject(By.text("Allow"))?.click()
                mainScrollable()?.scroll(direction, 0.8f)
                if (device.hasObject(By.textContains(targetText))) {
                    Log.d(TAG, "pollUntilVisible: found '$targetText' scanning $direction after ${step + 1} step(s)")
                    Thread.sleep(1500) // let the fling/recomposition fully settle before a caller interacts with it
                    return true
                }
            }
            Log.d(TAG, "pollUntilVisible: scanning $direction exhausted 25 steps, not found")
            return false
        }

        return scanDirection(Direction.UP) || scanDirection(Direction.DOWN)
    }

    /**
     * Clicks the first node containing [text], retrying the find+click on either a
     * StaleObjectException (the list was still settling — fling/recomposition — between
     * confirming the text is present and the click actually executing) or a transient "not
     * found" (observed right after a programmatic scroll search succeeded: ongoing fling
     * momentum from the search's own last scroll() call can carry the target back out of the
     * composed range before the click attempt's own find completes).
     *
     * A first version of this only caught StaleObjectException — "not found" fell through the
     * one-shot `?: throw` with no retry at all, silently defeating maxAttempts for exactly the
     * failure mode this was meant to guard against. Catching broadly and retrying both is the fix.
     */
    fun clickTextContains(device: UiDevice, text: String, maxAttempts: Int = 30) {
        var lastError: Throwable? = null
        repeat(maxAttempts) { attempt ->
            try {
                // The POST_NOTIFICATIONS dialog's appearance is loosely timed enough (tens of
                // seconds, observed) that a single dedicated dismiss window before navigating
                // isn't always enough — checking on every retry here means it gets caught
                // whenever it actually shows up, not just in one fixed window beforehand.
                device.findObject(By.text("Allow"))?.click()
                device.waitForIdle(2_000)
                val node = device.wait(Until.findObject(By.textContains(text)), 5_000)
                    ?: throw IllegalStateException("No node containing \"$text\" found")
                node.click()
                return
            } catch (e: Exception) {
                lastError = e
                Log.d(TAG, "clickTextContains: attempt ${attempt + 1} failed for \"$text\" (${e.javaClass.simpleName}: ${e.message}), retrying")
                Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("Could not click \"$text\"")
    }

    /**
     * Finds the EditText-equivalent node immediately below a text label, since Compose doesn't
     * expose an association between an OutlinedTextField's label and its input node that
     * UiAutomator can query directly, and resource-ids aren't set anywhere in this app. Picks the
     * EditText whose top bound is the smallest positive distance below the label's bottom bound.
     */
    fun findInputFieldBelowLabel(device: UiDevice, labelText: String): UiObject2? {
        val label = device.findObject(By.text(labelText)) ?: return null
        val fields = device.findObjects(By.clazz("android.widget.EditText"))
        return fields
            .filter { it.visibleBounds.top >= label.visibleBounds.bottom }
            .minByOrNull { it.visibleBounds.top - label.visibleBounds.bottom }
    }
}
