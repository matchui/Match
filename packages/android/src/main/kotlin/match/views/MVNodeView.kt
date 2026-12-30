package match.views

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import match.combinedTapLabel
import match.MatchNode
import match.MatchNodeKind
import kotlin.math.max
import kotlin.math.min

// The node view: chrome, modifiers, child reconciliation and the measure/place recursion.
// Port of MUNodeView.swift. Layout math is in px; wire values convert at configure time.
// TODO(port): transitions/animations, loop, blend, mask, badge, backdrop blur, dashed borders,
// uneven corner radii, popover/actionSheet, a11y hints, glass surfaces.

class MVProposal(var w: Float? = null, var h: Float? = null) {
    override fun equals(o: Any?) = o is MVProposal && o.w == w && o.h == h
    override fun hashCode() = (w?.hashCode() ?: 0) * 31 + (h?.hashCode() ?: 0)
}

data class MVEnv(val expand: Boolean = false, val redacted: Boolean = false, val inList: Boolean = false, val inRow: Boolean = false, val inToolbar: Boolean = false)

enum class MVKind {
    VStack, ZStack, Row, Flow, Spacer, Text, RichText, Icon, Avatar, UrlImage, Vector, Button, HoldButton,
    Input, Toggle, Grid, HList, VList, WindowList, SVList, Table, Sticky, Chart, Canvas, Map, Camera, Slot, Disclosure, Unknown;

    companion object {
        fun of(node: MatchNode): MVKind = when (val k = node.kind) {
            is MatchNodeKind.Stack -> {
                if (k.v.disclosure == true && k.v.isSection == true) Disclosure
                else if ((k.v.children?.isEmpty() != false) && node.aspect == null && node.bg == null && node.surface == null && node.border == null && node.w == null && node.h == null) Spacer
                else if (k.v.dir == "z") ZStack else VStack
            }
            is MatchNodeKind.Row -> if (k.v.fit == "wrap") Flow else Row
            is MatchNodeKind.Text -> if (!k.v.isPlainText || k.v.markdown == true || k.v.timer != null || k.v.gradient != null) RichText else Text
            is MatchNodeKind.Button -> if ((k.v.holdMs ?: 0.0) > 0.0 && (k.v.tap ?: node.tap) != null) HoldButton else Button
            is MatchNodeKind.Image -> when {
                k.v.vec != null -> Vector
                k.v.sfSymbol != null || k.v.icon != null -> Icon
                k.v.url != null -> UrlImage
                k.v.initials != null -> Avatar
                else -> Unknown
            }
            is MatchNodeKind.ListNode -> when {
                (k.v.minItemW ?: 0.0) > 0.0 || (k.v.cols?.firstOrNull() ?: 0) > 0 -> Grid
                k.v.dir == "window" -> WindowList
                k.v.dir == "sv" -> SVList
                k.v.dir == "h" -> HList
                k.v.sticky == true -> Sticky
                else -> VList
            }
            is MatchNodeKind.Chart -> Chart
            is MatchNodeKind.Canvas -> Canvas
            is MatchNodeKind.Input -> Input
            is MatchNodeKind.Toggle -> Toggle
            is MatchNodeKind.Slot -> when (k.v.name) { "__map__" -> Map; "__camera__" -> Camera; else -> Slot }
            else -> Unknown
        }
    }
}

class MVChromeDefaults {
    var padH = 0f; var padV = 0f; var radius = 0f
    var marginH = 0f; var marginT = 0f; var marginB = 0f  // dp; outside the drawn chrome, inside the measured size
    var elevationDp = 0f
    var fill: Int? = null; var bg: String? = null; var surface: String? = null
    var glassTint: Int? = null; var outline: Int? = null
    var alignX = 0.5f; var alignY = 0.5f
    var clip = false; var interactive = false
    var minW = 0f; var minH = 0f
}

/** Per-kind drawing and layout. The node view owns chrome, modifiers and child reconciliation. */
open class MVContent(val host: MVNodeView) {
    val ctx: MVContext get() = host.ctx
    open fun configure(node: MatchNode) {}
    open fun measure(p: MVProposal): Pair<Float, Float> = 0f to 0f
    open fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {}
    open val greedyW: Boolean get() = false
    open val greedyH: Boolean get() = false
    open val kidsParent: ViewGroup get() = host
    open fun firstBaseline(): Float? = null
    open val ignoresSurface: Boolean get() = false
    open val chrome: MVChromeDefaults get() = MVChromeDefaults()
    open val fillOverride: Boolean? get() = null
    open val handlesTap: Boolean get() = false
    /** True when the measured size depends on the height proposal (spacer/greedy distribution). */
    open val heightDependent: Boolean get() = false
    /** True when the measured size depends on the width proposal (wrapping text, rows). */
    open val widthDependent: Boolean get() = true
    open fun traitsChanged() {}
    val kids: List<MVNodeView> get() = host.kids
    fun childEnv(expand: Boolean = false, inList: Boolean = false, inRow: Boolean = false, inToolbar: Boolean = false) =
        MVEnv(expand, host.env.redacted || host.node.redacted == true, inList, inRow, inToolbar || host.env.inToolbar)
}

class MVNodeView(context: Context, var node: MatchNode, var env: MVEnv, val ctx: MVContext) : ViewGroup(context) {
    val kind: MVKind = MVKind.of(node)
    var content: MVContent = makeContent(kind, this)
    val kids = ArrayList<MVNodeView>()
    private val behind = ArrayList<MVNodeView>()
    private val front = ArrayList<MVNodeView>()
    private val allKids = ArrayList<MVNodeView>()
    private var layerFill = true
    private var layerAlign = 0.5f to 0.5f
    var key = ""

    // resolved chrome, px
    private var padT = 0f; private var padL = 0f; private var padB = 0f; private var padR = 0f
    private var fixedW: Float? = null; private var fixedH: Float? = null
    private var minWv: Float? = null; private var minHv: Float? = null
    private var maxHv: Float? = null; private var maxWv: Float? = null
    private var aspect: Float? = null
    private var fillW = false
    private var marginH = 0f; private var marginT = 0f; private var marginB = 0f
    private var radius = 0f
    private var cornerPath: List<Float>? = null
    private var alignX = 0.5f; private var alignY = 0.5f
    private var offsetX = 0f; private var offsetY = 0f
    var greedyW = false; private set
    var greedyH = false; private set
    var placeAlign: Pair<Float, Float>? = null; private set
    var priority = 0.0; private set
    private var tapAction: String? = null
    private var tapArg: String? = null
    // Modifier/fx transform state: the wire rotate/scale/opacity are the base a scroll effect multiplies.
    private var fxBaseAlpha = 1f
    private var modScale = 1f
    private var fxA = 1f
    private var fxS = 1f
    private var fxTy = 0f
    // Where a live gesture has the view (MVGestures), over all of the above: px, factor, degrees.
    private var liveX = 0f; private var liveY = 0f
    private var liveS = 1f; private var liveR = 0f
    private var gestures: MVGestures? = null
    private val bg = GradientDrawable()
    /** This node cuts off what its children draw outside it (the clip audit checks against it). */
    var clips = false; private set
    private var bgUsed = false

    private val sizeCache = ArrayList<Pair<MVProposal, Pair<Float, Float>>>(4)
    private var contentX = 0f; private var contentY = 0f; private var contentW = 0f; private var contentH = 0f
    private var innerW = 0f; private var innerH = 0f

    val isSpacer: Boolean get() = kind == MVKind.Spacer && !(ctx.theme.flexSpacersShare && (node.flex ?: 0) > 0)

    private var groupForAccessibility = false

    init { MV.cNodeViews++; configure(); setWillNotDraw(false) }

    /** Returns true when anything in this subtree changed; the caller's cached sizes are then stale too. */
    fun update(n: MatchNode, e: MVEnv): Boolean {
        if (e == env && n === node) return false
        if (e == env && n == node) return false // structural fallback; unchanged children are identical instances
        val paintOnly = e == env && isPaintOnlyChange(node, n)
        node = n
        env = e
        configure()
        sizeCache.clear()
        if (paintOnly) invalidate() else requestLayout()
        // The content's own views (text, icon, label) draw from a recorded display list: a new string at
        // the same frame (a fill-width count) would keep showing the old one unless they redraw.
        for (i in 0 until childCount) getChildAt(i).let { if (it !is MVNodeView) it.invalidate() }
        return true
    }

    /** Colour/tone/on/off/lit changes repaint without a re-measure. */
    private fun isPaintOnlyChange(a: MatchNode, b: MatchNode): Boolean {
        if (a.tone == b.tone && a.surface == b.surface && a.bg == b.bg && a.border == b.border && a.opacity == b.opacity && a.hidden == b.hidden) {
            val ka = a.kind; val kb = b.kind
            if (ka::class != kb::class) return false
            if (ka is MatchNodeKind.Toggle && kb is MatchNodeKind.Toggle && ka.v.label == kb.v.label) return true
            if (ka is MatchNodeKind.Button && kb is MatchNodeKind.Button && ka.v.label == kb.v.label && ka.v.icon == kb.v.icon && ka.v.children == kb.v.children && ka.v.items == kb.v.items) return true
            if (ka is MatchNodeKind.Text && kb is MatchNodeKind.Text && ka.v == kb.v) return true
        }
        return false
    }

    fun invalidateUp() {
        var v: View? = this
        while (v != null) { if (v is MVNodeView) v.sizeCache.clear(); v = v.parent as? View }
        ctx.invalidate()
    }

    fun refreshTraits() {
        configure()
        content.traitsChanged()
        sizeCache.clear()
        requestLayout()
        for (i in 0 until childCount) getChildAt(i).invalidate()
        for (k in allKids) k.refreshTraits()
    }

    fun configure() {
        val n = node
        content.configure(n)
        val d = content.chrome
        val surface = !content.ignoresSurface
        val expanded = env.expand || (n.flex ?: 0) > 0
        if (surface) {
            val pe = n.padEdges
            if (pe != null && pe.size == 4) {
                padT = MV.dp(pe[0]); padR = MV.dp(pe[1]); padB = MV.dp(pe[2]); padL = MV.dp(pe[3])
            } else {
                val ph = MV.dp((n.padX ?: n.pad ?: 0).toFloat()); val pv = MV.dp((n.padY ?: n.pad ?: 0).toFloat())
                padT = pv; padB = pv; padL = ph; padR = ph
            }
        } else { padT = 0f; padB = 0f; padL = 0f; padR = 0f }
        padL += MV.dp(d.padH); padR += MV.dp(d.padH); padT += MV.dp(d.padV); padB += MV.dp(d.padV)
        fixedW = if (surface) n.w?.let { MV.dp(it.toFloat()) } else null
        fixedH = if (surface) n.h?.let { MV.dp(it.toFloat()) } else null
        minWv = if (surface) n.minW?.let { MV.dp(it.toFloat()) } else null
        minHv = if (surface) n.minH?.let { MV.dp(it.toFloat()) } else null
        if (d.minW > 0) minWv = max(minWv ?: 0f, MV.dp(d.minW))
        if (d.minH > 0) minHv = max(minHv ?: 0f, MV.dp(d.minH))
        maxHv = if (surface) n.maxH?.let { MV.dp(it.toFloat()) } else null
        maxWv = n.maxW?.let { MV.dp(it.toFloat()) }
        aspect = n.aspect?.toFloat()
        var wantsFill = n.fill == true || expanded
        val fo = content.fillOverride
        if (fo != null) wantsFill = fo
        else if (!env.inRow && ctx.theme.surfaceFillsWidth && (kind == MVKind.VStack || kind == MVKind.ZStack) && n.fill != false && (n.surface != null || n.bg != null) && n.surface != "line") wantsFill = true
        fillW = surface && wantsFill && n.w == null
        offsetX = if (surface) MV.dp((n.offsetX ?: 0).toFloat()) else 0f
        offsetY = if (surface) MV.dp((n.offsetY ?: 0).toFloat()) else 0f
        placeAlign = n.place?.let { MV.boxAlign(it) }
        priority = n.priority ?: 0.0
        marginH = MV.dp(d.marginH); marginT = MV.dp(d.marginT); marginB = MV.dp(d.marginB)
        alignX = d.alignX; alignY = d.alignY
        radius = if (surface) MV.dp((n.radius ?: d.radius.toDouble()).toFloat()) else 0f

        // fill/border, one reusable GradientDrawable (TODO(port): glass effect, backdrops)
        if (surface) {
            val sf = d.surface ?: n.surface
            val bgc = d.bg ?: n.bg
            var gradient: MVBackdrop? = null
            var fill: Int? = d.fill
            fun alpha(c: Int, a: Float): Int = android.graphics.Color.argb((a * 255).toInt(), android.graphics.Color.red(c), android.graphics.Color.green(c), android.graphics.Color.blue(c))
            if (bgc != null) {
                gradient = MV.backdrop(ctx.theme, bgc)
                if (gradient == null) fill = MV.color(ctx.theme, bgc)
                else fill = null
            }
            else if (ctx.theme.surfaces.containsKey(sf ?: "")) fill = ctx.theme.surfaces[sf ?: ""]
            else when (sf) {
                // solid: the tone's fill pair or the tone itself (MUNodeView.applySurface).
                "solid" -> fill = ctx.theme.fills[n.tone ?: ""]?.first ?: MV.tone(ctx.theme, n.tone)
                // soft: the tone colour at 0.14 alpha.
                "soft" -> fill = (MV.tone(ctx.theme, n.tone) ?: MV.tone(ctx.theme, "ink") ?: 0).let { if (it == 0) android.graphics.Color.argb(36, 128, 128, 128) else alpha(it, 0.14f) }
                // glass-tint: the tone colour at the theme's glassTintAlpha (glass itself stays raised@0.72 for now).
                "glass-tint" -> fill = (MV.color(ctx.theme, bgc) ?: MV.tone(ctx.theme, n.tone) ?: ctx.theme.tint)?.let { alpha(it, ctx.theme.glassTintAlpha) }
                "glass", "glass-dark" -> fill = ctx.theme.surfaces["raised"]?.let { alpha(it, 0.94f) } // nothing is blurred behind it here: any thinner and words over a picture can not be read
                "inset" -> fill = ctx.theme.surfaces["raised"]?.let { alpha(it, 0.6f) }
                "line" -> fill = MV.tone(ctx.theme, "line") ?: android.graphics.Color.argb(36, 128, 128, 128)
                "elevated", "default" -> fill = ctx.theme.surfaces["raised"]
            }
            var stroke: Int? = null
            if (n.border != null && n.border != "none") stroke = MV.color(ctx.theme, n.border)
            else if (d.outline != null) stroke = d.outline
            else if ((kind == MVKind.VStack || kind == MVKind.ZStack) && n.border != "none") stroke = ctx.theme.surfaceBorders[sf ?: ""]
            // Uneven corners (topLeading, topTrailing, bottomTrailing, bottomLeading), in dp.
            val rc = n.radiusCorners?.takeIf { it.size == 4 }?.map { MV.dp(it.toFloat()) }
            cornerPath = rc
            if (fill != null || stroke != null || radius > 0 || gradient != null || rc != null) {
                val g = gradient
                if (g != null) {
                    bg.colors = g.colors
                    bg.orientation = when (g.kind) {
                        MVBackdrop.VERTICAL -> GradientDrawable.Orientation.TOP_BOTTOM
                        MVBackdrop.HORIZONTAL -> GradientDrawable.Orientation.LEFT_RIGHT
                        else -> GradientDrawable.Orientation.TL_BR
                    }
                } else bg.setColor(fill ?: android.graphics.Color.TRANSPARENT)
                if (rc != null) {
                    val rtl = layoutDirection == View.LAYOUT_DIRECTION_RTL
                    val (tl, tr, br, bl) = if (rtl) listOf(rc[1], rc[0], rc[3], rc[2]) else rc
                    bg.cornerRadii = floatArrayOf(tl, tl, tr, tr, br, br, bl, bl)
                } else bg.cornerRadius = if (radius >= 999) 10000f else radius
                val sw = max(1, MV.dp((n.borderWidth ?: 1.0).toFloat()).toInt())
                if (stroke == null) bg.setStroke(0, android.graphics.Color.TRANSPARENT)
                else if (n.dashed == true) bg.setStroke(sw, stroke, MV.dp(5f), MV.dp(4f)) // iOS's [5, 4] dash
                else bg.setStroke(sw, stroke)
                background = bg
                bgUsed = true
                // Compose's MatchStack rule: a stack with corners, a fill or a border clips its
                // children (a photo bleeding to the card edge); a plain stack doesn't, so a
                // child's shadow or an offset badge stays whole.
                val stackClip = (kind == MVKind.VStack || kind == MVKind.ZStack) &&
                    ((n.radius ?: 0.0) != 0.0 || rc != null || n.bg != null || n.surface != null || stroke != null)
                clips = d.clip || n.clip == true || stackClip
            } else {
                clips = d.clip || n.clip == true
                if (bgUsed) { background = null; bgUsed = false }
            }
        } else clips = d.clip
        // Compose's .clip(shape): a clipping node cuts everything to its own outline. clipChildren
        // stays off: it would cut each child to the child's own bounds (a chart's end dot, a shadow).
        clipToOutline = clips
        clipChildren = false
        // Shadows (sh modifier): View.elevation with the node's radius as the outline, the wire
        // colour for ambient/spot. Elevation approximates blur+y as one z value.
        // One shared outline provider for clipping and shadows, keyed on the node's radius.
        outlineProvider = object : android.view.ViewOutlineProvider() {
            override fun getOutline(view: View, outline: android.graphics.Outline) {
                val rc = cornerPath
                if (rc != null) {
                    // A path outline clips only from API 33; earlier the node keeps its square outline.
                    if (android.os.Build.VERSION.SDK_INT >= 33) {
                        val rtl = view.layoutDirection == View.LAYOUT_DIRECTION_RTL
                        val (tl, tr, br, bl) = if (rtl) listOf(rc[1], rc[0], rc[3], rc[2]) else rc
                        outline.setPath(android.graphics.Path().apply {
                            addRoundRect(0f, 0f, view.width.toFloat(), view.height.toFloat(), floatArrayOf(tl, tl, tr, tr, br, br, bl, bl), android.graphics.Path.Direction.CW)
                        })
                    } else outline.setRect(0, 0, view.width, view.height)
                } else if (radius > 0) outline.setRoundRect(0, 0, view.width, view.height, if (radius >= 999) view.height / 2f else radius)
                else outline.setRect(0, 0, view.width, view.height)
            }
        }
        val sh = n.shadow
        if (sh != null || d.elevationDp > 0) {
            elevation = if (sh != null) MV.dp((sh.y + sh.blur / 2).toFloat()) else MV.dp(d.elevationDp)
            val scol = MV.color(ctx.theme, sh?.color) ?: Color.argb(56, 0, 0, 0)
            val shadowColor = Color.argb(if (sh == null) 112 else 255, Color.red(scol), Color.green(scol), Color.blue(scol))
            if (android.os.Build.VERSION.SDK_INT >= 28) {
                outlineAmbientShadowColor = shadowColor
                outlineSpotShadowColor = shadowColor
            }
        } else if (elevation != 0f) { elevation = 0f }

        // iOS rule: buttons dim by the theme's disabledButtonAlpha; toggles/inputs are dimmed as a
        // whole only when the theme dims disabled controls; everything else dims to 0.45.
        val buttonOff = (n.kind as? MatchNodeKind.Button)?.v?.off == true
        val off = if (n.disabled != true && !buttonOff) 1f
        else if (kind == MVKind.Button || kind == MVKind.HoldButton) ctx.theme.disabledButtonAlpha
        else if ((kind == MVKind.Toggle || kind == MVKind.Input) && !ctx.theme.dimsDisabledControls) 1f
        else 0.45f
        fxBaseAlpha = ((n.opacity ?: 1.0) * (if (n.hidden == true) 0.0 else 1.0)).toFloat() * off
        alpha = fxBaseAlpha * fxA
        // Wire rotate/scale, degrees/factor around the centre (the View pivot default), as MUNodeView applies them.
        rotation = (n.rotate ?: 0.0).toFloat() + liveR
        modScale = (n.scale ?: 1.0).toFloat()
        val msc = modScale * fxS * liveS
        scaleX = msc; scaleY = msc
        if (n.scrollEffect != null) ctx.registerFx(this) else ctx.unregisterFx(this)
        val interactive = n.hitTest != false && n.disabled != true && !buttonOff
        val doubleTap = n.on?.doubleTap?.takeIf { it.isNotEmpty() }
        val longPress = n.on?.longPress?.takeIf { it.isNotEmpty() }
        if (n.tap != null && !content.handlesTap) {
            tapAction = n.tap?.action; tapArg = n.tap?.arg
            setOnClickListener { ctx.onTap(tapAction ?: "", tapArg ?: "") }
        } else if (doubleTap != null && !content.handlesTap) {
            // For TalkBack and the keyboard: what a double tap does is this node's one action. Fingers go through MVGestures.
            setOnClickListener { ctx.onTap(doubleTap, "") }
        } else if (!content.handlesTap) setOnClickListener(null) // a button/input set its own in content.configure
        val cm = n.contextMenu
        if (!cm.isNullOrEmpty()) setOnLongClickListener { anchor -> showButtonMenu(anchor, cm, ctx); true }
        else if (longPress != null) setOnLongClickListener { ctx.onTap(longPress, ""); true }
        else setOnLongClickListener(null)
        // After the listeners: setting one, even to null, makes a view clickable, and a clickable
        // text or stack would take the touch from the row that owns the tap.
        isClickable = interactive && (n.tap != null || content.handlesTap || doubleTap != null)
        isLongClickable = interactive && (!cm.isNullOrEmpty() || longPress != null)
        if (MVGestures.wanted(n)) {
            val g = gestures ?: MVGestures(this).also { gestures = it }
            g.configure(n)
            g.enabled = interactive
        } else gestures?.let { it.configure(n); it.cancel(); gestures = null }
        val combined = n.combinedTapLabel()
        groupForAccessibility = combined != null
        contentDescription = combined ?: n.a11yLabel ?: (n.kind as? MatchNodeKind.Button)?.v?.label?.renderedString
        importantForAccessibility = when {
            n.a11yHidden == true || n.hidden == true -> IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            groupForAccessibility || kind == MVKind.Button -> IMPORTANT_FOR_ACCESSIBILITY_YES
            else -> IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }

        greedyW = computeGreedyW()
        greedyH = fixedH == null && content.greedyH
    }

    /** A node with gestures of its own sees every event first; taking one cancels the children's. */
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        val g = gestures?.takeIf { it.enabled } ?: return super.dispatchTouchEvent(ev)
        val had = g.hasTouch
        if (g.feed(ev)) {
            if (!had) cancelChildren()
            return true
        }
        val handled = super.dispatchTouchEvent(ev)
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) g.downHandled(handled)
        return true
    }

    /** With gestures of its own the node's tap and long press are theirs to tell apart, not View's. */
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(ev: MotionEvent): Boolean = if (gestures?.enabled == true) false else super.onTouchEvent(ev)

    internal fun cancelChildren() {
        val now = android.os.SystemClock.uptimeMillis()
        val c = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
        super.dispatchTouchEvent(c)
        c.recycle()
    }

    override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
        gestures?.childHolds(disallowIntercept)
        super.requestDisallowInterceptTouchEvent(disallowIntercept)
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        gestures?.cancel()
    }

    override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
        if (!groupForAccessibility) super.addChildrenForAccessibility(outChildren)
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        node.id?.let { info.viewIdResourceName = it }
        if (groupForAccessibility || kind == MVKind.Button) {
            info.className = "android.widget.Button"
            info.isEnabled = isEnabled && node.disabled != true && (node.kind as? MatchNodeKind.Button)?.v?.off != true
        }
    }

    /** The scroll effect's values over the modifier base: [a] multiplies opacity, [s] scale, [ty] is the px translate. */
    fun setFx(a: Float, s: Float, ty: Float) {
        fxA = a; fxS = s; fxTy = ty
        alpha = fxBaseAlpha * a
        val sc = modScale * s * liveS
        scaleX = sc; scaleY = sc
        translationY = ty + liveY
    }

    fun resetFx() {
        if (fxA == 1f && fxS == 1f && fxTy == 0f) return
        fxA = 1f; fxS = 1f; fxTy = 0f
        alpha = fxBaseAlpha
        scaleX = modScale * liveS; scaleY = modScale * liveS
        translationY = liveY
    }

    /** Moves the view for a live gesture: [x]/[y] in px from its laid-out place. */
    fun setLive(x: Float, y: Float, scale: Float, degrees: Float) {
        liveX = x; liveY = y; liveS = scale; liveR = degrees
        translationX = x
        translationY = fxTy + y
        val sc = modScale * fxS * scale
        scaleX = sc; scaleY = sc
        rotation = (node.rotate ?: 0.0).toFloat() + degrees
    }

    private fun computeGreedyW(): Boolean {
        if (fixedW != null) return false
        if (fillW) return true
        if (aspect != null && fixedH == null) return true
        return content.greedyW
    }

    /** Keyed reconciliation: explicit id, else position. Port of MUNodeView.setKids. */
    fun setKids(nodes: List<MatchNode>, e: MVEnv, layerFill: Boolean = true, layerAlign: Pair<Float, Float> = 0.5f to 0.5f) {
        this.layerFill = layerFill
        this.layerAlign = layerAlign
        if (nodes.isEmpty() && allKids.isEmpty()) return
        MV.cSetKids++
        // Warm-path early-out: identical instances in the same order need no reconciliation at all.
        if (nodes.size == allKids.size) {
            var same = true
            for (i in nodes.indices) if (nodes[i] !== allKids[i].node || allKids[i].env != e) { same = false; break }
            if (same) return
        }
        val parent = content.kidsParent
        val old = HashMap<String, MVNodeView>()
        for (k in allKids) old[k.key] = k
        val next = ArrayList<MVNodeView>(nodes.size)
        var sameOrder = nodes.size == allKids.size
        var hasLayers = false
        for ((i, n) in nodes.withIndex()) {
            val k = n.id ?: "#$i"
            if (n.layer != null) hasLayers = true
            val v = old.remove(k)
            if (v != null && v.kind == MVKind.of(n)) {
                v.update(n, e)
                if (sameOrder && allKids[i] !== v) sameOrder = false
                next.add(v)
            } else {
                sameOrder = false
                val nv = MVNodeView(context, n, e, ctx)
                nv.key = k
                ctx.entering(nv)
                next.add(nv)
            }
        }
        for (v in old.values) parent.removeView(v)
        allKids.clear(); allKids.addAll(next)
        kids.clear(); behind.clear(); front.clear()
        if (hasLayers) {
            for (v in next) when (v.node.layer) { "b" -> behind.add(v); "f" -> front.add(v); else -> kids.add(v) }
        } else kids.addAll(next)
        if (!sameOrder) {
            parent.removeAllViews()
            for (v in behind) parent.addView(v)
            for (v in kids) parent.addView(v)
            for (v in front) parent.addView(v)
        } else {
            // ensure any brand-new views are attached (sameOrder false covers reorder; new kids land here)
            for (v in next) if (v.parent == null) parent.addView(v)
        }
    }

    // ---- measure/place, port of MUNodeView ----

    // Content measurement of the last measure pass: layout reuses it instead of measuring again.
    private var cmW = -1f; private var cmH = -1f; private var cmHasH = false
    private var cmSize: Pair<Float, Float> = 0f to 0f

    private fun q(v: Float?): Float? = v?.let { kotlin.math.round(it) }

    fun measureNode(proposed: MVProposal): Pair<Float, Float> {
        var p = proposed
        maxWv?.let { p = MVProposal(min(p.w ?: it, it), p.h) }
        when (node.fixedSize) {
            match.MatchFixedSize.Both -> p = MVProposal(null, null)
            match.MatchFixedSize.Horizontal -> p = MVProposal(null, p.h)
            match.MatchFixedSize.Vertical -> p = MVProposal(p.w, null)
            null -> {}
        }
        // Proposals quantised to whole px, so 359.99 and 360.0 hit the same cache entry.
        p = MVProposal(q(p.w), q(p.h))
        for (e in sizeCache) if (e.first == p) { MV.cMeasureHits++; return e.second }
        MV.cMeasureMisses++
        var ph = p.h
        maxHv?.let { if (ph != null) ph = min(ph!!, it) }
        // The proposal includes outer margins. Reserve them before flex rows divide the width.
        val availableW = p.w?.let { max(0f, it - 2 * marginH) }
        val outerW = fixedW ?: availableW
        val outerH = fixedH ?: ph?.let { max(0f, it - marginT - marginB) }
        val cw = outerW?.let { max(0f, it - padL - padR) }
        val ch = outerH?.let { max(0f, it - padT - padB) }
        MV.cMeasureCalls++
        val c = content.measure(MVProposal(cw, ch))
        cmW = cw ?: -1f; cmH = ch ?: -1f; cmHasH = ch != null; cmSize = c
        var w = c.first + padL + padR
        var h = c.second + padT + padB
        fixedW?.let { w = it }
        fixedH?.let { h = it }
        minWv?.let { w = max(w, it) }
        minHv?.let { h = max(h, it) }
        maxHv?.let { h = min(h, it) }
        if (fillW && availableW != null) w = availableW
        val a = aspect
        if (a != null && a > 0 && fixedW == null && fixedH == null && availableW != null) { w = availableW; h = w / a }
        w = kotlin.math.ceil(w + marginH * 2); h = kotlin.math.ceil(h + marginT + marginB)
        val s = w to h
        if (sizeCache.size >= 4) sizeCache.removeAt(0)
        sizeCache.add(MVProposal(p.w, p.h) to s)
        return s
    }

    fun firstBaseline(size: Pair<Float, Float>): Float = content.firstBaseline()?.plus(padT) ?: size.second

    // Android glue: the fragment view measures/lays out manually; a MVNodeView only meets
    // MeasureSpecs at the boundary (never inside the tree, so View.measure's cache is irrelevant here).
    override fun onMeasure(ws: Int, hs: Int) {
        val pw = if (MeasureSpec.getMode(ws) == MeasureSpec.UNSPECIFIED) null else MeasureSpec.getSize(ws).toFloat()
        val ph = if (MeasureSpec.getMode(hs) == MeasureSpec.UNSPECIFIED) null else MeasureSpec.getSize(hs).toFloat()
        val s = measureNode(MVProposal(pw, ph))
        setMeasuredDimension(max(1, s.first.toInt()), max(1, s.second.toInt()))
    }

    private var laidOut = false

    // The engine measures with its own cache, so View.measure never runs inside the tree and never
    // turns a layout request into "layout required": a node updated in place at the same frame (a
    // fill-width count) would keep its old text. A requested layout runs whatever the frame.
    @android.annotation.SuppressLint("WrongCall")
    fun layoutNode(l: Int, t: Int, r: Int, b: Int) {
        val requested = isLayoutRequested
        laidOut = false
        layout(l, t, r, b)
        if (requested && !laidOut) onLayout(false, l, t, r, b)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        laidOut = true
        val w = (r - l).toFloat(); val h = (b - t).toFloat()
        innerW = max(0f, w - padL - padR); innerH = max(0f, h - padT - padB)
        // Layout invariant: reuse the measure pass's content size. A fresh measure is only
        // allowed when the height now definite differs and the content is height-dependent.
        val sameW = if (cmW < 0f) !content.widthDependent else kotlin.math.abs(cmW - innerW) < 0.6f
        val cs = if (sameW && (!cmHasH || kotlin.math.abs(cmH - innerH) < 0.6f || !contentHeightDependent())) cmSize
        else {
            MV.cMeasureCalls++
            content.measure(MVProposal(innerW, innerH))
        }
        contentW = cs.first; contentH = cs.second
        contentX = padL + (innerW - contentW) * alignX
        contentY = padT + (innerH - contentH) * alignY
        content.layout(contentX, contentY, contentW, contentH, innerW, innerH)
        for (k in behind) placeKid(k)
        for (k in front) placeKid(k)
    }

    private fun placeKid(k: MVNodeView) {
        if (layerFill) {
            k.layoutNode(contentX.toInt(), contentY.toInt(), (contentX + contentW).toInt(), (contentY + contentH).toInt())
        } else {
            val s = k.measureNode(MVProposal(contentW, contentH))
            val x = contentX + (contentW - s.first) * layerAlign.first
            val y = contentY + (contentH - s.second) * layerAlign.second
            k.layoutNode((x + offsetX).toInt(), (y + offsetY).toInt(), (x + s.first + offsetX).toInt(), (y + s.second + offsetY).toInt())
        }
    }

    private fun contentHeightDependent(): Boolean = content.heightDependent || kids.any { it.isSpacer || it.greedyH }

    /** Places this child at rect (parent coordinates, px floats rounded on place). */
    fun place(x: Float, y: Float, w: Float, h: Float) {
        val l = (x + offsetX + marginH).toInt(); val t = (y + offsetY + marginT).toInt()
        layoutNode(l, t, (x + offsetX + w - marginH).toInt(), (y + offsetY + h - marginB).toInt())
    }
}

/** A vertical run of top-level nodes. Port of MUColumn, lazy materialisation included. */
class MVColumn(val ctx: MVContext, val container: ViewGroup) {
    private class Item(var key: String, var node: MatchNode, var view: MVNodeView?, var height: Float?)
    var spacing = MV.dp(14f)
    var alignX = 0f
    /** Where the column starts in its container (the container's padding), px. */
    var originX = 0f
    var originY = 0f
    /** Lazy: node views are made only once they come near the visible window (LazyVStack's behaviour). */
    var lazy = false
    /** Bottom edge of the visible window in the column's own coordinates, px. Null before any window
     *  arrives: the lookahead alone decides, so a lazy column's first pass builds about one screenful. */
    var visibleMaxY: Float? = null
    private val items = ArrayList<Item>()
    var dirty = true; private set
    private var env = MVEnv()

    /** A lazy column still has nodes without views: the owner lays out again as the window grows. */
    val hasPending: Boolean get() = lazy && items.any { it.view == null }

    val isEmpty: Boolean get() = items.isEmpty()
    fun markDirty() { dirty = true }

    fun set(nodes: List<MatchNode>, e: MVEnv = MVEnv()): Boolean {
        env = e
        val old = HashMap<String, Item>()
        for (it in items) old[it.key] = it
        val next = ArrayList<Item>(nodes.size)
        var changed = nodes.size != items.size
        for ((i, n) in nodes.withIndex()) {
            val key = n.id ?: "#$i"
            val it = old.remove(key)
            if (it != null && (it.view == null || it.view!!.kind == MVKind.of(n))) {
                it.view?.let { v -> if (v.update(n, e)) { changed = true; it.height = null } }
                it.node = n
                if (items.size > i && items[i].key != key) changed = true
                next.add(it)
            } else {
                changed = true
                // Same key, another kind (a slot replaced by a card at its place): its view goes too.
                it?.view?.let { v -> container.removeView(v) }
                next.add(Item(key, n, null, null))
            }
        }
        for (it in old.values) it.view?.let { container.removeView(it) }
        items.clear(); items.addAll(next)
        if (changed) dirty = true
        return changed
    }

    fun refreshTraits() {
        for (it in items) { it.view?.refreshTraits(); it.height = null }
        dirty = true
    }

    private fun materialize(i: Int): MVNodeView {
        items[i].view?.let { return it }
        val v = MVNodeView(container.context, items[i].node, env, ctx)
        v.key = items[i].key
        ctx.entering(v)
        // Insert in document order (the count of materialised predecessors), so later siblings draw above earlier ones.
        var index = 0
        for (j in 0 until i) if (items[j].view != null) index++
        container.addView(v, index)
        items[i].view = v
        return v
    }

    /** Lays out and returns the total height. Unmaterialised lazy items count at their cached height,
     *  or at the running average of the known ones — the total is an estimate that corrects itself
     *  as the window materialises more rows (MUColumn's exact rule). */
    fun layout(width: Float): Float {
        dirty = false
        return run(width, place = true)
    }

    /** Lays out into a given height (a `fit` screen): what wants the room (a list, a spacer) shares what the rest
     *  leaves, as MUColumn does. With nothing of the kind it is the plain column. */
    fun layout(width: Float, height: Float): Float {
        val views = items.indices.map(::materialize)
        val greedy = views.count { it.isSpacer || it.greedyH }
        if (greedy == 0) return layout(width)
        dirty = false
        val sizes = views.map { if (it.isSpacer || it.greedyH) null else it.measureNode(MVProposal(width, null)) }
        val fixed = sizes.sumOf { (it?.second ?: 0f).toDouble() }.toFloat()
        val share = max(0f, height - fixed - spacing * (views.size - 1)) / greedy
        var y = 0f
        for ((i, v) in views.withIndex()) {
            val s = sizes[i] ?: if (v.isSpacer) 0f to share else v.measureNode(MVProposal(width, share)).first to share
            v.place(originX + (width - s.first) * alignX, originY + y, s.first, s.second)
            items[i].height = s.second
            y += s.second + spacing
        }
        return max(height, y - spacing)
    }

    fun measureHeight(width: Float): Float = run(width, place = false)

    /** Top and height, px, of the row with this id once laid out. */
    fun frameOf(id: String): Pair<Float, Float>? = items.firstOrNull { it.key == id }?.view?.let { it.top.toFloat() to it.height.toFloat() }

    private fun run(width: Float, place: Boolean): Float {
        var y = 0f
        var known = 0f
        var knownCount = 0
        for (it in items) it.height?.let { h -> known += h; knownCount++ }
        val limit = (visibleMaxY ?: 0f) + MV.dp(700f)
        for (i in items.indices) {
            val h: Float
            if (items[i].view != null || !lazy || y <= limit) {
                val v = materialize(i)
                val s = v.measureNode(MVProposal(width, null))
                if (place) v.place(originX + (width - s.first) * alignX, originY + y, s.first, s.second)
                if (items[i].height == null) { known += s.second; knownCount++ }
                items[i].height = s.second
                h = s.second
            } else {
                h = items[i].height ?: (if (knownCount > 0) known / knownCount else MV.dp(80f))
            }
            y += h + spacing
        }
        return if (items.isEmpty()) y else y - spacing
    }
}
