package match.views

import android.content.Context
import android.graphics.Path
import android.view.View
import android.view.ViewGroup
import match.MatchNode
import match.MatchSlot
import match.MatchVector

// Embedding Match in an app that keeps its own screens: the theme an app gives the engine
// and the fragment view that draws a column of nodes. Port of MUEmbed.swift.

class MVTextStyle(
    var size: Float,           // sp; follows the font scale, Android's existing behaviour
    var weight: String = "regular",
    var mono: Boolean = false,
    var caps: Boolean = false,
    var color: String? = null, // a colour or tone name
    var tabular: Boolean = false, // equal-width digits: a ticking value keeps its width
)

class MVButtonLook(
    var padH: Float, var padV: Float, var radius: Float,
    var labelSize: Float = 15f, var labelWeight: String = "semibold",
    var iconSize: Float = 15f, var iconWeight: String = "semibold",
    var gap: Float = 6f,
    var fill: String? = null,      // "pair", a colour name, "glass", or null for no fill
    var ink: String = "tone:ink",  // "pair", or "tone:<fallback colour name>"
    var outline: String? = null,
) {
    var hidesLabel = false
    var minWidth = 0f
    var minHeight = 0f
    var fillsWidth = false
    var fallbackIcon: String? = null
    /** dp: the smallest box a tap lands in; the drawn button stays its own size, centred (M3's 48dp). */
    var touchMin = 0f
    /** A trailing icon every button of this look draws (a menu's chevron), and the trailing icon size in dp. */
    var trailIcon: String? = null
    var trailSize = 14f
}

class MVInputLook {
    var fontSize = 15f; var weight = "semibold"; var fill: String? = "raised"; var ink = "ink"
    var padH = 12f; var padV = 10f; var radius = 12f; var labelGap = 6f
    /** A tone or colour for a 1dp outline, null for none. */
    var border: String? = null
    var minHeight = 0f
    /** sp; 0 keeps the font's own line height. */
    var lineHeight = 0f
}

class MVTheme {
    /** A look for light mode: the engine's own tones are then written darker in words and icons ([MV.ink]). */
    var light = false
    var tones: Map<String, Int> = emptyMap()          // colour ints, by tone name
    var tint: Int? = null
    var fills: Map<String, Pair<Int, Int>> = emptyMap()  // tone -> fill to ink-on-fill
    var surfaces: Map<String, Int> = emptyMap()
    var surfaceBorders: Map<String, Int> = emptyMap()
    var surfaceFillsWidth = false
    var buttonLooks: Map<String, MVButtonLook> = emptyMap()
    /** Surfaces a button draws as its look instead (Android draws a `soft` chip as a plain chip). */
    var buttonIgnoresSurfaces: Set<String> = emptySet()
    var inputLook: MVInputLook? = null
    var avatarColors: List<Int> = emptyList()
    var flexSpacersShare = false
    var dimsDisabledControls = true
    var glassTintAlpha = 0.55f
    /** SF Symbol point-size → box factor on iOS; Android Material icons fill their box (1.0). */
    var symbolScale = 1.4f
    /** URL image loading: the host wires Coil or the stock fallback; the target drops stale deliveries. */
    var imageLoader: (String, MVImageTarget) -> Unit = { url, target -> MVStockImageLoader.load(url, target) }
    var disabledButtonAlpha = 0.45f
    var barHeight = 8f
    var monoIsMonospaced = false
    var textStyles: Map<String, MVTextStyle> = emptyMap()
    /** The app's icons: a Path in a 24x24 viewport. */
    var icon: (String) -> Path? = { null }
    val colorCache = HashMap<String, Int>()
    val gradientCache = HashMap<String, MVBackdrop?>()

    companion object { val standard = MVTheme() }

    /** Encodes Android's configuration as Match's `env` JSON (`useEnv()`). */
    object Env {
        fun json(context: android.content.Context, top: Int = 0, bottom: Int = 0, locale: String = "en", keyboard: Int = 0): String {
            val config = context.resources.configuration
            val motionOff = android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
            val dark = (config.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
            return org.json.JSONObject()
                .put("w", config.screenWidthDp).put("h", config.screenHeightDp).put("top", top).put("bottom", bottom).put("keyboard", keyboard)
                .put("scheme", if (dark) "dark" else "light")
                .put("dynamicType", dynamicType(config.fontScale))
                .put("reduceMotion", motionOff)
                .put("sizeClass", if (config.screenWidthDp >= 600) "regular" else "compact")
                .put("locale", locale)
                .put("rtl", config.layoutDirection == android.view.View.LAYOUT_DIRECTION_RTL)
                .toString()
        }

        fun dynamicType(fontScale: Float): String = when {
            fontScale < 0.88f -> "small"
            fontScale < 0.97f -> "medium"
            fontScale < 1.06f -> "large"
            fontScale < 1.18f -> "xLarge"
            fontScale < 1.29f -> "xxLarge"
            fontScale < 1.5f -> "xxxLarge"
            fontScale < 1.8f -> "accessibility1"
            fontScale < 2.1f -> "accessibility2"
            else -> "accessibility3"
        }
    }

    /** Installs Match's standard surfaces, text styles, button/menu/input looks, and layout defaults from `tones`. */
    fun applyStandardLooks() {
        val raised = tones["raised"] ?: 0xFFFFFFFF.toInt()
        val line = tones["line"] ?: 0x22000000
        val bg = tones["background"] ?: raised
        val ink = tones["ink"] ?: 0xFF111815.toInt()
        val soft = tones["soft"] ?: ink
        val dim = tones["dim"] ?: soft
        val green = tones["green"] ?: 0xFF2E7D32.toInt()
        val insetRaised = (raised and 0x00FFFFFF) or (((((raised ushr 24) and 0xFF) * 0.6f).toInt()) shl 24)

        surfaces = mapOf("raised" to raised, "default" to raised, "elevated" to raised, "inset" to insetRaised, "line" to line, "page" to bg)
        surfaceBorders = mapOf("default" to line, "elevated" to line, "inset" to line, "glass" to line)

        fun ts(size: Float, weight: String, color: Int) = MVTextStyle(size, weight, color = "#%06X".format(0xFFFFFF and color))
        textStyles = mapOf(
            "display" to ts(32f, "heavy", ink),
            "title" to ts(17f, "heavy", ink),
            "sub" to ts(13f, "regular", dim),
            "body" to ts(15f, "semibold", ink),
            "label" to ts(13f, "semibold", soft),
            "caption" to ts(12f, "regular", dim),
            "hero" to ts(34f, "bold", ink).also { it.tabular = true },
            "value" to ts(17f, "bold", ink).also { it.tabular = true },
            "lead" to ts(15f, "bold", ink),
            "detail" to ts(13f, "regular", dim),
            "mono" to ts(13f, "regular", ink).also { it.mono = true },
            "button" to ts(15f, "semibold", ink),
            "eyebrow" to ts(11f, "heavy", dim).also { it.caps = true },
            "badge" to ts(10f, "heavy", green).also { it.caps = true },
        )

        fun look(chip: Boolean, icon: Boolean, fill: String?, fillsWidth: Boolean): MVButtonLook {
            val l = MVButtonLook(
                padH = if (icon) 0f else if (chip) 12f else 16f,
                padV = if (icon) 0f else if (chip) 6f else 11f,
                radius = if (chip || icon) 999f else 14f,
                labelSize = if (chip) 13f else 15f,
                iconSize = if (chip) 14f else 18f,
                fill = fill, ink = "pair",
            )
            if (chip) l.outline = "line"
            if (icon) { l.hidesLabel = true; l.minWidth = 42f; l.minHeight = 42f }
            else l.minHeight = if (chip) 32f else 44f
            l.fillsWidth = fillsWidth
            return l
        }
        val looks = HashMap<String, MVButtonLook>()
        looks["primary"] = look(chip = false, icon = false, fill = "glass-pair", fillsWidth = true)
        looks["glass-prominent"] = look(chip = false, icon = false, fill = "glass-pair", fillsWidth = true)
        looks["glass"] = look(chip = false, icon = false, fill = "glass", fillsWidth = true).also { it.outline = "line"; it.ink = "tone:ink" }
        looks["outline"] = look(chip = false, icon = false, fill = "raised", fillsWidth = true).also { it.outline = "line"; it.ink = "tone:ink" }
        looks["cancel"] = look(chip = false, icon = false, fill = "raised", fillsWidth = true).also { it.ink = "tone:ink" }
        looks["plain"] = look(chip = false, icon = false, fill = null, fillsWidth = false).also { it.ink = "tone:ink"; it.padH = 4f; it.padV = 4f }
        looks["chip"] = look(chip = true, icon = false, fill = "raised", fillsWidth = false).also { it.ink = "tone:ink" }
        looks["chip.lit"] = look(chip = true, icon = false, fill = "pair", fillsWidth = false).also { it.outline = null }
        looks["tool"] = look(chip = false, icon = false, fill = "raised", fillsWidth = false).also { it.ink = "tone:ink" }
        looks["round"] = look(chip = true, icon = false, fill = "raised", fillsWidth = false).also { it.ink = "tone:ink" }
        looks["icon"] = look(chip = false, icon = true, fill = "raised", fillsWidth = false).also { it.ink = "tone:ink" }
        looks[""] = looks.getValue("tool")

        val menuFill = MVButtonLook(padH = 12f, padV = 6f, radius = 16f, labelSize = 13f, iconSize = 16f, gap = 7f, fill = "raised", ink = "ink", outline = "line")
        menuFill.minHeight = 32f; menuFill.touchMin = 48f; menuFill.trailIcon = "chevron-down"; menuFill.trailSize = 16f
        val menuChip = MVButtonLook(padH = 12f, padV = 6f, radius = 999f, labelSize = 13f, iconSize = 14f, gap = 6f, fill = "raised", ink = "tone:ink", outline = "line")
        menuChip.minHeight = 32f
        val menuLink = MVButtonLook(padH = 11f, padV = 6f, radius = 999f, labelSize = 13f, iconSize = 14f, gap = 5f, fill = null, ink = "tone:green")
        menuLink.minHeight = 32f; menuLink.trailIcon = "chevron-down"; menuLink.trailSize = 16f
        val menuCircle = MVButtonLook(padH = 0f, padV = 0f, radius = 999f, iconSize = 20f, fill = "glass", ink = "tone:ink", outline = "line")
        menuCircle.hidesLabel = true; menuCircle.minWidth = 50f; menuCircle.minHeight = 50f; menuCircle.fallbackIcon = "more"
        for ((name, base) in listOf("fill" to menuFill, "chip" to menuChip, "link" to menuLink)) {
            looks["menu.$name"] = base
            val compact = MVButtonLook(base.padH, base.padV, base.radius, base.labelSize, base.labelWeight, base.iconSize, base.iconWeight, base.gap, base.fill, base.ink, base.outline)
            compact.minHeight = base.minHeight; compact.minWidth = base.minWidth; compact.touchMin = base.touchMin
            compact.hidesLabel = true; compact.gap = 0f
            looks["menu.$name.compact"] = compact
        }
        looks["menu.circle"] = menuCircle

        buttonIgnoresSurfaces = setOf("soft")
        buttonLooks = looks
        inputLook = MVInputLook().also {
            it.fontSize = 16f; it.weight = "regular"; it.fill = null; it.ink = "ink"
            it.padH = 16f; it.padV = 16f; it.radius = 12f; it.labelGap = 6f; it.border = "line"; it.minHeight = 56f; it.lineHeight = 24f
        }
        surfaceFillsWidth = true
        symbolScale = 1f
        glassTintAlpha = 0.18f
        dimsDisabledControls = false
    }
}

interface MVImageTarget {
    fun setBitmap(b: android.graphics.Bitmap)
    fun setDrawable(d: android.graphics.drawable.Drawable) {}
    fun isActive(): Boolean
}

/** Stock fallback loader: HttpURLConnection on a small executor, an LruCache at 1/8 of the heap. */
object MVStockImageLoader {
    private val executor = java.util.concurrent.Executors.newFixedThreadPool(2)
    // Capacity in units of sizeOf: bytes, 1/8 of the heap.
    private val cache = object : android.util.LruCache<String, android.graphics.Bitmap>(
        (Runtime.getRuntime().maxMemory() / 8).toInt().coerceAtLeast(1)
    ) {
        override fun sizeOf(key: String, value: android.graphics.Bitmap) = value.byteCount
    }

    fun load(url: String, target: MVImageTarget) {
        cache.get(url)?.let { if (target.isActive()) target.setBitmap(it); return }
        executor.execute {
            try {
                val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
                conn.connectTimeout = 10000; conn.readTimeout = 10000
                conn.instanceFollowRedirects = true
                val bmp = android.graphics.BitmapFactory.decodeStream(conn.inputStream)
                conn.disconnect()
                if (bmp != null) {
                    cache.put(url, bmp)
                    if (target.isActive()) target.setBitmap(bmp)
                }
            } catch (_: Exception) { /* a failed image stays the placeholder fill, as compose's error state */ }
        }
    }
}

class MVContext {
    var onTap: (String, String) -> Unit = { _, _ -> }
    var vectors: Map<String, MatchVector> = emptyMap()
    /** The app's view for a slot; the second argument is the view it gave last time, to reuse. */
    var slot: (MatchSlot, View?) -> View? = { _, _ -> null }
    var animating = false
    var requestedAnim: String? = null
    /** Ids of the tree being replaced, while a screen with `anim` replaces it; null otherwise. */
    var prevIds: Set<String>? = null

    /** Wire `anim`: a node whose id the replaced tree didn't have fades in, risen 8dp. */
    fun entering(v: View) {
        val prev = prevIds ?: return
        val id = (v as? MVNodeView)?.node?.id ?: return
        if (id in prev) return
        v.alpha = 0f
        // A live gesture owns its view's translation.
        val rises = v.node.gesture == null
        if (rises) v.translationY = MV.dp(8f)
        val target = (v as MVNodeView).let { if (it.node.hidden == true) 0f else ((it.node.opacity ?: 1.0).toFloat()) }
        v.animate().alpha(target).setDuration(250).also { if (rises) it.translationY(0f) }.start()
    }
    var invalidate: () -> Unit = {}
    var theme: MVTheme = MVTheme.standard
    fun tap(t: match.MatchTap?) { if (t != null) onTap(t.action, t.arg) }

    // Scroll effects (wire `se`): nodes with an effect register here; a scroll source (MVPage's body)
    // feeds [fxScrollY]/[fxViewportH] through MVFragmentView.applyScroll, NaN meaning no source yet.
    val fxNodes = ArrayList<MVNodeView>()
    var fxScrollY = Float.NaN
    var fxViewportH = 0f

    fun registerFx(v: MVNodeView) { if (!fxNodes.contains(v)) fxNodes.add(v) }
    fun unregisterFx(v: MVNodeView) { fxNodes.remove(v) }

    /** Applies the registered scroll effects, positions accumulated in px up to [root] (the fragment). */
    fun applyScrollFx(root: View) {
        val sy = fxScrollY
        if (sy.isNaN() || fxNodes.isEmpty()) return
        val vp = fxViewportH
        val parallaxLim = MV.dp(40f)
        val it = fxNodes.iterator()
        while (it.hasNext()) {
            val v = it.next()
            val se = v.node.scrollEffect
            if (se == null) { v.resetFx(); it.remove(); continue }
            var acc = 0f
            var cur: View? = v
            var inside = false
            while (cur != null) {
                if (cur === root) { inside = true; break }
                acc += cur.top.toFloat()
                cur = cur.parent as? View
            }
            if (!inside) { v.resetFx(); it.remove(); continue }
            val h = v.height.toFloat()
            var a = 1f; var sc = 1f; var ty = 0f
            if (se == "fade" || se == "scale") {
                val vis = if (h <= 0f || vp <= 0f) 1f
                else ((minOf(acc + h, sy + vp) - maxOf(acc, sy)) / h).coerceIn(0f, 1f)
                if (se == "fade") a = 0.25f + 0.75f * vis
                else { sc = 0.9f + 0.1f * vis; a = 0.65f + 0.35f * vis }
            } else if (se == "parallax") {
                ty = (-0.15f * (acc - sy)).coerceIn(-parallaxLim, parallaxLim)
            } else if (se == "hero") {
                ty = if (sy > 0f) sy * 0.5f else 0f
            }
            v.setFx(a, sc, ty)
        }
    }
}

/** A run of Match nodes laid out top to bottom at the view's width. */
class MVFragmentView(context: Context, val theme: MVTheme = MVTheme.standard) : ViewGroup(context) {
    var onTap: (String, String) -> Unit
        get() = ctx.onTap
        set(v) { ctx.onTap = v }
    var slot: (MatchSlot, View?) -> View?
        get() = ctx.slot
        set(v) { ctx.slot = v }
    /** Row gap in dp. */
    var spacing = 14f
        set(v) { field = v; column.spacing = MV.dp(v); dirtyLayout() }
    /** Lazy: rows materialise only as they near the visible window (setVisibleWindow), for long scrolls. */
    var lazy: Boolean
        get() = column.lazy
        set(v) { column.lazy = v }
    var onHeightChange: (() -> Unit)? = null
    /** The rows share the height this view is given (a `fit` screen), instead of running past its end. */
    var fills = false

    private var lastWindowBottom = 0f

    /** The visible window in this fragment's coordinates (px): a lazy column materialises rows as they
     *  near it, re-laying out only while rows are pending AND the window grew — never on the way back. */
    fun setVisibleWindow(top: Float, bottom: Float) {
        column.visibleMaxY = bottom - paddingTop
        if (column.hasPending && bottom > lastWindowBottom + 1f) {
            lastWindowBottom = bottom
            column.markDirty()
            if (isInLayout) {
                post { requestLayout(); onHeightChange?.invoke() }
            } else {
                requestLayout()
                onHeightChange?.invoke()
            }
        }
    }

    private val ctx = MVContext()
    private val column: MVColumn

    init {
        ctx.theme = theme
        MV.resources = resources
        MV.density = resources.displayMetrics.density
        MV.scaledDensity = resources.displayMetrics.scaledDensity
        clipChildren = false
        column = MVColumn(ctx, this)
        column.spacing = MV.dp(spacing)
        ctx.invalidate = { dirtyLayout() }
    }

    private var laidW = -1

    override fun setPadding(left: Int, top: Int, right: Int, bottom: Int) {
        if (left == paddingLeft && top == paddingTop && right == paddingRight && bottom == paddingBottom) return
        super.setPadding(left, top, right, bottom)
        laidW = -1
        @Suppress("SENSELESS_COMPARISON") // the View constructor may set padding before column exists
        if (column != null) column.markDirty()
    }
    private var laidH = -1

    private fun dirtyLayout() {
        column.markDirty()
        requestLayout()
        onHeightChange?.invoke()
    }

    /** Replaces the nodes. Views of nodes that are still there (same id, or same place) are kept and updated. */
    fun set(nodes: List<MatchNode>, vectors: Map<String, MatchVector> = emptyMap(), animated: Boolean = false) {
        ctx.vectors = vectors
        // Wire `anim`: entering nodes fade in; never on the first screen, and a plain delta update never animates.
        ctx.prevIds = if (animated && shownIds != null) shownIds else null
        ctx.animating = ctx.prevIds != null
        val changed = column.set(nodes)
        if (animated || shownIds != null) shownIds = HashSet<String>().also { ids -> nodes.forEach { collectIds(it, ids) } }
        if (changed) {
            lastWindowBottom = 0f
            dirtyLayout()
            // The views of entering nodes are made in the next layout pass; the replaced ids stay until then.
            if (ctx.prevIds != null) post { ctx.prevIds = null; ctx.animating = false }
        } else { ctx.prevIds = null; ctx.animating = false }
    }

    private var shownIds: Set<String>? = null

    private fun collectIds(n: MatchNode, out: MutableSet<String>) {
        n.id?.let(out::add)
        val kids = when (val k = n.kind) {
            is match.MatchNodeKind.Stack -> k.v.children
            is match.MatchNodeKind.Row -> k.v.children
            is match.MatchNodeKind.Button -> k.v.children
            is match.MatchNodeKind.ListNode -> k.v.children
            is match.MatchNodeKind.Chart -> k.v.children
            is match.MatchNodeKind.Canvas -> k.v.children
            else -> null
        }
        kids?.forEach { collectIds(it, out) }
    }

    /** Dev only: what the renderer cuts off by accident (see [MVClipAudit]). */
    fun clipAudit(): List<String> = MVClipAudit.audit(this)

    /** Re-resolves every text, colour and font without a new screen (language, units or theme change). */
    fun refresh() {
        MV.invalidateMetrics()
        theme.colorCache.clear()
        column.refreshTraits()
        dirtyLayout()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        if (w != laidW || column.dirty) {
            laidW = w
            // An empty fragment takes no room, padding or not.
            laidH = if (column.isEmpty) 0 else column.measureHeight((w - paddingLeft - paddingRight).toFloat()).toInt() + paddingTop + paddingBottom
        }
        val hMode = MeasureSpec.getMode(heightMeasureSpec)
        val h = when (hMode) {
            MeasureSpec.EXACTLY -> MeasureSpec.getSize(heightMeasureSpec)
            MeasureSpec.AT_MOST -> minOf(laidH, MeasureSpec.getSize(heightMeasureSpec))
            else -> laidH
        }
        setMeasuredDimension(w, h)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l - paddingLeft - paddingRight
        if (w <= 0) return
        column.originX = paddingLeft.toFloat(); column.originY = paddingTop.toFloat()
        if (fills) column.layout(w.toFloat(), (b - t - paddingTop - paddingBottom).coerceAtLeast(0).toFloat()) else column.layout(w.toFloat())
        // Fresh positions after every pass, so a laid-out screen is right before any scroll.
        if (ctx.fxNodes.isNotEmpty()) ctx.applyScrollFx(this)
    }

    /** The scroll source feeding this fragment's scroll effects (MVPage's body); never called in a fixed embed. */
    fun applyScroll(y: Int, viewportHeight: Int) {
        ctx.fxScrollY = y.toFloat()
        ctx.fxViewportH = viewportHeight.toFloat()
        ctx.applyScrollFx(this)
    }
}

/**
 * Dev only (the Android parity lane): pixels the renderer cuts off by accident, which a screenshot
 * diff can't see because every lane cuts them the same way. A node hanging outside an ancestor
 * that clips it (a badge offset over a thumbnail's corner), and text laid out shorter than its
 * first line (a pill drawn empty). Compose's MatchClipAudit, over the view tree.
 */
object MVClipAudit {
    fun audit(root: View): List<String> {
        val out = LinkedHashSet<String>()
        val d = root.resources.displayMetrics.density
        fun dp(px: Float) = Math.round(px / d)
        fun label(v: MVNodeView): String = when (val k = v.node.kind) {
            is match.MatchNodeKind.Text -> "text \"" + k.v.renderedString.take(24) + "\""
            is match.MatchNodeKind.Stack -> if (k.v.dir == "z") "box" else "column"
            else -> v.kind.name.lowercase()
        }
        val loc = IntArray(2)
        fun rect(v: View): android.graphics.RectF { v.getLocationInWindow(loc); return android.graphics.RectF(loc[0].toFloat(), loc[1].toFloat(), loc[0] + v.width.toFloat(), loc[1] + v.height.toFloat()) }
        fun walk(v: View, clip: MVNodeView?) {
            if (v.visibility != View.VISIBLE || v.width == 0 && v.height == 0) return
            if (v is MVNodeView && clip != null) {
                val c = rect(clip); val me = rect(v)
                val sides = listOfNotNull(
                    (c.left - me.left).takeIf { it > 1f }?.let { "left" to it },
                    (c.top - me.top).takeIf { it > 1f }?.let { "top" to it },
                    (me.right - c.right).takeIf { it > 1f }?.let { "right" to it },
                    (me.bottom - c.bottom).takeIf { it > 1f }?.let { "bottom" to it },
                )
                if (sides.isNotEmpty()) out += "clipped: ${label(v)} sticks out of ${label(clip)} that clips it (" + sides.joinToString(", ") { (s, px) -> "${dp(px)}dp $s" } + ")"
            }
            // Catch a shadow cut by a padded host even when the node itself fits.
            // Only inspect fully visible nodes, since scrollers intentionally crop at the viewport.
            if (v is MVNodeView && v.elevation > 0f) {
                val box = rect(v)
                val shadow = android.graphics.RectF(box).apply {
                    inset(-v.elevation, -v.elevation)
                    bottom += v.elevation
                }
                var child: View = v
                while (true) {
                    val parent = child.parent as? ViewGroup ?: break
                    val bounds = rect(parent)
                    val padded = parent.clipToPadding &&
                        (parent.paddingLeft + parent.paddingTop + parent.paddingRight + parent.paddingBottom > 0)
                    if (padded) {
                        bounds.left += parent.paddingLeft
                        bounds.top += parent.paddingTop
                        bounds.right -= parent.paddingRight
                        bounds.bottom -= parent.paddingBottom
                    }
                    val limit = if (parent.clipChildren && child !== v) rect(child) else bounds
                    if ((parent.clipChildren || parent.clipToOutline || padded) &&
                        limit.contains(box) && !limit.contains(shadow)) {
                        out += "clipped: shadow of ${label(v)} needs more space in ${parent.javaClass.simpleName}"
                        break
                    }
                    child = parent
                }
            }
            if (v is MVTextView) {
                val l = v.layout
                if (l != null && l.lineCount > 0 && l.text.isNotEmpty() && v.height > 0) {
                    val line = l.getLineBottom(0) - l.getLineTop(0)
                    if (v.height + 1 < line) out += "clipped: text \"" + l.text.take(24) + "\" is ${dp(v.height.toFloat())}dp tall, one line needs ${dp(line.toFloat())}dp"
                }
            }
            if (v is android.view.ViewGroup) {
                val next = if (v is MVNodeView && v.clips) v else clip
                for (i in 0 until v.childCount) walk(v.getChildAt(i), next)
            }
        }
        walk(root, null)
        return out.toList()
    }
}
