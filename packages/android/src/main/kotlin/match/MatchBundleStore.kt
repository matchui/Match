package match

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Properties

/**
 * Generic PWA-style prebuilt + OTA cache store for Match JSX bundles (Android & JVM).
 *
 * Zero Android-specific dependencies: pass `cacheDir` (e.g. `File(context.filesDir, "match-bundles")`)
 * and an optional `validate` callback (e.g. QuickJS smoke-boot). Handles ETag caching,
 * SHA-256 verification, atomic writes, and automatic quarantine on bad bundles.
 *
 * The app says who it is (`platform`, `app` version) and the server offers the newest build of
 * each bundle that this app satisfies (`requires`, see [MatchHost]). The app checks again itself:
 * before it stores a download, and before it loads a cached one, since an app update changes what
 * it satisfies. A build the server revoked, or no longer offers, is dropped.
 */
class MatchBundleStore(
    private val cacheDir: File,
    private val manifestPath: String = "api/match-bundles/manifest",
    private val refreshIntervalMs: Long = 6 * 3600_000L,
    private val supportedSchemaVersion: Int = 1,
    /** The copy compiled into the app for an id (e.g. from assets); a cache is used only when newer. */
    private val bundledSource: (id: String) -> String? = { null },
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val mutex = Mutex()
    private val metaFile = File(cacheDir, ".meta.properties")

    @Serializable
    private data class ManifestResponse(
        val schemaVersion: Int = 1,
        val bundles: List<BundleEntry> = emptyList(),
        /** SHA-256 of builds pulled back; absent from servers older than targeting. */
        val revoked: List<String> = emptyList(),
    )

    @Serializable
    private data class BundleEntry(
        val id: String,
        val version: String,
        val minSchema: Int = 1,
        /** The build stamp (unix seconds); absent from servers older than the stamp. */
        val built: Long? = null,
        val sha256: String,
        val url: String,
        val requires: MatchRequires? = null,
    )

    private fun cachedFile(id: String): File? {
        val safe = id.filter { it.isLetterOrDigit() || it == '-' || it == '_' }
        if (safe.isEmpty()) return null
        return File(cacheDir, "$safe.js")
    }

    private fun loadMeta(): Properties {
        val p = Properties()
        if (metaFile.exists()) runCatching { metaFile.inputStream().use { p.load(it) } }
        return p
    }

    private fun saveMeta(p: Properties) {
        runCatching {
            cacheDir.mkdirs()
            val tmp = File(cacheDir, ".meta.properties.tmp")
            tmp.outputStream().use { p.store(it, null) }
            if (!tmp.renameTo(metaFile)) {
                tmp.copyTo(metaFile, overwrite = true)
                tmp.delete()
            }
        }
    }

    private val bundledStamps = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** The stamp of the copy compiled into this app; read once per id. */
    private fun bundledStamp(id: String): Long =
        bundledStamps.getOrPut(id) { bundledSource(id)?.let(::builtStamp) ?: 0L }

    /**
     * The OTA-cached bundle for [id] when it is newer than the compiled-in copy. An older or
     * same-age cache is deleted: it was fetched before this app was built (or from a server
     * behind it) and would hide the screens this build ships.
     */
    fun cachedSource(id: String): String? {
        val file = cachedFile(id) ?: return null
        val text = runCatching { file.takeIf { it.exists() }?.readText()?.takeIf { it.isNotEmpty() } }.getOrNull()
            ?: return null
        if (builtStamp(text) <= bundledStamp(id)) {
            dropCached(id)
            return null
        }
        // Fetched by an app that satisfied it; this one (after an update, or with a verb gone) may not.
        MatchHost.unmet(MatchBundleMeta.read(text).requires)?.let { lack ->
            log("cached $id dropped: needs $lack")
            dropCached(id)
            return null
        }
        return text
    }

    private fun log(message: String) = runCatching { android.util.Log.i("Match", message) }

    /** The ids with a cached copy. */
    private fun cachedIds(): List<String> =
        cacheDir.list()?.filter { it.endsWith(".js") }?.map { it.removeSuffix(".js") } ?: emptyList()

    /** Removes a cached bundle but keeps the manifest ETag (unlike [quarantineCached]). */
    private fun dropCached(id: String) {
        cachedFile(id)?.delete()
        val meta = loadMeta()
        if (meta.remove("sha.$id") != null) saveMeta(meta)
    }

    fun quarantineCached(id: String) {
        cachedFile(id)?.delete()
        val meta = loadMeta()
        meta.remove("sha.$id")
        meta.remove("manifest.etag")
        saveMeta(meta)
    }

    suspend fun refreshIfStale(
        baseUrl: String,
        force: Boolean = false,
        validate: (code: String, expectedId: String) -> Boolean = { code, _ -> code.isNotEmpty() },
        onBundleUpdated: ((screenId: String, sha256: String) -> Unit)? = null,
    ) {
        if (mutex.isLocked) return
        mutex.withLock {
            withContext(Dispatchers.IO) {
                val meta = loadMeta()
                val now = System.currentTimeMillis()
                val lastAttempt = meta.getProperty("manifest.attempt")?.toLongOrNull() ?: 0L
                if (!force && now - lastAttempt < refreshIntervalMs) return@withContext
                meta.setProperty("manifest.attempt", now.toString())
                saveMeta(meta)

                val trimmedBase = baseUrl.trimEnd('/')
                val who = "&platform=${MatchHost.PLATFORM}&app=${java.net.URLEncoder.encode(MatchHost.appVersion, "UTF-8")}"
                val manifestUrl = "$trimmedBase/${manifestPath.trimStart('/')}?schema=$supportedSchemaVersion$who"
                val etag = if (force) null else meta.getProperty("manifest.etag")
                val (manifestBody, newTag) = fetch(manifestUrl, etag) ?: return@withContext
                val manifest = runCatching { json.decodeFromString<ManifestResponse>(manifestBody) }.getOrNull()
                    ?: return@withContext

                // A build pulled back, or one the server no longer offers this app, goes: the
                // next load falls back to the copy compiled into the app.
                val revoked = manifest.revoked.toSet()
                val offered = manifest.bundles.map { it.id }.toSet()
                for (id in cachedIds()) {
                    val heldSha = meta.getProperty("sha.$id")
                    if (id !in offered || (heldSha != null && heldSha in revoked)) {
                        cachedFile(id)?.delete()
                        meta.remove("sha.$id")
                    }
                }

                for (entry in manifest.bundles) {
                    if (entry.minSchema > supportedSchemaVersion) continue
                    if (entry.sha256 in revoked) continue
                    val lack = entry.requires?.let { MatchHost.unmet(it) }
                    if (lack != null) {
                        log("${entry.id} ${entry.sha256.take(12)} not taken: needs $lack")
                        continue
                    }
                    val dest = cachedFile(entry.id) ?: continue
                    val bundledBuilt = bundledStamp(entry.id)
                    if (entry.built != null && entry.built <= bundledBuilt) {
                        dest.delete()
                        meta.remove("sha.${entry.id}")
                        continue
                    }
                    val heldSha = meta.getProperty("sha.${entry.id}")
                    if (dest.exists() && heldSha == entry.sha256) {
                        onBundleUpdated?.invoke(entry.id, entry.sha256)
                        continue
                    }

                    val bundleUrl = trimmedBase + (if (entry.url.startsWith("/")) entry.url else "/${entry.url}")
                    val (code, _) = fetch(bundleUrl, null) ?: continue
                    if (sha256Hex(code) != entry.sha256) continue
                    if (builtStamp(code) <= bundledBuilt) continue
                    if (!MatchHost.satisfies(MatchBundleMeta.read(code).requires)) continue
                    if (!validate(code, entry.id)) continue
                    if (writeAtomically(dest, code)) {
                        meta.setProperty("sha.${entry.id}", entry.sha256)
                        onBundleUpdated?.invoke(entry.id, entry.sha256)
                    }
                }
                if (newTag != null) meta.setProperty("manifest.etag", newTag)
                saveMeta(meta)
            }
        }
    }

    companion object {
        private const val STAMP_PREFIX = "/*match-built:"

        /** The stamp a bundle carries in its first line (`/*match-built:<unix s>*/`); 0 when it has none. */
        fun builtStamp(code: String): Long {
            if (!code.startsWith(STAMP_PREFIX)) return 0L
            val end = code.indexOf("*/")
            if (end < STAMP_PREFIX.length) return 0L
            return code.substring(STAMP_PREFIX.length, end).toLongOrNull() ?: 0L
        }
    }

    private fun fetch(url: String, etag: String?): Pair<String, String?>? = runCatching {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 20_000
            useCaches = false
            if (!etag.isNullOrEmpty()) setRequestProperty("If-None-Match", etag)
        }
        try {
            if (conn.responseCode != 200) return@runCatching null
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            body to conn.getHeaderField("ETag")
        } finally {
            conn.disconnect()
        }
    }.getOrNull()

    private fun sha256Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun writeAtomically(dest: File, content: String): Boolean = runCatching {
        dest.parentFile?.mkdirs()
        val tmp = File(dest.parentFile, "${dest.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(dest)) {
            tmp.copyTo(dest, overwrite = true)
            tmp.delete()
        }
        true
    }.getOrDefault(false)
}
