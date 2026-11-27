import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val serverUrl = (project.findProperty("MESSMATE_SERVER_URL") as String?)
    ?.trim()
    ?.ifEmpty { null }
    ?: "http://localhost:3000"

val keystoreProps = Properties()
val keystorePropsFile = rootProject.file("keystore.properties")
if (keystorePropsFile.isFile) {
    keystorePropsFile.inputStream().use { keystoreProps.load(it) }
}
val releaseStorePath = (System.getenv("MESSMATE_KEYSTORE_FILE") ?: keystoreProps.getProperty("storeFile"))?.trim()
val releaseStorePassword = (System.getenv("MESSMATE_KEYSTORE_PASSWORD") ?: keystoreProps.getProperty("storePassword"))?.trim()
val releaseKeyAlias = (System.getenv("MESSMATE_KEY_ALIAS") ?: keystoreProps.getProperty("keyAlias"))?.trim()
val releaseKeyPassword = (System.getenv("MESSMATE_KEY_PASSWORD") ?: keystoreProps.getProperty("keyPassword"))?.trim()
val hasReleaseSigning = !releaseStorePath.isNullOrEmpty() &&
    !releaseStorePassword.isNullOrEmpty() &&
    !releaseKeyAlias.isNullOrEmpty() &&
    !releaseKeyPassword.isNullOrEmpty() &&
    rootProject.file(releaseStorePath).isFile

android {
    namespace = "com.messmate.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.messmate.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 6
        versionName = "2.5.0"

        val escapedServerUrl = serverUrl.replace("\"", "\\\"")
        buildConfigField("String", "SERVER_URL", "\"$escapedServerUrl\"")
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = rootProject.file(releaseStorePath!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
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

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
}
