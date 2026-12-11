package match.views

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import match.MatchScreen
import match.MatchWireDecoder

/** A multi-part JSX session driven by a view JSON (`{"parts":[…], …}`), with bounded reload on fault. */
interface MVPartSession {
    val fellBack: Boolean
    fun setConfig(key: String, json: String): Boolean
    fun update(factsJson: String): Boolean
    fun screenJson(part: String): String
    fun close()
}

open class MVJSXParts(
    private val loadCore: () -> MVPartSession?,
    private val strictDecode: Boolean = false,
) : AutoCloseable {
    private var core: MVPartSession? = null
    private var reloads = 0
    private var lastView = ""
    private val lastJson = HashMap<String, String>()
    private val decoders = HashMap<String, MatchWireDecoder>()
    private var env = ""

    fun env(json: String) {
        if (json == env) return
        env = json
        core?.setConfig("env", json)
        lastView = ""
    }

    fun redraw(view: String, parts: List<String>): Map<String, MatchScreen?> {
        if (view == lastView && core?.fellBack != true) return emptyMap()
        if (core == null || core?.fellBack == true) {
            if (reloads >= 3) return emptyMap()
            reloads++
            core?.close()
            core = loadCore()?.also { if (env.isNotEmpty()) it.setConfig("env", env) }
        }
        val jsx = core ?: return emptyMap()
        if (!jsx.update(view) || jsx.fellBack) return emptyMap()
        val shown = runCatching {
            Json.parseToJsonElement(view).jsonObject["parts"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty().toSet()
        }.getOrDefault(emptySet())
        val changes = HashMap<String, MatchScreen?>()
        for (part in parts) {
            if (part !in shown) {
                if (lastJson.remove(part) != null) changes[part] = null
                continue
            }
            val json = jsx.screenJson(part)
            if (jsx.fellBack) {
                lastView = ""
                return changes
            }
            if (lastJson[part] == json) continue
            val screen = runCatching { decoders.getOrPut(part) { MatchWireDecoder() }.decode(json) }
                .onFailure { if (strictDecode) throw it }
                .getOrNull() ?: continue
            lastJson[part] = json
            changes[part] = screen
        }
        lastView = view
        return changes
    }

    override fun close() {
        core?.close()
        core = null
    }
}
