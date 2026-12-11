package match.views

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import androidx.core.view.NestedScrollingParent3
import androidx.core.view.NestedScrollingParentHelper
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** App-level theme and wide-window geometry for [MapDrawerView] (set once at launch). */
object MVDrawerTheme {
    var colors: (Context) -> Pair<Int, Int> = { 0xFFFFFFFF.toInt() to 0x22000000 }
    var floatMarginDp: Float = 16f
    var floatContentInsetDp: Float = 4f
    var panelWidthDp: (Float) -> Float = { w -> (w * 0.56f).coerceIn(340f, 560f) }
    var isExternalScroller: (View) -> Boolean = { v ->
        var cls: Class<*>? = v.javaClass
        var hit = false
        while (cls != null) {
            if (cls.name == "androidx.compose.ui.platform.AbstractComposeView") { hit = true; break }
            cls = cls.superclass
        }
        hit
    }
}

// MARK: - The map drawer, as plain Android Views
//
// The Views twin of the Compose `MapDrawer` + `MapDrawerState`: a persistent
// card over the bottom edge of a full-bleed map, resting at Peek / Medium /
// Large, whose content scrolls only once the card fills the screen. Every rule
// about heights and where a drag lands comes from `MapDrawerPhysics` (no
// Compose behind it), in dp, exactly as `MapDrawerState` asks it, so the two
// drawers cannot drift.
//
// Added MATCH_PARENT over the map; touches outside the visible card are
// declined at ACTION_DOWN so the map underneath keeps every gesture.
// Pieces: MapDrawerMotion, MapDrawerTouch, MapDrawerNestedScroll, MapDrawerPanel.

/** The map drawer surface: sizing, the card chrome, the grab handle and the nested-scroll hand-off. */
@SuppressLint("ViewConstructor")
class MapDrawerView(context: Context) : ViewGroup(context), NestedScrollingParent3 {

    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density

    private val motion = MapDrawerMotion(
        density = density,
        physics = { physics() },
        isDocked = { docked },
        onHeight = { applyHeight() },
        onRest = { onStopChanged(it) },
    )

    // MARK: Public API

    /** The face shown in the drawer. It may contain a vertically scrolling child (ScrollView / NestedScrollView / RecyclerView) which gets the nested-scroll behaviour. Replacing it swaps the face. */
    var content: View? = null
        set(value) {
            if (field === value) return
            field?.let { panel.removeView(it) }
            field = value
            if (value != null) {
                (value.parent as? ViewGroup)?.removeView(value)
                panel.addView(value)
            }
        }

    var showsGrip: Boolean = true
        set(value) {
            if (field == value) return
            field = value
            panel.requestLayout()
            panel.grip.invalidate()
        }

    /** Docked beside the map, the drawer is as tall as it gets and stays there, so it reads as Large to everything that asks; the resting stop is kept for when it undocks. */
    val stop: MapDrawerStop
        get() = motion.stop

    /** Move to a stop programmatically (a selection, a search opening, …). */
    fun moveTo(stop: MapDrawerStop, animate: Boolean = true) {
        motion.resetDrag()
        motion.restingStop = stop
        if (!motion.initialized || !isLaidOut) return // first layout snaps to it
        val target = motion.pxFor(this.stop)
        if (animate) motion.animateHeightTo(target) else motion.snapHeightTo(target)
    }

    /** Called when the drawer comes to rest on a new stop. */
    var onStopChanged: (MapDrawerStop) -> Unit = {}

    /** Height in px of the viewport the drawer currently covers (live during drags), for the map's bottom padding. */
    var onCoverChanged: (Int) -> Unit = {}

    /** px of the viewport the drawer covers when resting at [stop] (0 when docked). */
    fun coverAt(stop: MapDrawerStop): Int {
        val vp = height
        if (docked || vp <= 0) return 0
        return (vp * physics().obscuredFraction(stop)).toInt()
    }

    /** px kept clear at the bottom (the floating tab bar + nav bar). Like the Compose callers, it is added to the peek stop's height. */
    var bottomClearancePx: Int = 0
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
        }

    /** Peek stop height in dp, before [bottomClearancePx] is added (Explore's 340). Clamped to 140dp like `MapDrawerState.setPeekHeight`. */
    var peekHeightDp: Float = 340f
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
        }

    /** Wide window: float as a side panel instead of a bottom sheet. */
    var docked: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            panel.requestLayout()
            panel.grip.invalidate()
            requestLayout()
        }

    /**
     * How far the docked card stops above the window's bottom edge (Compose's
     * `LocalDockedDrawerBottom`). -1: derive it — [bottomClearancePx] plus the
     * 4dp the docked capsule gap adds over the phone clearance (floatMargin 16
     * vs tab-bar lift 12), or nav bar + 16dp when there is no clearance.
     */
    var dockedBottomPx: Int = -1
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
        }

    /** px the docked panel takes from the map's start edge (0 when not docked), like `MapDrawerState.dockCover`. */
    val dockCoverPx: Int
        get() = if (docked) (dockWidthPx() + 2f * floatMarginPx).roundToInt() else 0

    // MARK: Geometry (the port of MapDrawerState; the live height is in `motion`)

    private var lastCover = Int.MIN_VALUE

    private var statusInsetPx = 0
    private var navInsetPx = 0

    private val floatMarginPx get() = dp(MVDrawerTheme.floatMarginDp)

    /** Clear the status bar plus a small breathing margin at the large stop. */
    private fun topInsetPx(): Float = statusInsetPx + dp(8f)

    private fun peekDp(): Float = max(140f, peekHeightDp + bottomClearancePx / density)

    private fun dockWidthPx(): Float {
        val widthDp = resources.configuration.screenWidthDp
        return dp(MVDrawerTheme.panelWidthDp(widthDp.toFloat()))
    }

    /** Every number comes from here, in dp, as `MapDrawerState.physics` asks it. */
    private fun physics(): MapDrawerPhysics = MapDrawerPhysics(
        viewportHeight = height / density,
        peekHeight = peekDp(),
        topInset = topInsetPx() / density,
        stops = motion.stops,
    )

    private fun horizontalInsetPx(): Float =
        if (docked) 0f else physics().horizontalInset(motion.heightPx / density) * density

    private fun floatBottomPx(): Int = when {
        !docked -> 0
        dockedBottomPx >= 0 -> dockedBottomPx
        bottomClearancePx > 0 -> bottomClearancePx + dp(4f).roundToInt()
        else -> navInsetPx + floatMarginPx.roundToInt()
    }

    // MARK: Layout

    private var lastViewport = -1
    private var lastPeekDp = -1f
    private var lastTopInset = -1f
    private var lastDocked: Boolean? = null

    /** The port of the Compose `LaunchedEffect(viewport, peek, topInset, docked)`: only first layout and a genuine geometry change land here. */
    private fun syncGeometry() {
        val vp = height
        if (vp <= 0) return
        val peek = peekDp()
        val top = topInsetPx()
        if (vp == lastViewport && abs(peek - lastPeekDp) <= 0.5f && top == lastTopInset && docked == lastDocked) return
        lastViewport = vp
        lastPeekDp = peek
        lastTopInset = top
        lastDocked = docked
        val target = motion.pxFor(stop)
        // Docking is a change of layout, not a resize to watch.
        if (!motion.initialized || docked) {
            motion.initialized = true
            motion.snapHeightTo(target)
        } else {
            motion.animateHeightTo(target)
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        val (pw, ph) = panelSize(w)
        panel.measure(exactly(pw), exactly(ph))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        syncGeometry()
        layoutPanel()
        emitCover()
    }

    private fun panelSize(w: Int): Pair<Int, Int> {
        val pw = if (docked) min(w, dockWidthPx().roundToInt()) else w
        val ph = max(0, motion.heightPx.roundToInt() - floatBottomPx())
        return pw to ph
    }

    /** Re-measure and place the card synchronously, so a nested-scrolling child sees its new window position on the very next touch event. */
    private fun layoutPanel() {
        val w = width
        val h = height
        if (w <= 0 || h <= 0) return
        val (pw, ph) = panelSize(w)
        val top = h - motion.heightPx.roundToInt()
        val left = when {
            !docked -> 0
            layoutDirection == View.LAYOUT_DIRECTION_RTL -> w - floatMarginPx.roundToInt() - pw
            else -> floatMarginPx.roundToInt()
        }
        val inset = horizontalInsetPx()
        if (panel.inset != inset) {
            panel.inset = inset
            panel.invalidateOutline()
        }
        if (panel.measuredWidth != pw || panel.measuredHeight != ph || panel.isLayoutRequested) {
            panel.measure(exactly(pw), exactly(ph))
        }
        panel.layout(left, top, left + pw, top + ph)
    }

    private fun applyHeight() {
        if (!isLaidOut || width <= 0) return
        layoutPanel()
        emitCover()
    }

    private fun emitCover() {
        val cover = if (docked || height <= 0) 0 else min(motion.heightPx, 0.92f * height).toInt()
        if (cover != lastCover) {
            lastCover = cover
            onCoverChanged(cover)
        }
    }

    private fun exactly(size: Int) = MeasureSpec.makeMeasureSpec(max(0, size), MeasureSpec.EXACTLY)

    // MARK: Insets and theme

    override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
        readInsets(WindowInsetsCompat.toWindowInsetsCompat(insets, this))
        return super.onApplyWindowInsets(insets)
    }

    private fun readInsets(compat: WindowInsetsCompat?) {
        // Prefer the root's: an ancestor may have consumed what reaches us.
        val source = ViewCompat.getRootWindowInsets(this) ?: compat ?: return
        val status = source.getInsets(WindowInsetsCompat.Type.statusBars()).top
        val nav = source.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
        if (status != statusInsetPx || nav != navInsetPx) {
            statusInsetPx = status
            navInsetPx = nav
            requestLayout()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        readInsets(null)
        applyColors()
    }

    override fun onDetachedFromWindow() {
        motion.cancelAnimation()
        // Land where the animation was going, so reattaching shows a resting card.
        if (motion.initialized && height > 0) motion.heightPx = motion.pxFor(stop)
        super.onDetachedFromWindow()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyColors()
        requestLayout() // screenWidthDp feeds the docked width
    }

    private fun applyColors() {
        val (cardBG, grip) = MVDrawerTheme.colors(context)
        panel.setBackgroundColor(cardBG)
        panel.grip.color = grip
    }

    // MARK: Chrome

    private val panel = MapDrawerPanel(context, this)

    init {
        addView(panel)
        applyColors()
    }

    override fun shouldDelayChildPressedState(): Boolean = false

    // MARK: Touch routing and chrome drags (see MapDrawerTouch)

    private val touch = MapDrawerTouch(context, this, panel, motion)

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        // Outside the card the map owns the touch: decline the whole gesture.
        if (ev.actionMasked == MotionEvent.ACTION_DOWN && !touch.inPanel(ev.x, ev.y)) return false
        return super.dispatchTouchEvent(ev)
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = touch.onIntercept(ev)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(ev: MotionEvent): Boolean = touch.onTouch(ev)

    // MARK: Nested scrolling (see MapDrawerNestedScroll)

    private val parentHelper = NestedScrollingParentHelper(this)
    private val nested = MapDrawerNestedScroll(motion)
    private val scratchConsumed = IntArray(2)

    override fun onStartNestedScroll(child: View, target: View, axes: Int, type: Int): Boolean =
        (axes and ViewCompat.SCROLL_AXIS_VERTICAL) != 0 && type == ViewCompat.TYPE_TOUCH

    override fun onStartNestedScroll(child: View, target: View, nestedScrollAxes: Int): Boolean =
        onStartNestedScroll(child, target, nestedScrollAxes, ViewCompat.TYPE_TOUCH)

    override fun onNestedScrollAccepted(child: View, target: View, axes: Int, type: Int) {
        parentHelper.onNestedScrollAccepted(child, target, axes, type)
        nested.onAccepted(type)
    }

    override fun onNestedScrollAccepted(child: View, target: View, axes: Int) {
        onNestedScrollAccepted(child, target, axes, ViewCompat.TYPE_TOUCH)
    }

    override fun onStopNestedScroll(target: View, type: Int) {
        parentHelper.onStopNestedScroll(target, type)
        // The end of every touch drag, fling or not; a fling already settled
        // in onNestedPreFling, so this only catches a release without one.
        if (type == ViewCompat.TYPE_TOUCH) nested.endContentDrag(0f)
    }

    override fun onStopNestedScroll(target: View) {
        onStopNestedScroll(target, ViewCompat.TYPE_TOUCH)
    }

    override fun getNestedScrollAxes(): Int = parentHelper.nestedScrollAxes

    override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray, type: Int) {
        nested.onPreScroll(dy, consumed, type)
    }

    override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray) {
        onNestedPreScroll(target, dx, dy, consumed, ViewCompat.TYPE_TOUCH)
    }

    override fun onNestedScroll(target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, type: Int, consumed: IntArray) {
        nested.onScroll(dyConsumed, dyUnconsumed, type, consumed)
    }

    override fun onNestedScroll(target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, type: Int) {
        scratchConsumed[0] = 0
        scratchConsumed[1] = 0
        onNestedScroll(target, dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, type, scratchConsumed)
    }

    override fun onNestedScroll(target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int) {
        onNestedScroll(target, dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, ViewCompat.TYPE_TOUCH)
    }

    override fun onNestedPreFling(target: View, velocityX: Float, velocityY: Float): Boolean =
        // View velocityY > 0 is an upward fling; Compose's available.y is the opposite.
        nested.endContentDrag(-velocityY)

    override fun onNestedFling(target: View, velocityX: Float, velocityY: Float, consumed: Boolean): Boolean = false
}
