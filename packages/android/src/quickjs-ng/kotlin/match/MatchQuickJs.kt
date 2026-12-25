package match

import android.content.Context

// Runs bundles in quickjs-ng. A source folder of its own because the app builds the engine with it: ../cpp/CMakeLists.txt
// (docs/ADOPTION.md). An app with its own core (a Rust one) leaves it out.

class MatchQuickJs private constructor(private var handle: Long, code: ByteArray) : MatchSession {
    companion object {
        init { System.loadLibrary("matchquickjs") }

        // match_quickjs.c's enum
        private const val SCREEN_JSON = 0
        private const val TAP = 1
        private const val UPDATE = 2
        private const val SET_CONFIG = 3
        private const val EVENT = 4
        private const val COMMANDS_JSON = 7

        /** Boots [code] as screen [id]; null when it does not run or is not that screen. */
        fun boot(code: String, id: String): MatchQuickJs? = boot(code.encodeToByteArray(), id)

        private fun boot(code: ByteArray, id: String): MatchQuickJs? {
            val handle = nativeCreate()
            if (handle == 0L) throw OutOfMemoryError("no memory for a JavaScript engine")
            val js = MatchQuickJs(handle, code)
            when (nativeStart(handle, code, id)) {
                1 -> return js
                0 -> android.util.Log.w("Match", "$id does not start: the bundle is another screen's, or no screen")
                else -> android.util.Log.w("Match", "$id does not start", js.error())
            }
            js.close()
            return null
        }

        /** The bundle the app ships in its assets. */
        fun open(context: Context, id: String, asset: String = "match-bundles/$id.js"): MatchQuickJs? =
            boot(context.assets.open(asset).use { it.readBytes() }, id)

        @JvmStatic private external fun nativeCreate(): Long
        @JvmStatic private external fun nativeStart(handle: Long, code: ByteArray, id: String): Int
        @JvmStatic private external fun nativeDestroy(handle: Long)
        @JvmStatic private external fun nativeError(handle: Long, stack: Boolean): String?
        @JvmStatic private external fun nativeCall(handle: Long, method: Int, a: String, b: String?): Int
        @JvmStatic private external fun nativeAdvance(handle: Long, ms: Double): Int
        @JvmStatic private external fun nativeNextTimerMs(handle: Long): Double
        @JvmStatic private external fun nativeString(handle: Long, method: Int, a: String?): String?
        @JvmStatic private external fun nativeTheme(handle: Long, failed: BooleanArray): String?
    }

    private fun live(): Long = handle.also { check(it != 0L) { "the screen's session is closed" } }
    private fun error() = MatchQuickJsException(nativeError(handle, false) ?: "JavaScript error", nativeError(handle, true))
    private fun answer(r: Int): Boolean = if (r < 0) throw error() else r == 1
    private fun call(method: Int, a: String, b: String? = null): Boolean = answer(nativeCall(live(), method, a, b))

    override val source: String by lazy { code.decodeToString() }
    override val themeJson: String? by lazy {
        val failed = BooleanArray(1)
        nativeTheme(live(), failed).also { if (failed[0]) throw error() }
    }
    override fun screenJson(part: String): String = nativeString(live(), SCREEN_JSON, part) ?: throw error()
    override fun tap(action: String, arg: String): Boolean = call(TAP, action, arg)
    override fun update(factsJson: String) { call(UPDATE, factsJson) }
    override fun config(key: String, json: String) { call(SET_CONFIG, key, json) }
    override fun event(json: String): Boolean = call(EVENT, json)
    override fun advance(ms: Double): Boolean = answer(nativeAdvance(live(), ms))
    override fun nextTimerMs(): Double = nativeNextTimerMs(live()).also { if (it.isNaN()) throw error() }
    override fun commandsJson(): String = nativeString(live(), COMMANDS_JSON, null) ?: throw error()
    override fun close() {
        val h = handle
        handle = 0
        if (h != 0L) nativeDestroy(h)
    }
}

/** A JavaScript error out of a bundle: its message, and its JavaScript frames above the Kotlin ones in the stack trace. */
class MatchQuickJsException(message: String, jsStack: String?) : RuntimeException(message) {
    init {
        // "    at name (home.js:12:34)", or "    at home.js:12:34" outside any function
        val frame = Regex("""\s*at (?:(.*) \()?([^()]*?)(?::(\d+))?(?::\d+)?\)?""")
        val frames = jsStack.orEmpty().lines().mapNotNull(frame::matchEntire).map {
            val (name, file, line) = it.destructured
            StackTraceElement("JavaScript", name.ifEmpty { "<anonymous>" }, file, line.toIntOrNull() ?: -1)
        }
        if (frames.isNotEmpty()) stackTrace = (frames + stackTrace).toTypedArray()
    }
}
