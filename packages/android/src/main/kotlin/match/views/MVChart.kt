package match.views

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import match.MatchChartDomain
import match.MatchNode
import match.MatchNodeKind
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// MARK: - Chart: bar (progress), ring (with centred children), line/area (compose MatchChartPrimitive /
// MatchLineAreaChart): one canvas view; line/area draw their axis labels on the same canvas.
// A line also takes coloured stretches (`seg`), bands (`bnd`) and a scrub callout (`scl`/`ska`), as
// MUChartLayers.swift; the scrub yields to the page when a drag turns out vertical.

class MVChartView(host: MVNodeView) : View(host.context) {
    var kind = "bar"
    var pct = 0f
    var accent = Color.WHITE
    var track = Color.GRAY
    var strokePx = 0f
    var pts: List<Double> = emptyList()
    var area = false
    var dot = false
    var grid = 3
    var xLabels: List<String> = emptyList()
    var yLabels: List<String> = emptyList()
    var plotH = 0f
    var yLabelW = 0f
    var scrubAction: String? = null
    var onScrub: (String, String) -> Unit = { _, _ -> }
    var domain: MatchChartDomain? = null
    /** Resolved stretches. */
    var segments: List<Seg> = emptyList()
    /** Resolved bands: from, to, colour, label. */
    var bands: List<Band> = emptyList()
    var scrubLabels: List<String> = emptyList()
    /** The chart scrubs by point (`scl`/`ska`); [scrubIndexAction] hears the index. */
    var scrubs = false
    var scrubIndexAction: String? = null
    private var scrub: Float? = null
    private var scrubIdx: Int? = null
    private var downX = 0f
    private var downY = 0f
    private var claimed = false
    private val slop = ViewConfiguration.get(host.context).scaledTouchSlop
    val labelPaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG)
    private val calloutPaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        typeface = MV.typeface(700, false)
    }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val path = Path()
    private val fillPath = Path()
    private val dash = android.graphics.DashPathEffect(floatArrayOf(8f, 10f), 0f)
    private var shaderKey = 0L
    private var shader: android.graphics.Shader? = null

    data class Band(val from: Double, val to: Double, val color: Int, val label: String?)
    data class Seg(val from: Int, val to: Int, val color: Int, val dash: Boolean)
    private val segDash = android.graphics.DashPathEffect(floatArrayOf(MV.dp(4f), MV.dp(4f)), 0f)

    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (scrubs) return scrubTouch(e)
        val action = scrubAction ?: return false
        val plotW = width - yLabelW
        if (plotW <= 0) return false
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                val f = (e.x / plotW).coerceIn(0f, 1f)
                scrub = f
                invalidate()
                onScrub(action, String.format(java.util.Locale.US, "%.3f", f))
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> { scrub = null; invalidate() }
        }
        return true
    }

    /** The point scrub: on at the touch, the chart's once the drag goes sideways, the page's once it goes up or down. */
    private fun scrubTouch(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = e.x; downY = e.y; claimed = false
                scrubTo(e.x)
            }
            MotionEvent.ACTION_MOVE -> {
                if (!claimed) {
                    val dx = abs(e.x - downX); val dy = abs(e.y - downY)
                    if (dy > slop && dy > dx) { endScrub(); return false }
                    if (dx > slop) { claimed = true; parent?.requestDisallowInterceptTouchEvent(true) }
                }
                scrubTo(e.x)
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> endScrub()
        }
        return true
    }

    private fun scrubTo(x: Float) {
        val plotW = width - yLabelW
        if (pts.size < 2 || plotW <= 0) return
        val i = ((x.coerceIn(0f, plotW) / plotW) * (pts.size - 1)).roundToInt().coerceIn(0, pts.size - 1)
        if (i == scrubIdx) return
        scrubIdx = i
        invalidate()
        scrubIndexAction?.let { onScrub(it, i.toString()) }
    }

    private fun endScrub() {
        if (scrubIdx == null) return
        scrubIdx = null
        invalidate()
        scrubIndexAction?.let { onScrub(it, "-1") }
    }

    override fun onDraw(canvas: Canvas) {
        when (kind) {
            "ring" -> {
                val half = strokePx / 2
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = strokePx
                paint.strokeCap = Paint.Cap.ROUND
                paint.color = track
                canvas.drawArc(half, half, width - half, height - half, 0f, 360f, false, paint)
                paint.color = accent
                canvas.drawArc(half, half, width - half, height - half, -90f, 360f * pct, false, paint)
                paint.style = Paint.Style.FILL
            }
            "line", "area" -> drawLine(canvas)
            else -> {
                val r = height / 2f
                paint.color = track
                canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), r, r, paint)
                if (pct > 0) {
                    paint.color = accent
                    val fw = max(width * pct, minOf(height.toFloat(), width * pct))
                    canvas.drawRoundRect(0f, 0f, fw, height.toFloat(), r, r, paint)
                }
            }
        }
    }

    private fun alpha(c: Int, a: Float) = Color.argb((a * 255).toInt(), Color.red(c), Color.green(c), Color.blue(c))
    private fun opaque(c: Int) = c or (0xFF shl 24)

    private fun drawLine(canvas: Canvas) {
        val plotW = width - yLabelW
        val h = plotH
        if (pts.size >= 2 && plotW > 0) {
            var minV = pts.min(); var maxV = pts.max()
            when (val d = domain) {
                is MatchChartDomain.Range -> { minV = d.lo; maxV = d.hi }
                MatchChartDomain.Padded -> { val pad = max(maxV - minV, 1e-6) * 0.1; minV -= pad; maxV += pad }
                null -> {}
            }
            val span = max(maxV - minV, 1e-6)
            val padY = MV.dp(12f)
            val ph = h - padY * 2
            val xOf = { i: Int -> plotW * i / (pts.size - 1) }
            val yOf = { v: Double -> padY + ph * (1f - ((v.coerceIn(minV, maxV) - minV) / span).toFloat()) }
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = MV.dp(1f)
            paint.pathEffect = dash
            paint.color = track
            for (i in 0 until grid) {
                val y = padY + ph * i / max(grid - 1, 1)
                canvas.drawLine(0f, y, plotW, y, paint)
            }
            paint.pathEffect = null
            drawBands(canvas, plotW, yOf)
            path.reset()
            var lx = 0f; var ly = 0f; var fx = 0f
            for ((i, v) in pts.withIndex()) {
                val x = xOf(i)
                val y = yOf(v)
                if (i == 0) { path.moveTo(x, y); fx = x } else path.lineTo(x, y)
                lx = x; ly = y
            }
            if (area && segments.isNotEmpty()) {
                paint.style = Paint.Style.FILL
                for ((from, to, col) in segments) {
                    val lo = max(0, from); val hi = minOf(pts.size - 1, to)
                    if (hi <= lo) continue
                    fillPath.reset()
                    fillPath.moveTo(xOf(lo), h)
                    for (i in lo..hi) fillPath.lineTo(xOf(i), yOf(pts[i]))
                    fillPath.lineTo(xOf(hi), h); fillPath.close()
                    paint.color = col
                    canvas.drawPath(fillPath, paint)
                }
            } else if (area) {
                fillPath.set(path)
                fillPath.lineTo(lx, h); fillPath.lineTo(fx, h); fillPath.close()
                val key = (accent.toLong() shl 32) xor h.toBits().toLong()
                if (shader == null || key != shaderKey) {
                    shader = android.graphics.LinearGradient(0f, padY, 0f, h, alpha(accent, 0.28f), alpha(accent, 0.02f), android.graphics.Shader.TileMode.CLAMP)
                    shaderKey = key
                }
                paint.style = Paint.Style.FILL
                paint.color = Color.BLACK // opaque: the paint's alpha would scale the shader's
                paint.shader = shader
                canvas.drawPath(fillPath, paint)
                paint.shader = null
            }
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = strokePx
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeJoin = Paint.Join.ROUND
            paint.color = accent
            if (segments.isEmpty()) canvas.drawPath(path, paint) else {
                // The plain line only where no stretch covers it: a stretch draws its own part.
                val covered = BooleanArray(pts.size - 1)
                for (sg in segments) for (e in max(0, sg.from) until minOf(sg.to, covered.size)) covered[e] = true
                fillPath.reset()
                var open = false
                for (e in covered.indices) {
                    if (covered[e]) { open = false; continue }
                    if (!open) { fillPath.moveTo(xOf(e), yOf(pts[e])); open = true }
                    fillPath.lineTo(xOf(e + 1), yOf(pts[e + 1]))
                }
                canvas.drawPath(fillPath, paint)
            }
            for (sg in segments) {
                val lo = max(0, sg.from); val hi = minOf(pts.size - 1, sg.to)
                if (hi <= lo) continue
                fillPath.reset()
                fillPath.moveTo(xOf(lo), yOf(pts[lo]))
                for (i in lo + 1..hi) fillPath.lineTo(xOf(i), yOf(pts[i]))
                paint.color = opaque(sg.color)
                paint.pathEffect = if (sg.dash) segDash else null
                canvas.drawPath(fillPath, paint)
            }
            paint.pathEffect = null
            paint.style = Paint.Style.FILL
            val f = scrub
            val si = scrubIdx
            if (si != null && si in pts.indices) {
                drawScrub(canvas, xOf(si), yOf(pts[si]), si)
            } else if (f != null) {
                val idx = (f * (pts.size - 1)).roundToInt().coerceIn(0, pts.size - 1)
                val x = xOf(idx)
                val y = yOf(pts[idx])
                paint.color = alpha(accent, 0.5f); paint.strokeWidth = MV.dp(1.5f)
                canvas.drawLine(x, padY, x, h - padY, paint)
                paint.color = alpha(accent, 0.24f); canvas.drawCircle(x, y, MV.dp(9f), paint)
                paint.color = accent; canvas.drawCircle(x, y, MV.dp(4f), paint)
            } else if (dot) {
                paint.color = alpha(accent, 0.22f); canvas.drawCircle(lx, ly, MV.dp(12f), paint)
                paint.color = accent; canvas.drawCircle(lx, ly, MV.dp(4f), paint)
            }
        }
        // Labels: y down the right edge spaced between top and bottom, x along the bottom spaced between.
        val fm = labelPaint.fontMetrics
        val lh = fm.descent - fm.ascent
        if (yLabels.isNotEmpty()) {
            val x0 = width - yLabelW + MV.dp(8f)
            for ((i, l) in yLabels.withIndex()) {
                val top = if (yLabels.size == 1) 0f else (h - lh) * i / (yLabels.size - 1)
                canvas.drawText(l, x0, top - fm.ascent, labelPaint)
            }
        }
        if (xLabels.isNotEmpty()) {
            val top = h + MV.dp(6f)
            for ((i, l) in xLabels.withIndex()) {
                val lw = labelPaint.measureText(l)
                val x = if (xLabels.size == 1) 0f else (width - lw) * i / (xLabels.size - 1)
                canvas.drawText(l, x, top - fm.ascent, labelPaint)
            }
        }
    }

    /** Each band filled across the plot (a fully opaque colour drawn faint), its label at the trailing edge. */
    private fun drawBands(canvas: Canvas, plotW: Float, yOf: (Double) -> Float) {
        if (bands.isEmpty()) return
        val fm = labelPaint.fontMetrics
        for (b in bands) {
            val top = yOf(max(b.from, b.to)); val bottom = yOf(minOf(b.from, b.to))
            if (bottom - top < 0.5f) continue
            paint.style = Paint.Style.FILL
            paint.color = if (Color.alpha(b.color) == 255) alpha(b.color, 0.12f) else b.color
            canvas.drawRect(0f, top, plotW, bottom, paint)
            val l = b.label ?: continue
            if (l.isEmpty() || fm.descent - fm.ascent > bottom - top + 2) continue
            canvas.drawText(l, plotW - labelPaint.measureText(l) - MV.dp(4f), top + MV.dp(1f) - fm.ascent, labelPaint)
        }
    }

    /** The colour the line has at point [i]. */
    private fun colorAt(i: Int): Int {
        for (sg in segments.asReversed()) if (i in sg.from..sg.to) return opaque(sg.color)
        return accent
    }

    /** A guide, a dot, and an always-dark callout with white words over the point (under it with no room above). */
    private fun drawScrub(canvas: Canvas, x: Float, y: Float, i: Int) {
        val ink = colorAt(i)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = MV.dp(1f)
        paint.color = alpha(labelPaint.color, 0.6f)
        canvas.drawLine(x, 0f, x, plotH, paint)
        paint.style = Paint.Style.FILL
        paint.color = alpha(ink, 0.22f); canvas.drawCircle(x, y, MV.dp(9f), paint)
        paint.color = ink; canvas.drawCircle(x, y, MV.dp(4f), paint)
        val text = scrubLabels.getOrNull(i)?.takeIf { it.isNotEmpty() } ?: return
        calloutPaint.textSize = MV.sp(12f)
        val lines = text.split('\n')
        val fm = calloutPaint.fontMetrics
        val lh = fm.descent - fm.ascent
        val padX = MV.dp(8f); val padY = MV.dp(5f)
        val w = lines.maxOf { calloutPaint.measureText(it) } + padX * 2
        val bh = lh * lines.size + padY * 2
        var top = y - MV.dp(14f) - bh
        if (top < 0) top = minOf(y + MV.dp(14f), plotH - bh)
        val left = (x - w / 2).coerceIn(0f, max(width - w, 0f))
        paint.color = Color.rgb(0x1B, 0x1F, 0x1C)
        paint.setShadowLayer(MV.dp(4f), 0f, MV.dp(2f), Color.argb(77, 0, 0, 0))
        val r = MV.dp(6f)
        canvas.drawRoundRect(RectF(left, top, left + w, top + bh), r, r, paint)
        paint.clearShadowLayer()
        for ((li, l) in lines.withIndex()) canvas.drawText(l, left + padX, top + padY + lh * li - fm.ascent, calloutPaint)
    }
}

class MVChartContent(host: MVNodeView) : MVContent(host) {
    private val view = MVChartView(host)
    private var heightPx = MV.dp(6f)
    private var sizePx = 0f
    private var kindName = "bar"

    init { host.addView(view) }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Chart) return
        val ch = k.v
        kindName = ch.kind ?: "bar"
        view.kind = kindName
        view.pct = (ch.value ?: 0.0).coerceIn(0.0, 1.0).toFloat()
        view.accent = MV.color(ctx.theme, ch.color) ?: MV.tone(ctx.theme, node.tone) ?: MV.tone(ctx.theme, "green") ?: Color.WHITE
        view.track = MV.color(ctx.theme, ch.bg) ?: MV.tone(ctx.theme, "line") ?: Color.GRAY
        when (kindName) {
            "ring" -> {
                sizePx = MV.dp((ch.size ?: 88.0).toFloat())
                view.strokePx = MV.dp((ch.strokeWidth ?: 8.0).toFloat())
                host.setKids(ch.children ?: emptyList(), childEnv(), false, 0.5f to 0.5f)
            }
            "line", "area" -> {
                view.pts = ch.points ?: ch.series?.firstOrNull()?.points ?: emptyList()
                view.area = kindName == "area" || ch.area == true
                view.dot = ch.dot == true
                view.grid = ch.grid ?: 3
                view.strokePx = MV.dp((ch.strokeWidth ?: 2.0).toFloat())
                view.xLabels = ch.xLabels ?: emptyList()
                view.yLabels = ch.yLabels ?: emptyList()
                view.labelPaint.textSize = MV.sp(11f)
                view.labelPaint.typeface = MV.typeface(500, false)
                view.labelPaint.color = MV.tone(ctx.theme, "dim") ?: Color.GRAY
                view.plotH = MV.dp((ch.h ?: 140.0).toFloat())
                view.yLabelW = if (view.yLabels.isEmpty()) 0f else MV.dp(8f) + view.yLabels.maxOf { view.labelPaint.measureText(it) }
                view.domain = ch.domain
                view.segments = ch.segments.orEmpty().mapNotNull { s ->
                    MV.color(ctx.theme, s.color)?.let { MVChartView.Seg(s.from, s.to, it, s.dash == true) }
                }
                view.bands = ch.bands.orEmpty().map { b ->
                    MVChartView.Band(b.from, b.to, MV.color(ctx.theme, b.color) ?: view.accent, b.label)
                }
                view.scrubs = ch.scrubs
                view.scrubLabels = ch.scrubLabels.orEmpty()
                view.scrubIndexAction = ch.scrubAction
                val tap = node.tap
                view.scrubAction = tap?.action
                view.onScrub = ctx.onTap
            }
            else -> heightPx = MV.dp((ch.h ?: 6.0).toFloat())
        }
        view.invalidate()
    }

    override val greedyW: Boolean get() = kindName != "ring"
    override val ignoresSurface: Boolean get() = kindName != "ring"

    override fun measure(p: MVProposal): Pair<Float, Float> = when (kindName) {
        "ring" -> sizePx to sizePx
        "line", "area" -> {
            val fm = view.labelPaint.fontMetrics
            (p.w ?: MV.dp(100f)) to (view.plotH + if (view.xLabels.isEmpty()) 0f else MV.dp(6f) + kotlin.math.ceil(fm.descent - fm.ascent))
        }
        else -> (p.w ?: MV.dp(100f)) to heightPx
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        when (kindName) {
            "ring" -> {
                view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
                // The children as a centred column inside the ring.
                var total = 0f
                val sizes = kids.map { it.measureNode(MVProposal(w, null)).also { s -> total += s.second } }
                var cy = y + (h - total) / 2
                for ((i, k) in kids.withIndex()) {
                    val s = sizes[i]
                    k.place(x + (w - s.first) / 2, cy, s.first, s.second)
                    cy += s.second
                }
            }
            "line", "area" -> view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
            else -> view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + heightPx).toInt())
        }
    }
}
