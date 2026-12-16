package com.dayflow.qa.harness

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.ParcelFileDescriptor
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import java.util.regex.Pattern

/**
 * Shared, black-box UI-interaction helpers for driving the unmodified DayFlow app (package
 * `com.dayflowapp.mobile` — renamed from `com.dayflow.app` in the 2026-12-07 security hardening
 * release, see `build.gradle.kts`'s own `targetAppPackage` instrumentation arg) via UiAutomator
 * only — see mobile/docs/ARCHITECTURE.md §4. Extracted here once the same fragile selector logic
 * (disambiguating Compose's merged/unlabeled accessibility nodes) started getting duplicated
 * across test files; every quirk documented here was found the hard way against the real app,
 * not guessed.
 */
object TestSupport {

    fun arg(name: String): String =
        InstrumentationRegistry.getArguments().getString(name)
            ?: throw IllegalStateException("Missing instrumentation argument: $name")

    // Reads the same instrumentation arg build.gradle.kts's testInstrumentationRunnerArguments
    // sets — BUT that mechanism only actually takes effect when Gradle itself invokes the test
    // (e.g. connectedAndroidTest); every run-*.sh script here instead shells out to
    // `adb shell am instrument` directly, which never receives it unless a caller passes
    // `-e targetAppPackage ...` on that exact command line (only run-smoke-test.sh does). The
    // fallback default is therefore the real single point of truth for every other script, not
    // just a backstop — update it here if the target app's package ever changes again.
    val TARGET_APP_PACKAGE: String =
        InstrumentationRegistry.getArguments().getString("targetAppPackage", "com.dayflowapp.mobile")

    /**
     * Clears the target app's data (same effect as the run scripts' own `adb shell pm clear`,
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

    /**
     * `appops get <pkg> SCHEDULE_EXACT_ALARM` reports two independent scopes — a package-scoped
     * mode (what `appops set <pkg> ...` writes, and what `canScheduleExactAlarms()` reads at
     * schedule time) and a UID-scoped mode (what the real OS "Alarms & reminders" Settings toggle
     * writes). They don't sync with each other. Worse, logcat shows `AlarmManagerService` doing a
     * periodic standby/permission reconciliation sweep every few minutes that snaps the
     * package-scoped mode back toward the UID-scoped one — so granting only the package scope
     * (as an earlier version of this helper's call sites did) holds for a few minutes and then
     * silently reverts to inexact scheduling. Setting both scopes keeps the grant durable across
     * that sweep.
     */
    fun grantExactAlarmPermission(device: UiDevice) {
        device.executeShellCommand("appops set $TARGET_APP_PACKAGE SCHEDULE_EXACT_ALARM allow")
        device.executeShellCommand("appops set --uid $TARGET_APP_PACKAGE SCHEDULE_EXACT_ALARM allow")
    }

    fun launchApp(device: UiDevice) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.packageManager.getLaunchIntentForPackage(TARGET_APP_PACKAGE)!!
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .let(context::startActivity)
        // 45s was enough for every Phase 0-3 test, none of which launch right after a pm clear.
        // Phase 5's resetAppState()-then-launchApp pattern hit a real, logcat-confirmed first
        // launch of "Displayed <target app>/.presentation.MainActivity for user 0: +52s854ms" —
        // a fresh DB/DI cold start after data is cleared is genuinely slower than a normal
        // launch, not a flake. 90s covers that with margin.
        //
        // UPDATE 2026-12-15 (WidgetTest flakiness): a plain wait-for-foreground here can hang
        // for the full 90s even though the app DID come up — if the POST_NOTIFICATIONS system
        // dialog (GrantPermissionsActivity, a separate package/task) wins the race and takes
        // over as the frontmost window before this ever gets a successful poll in, dumpsys
        // window showed com.google.android.permissioncontroller as mCurrentFocus with no
        // com.dayflowapp.mobile window visible at all underneath it — so By.pkg(TARGET).depth(0)
        // never matches until it's dismissed. Every other dialog-aware wait in this file
        // (pollUntilVisible, pollUntilVisibleDenyingPermissionPrompt) already treats this
        // dialog's timing as unpredictable rather than confined to some early window; this
        // helper didn't, even though it runs before any of those and is just as exposed.
        val deadline = System.currentTimeMillis() + 90_000
        while (System.currentTimeMillis() < deadline) {
            if (device.hasObject(By.pkg(TARGET_APP_PACKAGE).depth(0))) return
            systemAllowButton(device)?.click()
            Thread.sleep(300)
        }
        check(device.hasObject(By.pkg(TARGET_APP_PACKAGE).depth(0))) {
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
        //
        // Observed once calling submitLogin a second time right after a failed-login error
        // banner appeared (AccountSecurityTest's re-login check): a StaleObjectException from
        // visibleBounds inside maxByOrNull — the banner's own recomposition can invalidate a
        // just-fetched candidate before its bounds are read. Re-fetching the candidate list on
        // that specific exception (not swallowing anything else) covers it.
        var lastError: Throwable? = null
        repeat(10) {
            try {
                val candidates = device.wait(Until.findObjects(By.text("Sign In")), 10_000)
                check(candidates != null && candidates.isNotEmpty()) { "Could not find any \"Sign In\" node" }
                candidates.maxByOrNull { it.visibleBounds.top }!!.click()
                return
            } catch (e: StaleObjectException) {
                lastError = e
                Log.d(TAG, "submitLogin: stale \"Sign In\" candidate, retrying")
                Thread.sleep(300)
            }
        }
        throw lastError ?: IllegalStateException("Could not click \"Sign In\"")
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
            val allow = systemAllowButton(device)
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
     * com.google.android.permissioncontroller, not com.dayflowapp.mobile) if it appears in the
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

    // Scopes every generic "Allow" dismiss below to the system permission dialog's own package.
    // The 2026-12-07 security/notification-reliability release added DayFlow's own in-app "Allow"
    // button (Notification Intelligence's OS Permission Warning banner, opening
    // Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM) with that exact same text — an unscoped
    // By.text("Allow") now matches both, and since UiAutomator returns whichever instance it
    // finds first, it was observed clicking DayFlow's own button instead of the system dialog's,
    // navigating away to the real OS Settings app (com.android.settings) and leaving the test
    // stranded there for good (confirmed via dumpsys window showing
    // com.android.settings/.spa.SpaActivity as mCurrentFocus after a failure). Package-scoping
    // this is the fix, not just a workaround: these calls were never meant to touch anything but
    // the system POST_NOTIFICATIONS dialog in the first place.
    private const val PERMISSION_CONTROLLER_PACKAGE = "com.google.android.permissioncontroller"
    private fun systemAllowButton(device: UiDevice) =
        device.findObject(By.text("Allow").pkg(PERMISSION_CONTROLLER_PACKAGE))
    // A real dump of this dialog's UI tree showed its button text is "Don’t allow" — a
    // Unicode right single quotation mark (U+2019), not the ASCII apostrophe a literal string
    // match would assume. Matching "allow" is covered by systemAllowButton, so this only needs
    // to distinguish "Don't"/"Don’t" from a possible "Deny" wording on other Android versions.
    private val DENY_BUTTON_TEXT: Pattern = Pattern.compile(".*(Don.t allow|Deny).*", Pattern.CASE_INSENSITIVE)
    private fun systemDenyButton(device: UiDevice) =
        device.findObject(By.text(DENY_BUTTON_TEXT).pkg(PERMISSION_CONTROLLER_PACKAGE))

    /**
     * Like [pollUntilVisible]'s own no-scroll phase, but for waits where a system permission
     * dialog must be explicitly DENIED rather than auto-allowed — namely right after a `pm
     * revoke`, where DayFlow's own cold-start logic re-requests POST_NOTIFICATIONS immediately,
     * and [pollUntilVisible]'s blind "click Allow if present" loop would otherwise silently
     * re-grant the very permission the test just revoked before it ever checks the effect.
     * Confirmed via logcat: using [pollUntilVisible] here produced a second
     * `GrantPermissionsViewModel` grant result for POST_NOTIFICATIONS within ~10s of the
     * revoke+kill, well before the "blocked in Android Settings" banner was ever checked.
     */
    fun pollUntilVisibleDenyingPermissionPrompt(device: UiDevice, targetText: String, timeoutMs: Long = 90_000): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (device.hasObject(By.textContains(targetText))) return true
            systemDenyButton(device)?.click()
            Thread.sleep(300)
        }
        return device.hasObject(By.textContains(targetText))
    }

    fun pollUntilVisible(device: UiDevice, targetText: String, timeoutMs: Long = 30_000): Boolean {
        Log.d(TAG, "pollUntilVisible: looking for '$targetText'")
        val noScrollDeadline = System.currentTimeMillis() + minOf(timeoutMs, 8_000)
        while (System.currentTimeMillis() < noScrollDeadline) {
            if (device.hasObject(By.textContains(targetText))) {
                Log.d(TAG, "pollUntilVisible: found '$targetText' during no-scroll phase")
                return true
            }
            systemAllowButton(device)?.click()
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
            systemAllowButton(device)?.click()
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
                systemAllowButton(device)?.click()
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
                systemAllowButton(device)?.click()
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
     * Clicks the node whose content-description (not its text) contains [desc] — needed for
     * icon-only controls like MainActivity's Settings gear, which carries no visible text at all
     * (`Icon(..., contentDescription = "Settings")`). `By.text`/`textContains` only ever match
     * `AccessibilityNodeInfo.getText()`; content-description is a separate field Compose's
     * `Icon` sets instead. Same broad retry shape as [clickTextContains] and for the same
     * reasons.
     */
    fun clickDescContains(device: UiDevice, desc: String, maxAttempts: Int = 30) {
        var lastError: Throwable? = null
        repeat(maxAttempts) { attempt ->
            try {
                systemAllowButton(device)?.click()
                device.waitForIdle(2_000)
                val node = device.wait(Until.findObject(By.descContains(desc)), 5_000)
                    ?: throw IllegalStateException("No node with content-description containing \"$desc\" found")
                node.click()
                return
            } catch (e: Exception) {
                lastError = e
                Log.d(TAG, "clickDescContains: attempt ${attempt + 1} failed for \"$desc\" (${e.javaClass.simpleName}: ${e.message}), retrying")
                Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("Could not click node with content-description \"$desc\"")
    }

    /**
     * Clicks the node whose text EXACTLY equals [text] — [clickTextContains]'s substring match
     * is wrong for a short button label that also happens to be a substring of its own row's
     * title or subtitle (e.g. Settings' "Change" button next to a subtitle reading "Change
     * password for cloud sync authentication", or "Delete" next to a row titled "Delete
     * Account"); `Until.findObject` can return that non-clickable label instead of the real
     * button, so the dialog it was supposed to open never does.
     *
     * When more than one node has the exact same text — e.g. once a dialog is open, its own
     * submit button can legitimately share exact text with a label still sitting (covered, but
     * still in the tree — Compose Dialogs are a separate window on top of, not instead of, the
     * underlying screen) behind it, as "Delete Account" does for both the settings row's label
     * and the Delete Account dialog's own submit button — prefers a match UiAutomator itself
     * reports as `clickable`: a plain `Text()` label (like that row's) never is, while a Material3
     * `Button { Text(...) }` merges its semantics so the matched node reports `clickable=true`.
     * Falls back to the bottom-most match (the same heuristic [submitLogin] uses for "Sign In")
     * only if nothing reports clickable — some of this app's own custom tab/button rows don't
     * merge semantics the same way and report every candidate as clickable=false.
     */
    fun clickExactText(device: UiDevice, text: String, maxAttempts: Int = 30) {
        var lastError: Throwable? = null
        repeat(maxAttempts) { attempt ->
            try {
                systemAllowButton(device)?.click()
                device.waitForIdle(2_000)
                val candidates = device.wait(Until.findObjects(By.text(text)), 5_000)
                    ?: throw IllegalStateException("No node with exact text \"$text\" found")
                check(candidates.isNotEmpty()) { "No node with exact text \"$text\" found" }
                val target = candidates.firstOrNull { it.isClickable }
                    ?: candidates.maxByOrNull { it.visibleBounds.top }!!
                target.click()
                return
            } catch (e: Exception) {
                lastError = e
                Log.d(TAG, "clickExactText: attempt ${attempt + 1} failed for \"$text\" (${e.javaClass.simpleName}: ${e.message}), retrying")
                Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("Could not click exact text \"$text\"")
    }

    /**
     * Dismisses the soft keyboard only if it's actually showing, by checking `dumpsys
     * input_method`'s `mInputShown` flag before calling `pressBack()`. An earlier attempt at this
     * (re-tapping an already-selected tab to "steal focus") never dismissed anything — in Compose,
     * setting a `mutableStateOf` to the value it already holds triggers no recomposition and
     * clears no focus, so it was a no-op; a real run confirmed the IME was still covering the
     * target UI afterward. An unconditional `pressBack()` is also wrong: when the IME is NOT
     * shown, it navigates away instead (confirmed by a real failure) — hence the conditional check.
     */
    fun dismissImeIfShown(device: UiDevice) {
        val output = device.executeShellCommand("dumpsys input_method")
        if (output.contains("mInputShown=true")) {
            device.pressBack()
            device.waitForIdle(2_000)
        }
    }

    /**
     * Scrolls the tallest scrollable node on screen (same "pick the tallest, to dodge an
     * unrelated horizontal strip" heuristic as [pollUntilVisible]'s own scan) until [targetText]
     * appears, up to [maxSteps] steps per direction. SettingsBottomSheet uses a plain
     * `Modifier.verticalScroll` Column, not a LazyColumn, so unlike the schedule screen's slot
     * list, every child is already composed and in the tree regardless of scroll position — but a
     * node outside the visible viewport still can't be clicked, so this brings it on-screen first.
     */
    /**
     * On SettingsBottomSheet specifically, scanning Direction.UP (a swipe-DOWN gesture) was
     * empirically found to risk dismissing the whole ModalBottomSheet outright, even starting
     * from a position with genuine content still above to reveal — not just as an "already
     * maxed out, no-op scroll" edge case. Direction.UP is, after all, the real swipe-to-dismiss
     * gesture for a bottom sheet; Compose's nested-scroll handoff to the sheet's own
     * AnchoredDraggableState appears to treat a UiObject2.scroll()-generated fling in that
     * direction as a dismiss signal regardless of how much the inner content itself still
     * consumes. Confirmed via a logged accessibility-tree dump showing the Settings sheet gone
     * (back to the Schedule screen) immediately after a single such scan, on both an
     * already-at-bottom start position and otherwise.
     *
     * The practical fix used throughout SettingsPreferencesTest is to never scroll UP on this
     * sheet at all: use [openSettingsAtTop] (not [openSettings]) and scroll DOWN (this
     * function's default [preferDownFirst] = true) from the top for every section. [preferDownFirst]
     * remains here for callers on OTHER, non-dismissible scrollables (e.g. the Schedule screen's
     * LazyColumn) where trying the direction closer to a known target first is just a speed
     * optimization with no such risk.
     */
    fun scrollUntilVisible(
        device: UiDevice,
        targetText: String,
        maxSteps: Int = 25,
        preferDownFirst: Boolean = true,
        scrollPercent: Float = 0.8f
    ): Boolean {
        if (device.hasObject(By.textContains(targetText))) return true
        fun tallestScrollable(): UiObject2? =
            device.findObjects(By.scrollable(true)).maxByOrNull { it.visibleBounds.height() }

        fun scanDirection(direction: Direction): Boolean {
            repeat(maxSteps) {
                tallestScrollable()?.scroll(direction, scrollPercent)
                // Without this, back-to-back scroll() calls can fire while the previous one's
                // fling/recomposition is still settling — observed on SettingsBottomSheet's long
                // verticalScroll Column as scans that silently cover far less real distance than
                // maxSteps implies, failing to reach a target several sections away even though
                // nothing was wrong with the direction or the target text itself.
                Thread.sleep(200)
                if (device.hasObject(By.textContains(targetText))) {
                    // Confirmed via a logged accessibility-tree dump: a 0.8-scrollPercent swipe's
                    // fling can carry on well past this check, landing several more sections
                    // further down even after an additional 1.5s sleep — this check can catch the
                    // target only MID-FLIGHT, not at a settled position. A caller whose target
                    // keeps drifting out of reach this way should retry with a smaller
                    // [scrollPercent] (smaller swipe = less fling velocity = settles sooner,
                    // without overshooting) rather than relying on a longer sleep here, since the
                    // content keeps moving on its own regardless of how long this waits — and
                    // scrolling back UP to correct an overshoot isn't a safe option on a
                    // dismissible ModalBottomSheet (see this function's own class-level risk
                    // noted where SettingsBottomSheet calls this).
                    Thread.sleep(800)
                    if (device.hasObject(By.textContains(targetText))) return true
                }
            }
            return false
        }
        return if (preferDownFirst) {
            scanDirection(Direction.DOWN) || scanDirection(Direction.UP)
        } else {
            scanDirection(Direction.UP) || scanDirection(Direction.DOWN)
        }
    }

    /**
     * Finds the Switch-equivalent node sharing a row with a text label — SettingsToggleRow lays
     * out `Text(title) ... Switch(...)` as a SpaceBetween Row, so the matching switch is whichever
     * one's vertical center is closest to the label's, not simply "the nearest one" by any other
     * measure (several toggle rows can be on screen, and composed, at once).
     *
     * Compose's Material3 `Switch` does NOT report as `android.widget.Switch` the way a classic
     * View-based switch would — a UI dump confirmed it surfaces as a plain `android.view.View`
     * with `checkable="true"`, `clickable="true"`. `By.checkable(true)` is the selector that
     * actually matches it; the four notification-intelligence toggles plus this one are the only
     * checkable nodes on this screen, so disambiguating by proximity to the label still works.
     */
    fun findSwitchNearLabel(device: UiDevice, labelText: String): UiObject2? {
        val label = device.findObject(By.textContains(labelText)) ?: return null
        val labelCenterY = (label.visibleBounds.top + label.visibleBounds.bottom) / 2
        return device.findObjects(By.checkable(true))
            .minByOrNull { kotlin.math.abs(((it.visibleBounds.top + it.visibleBounds.bottom) / 2) - labelCenterY) }
    }

    /**
     * Registers a brand-new disposable account and confirms it lands on the main app shell —
     * the same three-step sequence Phase 6's AccountSecurityTest established inline, promoted
     * here once a second test file (Phase 7's SettingsPreferencesTest) needed the identical
     * sequence rather than duplicating it.
     */
    fun registerAndLandOnMainShell(device: UiDevice, displayName: String, email: String, password: String) {
        launchApp(device)
        submitRegistration(device, displayName, email, password)
        check(pollUntilVisible(device, "Schedule")) {
            "Expected registration to log straight into the main app shell"
        }
        dismissNotificationPermissionIfPresent(device)
    }

    /**
     * Opens the Settings sheet (via its icon-only gear button) and scrolls down to a section
     * near its bottom, confirming the sheet actually opened rather than just that the tap
     * registered.
     */
    fun openSettings(device: UiDevice) {
        clickDescContains(device, "Settings")
        check(
            device.wait(Until.hasObject(By.textContains("Account & App Security")), 8_000)
                .let { it || scrollUntilVisible(device, "Account & App Security") }
        ) { "Expected the Settings sheet to open and scroll down to its Account & App Security section" }
    }

    /**
     * Opens the Settings sheet and confirms it opened WITHOUT scrolling at all — leaving the
     * sheet at its freshly-opened top position, scroll offset 0. Callers that need a section
     * below the top should scroll DOWN (the default, safe direction for [scrollUntilVisible])
     * from here, rather than calling [openSettings] (which scrolls to the bottom) and then
     * scrolling back UP — see [scrollUntilVisible]'s own doc for why that specific direction, on
     * this specific ModalBottomSheet, was empirically found to dismiss the sheet outright.
     * "DayFlow Settings" is the sheet's header, the very first item in its Column, so it's always
     * in the initial viewport with no scrolling needed.
     */
    fun openSettingsAtTop(device: UiDevice) {
        clickDescContains(device, "Settings")
        check(device.wait(Until.hasObject(By.textContains("DayFlow Settings")), 8_000)) {
            "Expected the Settings sheet to open"
        }
    }

    /**
     * Clicks the node whose content-description contains [desc] that sits closest (by vertical
     * center) to a text label containing [labelText] — needed when more than one row's
     * matching-desc icon can exist on screen at once (e.g. every deletable category row's own
     * trash icon shares the identical "Delete" content-description), so [clickDescContains]'s
     * plain first-match semantics could click the wrong row's icon entirely. Same proximity
     * heuristic as [findSwitchNearLabel].
     */
    fun clickDescNearLabel(device: UiDevice, desc: String, labelText: String, maxAttempts: Int = 30) {
        var lastError: Throwable? = null
        repeat(maxAttempts) { attempt ->
            try {
                systemAllowButton(device)?.click()
                device.waitForIdle(2_000)
                val label = device.wait(Until.findObject(By.textContains(labelText)), 5_000)
                    ?: throw IllegalStateException("No label containing \"$labelText\" found")
                val labelCenterY = (label.visibleBounds.top + label.visibleBounds.bottom) / 2
                val candidates = device.findObjects(By.descContains(desc))
                check(candidates.isNotEmpty()) { "No node with content-description containing \"$desc\" found" }
                candidates.minByOrNull {
                    kotlin.math.abs(((it.visibleBounds.top + it.visibleBounds.bottom) / 2) - labelCenterY)
                }!!.click()
                return
            } catch (e: Exception) {
                lastError = e
                Log.d(TAG, "clickDescNearLabel: attempt ${attempt + 1} failed for desc=\"$desc\" near \"$labelText\" (${e.javaClass.simpleName}: ${e.message}), retrying")
                Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("Could not click desc \"$desc\" near \"$labelText\"")
    }

    /**
     * Clicks the node whose text contains [text] that sits closest (by vertical center) to a text
     * label containing [labelText] — needed when more than one row/card shares identically-worded
     * action buttons (e.g. every Day Template card has its own "Edit" and "Apply Blueprint"
     * buttons), so [clickTextContains]'s plain first-match semantics could click the wrong card's
     * button entirely. Same proximity heuristic as [clickDescNearLabel]/[findSwitchNearLabel].
     */
    fun clickTextNearLabel(device: UiDevice, text: String, labelText: String, maxAttempts: Int = 30) {
        var lastError: Throwable? = null
        repeat(maxAttempts) { attempt ->
            try {
                systemAllowButton(device)?.click()
                device.waitForIdle(2_000)
                val label = device.wait(Until.findObject(By.textContains(labelText)), 5_000)
                    ?: throw IllegalStateException("No label containing \"$labelText\" found")
                val labelCenterY = (label.visibleBounds.top + label.visibleBounds.bottom) / 2
                val candidates = device.findObjects(By.textContains(text))
                check(candidates.isNotEmpty()) { "No node with text containing \"$text\" found" }
                candidates.minByOrNull {
                    kotlin.math.abs(((it.visibleBounds.top + it.visibleBounds.bottom) / 2) - labelCenterY)
                }!!.click()
                return
            } catch (e: Exception) {
                lastError = e
                Log.d(TAG, "clickTextNearLabel: attempt ${attempt + 1} failed for text=\"$text\" near \"$labelText\" (${e.javaClass.simpleName}: ${e.message}), retrying")
                Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("Could not click text \"$text\" near \"$labelText\"")
    }

    /**
     * Finds the EditText-equivalent node immediately below a text label, since Compose doesn't
     * expose an association between an OutlinedTextField's label and its input node that
     * UiAutomator can query directly, and resource-ids aren't set anywhere in this app. Picks the
     * EditText whose top bound is the smallest positive distance below the label's bottom bound.
     *
     * Known limitation, found via a logcat dump (Phase 9): this assumes the label sits clearly
     * above the field, which held for every field this harness had filled before — all started
     * blank. A field that starts PRE-FILLED with a non-blank default has its Material3 label
     * already floated onto the border from the very first render, which can push the field's own
     * top bound above the label's bottom bound and fail the `top >= label.bottom` filter entirely
     * — silently falling through to whichever *other* field happens to satisfy it instead (e.g.
     * one further down the screen), not a null/crash. A caller filling a pre-filled field should
     * not assume this helper found the right one without checking what actually got submitted;
     * [DayTemplatesTest.kt]'s `captureTodayAsBlueprint` hit exactly this and works around it by
     * picking the dialog's topmost EditText directly instead.
     *
     * A related but opposite failure (also found via a logcat dump, same phase): a field that
     * starts BLANK and uses Compose's `label` parameter (rather than a separate heading Text +
     * `placeholder`, which is what every field this helper correctly found uses) can render its
     * label NESTED INSIDE the EditText node itself as a child, not as a separate sibling above
     * it — making the label's own bounds fall within the field's bounds, which also fails the
     * `top >= label.bottom` filter, just from the other direction. [findBlankInputField] is the
     * more robust choice for that case.
     */
    fun findInputFieldBelowLabel(device: UiDevice, labelText: String): UiObject2? {
        val label = device.findObject(By.text(labelText)) ?: return null
        val fields = device.findObjects(By.clazz("android.widget.EditText"))
        return fields
            .filter { it.visibleBounds.top >= label.visibleBounds.bottom }
            .minByOrNull { it.visibleBounds.top - label.visibleBounds.bottom }
    }

    /**
     * Finds the one EditText, among however many are currently on screen, whose own text is
     * currently blank — a robust alternative to [findInputFieldBelowLabel] for a `label`-based
     * field expected to be the only blank one present (see that function's own doc for why a
     * blank, `label`-based field can defeat the proximity heuristic in either direction).
     */
    fun findBlankInputField(device: UiDevice): UiObject2? =
        device.findObjects(By.clazz("android.widget.EditText")).firstOrNull { it.text.isNullOrEmpty() }

    /**
     * Writes [text] to the system clipboard directly, bypassing the UI entirely — lets a restore
     * test seed a known-good backup JSON payload without first driving the app's own Export flow
     * (which also launches an Android share chooser, a separate system Activity that's awkward to
     * drive reliably from here; see [dismissShareChooserAndConfirmExportReady] for the one test
     * that does exercise that flow directly). Any process may set the primary clip at any time —
     * only *reading* it back is focus-restricted on modern Android, and that restriction is on the
     * dev app's own read once it's back in the foreground, not on this write.
     */
    fun setClipboardText(text: String) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("qa-harness-backup-payload", text))
    }

    /**
     * Dismisses the Export flow's Android share chooser (ACTION_SEND, a separate system Activity
     * entirely outside com.dayflowapp.mobile) and confirms the app's own "Backup Export Ready"
     * confirmation dialog is visible afterward. That dialog's Compose state is set in the same
     * coroutine that calls startActivity() on the chooser, before the chooser's own window
     * necessarily has focus, so it's often already "showing" underneath the chooser the instant
     * this is called — checked first, so this never presses Back when it's already on the right
     * screen.
     *
     * Sends **at most one** Back press, only once focus has genuinely left com.dayflowapp.mobile
     * ([UiDevice.getCurrentPackageName] confirms it) — never a retry loop that presses on a timer.
     * Two real failures on this exact flow, both root-caused via logcat, ruled that out:
     *   1. The chooser's window often isn't focused yet when an early press is sent
     *      (InputDispatcher logged "no window has focus... will wait for 5000ms" and silently
     *      dropped it), so a press-every-500ms loop wasted presses during the chooser's own
     *      multi-second target-loading.
     *   2. Spacing presses 3s apart still weren't safe: Android can queue back-equivalent input
     *      events against a frozen/busy process and release several at once the instant it
     *      unfreezes, so even "paced" client-side presses can land as a burst. One run's UiAutomator
     *      dump showed the foreground window was literally the device's Home launcher afterward —
     *      a single intended dismissal had cascaded past the chooser, past this confirmation
     *      dialog (whose own Dialog(onDismissRequest) also closes on Back), past the Settings
     *      sheet, and out of the app entirely.
     * Waiting for currentPackageName to actually change before sending anything, then sending
     * exactly one press, avoids feeding the queue multiple events in the first place.
     */
    fun dismissShareChooserAndConfirmExportReady(device: UiDevice, timeoutMs: Long = 30_000) {
        val deadline = System.currentTimeMillis() + timeoutMs
        if (device.hasObject(By.textContains("Backup Export Ready"))) return

        while (System.currentTimeMillis() < deadline &&
            device.currentPackageName == TARGET_APP_PACKAGE &&
            !device.hasObject(By.textContains("Backup Export Ready"))
        ) {
            Thread.sleep(300)
        }
        if (device.hasObject(By.textContains("Backup Export Ready"))) return

        check(device.currentPackageName != TARGET_APP_PACKAGE) {
            "Expected focus to leave com.dayflowapp.mobile (the share chooser taking it) before timing out, but it never did"
        }

        device.pressBack()

        val remaining = (deadline - System.currentTimeMillis()).coerceIn(5_000, timeoutMs)
        check(device.wait(Until.hasObject(By.textContains("Backup Export Ready")), remaining)) {
            "Expected the \"Backup Export Ready\" confirmation to appear after a single Back press dismissed the share chooser"
        }
    }
}
