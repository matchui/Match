package match.views

import android.animation.ValueAnimator
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.provider.Settings
import android.view.View
import android.view.animation.LinearInterpolator
import match.MatchCanvasItem
import match.MatchCanvasPaint
import match.MatchCanvasPath
import match.MatchCanvasProgram
import match.MatchNode
import match.MatchNodeKind

/** Paints what [MatchCanvasProgram.layout] gives: every decision about the drawing is made there. */
class MVCanvasView(private val host: MVNodeView) : View(host.context) {
    private class Step(val path: Path, val paint: Paint?, val pop: Boolean = false)

    private var steps: List<Step> = emptyList()
    var spots: List<MatchCanvasItem.Placed> = emptyList()
        private set
    private var laidOut: MatchCanvasProgram? = null
    private var laidW = -1f
    private var laidH = -1f

    /** Lays the program out for a size, in px. */
    fun prepare(program: MatchCanvasProgram?, w: Float, h: Float) {
        if (program === laidOut && w == laidW && h == laidH) return
        laidOut = program; laidW = w; laidH = h
        val px = MV.dp(1f)
        val items = program?.layout((w / px).toDouble(), (h / px).toDouble()).orEmpty()
        spots = items.filterIsInstance<MatchCanvasItem.Placed>()
        val dark = dark()
        steps = if (program == null) emptyList() else items.mapNotNull { step(it, program, dark, px) }
        invalidate()
    }

    /** The scheme the theme is for, which a screen may fix (`scheme="dark"`) whatever the phone is set to. */
    private fun dark(): Boolean = host.ctx.theme.tones["ink"]?.let { Color.luminance(it) > 0.5f }
        ?: (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)

    fun forget() { laidOut = null; laidW = -1f }

    private fun step(it: MatchCanvasItem, program: MatchCanvasProgram, dark: Boolean, px: Float): Step? = when (it) {
        is MatchCanvasItem.Placed -> null
        is MatchCanvasItem.Pop -> Step(EMPTY, null, pop = true)
        is MatchCanvasItem.Clip -> Step(path(it.d, it.evenOdd, px), null)
        is MatchCanvasItem.Fill -> paint(it.paint, it.opacity, program, dark, px)?.let { p -> Step(path(it.d, it.evenOdd, px), p) }
        is MatchCanvasItem.Stroke -> paint(it.paint, it.opacity, program, dark, px)?.let { p ->
            p.style = Paint.Style.STROKE
            p.strokeWidth = it.w.toFloat() * px
            p.strokeCap = when (it.cap) { "r" -> Paint.Cap.ROUND; "s" -> Paint.Cap.SQUARE; else -> Paint.Cap.BUTT }
            p.strokeJoin = when (it.join) { "r" -> Paint.Join.ROUND; "b" -> Paint.Join.BEVEL; else -> Paint.Join.MITER }
            p.strokeMiter = it.miter.toFloat()
            if (it.dash.isNotEmpty()) p.pathEffect = DashPathEffect(FloatArray(it.dash.size) { i -> it.dash[i].toFloat() * px }, 0f)
            Step(path(it.d, false, px), p)
        }
    }

    private fun path(d: MatchCanvasPath, evenOdd: Boolean, px: Float) = Path().apply {
        if (evenOdd) fillType = Path.FillType.EVEN_ODD
        var i = 0
        fun v() = d.n[i++].toFloat() * px
        for (c in d.c) when (c) {
            'M' -> moveTo(v(), v())
            'L' -> lineTo(v(), v())
            'C' -> cubicTo(v(), v(), v(), v(), v(), v())
            else -> close()
        }
    }

    private fun color(token: String, dark: Boolean): Int? {
        val (name, alpha) = MatchCanvasProgram.pick(token, dark)
        val c = MV.color(host.ctx.theme, name) ?: return null
        return Color.argb((Color.alpha(c) * alpha).toInt(), Color.red(c), Color.green(c), Color.blue(c))
    }

    /** Null for a colour the theme doesn't know: that shape is left out, the rest is drawn. */
    private fun paint(it: MatchCanvasPaint, opacity: Double, program: MatchCanvasProgram, dark: Boolean, px: Float): Paint? {
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        if (it.gradient < 0) {
            val c = color(it.color, dark) ?: return null
            p.color = c
            p.alpha = (Color.alpha(c) * opacity).toInt()
            return p
        }
        val g = program.gradients[it.gradient]
        var colors = IntArray(g.colors.size) { i -> color(g.colors[i], dark) ?: return null }
        // Android wants two stops at least, and offsets that never go back.
        var last = 0f
        var offsets = FloatArray(g.offsets.size) { i -> g.offsets[i].toFloat().coerceIn(0f, 1f).coerceAtLeast(last).also { v -> last = v } }
        if (colors.size == 1) { colors = intArrayOf(colors[0], colors[0]); offsets = floatArrayOf(0f, 1f) }
        val a = FloatArray(it.at.size) { i -> it.at[i].toFloat() * px }
        p.color = Color.BLACK
        p.alpha = (255 * opacity).toInt()
        p.shader = if (g.linear) LinearGradient(a[0], a[1], a[2], a[3], colors, offsets, Shader.TileMode.CLAMP)
        else RadialGradient(a[0], a[1], a[2].coerceAtLeast(0.001f), colors, offsets, Shader.TileMode.CLAMP)
        return p
    }

    override fun onDraw(canvas: Canvas) {
        val whole = canvas.save()
        canvas.clipRect(0, 0, width, height)
        for (s in steps) when {
            s.pop -> canvas.restore()
            s.paint == null -> { canvas.save(); canvas.clipPath(s.path) }
            else -> canvas.drawPath(s.path, s.paint)
        }
        canvas.restoreToCount(whole)
    }

    private companion object { val EMPTY = Path() }
}

class MVCanvasContent(host: MVNodeView) : MVContent(host) {
    private val view = MVCanvasView(host)
    private var text: String? = null
    private var target: MatchCanvasProgram? = null
    /** What is on screen: between two drawings while one becomes the other. */
    private var now: MatchCanvasProgram? = null
    private var anim: ValueAnimator? = null
    private var fixedH = false
    private var fixedW = false
    private var box = floatArrayOf(0f, 0f, 0f, 0f)

    init {
        host.addView(view)
        // A view leaving the screen stops where it was going.
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {}
            override fun onViewDetachedFromWindow(v: View) { anim?.end() }
        })
    }

    override fun configure(node: MatchNode) {
        val k = node.kind as? MatchNodeKind.Canvas ?: return
        fixedW = node.w != null
        fixedH = node.h != null
        view.forget()
        if (text != k.v.program) {
            text = k.v.program
            val next = MatchCanvasProgram.parse(k.v.program)
            val before = now
            anim?.cancel()
            anim = null
            target = next
            now = next
            if (next != null && next.ms > 0 && motion() && (before != null || next.ops.any { it.drawIn })) move(before, next)
        }
        host.setKids(k.v.children.orEmpty(), childEnv())
        if (box[2] > 0) show()
    }

    private fun motion() = Settings.Global.getFloat(view.context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f

    private fun move(before: MatchCanvasProgram?, next: MatchCanvasProgram) {
        now = next.from(before, 0.0)
        anim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = next.ms.toLong()
            interpolator = LinearInterpolator()
            addUpdateListener {
                now = next.from(before, MatchCanvasProgram.ease((it.animatedValue as Float).toDouble()))
                show()
            }
            start()
        }
    }

    override fun traitsChanged() { view.forget(); show() }

    override val greedyW: Boolean get() = !fixedW
    override val heightDependent: Boolean get() = fixedH

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val vb = target?.viewBox
        val w = p.w ?: MV.dp((vb?.get(2) ?: 0.0).toFloat())
        val h = if (fixedH && p.h != null) p.h!! else if (vb == null) 0f else (w * vb[3] / vb[2]).toFloat()
        return w to h
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        box = floatArrayOf(x, y, w, h)
        view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
        show()
    }

    private fun show() {
        val (x, y, w, h) = box
        view.prepare(now, w, h)
        val spots = view.spots
        for ((i, kid) in kids.withIndex()) {
            val at = spots.getOrNull(i)
            kid.visibility = if (at == null) View.GONE else View.VISIBLE
            if (at == null) continue
            val s = kid.measureNode(MVProposal(w, null))
            kid.place(x + MV.dp(at.x) - s.first * at.ax.toFloat(), y + MV.dp(at.y) - s.second * at.ay.toFloat(), s.first, s.second)
        }
    }
}
