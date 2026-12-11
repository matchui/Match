package match.views

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Window
import android.widget.Toast
import match.MatchScreen
import match.MatchSubject
import match.MatchVerbs
import match.MatchWireDecoder
import org.json.JSONArray

// Any screen's part as a native bottom sheet, with no controller of the app's own: the bundle draws
// the whole sheet (its `<Screen title onBack>` is the sheet's title and its back/cancel) and does its
// work through verbs, answered with `request()`. The app installs this once with how to open a
// screen's core and the look; bundles then open sheets with `sheet.open` and close the one they are
// in with `sheet.close`, so a new sheet ships as a bundle alone. The twin of MatchUIKit's MUSheets.

/** A screen's core as the engine drives it (the app's JS core, its env already set). */
interface MVCore {
    fun setConfig(key: String, json: String): Boolean
    fun update(factsJson: String): Boolean
    fun tap(action: String, arg: String): Boolean
    fun event(json: String): Boolean
    fun screenJson(part: String): String
    fun commandsJson(): String
    fun close()
}

/**
 * A screen's [part] from its core, untyped: facts as JSON, app-wide verbs (with their answers fed back
 * as events) and the `toast` host command performed here. The screen's own commands go nowhere: a
 * screen drawn this way works through verbs only.
 */
class MVScreenSource(
    private val context: Context,
    val screenId: String,
    private val part: String,
    private val factsJson: String,
    private val subject: MatchSubject?,
    private val makeCore: () -> MVCore,
    private val toastText: (key: String, literal: String) -> String,
) : MVPageSource {
    private var core: MVCore? = null
    private var show: ((MatchScreen) -> Unit)? = null
    private val decoder = MatchWireDecoder()
    private val main = Handler(Looper.getMainLooper())
    private var lastJson = ""
    private var stopData: (() -> Unit)? = null

    override fun start(show: (MatchScreen) -> Unit) {
        this.show = show
        val c = makeCore()
        core = c
        c.setConfig("host", MatchVerbs.hostConfigJson(subject))
        c.update(factsJson)
        // Stored data changed: the core takes its bindings again on an update.
        stopData = match.MatchData.addListener { core?.update(factsJson); publish() }
        publish()
    }

    override fun stop() { stopData?.invoke(); stopData = null; core?.close(); core = null; show = null }

    override fun tap(action: String, arg: String) {
        val c = core ?: return
        val handled = c.tap(action, arg)
        drain()
        if (handled) publish()
    }

    /** An event for the bundle (`useEvent`, a request's answer); then what it queued, and a redraw. */
    fun event(json: String) {
        val c = core ?: return
        if (!c.event(json)) return
        drain()
        publish()
    }

    private fun drain() {
        val c = core ?: return
        val cmds = c.commandsJson()
        if (cmds.isEmpty() || cmds == "[]") return
        MatchVerbs.perform(context, cmds, screenId, subject) { reply -> main.post { event(reply) } }
        val arr = runCatching { JSONArray(cmds) }.getOrNull() ?: return
        for (i in 0 until arr.length()) {
            val d = arr.optJSONObject(i) ?: continue
            if (d.optString("c") != "toast") continue
            val msg = toastText(d.optString("k"), d.optString("v"))
            if (msg.isNotEmpty()) Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
        }
    }

    private fun publish() {
        val c = core ?: return
        val s = show ?: return
        val json = runCatching { c.screenJson(part) }.getOrDefault("")
        if (json.isEmpty() || json == lastJson) return
        lastJson = json
        runCatching { decoder.decode(json) }.onSuccess(s).onFailure { Log.w("Match", "$screenId/$part: screen did not decode", it) }
    }
}

object MatchSheets {
    // MatchPages opens its pages with the same core, look and activity.
    internal var makeCore: ((Context, String) -> MVCore)? = null
        private set
    internal var theme: (Context) -> MVTheme = { error("MatchSheets not installed") }
        private set
    private var prepareWindow: (Window) -> Unit = {}
    internal var activity: () -> Activity? = { null }
        private set
    internal var toastText: (String, String) -> String = { _, v -> v }
        private set
    /** The sheets open now, newest last, with the screen each draws. */
    private val open = ArrayList<Pair<String, MVSheetDialog>>()

    /** Lets bundles open sheets (`sheet.open`, `sheet.close` join the host's caps). */
    fun install(
        makeCore: (Context, String) -> MVCore,
        theme: (Context) -> MVTheme,
        activity: () -> Activity?,
        prepareWindow: (Window) -> Unit = {},
        toastText: (key: String, literal: String) -> String = { _, v -> v },
    ) {
        this.makeCore = makeCore
        this.theme = theme
        this.activity = activity
        this.prepareWindow = prepareWindow
        this.toastText = toastText
        MatchVerbs.register("sheet.open") { call ->
            // `screen` (default: the caller's), `part`, `facts` (JSON), and the subject:
            // `kind` + `id` (+ any other field), else the caller's.
            val screen = call.str("screen").ifEmpty { call.screenId }
            val kind = call.str("kind")
            val id = call.str("id")
            val reserved = setOf("screen", "part", "detents", "facts", "kind", "id")
            val subject = if (kind.isNotEmpty() && id.isNotEmpty()) {
                MatchSubject(kind, id, call.fields.filterKeys { it !in reserved })
            } else call.subject
            present(screen, call.str("part"), call.str("facts").ifEmpty { "{}" }, subject)
        }
        MatchVerbs.register("sheet.close") { call ->
            // Closes the newest sheet drawing the calling screen; `key` / `text`: a toast after.
            val i = open.indexOfLast { it.first == call.screenId }
            if (i < 0) return@register
            open[i].second.dismiss()
            val msg = this.toastText(call.str("key"), call.str("text"))
            if (msg.isNotEmpty()) Toast.makeText(call.context.applicationContext, msg, Toast.LENGTH_LONG).show()
        }
    }

    /** Opens [screen]'s [part] as a bottom sheet over the app's current activity. Returns its close. */
    fun present(screen: String, part: String = "", factsJson: String = "{}", subject: MatchSubject? = null, onDismiss: () -> Unit = {}): () -> Unit {
        val make = makeCore ?: return {}
        val a = activity() ?: return {}
        val source = MVScreenSource(a, screen, part, factsJson, subject, { make(a, screen) }, toastText)
        lateinit var entry: Pair<String, MVSheetDialog>
        val dialog = MVSheetDialog(
            a,
            theme(a),
            source,
            onPrepareWindow = prepareWindow,
            onDismiss = { open.remove(entry); onDismiss() },
        )
        entry = screen to dialog
        open += entry
        dialog.show()
        return { dialog.dismiss() }
    }
}
