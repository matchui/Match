package match

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Sending the records of collections that say where they go (`send`, docs/DATA.md). What is due,
// when, and what an answer changes is worked out once, in the shared store; this makes the
// requests. It needs no screen and no bundle: what waits is on disk. The Kotlin twin of MUOutbox.swift.

/** One request the store wants made. */
class MatchSendRequest(
    val method: String,
    /** The path on the app's own server, already encoded. */
    val path: String,
    /** Whether it is sent as the signed-in account. */
    val auth: Boolean,
    /** The JSON body. */
    val body: String,
)

/** What came back: the HTTP [status] (0 when the server was not reached) and the [answer]'s body. */
class MatchSendResult(val status: Int, val answer: String? = null)

object MatchOutbox {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Any()
    private var facts: (() -> JSONObject)? = null
    private var transport: (suspend (MatchSendRequest) -> MatchSendResult)? = null
    private var running = false

    /** Asked for while running: run once more. */
    private var again = false
    private var kicked = false
    private var wake: Job? = null

    /**
     * Starts sending, and adds the `data.send` verb that bundles with their own collections need: call
     * it once, when the store is open and before bundles are looked for.
     *
     * [account] is who is signed in (null: nobody), asked on any thread at every write of a record that
     * is sent. [facts] is what may be sent about this moment (`$fact.<name>`): leave one out when it is
     * not known, or when the person has not agreed to its being sent. [transport] must end within 50
     * seconds: a minute after it was handed out a request counts as lost. Both run off the main thread.
     */
    fun install(account: () -> String?, facts: () -> JSONObject, transport: suspend (MatchSendRequest) -> MatchSendResult) {
        MatchData.sendAs(account)
        synchronized(lock) {
            this.facts = facts
            this.transport = transport
        }
        MatchVerbs.register("data.send") { pump(kick = true) }
        MatchData.addListener { name -> if (MatchData.collections[name]?.sends == true) pump() }
        pump(kick = true)
    }

    /**
     * Looks for what is due and sends it. Call it when the app opens and when signal comes back
     * ([kick]: what failed is tried now, not after its delay), and on anything else that keeps the app
     * awake in the background, such as a position: a sleeping phone's timers do not run.
     */
    fun pump(kick: Boolean = false) {
        synchronized(lock) {
            if (facts == null || transport == null) return
            if (kick) kicked = true
            if (running) {
                again = true
                return
            }
            running = true
        }
        scope.launch {
            // A run always ends by letting the next one start.
            val next = runCatching { run() }.getOrElse {
                Log.w("MatchOutbox", "stopped: ${it.message}")
                System.currentTimeMillis() + 60_000
            }
            val more = synchronized(lock) {
                running = false
                again
            }
            if (more) pump() else sleep(next)
        }
    }

    /** Sends until nothing is due; returns when to look again. */
    private suspend fun run(): Long? {
        while (true) {
            val (kick, send, moment) = synchronized(lock) {
                again = false
                Triple(kicked, transport!!, facts!!).also { kicked = false }
            }
            val due = MatchData.due(moment(), System.currentTimeMillis(), kick)
            val sends = due.optJSONArray("sends") ?: JSONArray()
            if (sends.length() == 0) return if (due.isNull("next")) null else due.getLong("next")
            coroutineScope {
                for (i in 0 until sends.length()) launch { make(sends.getJSONObject(i), send) }
            }
        }
    }

    private suspend fun make(send: JSONObject, transport: suspend (MatchSendRequest) -> MatchSendResult) {
        val request = MatchSendRequest(send.getString("method"), send.getString("path"), send.optBoolean("auth", true), send.getJSONObject("body").toString())
        val result = runCatching { transport(request) }.getOrElse {
            Log.w("MatchOutbox", "${request.path}: ${it.message}")
            MatchSendResult(0)
        }
        val answer = result.answer?.let { runCatching { JSONObject(it) }.getOrNull() }
        runCatching { MatchData.sent(send, result.status, answer, System.currentTimeMillis()) }
            .onFailure { Log.w("MatchOutbox", "the answer was not kept: ${it.message}") }
    }

    private fun sleep(until: Long?) {
        synchronized(lock) {
            wake?.cancel()
            wake = until?.let { at ->
                scope.launch {
                    delay((at - System.currentTimeMillis()).coerceAtLeast(1000))
                    pump()
                }
            }
        }
    }
}
