package match.views

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.graphics.Outline
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.PathInterpolator

// Android's own page motion for a pushed full-screen page: the counterpart of MUPushTransition on iOS.
//
// Push and pop follow the platform's activity transition (Android 14+): the new page comes in from 10%
// of the width on the end side, fading in over its first frames, while the page below drifts 10% the
// other way; pop is the reverse, the leaving page fading out almost at once. The system back gesture is
// predictive: the top page shrinks to 90%, rounds its corners and leans away from the edge being swiped,
// the page below shows behind it, and letting go either finishes the pop from where the finger left it
// or springs back. RTL mirrors every horizontal move. The views keep their own size and layout; only
// their transform, alpha and outline change, and every one of them is reset when a motion ends.

/** One push or pop between two full-screen views; [below] may be null (a page over another window). */
object MVPushMotion {
    /** The platform's `fast_out_extra_slow_in`, closely enough: the curve of every page move since Android 12. */
    val emphasized = PathInterpolator(0.2f, 0f, 0f, 1f)
    private val decelerate = PathInterpolator(0f, 0f, 0f, 1f)
    const val PUSH_MS = 450L
    const val POP_MS = 400L
    private const val SHIFT = 0.1f

    internal fun dir(v: View) = if (v.layoutDirection == View.LAYOUT_DIRECTION_RTL) -1f else 1f

    /** [top] comes in over [below]; [end] runs once both are back at rest (or the motion was ended early). */
    fun push(top: View, below: View?, end: () -> Unit = {}): Animator = run(PUSH_MS, end, top, below) { t ->
        val w = top.width.toFloat().takeIf { it > 0 } ?: (top.parent as? View)?.width?.toFloat() ?: 0f
        val e = emphasized.getInterpolation(t)
        val d = dir(top)
        top.translationX = d * w * SHIFT * (1 - e)
        top.alpha = fade(t, PUSH_MS, startMs = 50, lengthMs = 83)
        below?.translationX = -d * w * SHIFT * e
    }

    /** [top] leaves, uncovering [below]. */
    fun pop(top: View, below: View?, end: () -> Unit = {}): Animator = run(POP_MS, end, top, below) { t ->
        val w = top.width.toFloat()
        val e = emphasized.getInterpolation(t)
        val d = dir(top)
        top.translationX = d * w * SHIFT * e
        top.alpha = 1f - fade(t, POP_MS, startMs = 35, lengthMs = 83)
        below?.translationX = -d * w * SHIFT * (1 - e)
    }

    private fun fade(t: Float, totalMs: Long, startMs: Long, lengthMs: Long): Float =
        ((t * totalMs - startMs) / lengthMs).coerceIn(0f, 1f)

    private fun run(ms: Long, end: () -> Unit, top: View, below: View?, frame: (Float) -> Unit): Animator {
        frame(0f)
        return ValueAnimator.ofFloat(0f, 1f).apply {
            duration = ms
            interpolator = android.view.animation.LinearInterpolator()
            addUpdateListener { frame(it.animatedValue as Float) }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) { reset(top); below?.let(::reset); end() }
            })
            start()
        }
    }

    internal fun reset(v: View) {
        v.translationX = 0f; v.translationY = 0f
        v.scaleX = 1f; v.scaleY = 1f
        v.alpha = 1f
        if (v.outlineProvider is RoundedPage) { v.outlineProvider = ViewOutlineProvider.BACKGROUND; v.clipToOutline = false }
    }

    /**
     * The predictive back gesture over [top], [below] showing behind it. Feed it the gesture's progress
     * (0…1), then [commit] (the back was let go: pop) or [cancel] (it was not).
     */
    class Gesture(private val top: View, private val below: View?, fromLeftEdge: Boolean) {
        private val d = dir(top)
        /** The top page leans away from the swiped edge: right from the left edge, left from the right one. */
        private val lean = if (fromLeftEdge) 1f else -1f
        private val radius = 28f * top.resources.displayMetrics.density
        private val outline = RoundedPage()
        private val belowOutline = RoundedPage()
        private var q = 0f
        private var running: Animator? = null

        init {
            top.outlineProvider = outline
            top.clipToOutline = true
            below?.let { it.outlineProvider = belowOutline; it.clipToOutline = true }
            apply(0f)
        }

        fun progress(p: Float) {
            if (running != null) return
            q = decelerate.getInterpolation(p.coerceIn(0f, 1f))
            apply(q)
        }

        private fun apply(q: Float) {
            val w = top.width.toFloat()
            val maxShift = (w / 20f - 8f * top.resources.displayMetrics.density).coerceAtLeast(0f)
            val s = 1f - 0.1f * q
            top.scaleX = s; top.scaleY = s
            top.translationX = lean * maxShift * q
            outline.radius = radius * q / s
            top.invalidateOutline()
            below?.let {
                val bs = 0.9f + 0.03f * q
                it.scaleX = bs; it.scaleY = bs
                it.translationX = -d * w * SHIFT * (1f - q)
                it.alpha = 1f
                belowOutline.radius = radius / bs
                it.invalidateOutline()
            }
        }

        /** Finishes the pop from where the finger left it: the top page fades and shrinks away, the page below comes forward. */
        fun commit(end: () -> Unit) {
            stop()
            val w = top.width.toFloat()
            val topS = top.scaleX; val topX = top.translationX
            val bS = below?.scaleX ?: 1f; val bX = below?.translationX ?: 0f
            running = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 300
                interpolator = emphasized
                addUpdateListener {
                    val t = it.animatedValue as Float
                    val s = topS + (0.85f - topS) * t
                    top.scaleX = s; top.scaleY = s
                    top.translationX = topX + lean * w * 0.05f * t
                    top.alpha = 1f - (t * 2.5f).coerceAtMost(1f)
                    below?.let { b ->
                        val bs = bS + (1f - bS) * t
                        b.scaleX = bs; b.scaleY = bs
                        b.translationX = bX * (1f - t)
                        belowOutline.radius = radius * (1f - t) / bs
                        b.invalidateOutline()
                    }
                }
                addListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) { reset(top); below?.let(::reset); end() }
                })
                start()
            }
        }

        /** The back was not let go: spring back to rest. */
        fun cancel(end: () -> Unit) {
            stop()
            running = ValueAnimator.ofFloat(q, 0f).apply {
                duration = 200
                interpolator = decelerate
                addUpdateListener { apply(it.animatedValue as Float) }
                addListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) { reset(top); below?.let(::reset); end() }
                })
                start()
            }
        }

        /** Ends a running settle now, its end action included. */
        fun finish() { running?.end() }

        /** Drops the gesture at once (the stack changed under it). */
        fun abandon() {
            stop()
            reset(top); below?.let(::reset)
        }

        /** Stops a running settle without its end action. */
        private fun stop() {
            running?.let { it.removeAllListeners(); it.cancel() }
            running = null
        }
    }

    private class RoundedPage : ViewOutlineProvider() {
        var radius = 0f
        override fun getOutline(view: View, outline: Outline) {
            outline.setRoundRect(0, 0, view.width, view.height, radius)
        }
    }
}
