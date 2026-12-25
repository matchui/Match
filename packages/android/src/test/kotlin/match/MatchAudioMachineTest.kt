package match

import java.io.File
import kotlin.math.roundToLong
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The vectors machine.mjs wrote (packages/jsx/audio/vectors.json): the same in, the same out. */
class MatchAudioMachineTest {
    private val vectors: Map<*, *> by lazy {
        val path = System.getProperty("match.audio.vectors") ?: "../jsx/audio/vectors.json"
        MatchWireDecoder.parseValue(File(path).readText()) as Map<*, *>
    }

    private fun num(v: Any?): Double? = (v as? Number)?.toDouble()

    /** Numbers as thousandths, so 1 and 1.0 and a last bit are the same. */
    private fun plain(v: Any?): Any? = when (v) {
        is Number -> (v.toDouble() * 1000).roundToLong()
        is Map<*, *> -> v.entries.associate { it.key to plain(it.value) }
        is List<*> -> v.map { plain(it) }
        else -> v
    }

    private fun item(m: Map<*, *>) = MatchAudioItem(
        m["id"] as String, m["url"] as String, m["title"] as? String ?: "", m["artist"] as? String ?: "", duration = num(m["duration"]) ?: 0.0,
    )

    private fun wire(d: MatchAudioDo): Map<String, Any?> = when (d) {
        is MatchAudioDo.Open -> mapOf("do" to "open", "url" to d.item.url, "id" to d.item.id, "at" to d.at, "play" to d.play, "rate" to d.rate)
        is MatchAudioDo.Play -> mapOf("do" to "play", "rate" to d.rate)
        MatchAudioDo.Pause -> mapOf("do" to "pause")
        is MatchAudioDo.Seek -> mapOf("do" to "seek", "at" to d.at)
        is MatchAudioDo.Rate -> mapOf("do" to "rate", "rate" to d.rate)
        MatchAudioDo.Stop -> mapOf("do" to "stop")
    }

    private fun apply(m: MatchAudioMachine, i: Map<*, *>, now: Double): List<MatchAudioDo> {
        val none = emptyList<MatchAudioDo>()
        return when (i["op"]) {
            "load" -> m.load((i["items"] as List<*>).map { item(it as Map<*, *>) }, num(i["index"])?.toInt() ?: 0, num(i["pos"]), i["play"] == true, now)
            "play" -> m.play(now)
            "pause" -> m.pause(now)
            "toggle" -> m.toggle(now)
            "stop" -> m.stop(now)
            "seek" -> m.seek(num(i["to"])!!, now)
            "skip" -> m.skip(num(i["by"])!!, now)
            "next" -> m.next(now)
            "prev" -> m.previous(now)
            "rate" -> m.setRate(num(i["rate"])!!, now)
            "sleep" -> none.also { m.sleep(num(i["minutes"]) ?: 0.0, i["atEnd"] == true, now) }
            "ready" -> none.also { m.ready(num(i["duration"])!!, now) }
            "stalled" -> none.also { m.stalled(now) }
            "moving" -> none.also { m.moving(num(i["pos"]), now) }
            "sync" -> none.also { m.sync(num(i["pos"])!!, now) }
            "ended" -> m.ended(now)
            "failed" -> none.also { m.failed(i["message"] as String, now) }
            "interrupted" -> m.interrupted(now)
            "uninterrupted" -> m.uninterrupted(i["resume"] == true, now)
            "unplugged" -> m.unplugged(now)
            "tick" -> m.tick(now)
            else -> none
        }
    }

    @Test
    fun stories() {
        val stories = vectors["stories"] as List<*>
        assertTrue(stories.size > 10)
        for (s in stories) {
            val story = s as Map<*, *>
            val m = MatchAudioMachine()
            (story["steps"] as List<*>).forEachIndexed { n, st ->
                val step = st as Map<*, *>
                val now = num(step["now"])!!
                val does = apply(m, step["input"] as Map<*, *>, now).map { wire(it) }
                assertEquals(plain(step["does"]), plain(does), "${story["name"]}, step $n does")
                assertEquals(plain(step["then"]), plain(m.wire(now)), "${story["name"]}, step $n then")
            }
        }
    }

    @Test
    fun addresses() {
        for (u in vectors["urls"] as List<*>) {
            val m = u as Map<*, *>
            assertEquals(m["ok"], MatchAudioMachine.playable(m["url"] as String), "${m["url"]}")
        }
    }
}
