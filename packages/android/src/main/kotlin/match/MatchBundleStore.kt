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
 *
 * Whose builds it takes at all is the app's to say, once at launch: [MatchTrust].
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
        /** Screens with a newer build that is still rolling out and not for this phone yet: what it holds stays. */
        val waiting: List<String> = emptyList(),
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
        /** One signature per key the build was signed with; see [MatchTrust]. */
        val sigs: List<String> = emptyList(),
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
        // The app has not said yet whom it trusts: nothing pushed runs, and nothing is thrown away either.
        if (!MatchTrust.decided) return null
        val file = cachedFile(id) ?: return null
        val text = runCatching { file.takeIf { it.exists() }?.readText()?.takeIf { it.isNotEmpty() } }.getOrNull()
            ?: return null
        if (builtStamp(text) <= bundledStamp(id)) {
            dropCached(id)
            return null
        }
        // Fetched before the app asked for signatures, signed by a key it gave up, or changed on disk.
        // The ETag goes too, or an unchanged manifest would never bring the build back with its signature.
        if (!MatchTrust.accepts(id, sha256Hex(text), signaturesHeld(loadMeta(), id))) {
            log("cached $id dropped: not signed by a key this app trusts")
            quarantineCached(id)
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
        meta.remove("sigs.$id")
        if (meta.remove("sha.$id") != null) saveMeta(meta)
    }

    private fun signaturesHeld(meta: Properties, id: String): List<String> =
        meta.getProperty("sigs.$id").orEmpty().split(',').filter { it.isNotEmpty() }

    /** Which hundredth of the phones this one is, for staged rollouts: drawn once per install, and says nothing else. */
    private fun bucket(meta: Properties): Int =
        meta.getProperty("rollout.bucket")?.toIntOrNull()?.takeIf { it in 0..99 }
            ?: kotlin.random.Random.nextInt(100).also { meta.setProperty("rollout.bucket", it.toString()) }

    fun quarantineCached(id: String) {
        cachedFile(id)?.delete()
        val meta = loadMeta()
        meta.remove("sha.$id")
        meta.remove("sigs.$id")
        meta.remove("manifest.etag")
        saveMeta(meta)
    }

    suspend fun refreshIfStale(
        baseUrl: String,
        force: Boolean = false,
        validate: (code: String, expectedId: String) -> Boolean = { code, _ -> code.isNotEmpty() },
        onBundleUpdated: ((screenId: String, sha256: String) -> Unit)? = null,
    ) {
        if (!MatchTrust.decided) {
            log("no pushed bundles: call MatchTrust.keys(…) at launch, or MatchTrust.acceptUnsigned()")
            return
        }
        if (mutex.isLocked) return
        mutex.withLock {
            withContext(Dispatchers.IO) {
                val meta = loadMeta()
                val now = System.currentTimeMillis()
                val lastAttempt = meta.getProperty("manifest.attempt")?.toLongOrNull() ?: 0L
                if (!force && now - lastAttempt < refreshIntervalMs) return@withContext
                meta.setProperty("manifest.attempt", now.toString())
                val bucket = bucket(meta)
                saveMeta(meta)

                val trimmedBase = baseUrl.trimEnd('/')
                val who = "&platform=${MatchHost.PLATFORM}&app=${java.net.URLEncoder.encode(MatchHost.appVersion, "UTF-8")}&bucket=$bucket"
                val manifestUrl = "$trimmedBase/${manifestPath.trimStart('/')}?schema=$supportedSchemaVersion$who"
                val etag = if (force) null else meta.getProperty("manifest.etag")
                val (manifestBody, newTag) = fetch(manifestUrl, etag) ?: return@withContext
                val manifest = runCatching { json.decodeFromString<ManifestResponse>(manifestBody) }.getOrNull()
                    ?: return@withContext

                // A build pulled back, or one the server no longer offers this app, goes: the
                // next load falls back to the copy compiled into the app.
                val revoked = manifest.revoked.toSet()
                val waiting = manifest.waiting.toSet()
                val offered = manifest.bundles.map { it.id }.toSet() + waiting
                for (id in cachedIds()) {
                    val heldSha = meta.getProperty("sha.$id")
                    if (id !in offered || (heldSha != null && heldSha in revoked)) {
                        cachedFile(id)?.delete()
                        meta.remove("sha.$id")
                        meta.remove("sigs.$id")
                    }
                }

                // The ETag is kept only when nothing went wrong: a build that did not arrive, or that carries no
                // signature this app takes yet, is asked for again next time.
                var complete = true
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
                        meta.remove("sigs.${entry.id}")
                        continue
                    }
                    val heldSha = meta.getProperty("sha.${entry.id}")
                    if (dest.exists() && heldSha == entry.sha256) {
                        // signed again, with another key
                        if (entry.sigs.isNotEmpty()) meta.setProperty("sigs.${entry.id}", entry.sigs.joinToString(","))
                        onBundleUpdated?.invoke(entry.id, entry.sha256)
                        continue
                    }

                    // While a newer build rolls out, the one before it may be off the server: an older one still on
                    // offer does not replace it.
                    if (entry.id in waiting && dest.exists() &&
                        runCatching { builtStamp(dest.readText()) }.getOrDefault(0L) >= (entry.built ?: 0L)) continue
                    if (!MatchTrust.accepts(entry.id, entry.sha256, entry.sigs)) {
                        log("${entry.id} ${entry.sha256.take(12)} not taken: not signed by a key this app trusts")
                        complete = false
                        continue
                    }

                    val bundleUrl = trimmedBase + (if (entry.url.startsWith("/")) entry.url else "/${entry.url}")
                    val code = fetch(bundleUrl, null)?.first
                    if (code == null || sha256Hex(code) != entry.sha256) {
                        complete = false
                        continue
                    }
                    if (builtStamp(code) <= bundledBuilt) continue
                    if (!MatchHost.satisfies(MatchBundleMeta.read(code).requires)) continue
                    if (!validate(code, entry.id)) continue
                    if (writeAtomically(dest, code)) {
                        meta.setProperty("sha.${entry.id}", entry.sha256)
                        meta.setProperty("sigs.${entry.id}", entry.sigs.joinToString(","))
                        onBundleUpdated?.invoke(entry.id, entry.sha256)
                    }
                }
                if (complete && newTag != null) meta.setProperty("manifest.etag", newTag) else meta.remove("manifest.etag")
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
