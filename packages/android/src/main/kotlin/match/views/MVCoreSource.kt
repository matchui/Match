package match.views

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Toast
import match.MatchScreen
import match.MatchSlot
import match.MatchSubject
import match.MatchVerbs
import match.MatchWireDecoder

/** Minimal session contract a Match JS or Rust core implements for [MVCoreSource]. */
interface MVCoreSession {
    fun setConfig(key: String, json: String): Boolean
    fun update(factsJson: String)
    fun screenJson(part: String): String
    fun tap(action: String, arg: String): Boolean
    fun event(json: String): Boolean
    fun commandsJson(): String
    fun close()
    /** The bundle's code, for a replay ([match.MatchReplay]); null for a core that has none, which is then not recorded. */
    val source: String? get() = null
}

/** [core] with what is done to it on tape, when the app records. */
private fun recorded(id: String, core: MVCoreSession): MVCoreSession {
    val tape = match.MatchReplay.tape(id, core.source) ?: return core
    return object : MVCoreSession by core {
        override fun setConfig(key: String, json: String) = tape.step("config", key, json) { core.setConfig(key, json) }
        override fun update(factsJson: String) = tape.step("facts", factsJson) { core.update(factsJson) }
        override fun screenJson(part: String) = tape.draw(part) { core.screenJson(part) }
        override fun tap(action: String, arg: String) = tape.step("tap", action, arg) { core.tap(action, arg) }
        override fun event(json: String) = tape.step("event", json) { core.event(json) }
        override fun close() { tape.end(); core.close() }
    }
}

/**
 * Generic Android Views screen driver (the Android twin of iOS `MUScreenDriver`): owns the core
 * lifecycle, config memoization, `env`/`host` configs, command draining (`MatchVerbs`, toasts,
 * `clear_error`), JSON deduplication, and `event()` replies.
 */
open class MVCoreSource(
    protected val context: Context,
    private val screenId: String,
    initialFactsJson: String = "{}",
    part: String = "",
    private val envJson: (Context) -> String = { MVTheme.Env.json(it) },
    private val toastText: (String, String) -> String = { k, v -> v.ifEmpty { k } },
    private val makeCore: () -> MVCoreSession,
    private val onCommandsJson: (String) -> Unit = {},
    private val interceptTap: (String, String) -> Boolean = { _, _ -> false },
    private val onClearError: () -> Unit = {},
    private val slots: (MatchSlot, View?) -> View? = { _, _ -> null },
    private val drainOnPublish: Boolean = false,
) : MVPageSource {
    private var core: MVCoreSession? = null
    private val decoder = MatchWireDecoder()
    private var show: ((MatchScreen) -> Unit)? = null
    private val sentConfig = HashMap<String, String>()
    private val rawConfig = HashMap<String, String>()
    private var configEntries: List<Pair<String, String>> = emptyList()
    private var lastJson = ""
    private val main = Handler(Looper.getMainLooper())

    var factsJson: String = initialFactsJson
        set(v) { if (v != field) { field = v; publish() } }

    var part: String = part
        set(v) { if (v != field) { field = v; lastJson = ""; publish() } }

    var subject: MatchSubject? = null
        set(v) { field = v; core?.setConfig("host", MatchVerbs.hostConfigJson(v)); publish() }

    fun setConfig(key: String, json: String) {
        rawConfig[key] = json
        if (sendRaw(key, json)) publish()
    }

    fun setConfigEntries(entries: List<Pair<String, String>>) {
        configEntries = entries
        sendConfigEntries()
        publish()
    }

    private fun sendRaw(key: String, json: String): Boolean {
        val c = core ?: return false
        if ((sentConfig[key] ?: "null") == json || !c.setConfig(key, json)) return false
        sentConfig[key] = json
        return true
    }

    private fun sendConfigEntries() {
        val c = core ?: return
        for ((key, json) in configEntries) {
            if (key in rawConfig) continue
            if ((sentConfig[key] ?: "null") != json && c.setConfig(key, json)) sentConfig[key] = json
        }
    }

    override fun start(show: (MatchScreen) -> Unit) {
        this.show = show
        val c = recorded(screenId, makeCore())
        core = c
        sentConfig.clear()
        lastJson = ""
        c.setConfig("env", envJson(context))
        c.setConfig("host", MatchVerbs.hostConfigJson(subject))
        sendConfigEntries()
        rawConfig.forEach { (k, v) -> sendRaw(k, v) }
        publish()
    }

    override fun stop() {
        match.MatchDevLiveReload.forgetActiveScreen(screenId, part)
        core?.close()
        core = null
        show = null
    }

    override fun slot(s: MatchSlot, old: View?): View? = slots(s, old)

    private fun dispatchCommands(commands: String) {
        if (commands.isEmpty()) return
        MatchVerbs.perform(context, commands, screenId, subject) { reply -> main.post { event(reply) } }
        val arr = runCatching { org.json.JSONArray(commands) }.getOrNull()
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                when (o.optString("c")) {
                    "toast" -> Toast.makeText(context, toastText(o.optString("k"), o.optString("v")), Toast.LENGTH_SHORT).show()
                    "clear_error" -> onClearError()
                }
            }
        }
        onCommandsJson(commands)
    }

    fun publish() {
        val c = core ?: return
        val s = show ?: return
        c.update(factsJson)
        if (drainOnPublish) dispatchCommands(c.commandsJson())
        val json = runCatching { c.screenJson(part) }.getOrDefault("")
        if (json.isEmpty() || json == lastJson) return
        match.MatchDevLiveReload.recordActiveScreen(screenId, part, factsJson, json.length)
        lastJson = json
        runCatching { decoder.decode(json) }.onSuccess(s)
    }

    fun event(json: String) {
        val c = core ?: return
        if (!c.event(json)) return
        dispatchCommands(c.commandsJson())
        publish()
    }

    override fun tap(action: String, arg: String) {
        if (interceptTap(action, arg)) return
        val c = core ?: return
        val handled = c.tap(action, arg)
        dispatchCommands(c.commandsJson())
        if (handled) publish()
    }
}
