package match.views

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.os.SystemClock
import android.view.animation.PathInterpolator
import kotlin.math.abs

// MARK: - Geometry state and motion (the port of MapDrawerState)
//
// The drawer's live height and every way it moves: a snap, the settle
// animation, a finger drag and the release that ends it. `MapDrawerView`
// owns the layout; this owns the numbers it lays out.

/** The live height of [MapDrawerView] and how it moves between stops. */
internal class MapDrawerMotion(
    private val density: Float,
    /** Every number comes from here, in dp, as `MapDrawerState.physics` asks it. */
    private val physics: () -> MapDrawerPhysics,
    private val isDocked: () -> Boolean,
    /** Called whenever [heightPx] changes, so the card is re-placed. */
    private val onHeight: () -> Unit,
    /** Called when the drawer comes to rest on a new stop. */
    private val onRest: (MapDrawerStop) -> Unit,
) {
    var restingStop: MapDrawerStop = MapDrawerStop.Medium
    private var reportedStop: MapDrawerStop? = MapDrawerStop.Medium
    val stops: List<MapDrawerStop> = MapDrawerStop.entries

    /** Live height in px, from the viewport's bottom edge, and the single source of truth for how tall the card is right now. */
    var heightPx = 0f
    var initialized = false
    private var animator: ValueAnimator? = null
    private var dragStartStop: MapDrawerStop? = null
    private var dragStartHeightPx = 0f
    private val dragSamples = ArrayDeque<Pair<Long, Float>>()

    /** Docked beside the map, the drawer is as tall as it gets and stays there, so it reads as Large to everything that asks; the resting stop is kept for when it undocks. */
    val stop: MapDrawerStop
        get() = if (isDocked()) MapDrawerStop.Large else restingStop

    fun pxFor(stop: MapDrawerStop): Float = physics().height(stop) * density
    private fun minPx() = pxFor(MapDrawerStop.Peek)
    private fun maxPx() = pxFor(MapDrawerStop.Large)

    fun atFullHeight() = heightPx >= maxPx() - 1f
    fun atSmallestHeight() = heightPx <= minPx() + 1f

    fun snapHeightTo(target: Float) {
        resetDrag()
        cancelAnimation()
        heightPx = target
        onHeight()
        reportRest()
    }

    fun animateHeightTo(target: Float) {
        cancelAnimation()
        if (abs(target - heightPx) < 0.5f) {
            heightPx = target
            onHeight()
            reportRest()
            return
        }
        val anim = ValueAnimator.ofFloat(heightPx, target)
        anim.duration = 220L
        anim.interpolator = PathInterpolator(0.4f, 0f, 0.2f, 1f) // FastOutSlowIn
        anim.addUpdateListener { a ->
            heightPx = a.animatedValue as Float
            onHeight()
        }
        anim.addListener(object : AnimatorListenerAdapter() {
            private var cancelled = false
            override fun onAnimationCancel(animation: Animator) { cancelled = true }
            override fun onAnimationEnd(animation: Animator) {
                if (animator === animation) animator = null
                if (!cancelled) reportRest()
            }
        })
        animator = anim
        anim.start()
    }

    fun cancelAnimation() {
        val a = animator
        animator = null
        a?.cancel()
    }

    private fun reportRest() {
        val s = stop
        if (s != reportedStop) {
            reportedStop = s
            onRest(s)
        }
    }

    fun resetDrag() {
        dragStartStop = null
        dragStartHeightPx = 0f
        dragSamples.clear()
    }

    private fun measuredHeightVelocityPxPerSec(): Float {
        if (dragSamples.size < 2) return 0f
        val first = dragSamples.first()
        val last = dragSamples.last()
        val dtMs = last.first - first.first
        return if (dtMs >= 8L) (last.second - first.second) * 1000f / dtMs else 0f
    }

    /** Apply a drag delta (positive = finger downward) and report what it used. */
    fun consume(dyPx: Float): Float {
        // A panel is not resizable: every drag over it belongs to its content.
        if (isDocked() || !initialized) return 0f
        // A new finger movement outranks a settle that hasn't finished.
        cancelAnimation()
        val now = SystemClock.uptimeMillis()
        if (dragStartStop == null) {
            dragStartStop = restingStop
            dragStartHeightPx = heightPx
            dragSamples.addLast(now to heightPx)
        }
        val desired = (heightPx - dyPx).coerceIn(minPx(), maxPx())
        val consumed = heightPx - desired
        heightPx = desired
        dragSamples.addLast(now to heightPx)
        while (dragSamples.size > 2 && now - dragSamples.first().first > 120L) {
            dragSamples.removeFirst()
        }
        onHeight()
        return consumed
    }

    /** Commit to a stop, using screen-space height velocity and travel so quick or short swipes advance cleanly without snapping back. [velocityPx] is positive downward. */
    fun settle(velocityPx: Float, oneStepOnly: Boolean = false) {
        if (isDocked()) return
        val heightVel = measuredHeightVelocityPxPerSec().let { if (it != 0f) it else -velocityPx }
        val d = density.coerceAtLeast(1f)
        val netPx = heightPx - dragStartHeightPx
        val recent = dragSamples.size >= 2
        restingStop = MapDrawerPhysics.settleTarget(
            origin = dragStartStop ?: restingStop,
            projected = physics().nearestStop((heightPx + heightVel * 0.14f) / d),
            order = stops.ifEmpty { MapDrawerStop.entries },
            velDp = heightVel / d,
            netDp = netPx / d,
            lastDtMs = if (recent) dragSamples.last().first - dragSamples.first().first else 0L,
            lastDirDp = (if (recent) dragSamples.last().second - dragSamples.first().second else netPx) / d,
            oneStepOnly = oneStepOnly,
        )
        resetDrag()
        animateHeightTo(pxFor(stop))
    }

    /**
     * The release half of the Compose connection's `onPreFling`.
     * [velocityY] is Compose-signed (positive = finger downward). Returns
     * whether the drawer used the release (so the page must not fling).
     */
    fun release(velocityY: Float): Boolean {
        if (!initialized || isDocked()) {
            resetDrag()
            return false
        }
        // Already settling from this same release (preFling, then stop).
        if (animator != null && dragStartStop == null) return false
        if (atFullHeight() && velocityY <= 0f) {
            if (dragStartStop != null) restingStop = MapDrawerStop.Large
            resetDrag()
            reportRest()
            return false
        }
        if (dragStartStop != null || (!atFullHeight() && !atSmallestHeight())) {
            settle(velocityY, oneStepOnly = true)
            return true
        }
        resetDrag()
        return false
    }
}
