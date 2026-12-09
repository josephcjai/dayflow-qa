package com.dayflow.qa.harness

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Bundle
import android.util.Log
import android.widget.FrameLayout
import android.widget.TextView

/**
 * Hosts the DayFlow app's Glance home-screen widget (DayFlowWidgetReceiver) programmatically,
 * the same way Android's own CTS widget tests do — AppWidgetHost/AppWidgetManager, not the
 * launcher's add-widget picker UI. Glance widgets compile down to ordinary RemoteViews, so this
 * works identically for them as for a classic AppWidgetProvider.
 *
 * Driving the real launcher (long-press home screen, open the widget picker, drag DayFlow's
 * widget onto a page) would also work in principle, but is a much larger, far more fragile
 * surface to automate — launcher UI varies by image/skin and isn't itself under test here. This
 * approach needs `adb shell appwidget grantbind --package com.dayflow.qa.harness --user 0`
 * (not `--user current` — that hangs on this AVD's build; the numeric form works) run once
 * before this activity is launched, which is why it's in run-widget-test.sh rather than baked
 * into this activity: if it were missing, bindAppWidgetIdIfAllowed would just return false below,
 * which is reported clearly rather than silently retried from inside the app.
 */
class WidgetHostActivity : Activity() {

    companion object {
        private const val TAG = "WidgetHostActivity"
        private const val HOST_ID = 1
        // com.dayflowapp.mobile — renamed from com.dayflow.app in the 2026-12-07 security
        // hardening release.
        private val DAYFLOW_WIDGET_PROVIDER = ComponentName(
            "com.dayflowapp.mobile",
            "com.dayflowapp.mobile.presentation.widget.DayFlowWidgetReceiver"
        )
    }

    private lateinit var appWidgetHost: AppWidgetHost
    private var appWidgetId: Int = -1

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val container = FrameLayout(this)
        setContentView(container)

        val appWidgetManager = AppWidgetManager.getInstance(this)
        appWidgetHost = AppWidgetHost(this, HOST_ID)
        appWidgetHost.startListening()
        appWidgetId = appWidgetHost.allocateAppWidgetId()

        val bound = appWidgetManager.bindAppWidgetIdIfAllowed(appWidgetId, DAYFLOW_WIDGET_PROVIDER)
        Log.d(TAG, "bindAppWidgetIdIfAllowed($appWidgetId, $DAYFLOW_WIDGET_PROVIDER) = $bound")

        if (bound) {
            val info = appWidgetManager.getAppWidgetInfo(appWidgetId)
            val hostView = appWidgetHost.createView(this, appWidgetId, info)
            container.addView(hostView)
        } else {
            // Surfaced as real UI text rather than just a log line, so a UiAutomator-based test
            // gets an unambiguous, queryable signal for "the grantbind step wasn't done" instead
            // of a confusing timeout waiting for widget content that will never appear.
            val errorText = TextView(this)
            errorText.text = "BIND_FAILED"
            container.addView(errorText)
        }
    }

    override fun onDestroy() {
        if (appWidgetId != -1) {
            appWidgetHost.deleteAppWidgetId(appWidgetId)
        }
        appWidgetHost.stopListening()
        super.onDestroy()
    }
}
