package match

/** One bundle's session, whatever JavaScript engine runs it (match.MatchQuickJs in packages/android/src/quickjs-ng, or the
 *  app's own core). Main thread only. */
interface MatchSession : AutoCloseable {
    fun screenJson(part: String = ""): String
    fun tap(action: String, arg: String): Boolean
    /** New facts; the next [screenJson] shows them. */
    fun update(factsJson: String)
    /** `env`, `host`, `data`, or a config the screen reads itself. */
    fun config(key: String, json: String)
    /** A domain event, or a request's `@reply`. */
    fun event(json: String): Boolean
    fun advance(ms: Double): Boolean
    /** Milliseconds to the screen's next timer; below zero when it has none. */
    fun nextTimerMs(): Double
    /** What the screen asked for since the last call, as a JSON array. */
    fun commandsJson(): String
    /** The colours the bundle declares (`createMatchBundle({theme})`), or null. */
    val themeJson: String?
    /** The bundle's code, for a replay ([MatchReplay]): what it says itself is not anyone's. Null where a session has none. */
    val source: String? get() = null
}
