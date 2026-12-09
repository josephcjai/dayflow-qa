plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

// This module never contains, links against, or embeds any code from the DayFlow mobile app.
// It installs alongside the app-under-test (built separately from a pinned, read-only checkout —
// see ../scripts/build-dev-apk.sh) on a QA-owned AVD, and its androidTest source drives that
// already-installed app's UI exclusively through UiAutomator, which operates on the Android
// Accessibility/WindowManager layer and is explicitly designed to interact with apps other than
// the one the instrumentation is compiled into. See mobile/docs/ARCHITECTURE.md §4.
android {
    namespace = "com.dayflow.qa.harness"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.dayflow.qa.harness"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // The package name of the already-installed, independently-built app under test.
        // Read by the test code via InstrumentationRegistry arguments rather than hardcoded in
        // multiple places, so it's a single point of truth if it ever needs to change.
        testInstrumentationRunnerArguments["targetAppPackage"] = "com.dayflowapp.mobile"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)

    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.uiautomator)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.rules)
}
