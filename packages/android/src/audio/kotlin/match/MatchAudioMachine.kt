package match

// The rules of packages/jsx/audio/machine.mjs in Kotlin: the queue, where it is, and what each thing that happens
// changes. No player, no Android and no clock in here; MatchAudioMachineTest.kt runs the shared vectors.json.

/** One recording. `url` is https, or `app:<path>` for a file of the app's own. */
data class MatchAudioItem(
    /** Names it for good, whatever its address. */
    val id: String,
    val url: String,
    val title: String = "",
    val artist: String = "",
    val album: String = "",
    val artwork: String = "",
    /** Seconds; 0 while unknown. */
    val duration: Double = 0.0,
)

enum class MatchAudioPhase(val wire: String) {
    Idle("idle"), Loading("loading"), Ready("ready"), Buffering("buffering"), Ended("ended"), Error("error")
}

/** What the platform player must do. */
sealed interface MatchAudioDo {
    data class Open(val item: MatchAudioItem, val at: Double, val play: Boolean, val rate: Double) : MatchAudioDo
    data class Play(val rate: Double) : MatchAudioDo
    data object Pause : MatchAudioDo
    data class Seek(val at: Double) : MatchAudioDo
    data class Rate(val rate: Double) : MatchAudioDo
    data object Stop : MatchAudioDo
}

/** `now` is milliseconds and only ever compared with itself. */
class MatchAudioMachine {
    var queue: List<MatchAudioItem> = emptyList(); private set
    var index = 0; private set
    /** Meant to be playing: also while it loads or buffers. */
    var playing = false; private set
    var phase = MatchAudioPhase.Idle; private set
    var duration = 0.0; private set
    var rate = 1.0; private set
    var error: String? = null; private set
    var sleepAt: Double? = null; private set
    var sleepAtEnd = false; private set
    /** Stopped by a call or another app, and to go on when that is over. */
    var held = false; private set
    private var pos = 0.0
    private var at = 0.0

    val item: MatchAudioItem? get() = queue.getOrNull(index)

    fun position(now: Double): Double {
        val p = if (playing && phase == MatchAudioPhase.Ready) pos + maxOf(0.0, now - at) / 1000 * rate else pos
        return if (duration > 0) minOf(p, duration) else p
    }

    private fun anchor(to: Double, now: Double) {
        pos = if (duration > 0) minOf(maxOf(0.0, to), duration) else maxOf(0.0, to)
        at = now
    }

    private fun open(i: Int, from: Double, go: Boolean, now: Double): List<MatchAudioDo> {
        index = i
        val it = queue[i]
        // The app's word for the length is not taken when it says the place asked for is past the end.
        duration = if (it.duration > maxOf(0.0, from)) it.duration else 0.0
        phase = MatchAudioPhase.Loading
        error = null
        held = false
        playing = go
        anchor(from, now)
        return listOf(MatchAudioDo.Open(it, pos, go, rate))
    }

    // --- the person and the app

    fun load(items: List<MatchAudioItem>, start: Int, from: Double?, go: Boolean, now: Double): List<MatchAudioDo> {
        if (items.isEmpty() || items.any { it.id.isEmpty() || !playable(it.url) }) return emptyList()
        val i = start.coerceIn(0, items.size - 1)
        val next = items[i]
        val was = item
        val same = was != null && was.id == next.id && phase != MatchAudioPhase.Idle && phase != MatchAudioPhase.Error
        val here = position(now)
        queue = items
        if (same && was?.url == next.url) {
            index = i
            val out = if (from == null) emptyList() else seek(from, now)
            return if (go) out + play(now) else out
        }
        // The same thing from another place (it was downloaded meanwhile) goes on where it is.
        if (same && from == null) return open(i, if (phase == MatchAudioPhase.Ended) 0.0 else here, go || playing, now)
        return open(i, from ?: 0.0, go, now)
    }

    fun play(now: Double): List<MatchAudioDo> {
        if (item == null || phase == MatchAudioPhase.Idle) return emptyList()
        held = false
        if (phase == MatchAudioPhase.Error) return open(index, pos, true, now)
        val out = ArrayList<MatchAudioDo>()
        if (phase == MatchAudioPhase.Ended) {
            phase = MatchAudioPhase.Ready
            anchor(0.0, now)
            out += MatchAudioDo.Seek(0.0)
        }
        if (!playing) anchor(pos, now)
        playing = true
        out += MatchAudioDo.Play(rate)
        return out
    }

    fun pause(now: Double): List<MatchAudioDo> {
        held = false
        if (!playing) return emptyList()
        anchor(position(now), now)
        playing = false
        return listOf(MatchAudioDo.Pause)
    }

    fun toggle(now: Double) = if (playing) pause(now) else play(now)

    fun stop(now: Double): List<MatchAudioDo> {
        if (phase == MatchAudioPhase.Idle) return emptyList()
        queue = emptyList(); index = 0; playing = false; phase = MatchAudioPhase.Idle; duration = 0.0; error = null
        sleepAt = null; sleepAtEnd = false; held = false
        anchor(0.0, now)
        return listOf(MatchAudioDo.Stop)
    }

    fun seek(to: Double, now: Double): List<MatchAudioDo> {
        if (item == null || phase == MatchAudioPhase.Idle || !to.isFinite()) return emptyList()
        anchor(to, now)
        if (phase == MatchAudioPhase.Ended && pos < duration) phase = MatchAudioPhase.Ready
        return if (phase == MatchAudioPhase.Error) emptyList() else listOf(MatchAudioDo.Seek(pos))
    }

    fun skip(by: Double, now: Double) = seek(position(now) + by, now)

    fun next(now: Double): List<MatchAudioDo> =
        if (index + 1 < queue.size) open(index + 1, 0.0, playing || phase == MatchAudioPhase.Ended, now) else emptyList()

    fun previous(now: Double): List<MatchAudioDo> = when {
        item == null -> emptyList()
        index == 0 || position(now) > RESTART_AFTER -> seek(0.0, now)
        else -> open(index - 1, 0.0, playing || phase == MatchAudioPhase.Ended, now)
    }

    fun setRate(to: Double, now: Double): List<MatchAudioDo> {
        if (!to.isFinite()) return emptyList()
        anchor(position(now), now)
        rate = to.coerceIn(0.5, 3.0)
        return if (playing) listOf(MatchAudioDo.Rate(rate)) else emptyList()
    }

    /** Pauses after [minutes], or when this item ends; neither turns it off. */
    fun sleep(minutes: Double, atEnd: Boolean, now: Double) {
        sleepAtEnd = atEnd
        sleepAt = if (!atEnd && minutes > 0) now + minutes * 60_000 else null
    }

    // --- the platform

    fun ready(length: Double, now: Double) {
        if (length > 0 && length.isFinite()) duration = length
        if (phase == MatchAudioPhase.Loading || phase == MatchAudioPhase.Buffering) {
            phase = MatchAudioPhase.Ready
            anchor(pos, now)
        }
    }

    fun stalled(now: Double) {
        if (phase != MatchAudioPhase.Ready) return
        anchor(position(now), now)
        phase = MatchAudioPhase.Buffering
    }

    fun moving(from: Double?, now: Double) {
        if (phase != MatchAudioPhase.Buffering) return
        phase = MatchAudioPhase.Ready
        anchor(from ?: pos, now)
    }

    /** Where the platform player says it is. */
    fun sync(to: Double, now: Double) {
        if (phase == MatchAudioPhase.Ready && to.isFinite()) anchor(to, now)
    }

    fun ended(now: Double): List<MatchAudioDo> {
        if (phase == MatchAudioPhase.Idle || phase == MatchAudioPhase.Error) return emptyList()
        if (!sleepAtEnd && index + 1 < queue.size) return open(index + 1, 0.0, true, now)
        sleepAtEnd = false
        anchor(if (duration > 0) duration else position(now), now)
        phase = MatchAudioPhase.Ended
        playing = false
        held = false
        return emptyList()
    }

    fun failed(message: String, now: Double) {
        if (phase == MatchAudioPhase.Idle) return
        anchor(position(now), now)
        phase = MatchAudioPhase.Error
        playing = false
        held = false
        error = message.ifEmpty { "failed" }
    }

    fun interrupted(now: Double): List<MatchAudioDo> {
        if (!playing) return emptyList()
        return pause(now).also { held = true }
    }

    fun uninterrupted(resume: Boolean, now: Double): List<MatchAudioDo> {
        val go = held && resume
        held = false
        return if (go) play(now) else emptyList()
    }

    /** The headphones are gone. */
    fun unplugged(now: Double) = pause(now)

    fun tick(now: Double): List<MatchAudioDo> {
        val due = sleepAt ?: return emptyList()
        if (now < due) return emptyList()
        sleepAt = null
        return pause(now)
    }

    /** What a screen is told. */
    fun wire(now: Double): Map<String, Any?> = linkedMapOf(
        "phase" to phase.wire, "playing" to playing, "position" to position(now), "duration" to duration, "rate" to rate,
        "item" to item?.let { linkedMapOf("id" to it.id, "title" to it.title, "artist" to it.artist) },
        "index" to index, "count" to queue.size,
        "sleep" to sleepAt?.let { maxOf(0.0, it - now) }, "sleepAtEnd" to sleepAtEnd, "error" to error,
    )

    companion object {
        /** Back to the start, not to the item before, when more seconds than this were heard. */
        private const val RESTART_AFTER = 3.0

        /** https, or a file of the app's own (`app:audio/intro.mp3`). */
        fun playable(url: String): Boolean {
            if (url.length > 4096 || url.any { it < ' ' || it == '\u007f' || it == '\\' }) return false
            if (url.take(8).lowercase() == "https://") return url.length > 8 && url[8] != '/' && ' ' !in url
            return url.startsWith("app:") && url.substring(4).split('/').none { it.isEmpty() || it == "." || it == ".." }
        }
    }
}
