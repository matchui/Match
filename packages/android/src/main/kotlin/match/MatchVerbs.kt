package match

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import org.json.JSONArray
import kotlinx.coroutines.launch
import org.json.JSONObject

// App-wide verbs: commands any screen may queue that the app performs itself, for every
// screen, with no per-screen native code. A verb's name always has a dot (`link.open`,
// `gpx.share`), so it never collides with a screen's own commands. The host tells each
// bundle which verbs it performs and what the screen shows (config `host`), so a bundle
// pushed over the air shows a control only when the app it lands in can act on it.
// The Kotlin twin of MatchUIKit's MUVerbs.swift.

/** What a screen is showing (`{kind: "trail", id: "…"}`), sent to its bundle and handed to every
 *  verb the screen queues. [obj] is the app's own model, never serialized. */
class MatchSubject(
    val kind: String,
    val id: String,
    val fields: Map<String, String> = emptyMap(),
    val obj: Any? = null,
) {
    fun wire(): JSONObject = JSONObject().apply {
        for ((k, v) in fields) put(k, v)
        put("kind", kind)
        put("id", id)
    }
}

/** One verb call: its fields (every value a string), the screen's subject and a context to start from.
 *  A call made with `request()` in the bundle waits for its answer: [resolve] or [reject] it. */
class MatchVerbCall(
    val verb: String,
    val fields: Map<String, String>,
    val subject: MatchSubject?,
    val screenId: String,
    val context: Context,
    /** The request's id (`_rid`) and where its answer goes (the screen's core); null for a plain call. */
    private val rid: String? = null,
    private val answer: ((String) -> Unit)? = null,
) {
    fun str(key: String): String = fields[key].orEmpty()

    /** Whether the bundle waits for an answer (`request(verb)`). */
    val wantsAnswer: Boolean get() = rid != null && answer != null

    /** Answers the bundle's `request()`: its promise resolves with [data] (a JSON value). */
    fun resolve(data: Any? = true) = send(true, data, null)

    /** Answers the bundle's `request()` with a failure: its promise rejects with [message]. */
    fun reject(message: String) = send(false, null, message)

    private fun send(ok: Boolean, data: Any?, error: String?) {
        val id = rid ?: return
        val to = answer ?: return
        val d = JSONObject().put("e", "@reply").put("id", id).put("ok", ok)
        if (data != null) d.put("data", data)
        if (error != null) d.put("error", error)
        to(d.toString())
    }
}

object MatchVerbs {
    /** The host contract's version, sent as `host.v` (1: verbs + subject). */
    const val VERSION = 1

    private val handlers = LinkedHashMap<String, (MatchVerbCall) -> Unit>()
    /** Verbs that answer a `request()` themselves; any other verb is answered `true` once it ran. */
    private val answering = HashSet<String>()
    private val scope = kotlinx.coroutines.MainScope()

    /** Adds or replaces a verb. Its name must have a dot. */
    fun register(verb: String, handler: (MatchVerbCall) -> Unit) {
        require('.' in verb) { "a verb's name has a dot: $verb" }
        handlers[verb] = handler
        answering.remove(verb)
    }

    /** Adds a verb whose result goes back to the bundle: what [handler] returns resolves the
     *  bundle's `request(verb)`, what it throws rejects it (a plain `hostCall` ignores both). */
    fun registerRequest(verb: String, handler: suspend (MatchVerbCall) -> Any?) {
        register(verb) { call ->
            scope.launch {
                runCatching { handler(call) }
                    .onSuccess { call.resolve(it ?: JSONObject.NULL) }
                    .onFailure { call.reject(it.message ?: it.toString()) }
            }
        }
        answering += verb
    }

    /** The verbs this app performs: what bundles see as `caps`, so the list is always the truth. */
    val verbs: List<String> get() = handlers.keys.sorted()

    /** What this engine draws beyond the first wire, sent as `host.ui`: bundles gate newer props on it
     *  (`canDraw`) and keep an older path for engines that lack them. */
    val engineFeatures = listOf("canvas", "chart.bands", "chart.scrub", "chart.segments", "gesture.live", "text.links")

    /** The `host` config for a screen showing [subject]. */
    fun hostConfigJson(subject: MatchSubject?): String = JSONObject().apply {
        put("v", VERSION)
        put("caps", JSONArray(verbs))
        put("ui", JSONArray(engineFeatures))
        val data = MatchData.versions
        if (data.isNotEmpty()) put("data", JSONObject(data as Map<*, *>))
        if (subject != null) put("subject", subject.wire())
    }.toString()

    /** Performs the verbs among a screen's queued commands; the rest are the screen's own.
     *  [answer] takes a request's reply (an `@reply` event for the screen's core). */
    fun perform(context: Context, commandsJson: String, screenId: String, subject: MatchSubject?, answer: ((String) -> Unit)? = null) {
        val arr = runCatching { JSONArray(commandsJson) }.getOrNull() ?: return
        for (i in 0 until arr.length()) {
            val d = arr.optJSONObject(i) ?: continue
            val verb = d.optString("c")
            if ('.' !in verb) continue
            val fields = HashMap<String, String>()
            for (k in d.keys()) if (k != "c" && k != "_rid") fields[k] = d.optString(k)
            val call = MatchVerbCall(verb, fields, subject, screenId, context, d.optString("_rid").ifEmpty { null }, answer)
            val handler = handlers[verb]
            if (handler == null) {
                Log.w("Match", "$screenId queued verb $verb, which this app does not perform")
                call.reject("unsupported: $verb")
                continue
            }
            runCatching { handler(call) }.onFailure {
                Log.w("Match", "verb $verb failed", it)
                call.reject(it.message ?: "failed")
                continue
            }
            if (verb !in answering) call.resolve(true)
        }
    }

    /** Performs one verb (a button's `href` / `share` comes here too). */
    fun call(context: Context, verb: String, fields: Map<String, String>, screenId: String = "", subject: MatchSubject? = null) {
        val handler = handlers[verb]
        if (handler == null) {
            Log.w("Match", "$screenId queued verb $verb, which this app does not perform")
            return
        }
        runCatching { handler(MatchVerbCall(verb, fields, subject, screenId, context)) }
            .onFailure { Log.w("Match", "verb $verb failed", it) }
    }

    /** Opens [url] with the system (http, https and mail only). */
    fun openExternal(context: Context, url: String) {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        if (uri.scheme?.lowercase() !in setOf("http", "https", "mailto")) return
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** The system share sheet with [intent] (an ACTION_SEND). */
    fun presentShare(context: Context, intent: Intent, title: String? = null) {
        runCatching {
            context.startActivity(Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    init {
        register("link.open") { openExternal(it.context, it.str("url")) }
        // The dialler with the number in it; the person makes the call.
        register("phone.dial") { call ->
            val raw = call.str("number")
            val number = (if (raw.startsWith("+")) "+" else "") + raw.filter { it in '0'..'9' }
            if (number.any { it.isDigit() }) {
                val intent = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                runCatching { call.context.startActivity(intent) }.onFailure {
                    // A device that cannot call still shows whom to call.
                    Handler(Looper.getMainLooper()).post { Toast.makeText(call.context, raw, Toast.LENGTH_LONG).show() }
                }
            }
        }
        register("share.sheet") { call ->
            val text = listOf(call.str("text"), call.str("url")).filter { it.isNotEmpty() }.joinToString("\n")
            if (text.isNotEmpty()) {
                presentShare(call.context, Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text))
            }
        }
        register("clipboard.write") { call ->
            val cm = call.context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("", call.str("text")))
        }
        register("toast.show") { call ->
            val text = call.str("text")
            if (text.isNotEmpty()) {
                Handler(Looper.getMainLooper()).post {
                    Toast.makeText(call.context, text, Toast.LENGTH_SHORT).show()
                }
            }
        }
        register("settings.open") { call ->
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", call.context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { call.context.startActivity(intent) }
        }
        register("haptic.play") { call ->
            val v = call.context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return@register
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val effect = when (call.str("style")) {
                    "heavy", "error", "warning" -> VibrationEffect.EFFECT_HEAVY_CLICK
                    "success" -> VibrationEffect.EFFECT_DOUBLE_CLICK
                    "selection", "light" -> VibrationEffect.EFFECT_TICK
                    else -> VibrationEffect.EFFECT_CLICK
                }
                v.vibrate(VibrationEffect.createPredefined(effect))
            }
        }
    }
}
