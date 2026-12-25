package match

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

// `<Canvas>`: the program a drawing travels as, and what it draws at a size. Pure Kotlin, a twin of
// packages/dev/web/canvas.js (which describes the grammar) and MUCanvasCore.swift: all three run
// packages/jsx/test/canvas.vectors.json. The view is views/MVCanvas.kt.

/** `t:"canvas"`: the drawing's program, and the nodes placed on it. */
data class MatchCanvas(val program: String, val children: List<MatchNode>? = null)

/** Path commands (`MLCZ`) and their numbers, two for each point. */
class MatchCanvasPath(val c: String, val n: DoubleArray)

class MatchCanvasGradient(val linear: Boolean, val n: DoubleArray, val offsets: DoubleArray, val colors: List<String>)

class MatchCanvasOp(
    val k: Char, val id: String = "", val n: DoubleArray = DoubleArray(0), val d: MatchCanvasPath? = null,
    val fill: String = "", val stroke: String = "", val w: Double = 1.0, val dash: DoubleArray = DoubleArray(0),
    val cap: String = "", val join: String = "", val miter: Double = 4.0, val evenOdd: Boolean = false,
    val wedge: Boolean = false, val drawIn: Boolean = false, val opacity: Double = 1.0, val trim: DoubleArray? = null,
    val radii: DoubleArray = DoubleArray(0), val move: DoubleArray? = null, val clip: DoubleArray? = null,
)

/** A paint once laid out: a colour, or a gradient with its line (x1 y1 x2 y2) or circle (cx cy r) in points. */
class MatchCanvasPaint(val color: String, val gradient: Int = -1, val at: DoubleArray = DoubleArray(0))

sealed interface MatchCanvasItem {
    class Fill(val d: MatchCanvasPath, val evenOdd: Boolean, val paint: MatchCanvasPaint, val opacity: Double) : MatchCanvasItem
    class Stroke(
        val d: MatchCanvasPath, val paint: MatchCanvasPaint, val w: Double, val dash: DoubleArray,
        val cap: String, val join: String, val miter: Double, val opacity: Double,
    ) : MatchCanvasItem
    class Clip(val d: MatchCanvasPath, val evenOdd: Boolean) : MatchCanvasItem
    object Pop : MatchCanvasItem
    /** Where the child at [index] sits: the point, and the share of the child left of and above it. */
    class Placed(val index: Int, val x: Double, val y: Double, val ax: Double, val ay: Double) : MatchCanvasItem
}

class MatchCanvasProgram(
    val viewBox: DoubleArray, val stretch: Boolean, val ms: Double,
    val gradients: List<MatchCanvasGradient>, val ops: List<MatchCanvasOp>,
) {
    /** What to show at [t] (0..1, already eased) on the way here from [from]. Steps are matched by id, else by
     *  position; numbers move when the shapes have the same parts, everything else is the new one's at once. */
    fun from(from: MatchCanvasProgram?, t: Double): MatchCanvasProgram {
        if (t >= 1) return this
        val byId = HashMap<String, MatchCanvasOp>()
        from?.ops?.forEach { if (it.id.isNotEmpty() && it.id !in byId) byId[it.id] = it }
        val moved = ops.mapIndexed { i, o ->
            val p = if (o.id.isNotEmpty()) byId[o.id] else from?.ops?.getOrNull(i)?.takeIf { it.id.isEmpty() }
            val to = o.trim ?: WHOLE
            if (p == null || p.k != o.k) {
                if (o.drawIn) o.with(trim = doubleArrayOf(to[0], mix(to[0], to[1], t))) else o
            } else {
                val d = o.d
                val pd = p.d
                MatchCanvasOp(
                    k = o.k, id = o.id, n = mix(p.n, o.n, t),
                    d = if (d != null && pd != null && pd.c == d.c) MatchCanvasPath(d.c, mix(pd.n, d.n, t)) else d,
                    fill = o.fill, stroke = o.stroke, w = mix(p.w, o.w, t), dash = mix(p.dash, o.dash, t),
                    cap = o.cap, join = o.join, miter = mix(p.miter, o.miter, t), evenOdd = o.evenOdd,
                    wedge = o.wedge, drawIn = o.drawIn, opacity = mix(p.opacity, o.opacity, t),
                    trim = if (p.trim != null || o.trim != null) mix(p.trim ?: WHOLE, to, t) else null,
                    radii = mix(p.radii, o.radii, t),
                    move = if (p.move != null || o.move != null) mix(p.move ?: still(o.move!!), o.move ?: still(p.move!!), t) else null,
                    clip = if (p.clip != null && o.clip != null) mix(p.clip, o.clip, t) else o.clip,
                )
            }
        }
        val grads = gradients.mapIndexed { i, g ->
            val p = from?.gradients?.getOrNull(i)
            if (p != null && p.linear == g.linear && p.offsets.size == g.offsets.size) {
                MatchCanvasGradient(g.linear, mix(p.n, g.n, t), mix(p.offsets, g.offsets, t), g.colors)
            } else g
        }
        return MatchCanvasProgram(if (from != null) mix(from.viewBox, viewBox, t) else viewBox, stretch, ms, grads, moved)
    }

    private class State(val m: DoubleArray, val l: DoubleArray, val o: Double, val clipped: Boolean)

    /** The drawing at a size, in points: a flat list to paint in order. */
    fun layout(width: Double, height: Double): List<MatchCanvasItem> {
        val out = ArrayList<MatchCanvasItem>()
        if (!(width > 0) || !(height > 0)) return out
        val (vx, vy, vw, vh) = viewBox
        val s = min(width / vw, height / vh)
        var st = if (stretch) {
            State(doubleArrayOf(width / vw, 0.0, 0.0, height / vh, -vx * width / vw, -vy * height / vh), doubleArrayOf(1.0, 0.0, 0.0, 1.0, 0.0, 0.0), 1.0, false)
        } else {
            State(doubleArrayOf(s, 0.0, 0.0, s, (width - vw * s) / 2 - vx * s, (height - vh * s) / 2 - vy * s), doubleArrayOf(s, 0.0, 0.0, s, 0.0, 0.0), 1.0, false)
        }
        val stack = ArrayList<State>()
        var dashes = 0.0
        var placed = 0
        for (op in ops) {
            val m = st.m
            val l = st.l
            if (op.k == ')') {
                if (st.clipped) out.add(MatchCanvasItem.Pop)
                st = stack.removeAt(stack.size - 1)
                continue
            }
            if (op.k == '(') {
                stack.add(st)
                var gm = m
                var gl = l
                op.move?.let { x ->
                    val r = x[2] * PI / 180
                    val lin = doubleArrayOf(cos(r) * x[3], sin(r) * x[3], -sin(r) * x[4], cos(r) * x[4], 0.0, 0.0)
                    gm = mul(mul(m, shift(x[0] + x[5], x[1] + x[6])), mul(lin, shift(-x[5], -x[6])))
                    gl = mul(l, lin)
                }
                val clip = Pen()
                var o = st.o * op.opacity.coerceIn(0.0, 1.0)
                val box = op.clip
                if (op.d != null) clip.map(op.d, gm)
                else if (box != null) {
                    // Clipped to nothing: nothing of it shows (a platform may read an empty clip as no clip).
                    if (box[2] > 0 && box[3] > 0) clip.rect(gm, gl, box, op.radii) else o = 0.0
                }
                st = State(gm, gl, o, !clip.isEmpty)
                if (st.clipped) out.add(MatchCanvasItem.Clip(clip.path(), op.evenOdd))
                continue
            }
            val n = op.n
            if (op.k == '@') {
                out.add(MatchCanvasItem.Placed(placed++, px(m, n[0], n[1]) + n[4], py(m, n[0], n[1]) + n[5], n[2], n[3]))
                continue
            }
            val o = st.o * op.opacity.coerceIn(0.0, 1.0)
            if (!(o > 0)) continue
            val pen = Pen()
            when (op.k) {
                'p' -> pen.map(op.d!!, m)
                'r' -> {
                    if (!(n[2] > 0) || !(n[3] > 0)) continue
                    pen.rect(m, l, n, op.radii)
                }
                else -> {
                    if (!(n[2] > 0)) continue
                    val sweep = if (op.k == 'c') 360.0 else n[4].coerceIn(-360.0, 360.0)
                    if (sweep == 0.0) continue
                    val cx = px(m, n[0], n[1])
                    val cy = py(m, n[0], n[1])
                    pen.arc(cx, cy, l, n[2], if (op.k == 'c') 0.0 else n[3], sweep, false)
                    if (op.wedge) pen.put('L', cx, cy)
                    if (op.wedge || op.k == 'c') pen.put('Z')
                }
            }
            val d = pen.path()
            val u = sqrt(abs(l[0] * l[3] - l[1] * l[2]))
            paint(op.fill, m, u)?.let { out.add(MatchCanvasItem.Fill(d, op.evenOdd, it, o)) }
            val stroke = paint(op.stroke, m, u)
            val w = min(op.w * u, 10000.0)
            if (stroke == null || !(w > 0)) continue
            var line = d
            if (op.trim != null) {
                val a = op.trim[0].coerceIn(0.0, 1.0)
                val b = op.trim[1].coerceIn(0.0, 1.0)
                if (b <= a) continue
                if (a > 0 || b < 1) line = trimmed(d, a, b)
                if (line.c.isEmpty()) continue
            }
            var dash = DoubleArray(op.dash.size) { op.dash[it] * u }
            val sum = dash.sum()
            if (!(sum > 0) || dash.any { it < 0 }) dash = DoubleArray(0)
            if (dash.size % 2 == 1) dash += dash
            if (dash.isNotEmpty()) {
                // A dash far shorter than its line is a million pieces to stroke: past the budget it is drawn solid.
                val pieces = length(line) / sum * op.dash.size
                if (dashes + pieces > MAX_DASHES) dash = DoubleArray(0) else dashes += pieces
            }
            out.add(MatchCanvasItem.Stroke(line, stroke, w, dash, op.cap, op.join, max(1.0, op.miter), o))
        }
        return out
    }

    private fun paint(token: String, m: DoubleArray, u: Double): MatchCanvasPaint? {
        if (token.isEmpty()) return null
        if (token[0] != '~') return MatchCanvasPaint(token)
        val i = token.substring(1).toIntOrNull() ?: return null
        val g = gradients.getOrNull(i) ?: return null
        val x = px(m, g.n[0], g.n[1])
        val y = py(m, g.n[0], g.n[1])
        return MatchCanvasPaint("", i, if (g.linear) doubleArrayOf(x, y, px(m, g.n[2], g.n[3]), py(m, g.n[2], g.n[3])) else doubleArrayOf(x, y, max(0.0, g.n[2] * u)))
    }

    /** Collects a path in points. */
    private class Pen {
        private val c = StringBuilder()
        private var n = DoubleArray(32)
        private var size = 0
        val isEmpty: Boolean get() = c.isEmpty()
        fun path() = MatchCanvasPath(c.toString(), n.copyOf(size))

        fun put(cmd: Char) { c.append(cmd) }
        fun put(cmd: Char, x: Double, y: Double) { c.append(cmd); add(x); add(y) }
        private fun add(v: Double) {
            if (size == n.size) n = n.copyOf(size * 2)
            n[size++] = v
        }

        fun map(d: MatchCanvasPath, m: DoubleArray) {
            c.append(d.c)
            for (i in 0 until d.n.size - 1 step 2) { add(px(m, d.n[i], d.n[i + 1])); add(py(m, d.n[i], d.n[i + 1])) }
        }

        /** A clockwise arc; angles in degrees from 12 o'clock; [l] turns and scales the radius. */
        fun arc(cx: Double, cy: Double, l: DoubleArray, r: Double, start: Double, sweep: Double, join: Boolean) {
            val parts = max(1, ceil(abs(sweep) / 90 - 1e-9).toInt())
            val step = (sweep / parts) * PI / 180
            val k = 4.0 / 3 * tan(step / 4)
            fun at(x: Double, y: Double) { add(cx + l[0] * x + l[2] * y); add(cy + l[1] * x + l[3] * y) }
            var a = start * PI / 180
            c.append(if (join) 'L' else 'M')
            at(r * sin(a), -r * cos(a))
            repeat(parts) {
                val b = a + step
                val s0 = sin(a); val c0 = cos(a); val s1 = sin(b); val c1 = cos(b)
                c.append('C')
                at(r * (s0 + k * c0), r * (-c0 + k * s0))
                at(r * (s1 - k * c1), r * (-c1 - k * s1))
                at(r * s1, -r * c1)
                a = b
            }
        }

        fun rect(m: DoubleArray, l: DoubleArray, b: DoubleArray, q: DoubleArray) {
            val xs = doubleArrayOf(b[0], b[0] + b[2], b[0] + b[2], b[0])
            val ys = doubleArrayOf(b[1], b[1], b[1] + b[3], b[1] + b[3])
            val cx = DoubleArray(4) { px(m, xs[it], ys[it]) }
            val cy = DoubleArray(4) { py(m, xs[it], ys[it]) }
            // Corners stay round when the box stretches: at most half of the drawn side.
            val sx = hypot(l[0], l[1]).let { if (it == 0.0) 1.0 else it }
            val sy = hypot(l[2], l[3]).let { if (it == 0.0) 1.0 else it }
            val most = min(hypot(cx[1] - cx[0], cy[1] - cy[0]) / sx, hypot(cx[3] - cx[0], cy[3] - cy[0]) / sy) / 2
            for (i in 0 until 4) {
                val r = max(0.0, min(most, if (q.size == 4) q[i] else q.getOrElse(0) { 0.0 }))
                if (r == 0.0) { put(if (i == 0) 'M' else 'L', cx[i], cy[i]); continue }
                val ix = if (i == 0 || i == 3) r else -r
                val iy = if (i < 2) r else -r
                arc(cx[i] + l[0] * ix + l[2] * iy, cy[i] + l[1] * ix + l[3] * iy, l, r, 270.0 + 90 * i, 90.0, i > 0)
            }
            put('Z')
        }
    }

    companion object {
        const val MAX_CHARS = 400_000
        const val MAX_OPS = 2000
        const val MAX_NUMBERS = 40_000
        const val MAX_GRADIENTS = 64
        const val MAX_STOPS = 32
        const val MAX_DEPTH = 16
        const val MAX_PLACED = 200
        const val MAX_DASH = 64
        const val MAX_DASHES = 20_000.0

        private val WHOLE = doubleArrayOf(0.0, 1.0)

        fun ease(t: Double): Double = if (t < 0.5) 4 * t * t * t else 1 - (-2 * t + 2).pow(3) / 2

        /** "name", "name@0.4" or "light/dark" for the scheme on screen: the colour and its alpha. */
        fun pick(token: String, dark: Boolean): Pair<String, Double> {
            val cut = token.indexOf('/')
            val one = if (cut < 0) token else if (dark) token.substring(cut + 1) else token.substring(0, cut)
            val at = one.indexOf('@')
            if (at < 0) return one to 1.0
            val alpha = one.substring(at + 1).toDoubleOrNull()
            return one.substring(0, at) to (if (alpha != null && alpha in 0.0..1.0) alpha else 1.0)
        }

        /** The program, or null when it is malformed or over a limit: then nothing is drawn. */
        fun parse(text: String): MatchCanvasProgram? {
            if (text.length > MAX_CHARS) return null
            val rd = Reader()
            var viewBox: DoubleArray? = null
            var stretch = false
            var ms = 0.0
            val grads = ArrayList<MatchCanvasGradient>()
            val ops = ArrayList<MatchCanvasOp>()
            var depth = 0
            var placed = 0
            for ((i, step) in text.split(';').withIndex()) {
                val fields = step.split('|')
                val kind = fields[0]
                if (i == 0) {
                    if (kind != "1") return null
                    for (j in 1 until fields.size) {
                        val v = fields[j].drop(1)
                        when (fields[j].firstOrNull()) {
                            'v' -> viewBox = rd.nums(v)
                            'f' -> stretch = v == "s"
                            'm' -> ms = (rd.nums(v)?.takeIf { it.size == 1 } ?: return null)[0].coerceIn(0.0, 2000.0)
                        }
                    }
                    if (viewBox?.size != 4 || !(viewBox[2] > 0) || !(viewBox[3] > 0)) return null
                    continue
                }
                if (kind == "gl" || kind == "gr") {
                    var n: DoubleArray? = null
                    var off: DoubleArray? = null
                    var col = emptyList<String>()
                    for (j in 1 until fields.size) {
                        val v = fields[j].drop(1)
                        when (fields[j].firstOrNull()) {
                            'b' -> n = rd.nums(v)
                            'o' -> off = rd.nums(v)
                            'c' -> col = v.split(' ')
                        }
                    }
                    if (n?.size != (if (kind == "gl") 4 else 3) || off == null || off.isEmpty() || off.size > MAX_STOPS || off.size != col.size) return null
                    grads.add(MatchCanvasGradient(kind == "gl", n, off, col))
                    if (grads.size > MAX_GRADIENTS) return null
                    continue
                }
                val want = when (kind) { "p", "(", ")" -> 0; "r" -> 4; "c" -> 3; "a" -> 5; "@" -> 6; else -> continue }
                val op = op(kind[0], fields, rd) ?: return null
                if (op.n.size != want || op.radii.size !in RADII || op.dash.size > MAX_DASH) return null
                if (op.k == 'p' && op.d == null) return null
                if (op.k == '(' && ++depth > MAX_DEPTH) return null
                if (op.k == ')' && --depth < 0) return null
                if (op.k == '@' && ++placed > MAX_PLACED) return null
                ops.add(op)
                if (ops.size > MAX_OPS) return null
            }
            return if (depth == 0) MatchCanvasProgram(viewBox!!, stretch, ms, grads, ops) else null
        }

        private val RADII = setOf(0, 1, 4)

        private fun op(k: Char, fields: List<String>, rd: Reader): MatchCanvasOp? {
            var o = MatchCanvasOp(k)
            for (j in 1 until fields.size) {
                val v = fields[j].drop(1)
                fun one(): Double? = rd.nums(v)?.takeIf { it.size == 1 }?.get(0)
                fun of(size: Int): DoubleArray? = rd.nums(v)?.takeIf { it.size == size }
                o = when (fields[j].firstOrNull()) {
                    'i' -> o.with(id = v)
                    'b' -> o.with(n = rd.nums(v) ?: return null)
                    'd' -> o.with(d = rd.path(v) ?: return null)
                    'f' -> o.with(fill = v)
                    's' -> o.with(stroke = v)
                    'k' -> o.with(dash = rd.nums(v) ?: return null)
                    'c' -> o.with(cap = v)
                    'j' -> o.with(join = v)
                    'e' -> o.with(evenOdd = true)
                    'z' -> o.with(wedge = true)
                    'u' -> o.with(drawIn = true)
                    'q' -> o.with(radii = rd.nums(v) ?: return null)
                    'x' -> o.with(move = of(7) ?: return null)
                    'r' -> o.with(clip = of(4) ?: return null)
                    't' -> o.with(trim = of(2) ?: return null)
                    'w' -> o.with(w = one() ?: return null)
                    'm' -> o.with(miter = one() ?: return null)
                    'o' -> o.with(opacity = one() ?: return null)
                    else -> o
                }
            }
            return o
        }

        private fun MatchCanvasOp.with(
            id: String = this.id, n: DoubleArray = this.n, d: MatchCanvasPath? = this.d, fill: String = this.fill, stroke: String = this.stroke,
            w: Double = this.w, dash: DoubleArray = this.dash, cap: String = this.cap, join: String = this.join, miter: Double = this.miter,
            evenOdd: Boolean = this.evenOdd, wedge: Boolean = this.wedge, drawIn: Boolean = this.drawIn, opacity: Double = this.opacity,
            trim: DoubleArray? = this.trim, radii: DoubleArray = this.radii, move: DoubleArray? = this.move, clip: DoubleArray? = this.clip,
        ) = MatchCanvasOp(k, id, n, d, fill, stroke, w, dash, cap, join, miter, evenOdd, wedge, drawIn, opacity, trim, radii, move, clip)

        /** Reads the numbers of one program and keeps their count. */
        private class Reader {
            var count = 0

            private fun digit(c: Char) = c in '0'..'9'

            /** Every number in the text, or null when something else is in it. */
            fun nums(s: String, from: Int = 0, to: Int = s.length): DoubleArray? {
                var out = DoubleArray(8)
                var size = 0
                var i = from
                while (true) {
                    while (i < to && (s[i] == ' ' || s[i] == ',')) i++
                    if (i >= to) return out.copyOf(size)
                    val start = i
                    if (s[i] == '+' || s[i] == '-') i++
                    val whole = i
                    while (i < to && digit(s[i])) i++
                    var digits = i > whole
                    if (i < to && s[i] == '.') {
                        val dot = ++i
                        while (i < to && digit(s[i])) i++
                        digits = digits || i > dot
                    }
                    if (!digits) return null
                    if (i < to && (s[i] == 'e' || s[i] == 'E')) {
                        var e = i + 1
                        if (e < to && (s[e] == '+' || s[e] == '-')) e++
                        val exp = e
                        while (e < to && digit(s[e])) e++
                        if (e == exp) return null
                        i = e
                    }
                    val v = s.substring(start, i).toDoubleOrNull() ?: return null
                    if (v.isInfinite() || v.isNaN() || ++count > MAX_NUMBERS) return null
                    if (size == out.size) out = out.copyOf(size * 2)
                    out[size++] = v.coerceIn(-1e7, 1e7)
                }
            }

            /** Absolute M L C Z with repeated numbers unrolled, or null. */
            fun path(s: String): MatchCanvasPath? {
                val c = StringBuilder()
                val runs = ArrayList<DoubleArray>()
                var i = 0
                while (i < s.length && (s[i] == ' ' || s[i] == ',')) i++
                while (i < s.length) {
                    val cmd = s[i++]
                    val start = i
                    while (i < s.length && (digit(s[i]) || s[i] in "eE., +-")) i++
                    val a = nums(s, start, i) ?: return null
                    if (cmd == 'Z') {
                        if (a.isNotEmpty() || c.isEmpty()) return null
                        c.append('Z')
                        continue
                    }
                    val each = when (cmd) { 'C' -> 6; 'M', 'L' -> 2; else -> return null }
                    if (a.isEmpty() || a.size % each != 0 || (c.isEmpty() && cmd != 'M')) return null
                    for (j in 0 until a.size / each) c.append(if (cmd == 'M' && j > 0) 'L' else cmd)
                    runs.add(a)
                }
                if (c.isEmpty()) return null
                val n = DoubleArray(runs.sumOf { it.size })
                var at = 0
                for (r in runs) { r.copyInto(n, at); at += r.size }
                return MatchCanvasPath(c.toString(), n)
            }
        }

        private fun mix(a: Double, b: Double, t: Double) = a + (b - a) * t
        private fun mix(a: DoubleArray, b: DoubleArray, t: Double) = if (a.size == b.size) DoubleArray(b.size) { mix(a[it], b[it], t) } else b
        /** No move at all, round the same origin as [x]. */
        private fun still(x: DoubleArray) = doubleArrayOf(0.0, 0.0, 0.0, 1.0, 1.0, x[5], x[6])

        // Matrices are [a, b, c, d, e, f], as in SVG and Core Graphics.
        private fun px(m: DoubleArray, x: Double, y: Double) = m[0] * x + m[2] * y + m[4]
        private fun py(m: DoubleArray, x: Double, y: Double) = m[1] * x + m[3] * y + m[5]
        private fun shift(x: Double, y: Double) = doubleArrayOf(1.0, 0.0, 0.0, 1.0, x, y)
        private fun mul(m: DoubleArray, n: DoubleArray) = doubleArrayOf(
            m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
            m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
            m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
        )

        /** Its length: exact for lines, the control polygon for curves (never shorter). */
        private fun length(d: MatchCanvasPath): Double {
            var len = 0.0
            var x = 0.0; var y = 0.0; var sx = 0.0; var sy = 0.0
            var i = 0
            fun to(nx: Double, ny: Double) { len += hypot(nx - x, ny - y); x = nx; y = ny }
            for (c in d.c) when (c) {
                'M' -> { x = d.n[i]; y = d.n[i + 1]; sx = x; sy = y; i += 2 }
                'L' -> { to(d.n[i], d.n[i + 1]); i += 2 }
                'C' -> { to(d.n[i], d.n[i + 1]); to(d.n[i + 2], d.n[i + 3]); to(d.n[i + 4], d.n[i + 5]); i += 6 }
                else -> to(sx, sy)
            }
            return len
        }

        /** Calls [line] for each straight piece (curves as 12), with whether it starts a new part. */
        private inline fun pieces(d: MatchCanvasPath, line: (Double, Double, Double, Double, Boolean) -> Unit) {
            var x = 0.0; var y = 0.0; var sx = 0.0; var sy = 0.0
            var i = 0
            var start = true
            for (c in d.c) {
                if (c == 'M') { x = d.n[i]; y = d.n[i + 1]; sx = x; sy = y; i += 2; start = true; continue }
                val count = if (c == 'C') 12 else 1
                val x0 = x; val y0 = y
                for (s in 1..count) {
                    var nx = sx; var ny = sy
                    if (c == 'L') { nx = d.n[i]; ny = d.n[i + 1] }
                    if (c == 'C') {
                        val t = s / 12.0
                        val u = 1 - t
                        nx = u * u * u * x0 + 3 * u * u * t * d.n[i] + 3 * u * t * t * d.n[i + 2] + t * t * t * d.n[i + 4]
                        ny = u * u * u * y0 + 3 * u * u * t * d.n[i + 1] + 3 * u * t * t * d.n[i + 3] + t * t * t * d.n[i + 5]
                    }
                    line(x, y, nx, ny, start)
                    start = false
                    x = nx; y = ny
                }
                if (c == 'L') i += 2 else if (c == 'C') i += 6 else start = true
            }
        }

        /** The part of the path between two shares of its length, curves as short lines. */
        private fun trimmed(d: MatchCanvasPath, from: Double, to: Double): MatchCanvasPath {
            var total = 0.0
            pieces(d) { x0, y0, x1, y1, _ -> total += hypot(x1 - x0, y1 - y0) }
            val a = from * total
            val b = to * total
            var at = 0.0
            var open = false
            val pen = Pen()
            pieces(d) { x0, y0, x1, y1, start ->
                if (start) open = false
                val len = hypot(x1 - x0, y1 - y0)
                val end = at + len
                if (len > 0 && end > a && at < b) {
                    val t0 = max(0.0, (a - at) / len)
                    val t1 = min(1.0, (b - at) / len)
                    if (!open) { pen.put('M', mix(x0, x1, t0), mix(y0, y1, t0)); open = true }
                    pen.put('L', mix(x0, x1, t1), mix(y0, y1, t1))
                }
                at = end
            }
            return pen.path()
        }
    }
}
