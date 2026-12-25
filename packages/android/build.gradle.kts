plugins {
    kotlin("jvm") version "2.2.10"
}

dependencies {
    testImplementation(kotlin("test"))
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
}

// src/main is what apps compile in. This plain-JVM project tests the wire model and its decoder;
// the stores, the feedback SDK and the views engine need android.*, so they stay out of it.
sourceSets {
    main {
        kotlin.exclude(
            "**/*Store.kt",
            "app/**",
            "match/views/**",
            "match/widget/MatchWidgetCanvasRenderer.kt",
            "match/widget/MatchWidgetProvider.kt",
            "match/MatchData.kt",
            "match/MatchReplay.kt",
            "match/MatchRequirements.kt",
            "match/MatchVerbs.kt",
        )
    }
}
