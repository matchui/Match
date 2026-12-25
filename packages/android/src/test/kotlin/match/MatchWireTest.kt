package match

import java.io.File
import java.util.IdentityHashMap
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

class MatchWireTest {
    @Test
    fun combinedTapLabelRespectsOtherControlsAndHiddenWords() {
        val decoder = MatchWireDecoder()
        fun label(extra: String, attrs: String = "") = decoder.decode(
            """{"v":1,"body":[{"t":"row","a":"open",$attrs"c":[{"t":"text","v":"Loop"},$extra]}]}"""
        ).body.single().combinedTapLabel()
        val nested = """{"t":"stack","c":[{"t":"text","v":"3 km"},{"t":"text","v":"hidden","ahl":true}]}"""
        assertEquals("Loop, 3 km", label(nested))
        assertEquals("Open route", label(nested, "\"al\":\"Open route\","))
        assertEquals(null, label("""{"t":"button","a":"save","label":{"v":"Save"}}"""))
        assertEquals(null, label("""{"t":"stack","a":"save","c":[]}"""))
    }

    private val vectorsDir: File? = System.getProperty("match.vectors")?.let { File(it) }?.takeIf { it.isDirectory }

    private data class Case(val file: String, val name: String, val json: String)

    private fun cases(): List<Case> {
        val dir = vectorsDir ?: return emptyList()
        val out = ArrayList<Case>()
        for (f in dir.listFiles { file -> file.extension == "json" }!!.sorted()) {
            val root = MatchWireDecoder.parseValue(f.readText()) as? Map<*, *> ?: continue
            val cases = root["cases"] as? List<*> ?: continue
            for (c in cases) {
                val cm = c as? Map<*, *> ?: continue
                val screen = cm["screen"] ?: continue
                // Re-serialize is not needed: extract the exact source region is overkill;
                // the decoder only cares about the object text, so re-encode minimally.
                out.add(Case(f.name, cm["name"] as? String ?: "?", toJson(screen)))
            }
        }
        return out
    }

    // Minimal stable re-serializer for parseValue output (insertion-ordered maps).
    private fun toJson(v: Any?): String = when (v) {
        null -> "null"
        is String -> buildString {
            append('"')
            for (ch in v) {
                when (ch) {
                    '"' -> append("\\\"")
                    '\\' -> append("\\\\")
                    '\n' -> append("\\n")
                    '\r' -> append("\\r")
                    '\t' -> append("\\t")
                    else -> append(ch)
                }
            }
            append('"')
        }
        is Double -> {
            if (v == Math.floor(v) && !v.isInfinite() && Math.abs(v) < 1e15) v.toLong().toString() else v.toString()
        }
        is Boolean -> v.toString()
        is List<*> -> v.joinToString(",", "[", "]") { toJson(it) }
        is Map<*, *> -> (v as Map<String, Any?>).entries.joinToString(",", "{", "}") { (k, x) -> "\"$k\":" + toJson(x) }
        else -> error("unexpected $v")
    }

    // MARK: - 1. Key coverage

    private fun childShape(parent: String, key: String): String? = when (key) {
        "label", "ph", "hl", "tt", "title", "hd", "ft", "text" -> "textObject"
        "items" -> if (parent == "input") "choiceItem" else "buttonObject"
        "cm", "actions" -> "buttonObject"
        "sw" -> "swipeActions"
        "ev" -> "events"
        "shr" -> "share"
        "as", "dialog" -> "dialog"
        "sheet" -> "sheet"
        "tb" -> "toolbar"
        "sr" -> "search"
        "ser" -> "chartSeries"
        "seg" -> if (parent == "chart") "chartSegment" else null
        "bnd" -> if (parent == "chart") "chartBand" else null
        "args" -> "textArg"
        "l", "t", "b" -> if (parent == "swipeActions") "buttonObject" else null
        "p" -> if (parent == "vector") "vecPath" else null
        "g" -> if (parent == "vector") "gradient" else null
        else -> null
    }

    private fun walkKeys(v: Any?, shape: String?, path: String, where: String, errs: MutableList<String>) {
        when (v) {
            is Map<*, *> -> {
                val m = v as Map<String, Any?>
                val t = m["t"] as? String
                val eff = t ?: shape
                if (eff != null) {
                    val keys = MatchWireDecoder.knownKeys[eff] ?: MatchWireDecoder.knownKeys["node"]!!
                    for (k in m.keys) {
                        if (k !in keys) errs.add("$where: $path: $k")
                    }
                }
                for ((k, x) in m) {
                    if (x == null) continue
                    if (k == "vecs" && x is Map<*, *>) {
                        for ((name, vec) in x) walkKeys(vec, "vector", "$path.vecs.$name", where, errs)
                        continue
                    }
                    if (k == "p" && eff == "slot") continue // free-form string map
                    if (k == "sh" && x is String) continue // shadow preset
                    val child = childShape(eff ?: "", k)
                    walkKeys(x, child, "$path.$k", where, errs)
                }
            }
            is List<*> -> for (x in v) walkKeys(x, shape, "$path[]", where, errs)
            else -> {}
        }
    }

    @Test
    fun keyCoverage() {
        val dir = vectorsDir ?: return // skipped: no vectors dir
        val errs = ArrayList<String>()
        for (f in dir.listFiles { file -> file.extension == "json" }!!.sorted()) {
            val root = MatchWireDecoder.parseValue(f.readText()) as? Map<*, *> ?: continue
            val cases = root["cases"] as? List<*> ?: continue
            for (c in cases) {
                val cm = c as? Map<*, *> ?: continue
                val screen = cm["screen"] ?: continue
                walkKeys(screen, "screen", "screen", "${f.name}/${cm["name"]}", errs)
            }
        }
        if (errs.isNotEmpty()) fail("unknown wire keys:\n" + errs.joinToString("\n"))
    }

    // MARK: - 2. Warm equals cold

    @Test
    fun warmEqualsCold() {
        val cs = cases()
        if (cs.isEmpty()) return // skipped: no vectors dir
        val warm = MatchWireDecoder()
        for (case in cs) {
            val w = warm.decode(case.json)
            val cold = MatchWireDecoder.decodeScreen(case.json)
            assertEquals(cold, w, "warm != cold for ${case.file}/${case.name}")
        }
    }

    // MARK: - 3. Identity reuse

    private fun childrenOf(n: MatchNode): List<MatchNode> = when (val k = n.kind) {
        is MatchNodeKind.Stack -> k.v.children ?: emptyList()
        is MatchNodeKind.Row -> k.v.children ?: emptyList()
        is MatchNodeKind.Button -> k.v.children ?: emptyList()
        is MatchNodeKind.ListNode -> k.v.children ?: emptyList()
        is MatchNodeKind.Chart -> k.v.children ?: emptyList()
        is MatchNodeKind.Canvas -> k.v.children ?: emptyList()
        else -> emptyList()
    }

    private fun allNodes(screen: MatchScreen): List<MatchNode> {
        val out = ArrayList<MatchNode>()
        fun visit(n: MatchNode) {
            out.add(n)
            for (c in childrenOf(n)) visit(c)
            n.popover?.forEach(::visit)
        }
        screen.lead?.let(::visit)
        (screen.peek + screen.body + screen.foot + screen.head).forEach(::visit)
        screen.back?.let(::visit)
        screen.toolbar?.let { (it.lead ?: emptyList()) + (it.trail ?: emptyList()) + (it.bottom ?: emptyList()) }.orEmpty().forEach(::visit)
        screen.sheet?.let { (it.body + it.foot).forEach(::visit) }
        screen.pages?.forEach { p ->
            p.body.forEach(::visit)
            p.foot?.forEach(::visit)
        }
        return out
    }

    private val synthetic = """
        {"v":1,"body":[
          {"t":"stack","gap":8,"c":[
            {"t":"text","v":"hello world","s":"title"},
            {"t":"row","gap":4,"c":[
              {"t":"text","v":"deep literal here","s":"body"},
              {"t":"image","i":"star","sz":24}
            ]},
            {"t":"button","a":"go","label":{"t":"text","k":"common.go","s":"button"},"s":"primary"}
          ]},
          {"t":"text","v":"footer note","s":"caption"}
        ]}
    """.trimIndent()

    @Test
    fun identityReuse() {
        val jsons = cases().map { it.json }.takeIf { it.isNotEmpty() } ?: listOf(synthetic)
        for (json in jsons) {
            val d = MatchWireDecoder()
            val a = d.decode(json)
            val b = d.decode(json)
            for (i in a.body.indices) {
                assertTrue(a.body[i] === b.body[i], "body[$i] not identical on identical re-decode")
            }
            for (i in a.foot.indices) assertTrue(a.foot[i] === b.foot[i])
            for (i in a.peek.indices) assertTrue(a.peek[i] === b.peek[i])
            if (a.lead != null) assertTrue(a.lead === b.lead)
        }
    }

    @Test
    fun oneChangeReuse() {
        val json = synthetic
        val needle = "deep literal here"
        val decoder = MatchWireDecoder()
        val before = decoder.decode(json)
        decoder.decode(json) // prime the table with final instances
        val old = decoder.decode(json)
        val changed = json.replace(needle, "deep literal CHANGED")
        val new = decoder.decode(changed)

        assertTrue(before.body.size == old.body.size)

        // Top level: the change is inside body[0]; body[1] must be the identical instance.
        assertTrue(new.body[1] === old.body[1], "unchanged top-level sibling not reused")
        assertTrue(new.body[0] !== old.body[0], "changed subtree root must be a new instance")

        // Drill the path: at every level exactly one child differs, the rest are === reused.
        var o = old.body[0]
        var nw = new.body[0]
        var guard = 0
        while (guard++ < 40) {
            val oc = childrenOf(o)
            val nc = childrenOf(nw)
            if (oc.isEmpty() || oc.size != nc.size) break
            val diffIdx = oc.indices.filter { oc[it] !== nc[it] }
            assertEquals(1, diffIdx.size, "expected exactly one changed child per level")
            o = oc[diffIdx[0]]
            nw = nc[diffIdx[0]]
        }
        assertTrue(guard > 2, "expected to drill at least one level of reuse")

        // Aggregate: most node instances in the new tree are old instances.
        val oldIds = IdentityHashMap<MatchNode, Boolean>()
        for (n in allNodes(old)) oldIds[n] = true
        val all = allNodes(new)
        val reused = all.count { oldIds.containsKey(it) }
        assertTrue(reused >= all.size - 4, "reused $reused of ${all.size}; path is only ~4 nodes long")
    }

    /** A toggle flipped back and forth, each state drawn twice: every decode after the first reuses all but the changed path. */
    @Test
    fun alternatingChangeKeepsReuse() {
        val a = synthetic
        val b = synthetic.replace("deep literal here", "deep literal CHANGED")
        val decoder = MatchWireDecoder()
        var prev = decoder.decode(a)
        for (round in 1..12) {
            val next = decoder.decode(if ((round / 2) % 2 == 0) a else b)
            val oldIds = IdentityHashMap<MatchNode, Boolean>()
            for (n in allNodes(prev)) oldIds[n] = true
            val all = allNodes(next)
            val reused = all.count { oldIds.containsKey(it) }
            assertTrue(reused >= all.size - 4, "round $round: reused $reused of ${all.size}")
            prev = next
        }
    }

    @Test
    fun changedArgumentIsNotReused() {
        // A count arriving (0 -> 26) changes only a text's args or its number: never the old node.
        fun screen(n: Int) = """{"v":1,"body":[{"t":"row","c":[{"t":"text","k":"common.trail_count_plural","s":"title","args":[{"i":$n}]},""" +
            """{"t":"text","n":[1,$n,0,0]},{"t":"text","k":"a.b","args":[{"n":[1,$n,0,1]},{"k":"x$n"}]}]}]}"""
        val decoder = MatchWireDecoder()
        decoder.decode(screen(0))
        val cold = MatchWireDecoder().decode(screen(26))
        val warm = decoder.decode(screen(26))
        assertEquals(cold, warm)
        val texts = (warm.body[0].kind as MatchNodeKind.Row).v.children!!.map { (it.kind as MatchNodeKind.Text).v }
        assertEquals(listOf(MatchTextArg.IntArg(26)), texts[0].args)
        assertEquals(26.0, texts[1].num?.get(1))
        assertEquals(MatchTextArg.Key("x26"), texts[2].args?.get(1))
    }

    // MARK: - 4. Perf print (no assert)

    @Test
    fun perfPrint() {
        val cs = cases()
        if (cs.isEmpty()) return // skipped: no vectors dir
        val biggest = cs.maxByOrNull { it.json.length }!!
        val json = biggest.json

        fun median(times: LongArray): Double {
            val sorted = times.sorted()
            return sorted[sorted.size / 2] / 1000.0
        }

        // warmup
        val warm = MatchWireDecoder()
        repeat(50) {
            warm.decode(json)
            MatchWireDecoder().decode(json)
        }

        val coldTimes = LongArray(200)
        for (i in coldTimes.indices) {
            val t0 = System.nanoTime()
            MatchWireDecoder().decode(json)
            coldTimes[i] = System.nanoTime() - t0
        }

        val d2 = MatchWireDecoder()
        d2.decode(json)
        val warmTimes = LongArray(200)
        for (i in warmTimes.indices) {
            val t0 = System.nanoTime()
            d2.decode(json)
            warmTimes[i] = System.nanoTime() - t0
        }

        // warm one-change: alternate between two variants differing in one deep boolean,
        // the "one toggle flipped" delta the engine is built for.
        val variant = run {
            val i = json.indexOf("true")
            if (i >= 0) json.substring(0, i) + "false" + json.substring(i + 4)
            else json.replaceFirst("\"v\":1", "\"v\":2", false)
        }
        val d3 = MatchWireDecoder()
        d3.decode(json)
        d3.decode(variant)
        val changeTimes = LongArray(200)
        var flip = false
        for (i in changeTimes.indices) {
            flip = !flip
            val src = if (flip) json else variant
            val t0 = System.nanoTime()
            d3.decode(src)
            changeTimes[i] = System.nanoTime() - t0
        }

        println(
            "perf ${biggest.file}/${biggest.name} (${json.length} chars): " +
                "cold=${median(coldTimes)}µs warm-identical=${median(warmTimes)}µs warm-one-change=${median(changeTimes)}µs"
        )
    }
}
