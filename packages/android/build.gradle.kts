plugins {
    kotlin("jvm") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.10"
    id("org.jetbrains.compose") version "1.9.3"
    application
}

dependencies {
    implementation(compose.desktop.currentOs)
    implementation(compose.material3)
    implementation("org.jetbrains.compose.material:material-icons-extended:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
}

kotlin {
    // the engine (src/main: MatchWire, MatchRenderer, the stores, AppDevFeedback) is what apps compile in;
    // this JVM project benchmarks it on Compose Desktop (src/bench), with the Android-only files left out
    sourceSets["main"].kotlin.srcDir("src/bench/kotlin")
    sourceSets["main"].kotlin.exclude("**/MatchPatchStore.kt", "**/AppDevFeedback.kt")
    compilerOptions {
        suppressWarnings.set(true)
    }
}

application {
    mainClass.set("match.MatchBenchKt")
}

// The desktop bench draws with the same renderer the Android app compiles from
// src/main/kotlin; the stores and the feedback SDK need android.* and stay out of it.
sourceSets {
    main {
        kotlin.srcDir("src/bench/kotlin")
        kotlin.exclude("**/*Store.kt", "app/**")
    }
}
