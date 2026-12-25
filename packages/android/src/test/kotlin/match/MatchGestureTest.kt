package match

import java.io.File
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Runs packages/dev/gesture.vectors.json, the table the JavaScript and Swift maths run too. */
class MatchGestureTest {
    @Test
    fun mathsAgreesWithEverySharedVector() {
        val file = listOf("../dev", "packages/dev").map { File(it, "gesture.vectors.json") }.first { it.exists() }
        val vectors = Json(file.readText()).value() as List<*>
        assertTrue(vectors.size > 60)
        for (v in vectors) {
            val (fn, args, want) = v as List<*>
            val a = args as List<*>
            val got: Any = run(fn as String, a)
            val at = "$fn($a)"
            when (want) {
                is Double -> assertTrue(abs((got as Double) - want) < 1e-5, "$at = $got, not $want")
                else -> assertEquals(want, got, at)
            }
        }
    }

    private fun run(fn: String, a: List<*>): Any {
        fun n(i: Int) = a[i] as Double
        return with(MatchGestureMath) {
            when (fn) {
                "decide" -> decide(n(0), n(1), n(2), a[3] as String)
                "rubber" -> rubber(n(0), n(1))
                "unrubber" -> unrubber(n(0), n(1))
                "follow" -> follow(n(0), a[1] as Double?, a[2] as Double?, n(3))
                "unfollow" -> unfollow(n(0), a[1] as Double?, a[2] as Double?, n(3))
                "settle" -> settle(gesture(a[0] as Map<*, *>), state(a[1]), n(2), n(3)).let { (to, snap) ->
                    listOf(to.x, to.y, to.scale, to.rotation, snap.toDouble())
                }
                "due" -> due(n(0), n(1), n(2))
                "spring" -> spring(n(0), n(1), n(2))
                "launch" -> launch(n(0), n(1))
                "stateArg" -> stateArg(state(a[0]))
                "endArg" -> endArg(state(a[0]), n(1), n(2), state(a[3]), ((a[3] as List<*>)[4] as Double).toInt())
                else -> error("no $fn here")
            }
        }
    }

    private fun state(v: Any?): MatchGestureState = (v as List<*>).map { it as Double }.let { MatchGestureState(it[0], it[1], it[2], it[3]) }

    @Suppress("UNCHECKED_CAST")
    private fun gesture(m: Map<*, *>) = MatchGesture(
        axis = m["d"] as String?, bounds = m["b"] as List<Double>?, noRubber = m["nr"] == true, snap = m["sn"] as List<Double>?,
        end = m["e"] as String?, pinch = m["p"] as List<Double>?, rotate = m["r"] == true, at = m["at"] as List<Double>?,
    )

    @Test
    fun theGestureIsReadFromTheWire() {
        val json = """{"v":1,"body":[{"t":"stack","id":"c","gs":{"d":"x","b":[80,-1,0,-1],"sn":[-80,0,0,0],"p":[1,3],"r":true,"nr":true,"e":"stay","at":[-80,0,1,0],"ms":50,"on":"be","a":"@c:gs","later":{"x":1}},"c":[]}]}"""
        val node = MatchWireDecoder().decode(json).body.first()
        assertEquals(
            MatchGesture("x", listOf(80.0, -1.0, 0.0, -1.0), true, listOf(-80.0, 0.0, 0.0, 0.0), "stay", listOf(1.0, 3.0), true, listOf(-80.0, 0.0, 1.0, 0.0), 50.0, "be", "@c:gs"),
            node.gesture,
        )
        assertTrue(node.gesture!!.wants('e') && !node.gesture!!.wants('c'))
    }

    /** Just enough JSON for the table. */
    private class Json(private val s: String) {
        private var i = 0
        private fun peek(): Char { while (s[i].isWhitespace() || s[i] == ',' || s[i] == ':') i++; return s[i] }
        fun value(): Any? = when (val c = peek()) {
            '[' -> { i++; val out = ArrayList<Any?>(); while (peek() != ']') out.add(value()); i++; out }
            '{' -> { i++; val out = LinkedHashMap<String, Any?>(); while (peek() != '}') { val k = value() as String; out[k] = value() }; i++; out }
            '"' -> { val end = s.indexOf('"', i + 1); s.substring(i + 1, end).also { i = end + 1 } }
            else -> {
                val from = i
                while (s[i] !in ",]} \n") i++
                when (val word = s.substring(from, i)) { "true" -> true; "false" -> false; "null" -> null; else -> word.toDoubleOrNull() ?: error("$c at $from") }
            }
        }
    }
}
