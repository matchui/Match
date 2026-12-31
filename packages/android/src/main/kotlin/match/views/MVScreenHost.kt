package match.views

import android.content.Context
import android.content.res.Configuration
import android.view.View
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import match.MatchNode
import match.MatchNodeModifiers
import match.MatchPage
import match.MatchScreen

/**
 * A whole app (or one full screen) as its JSX describes it: `<Screen tabs tab onTab pages sheet dialog scheme tint>`. Give
 * every new screen to [set] and send [onTap] to its session; this keeps the rest: the tab bar, a page of its own (and its
 * scroll) for each tab, `<Page>`s pushed and popped with the system's motion, the sheet, the dialog, light and dark. The
 * counterpart of MUAppHostController on the iPhone.
 *
 * Call [back] from the activity's back callback; false means there is nothing to go back from.
 */
class MVScreenHost(
    context: Context,
    private val look: (dark: Boolean) -> MVTheme = { MVTheme.material(it) },
    private val onTap: (action: String, arg: String) -> Unit,
) : FrameLayout(context) {
    /** Whether what is on show is dark, for the system bars over it. */
    var onScheme: (Boolean) -> Unit = {}
    /** The app's view for a `<Slot>`; `old` is the one it gave last time, to reuse. */
    var slot: (match.MatchSlot, View?) -> View? = { _, _ -> null }
    var screen: MatchScreen? = null; private set

    init {
        // Android gives a window's first field the focus by itself, and the next one when a focused field goes: a cursor
        // blinked in a box nobody had touched. The host takes it instead; a tap, or `<Input focus>`, still gives it to a field.
        isFocusableInTouchMode = true
        defaultFocusHighlightEnabled = false
    }

    /** One page's screen, kept current by [set]. */
    private inner class Source : MVPageSource {
        var now: MatchScreen? = null
        private var show: ((MatchScreen) -> Unit)? = null
        override fun start(show: (MatchScreen) -> Unit) { this.show = show; now?.let(show) }
        override fun stop() { show = null }
        override fun tap(action: String, arg: String) = onTap(action, arg)
        override fun slot(s: match.MatchSlot, old: View?): View? = this@MVScreenHost.slot(s, old)
        fun give(s: MatchScreen) { if (s !== now) { now = s; show?.invoke(s) } }
    }

    private var host: MVAppHost? = null
    private var theme: MVTheme? = null
    private var worn: Pair<Boolean, String?>? = null
    private var bar: MVTabBar? = null
    private val roots = HashMap<String, Source>()
    private val opened = ArrayList<Pair<String, Source>>()

    fun set(s: MatchScreen) {
        val dark = when (s.scheme) {
            "dark" -> true
            "light" -> false
            else -> resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        }
        if (host == null || worn != dark to s.tint) wear(dark, s.tint)
        screen = s
        val host = host!!
        val theme = theme!!
        val tab = s.tabs?.let { s.tab ?: it.firstOrNull()?.x } ?: ONLY
        val pages = s.pages.orEmpty()
        // pages that are gone leave first: from the tab they were opened on
        while (opened.isNotEmpty() && (tab != host.selected || opened.map { it.first } != pages.take(opened.size).map { it.id })) {
            opened.removeAt(opened.size - 1)
            host.pop()
        }
        val root = roots.getOrPut(tab) { Source() }
        // covered by a page, a screen keeps its sheet and dialog: they are windows over everything
        root.give(s.copy(pages = null, tabs = null, foot = if (s.tabs != null && s.footFloat == true) s.foot.map(::raised) else s.foot))
        if (!host.hasTab(tab)) host.addTab(tab, MVMatchPage(context, theme, root) {})
        host.select(tab)
        pages.forEachIndexed { i, p ->
            opened.getOrNull(i)?.second?.give(s.page(p)) ?: run {
                val source = Source().apply { give(s.page(p)) }
                opened += p.id to source
                host.push(MVMatchPage(context, theme, source) { p.backAction?.let { onTap(it, "") } })
            }
        }
        if (s.tabs != null) {
            val shown = bar ?: MVTabBar(context, theme).also { b ->
                bar = b
                b.onTab = { x -> screen?.tabAction?.let { onTap(it, x) } }
                host.tabBar = dock(b)
                // a bar that comes after the window was laid out has not heard where the system's own bars are
                ViewCompat.requestApplyInsets(this)
            }
            shown.set(s)
        } else if (bar != null) {
            // the screen has no tabs any more (back on a list, signed out): its bar goes with them
            bar = null
            host.tabBar = null
        }
    }

    /** What floats over the tab bar sits on glass of the system's on an iPhone; here it gets a surface unless it brings one. */
    private fun raised(n: MatchNode): MatchNode {
        val m = n.modifiers ?: MatchNodeModifiers()
        if (m.bg != null || m.surface != null) return n
        return MatchNode(n.kind, n.id, n.tone, m.copy(surface = "elevated", border = m.border ?: "line", radius = m.radius ?: 22.0, padY = maxOf(m.padY ?: 0.0, 8.0)))
    }

    /** The system back: a page's or the screen's own way back. The sheet and the dialog are windows and take theirs. */
    fun back(): Boolean = host?.back() == true
    fun backStarted(fromLeftEdge: Boolean) = host?.backStarted(fromLeftEdge) == true
    fun backProgressed(progress: Float) { host?.backProgressed(progress) }
    fun backCancelled() { host?.backCancelled() }

    /** Brings a node of the page on show to its middle. */
    fun scrollTo(id: String, animated: Boolean = true) { post { (host?.top as? MVMatchPage)?.scrollTo(id, animated) } }

    /** Closes what the screen has open over itself; before the host is dropped. */
    fun dismiss() { host?.destroyPages() }

    private fun wear(dark: Boolean, tint: String?) {
        dismiss()
        removeAllViews()
        roots.clear(); opened.clear(); bar = null
        worn = dark to tint
        theme = look(dark).also { t -> tint?.let { MV.color(t, it) }?.let(t::wearTint) }
        host = MVAppHost(context).also { addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)) }
        ViewCompat.requestApplyInsets(this)
        onScheme(dark)
    }

    /** The bar floats over the content, clear of the edges and of the system's navigation. */
    private fun dock(b: MVTabBar): View = FrameLayout(context).apply {
        clipChildren = false; clipToPadding = false
        val side = MV.dp(14f).toInt()
        addView(b, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER_HORIZONTAL))
        setPadding(side, MV.dp(6f).toInt(), side, side)
        ViewCompat.setOnApplyWindowInsetsListener(this) { v, all ->
            v.setPadding(side, MV.dp(6f).toInt(), side, maxOf(side, all.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom + MV.dp(4f).toInt()))
            all
        }
    }

    private companion object { const val ONLY = "" + '\u0000' }
}

/** A `<Page>` as a screen of its own: its bar, body and foot, over its screen's look. */
fun MatchScreen.page(p: MatchPage): MatchScreen = MatchScreen(
    v = v, body = p.body, foot = p.foot.orEmpty(), vecs = vecs, bg = p.bg ?: bg, bleed = p.bleed, scheme = scheme, tint = tint, anim = anim,
    title = p.title, titleMode = p.titleMode, backAction = p.backAction, toolbar = p.toolbar,
    refreshAction = p.refreshAction, layout = p.layout,
)
