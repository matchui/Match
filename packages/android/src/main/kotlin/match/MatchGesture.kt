package match

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sign

/** A live gesture (`gs`): what the finger may do to the view, and which events the bundle wants. */
data class MatchGesture(
    /** "x", "y" or "xy". */
    val axis: String? = null,
    /** How far it goes left, up, right and down, pt; -1 = no limit. */
    val bounds: List<Double>? = null,
    val noRubber: Boolean = false,
    /** x, y, x, y, … */
    val snap: List<Double>? = null,
    val end: String? = null,
    val pinch: List<Double>? = null,
    val rotate: Boolean = false,
    /** Resting x, y, scale, rotation in degrees. */
    val at: List<Double>? = null,
    val every: Double? = null,
    /** b(egin), c(hange), e(nd). */
    val events: String? = null,
    val action: String? = null,
) {
    val rest: MatchGestureState get() = at?.takeIf { it.size == 4 }?.let { MatchGestureState(it[0], it[1], it[2], it[3]) } ?: MatchGestureState()
    fun wants(event: Char): Boolean = action != null && events?.indexOf(event)?.let { it >= 0 } == true
}

/** x/y in pt from the laid-out place, scale 1 = natural size, rotation in degrees. */
data class MatchGestureState(val x: Double = 0.0, val y: Double = 0.0, val scale: Double = 1.0, val rotation: Double = 0.0)

/**
 * The rules of a live gesture as plain functions: no view, no clock. The same functions are in
 * packages/dev/web/gesture-math.js and MUGestureMath.swift; all three run
 * packages/dev/gesture.vectors.json, so a change here is a change there.
 */
object MatchGestureMath {
    const val RUBBER_PT = 100.0
    const val RUBBER_SCALE = 0.5
    const val OMEGA = 16.0
    const val SPRING_MAX = 1.2
    const val PROJECT = 0.12

    /** Rounds halves up, on every platform. */
    fun whole(v: Double): Int = floor(v + 0.5).toInt()

    /** "wait" until the finger has moved past the slop, then "take" the touch or "leave" it to the scroller. */
    fun decide(dx: Double, dy: Double, slop: Double, axis: String): String {
        val x = abs(dx)
        val y = abs(dy)
        if (axis == "xy") return if (x * x + y * y > slop * slop) "take" else "wait"
        val along = if (axis == "x") x else y
        val across = if (axis == "x") y else x
        if (along > slop && along >= across) return "take"
        return if (across > slop && across > along) "leave" else "wait"
    }

    /** Overshoot [d] past a bound as drawn: follows the finger at 0.55 at first and never reaches [dim]. */
    fun rubber(d: Double, dim: Double): Double = if (d <= 0 || dim <= 0) 0.0 else (1 - 1 / ((d * 0.55) / dim + 1)) * dim

    /** The finger travel behind a drawn overshoot, so grabbing a stretched view does not make it jump. */
    fun unrubber(r: Double, dim: Double): Double {
        if (r <= 0 || dim <= 0) return 0.0
        val q = min(r / dim, 0.99)
        return (dim / 0.55) * (1 / (1 - q) - 1)
    }

    /** Where the view is for a finger at [v]: free between the bounds, stretched past them. [dim] 0 stops dead. */
    fun follow(v: Double, lo: Double?, hi: Double?, dim: Double): Double = when {
        lo != null && v < lo -> lo - rubber(lo - v, dim)
        hi != null && v > hi -> hi + rubber(v - hi, dim)
        else -> v
    }

    fun unfollow(v: Double, lo: Double?, hi: Double?, dim: Double): Double = when {
        lo != null && v < lo -> lo - unrubber(lo - v, dim)
        hi != null && v > hi -> hi + unrubber(v - hi, dim)
        else -> v
    }

    /** The bound on [side] (0 left, 1 top, 2 right, 3 bottom) as a position, null when there is none. */
    fun bound(g: MatchGesture, side: Int): Double? =
        g.bounds?.getOrNull(side)?.takeIf { it >= 0 }?.let { if (side < 2) 0.0 - it else it }

    /** Where the view goes when the finger lifts at [from] with speed vx, vy (pt/s), and the snap index or -1. */
    fun settle(g: MatchGesture, from: MatchGestureState, vx: Double, vy: Double): Pair<MatchGestureState, Int> {
        var to = g.rest
        if (g.end == "stay") {
            val p = g.pinch?.takeIf { it.size == 2 }
            to = MatchGestureState(
                follow(from.x, bound(g, 0), bound(g, 2), 0.0),
                follow(from.y, bound(g, 1), bound(g, 3), 0.0),
                if (p != null) follow(from.scale, p[0], p[1], 0.0) else from.scale,
                from.rotation,
            )
        }
        val sn = g.snap ?: return to to -1
        val px = from.x + vx * PROJECT
        val py = from.y + vy * PROJECT
        var best = Double.POSITIVE_INFINITY
        var snap = -1
        for (i in 0 until sn.size / 2) {
            val dx = sn[2 * i] - px
            val dy = sn[2 * i + 1] - py
            val d = dx * dx + dy * dy
            if (d < best) { best = d; snap = i }
        }
        return (if (snap < 0) to else to.copy(x = sn[2 * snap], y = sn[2 * snap + 1])) to snap
    }

    /** May a change be sent now? [last] is the time of the last one sent, in ms. */
    fun due(now: Double, last: Double, every: Double): Boolean = now - last >= every

    /** Distance left to the target after [t] seconds, from distance [d0] moving at [v0] per second. */
    fun spring(d0: Double, v0: Double, t: Double): Double = (d0 + (v0 + OMEGA * d0) * t) * exp(-OMEGA * t)

    /** The spring's first speed with [left] to go: the finger's, when it was heading there, and never enough to overshoot. */
    fun launch(v: Double, left: Double): Double = if (v * left > 0) sign(v) * min(abs(v), OMEGA * abs(left)) else 0.0

    /** What the bundle receives: whole numbers only (scale in thousandths, rotation in tenths of a degree). */
    fun stateArg(s: MatchGestureState): String = "${whole(s.x)},${whole(s.y)},${whole(s.scale * 1000)},${whole(s.rotation * 10)}"

    fun endArg(at: MatchGestureState, vx: Double, vy: Double, to: MatchGestureState, snap: Int): String =
        "e:${stateArg(at)},${whole(vx)},${whole(vy)},$snap,${stateArg(to)}"
}
