package match.views

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import kotlin.math.roundToInt

/** Surface chrome for a standalone [MVPartView]: fill, corner radius, optional 1dp stroke, padding, elevation. */
open class MVOverlayChrome(
    val fill: Int,
    val radiusDp: Float,
    val edge: Int = Color.TRANSPARENT,
    val padHDp: Float = 0f,
    val padVDp: Float = 0f,
    val elevationDp: Float = 0f,
    val padEndDp: Float = padHDp,
)

/** A single Match screen part hosted in a FrameLayout with optional surface chrome or centered layout. */
open class MVPartView(
    context: Context,
    theme: MVTheme,
    private val source: MVPageSource,
    gapDp: Float = 14f,
    chrome: MVOverlayChrome? = null,
    centeredBg: Int? = null,
) : FrameLayout(context) {
    protected val frag = MVFragmentView(context, theme).apply { spacing = gapDp }
    private var started = false
    private val density = resources.displayMetrics.density
    private fun dp(v: Float) = (v * density).roundToInt()

    init {
        if (chrome != null) {
            background = GradientDrawable().apply {
                setColor(chrome.fill)
                cornerRadius = chrome.radiusDp * density
                if (Color.alpha(chrome.edge) > 0) setStroke(maxOf(1, dp(1f)), chrome.edge)
            }
            setPaddingRelative(dp(chrome.padHDp), dp(chrome.padVDp), dp(chrome.padEndDp), dp(chrome.padVDp))
            elevation = chrome.elevationDp * density
        }
        frag.onTap = { a, x -> source.tap(a, x) }
        frag.slot = { s, old -> source.slot(s, old) }
        if (centeredBg != null) {
            setBackgroundColor(centeredBg)
            val pad = dp(24f)
            addView(frag, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply {
                setMargins(pad, pad, pad, pad)
            })
        } else {
            addView(frag, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (started) return
        started = true
        source.start { s -> frag.set(s.body + s.foot, s.vecs.orEmpty(), s.anim == true) }
    }

    fun release() {
        if (started) source.stop()
        started = false
    }
}
