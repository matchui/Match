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
 */
class MatchBundleStore(
    private val cacheDir: File,
    private val manifestPath: String = "api/match-bundles/manifest",
    private val refreshIntervalMs: Long = 6 * 3600_000L,
    private val supportedSchemaVersion: Int = 1,
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val mutex = Mutex()
    private val metaFile = File(cacheDir, ".meta.properties")

    @Serializable
    private data class ManifestResponse(
        val schemaVersion: Int = 1,
        val bundles: List<BundleEntry> = emptyList(),
    )

    @Serializable
    private data class BundleEntry(
        val id: String,
        val version: String,
        val minSchema: Int = 1,
        val sha256: String,
        val url: String,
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

    fun cachedSource(id: String): String? {
        val file = cachedFile(id) ?: return null
        return runCatching { file.takeIf { it.exists() }?.readText()?.takeIf { it.isNotEmpty() } }.getOrNull()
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
                val manifestUrl = "$trimmedBase/${manifestPath.trimStart('/')}?schema=$supportedSchemaVersion"
                val etag = if (force) null else meta.getProperty("manifest.etag")
                val (manifestBody, newTag) = fetch(manifestUrl, etag) ?: return@withContext
                val manifest = runCatching { json.decodeFromString<ManifestResponse>(manifestBody) }.getOrNull()
                    ?: return@withContext

                for (entry in manifest.bundles) {
                    if (entry.minSchema > supportedSchemaVersion) continue
                    val dest = cachedFile(entry.id) ?: continue
                    val heldSha = meta.getProperty("sha.${entry.id}")
                    if (dest.exists() && heldSha == entry.sha256) {
                        onBundleUpdated?.invoke(entry.id, entry.sha256)
                        continue
                    }

                    val bundleUrl = trimmedBase + (if (entry.url.startsWith("/")) entry.url else "/${entry.url}")
                    val (code, _) = fetch(bundleUrl, null) ?: continue
                    if (sha256Hex(code) != entry.sha256) continue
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
