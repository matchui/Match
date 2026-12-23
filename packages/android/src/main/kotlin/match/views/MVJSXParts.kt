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
    fun tap(action: String, arg: String): Boolean = false
    fun event(json: String): Boolean = false
    fun commandsJson(): String = "[]"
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
    private val configs = mutableMapOf<String, String>()
    private val screens = mutableMapOf<String, MatchScreen>()

    fun env(json: String) = config("env", json)

    fun config(key: String, json: String) {
        if (configs[key] == json) return
        configs[key] = json
        core?.setConfig(key, json)
        lastView = ""
    }

    fun tap(action: String, arg: String): Boolean {
        val jsx = core ?: return false
        val handled = jsx.tap(action, arg)
        if (handled) lastView = ""
        return handled && !jsx.fellBack
    }

    /** Hands the bundle an event (a request's answer). True: it took it; draw again. */
    fun event(json: String): Boolean {
        val jsx = core ?: return false
        val handled = jsx.event(json)
        if (handled) lastView = ""
        return handled && !jsx.fellBack
    }

    /** What the bundle queued since the last call, for `MatchVerbs.perform` after a tap or an event. */
    fun commandsJson(): String = core?.commandsJson() ?: "[]"

    /** The stored data changed: the core is updated again on the next draw, also with the same view. */
    fun invalidate() { lastView = "" }

    private fun update(view: String): MVPartSession? {
        if (core == null || core?.fellBack == true) {
            if (reloads >= 4) return null
            reloads++
            core?.close()
            core = loadCore()?.also { next -> configs.forEach { (k, v) -> next.setConfig(k, v) } }
            lastView = ""
        }
        val jsx = core ?: return null
        if (view != lastView && (!jsx.update(view) || jsx.fellBack)) return null
        lastView = view
        return jsx
    }

    /** A host-selected part. A fault keeps its last good tree while a lower bundle tier loads. */
    fun screen(view: String, part: String = ""): MatchScreen? {
        val jsx = update(view) ?: return screens[part]
        val json = jsx.screenJson(part)
        if (!jsx.fellBack && json.isNotEmpty() && json != "null" && lastJson[part] != json) {
            runCatching { decoders.getOrPut(part) { MatchWireDecoder() }.decode(json) }
                .onFailure { if (strictDecode) throw it }
                .onSuccess { screens[part] = it; lastJson[part] = json }
        }
        return screens[part]
    }

    /** A core-selected set of parts. Omitted parts are removed from the host. */
    fun redraw(view: String, parts: List<String>): Map<String, MatchScreen?> {
        if (view == lastView && core?.fellBack != true) return emptyMap()
        val jsx = update(view) ?: return emptyMap()
        val shown = runCatching {
            Json.parseToJsonElement(view).jsonObject["parts"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty().toSet()
        }.getOrDefault(emptySet())
        val changes = HashMap<String, MatchScreen?>()
        for (part in parts) {
            if (part !in shown) {
                if (lastJson.remove(part) != null) { screens.remove(part); changes[part] = null }
                continue
            }
            val before = lastJson[part]
            val tree = screen(view, part)
            if (jsx.fellBack) break
            if (before != lastJson[part]) changes[part] = tree
        }
        return changes
    }

    override fun close() {
        core?.close()
        core = null
    }
}


/** Present a part kept current by an existing session without starting a second core. */
class MVLivePage(initial: MatchScreen, private val onTap: (String, String) -> Unit) : MVPageSource {
    private var render: ((MatchScreen) -> Unit)? = null
    var screen: MatchScreen = initial
        set(value) {
            if (value === field) return
            field = value
            render?.invoke(value)
        }
    override fun start(show: (MatchScreen) -> Unit) { render = show; show(screen) }
    override fun tap(action: String, arg: String) = onTap(action, arg)
    override fun stop() { render = null }
}
