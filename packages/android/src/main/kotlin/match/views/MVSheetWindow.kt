package match.views

import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/** Keep the sheet surface behind system navigation. Inset its contents and let the IME
 *  resize the space above it. A floating wrap-content window cannot paint that last strip. */
@Suppress("DEPRECATION")
fun Dialog.setSheetContent(
    sheet: View,
    surface: Int,
    outsideDismiss: Boolean = true,
    maxFraction: Double = 1.0,
    cover: Boolean = false,
) {
    val backdrop = FrameLayout(context)
    val panel = object : FrameLayout(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val limit = minOf(MeasureSpec.getSize(heightMeasureSpec),
                (resources.displayMetrics.heightPixels * maxFraction).toInt())
            super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(limit,
                if (cover) MeasureSpec.EXACTLY else MeasureSpec.AT_MOST))
        }
    }
    panel.isClickable = true
    panel.background = sheet.background
    sheet.background = null
    sheet.clipToOutline = false
    panel.clipToOutline = true
    panel.addView(sheet, FrameLayout.LayoutParams(-1, if (cover) -1 else -2))
    backdrop.addView(panel, FrameLayout.LayoutParams(-1, if (cover) -1 else -2, Gravity.BOTTOM))
    if (outsideDismiss) backdrop.setOnClickListener { cancel() }
    val w = requireNotNull(window)
    w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND or WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
    w.setDimAmount(0.55f)
    w.setWindowAnimations(android.R.style.Animation_InputMethod)
    w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    WindowCompat.setDecorFitsSystemWindows(w, false)
    w.statusBarColor = Color.TRANSPARENT
    w.navigationBarColor = Color.TRANSPARENT
    if (android.os.Build.VERSION.SDK_INT >= 29) w.isNavigationBarContrastEnforced = false
    WindowCompat.getInsetsController(w, w.decorView).isAppearanceLightNavigationBars = Color.luminance(surface) > 0.5f
    // a full cover runs under the status bar: its own colour decides the clock's
    if (cover) WindowCompat.getInsetsController(w, w.decorView).isAppearanceLightStatusBars = Color.luminance(surface) > 0.5f
    ViewCompat.setOnApplyWindowInsetsListener(backdrop) { _, insets ->
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
        backdrop.setPadding(0, if (cover) 0 else bars.top, 0, ime)
        panel.setPadding(bars.left, if (cover) bars.top else 0, bars.right, (bars.bottom - ime).coerceAtLeast(0))
        insets
    }
    setContentView(backdrop)
    w.setLayout(-1, -1)
}
