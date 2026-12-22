package android.util

/** For a plain JVM: what boot() says about a bundle that does not start is part of what is tested. */
object Log {
    val said = ArrayList<String>()
    @JvmStatic fun w(tag: String, message: String): Int { said += message; return 0 }
    @JvmStatic fun w(tag: String, message: String, e: Throwable?): Int { said += "$message: ${e?.message}"; return 0 }
}
