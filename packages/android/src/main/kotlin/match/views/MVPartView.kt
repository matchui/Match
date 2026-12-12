package match.views

import android.app.Dialog
import android.content.Context
import android.graphics.drawable.ColorDrawable
import android.view.ViewGroup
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
    private val theme: MVTheme,
    private val source: MVPageSource,
    gapDp: Float = 14f,
    chrome: MVOverlayChrome? = null,
    centeredBg: Int? = null,
) : FrameLayout(context) {
    protected val frag = MVFragmentView(context, theme).apply { spacing = gapDp }
    private var started = false
    private val presented = MVPresented(context)
    var onContent: ((Boolean) -> Unit)? = null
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
        source.start { s ->
            frag.set(s.body + s.foot, s.vecs.orEmpty(), s.anim == true)
            presented.sync(s, theme, source::tap, source::slot)
            onContent?.invoke(s.body.isNotEmpty() || s.foot.isNotEmpty())
        }
    }

    fun release() {
        presented.dismissAll()
        if (started) source.stop()
        started = false
    }
}

/** A centered part in its own window. Back and outside taps respect a live busy guard. */
open class MVPartDialog<V : MVPartView>(
    val view: V,
    private val canDismiss: () -> Boolean = { true },
    private val onDismissRequest: () -> Unit,
) {
    private val context = view.context
    private fun dp(value: Float) = (value * context.resources.displayMetrics.density).roundToInt()
    private val dialog = object : Dialog(context) {
        // Back and the outside tap both cancel: only while the card allows it.
        override fun cancel() { if (canDismiss()) super.cancel() }
    }

    init {
        val frame = object : FrameLayout(context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val max = dp(420f) + paddingLeft + paddingRight
                val w = minOf(MeasureSpec.getSize(widthMeasureSpec), max)
                super.onMeasure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), heightMeasureSpec)
            }
        }
        val side = dp(24f)
        frame.setPadding(side, 0, side, 0)
        frame.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)
        dialog.setContentView(frame)
        dialog.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        dialog.window?.setLayout(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        dialog.setCanceledOnTouchOutside(true)
        dialog.setOnCancelListener { onDismissRequest() }
    }

    fun show() = dialog.show()

    fun dismiss() {
        view.release()
        dialog.setOnCancelListener(null)
        dialog.dismiss()
    }
}
