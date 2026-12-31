package match.views

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.widget.FrameLayout
import match.MatchBundleMeta
import match.MatchData
import match.MatchDataBinding
import match.MatchDevLiveReload
import match.MatchMonitor
import match.MatchSession
import match.MatchSubject
import match.MatchVerbs
import match.MatchWireDecoder
import org.json.JSONArray
import org.json.JSONObject

/**
 * A bundle on show: its session, its screen in an [MVScreenHost], its timers, the phone's environment (`useEnv()`), the
 * app-wide verbs with their answers (`hostCall`, `request`) and its own commands.
 *
 *     val view = MVBundleView(context, "home", MatchQuickJs.open(context, "home")!!) { name, fields -> … }
 *     view.give(factsJson)   // shows it; again whenever they change ("{}" for a screen without any)
 *     view.close()           // when it goes
 *
 * Colours come from the bundle (`createMatchBundle({ theme })`) unless the app gives a [look].
 */
@SuppressLint("ViewConstructor")
class MVBundleView(
    context: Context,
    private val id: String,
    session: MatchSession,
    private val subject: MatchSubject? = null,
    look: ((dark: Boolean) -> MVTheme)? = null,
    /** A command of the screen's own (`emitCommand('play', {…})`): its name and all its fields. */
    private val onCommand: (name: String, fields: JSONObject) -> Unit,
) : FrameLayout(context) {
    private val session = match.MatchReplay.recorded(id, session)
    /** The stored rows the bundle shows (its `data`). An engine that keeps no source hands them over by itself. */
    private val data = MatchDataBinding(session.source?.let { MatchBundleMeta.read(it).data }.orEmpty())
    private var stopData: (() -> Unit)? = null
    private val decoder = MatchWireDecoder()
    private val colors = session.themeJson?.let { runCatching { JSONObject(it) }.getOrNull() }
    private var facts = ""
    private var last = ""
    private var wait = 0.0
    private var closed = false

    /**
     * The bundle threw, or ran out of time: this view is closed, and stays as it was last drawn. For a pushed bundle,
     * call `MatchBundleStore.quarantineCached(id)` (or `MatchPatchStore.clear`) and show a new view, which then gets the
     * copy compiled into the app. Unset, the error is thrown, and a pushed bundle that fails stops the app every time.
     */
    var onFault: ((Throwable) -> Unit)? = null

    private inline fun guarded(run: () -> Unit) {
        try {
            run()
        } catch (e: Exception) {
            val report = onFault ?: throw e
            if (closed) return
            android.util.Log.w("Match", "$id stopped", e)
            MatchMonitor.report("screen", e.toString(), id)
            close()
            report(e)
            return
        }
        // Outside the guard: what the app does with a command is not the bundle's fault.
        val all = asked ?: return
        asked = null
        perform(all)
    }
    /** The commands of the last [settle], not carried out yet. */
    private var asked: String? = null
    /** Facts were given: a screen may not draw without them. */
    private var shown = false
    private val timer = Runnable { if (!closed) guarded { session.advance(wait); settle() } }

    val host = MVScreenHost(context, look ?: { MVTheme.bundle(colors, it) }, ::tap).also(::addView)

    /** The language the screen is told (`useEnv().locale`). */
    var locale: String = "en"
        set(v) { if (field != v) { field = v; if (!closed) guarded { env(); if (shown) settle() } } }

    init {
        val about = MatchVerbs.hostConfigJson(subject)
        data.noteHost(about)
        session.config("host", about)
        env()
        // After every write to the store, also this screen's own.
        if (!data.isEmpty) stopData = MatchData.addListener { if (!closed && shown) guarded { rows(); settle() } }
    }

    /** Hands over the stored rows, if the store changed since. */
    private fun rows() {
        val json = data.pending() ?: return
        session.config("data", json)
        data.sent(json)
    }

    /** How much of this view the keyboard covers, in dp. */
    private var keyboard = 0

    private fun env() = session.config("env", MVTheme.Env.json(context, locale = locale, keyboard = keyboard))

    override fun onApplyWindowInsets(insets: android.view.WindowInsets): android.view.WindowInsets {
        val all = androidx.core.view.WindowInsetsCompat.toWindowInsetsCompat(insets, this)
        val now = (all.getInsets(androidx.core.view.WindowInsetsCompat.Type.ime()).bottom / resources.displayMetrics.density).toInt()
        // after this pass: a screen drawn from inside it would ask for a layout that is already under way
        if (now != keyboard) { keyboard = now; post { if (!closed) guarded { env(); if (shown) settle() } } }
        return super.onApplyWindowInsets(insets)
    }

    fun give(factsJson: String) {
        if (closed || factsJson == facts) return
        facts = factsJson
        guarded {
            rows()
            session.update(factsJson)
            shown = true
            settle()
        }
    }

    private fun tap(action: String, arg: String) {
        if (closed) return
        guarded {
            session.tap(action, arg)
            settle()
        }
    }

    /** A domain event for the screen (`useEvent`). */
    fun event(json: String) { if (!closed) guarded { if (session.event(json)) settle() } }

    /** Shows what changed, and keeps what the screen asked for: [guarded] has it done; an answer comes back through [event]. */
    private fun settle() {
        if (closed) return
        val json = session.screenJson()
        if (json != last) {
            last = json
            host.set(decoder.decode(json))
            if (isShown) seen()
        }
        removeCallbacks(timer)
        wait = session.nextTimerMs()
        if (wait >= 0) postDelayed(timer, wait.toLong().coerceAtLeast(16))
        val all = session.commandsJson()
        if (all != "[]") asked = all
    }

    /** This is the screen on show, for reports about it. */
    private fun seen() {
        MatchMonitor.screen = id
        MatchDevLiveReload.recordActiveScreen(id, "", facts, last.length)
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isVisible && !closed) seen() else MatchDevLiveReload.forgetActiveScreen(id, "")
    }

    private fun perform(all: String) {
        MatchVerbs.perform(context, all, id, subject) { reply -> post { event(reply) } }
        val list = JSONArray(all)
        for (i in 0 until list.length()) {
            val c = list.optJSONObject(i) ?: continue
            val name = c.optString("c")
            if (name.isNotEmpty() && '.' !in name) onCommand(name, c)
        }
    }

    fun scrollTo(id: String, animated: Boolean = true) = host.scrollTo(id, animated)
    fun back(): Boolean = host.back()

    override fun onConfigurationChanged(c: Configuration?) {
        super.onConfigurationChanged(c)
        if (!closed) guarded { env(); last = ""; if (shown) settle() }
    }

    fun close() {
        if (closed) return
        closed = true
        MatchDevLiveReload.forgetActiveScreen(id, "")
        stopData?.invoke()
        removeCallbacks(timer)
        host.dismiss()
        session.close()
    }
}

/** The standard look in a bundle's colours ([MVTheme.material] where it names none). */
fun MVTheme.Companion.bundle(theme: JSONObject?, dark: Boolean): MVTheme {
    val o = theme?.optJSONObject(if (dark) "dark" else "light") ?: theme?.optJSONObject("light")
    return bundle(o?.let { t -> t.keys().asSequence().associateWith(t::optString) }.orEmpty(), dark)
}

/** As above, from the scheme's colours by tone name. */
fun MVTheme.Companion.bundle(colors: Map<String, String>, dark: Boolean): MVTheme {
    val out = MVTheme.material(dark)
    val c = HashMap<String, Int>()
    for ((name, hex) in colors) MV.color(out, hex)?.let { c[name] = it }
    if (c.isEmpty()) return out
    val icon = out.icon
    for ((name, from) in listOf("bg" to "background", "primary" to "ink", "secondary" to "dim", "tertiary" to "dim")) c[from]?.let { c.putIfAbsent(name, it) }
    out.tones = out.tones + c
    c["ink"]?.let { out.fills = out.fills + ("ink" to (it to (c["background"] ?: out.tones.getValue("background")))) }
    for (name in listOf("green", "red", "orange", "amber", "blue", "violet", "slate")) c[name]?.let { out.fills = out.fills + (name to (it to android.graphics.Color.WHITE)) }
    out.applyStandardLooks()
    for (name in listOf("primary", "glass-prominent", "glass", "outline", "cancel")) out.buttonLooks[name]?.fillsWidth = false
    out.textStyles = emptyMap()
    out.icon = icon
    out.surfaces = out.surfaces + ("sheet" to (c["sheet"] ?: out.tones.getValue("background")))
    c["tint"]?.let(out::wearTint)
    out.colorCache.clear(); out.gradientCache.clear()
    return out
}
