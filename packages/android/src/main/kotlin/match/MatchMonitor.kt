package match

/**
 * What goes wrong in the app's screens, on people's phones too: a bundle that threw, a command the app does not know. The
 * views report here in every build; `MatchAppServices` sends it to the app's makers.
 */
object MatchMonitor {
    /** (kind, screen, message): the kind is `screen`, `contract`, or a word of the app's own. Called on the thread that reports. */
    @Volatile var onProblem: ((kind: String, screen: String, message: String) -> Unit)? = null

    /** The Match screen on show, by its id. */
    @Volatile var screen = ""

    fun report(kind: String, message: String, screen: String = this.screen) { onProblem?.invoke(kind, screen, message) }
}
