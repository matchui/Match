package match

import org.json.JSONArray
import org.json.JSONObject

/**
 * What was done on a screen, to go with a feedback report: the facts it was given, the taps, the answers. Whoever reads
 * the report can then run the same thing again (`match replay`). docs/REPLAY.md
 *
 * It holds personal details, so it stays in memory, only for the screens that are open, and leaves this object only
 * through [take], with those details masked (packages/jsx/replay/redact.js). If they cannot be masked, there is no replay.
 *
 *     MatchReplay.start(engine = MatchQuickJs::boot)
 *     AppDevFeedback.replay = MatchReplay::take
 *
 * Main thread only. The Kotlin twin of MUReplay.swift.
 */
object MatchReplay {
    private var engine: ((code: String, id: String) -> MatchSession?)? = null
    private var keep: Collection<String> = emptyList()
    private val open = ArrayList<MatchTape>()
    private var failed: MatchTape? = null

    /**
     * Records from now on. [engine] boots a bundle, to run the masking in. [keep] names fields that go as they are because
     * they say nothing about a person ("km", "status"); a password is masked whatever it says.
     */
    fun start(engine: (code: String, id: String) -> MatchSession?, keep: Collection<String> = emptyList()) {
        this.engine = engine
        this.keep = keep
    }

    /** Stops, and forgets what was recorded. */
    fun stop() {
        engine = null
        open.clear()
        failed = null
    }

    /** The replay of the screen in front, masked, as JSON; of one that failed in the last five minutes, before that. */
    fun take(): String? {
        val boot = engine ?: return null
        val tape = failed?.takeIf { System.currentTimeMillis() - it.failedAt < 5 * 60_000 } ?: open.lastOrNull() ?: return null
        return runCatching {
            boot(MATCH_REDACTOR, "match_redactor")!!.use { it.screenJson(tape.json(keep)) }.takeIf { it.length in 5..MatchTape.LIMIT * 2 }
        }.getOrNull()
    }

    internal fun tape(id: String, code: String?): MatchTape? =
        if (engine == null || code == null) null else MatchTape(id, code).also { open.add(it) }

    /** [session] with what is done to it on tape, when the app records. */
    internal fun recorded(id: String, session: MatchSession): MatchSession {
        val tape = tape(id, if (engine == null) null else session.source) ?: return session
        return object : MatchSession by session {
            override fun config(key: String, json: String) = tape.step("config", key, json) { session.config(key, json) }
            override fun update(factsJson: String) = tape.step("facts", factsJson) { session.update(factsJson) }
            override fun screenJson(part: String) = tape.draw(part) { session.screenJson(part) }
            override fun tap(action: String, arg: String) = tape.step("tap", action, arg) { session.tap(action, arg) }
            override fun event(json: String) = tape.step("event", json) { session.event(json) }
            override fun advance(ms: Double) = tape.step("advance", ms.toString()) { session.advance(ms) }
            override fun close() { tape.end(); session.close() }
        }
    }

    internal fun front(tape: MatchTape) { if (open.lastOrNull() !== tape && open.remove(tape)) open.add(tape) }
    internal fun ended(tape: MatchTape) { open.remove(tape) }
    internal fun failed(tape: MatchTape) { failed = tape }
}

/** One screen's session as it was driven: the last [LIMIT] characters of it, on top of the facts and config it had by then. */
internal class MatchTape(private val id: String, private val code: String) {
    companion object {
        const val LIMIT = 200_000
        private const val STEPS = 400
    }

    private val steps = ArrayDeque<Array<String>>()
    private var size = 0
    private val before = LinkedHashMap<String, Array<String>>()
    private var cut = false
    private var part = ""
    private var error: String? = null
    var failedAt = 0L
        private set

    /** Written down first: a step that throws is then the last one. */
    inline fun <T> step(vararg what: String, run: () -> T): T {
        add(arrayOf(*what))
        return watched(run)
    }

    inline fun <T> draw(part: String, run: () -> T): T {
        this.part = part
        return watched(run)
    }

    fun end() = MatchReplay.ended(this)

    private inline fun <T> watched(run: () -> T): T = try { run() } catch (e: Exception) {
        if (error == null) {
            error = e.message ?: e.javaClass.simpleName
            failedAt = System.currentTimeMillis()
            MatchReplay.failed(this)
        }
        throw e
    }

    private fun add(step: Array<String>) {
        val last = steps.lastOrNull()
        if (step[0] == "facts" && last != null && last.contentEquals(step)) return
        if (step[0] == "advance" && last != null && last[0] == "advance") {
            last[1] = (last[1].toDouble() + step[1].toDouble()).toString()
            return
        }
        if (step[0] == "tap") MatchReplay.front(this)
        steps.addLast(step)
        size += step.sumOf { it.length }
        while (steps.size > 1 && (steps.size > STEPS || size > LIMIT)) {
            val old = steps.removeFirst()
            size -= old.sumOf { it.length }
            when (old[0]) {
                "config" -> before["config." + old[1]] = old
                "facts" -> before["facts"] = old
            }
            cut = true
        }
    }

    fun json(keep: Collection<String>): String = JSONObject()
        .put("id", id).put("part", part).put("code", code).put("cut", cut).put("error", error ?: JSONObject.NULL)
        .put("keep", JSONArray(keep)).put("weeks", kotlin.random.Random.nextInt(1, 521))
        .put("steps", JSONArray((before.values + steps).map { s ->
            JSONArray().apply { put(s[0]); if (s[0] == "advance") put(s[1].toDouble()) else for (i in 1 until s.size) put(s[i]) }
        }))
        .toString()
}
