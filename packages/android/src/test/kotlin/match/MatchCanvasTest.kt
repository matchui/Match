package match

import java.io.File
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals

/** `<Canvas>` against the file its JS and Swift twins run: packages/jsx/test/canvas.vectors.json. */
class MatchCanvasTest {
    @Test fun vectors() = assertEquals(emptyList(), CanvasVectors.failures(File("../jsx/test/canvas.vectors.json").readText()))

    @Test fun decodes() {
        val json = """{"v":1,"body":[{"t":"canvas","id":"c","h":40,"cv":"1|v0 0 1 1;c|b0 0 1|fred","c":[{"t":"text","v":"hi"}]}]}"""
        val node = MatchWireDecoder().decode(json).body[0]
        val canvas = (node.kind as MatchNodeKind.Canvas).v
        assertEquals("1|v0 0 1 1;c|b0 0 1|fred", canvas.program)
        assertEquals(1, canvas.children?.size)
        assertEquals(40.0, node.h)
    }
}

object CanvasVectors {
    private class Flat(val words: String, val c: String, val n: List<Double>)

    private fun flat(it: MatchCanvasItem): Flat {
        fun name(p: MatchCanvasPaint) = if (p.gradient < 0) p.color else "g${p.gradient}"
        return when (it) {
            is MatchCanvasItem.Fill -> Flat("fill ${name(it.paint)}${if (it.evenOdd) " eo" else ""}", it.d.c, it.d.n.toList() + it.opacity + it.paint.at.toList())
            is MatchCanvasItem.Stroke -> Flat(
                "stroke ${name(it.paint)} ${it.cap.ifEmpty { "-" }}${it.join.ifEmpty { "-" }}", it.d.c,
                it.d.n.toList() + listOf(it.w, it.miter, it.opacity) + it.dash.toList() + it.paint.at.toList(),
            )
            is MatchCanvasItem.Clip -> Flat("clip${if (it.evenOdd) " eo" else ""}", it.d.c, it.d.n.toList())
            is MatchCanvasItem.Placed -> Flat("at ${it.index}", "", listOf(it.x, it.y, it.ax, it.ay))
            is MatchCanvasItem.Pop -> Flat("pop", "", emptyList())
        }
    }

    @Suppress("UNCHECKED_CAST")
    fun failures(json: String): List<String> {
        val out = ArrayList<String>()
        val all = MatchWireDecoder.parseValue(json) as Map<String, List<Map<String, Any?>>>
        for (c in all.getValue("parse")) {
            val repeat = c["repeat"] as? List<Any?>
            val cv = c["cv"] as String + (repeat?.let { (it[0] as String).repeat((it[1] as Number).toInt()) + (c["end"] as? String ?: "") } ?: "")
            if ((MatchCanvasProgram.parse(cv) != null) != c["ok"]) out.add("parse: ${c["name"]}")
        }
        for (c in all.getValue("color")) {
            val got = MatchCanvasProgram.pick(c["token"] as String, c["dark"] as Boolean)
            if (got != (c["color"] as String to (c["alpha"] as Number).toDouble())) out.add("color: ${c["token"]} gave $got")
        }
        for (c in all.getValue("draw")) {
            val name = c["name"]
            var prog = MatchCanvasProgram.parse(c["cv"] as String)
            (c["t"] as? Number)?.let { t -> prog = prog?.from((c["from"] as? String)?.let(MatchCanvasProgram::parse), t.toDouble()) }
            val got = prog?.layout((c["w"] as Number).toDouble(), (c["h"] as Number).toDouble()).orEmpty().map(::flat)
            val want = c["out"] as List<List<Any?>>
            if (got.map { listOf(it.words, it.c) } != want.map { it.take(2) }) { out.add("draw: $name gave ${got.map { it.words to it.c }}"); continue }
            got.forEachIndexed { i, g ->
                val n = (want[i][2] as List<Number>).map { it.toDouble() }
                if (n.size != g.n.size || n.indices.any { abs(n[it] - g.n[it]) > 1e-3 }) out.add("draw: $name step $i gave ${g.n}, want $n")
            }
        }
        if (all.getValue("draw").size < 30) out.add("too few vectors")
        return out
    }
}
