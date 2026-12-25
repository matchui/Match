plugins {
    kotlin("jvm") version "2.2.10"
}

dependencies {
    testImplementation(kotlin("test"))
    testImplementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
}

kotlin {
    compilerOptions {
        suppressWarnings.set(true)
    }
}

tasks.test {
    useJUnitPlatform()
    val vectors = providers.gradleProperty("vectors").orNull
        ?: "$projectDir/../../../Tests/match-ui-vectors".takeIf {
            file(it).isDirectory
        }
    if (vectors != null) {
        systemProperty("match.vectors", vectors)
    }
    systemProperty("match.audio.vectors", "$projectDir/../jsx/audio/vectors.json")
}

// src/main is what apps compile in. This plain-JVM project tests the wire model and its decoder;
// the stores, the feedback SDK and the views engine need android.*, so they stay out of it.
sourceSets {
    main {
        kotlin.srcDir("src/audio/kotlin")
        kotlin.exclude(
            "match/MatchAudio.kt",
            "match/MatchAudioService.kt",
            "**/*Store.kt",
            "app/**",
            "match/views/**",
            "match/widget/MatchWidgetCanvasRenderer.kt",
            "match/widget/MatchWidgetProvider.kt",
            "match/MatchData.kt",
            "match/MatchOutbox.kt",
            "match/MatchReplay.kt",
            "match/MatchRequirements.kt",
            "match/MatchVerbs.kt",
        )
    }
}
