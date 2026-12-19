package match.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import match.MatchButton
import match.MatchChart
import match.MatchNode
import match.MatchNodeKind
import match.MatchRow
import match.MatchScreen
import match.MatchStack
import match.MatchText
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Pure Android `Canvas` renderer for Match Wire v1 home screen widgets.
 *
 * Renders a [MatchScreen] widget tree into a density-scaled [Bitmap] with zero third-party
 * dependencies (no Jetpack Compose / Glance compiler plugin required), supporting:
 * - Solid and linear-gradient widget backgrounds with rounded corners
 * - `stack` (`v`, `h`, `z`), `row`, `spacer`, `divider`
 * - `text` (Match styles, sizes, weights, mono/serif/sans, tones, hex colors, alignment, maxLines)
 * - `button` (chip / primary / plain pills)
 * - `chart` (`bar`, `ring`, `bars`, `line`, `area`)
 */
class MatchWidgetCanvasRenderer(private val context: Context) {
    private val density: Float = context.resources.displayMetrics.density

    private fun dp(v: Double): Float = (v * density).toFloat()
    private fun dp(v: Float): Float = v * density

    fun render(
        screen: MatchScreen,
        widthDp: Int,
        heightDp: Int,
        isDark: Boolean = screen.scheme != "light",
        cornerRadiusDp: Float = 20f,
    ): Bitmap {
        val wPx = max(1, (widthDp * density).roundToInt())
        val hPx = max(1, (heightDp * density).roundToInt())
        val bitmap = Bitmap.createBitmap(wPx, hPx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)

        val rootRect = RectF(0f, 0f, wPx.toFloat(), hPx.toFloat())
        val clipPath = Path().apply {
            addRoundRect(rootRect, dp(cornerRadiusDp), dp(cornerRadiusDp), Path.Direction.CW)
        }
        canvas.save()
        canvas.clipPath(clipPath)

        // Widget background
        drawBackground(canvas, rootRect, screen.bg, null, isDark, dp(cornerRadiusDp))

        // Inner content box
        val pad = dp((screen.widget?.pad ?: 14.0))
        val contentRect = RectF(pad, pad, wPx - pad, hPx - pad)
        drawVerticalChildren(canvas, screen.body, contentRect, 0f, "leading", "start", isDark)

        canvas.restore()
        return bitmap
    }

    private fun drawNode(canvas: Canvas, node: MatchNode, rect: RectF, isDark: Boolean) {
        if (node.hidden == true) return
        if (rect.width() <= 0f || rect.height() <= 0f) return

        val radius = dp((node.radius ?: if (node.surface != null) 12.0 else 0.0))
        val savedAlpha = if (node.opacity != null && node.opacity!! < 0.999) {
            canvas.saveLayerAlpha(rect, (node.opacity!!.coerceIn(0.0, 1.0) * 255).roundToInt())
        } else {
            canvas.save()
        }

        if (node.bg != null || node.surface != null) {
            drawBackground(canvas, rect, node.bg, node.surface, isDark, radius)
        }
        if (node.border != null && node.border != "none") {
            val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = dp((node.borderWidth ?: 1.0))
                color = parseColor(node.border) ?: if (isDark) 0x24FFFFFF else 0x1A000000
            }
            canvas.drawRoundRect(rect, radius, radius, stroke)
        }

        val padX = dp(node.padX ?: node.pad ?: 0.0)
        val padY = dp(node.padY ?: node.pad ?: 0.0)
        val inner = RectF(
            rect.left + padX,
            rect.top + padY,
            rect.right - padX,
            rect.bottom - padY,
        )

        when (val k = node.kind) {
            is MatchNodeKind.Stack -> drawStack(canvas, k.v, inner, isDark)
            is MatchNodeKind.Row -> drawRow(canvas, k.v, inner, isDark)
            is MatchNodeKind.Text -> drawText(canvas, k.v, node.tone, inner, isDark)
            is MatchNodeKind.Button -> drawButton(canvas, k.v, node.tone, inner, isDark)
            is MatchNodeKind.Chart -> drawChart(canvas, k.v, node.tone, inner, isDark)
            else -> Unit
        }

        canvas.restoreToCount(savedAlpha)
    }

    private fun drawStack(canvas: Canvas, st: MatchStack, rect: RectF, isDark: Boolean) {
        val kids = st.children.orEmpty()
        if (kids.isEmpty()) {
            // Divider / spacer leaf
            if (rect.height() <= dp(2f)) {
                val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = if (isDark) 0x1FFFFFFF else 0x1A000000
                }
                canvas.drawRect(rect.left, rect.centerY() - 0.5f, rect.right, rect.centerY() + 0.5f, p)
            }
            return
        }
        val gap = dp(st.gap ?: 0.0)
        when (st.dir) {
            "h" -> drawHorizontalChildren(canvas, kids, rect, gap, st.valign ?: "center", st.justify ?: "start", isDark)
            "z" -> for (child in kids) drawNode(canvas, child, rect, isDark)
            else -> drawVerticalChildren(canvas, kids, rect, gap, st.align ?: "leading", st.justify ?: "start", isDark)
        }
    }

    private fun drawRow(canvas: Canvas, row: MatchRow, rect: RectF, isDark: Boolean) {
        val kids = row.children.orEmpty()
        if (kids.isEmpty()) return
        drawHorizontalChildren(canvas, kids, rect, dp(row.gap ?: 6.0), row.valign ?: "center", row.justify ?: "start", isDark)
    }

    private fun drawVerticalChildren(
        canvas: Canvas,
        kids: List<MatchNode>,
        rect: RectF,
        gap: Float,
        align: String,
        justify: String,
        isDark: Boolean,
    ) {
        val visible = kids.filter { it.hidden != true }
        if (visible.isEmpty()) return

        val totalGap = gap * max(0, visible.size - 1)
        val availH = max(0f, rect.height() - totalGap)
        val measured = visible.map { measureNode(it, rect.width(), availH, isDark) }
        val flexCount = visible.count { isFlexOrSpacer(it) }
        val fixedH = visible.indices.sumOf { i -> if (isFlexOrSpacer(visible[i])) 0.0 else measured[i].second.toDouble() }.toFloat()
        val flexEach = if (flexCount > 0) max(0f, (availH - fixedH) / flexCount) else 0f

        var y = when (justify) {
            "end" -> rect.bottom - (fixedH + totalGap)
            "center" -> rect.top + max(0f, (rect.height() - (fixedH + totalGap)) / 2f)
            else -> rect.top
        }
        val extraGap = if (justify == "between" && visible.size > 1 && flexCount == 0) {
            max(0f, (availH - fixedH) / (visible.size - 1))
        } else 0f

        for (i in visible.indices) {
            val child = visible[i]
            val (mw, mh) = measured[i]
            val h = if (isFlexOrSpacer(child)) flexEach else mh
            val w = if (child.fill == true || child.w == null && isContainer(child)) rect.width() else min(rect.width(), mw)
            val x = when (align) {
                "center" -> rect.left + (rect.width() - w) / 2f
                "trailing" -> rect.right - w
                else -> rect.left
            }
            drawNode(canvas, child, RectF(x, y, x + w, min(rect.bottom, y + h)), isDark)
            y += h + gap + extraGap
        }
    }

    private fun drawHorizontalChildren(
        canvas: Canvas,
        kids: List<MatchNode>,
        rect: RectF,
        gap: Float,
        valign: String,
        justify: String,
        isDark: Boolean,
    ) {
        val visible = kids.filter { it.hidden != true }
        if (visible.isEmpty()) return

        val totalGap = gap * max(0, visible.size - 1)
        val availW = max(0f, rect.width() - totalGap)
        val measured = visible.map { measureNode(it, availW, rect.height(), isDark) }
        val flexCount = visible.count { isFlexOrSpacer(it) }
        val fixedW = visible.indices.sumOf { i -> if (isFlexOrSpacer(visible[i])) 0.0 else measured[i].first.toDouble() }.toFloat()
        val flexEach = if (flexCount > 0) max(0f, (availW - fixedW) / flexCount) else 0f

        var x = when (justify) {
            "end" -> rect.right - (fixedW + totalGap)
            "center" -> rect.left + max(0f, (rect.width() - (fixedW + totalGap)) / 2f)
            else -> rect.left
        }
        val extraGap = if (justify == "between" && visible.size > 1 && flexCount == 0) {
            max(0f, (availW - fixedW) / (visible.size - 1))
        } else 0f

        for (i in visible.indices) {
            val child = visible[i]
            val (mw, mh) = measured[i]
            val w = if (isFlexOrSpacer(child)) flexEach else min(availW, mw)
            val h = min(rect.height(), mh)
            val y = when (valign) {
                "top" -> rect.top
                "bottom" -> rect.bottom - h
                else -> rect.top + (rect.height() - h) / 2f
            }
            drawNode(canvas, child, RectF(x, y, min(rect.right, x + w), y + h), isDark)
            x += w + gap + extraGap
        }
    }

    private fun drawText(canvas: Canvas, tx: MatchText, nodeTone: String?, rect: RectF, isDark: Boolean) {
        val paint = makeTextPaint(tx, nodeTone, isDark)
        var text = tx.renderedString
        if (tx.casing == "upper") text = text.uppercase()
        else if (tx.casing == "lower") text = text.lowercase()
        val width = max(1, rect.width().roundToInt())
        val align = when (tx.align) {
            "center" -> Layout.Alignment.ALIGN_CENTER
            "trailing" -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_NORMAL
        }
        val builder = StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
            .setAlignment(align)
            .setIncludePad(false)
            .setEllipsize(TextUtils.TruncateAt.END)
        tx.maxLines?.let { builder.setMaxLines(it) }
        val layout = builder.build()
        canvas.save()
        canvas.translate(rect.left, rect.top)
        layout.draw(canvas)
        canvas.restore()
    }

    private fun drawButton(canvas: Canvas, btn: MatchButton, nodeTone: String?, rect: RectF, isDark: Boolean) {
        val r = dp(btn.radius ?: if (btn.style == "chip") 999.0 else 10.0)
        val bgColor = parseColor(btn.bg) ?: when (btn.style) {
            "primary" -> 0xFF0A84FF.toInt()
            "chip", "soft" -> if (isDark) 0x1FFFFFFF else 0x12000000
            else -> Color.TRANSPARENT
        }
        if (bgColor != Color.TRANSPARENT) {
            val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = bgColor }
            canvas.drawRoundRect(rect, r, r, p)
        }
        val px = dp(btn.padX ?: btn.pad ?: if (btn.style == "plain") 0.0 else 10.0)
        val py = dp(btn.padY ?: btn.pad ?: if (btn.style == "plain") 0.0 else 6.0)
        val inner = RectF(rect.left + px, rect.top + py, rect.right - px, rect.bottom - py)
        btn.label?.let { lbl ->
            val effective = if (btn.style == "primary" && lbl.color == null) lbl.copy(color = "#FFFFFF") else lbl
            drawText(canvas, effective, btn.tone ?: nodeTone, inner, isDark)
        }
    }

    private fun drawChart(canvas: Canvas, ch: MatchChart, nodeTone: String?, rect: RectF, isDark: Boolean) {
        val accent = resolveColor(ch.color, nodeTone, isDark)
        val track = parseColor(ch.trackColor) ?: if (isDark) 0x24FFFFFF else 0x16000000
        when (ch.kind) {
            "ring" -> {
                val sw = dp(ch.strokeWidth ?: 6.0)
                val size = min(rect.width(), rect.height()) - sw
                val cx = rect.centerX()
                val cy = rect.centerY()
                val oval = RectF(cx - size / 2f, cy - size / 2f, cx + size / 2f, cy + size / 2f)
                val pTrack = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE; strokeWidth = sw; color = track
                }
                val pFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE; strokeWidth = sw; strokeCap = Paint.Cap.ROUND; color = accent
                }
                canvas.drawArc(oval, 0f, 360f, false, pTrack)
                val sweep = (ch.value ?: 0.0).coerceIn(0.0, 1.0).toFloat() * 360f
                canvas.drawArc(oval, -90f, sweep, false, pFill)
            }
            "bars" -> {
                val pts = ch.points.orEmpty()
                if (pts.isEmpty()) return
                val maxV = max(pts.max(), 0.0001)
                val gap = dp(3f)
                val barW = max(dp(2f), (rect.width() - gap * (pts.size - 1)) / pts.size)
                val r = dp(ch.radius ?: 3.0)
                val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accent }
                pts.forEachIndexed { i, v ->
                    val frac = (v / maxV).coerceIn(0.08, 1.0).toFloat()
                    val bh = rect.height() * frac
                    val x = rect.left + i * (barW + gap)
                    canvas.drawRoundRect(RectF(x, rect.bottom - bh, x + barW, rect.bottom), r, r, p)
                }
            }
            "line", "area" -> {
                val pts = ch.points.orEmpty()
                if (pts.size < 2) return
                val lo = pts.min()
                val hi = max(pts.max(), lo + 0.0001)
                val span = hi - lo
                val stepX = rect.width() / (pts.size - 1)
                val path = Path()
                pts.forEachIndexed { i, v ->
                    val x = rect.left + i * stepX
                    val y = rect.top + rect.height() * (1f - ((v - lo) / span).toFloat())
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                if (ch.kind == "area") {
                    val areaPath = Path(path).apply {
                        lineTo(rect.right, rect.bottom)
                        lineTo(rect.left, rect.bottom)
                        close()
                    }
                    val fillP = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = (accent and 0x00FFFFFF) or 0x44000000
                    }
                    canvas.drawPath(areaPath, fillP)
                }
                val strokeP = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = dp(ch.strokeWidth ?: 2.0)
                    strokeCap = Paint.Cap.ROUND
                    strokeJoin = Paint.Join.ROUND
                    color = accent
                }
                canvas.drawPath(path, strokeP)
            }
            else -> { // "bar" progress
                val progress = (ch.value ?: 0.0).coerceIn(0.0, 1.0).toFloat()
                val r = rect.height() / 2f
                val pTrack = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = track }
                val pFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accent }
                canvas.drawRoundRect(rect, r, r, pTrack)
                val fillW = max(rect.height(), rect.width() * progress)
                canvas.drawRoundRect(RectF(rect.left, rect.top, min(rect.right, rect.left + fillW), rect.bottom), r, r, pFill)
            }
        }
    }

    private fun measureNode(node: MatchNode, maxW: Float, maxH: Float, isDark: Boolean): Pair<Float, Float> {
        val padX = dp(node.padX ?: node.pad ?: 0.0) * 2f
        val padY = dp(node.padY ?: node.pad ?: 0.0) * 2f
        val explicitW = node.w?.let { dp(it) }
        val explicitH = node.h?.let { dp(it) }

        val (cw, ch) = when (val k = node.kind) {
            is MatchNodeKind.Text -> {
                val paint = makeTextPaint(k.v, node.tone, isDark)
                val text = k.v.renderedString
                val avail = max(1, (explicitW ?: (maxW - padX)).roundToInt())
                val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, avail)
                    .setIncludePad(false)
                    .apply { k.v.maxLines?.let { setMaxLines(it) } }
                    .build()
                val lineW = if (layout.lineCount == 1) paint.measureText(text) else avail.toFloat()
                min(avail.toFloat(), lineW) to layout.height.toFloat()
            }
            is MatchNodeKind.Button -> {
                val lbl = k.v.label
                if (lbl != null) {
                    val paint = makeTextPaint(lbl, k.v.tone ?: node.tone, isDark)
                    val px = dp(k.v.padX ?: k.v.pad ?: 10.0) * 2f
                    val py = dp(k.v.padY ?: k.v.pad ?: 6.0) * 2f
                    (paint.measureText(lbl.renderedString) + px) to (paint.textSize * 1.3f + py)
                } else dp(32f) to dp(28f)
            }
            is MatchNodeKind.Chart -> {
                val h = dp(k.v.height ?: node.h ?: if (k.v.kind == "bar") 6.0 else 44.0)
                val w = if (k.v.kind == "ring") h else maxW - padX
                w to h
            }
            is MatchNodeKind.Row -> {
                val kids = k.v.children.orEmpty().filter { it.hidden != true }
                val gap = dp(k.v.gap ?: 6.0)
                var totalW = 0f
                var tall = 0f
                kids.forEachIndexed { i, child ->
                    val (w, h) = measureNode(child, maxW - padX, maxH - padY, isDark)
                    totalW += w + if (i > 0) gap else 0f
                    tall = max(tall, h)
                }
                min(maxW - padX, totalW) to tall
            }
            is MatchNodeKind.Stack -> {
                val kids = k.v.children.orEmpty().filter { it.hidden != true }
                if (kids.isEmpty()) {
                    (maxW - padX) to dp(1f)
                } else {
                    val gap = dp(k.v.gap ?: 0.0)
                    if (k.v.dir == "h") {
                        var totalW = 0f
                        var tall = 0f
                        kids.forEachIndexed { i, child ->
                            val (w, h) = measureNode(child, maxW - padX, maxH - padY, isDark)
                            totalW += w + if (i > 0) gap else 0f
                            tall = max(tall, h)
                        }
                        min(maxW - padX, totalW) to tall
                    } else {
                        var wide = 0f
                        var totalH = 0f
                        kids.forEachIndexed { i, child ->
                            val (w, h) = measureNode(child, maxW - padX, maxH - padY, isDark)
                            wide = max(wide, w)
                            totalH += h + if (i > 0) gap else 0f
                        }
                        min(maxW - padX, wide) to totalH
                    }
                }
            }
            else -> dp(16f) to dp(16f)
        }

        val w = explicitW ?: (cw + padX)
        val h = explicitH ?: (ch + padY)
        return w to h
    }

    private fun isFlexOrSpacer(node: MatchNode): Boolean =
        (node.flex ?: 0) > 0 || (node.kind is MatchNodeKind.Stack && (node.kind as MatchNodeKind.Stack).v.children.isNullOrEmpty() && node.h == null && node.bg == null)

    private fun isContainer(node: MatchNode): Boolean =
        node.kind is MatchNodeKind.Stack || node.kind is MatchNodeKind.Row

    private fun makeTextPaint(tx: MatchText, nodeTone: String?, isDark: Boolean): TextPaint {
        val (defaultSp, defaultBold) = when (tx.style) {
            "hero" -> 32f to true
            "display" -> 24f to true
            "title" -> 18f to true
            "value" -> 20f to true
            "lead" -> 16f to false
            "sub" -> 14f to true
            "button" -> 13f to true
            "label" -> 12f to true
            "eyebrow", "badge" -> 10f to true
            "caption", "detail" -> 11f to false
            "mono" -> 13f to false
            else -> 14f to false
        }
        val sp = tx.size?.toFloat() ?: defaultSp
        val bold = when (tx.weight) {
            "semibold", "bold", "heavy", "black" -> true
            "ultralight", "thin", "light", "regular", "medium" -> false
            else -> defaultBold
        }
        val baseTypeface = when {
            tx.mono == true || tx.style == "mono" || tx.fontFamily == "mono" -> Typeface.MONOSPACE
            tx.fontFamily == "serif" -> Typeface.SERIF
            else -> Typeface.SANS_SERIF
        }
        val styleBits = (if (bold) Typeface.BOLD else Typeface.NORMAL) or (if (tx.italic == true) Typeface.ITALIC else 0)
        return TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = dp(sp)
            color = resolveColor(tx.color, tx.tone ?: nodeTone, isDark)
            typeface = Typeface.create(baseTypeface, styleBits)
        }
    }

    private fun drawBackground(canvas: Canvas, rect: RectF, bg: String?, surface: String?, isDark: Boolean, radius: Float) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        if (!bg.isNullOrBlank()) {
            val stops = bg.split(",").mapNotNull { parseColor(it.trim()) }
            if (stops.size >= 2) {
                paint.shader = LinearGradient(
                    rect.left, rect.top, rect.right, rect.bottom,
                    stops.toIntArray(), null, Shader.TileMode.CLAMP,
                )
            } else {
                paint.color = stops.firstOrNull() ?: defaultBg(isDark)
            }
        } else if (surface != null) {
            paint.color = when (surface) {
                "elevated", "solid" -> if (isDark) 0x17FFFFFF else 0x0D000000
                "soft", "inset", "glass", "glass-dark", "glass-tint" -> if (isDark) 0x10FFFFFF else 0x0A000000
                else -> Color.TRANSPARENT
            }
        } else {
            paint.color = defaultBg(isDark)
        }
        if (paint.shader != null || paint.color != Color.TRANSPARENT) {
            canvas.drawRoundRect(rect, radius, radius, paint)
        }
    }

    private fun defaultBg(isDark: Boolean): Int =
        if (isDark) 0xFF17171C.toInt() else 0xFFF7F7FA.toInt()

    private fun resolveColor(color: String?, tone: String?, isDark: Boolean): Int {
        parseColor(color)?.let { return it }
        return when (tone) {
            "dim" -> if (isDark) 0x9EFFFFFF.toInt() else 0x8C000000.toInt()
            "green" -> 0xFF34C759.toInt()
            "amber" -> 0xFFF59E0B.toInt()
            "orange" -> 0xFFFF9500.toInt()
            "red" -> 0xFFFF453A.toInt()
            "blue" -> 0xFF0A84FF.toInt()
            "violet" -> 0xFFAF52DE.toInt()
            "slate" -> 0xFF8E8E93.toInt()
            else -> if (isDark) Color.WHITE else 0xFF14141A.toInt()
        }
    }

    private fun parseColor(raw: String?): Int? {
        val s = raw?.trim() ?: return null
        if (s.isEmpty() || s == "clear" || s == "transparent") return Color.TRANSPARENT
        if (!s.startsWith("#")) return null
        val hex = s.substring(1)
        return runCatching {
            when (hex.length) {
                6 -> Color.parseColor("#FF$hex")
                8 -> {
                    // Match wire uses #RRGGBBAA; Android Color.parseColor uses #AARRGGBB.
                    val rgb = hex.substring(0, 6)
                    val aa = hex.substring(6, 8)
                    Color.parseColor("#$aa$rgb")
                }
                else -> null
            }
        }.getOrNull()
    }
}
