package match

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject

// What a bundle needs from the app it lands in, and whether this app has it.
//
// A bundle may carry `requires` (an app version range per platform, app-wide verbs, engine
// features, data collections) and `data` (the stored data it shows). build.mjs writes both into
// the bundle's second line, `/*match-meta:{…}*/`, so they are read without running the bundle:
// the server offers each app the newest build it satisfies, and the app checks again before it
// stores a download and before it loads a cached one (an app update can change the answer).
// The Kotlin twin of MatchUIKit's MURequirements.swift.

/** A bundle's `requires`. */
@Serializable
data class MatchRequires(
    /** App version range per platform (`ios`, `android`); a platform left out takes any version. */
    val app: Map<String, String> = emptyMap(),
    val caps: List<String> = emptyList(),
    val ui: List<String> = emptyList(),
    /** Data collections and the lowest version of each. */
    val data: Map<String, Int> = emptyMap(),
) {
    val isEmpty: Boolean get() = app.isEmpty() && caps.isEmpty() && ui.isEmpty() && data.isEmpty()
}

/** What a bundle says about itself in its second line. */
class MatchBundleMeta(
    val requires: MatchRequires = MatchRequires(),
    /** The stored data the screen shows: binding name to query (`{from, where, order, …}`), as JSON. */
    val data: Map<String, String> = emptyMap(),
    /** The collections the bundle brings along, as a JSON array ([MatchData.declare]); null when none. */
    val collections: String? = null,
) {
    companion object {
        private const val PREFIX = "/*match-meta:"
        private val json = Json { ignoreUnknownKeys = true }

        /** Reads the meta line of [code]; a bundle without one needs nothing and shows no stored data. */
        fun read(code: String): MatchBundleMeta {
            // The header is one of the first two lines (after `/*match-built:…*/`).
            var start = 0
            repeat(2) {
                val end = code.indexOf('\n', start).let { if (it < 0) code.length else it }
                val line = code.substring(start, end)
                if (line.startsWith(PREFIX) && line.endsWith("*/")) {
                    val obj = runCatching { json.parseToJsonElement(line.substring(PREFIX.length, line.length - 2)).jsonObject }
                        .getOrNull() ?: return MatchBundleMeta()
                    val requires = (obj["requires"] as? JsonObject)
                        ?.let { runCatching { json.decodeFromJsonElement<MatchRequires>(it) }.getOrNull() }
                        ?: MatchRequires()
                    val data = (obj["data"] as? JsonObject)
                        ?.filterValues { it is JsonObject }?.mapValues { it.value.toString() }
                        ?: emptyMap()
                    return MatchBundleMeta(requires, data, (obj["collections"] as? JsonArray)?.toString())
                }
                if (!line.startsWith("/*") || end >= code.length) return MatchBundleMeta()
                start = end + 1
            }
            return MatchBundleMeta()
        }
    }
}

/** This app, as bundles' requirements see it. */
object MatchHost {
    const val PLATFORM = "android"

    /** The app's version (`versionName`); the app sets it at launch. */
    @Volatile var appVersion: String = "0"

    /** Whether this app has everything [requires] names. */
    fun satisfies(requires: MatchRequires): Boolean = unmet(requires) == null

    /** The first requirement this app lacks, for the log; null when it has them all. */
    fun unmet(requires: MatchRequires): String? {
        requires.app[PLATFORM]?.let { range ->
            if (!MatchVersion.satisfies(appVersion, range)) return "app $appVersion is outside $range"
        }
        val verbs = MatchVerbs.verbs
        requires.caps.firstOrNull { it !in verbs }?.let { return "verb $it" }
        requires.ui.firstOrNull { it !in MatchVerbs.engineFeatures }?.let { return "engine feature $it" }
        val held = MatchData.versions
        for ((collection, version) in requires.data.toSortedMap()) {
            if ((held[collection] ?: 0) < version) return "data $collection v$version"
        }
        return null
    }
}
