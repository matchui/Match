package match.views

import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.BoringLayout
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.LruCache
import android.util.TypedValue
import android.view.View
import kotlin.math.ceil

// Match views engine: style tokens, colour/font caches and text measuring, a port of MUStyle.swift.
// All wire values are dp; conversion happens once in MVEnv/MVNodeView.configure, layout math is px.

/** A parsed bg gradient spec: vertical/horizontal/linear stops, cached per string in the theme. */
class MVBackdrop(val kind: Int, val colors: IntArray) {
    companion object { const val VERTICAL = 0; const val HORIZONTAL = 1; const val LINEAR = 2 }
}

object MV {
    // Debug counters, reset per bench pass.
    var cMeasureCalls = 0
    var cMeasureHits = 0
    var cMeasureMisses = 0
    var cTextLayouts = 0
    var cNodeViews = 0
    var cSetKids = 0
    fun resetCounters() { cMeasureCalls = 0; cMeasureHits = 0; cMeasureMisses = 0; cTextLayouts = 0; cNodeViews = 0; cSetKids = 0 }

    var density = 1f
    var scaledDensity = 1f
    var resources: android.content.res.Resources? = null

    fun dp(v: Double): Float = (v * density).toFloat()
    fun dp(v: Float): Float = v * density
    /** Android 14's non-linear font scaling, as Compose applies it. */
    fun sp(v: Float): Float = resources?.let { android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, v, it.displayMetrics) } ?: (v * scaledDensity)

    fun tone(theme: MVTheme, tone: String?): Int? {
        if (tone != null) theme.tones[tone]?.let { return it }
        return when (tone) {
            "ink", "primary" -> Color.BLACK
            "dim", "secondary", "tertiary" -> Color.GRAY
            "green" -> Color.rgb(51, 199, 89)
            "amber" -> Color.rgb(255, 184, 0)
            "orange" -> Color.rgb(255, 148, 0)
            "red" -> Color.rgb(255, 69, 58)
            "blue" -> Color.rgb(10, 132, 255)
            "violet" -> Color.rgb(176, 81, 222)
            "slate" -> Color.rgb(142, 148, 158)
            else -> null
        }
    }

    // The engine's bright tones, right for a fill and on a dark screen, as words and icons on a light one: 4.5:1 or
    // better on white and on a soft fill of the same tone. The iPhone's `MU.ink` has the same values.
    private val lightInks = mapOf(
        "green" to 0xFF17702F.toInt(), "amber" to 0xFF8F5200.toInt(), "orange" to 0xFFB03C00.toInt(), "red" to 0xFFC00018.toInt(),
        "blue" to 0xFF0058C4.toInt(), "violet" to 0xFF8A3DB3.toInt(), "slate" to 0xFF5F646E.toInt(),
    )
    private const val MATERIAL_BLUE = 0xFF007AFF.toInt() // MVTheme.material's own, not a colour the app chose

    /** A tone as the colour of words and icons; one the app's theme sets is used as it is. */
    fun ink(theme: MVTheme, name: String?): Int? {
        val own = theme.tones[name ?: return null]
        if (theme.light && (own == null || (name == "blue" && own == MATERIAL_BLUE))) lightInks[name]?.let { return it }
        return tone(theme, name)
    }

    /** [color] for words and icons: a tone's name gives its [ink]. */
    fun inkColor(theme: MVTheme, raw: String?): Int? = if (raw in lightInks) ink(theme, raw) else color(theme, raw)

    private val colorCache = HashMap<String, Int?>()

    fun color(theme: MVTheme, raw: String?): Int? {
        if (raw.isNullOrEmpty()) return null
        if (raw == "accent") return theme.tint
        theme.colorCache[raw]?.let { return if (it == 1) null else it }
        val c = parseColor(theme, raw.trim())
        theme.colorCache[raw] = c ?: 1
        return c
    }

    /** Compose's matchBg gradient grammar: `vertical:`/`horizontal:`/`radial:` prefix, else a plain
     *  colour list is a linear gradient. Radial is approximated as linear (TODO(port)). */
    fun backdrop(theme: MVTheme, spec: String): MVBackdrop? {
        if (theme.gradientCache.containsKey(spec)) return theme.gradientCache[spec]
        val v = spec.startsWith("vertical:")
        val h = spec.startsWith("horizontal:")
        val r = spec.startsWith("radial:")
        val raw = when {
            v -> spec.removePrefix("vertical:")
            h -> spec.removePrefix("horizontal:")
            r -> spec.removePrefix("radial:")
            else -> spec
        }
        val stops = raw.split(",").mapNotNull { color(theme, it.trim()) }
        val out = if (stops.size >= 2 && (v || h || r || raw.contains(","))) {
            MVBackdrop(if (v) MVBackdrop.VERTICAL else if (h) MVBackdrop.HORIZONTAL else MVBackdrop.LINEAR, stops.toIntArray())
        } else null
        theme.gradientCache[spec] = out
        return out
    }

    private fun parseColor(theme: MVTheme, s: String): Int? {
        tone(theme, s)?.let { return it }
        // `on:<tone>`: the ink on that tone's solid fill (a solid badge's words).
        if (s.startsWith("on:")) return (theme.fills[s.drop(3)] ?: theme.fills[""])?.second ?: Color.WHITE
        if (s == "transparent" || s == "clear") return Color.TRANSPARENT
        if (s == "line") return Color.argb(36, 128, 128, 128)
        if (s.startsWith("rgba(") && s.endsWith(")")) {
            val p = s.drop(5).dropLast(1).split(",").mapNotNull { it.trim().toDoubleOrNull() }
            if (p.size == 4) return Color.argb((p[3] * 255).toInt(), p[0].toInt(), p[1].toInt(), p[2].toInt())
        }
        if (!s.startsWith("#")) return null
        val v = s.drop(1).toLongOrNull(16) ?: return null
        return when (s.length) {
            7 -> Color.rgb(((v shr 16) and 0xFF).toInt(), ((v shr 8) and 0xFF).toInt(), (v and 0xFF).toInt())
            9 -> Color.argb((v and 0xFF).toInt(), ((v shr 24) and 0xFF).toInt(), ((v shr 16) and 0xFF).toInt(), ((v shr 8) and 0xFF).toInt())
            else -> null
        }
    }

    fun weight(raw: String?): Int = when (raw) {
        "ultralight" -> 100; "thin" -> 200; "light" -> 300; "medium" -> 500
        "semibold" -> 600; "bold" -> 700; "heavy" -> 800; "black" -> 900
        else -> 400
    }

    /** size in sp, weight 100-900, mono fixed-width digits. */
    data class Token(val size: Float, val weight: Int, val mono: Boolean, val tabular: Boolean = false)

    fun token(theme: MVTheme, style: String?): Token {
        theme.textStyles[style ?: "body"]?.let { return Token(it.size, weight(it.weight), it.mono, it.tabular || it.mono) }
        return when (style) {
            "display" -> Token(34f, 700, false)
            "hero" -> Token(28f, 700, true)
            "title" -> Token(20f, 700, false)
            "lead" -> Token(17f, 600, false)
            "sub" -> Token(14f, 400, false)
            "label" -> Token(13f, 500, false)
            "caption" -> Token(12f, 400, false)
            "detail" -> Token(13f, 400, false)
            "value" -> Token(18f, 600, true)
            "mono" -> Token(14f, 400, true)
            "button" -> Token(15f, 600, false)
            "eyebrow" -> Token(11f, 600, false)
            "badge" -> Token(11f, 600, false)
            else -> Token(15f, 400, false)
        }
    }

    private val typefaceCache = HashMap<String, Typeface>()

    fun typeface(weight: Int, mono: Boolean): Typeface {
        val key = "$weight|$mono"
        return typefaceCache.getOrPut(key) {
            if (mono) Typeface.MONOSPACE
            else if (android.os.Build.VERSION.SDK_INT >= 28) Typeface.create(Typeface.DEFAULT, weight, false)
            // Android 8.x has only regular and bold.
            else Typeface.create(Typeface.DEFAULT, if (weight >= 600) Typeface.BOLD else Typeface.NORMAL)
        }
    }

    fun paintFor(theme: MVTheme, t: match.MatchText, nodeTone: String?): TextPaint {
        val tok = token(theme, t.style)
        val p = TextPaint(Paint.ANTI_ALIAS_FLAG)
        p.textSize = sp(t.size?.toFloat() ?: tok.size)
        p.typeface = typeface(if (t.weight != null) weight(t.weight) else tok.weight, (t.mono == true) || tok.mono)
        p.color = textColor(theme, t, nodeTone)
        return p
    }

    private fun styleColor(theme: MVTheme, style: String?): Int? =
        theme.textStyles[style ?: "body"]?.color?.let { color(theme, it) }

    fun textColor(theme: MVTheme, t: match.MatchText, nodeTone: String?): Int =
        inkColor(theme, t.color) ?: ink(theme, t.tone ?: nodeTone) ?: styleColor(theme, t.style) ?: tone(theme, "ink") ?: Color.BLACK

    fun cased(theme: MVTheme, t: match.MatchText): String {
        val s = t.renderedString
        if (t.casing == "upper" || (t.casing == null && theme.textStyles[t.style ?: "body"]?.caps == true)) return s.uppercase()
        if (t.casing == "lower") return s.lowercase()
        return s
    }

    // ---- text layout cache: single lines via BoringLayout, the rest StaticLayout ----

    // spans: a key for the attributed runs of a rich text (0 for a plain string). ink: the paint's
    // colour and decorations, which a layout draws with, so two colours of one string never share one.
    private class TextKey(val s: String, val sizePx: Float, val weight: Int, val spans: Int, val w: Int, val lines: Int, val align: Int, val ink: Long) {
        override fun equals(o: Any?) = o is TextKey && o.s == s && o.sizePx == sizePx && o.weight == weight && o.spans == spans && o.w == w && o.lines == lines && o.align == align && o.ink == ink
        override fun hashCode() = 31 * s.hashCode() + w * 7 + lines * 13 + sizePx.toInt() + weight + align * 31 + spans + ink.hashCode()
    }

    private fun key(s: CharSequence, p: TextPaint, width: Int, lines: Int, align: Int, spans: Int) =
        TextKey(s.toString(), p.textSize, faceKey(p), spans, width, lines, align, (p.color.toLong() shl 2) or (if (p.isUnderlineText) 1L else 0L) or (if (p.isStrikeThruText) 2L else 0L))

    private class Entry(val layout: Layout, val width: Float, val height: Float)

    private val textCache = LruCache<TextKey, Entry>(512)

    private fun faceKey(p: TextPaint): Int = (p.typeface?.hashCode() ?: 0) * 31 + (p.fontFeatureSettings?.hashCode() ?: 0) + p.letterSpacing.toBits()

    fun invalidateMetrics() { textCache.evictAll(); typefaceCache.clear() }

    // A cached layout is shared by every view showing the same text, and a layout draws with the paint it
    // was made with: it gets its own copy, so a view that later restyles its paint can't restyle it.
    // WrongConstant: Layout.BREAK_STRATEGY_SIMPLE is LineBreaker's value, which needs API 29.
    @android.annotation.SuppressLint("WrongConstant")
    private fun makeLayout(s: CharSequence, viewPaint: TextPaint, width: Int, lines: Int, alignI: Int = 0): Layout {
        cTextLayouts++
        val paint = TextPaint(viewPaint)
        val align = when (alignI) {
            1 -> Layout.Alignment.ALIGN_CENTER
            2 -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_NORMAL
        }
        if (width > 0 && s !is android.text.Spanned) {
            val boring = BoringLayout.isBoring(s, paint)
            if (boring != null && (lines == 1 || lines == 0) && boring.width <= width) {
                val useFallback = android.os.Build.VERSION.SDK_INT >= 33
                return if (useFallback) BoringLayout.make(s, paint, width, align, boring, false,
                    android.text.TextUtils.TruncateAt.END, width, true)
                else BoringLayout.make(s, paint, width, align, 1f, 0f, boring, false,
                    android.text.TextUtils.TruncateAt.END, width)
            }
        }
        var b = StaticLayout.Builder.obtain(s, 0, s.length, paint, if (width > 0) width else Int.MAX_VALUE / 2)
            .setAlignment(align).setIncludePad(false).setLineSpacing(0f, 1f)
            .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE)
            .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
        if (android.os.Build.VERSION.SDK_INT >= 28) b = b.setUseLineSpacingFromFallbacks(true)
        b = b.setEllipsize(android.text.TextUtils.TruncateAt.END)
        if (lines > 0) b = b.setMaxLines(lines)
        return b.build()
    }

    /** A layout of [s], cached by (string, paint key, width, lines). width <= 0 means unconstrained. */
    fun textLayout(s: CharSequence, paint: TextPaint, width: Int, lines: Int, align: Int = 0, spans: Int = 0): Layout {
        val key = key(s, paint, width, lines, align, spans)
        textCache.get(key)?.let { return it.layout }
        val l = makeLayout(s, paint, width, lines, align)
        textCache.put(key, Entry(l, 0f, 0f))
        return l
    }

    /** Measured size of [s] at [width] (px; 0 or negative = unconstrained), cached. */
    fun textSize(s: CharSequence, paint: TextPaint, width: Int, lines: Int, align: Int = 0, spans: Int = 0): FloatArray {
        val key = key(s, paint, width, lines, align, spans)
        textCache.get(key)?.let { return floatArrayOf(it.width, it.height) }
        if (s.isEmpty()) {
            val r = floatArrayOf(0f, paint.textSize * 1.3f)
            textCache.put(key, Entry(makeLayout(" ", paint, width, lines), r[0], r[1]))
            return r
        }
        val unconstrained = width <= 0
        var w = 0f
        if (unconstrained) {
            if (s is android.text.Spanned) w = Layout.getDesiredWidth(s, paint)
            else for (line in s.split('\n')) w = maxOf(w, paint.measureText(line))
        } else w = width.toFloat()
        val l = makeLayout(s, paint, if (unconstrained) maxOf(1, ceil(w).toInt()) else width, lines, align)
        var lw = 0f
        for (i in 0 until l.lineCount) lw = maxOf(lw, l.getLineWidth(i))
        val out = floatArrayOf(if (unconstrained) ceil(lw * 2) / 2 else minOf(ceil(lw + 0.75f), width.toFloat()), ceil(l.height.toFloat() * 2) / 2)
        textCache.put(key, Entry(l, out[0], out[1]))
        return out
    }

    fun boxAlign(a: String?): Pair<Float, Float> = when (a) {
        "center" -> 0.5f to 0.5f
        "top" -> 0.5f to 0f
        "bottom" -> 0.5f to 1f
        "top-start" -> 0f to 0f
        "top-end" -> 1f to 0f
        "bottom-start" -> 0f to 1f
        "bottom-end" -> 1f to 1f
        "trailing" -> 1f to 0.5f
        else -> 0f to 0.5f
    }
}
