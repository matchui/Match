package match.views

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.Build
import android.text.TextPaint
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.accessibility.AccessibilityNodeInfo
import match.MatchScreen
import match.MatchTabItem
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// The app's tab bar for Android, from a screen's `tabs` / `tab` (`<Screen tabs tab onTab>`): the
// counterpart of the UITabBar MUAppHostController builds on iOS. A floating capsule, one cell per
// tab (icon over its name, the open one on a tinted pill), a per-tab badge dot. It draws and reports
// taps; the app owns the selection (a tap calls [MVTabBar.onTab], the app answers with a new screen
// or [MVTabBar.select]). Set it as [MVAppHost.tabBar] alone, or inside the app's own bottom chrome.

/** What the bar looks like; every length is dp, every size sp. Colours null take the theme's. */
class MVTabBarLook {
    var height = 68f
    /** The height with [MVTabBar.compact] on (icons only). */
    var compactHeight = 54f
    /** The capsule stops growing here (it is centred, or placed by its parent, in the rest). */
    var maxWidth = 480f
    /** Space between the capsule's edge and the cells, and between cells. */
    var padding = 5f
    var gap = 2f
    var iconSize = 24f
    var labelSize = 12f
    var labelLineHeight = 14f
    var labelGap = 3f
    /** Large text grows the names up to this scale and no further: the bar keeps its height. */
    var maxFontScale = 1.2f
    var labelWeight = 500
    var selectedLabelWeight = 700
    var dotSize = 7f
    /** Where the dot sits from the icon's top-end corner (x outwards, y upwards). */
    var dotOffsetX = 3f
    var dotOffsetY = 2f
    var corner = 999f
    var elevation = 16f
    var borderWidth = 1f
    var fill: Int? = null
    var border: Int? = null
    var shadow: Int? = null
    /** The open tab's icon and name. */
    var selectedInk: Int? = null
    /** The other tabs' icon and name. */
    var ink: Int? = null
    /** The pill under the open tab. */
    var pill: Int? = null
    /** The badge dot. */
    var badge: Int? = null
    /** How long the pill takes to move (ms). */
    var pillMillis = 220L
}

class MVTabBar(context: Context, theme: MVTheme = MVTheme.standard) : ViewGroup(context) {
    /** A tab was tapped (its `x`). The screen's `onTab` is this; the app selects the tab and answers. */
    var onTab: (String) -> Unit = {}

    var theme: MVTheme = theme
        set(v) { field = v; restyle() }

    var look = MVTabBarLook()
        set(v) { field = v; restyle() }

    /** Icons only, each name its cell's content description (a narrow or short window). */
    var compact = false
        set(v) { if (v != field) { field = v; cells.forEach { it.contentDescription = it.item.a11yLabel ?: if (v) it.label else null }; requestLayout(); invalidate() } }

    /** The app's own drawable for a tab, in place of the theme's icon for `item.icon` (tinted like it). */
    var iconFor: ((MatchTabItem) -> Drawable?)? = null
        set(v) { field = v; cells.forEach { it.bind(it.item) } }

    var items: List<MatchTabItem> = emptyList(); private set
    var selectedTab: String? = null; private set
    private val badges = HashMap<String, Boolean>()
    private val cells = ArrayList<Cell>()
    private val density = resources.displayMetrics.density
    private fun dp(v: Float) = v * density

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val rect = RectF()

    init {
        setWillNotDraw(false)
        clipChildren = true
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, min(dp(look.corner), view.height / 2f))
            }
        }
        clipToOutline = true
        restyle()
    }

    /** The screen's tabs and open tab; a screen without tabs leaves the bar as it was. */
    fun set(screen: MatchScreen) {
        val tabs = screen.tabs ?: return
        set(tabs, screen.tab)
    }

    fun set(tabs: List<MatchTabItem>, tab: String?) {
        if (tabs != items) {
            items = tabs
            while (cells.size > tabs.size) removeView(cells.removeAt(cells.size - 1))
            while (cells.size < tabs.size) Cell().also { it.restyle(ink); cells += it; addView(it) }
            tabs.forEachIndexed { i, item -> cells[i].bind(item) }
            requestLayout()
        }
        select(tab ?: selectedTab)
    }

    /** Moves the pill to [x] (the app's answer to [onTab] when it has no new screen to give). */
    fun select(x: String?) {
        val animate = selectedTab != null && isAttachedToWindow
        selectedTab = x
        cells.forEach { it.setOpen(it.item.x == x, animate) }
    }

    /** A dot on tab [x]'s icon, beside any badge its item carries. */
    fun setBadge(x: String, on: Boolean) {
        if ((badges[x] == true) == on) return
        badges[x] = on
        cells.firstOrNull { it.item.x == x }?.invalidate()
    }

    /** Re-resolves the names (a change of language) and the colours (a change of theme). */
    fun refresh() {
        cells.forEach { it.bind(it.item) }
        restyle()
    }

    private val ink: Int get() = look.ink ?: MV.tone(theme, "ink") ?: Color.BLACK

    private fun restyle() {
        val fill = look.fill ?: theme.surfaces["raised"] ?: Color.WHITE
        bgPaint.color = fill
        borderPaint.color = look.border ?: Color.argb(36, 128, 128, 128)
        borderPaint.strokeWidth = dp(look.borderWidth)
        elevation = dp(look.elevation)
        if (Build.VERSION.SDK_INT >= 28) {
            val s = look.shadow ?: Color.argb(77, 21, 23, 26)
            outlineAmbientShadowColor = s
            outlineSpotShadowColor = s
        }
        cells.forEach { it.restyle(ink) }
        invalidateOutline()
        invalidate()
    }

    private fun barHeight() = dp(if (compact) look.compactHeight else look.height).roundToInt()

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val avail = MeasureSpec.getSize(widthMeasureSpec)
        val w = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) dp(look.maxWidth).roundToInt()
        else min(avail, dp(look.maxWidth).roundToInt())
        val h = barHeight()
        setMeasuredDimension(w, h)
        val pad = dp(look.padding)
        val n = cells.size
        if (n == 0) return
        val cellW = ((w - 2 * pad - dp(look.gap) * (n - 1)) / n).coerceAtLeast(0f)
        val cellH = (h - 2 * pad).coerceAtLeast(0f)
        for (c in cells) c.measure(MeasureSpec.makeMeasureSpec(cellW.toInt(), MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(cellH.toInt(), MeasureSpec.EXACTLY))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val n = cells.size
        if (n == 0) return
        val w = r - l
        val pad = dp(look.padding)
        val gap = dp(look.gap)
        val cellW = (w - 2 * pad - gap * (n - 1)) / n
        val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
        for ((i, c) in cells.withIndex()) {
            val slot = if (rtl) n - 1 - i else i
            val x = pad + slot * (cellW + gap)
            c.layout(x.roundToInt(), pad.roundToInt(), (x + cellW).roundToInt(), pad.roundToInt() + c.measuredHeight)
        }
    }

    override fun onDraw(canvas: Canvas) {
        val r = min(dp(look.corner), height / 2f)
        rect.set(0f, 0f, width.toFloat(), height.toFloat())
        canvas.drawRoundRect(rect, r, r, bgPaint)
        // The edge goes over the cells: drawn after them, in dispatchDraw.
    }

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        if (borderPaint.strokeWidth <= 0f) return
        val inset = borderPaint.strokeWidth / 2
        rect.set(inset, inset, width - inset, height - inset)
        val r = min(dp(look.corner), height / 2f) - inset
        canvas.drawRoundRect(rect, r, r, borderPaint)
    }

    /** One tab: its pill, icon, dot and name. A view of its own, so talkback and touch find it. */
    private inner class Cell : View(context) {
        var item = MatchTabItem("", match.MatchText(literal = ""), "")
        var label = ""
        private var open = false
        private var pillT = 0f
        private var anim: ValueAnimator? = null
        private var path: Path? = null
        private var drawable: Drawable? = null
        private var ink = Color.BLACK
        private val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
        private val pillRect = RectF()

        // No ripple (Compose's clickableNoIndication): the pill is the feedback.
        init {
            isClickable = true
            isFocusable = true
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            setOnClickListener { if (item.x.isNotEmpty()) onTab(item.x) }
        }

        fun bind(i: MatchTabItem) {
            item = i
            label = i.label.renderedString
            contentDescription = i.a11yLabel ?: if (compact) label else null
            drawable = iconFor?.invoke(i)?.mutate()
            path = if (drawable == null) theme.icon(i.icon) else null
            requestLayout(); invalidate()
        }

        fun restyle(ink: Int) { this.ink = ink; invalidate() }

        fun setOpen(on: Boolean, animate: Boolean) {
            isSelected = on
            if (on == open && anim == null) { pillT = if (on) 1f else 0f; invalidate(); return }
            open = on
            anim?.cancel(); anim = null
            val to = if (on) 1f else 0f
            if (!animate) { pillT = to; invalidate(); return }
            anim = ValueAnimator.ofFloat(pillT, to).apply {
                duration = look.pillMillis
                addUpdateListener { pillT = it.animatedValue as Float; invalidate() }
                addListener(object : android.animation.AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: android.animation.Animator) { if (anim === animation) anim = null }
                })
                start()
            }
        }

        private fun blend(a: Int, b: Int, t: Float): Int {
            val u = 1 - t
            return Color.argb(
                (Color.alpha(a) * u + Color.alpha(b) * t).roundToInt(),
                (Color.red(a) * u + Color.red(b) * t).roundToInt(),
                (Color.green(a) * u + Color.green(b) * t).roundToInt(),
                (Color.blue(a) * u + Color.blue(b) * t).roundToInt(),
            )
        }

        /** The name's size in px: [MVTabBarLook.labelSize] grown with the font scale up to its cap. */
        private fun labelPx(): Float {
            val scale = min(resources.configuration.fontScale, look.maxFontScale)
            return look.labelSize * scale * density
        }

        override fun onDraw(canvas: Canvas) {
            val accent = look.selectedInk ?: theme.tint ?: MV.tone(theme, "green") ?: Color.GREEN
            val pill = look.pill ?: ((accent and 0x00FFFFFF) or (0x21 shl 24))
            // The pill, faded in and out (Compose's animateColorAsState of the same colour).
            if (pillT > 0f) {
                pillPaint.color = pill
                pillPaint.alpha = (Color.alpha(pill) * pillT).roundToInt()
                pillRect.set(0f, 0f, width.toFloat(), height.toFloat())
                val r = min(dp(look.corner), height / 2f)
                canvas.drawRoundRect(pillRect, r, r, pillPaint)
            }
            val tint = if (open) accent else ink
            val icon = dp(look.iconSize)
            val showLabel = !compact && label.isNotEmpty()
            val lineH = dp(look.labelLineHeight) * (labelPx() / (look.labelSize * density)).coerceAtLeast(1f)
            val block = icon + if (showLabel) dp(look.labelGap) + lineH else 0f
            val top = (height - block) / 2f
            val left = (width - icon) / 2f
            // The icon.
            val d = drawable
            if (d != null) {
                d.setBounds(left.roundToInt(), top.roundToInt(), (left + icon).roundToInt(), (top + icon).roundToInt())
                d.setTint(tint)
                d.draw(canvas)
            } else path?.let { p ->
                canvas.save()
                canvas.translate(left, top)
                val s = icon / 24f
                canvas.scale(s, s)
                iconPaint.color = tint
                canvas.drawPath(p, iconPaint)
                canvas.restore()
            }
            // The badge: the app's dot, or the item's own (an empty badge is a dot, a word a capsule).
            val wire = item.badge
            val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
            val edgeX = if (rtl) left else left + icon
            val out = if (rtl) -1f else 1f
            dotPaint.color = look.badge ?: accent
            if (badges[item.x] == true || wire == "") {
                val ds = dp(look.dotSize)
                val cx = edgeX + out * (dp(look.dotOffsetX) - ds / 2)
                val cy = top - dp(look.dotOffsetY) + ds / 2
                canvas.drawCircle(cx, cy, ds / 2, dotPaint)
            } else if (!wire.isNullOrEmpty()) {
                textPaint.textSize = dp(9f) * min(resources.configuration.fontScale, look.maxFontScale)
                textPaint.typeface = MV.typeface(700, false)
                val tw = textPaint.measureText(wire)
                val bh = textPaint.textSize + dp(4f)
                val bw = max(bh, tw + dp(8f))
                val cx = edgeX + out * (dp(look.dotOffsetX))
                val by = top - dp(look.dotOffsetY)
                pillRect.set(cx - bw / 2, by, cx + bw / 2, by + bh)
                canvas.drawRoundRect(pillRect, bh / 2, bh / 2, dotPaint)
                textPaint.color = Color.WHITE
                canvas.drawText(wire, cx, by + bh / 2 - (textPaint.descent() + textPaint.ascent()) / 2, textPaint)
            }
            // The name: one line, never cut — a name too long for its cell is drawn smaller to fit.
            if (showLabel) {
                textPaint.typeface = MV.typeface(if (open) look.selectedLabelWeight else look.labelWeight, false)
                textPaint.color = tint
                var size = labelPx()
                textPaint.textSize = size
                val room = width - dp(4f)
                val wText = textPaint.measureText(label)
                if (wText > room && room > 0f) {
                    size *= room / wText
                    textPaint.textSize = size
                }
                val baseTop = top + icon + dp(look.labelGap)
                val y = baseTop + lineH / 2 - (textPaint.descent() + textPaint.ascent()) / 2
                canvas.drawText(label, width / 2f, y, textPaint)
            }
        }

        override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(info)
            info.className = "android.app.ActionBar\$Tab"
            info.text = label
            info.isSelected = open
        }
    }
}
