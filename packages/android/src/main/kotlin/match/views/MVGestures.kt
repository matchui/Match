package match.views

import android.animation.ValueAnimator
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import match.MatchGesture
import match.MatchGestureMath
import match.MatchGestureState
import match.MatchNode
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

/**
 * The gestures of one node beyond a plain tap: double tap, long press, `onDragEnd` and the live gesture
 * (JSX `gesture`), where the view follows the finger here, frame by frame, and the bundle hears only a
 * begin, throttled changes and an end (rules in [MatchGestureMath]). Port of MUGestures.swift.
 *
 * [MVNodeView.dispatchTouchEvent] shows it every event first. Until it takes one, children get them all;
 * once it does, they get a cancel and nothing more.
 */
internal class MVGestures(private val host: MVNodeView) {
    private var node: MatchNode = host.node

    /** False while the node is disabled or lets touches through: it keeps its place and takes no finger. */
    var enabled = true
        set(v) { if (field && !v) cancel(); field = v }
    private var spec: MatchGesture? = null
    private val config = ViewConfiguration.get(host.context)
    private val slop = config.scaledTouchSlop.toDouble()
    private val density: Double get() = MV.density.toDouble()

    /** What is drawn: the view's distance from its laid-out place (dp), scale and rotation. */
    private var state = MatchGestureState()
    private var target = MatchGestureState()

    companion object {
        fun wanted(n: MatchNode): Boolean =
            n.gesture != null || n.on?.let { !it.doubleTap.isNullOrEmpty() || !it.longPress.isNullOrEmpty() || !it.dragEnd.isNullOrEmpty() } == true
    }

    fun configure(n: MatchNode) {
        node = n
        val next = n.gesture
        val old = spec
        if (next == old) return
        spec = next
        when {
            next == null -> { stopSpring(); show(MatchGestureState()); target = state }
            old == null -> { target = next.rest; show(next.rest) }
            // Under a finger the new resting place waits for the end.
            next.rest != old.rest && !live -> spring(next.rest, 0.0, 0.0)
        }
    }

    /** The node lost its gestures, was disabled or left the window. */
    fun cancel() {
        reset(cancelled = true)
        host.removeCallbacks(singleTap)
        waitingTap = false
        if (springing) { stopSpring(); show(target) }
    }

    private fun show(s: MatchGestureState) {
        state = s
        host.setLive((s.x * density).toFloat(), (s.y * density).toFloat(), s.scale.toFloat(), s.rotation.toFloat())
    }

    // ---- the touch ----

    private var mine = false           // nobody below took the finger, so a tap here is this node's
    private var taken = false          // this node has the touch; children were cancelled
    private var live = false           // … and it moves the view
    private var moved = false          // past the slop: no tap, no long press
    private var yielded = false        // a drag across our axis, or a scroller inside
    private var held = false           // a child asked its parents to keep out
    private var asked = false          // we asked ours
    private var downX = 0.0; private var downY = 0.0
    private var localX = 0f; private var localY = 0f
    private var x = 0.0; private var y = 0.0
    private var span = 0.0; private var angle = 0.0
    private var span0 = 0.0; private var angle0 = 0.0
    private var totalX = 0.0; private var totalY = 0.0
    private val trail = ArrayDeque<Triple<Long, Double, Double>>()

    private var waitingTap = false     // one tap is in; a second makes it a double
    private var second = false
    private var tapX = 0.0; private var tapY = 0.0

    private val longPress = Runnable { onLongPress() }
    private val singleTap = Runnable { waitingTap = false; tap() }

    val hasTouch: Boolean get() = taken

    /** True when this node takes the event over from its children. */
    fun feed(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> down(ev)
            MotionEvent.ACTION_POINTER_DOWN -> {
                calm()
                if (spec?.pinch != null || spec?.rotate == true) keep(true)
                fingers(ev, -1)
                span0 = span; angle0 = angle
            }
            MotionEvent.ACTION_POINTER_UP -> fingers(ev, ev.actionIndex)
            MotionEvent.ACTION_MOVE -> move(ev)
            MotionEvent.ACTION_UP -> up(ev)
            MotionEvent.ACTION_CANCEL -> { reset(cancelled = true) }
        }
        return taken
    }

    /** What happened to the DOWN below: [handled] when a child (or a control's own listener) took it. */
    fun downHandled(handled: Boolean) {
        mine = !handled
        if (mine && host.isClickable) host.isPressed = true
    }

    /** A view inside asked its parents not to intercept (true), or let go again. */
    fun childHolds(on: Boolean) { held = on }

    private fun down(ev: MotionEvent) {
        reset(cancelled = true)
        rebase(ev, -1)
        downX = x; downY = y
        localX = ev.x; localY = ev.y
        totalX = 0.0; totalY = 0.0
        second = waitingTap && hypot(x - tapX, y - tapY) < config.scaledDoubleTapSlop
        if (second) { host.removeCallbacks(singleTap); waitingTap = false }
        if (host.isLongClickable) host.postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
        // Scrollers around the view keep out until the drag's direction is known.
        if (spec?.axis != null) keep(true)
    }

    /** A finger came or went: the centre jumps, the drag so far does not. */
    private fun fingers(ev: MotionEvent, without: Int) {
        val px = x; val py = y
        rebase(ev, without)
        downX += x - px; downY += y - py
    }

    private fun move(ev: MotionEvent) {
        val px = x; val py = y; val pspan = span; val pangle = angle
        rebase(ev, -1)
        if (!taken) {
            totalX = x - downX; totalY = y - downY
            if (!moved && hypot(totalX, totalY) > slop) calm()
            if (ev.pointerCount > 1) decideTwo()
            if (!taken) decideOne(ev.pointerCount > 1 && (spec?.pinch != null || spec?.rotate == true))
            // The slop is not part of the drag: the view starts from under the finger.
            return
        }
        if (!live) {
            totalX += x - px; totalY += y - py
            return
        }
        val g = spec ?: return
        if (g.axis != null) {
            raw = raw.copy(
                x = if (g.axis == "y") raw.x else raw.x + (x - px) / density,
                y = if (g.axis == "x") raw.y else raw.y + (y - py) / density,
            )
            trail.addLast(Triple(ev.eventTime, raw.x, raw.y))
            while (trail.size > 2 && ev.eventTime - trail.first().first > 100) trail.removeFirst()
        }
        if (ev.pointerCount > 1) {
            if (g.pinch != null && pspan > 1) raw = raw.copy(scale = raw.scale * span / pspan)
            if (g.rotate) raw = raw.copy(rotation = raw.rotation + turn(pangle, angle))
        }
        follow()
    }

    private fun decideOne(mayPinch: Boolean) {
        if (yielded || held || taken) return
        val live = spec?.axis
        val axis = live ?: if (dragEnd == null) return else if (inVerticalScroller()) "x" else "xy"
        when (MatchGestureMath.decide(totalX, totalY, slop, axis)) {
            "leave" -> if (!mayPinch) { yielded = true; keep(false) }
            "take" ->
                if (scrollerInside(abs(totalX) > abs(totalY))) { yielded = true; keep(false) }
                else take(live != null)
        }
    }

    private fun decideTwo() {
        val g = spec ?: return
        if (held) return
        val pinched = g.pinch != null && abs(span - span0) > slop
        val turned = g.rotate && abs(turn(angle0, angle)) > 8 && span > slop
        if (pinched || turned) take(true)
    }

    private fun take(moves: Boolean) {
        calm()
        taken = true
        keep(true)
        if (moves) begin()
    }

    private fun up(ev: MotionEvent) {
        host.removeCallbacks(longPress)
        if (taken) {
            if (live) finish(ev.eventTime)
            else dragEnd?.let { a ->
                val dx = totalX / density; val dy = totalY / density
                if (abs(dx) >= 12 || abs(dy) >= 12) host.ctx.onTap(a, "${dx.toInt()},${dy.toInt()}")
            }
        } else if (mine && !moved && ev.pointerCount == 1) {
            val dt = node.on?.doubleTap?.takeIf { it.isNotEmpty() }
            when {
                dt != null && second -> host.ctx.onTap(dt, "")
                dt != null -> {
                    waitingTap = true
                    tapX = downX; tapY = downY
                    host.postDelayed(singleTap, ViewConfiguration.getDoubleTapTimeout().toLong())
                }
                else -> tap()
            }
        }
        val dragged = taken
        reset(cancelled = false)
        // The caller still has to hold back this last event from the children.
        taken = dragged
    }

    private fun reset(cancelled: Boolean) {
        host.removeCallbacks(longPress)
        if (live && cancelled) finish(0)
        keep(false)
        host.isPressed = false
        mine = false; taken = false; live = false; moved = false; yielded = false; held = false; second = false
    }

    /** Moved, or a second finger: no tap and no long press any more. */
    private fun calm() {
        moved = true
        host.removeCallbacks(longPress)
        host.isPressed = false
    }

    private fun keep(on: Boolean) {
        if (asked == on) return
        asked = on
        host.parent?.requestDisallowInterceptTouchEvent(on)
    }

    private val dragEnd: String? get() = node.on?.dragEnd?.takeIf { it.isNotEmpty() && spec?.axis == null }

    /** This node's own tap, else the one of the nearest tappable view around it, which our touch kept from it. */
    private fun tap() {
        if (node.tap != null || host.content.handlesTap) { host.performClick(); return }
        var p = host.parent
        while (p is View) {
            if (p.isClickable && (p !is MVNodeView || p.node.tap != null || p.content.handlesTap)) { p.performClick(); return }
            p = p.parent
        }
    }

    private fun onLongPress() {
        // A menu or a long press further in goes first.
        if (taken || moved || held || !host.isAttachedToWindow || under(host, localX, localY) { it.isLongClickable }) return
        if (!host.performLongClick()) return
        host.cancelChildren()
        moved = true
        taken = true
        keep(true)
        host.isPressed = false
    }

    // ---- where the fingers are, measured in the parent, which does not move with the view ----

    private val point = FloatArray(2)

    private fun at(ev: MotionEvent, i: Int): Pair<Double, Double> {
        point[0] = ev.getX(i); point[1] = ev.getY(i)
        host.matrix.mapPoints(point)
        return (point[0] + host.left).toDouble() to (point[1] + host.top).toDouble()
    }

    /** Reads the centre of the fingers, and the span and angle of the first two; [without] is one just lifted. */
    private fun rebase(ev: MotionEvent, without: Int) {
        var sx = 0.0; var sy = 0.0; var n = 0
        var a: Pair<Double, Double>? = null
        var b: Pair<Double, Double>? = null
        for (i in 0 until ev.pointerCount) {
            if (i == without) continue
            val p = at(ev, i)
            sx += p.first; sy += p.second; n++
            if (a == null) a = p else if (b == null) b = p
        }
        if (n == 0) return
        x = sx / n; y = sy / n
        if (a != null && b != null) {
            span = hypot(b.first - a.first, b.second - a.second)
            angle = Math.toDegrees(atan2(b.second - a.second, b.first - a.first))
        }
    }

    /** From one angle to another the short way round. */
    private fun turn(from: Double, to: Double): Double {
        var d = to - from
        if (d > 180) d -= 360 else if (d < -180) d += 360
        return d
    }

    private fun inVerticalScroller(): Boolean {
        var p = host.parent
        while (p is View) {
            if (p !is HorizontalScrollView && (p.canScrollVertically(1) || p.canScrollVertically(-1))) return true
            p = p.parent
        }
        return false
    }

    private fun scrollerInside(sideways: Boolean): Boolean = under(host, localX, localY) {
        if (sideways) it.canScrollHorizontally(1) || it.canScrollHorizontally(-1)
        else it.canScrollVertically(1) || it.canScrollVertically(-1)
    }

    private val inverse = android.graphics.Matrix()

    private fun under(group: ViewGroup, px: Float, py: Float, test: (View) -> Boolean): Boolean {
        for (i in group.childCount - 1 downTo 0) {
            val c = group.getChildAt(i) ?: continue
            if (c.visibility != View.VISIBLE) continue
            val p = floatArrayOf(px + group.scrollX - c.left, py + group.scrollY - c.top)
            if (!c.matrix.isIdentity && c.matrix.invert(inverse)) inverse.mapPoints(p)
            if (p[0] < 0 || p[1] < 0 || p[0] >= c.width || p[1] >= c.height) continue
            if (test(c) || (c is ViewGroup && under(c, p[0], p[1], test))) return true
        }
        return false
    }

    // ---- the live gesture ----

    private var raw = MatchGestureState()   // undamped: where the fingers would have it without bounds
    private var lastSent = Double.NEGATIVE_INFINITY
    private var lastArg = ""
    private var pending = false
    private val trailing = Runnable { pending = false; if (live) sendChange(SystemClock.uptimeMillis().toDouble()) }

    private val stretchPt: Double get() = if (spec?.noRubber == true) 0.0 else MatchGestureMath.RUBBER_PT
    private val stretchScale: Double get() = if (spec?.noRubber == true) 0.0 else MatchGestureMath.RUBBER_SCALE

    private fun begin() {
        val g = spec ?: return
        live = true
        stopSpring()
        trail.clear()
        val p = g.pinch?.takeIf { it.size == 2 }
        raw = MatchGestureState(
            MatchGestureMath.unfollow(state.x, MatchGestureMath.bound(g, 0), MatchGestureMath.bound(g, 2), stretchPt),
            MatchGestureMath.unfollow(state.y, MatchGestureMath.bound(g, 1), MatchGestureMath.bound(g, 3), stretchPt),
            if (p != null) MatchGestureMath.unfollow(state.scale, p[0], p[1], stretchScale) else state.scale,
            state.rotation,
        )
        lastSent = Double.NEGATIVE_INFINITY
        lastArg = ""
        if (g.wants('b')) send("b")
    }

    private fun follow() {
        val g = spec ?: return
        val p = g.pinch?.takeIf { it.size == 2 }
        show(MatchGestureState(
            MatchGestureMath.follow(raw.x, MatchGestureMath.bound(g, 0), MatchGestureMath.bound(g, 2), stretchPt),
            MatchGestureMath.follow(raw.y, MatchGestureMath.bound(g, 1), MatchGestureMath.bound(g, 3), stretchPt),
            if (p != null) MatchGestureMath.follow(raw.scale, p[0], p[1], stretchScale) else raw.scale,
            raw.rotation,
        ))
        change()
    }

    /** [now] is the lift's event time, 0 for a gesture taken away (which has no speed). */
    private fun finish(now: Long) {
        live = false
        host.removeCallbacks(trailing)
        pending = false
        val g = spec ?: return
        var vx = 0.0; var vy = 0.0
        val a = trail.firstOrNull(); val b = trail.lastOrNull()
        // A finger that stopped before it lifted throws nothing.
        if (now > 0 && a != null && b != null && b.first > a.first && now - b.first < 50) {
            val s = (b.first - a.first) / 1000.0
            vx = (b.second - a.second) / s
            vy = (b.third - a.third) / s
        }
        trail.clear()
        val from = state
        val (to, snap) = MatchGestureMath.settle(g, from, vx, vy)
        spring(to, vx, vy)
        if (g.wants('e')) send(MatchGestureMath.endArg(from, vx, vy, to, snap))
    }

    /** At most one change per `every` ms, and the last one always arrives (here or with the end). */
    private fun change() {
        val g = spec ?: return
        if (!g.wants('c') || pending) return
        val now = SystemClock.uptimeMillis().toDouble()
        val every = g.every ?: 100.0
        if (MatchGestureMath.due(now, lastSent, every)) { sendChange(now); return }
        pending = true
        host.postDelayed(trailing, (lastSent + every - now).toLong().coerceAtLeast(1))
    }

    private fun sendChange(now: Double) {
        val arg = "c:" + MatchGestureMath.stateArg(state)
        if (arg == lastArg) return
        lastArg = arg
        lastSent = now
        send(arg)
    }

    private fun send(arg: String) { spec?.action?.let { host.ctx.onTap(it, arg) } }

    // ---- the spring ----

    private var springing = false
    private var startedAt = 0L
    private var from = MatchGestureState()
    private var speed = MatchGestureState(0.0, 0.0, 0.0, 0.0)
    private val frame = object : Runnable {
        override fun run() {
            if (!springing) return
            val t = (SystemClock.uptimeMillis() - startedAt) / 1000.0
            if (t >= MatchGestureMath.SPRING_MAX) { springing = false; show(target); return }
            show(position(t))
            host.postOnAnimation(this)
        }
    }

    private fun spring(to: MatchGestureState, vx: Double, vy: Double) {
        // A spring on its way hands over its speed, so a new target bends its path.
        var v = MatchGestureState(vx, vy, 0.0, 0.0)
        if (springing) {
            val t = (SystemClock.uptimeMillis() - startedAt) / 1000.0
            val dt = 1.0 / 120
            val a = position(t); val b = position(t + dt)
            v = MatchGestureState((b.x - a.x) / dt, (b.y - a.y) / dt, (b.scale - a.scale) / dt, (b.rotation - a.rotation) / dt)
        }
        stopSpring()
        target = to
        if (to == state) return
        val still = Build.VERSION.SDK_INT >= 26 && !ValueAnimator.areAnimatorsEnabled()
        if (still || !host.isAttachedToWindow) { show(to); return }
        from = state
        speed = MatchGestureState(
            MatchGestureMath.launch(v.x, to.x - from.x), MatchGestureMath.launch(v.y, to.y - from.y),
            MatchGestureMath.launch(v.scale, to.scale - from.scale), MatchGestureMath.launch(v.rotation, to.rotation - from.rotation),
        )
        startedAt = SystemClock.uptimeMillis()
        springing = true
        host.postOnAnimation(frame)
    }

    private fun position(t: Double) = MatchGestureState(
        target.x + MatchGestureMath.spring(from.x - target.x, speed.x, t),
        target.y + MatchGestureMath.spring(from.y - target.y, speed.y, t),
        target.scale + MatchGestureMath.spring(from.scale - target.scale, speed.scale, t),
        target.rotation + MatchGestureMath.spring(from.rotation - target.rotation, speed.rotation, t),
    )

    private fun stopSpring() {
        springing = false
        host.removeCallbacks(frame)
    }
}
