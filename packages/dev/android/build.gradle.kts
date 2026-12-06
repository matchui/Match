// The Android lane of tools/match-dev: the app's real Compose Match renderer
// (android/app/.../ui/match) and theme files, compiled alone for Compose
// Desktop so a screen renders on the JVM without building :app. The real
// files are copied in by match-dev.mjs (build/real-src); src/ holds only the
// render host and the shims for what needs an Android Context (I18n,
// BuildConfig, the Ioskeley font).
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
    sourceSets["main"].kotlin.srcDir(providers.gradleProperty("realSrc").getOrElse("build/real-src"))
    compilerOptions { suppressWarnings.set(true) }
}

application { mainClass.set("devhost.MainKt") }
