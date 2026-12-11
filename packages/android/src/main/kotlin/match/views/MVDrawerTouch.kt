package match.views

import android.content.Context
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.ScrollView
import androidx.core.view.ScrollingView
import kotlin.math.abs

// MARK: - Touch routing and chrome drags
//
// `MapDrawerView` hands its touch callbacks here. A vertical drag that did
// not start over a scrolling view is a chrome drag: it resizes the card
// directly. One that did goes through the nested-scroll hand-off instead.

/** Where the current gesture stands. A drag that went down over a scroller never becomes a chrome drag. */
private enum class ChromeDragPhase { Pending, InScroller, Dragging }

/** The drawer's own touch handling: hit-testing the card, and the chrome drag. */
internal class MapDrawerTouch(
    context: Context,
    private val host: MapDrawerView,
    private val panel: MapDrawerPanel,
    private val motion: MapDrawerMotion,
) {
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var velocityTracker: VelocityTracker? = null
    private var downX = 0f
    private var downY = 0f
    private var lastY = 0f
    private var phase = ChromeDragPhase.Pending

    fun inPanel(x: Float, y: Float): Boolean {
        if (panel.height <= 0 || panel.width <= 0) return false
        val inset = panel.inset
        return x >= panel.left + inset && x <= panel.right - inset &&
            y >= panel.top && y <= panel.bottom
    }

    fun onIntercept(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                velocityTracker?.recycle()
                velocityTracker = VelocityTracker.obtain().also { it.addMovement(ev) }
                downX = ev.x
                downY = ev.y
                lastY = ev.y
                val inScroller = findScroller(panel, ev.x - panel.left, ev.y - panel.top)
                phase = if (inScroller) ChromeDragPhase.InScroller else ChromeDragPhase.Pending
            }
            MotionEvent.ACTION_MOVE -> {
                velocityTracker?.addMovement(ev)
                if (shouldStartChromeDrag(ev)) {
                    startChromeDrag(ev)
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }
        return false
    }

    private fun shouldStartChromeDrag(ev: MotionEvent): Boolean {
        if (host.docked || phase != ChromeDragPhase.Pending) return false
        val dx = ev.x - downX
        val dy = ev.y - downY
        // A mostly horizontal drag (a photo rail, a chip row) is never ours.
        return abs(dy) > touchSlop && abs(dy) > abs(dx)
    }

    private fun startChromeDrag(ev: MotionEvent) {
        phase = ChromeDragPhase.Dragging
        lastY = ev.y
        host.parent?.requestDisallowInterceptTouchEvent(true)
    }

    fun onTouch(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            // Reached when nothing in the card took the touch: the card still
            // swallows it so taps and drags never fall through to the map.
            MotionEvent.ACTION_DOWN -> return inPanel(ev.x, ev.y)
            MotionEvent.ACTION_MOVE -> {
                velocityTracker?.addMovement(ev)
                if (phase != ChromeDragPhase.Dragging && shouldStartChromeDrag(ev)) startChromeDrag(ev)
                if (phase == ChromeDragPhase.Dragging) {
                    val dy = ev.y - lastY
                    lastY = ev.y
                    motion.consume(dy)
                }
            }
            MotionEvent.ACTION_UP -> {
                velocityTracker?.addMovement(ev)
                if (phase == ChromeDragPhase.Dragging) {
                    val vt = velocityTracker
                    var vy = 0f
                    if (vt != null) {
                        vt.computeCurrentVelocity(1000)
                        vy = vt.yVelocity
                    }
                    phase = ChromeDragPhase.Pending
                    motion.settle(vy)
                }
                velocityTracker?.recycle()
                velocityTracker = null
            }
            MotionEvent.ACTION_CANCEL -> {
                if (phase == ChromeDragPhase.Dragging) {
                    phase = ChromeDragPhase.Pending
                    motion.settle(0f)
                }
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }
        return true
    }

    /** Whether a vertically scrolling view lies under ([x], [y]) in [group]'s coordinates. Such a view gets the nested-scroll hand-off instead of a chrome drag. */
    private fun findScroller(group: ViewGroup, x: Float, y: Float): Boolean {
        for (i in group.childCount - 1 downTo 0) {
            val child = group.getChildAt(i) ?: continue
            if (child.visibility != View.VISIBLE) continue
            val cx = x + group.scrollX - child.left - child.translationX
            val cy = y + group.scrollY - child.top - child.translationY
            if (cx < 0f || cy < 0f || cx >= child.width || cy >= child.height) continue
            if (isVerticalScroller(child)) return true
            if (child is ViewGroup && findScroller(child, cx, cy)) return true
        }
        return false
    }

    private fun isVerticalScroller(v: View): Boolean {
        if (v is ScrollView || v is AbsListView) {
            // Framework scrollers only speak nested scrolling when asked to.
            if (!v.isNestedScrollingEnabled) v.isNestedScrollingEnabled = true
            return true
        }
        if (MVDrawerTheme.isExternalScroller(v)) return true
        val scrolling = v as? ScrollingView ?: return false
        // RecyclerView reports 0 vertical range for a horizontal layout manager.
        return scrolling.computeVerticalScrollRange() > 0 && v.isNestedScrollingEnabled
    }
}
