package match

import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.ConcurrentHashMap

/**
 * Whose pushed bundles this app runs. The app decides, once, at launch and before any bundle loads:
 *
 *     MatchTrust.keys("MFkw…")        // only builds signed with your key (`match sign`)
 *     MatchTrust.acceptUnsigned()     // whatever the server sends
 *
 * Until it does, nothing pushed is fetched or run, and the app shows the bundles compiled into it, which are never
 * checked: they came with the app. The Kotlin twin of MatchTrust in MatchBundleStore.swift. docs/PUSH_SAFETY.md
 */
object MatchTrust {
    private sealed interface Policy
    private object Undecided : Policy
    private object Anyone : Policy
    private class Keys(val keys: List<PublicKey>) : Policy {
        /** Builds that passed, so that a screen that opens often is checked once. */
        val passed: MutableSet<String> = ConcurrentHashMap.newKeySet()
    }

    @Volatile private var policy: Policy = Undecided

    /**
     * Only builds signed by one of these: public keys as `match sign --new-key` prints them. Give two while moving to
     * a new key. A key that cannot be read is an error here, at launch, not a check that quietly refuses everything.
     */
    fun keys(vararg publicKeys: String) {
        require(publicKeys.isNotEmpty()) { "MatchTrust: no key given" }
        policy = Keys(publicKeys.map { text ->
            val der = requireNotNull(base64(text)) { "MatchTrust: a key is not base64" }
            KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(der))
        })
    }

    /** Runs whatever the server sends, checked only for having arrived whole. */
    fun acceptUnsigned() { policy = Anyone }

    internal val decided: Boolean get() = policy !== Undecided

    /** Whether the build of screen [id] whose bytes hash to [sha256] may run here. The caller has hashed the bytes. */
    internal fun accepts(id: String, sha256: String, signatures: List<String>): Boolean = when (val p = policy) {
        Undecided -> false
        Anyone -> true
        is Keys -> "$id.$sha256" in p.passed || signatures.take(MAX_SIGNATURES).any { s ->
            base64(s)?.let { sig -> p.keys.any { verify(it, id, sha256, sig) } } ?: false
        }.also { if (it) p.passed.add("$id.$sha256") }
    }

    private const val MAX_SIGNATURES = 4

    // The text is `signedText` in packages/server/signing.mjs.
    private fun verify(key: PublicKey, id: String, sha256: String, signature: ByteArray): Boolean = runCatching {
        Signature.getInstance("SHA256withECDSA").run {
            initVerify(key)
            update("match-bundle-v1\n$id\n$sha256".toByteArray(Charsets.UTF_8))
            verify(signature)
        }
    }.getOrDefault(false)

    /** java.util.Base64 needs API 26, and android.util.Base64 is not on the JVM the stores are tested on. */
    private fun base64(text: String): ByteArray? {
        val body = text.trim().trimEnd('=')
        val out = java.io.ByteArrayOutputStream(body.length * 3 / 4)
        var bits = 0
        var held = 0
        for (c in body) {
            val v = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(c)
            if (v < 0) return null
            bits = (bits shl 6) or v
            held += 6
            if (held >= 8) { held -= 8; out.write(bits shr held); bits = bits and ((1 shl held) - 1) }
        }
        return out.toByteArray()
    }
}
