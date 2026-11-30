plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.paikku.opicjam"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "io.github.paikku.opicjam"
        minSdk = 34
        targetSdk = 36
        // CI가 빌드 번호를 넘긴다. 번호가 올라가야 기존 설치 위에 덮어쓸 수 있다.
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "0.1.${versionCode}"
    }

    signingConfigs {
        // 저장소에 커밋된 고정 키. 빌드마다 서명이 같아야 학습 기록을 유지한 채 업데이트된다.
        create("shared") {
            storeFile = rootProject.file("keystore/opicjam.jks")
            storePassword = "android"
            keyAlias = "opicjam"
            keyPassword = "android"
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("shared")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shared")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(project(":core"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.androidx.activity.compose)
}
