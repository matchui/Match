package match.views

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import kotlin.math.max
import kotlin.math.roundToInt

// MARK: - Chrome
//
// The card [MapDrawerView] moves: its rounded outline and shadow, the grip
// row, then the face ([MapDrawerView.content]).

/** The grip's whole height: 8 above the 5dp handle, 4 below. */
private const val GRIP_HEIGHT_DP = 17f

/** The card: rounded top corners (all four when docked), the shadow, the grip row, then the face. */
@SuppressLint("ViewConstructor")
internal class MapDrawerPanel(context: Context, private val host: MapDrawerView) : ViewGroup(context) {
    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density

    private val floatContentInsetPx get() = dp(MVDrawerTheme.floatContentInsetDp)
    private val gripHeightPx get() = dp(GRIP_HEIGHT_DP).roundToInt()
    private val radiusPx get() = dp(26f)

    val grip = MapDrawerGrip(context, host)

    /** Draw-time side inset while the drawer sheds its margins: the content keeps the full width, only the visible card narrows. */
    var inset = 0f

    init {
        addView(grip)
        elevation = dp(18f)
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                val w = view.width
                val h = view.height
                val r = radiusPx
                val i = inset.coerceAtMost(w / 2f).roundToInt()
                // A sheet rounds its top only: extend the rect past the
                // bottom edge so its lower corners fall outside the view.
                val bottom = if (host.docked) h else h + r.roundToInt()
                outline.setRoundRect(i, 0, w - i, bottom, r)
            }
        }
        clipToOutline = true
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        // A handle on something that does not move is a lie, but its room
        // stays, so a docked card's first line sits where a phone's does.
        val gripH = if (host.showsGrip) gripHeightPx else 0
        grip.measure(exactly(w), exactly(gripH))
        val pad = if (host.docked) floatContentInsetPx.roundToInt() else 0
        host.content?.measure(exactly(w - 2 * pad), exactly(h - gripH))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l
        val gripH = grip.measuredHeight
        grip.layout(0, 0, w, gripH)
        val c = host.content ?: return
        if (c.parent !== this) return
        val pad = if (host.docked) floatContentInsetPx.roundToInt() else 0
        c.layout(pad, gripH, pad + c.measuredWidth, gripH + c.measuredHeight)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        invalidateOutline()
    }

    override fun shouldDelayChildPressedState(): Boolean = false

    private fun exactly(size: Int) = MeasureSpec.makeMeasureSpec(max(0, size), MeasureSpec.EXACTLY)
}

/** The grab handle: 38x5dp, 8dp from the top, in the hairline colour. Drags on it are chrome drags (handled by the drawer). */
@SuppressLint("ViewConstructor")
internal class MapDrawerGrip(context: Context, private val host: MapDrawerView) : View(context) {
    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rect = RectF()

    var color: Int = 0
        set(value) {
            field = value
            paint.color = value
            invalidate()
        }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (host.docked || !host.showsGrip || height <= 0) return
        val w = dp(38f)
        val h = dp(5f)
        val left = (width - w) / 2f
        val top = dp(8f)
        rect.set(left, top, left + w, top + h)
        canvas.drawRoundRect(rect, dp(3f), dp(3f), paint)
    }
}
