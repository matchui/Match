package match

import android.content.Context
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * The patch tier for Match JSX hotfixes (delivered, for example, in an AppDevFeedback reply).
 *
 * Sits in front of [MatchBundleStore]'s OTA cache and compiled-in assets,
 * keeping patches completely out of `match-bundles/` so OTA SHA bookkeeping
 * stays intact. A patch is all-or-nothing, one at a time, and expires on app
 * update, OTA supersede (matching SHA-256), runtime fault, or after 14 days.
 *
 * The app sets [validator] (smoke-boot a bundle in its runtime) once at launch, and says whose bundles it takes:
 * [MatchTrust]. With keys, each entry of a patch's manifest carries `sigs` (`match sign --manifest`).
 */
object MatchPatchStore {
    /** Checks a bundle before it is used: `(code, expectedScreenId) -> ok`. Unset, nothing validates. */
    @Volatile var validator: (code: String, expectedId: String) -> Boolean = { _, _ -> false }
    @Volatile var supportedSchemaVersion: Int = 1

    /**
     * The stamp (MatchBundleStore.builtStamp) of the copy the app would show without a patch: its OTA cache, else
     * the one compiled in. A patch older than that is behind the app and is dropped. Unset, nothing is compared.
     */
    @Volatile var shippedStamp: (id: String) -> Long = { 0L }

    private const val PREFS = "match.patch"
    private const val KEY_ID = "id"
    private const val KEY_SCREENS = "screens"
    private const val KEY_BUILD = "build"
    private const val KEY_AT = "at"
    private const val MAX_AGE_MS = 14L * 86_400_000L
    private fun shaKey(id: String) = "sha.$id"

    val changed = MutableStateFlow(0)

    private fun dir(context: Context) = File(context.applicationContext.filesDir, "match-patch")
    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun safeId(id: String): String? {
        val safe = id.filter { it.isLetterOrDigit() || it == '-' || it == '_' }
        return safe.takeIf { it.isNotEmpty() }
    }

    @Suppress("DEPRECATION")
    private fun appBuildCode(context: Context): Long {
        val info = context.applicationContext.packageManager.getPackageInfo(context.applicationContext.packageName, 0)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
    }

    private fun isLive(context: Context): Boolean {
        val p = prefs(context)
        if (p.getString(KEY_ID, null) == null) return false
        val build = appBuildCode(context)
        val fresh = System.currentTimeMillis() - p.getLong(KEY_AT, 0L) < MAX_AGE_MS
        if (p.getLong(KEY_BUILD, -1L) != build || !fresh) {
            clear(context)
            return false
        }
        return true
    }

    fun source(context: Context, id: String): String? {
        MatchDevLiveReload.source(id)?.let { return it }
        if (!isLive(context)) return null
        val screens = prefs(context).getStringSet(KEY_SCREENS, emptySet()) ?: emptySet()
        if (id !in screens) return null
        val safe = safeId(id) ?: return null
        val text = runCatching {
            File(dir(context), "$safe.js").takeIf { it.exists() }?.readText()?.takeIf { it.isNotEmpty() }
        }.getOrNull() ?: return null
        // the app now ships (or OTA brought) a build of this screen made after the patch was
        if (shippedStamp(id) > MatchBundleStore.builtStamp(text)) {
            clear(context)
            return null
        }
        return text
    }

    /** Installs a patch: [manifest] is a match-bundles manifest (JSON), [bundles] the screens' code by id. */
    fun apply(context: Context, patchId: String, manifest: String, bundles: Map<String, ByteArray>): Boolean {
        if (bundles.isEmpty()) return false
        val manifestBundles = runCatching { JSONObject(manifest).getJSONArray("bundles") }.getOrNull() ?: return false
        val shas = HashMap<String, String>()
        val sigs = HashMap<String, List<String>>()
        for (i in 0 until manifestBundles.length()) {
            val item = manifestBundles.optJSONObject(i) ?: return false
            if (item.optInt("minSchema", 1) > supportedSchemaVersion) return false
            val id = item.optString("id", "")
            val sha = item.optString("sha256", "")
            if (id.isNotEmpty() && sha.isNotEmpty()) shas[id] = sha
            item.optJSONArray("sigs")?.let { a -> sigs[id] = (0 until a.length()).map { a.optString(it) } }
        }

        val codes = LinkedHashMap<String, String>()
        for ((id, bytes) in bundles) {
            if (safeId(id) != id) return false
            val sha = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            if (!MatchTrust.accepts(id, sha, sigs[id].orEmpty())) {
                runCatching { android.util.Log.w("Match", "patch $patchId refused: $id is not signed by a key this app trusts") }
                return false
            }
            val code = bytes.toString(Charsets.UTF_8)
            if (!validator(code, id)) return false
            codes[id] = code
        }

        val app = context.applicationContext
        val tmp = File(app.filesDir, "match-patch.tmp")
        val target = dir(app)
        val written = runCatching {
            tmp.deleteRecursively()
            tmp.mkdirs()
            codes.forEach { (id, code) -> File(tmp, "$id.js").writeText(code, Charsets.UTF_8) }
            target.deleteRecursively()
            if (!tmp.renameTo(target)) {
                tmp.copyRecursively(target, overwrite = true)
                tmp.deleteRecursively()
            }
            true
        }.getOrDefault(false)
        if (!written) {
            tmp.deleteRecursively()
            return false
        }

        val editor = prefs(app).edit().clear()
            .putString(KEY_ID, patchId)
            .putStringSet(KEY_SCREENS, codes.keys.toSet())
            .putLong(KEY_BUILD, appBuildCode(app))
            .putLong(KEY_AT, System.currentTimeMillis())
        for (id in codes.keys) {
            shas[id]?.let { editor.putString(shaKey(id), it) }
        }
        editor.apply()
        changed.value++
        return true
    }

    /** Drops the active patch once the normal OTA channel ships the same bundle. */
    fun clearIfSuperseded(context: Context, screenId: String, sha256: String) {
        if (!isLive(context)) return
        if (prefs(context).getString(shaKey(screenId), null) == sha256) {
            clear(context)
        }
    }

    /** Safe to call more than once (e.g. if the patch already auto-expired before revert). */
    fun clear(context: Context) {
        val p = prefs(context)
        val hadPatch = p.getString(KEY_ID, null) != null
        dir(context).deleteRecursively()
        p.edit().clear().apply()
        if (hadPatch) {
            changed.value++
        }
    }
}

/**
 * The dev live-reload client for `packages/dev/dev-server.mjs` (polls /manifest).
 * Inert until the app sets [allowed] = true, which it does in debug builds only.
 */
object MatchDevLiveReload {
    /** Set to true in debug builds only. */
    @Volatile var allowed = false

    private const val PREFS = "match.dev.liveReload"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_URL = "url"
    private const val DEFAULT_URL = "http://127.0.0.1:4590"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val bundles = ConcurrentHashMap<String, String>()
    private val shas = ConcurrentHashMap<String, String>()
    private var job: Job? = null

    val connected = MutableStateFlow(false)
    val rev = MutableStateFlow(0)

    /**
     * Called with the dev server's base URL when live reload starts and null when it stops, so the app
     * can point AppDevFeedback.server at the dev server's feedback inbox while it is on.
     */
    @Volatile var onServerChange: ((String?) -> Unit)? = null

    /** Where a screen's source lives in the app repo, for the feedback hand-off. */
    @Volatile var sourceFile: (String) -> String = { "match-screens/screens/$it/index.tsx" }

    /** Screens on display, oldest first; a report is about the most recent one still shown. */
    private val shown = ArrayList<Pair<String, JSONObject>>()

    /** The screen on show, recorded by the host each time it renders one (debug builds only). */
    fun recordActiveScreen(id: String, part: String, factsJson: String, screenJsonLength: Int) {
        if (!allowed) return
        val ctx = JSONObject()
            .put("screenId", id)
            .put("part", part)
            .put("sourceFile", sourceFile(id))
            .put("factsJSON", factsJson.take(4000))
            .put("screenJSONLength", screenJsonLength)
            .put("liveReloadRev", rev.value)
            .put("recordedAt", System.currentTimeMillis())
        val key = "$id|$part"
        synchronized(shown) {
            shown.removeAll { it.first == key }
            shown.add(key to ctx)
            while (shown.size > 16) shown.removeAt(0)
        }
    }

    /** The host left the screen (its composition ended): reports fall back to what is still shown. */
    fun forgetActiveScreen(id: String, part: String) {
        val key = "$id|$part"
        synchronized(shown) { shown.removeAll { it.first == key } }
    }

    /** Adds `matchContext` (the screen on show) to a feedback report; use as AppDevFeedback.reportTransform. */
    fun attachContext(report: JSONObject): JSONObject {
        val ctx = synchronized(shown) { shown.lastOrNull()?.second }
        if (allowed && ctx != null) report.put("matchContext", ctx)
        return report
    }

    fun isEnabled(context: Context): Boolean =
        allowed && prefs(context).getBoolean(KEY_ENABLED, false)

    fun serverUrl(context: Context): String =
        prefs(context).getString(KEY_URL, DEFAULT_URL) ?: DEFAULT_URL

    fun source(id: String): String? = if (allowed) bundles[id] else null

    fun configure(context: Context, enabled: Boolean, url: String = serverUrl(context)) {
        if (!allowed) return
        val clean = url.trim().trimEnd('/')
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).putString(KEY_URL, clean).apply()
        if (enabled) start(context) else stop()
    }

    fun startIfEnabled(context: Context) {
        if (isEnabled(context)) start(context)
    }

    /** The app's URL scheme; `<scheme>://dev-live-reload?url=…` turns live reload on, `?off=1` off. */
    @Volatile var scheme: String = ""

    /** Handles the dev server's deep link (printed when it starts). True when the link was one. */
    fun handleDeepLink(context: Context, uri: android.net.Uri?): Boolean {
        if (uri == null || !allowed || scheme.isEmpty() || !uri.scheme.equals(scheme, ignoreCase = true) || uri.host != "dev-live-reload") return false
        if (uri.getQueryParameter("off") == "1") {
            configure(context, enabled = false)
            return true
        }
        val url = uri.getQueryParameter("url")?.takeIf { it.isNotBlank() } ?: return false
        configure(context, enabled = true, url = url)
        return true
    }

    fun stop() {
        val wasRunning = job != null
        job?.cancel(); job = null
        connected.value = false
        if (wasRunning) onServerChange?.invoke(null)
        val had = bundles.isNotEmpty()
        bundles.clear(); shas.clear()
        if (had) MatchPatchStore.changed.value++
    }

    private fun start(context: Context) {
        if (!allowed) return
        job?.cancel()
        appId = context.packageName
        val base = serverUrl(context).trim().trimEnd('/')
        onServerChange?.invoke(base)
        job = scope.launch {
            while (isActive) {
                pollOnce(base)
                delay(1200L)
            }
        }
    }

    private fun pollOnce(base: String) {
        val manifestText = httpGet("$base/manifest")
        if (manifestText == null) {
            connected.value = false
            return
        }
        connected.value = true
        val root = runCatching { JSONObject(manifestText) }.getOrNull() ?: return
        rev.value = root.optInt("rev", rev.value)
        val screens = root.optJSONObject("screens") ?: return
        var anyUpdated = false
        val keys = screens.keys()
        while (keys.hasNext()) {
            val id = keys.next()
            val sha = screens.optString(id, "")
            if (shas[id] == sha && bundles.containsKey(id)) continue
            val code = httpGet("$base/bundle/$id") ?: continue
            if (MatchPatchStore.validator(code, id)) {
                bundles[id] = code
                shas[id] = sha
                anyUpdated = true
            }
        }
        if (anyUpdated) MatchPatchStore.changed.value++
    }

    /** Sent with every request, so that another project's dev server refuses this app. */
    @Volatile private var appId = ""

    private fun httpGet(urlStr: String): String? = runCatching {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 2000
            readTimeout = 4000
            setRequestProperty("X-Match-App", appId)
        }
        try {
            if (conn.responseCode != 200) return null
            conn.inputStream.bufferedReader(Charsets.UTF_8).readText()
        } finally {
            conn.disconnect()
        }
    }.getOrNull()

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
