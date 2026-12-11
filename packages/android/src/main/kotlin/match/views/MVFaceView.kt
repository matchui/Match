package match.views

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.core.widget.NestedScrollView
import match.MatchNode
import match.MatchNodeKind
import match.MatchScreen
import match.MatchSlot
import match.views.MVFragmentView
import match.views.MVPresented
import match.views.MVTheme

/**
 * One drawer face drawn by the Match views engine: the Views twin of MatchLazyView (ui/match/MatchLazyHost.kt).
 * An optional native [header] on top, the screen's `lead` and `peek` pinned under it (the drawer's grip
 * area: a drag there resizes the drawer), the `body` in a NestedScrollView (the drawer's scrolling child)
 * as ONE fragment — lazy for a long list, its rows materialising as they near the visible window — and the
 * screen's dialog and sheet presented as Android presents them.
 */
class MVFaceView(
    context: Context,
    private val theme: MVTheme,
    lazyRows: Boolean,
    /** A plain vertical list at the body's top spreads into the fragment's rows (MatchLazyView's rows). */
    private val spread: Boolean,
    /** dp: the body's side padding. */
    private val sidePadding: Float = 16f,
    /** dp: the body's top padding. */
    private val topPadding: Float = 0f,
    /** dp: the gap between body rows. */
    bodyGap: Float = 6f,
) : LinearLayout(context) {
    var onTap: (String, String) -> Unit = { _, _ -> }
    var slot: (MatchSlot, View?) -> View? = { _, _ -> null }

    /** A native header above the screen (the events face's back and title). */
    val header = FrameLayout(context)
    private val lead = MVFragmentView(context, theme)
    private val peek = MVFragmentView(context, theme).apply { spacing = 10f }
    private val body = MVFragmentView(context, theme).apply {
        this.lazy = lazyRows
        spacing = bodyGap
    }
    val scroll: NestedScrollView = BodyScroll(context, body)
    private val presented = MVPresented(context)
    private val density = resources.displayMetrics.density
    private var bottomPad = 0
    private var screen: MatchScreen? = null

    init {
        orientation = VERTICAL
        for (f in listOf(lead, peek, body)) {
            f.onTap = { a, x -> onTap(a, x) }
            f.slot = { s, old -> slot(s, old) }
        }
        val hp = dp(16f)
        lead.setPadding(hp, dp(6f), hp, dp(6f))
        peek.setPadding(hp, dp(10f), hp, dp(10f))
        addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        addView(lead, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        addView(peek, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    }

    private fun dp(v: Float) = (v * density).toInt()

    /** px kept clear under the last row: the floating tab bar, the navigation bar or the keyboard. */
    fun setBottomPadding(px: Int) {
        if (px == bottomPad) return
        bottomPad = px
        screen?.let { padBody(it) }
    }

    fun scrollToTop() { scroll.scrollTo(0, 0) }

    fun show(s: MatchScreen) {
        screen = s
        val vecs = s.vecs.orEmpty()
        lead.set(listOfNotNull(s.lead), vecs)
        lead.visibility = if (s.lead == null) GONE else VISIBLE
        peek.set(s.peek, vecs)
        peek.visibility = if (s.peek.isEmpty()) GONE else VISIBLE
        padBody(s)
        body.set(if (spread) spreadRows(s.body) else s.body, vecs, s.anim == true)
        presented.sync(s, theme, { a, x -> onTap(a, x) }, { sl, old -> slot(sl, old) })
    }

    private fun padBody(s: MatchScreen) {
        val hp = dp(sidePadding)
        val first = s.body.firstOrNull()
        val spreads = spread && first != null && (first.kind as? MatchNodeKind.ListNode)?.v?.let {
            it.dir != "h" && it.cols.isNullOrEmpty() && (it.minItemW ?: 0.0) <= 0.0
        } == true
        val top = if (!spread) dp(topPadding) else if (spreads || first == null) 0 else dp(10f)
        body.setPadding(hp, top, hp, bottomPad)
    }

    /** Dismisses the face's dialog and sheet (the page is going away). */
    fun dismissPresented() = presented.dismissAll()

    /** A plain vertical list spreads into its children; a strip or a grid stays one node (MatchLazyHost.spreadRows). */
    private fun spreadRows(nodes: List<MatchNode>): List<MatchNode> {
        val out = ArrayList<MatchNode>()
        for (node in nodes) {
            val list = (node.kind as? MatchNodeKind.ListNode)?.v
            if (list != null && list.dir != "h" && list.cols.isNullOrEmpty() && (list.minItemW ?: 0.0) <= 0.0) {
                out.addAll(list.children.orEmpty())
            } else {
                out.add(node)
            }
        }
        return out
    }

    /** The body's scroll view: the visible window pushed to the lazy fragment on every scroll and layout. */
    private class BodyScroll(context: Context, val frag: MVFragmentView) : NestedScrollView(context) {
        init {
            isVerticalScrollBarEnabled = false
            clipToPadding = false
            addView(frag, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            setOnScrollChangeListener(NestedScrollView.OnScrollChangeListener { _, _, _, _, _ -> pushWindow() })
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            super.onLayout(changed, l, t, r, b)
            pushWindow()
        }

        private fun pushWindow() {
            frag.applyScroll(scrollY, height)
            frag.setVisibleWindow((scrollY - frag.top).toFloat(), (scrollY + height - frag.top).toFloat())
        }
    }
}
