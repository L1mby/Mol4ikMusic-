plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mol4ik.music"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.mol4ik.music"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // The WebView UI lives in the repository root under ui/ and is packaged
    // directly as Android assets, so there is only one copy to maintain.
    sourceSets {
        getByName("main") {
            assets.srcDirs("src/main/assets", "../../ui")
        }
    }
}

dependencies {
    // The shell intentionally has no AndroidX dependencies: a single Activity
    // and a WebView are enough for the current architecture.
}
