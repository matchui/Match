package match.views

import android.app.AlertDialog
import android.app.Dialog
import android.content.Context
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import match.MatchButton
import match.MatchNode
import match.MatchNodeKind
import match.MatchRow
import match.MatchScreen
import match.MatchSheet
import match.MatchSlot
import match.MatchText

// The app host for Android, the counterpart of MUAppHost on iOS with the app's own routes: a tab bar,
// one back stack per tab, and pages. A Match page draws a screen its source keeps current (the app's
// own core and facts) with no Compose in between: title bar, pinned head and foot, a scrolling or fitted
// body, the screen's sheet and dialog. A native page is any view (a map, a camera), drawn as is.

/** A Match page's screen: the app's core for that route. [start] pushes every new screen through `show`. */
interface MVPageSource {
    fun start(show: (MatchScreen) -> Unit)
    fun tap(action: String, arg: String)
    fun stop() {}
    /** The app's view for a slot; `old` is the one it gave last time, to reuse. */
    fun slot(s: MatchSlot, old: View?): View? = null
}

/** One entry of a back stack. */
interface MVHostPage {
    val view: View
    /** Space the page keeps clear (px): the status bar above; the navigation bar, keyboard and tab bar below. */
    fun setInsets(top: Int, bottom: Int) {}
    fun shown() {}
    fun hidden() {}
    fun destroyed() {}
    /** The system back, before the host pops this page: true when the page used it. */
    fun back(): Boolean = false
    /**
     * True when the back is for something over the page (its sheet), not for leaving it: the back
     * gesture then does not drag the page. A page whose [back] leaves it its own way (a screen's
     * `onBack` that pops) is still dragged; see [MVAppHost.back].
     */
    val backStaysOnPage: Boolean get() = false
}

/** A native page: the app's view, given the insets as padding. */
class MVNativePage(override val view: View, private val padsInsets: Boolean = false) : MVHostPage {
    override fun setInsets(top: Int, bottom: Int) { if (padsInsets) view.setPadding(view.paddingLeft, top, view.paddingRight, bottom) }
}

/** A Match page: [MVPage] fed by a [MVPageSource], started while it is in a back stack. */
class MVMatchPage(context: Context, theme: MVTheme, private val source: MVPageSource, title: MatchText? = null, onPop: () -> Unit) : MVHostPage {
    private val page = MVPage(context, theme).apply { fallbackTitle = title }
    override val view: View get() = page
    private var started = false

    init {
        page.onTap = { a, x -> source.tap(a, x) }
        page.slot = { s, old -> source.slot(s, old) }
        page.onBackWithoutAction = onPop
    }

    override fun setInsets(top: Int, bottom: Int) = page.setInsets(top, bottom)
    fun scrollTo(id: String, animated: Boolean = true) = page.scrollTo(id, animated)
    override fun shown() { if (!started) { started = true; source.start { warnPages(it); page.set(it) } } }
    private fun warnPages(s: MatchScreen) {
        if (!s.pages.isNullOrEmpty()) android.util.Log.e("Match", "This screen pushed a <Page>, and MVMatchPage draws one page, so nothing opened. Show it in MVBundleView, or push from the app (docs/NATIVE_UX.md).")
    }
    override fun destroyed() { page.dismissPresented(); if (started) source.stop() }
    override fun back(): Boolean {
        val s = page.screen ?: return false
        s.sheet?.let { if (it.dismissDisabled != true) source.tap(it.dismiss, ""); return true }
        s.backAction?.let { source.tap(it, ""); return true }
        return false
    }
    override val backStaysOnPage: Boolean get() = page.screen?.sheet != null
    var canPop: Boolean
        get() = page.canPop
        set(v) { page.canPop = v }
}

/** One page of a Match screen: title bar, pinned head, a scrolling (or fitted) body, a pinned foot. */
class MVPage(context: Context, val theme: MVTheme) : ViewGroup(context) {
    var onTap: (String, String) -> Unit = { _, _ -> }
        set(v) { field = v; all.forEach { it.onTap = v } }
    var slot: (MatchSlot, View?) -> View? = { _, _ -> null }
        set(v) { field = v; all.forEach { it.slot = v } }
    /** A page pushed by the host shows a back arrow even when its screen has no `onBack`; it calls this. */
    var onBackWithoutAction: () -> Unit = {}
    var canPop = false
        set(v) { if (field != v) { field = v; screen?.let { applyBar(it) } } }
    var screen: MatchScreen? = null; private set
    /** The bar's title when the screen has none (the host names the page). */
    var fallbackTitle: MatchText? = null

    private val backdrop = View(context)
    private val scroll = ScrollView(context).apply { isVerticalScrollBarEnabled = false; clipToPadding = false; overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS }
    private val body = MVFragmentView(context, theme)
    private val fit = MVFragmentView(context, theme).apply { fills = true }
    private val head = MVFragmentView(context, theme).apply { spacing = 10f }
    private val foot = MVFragmentView(context, theme).apply { spacing = 8f }
    private val bar = MVFragmentView(context, theme)
    private val all = listOf(body, fit, head, foot, bar)
    private var insetTop = 0
    private var insetBottom = 0
    private var mode = "scroll"
    private var scrollBucket = -1
    private var barOverPx: Float? = null
    /** `titleMode="over"` on a `fit` page: the bar and the foot lie over the body, which has the whole page; `"away"`: they have faded out. */
    private var over = false
    private val barBg = ColorDrawable()
    private var barTitle: MVNodeView? = null
    private val presented = MVPresented(context)

    init {
        addView(backdrop)
        scroll.addView(body, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        addView(scroll); addView(fit); addView(head); addView(foot); addView(bar)
        backdrop.background = ColorDrawable(MV.tone(theme, "background") ?: theme.surfaces["page"] ?: 0)
        scroll.setOnScrollChangeListener { _, _, y, _, _ ->
            body.applyScroll(y, scroll.height)
            if (barOverPx != null) applyBarOver()
            val s = screen ?: return@setOnScrollChangeListener
            val action = s.scrollYAction ?: return@setOnScrollChangeListener
            val step = (s.scrollStep ?: 16.0).coerceAtLeast(1.0)
            val bucket = (y / MV.density / step).toInt()
            if (bucket != scrollBucket) { scrollBucket = bucket; onTap(action, (bucket * step).toString()) }
        }
    }

    fun setInsets(top: Int, bottom: Int) {
        if (top == insetTop && bottom == insetBottom) return
        insetTop = top; insetBottom = bottom
        requestLayout()
    }

    fun set(s: MatchScreen) {
        val first = screen == null
        screen = s
        mode = if (s.fit == true || s.layout == "fit") "fit" else "scroll"
        over = mode == "fit" && (s.titleMode == "over" || s.titleMode == "away")
        val pad = if (s.bleed == true) 0 else MV.dp(16f).toInt()
        val content = listOfNotNull(s.lead) + s.peek + s.body
        val v = s.vecs ?: emptyMap()
        val floatingFoot = s.footFloat == true && s.foot.isNotEmpty()
        // A floating bar means full-bleed content under it (a hero map): no top gutter.
        body.setPadding(pad, if (s.barOver != null) 0 else MV.dp(8f).toInt(), pad, MV.dp(if (floatingFoot) 96f else 24f).toInt())
        if (over) fit.setPadding(0, 0, 0, 0) else fit.setPadding(pad, MV.dp(8f).toInt(), pad, 0)
        fade(over && s.titleMode == "away")
        head.setPadding(pad, 0, pad, 0)
        foot.setPadding(pad, 0, pad, MV.dp(if (floatingFoot) 14f else 8f).toInt())
        body.set(if (mode == "scroll") content else emptyList(), v, s.anim == true && !first)
        fit.set(if (mode == "fit") content else emptyList(), v, s.anim == true && !first)
        head.set(s.head, v); foot.set(s.foot, v)
        scroll.visibility = if (mode == "scroll") VISIBLE else GONE
        fit.visibility = if (mode == "fit") VISIBLE else GONE
        val bg = s.bg?.let { MV.color(theme, it) }
        if (bg != null) backdrop.background = ColorDrawable(bg)
        else s.bg?.let { MV.backdrop(theme, it) }?.let { g ->
            backdrop.background = GradientDrawable(if (g.kind == MVBackdrop.HORIZONTAL) GradientDrawable.Orientation.LEFT_RIGHT else GradientDrawable.Orientation.TOP_BOTTOM, g.colors)
        }
        barOverPx = s.barOver?.takeIf { it > 0 }?.let { MV.dp(it.toFloat()) }
        applyBar(s)
        presented.sync(s, theme, onTap, slot)
        requestLayout()
        applyBarOver()
    }

    private var away = false
    private fun fade(to: Boolean) {
        // someone who listens to the screen keeps what they can not see come back
        val go = to && (context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? android.view.accessibility.AccessibilityManager)?.isTouchExplorationEnabled != true
        if (go == away) return
        away = go
        for (v in listOf(bar, foot)) {
            if (!isLaidOut) { v.alpha = if (go) 0f else 1f; v.visibility = if (go) INVISIBLE else VISIBLE; continue }
            if (!go) v.visibility = VISIBLE
            // what can not be seen takes no taps
            v.animate().alpha(if (go) 0f else 1f).setDuration(250).withEndAction { if (away) v.visibility = INVISIBLE }.start()
        }
    }

    fun dismissPresented() = presented.dismissAll()

    /** The title bar as Match nodes: back, the title (filling the row), then the toolbar's trailing items. */
    private fun applyBar(s: MatchScreen) {
        val over = barOverPx != null || this.over
        val nodes = ArrayList<MatchNode>()
        val backAction = s.backAction ?: if (canPop) BACK else null
        nodes.addAll(s.toolbar?.lead.orEmpty().map { barButton(it, over) })
        if (backAction != null) nodes += MatchNode(
            MatchNodeKind.Button(MatchButton(action = backAction, icon = "arrow-left", style = if (over) "icon" else "plain", w = 44.0, h = 44.0)),
            modifiers = match.MatchNodeModifiers(a11yLabel = MatchText(key = "common.back_button").renderedString
                // an app without that string: a screen reader must not read the key out
                .let { if (it != "common.back_button") it else if (java.util.Locale.getDefault().language == "zh") "返回" else "Back" }),
        )
        val title = s.title ?: fallbackTitle
        if (title != null && this.over) {
            // over a picture the name brings its own ground
            nodes += MatchNode(MatchNodeKind.Row(MatchRow(children = listOf(MatchNode(MatchNodeKind.Text(title.copy(style = title.style ?: "title", maxLines = 1, align = "leading")),
                modifiers = ground())))), modifiers = match.MatchNodeModifiers(flex = 1))
        } else if (title != null) nodes += MatchNode(MatchNodeKind.Text(title.copy(style = title.style ?: "title", maxLines = 2, align = "leading")), id = BAR_TITLE)
        nodes.addAll(s.toolbar?.trail.orEmpty().map { barButton(it, over) })
        val pad = MV.dp(if (backAction != null) 8f else 16f).toInt()
        bar.setPadding(pad, MV.dp(4f).toInt(), MV.dp(16f).toInt(), MV.dp(8f).toInt())
        bar.set(if (nodes.isEmpty()) emptyList() else listOf(MatchNode(MatchNodeKind.Row(MatchRow(gap = 8.0, valign = "center", children = nodes)))))
        bar.onTap = { a, x -> if (a == BACK) onBackWithoutAction() else onTap(a, x) }
        if (barOverPx != null) {
            barBg.color = s.bg?.let { MV.color(theme, it) } ?: MV.tone(theme, "background") ?: theme.surfaces["page"] ?: android.graphics.Color.WHITE
            bar.background = barBg
        } else if (bar.background === barBg) bar.background = null
        barTitle = null
    }

    /** What a word needs to be read over a picture. */
    private fun ground(on: match.MatchNodeModifiers? = null) = (on ?: match.MatchNodeModifiers())
        .copy(bg = if (MV.color(theme, "raised") != null) "raised" else "background", radius = 20.0, padX = 14.0, padY = 8.0)

    /** Over a floating bar's imagery a plain button is unreadable: it takes the filled icon look instead. */
    private fun barButton(n: MatchNode, over: Boolean): MatchNode {
        if (!over) return n
        val k = n.kind as? MatchNodeKind.Button ?: return n
        if (k.v.style != null && k.v.style != "plain") return n
        // a word stays a word, on a ground of its own
        if (k.v.icon == null) return MatchNode(n.kind, n.id, n.tone, ground(n.modifiers))
        return MatchNode(MatchNodeKind.Button(k.v.copy(style = "icon")), n.id, n.tone, n.modifiers)
    }

    /** The floating bar's fade: background and title follow the scroll, the buttons stay whole. */
    private fun applyBarOver() {
        val bo = barOverPx ?: return
        val f = (scroll.scrollY / bo).coerceIn(0f, 1f)
        barBg.alpha = (f * 255).toInt()
        var tv = barTitle
        if (tv == null || tv.node.id != BAR_TITLE) {
            tv = findNode(bar, BAR_TITLE)
            barTitle = tv
        }
        if (tv != null && tv.alpha != f) tv.alpha = f
    }

    /** Brings the node [id] to the middle of the page (the line being read aloud). */
    fun scrollTo(id: String, animated: Boolean = true) {
        val v = findNode(body, id) ?: return
        var y = 0f
        var at: View = v
        while (at !== body) { y += at.y; at = at.parent as? View ?: return }
        val to = (y + v.height / 2f - scroll.height / 2f).toInt().coerceIn(0, (body.height - scroll.height).coerceAtLeast(0))
        if (animated) scroll.smoothScrollTo(0, to) else scroll.scrollTo(0, to)
    }

    private fun findNode(v: View, id: String): MVNodeView? {
        if (v is MVNodeView && v.node.id == id) return v
        if (v is ViewGroup) for (i in 0 until v.childCount) {
            val r = findNode(v.getChildAt(i), id)
            if (r != null) return r
        }
        return null
    }

    /** What floats at the foot sits low, beside the gesture line. Over the three buttons or the keyboard it stays above them. */
    private fun dip(): Int = if (foot.measuredHeight == 0 || insetBottom > MV.dp(32f)) 0 else (insetBottom - MV.dp(14f).toInt()).coerceAtLeast(0)

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        val exactW = MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
        val any = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        bar.measure(exactW, any); head.measure(exactW, any); foot.measure(exactW, any)
        val floatingFoot = screen?.footFloat == true && screen?.foot?.isNotEmpty() == true
        val top = (if (barOverPx != null) 0 else insetTop + bar.measuredHeight) + head.measuredHeight
        val bottom = insetBottom + if (floatingFoot) 0 else foot.measuredHeight - dip()
        val bodyH = MeasureSpec.makeMeasureSpec((h - top - bottom).coerceAtLeast(0), MeasureSpec.EXACTLY)
        scroll.measure(exactW, bodyH)
        fit.measure(exactW, if (over) MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY) else bodyH)
        backdrop.measure(exactW, MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l; val h = b - t
        backdrop.layout(0, 0, w, h)
        var y = insetTop
        bar.layout(0, y, w, y + bar.measuredHeight); y += bar.measuredHeight
        head.layout(0, y, w, y + head.measuredHeight); y += head.measuredHeight
        val floatingFoot = screen?.footFloat == true && screen?.foot?.isNotEmpty() == true
        val footTop = h - insetBottom - foot.measuredHeight + dip()
        val scrollBottom = if (floatingFoot) h - insetBottom else footTop
        val bodyTop = if (barOverPx != null) 0 else y
        scroll.layout(0, bodyTop, w, scrollBottom)
        if (over) fit.layout(0, 0, w, h) else fit.layout(0, bodyTop, w, scrollBottom)
        foot.layout(0, footTop, w, footTop + foot.measuredHeight)
        body.applyScroll(scroll.scrollY, scroll.height)
        if (barOverPx != null) applyBarOver()
    }

    private companion object {
        const val BACK = "\u0000back"
        const val BAR_TITLE = "\u0000bar-title"
    }
}

/** A screen's sheet and dialog as Android presents them: a bottom-sheet window and an alert. */
class MVPresented(private val context: Context, private val cancelable: Boolean = true) {
    /** A source whose entire UI is a system alert or sheet. Stop it when the owner leaves. */
    fun bind(source: MVPageSource, theme: MVTheme): () -> Unit {
        source.start { sync(it, theme, source::tap, source::slot) }
        return { dismissAll(); source.stop() }
    }

    private var sheet: Dialog? = null
    private var sheetId: String? = null
    private var sheetFrag: MVFragmentView? = null
    private var footFrag: MVFragmentView? = null
    private var alert: AlertDialog? = null
    private var alertId: String? = null

    fun sync(s: MatchScreen, theme: MVTheme, onTap: (String, String) -> Unit, slot: (MatchSlot, View?) -> View?) {
        syncSheet(s.sheet, s.vecs ?: emptyMap(), theme, onTap, slot)
        val d = s.dialog
        if (d == null) { alertId = null; alert?.let { alert = null; it.setOnDismissListener(null); it.dismiss() }; return }
        if (d.id == alertId && alert?.isShowing == true) return
        alert?.let { it.setOnDismissListener(null); it.dismiss() }
        alertId = d.id
        var tapped = false
        fun press(b: MatchButton) { tapped = true; b.tap?.let { onTap(it.action, it.arg) } }
        val acts = d.actions
        val builder = AlertDialog.Builder(context).setCancelable(cancelable).setTitle(d.title.renderedString).setMessage(d.body?.renderedString)
        acts.lastOrNull()?.let { b -> builder.setPositiveButton(b.label?.renderedString ?: "") { _, _ -> press(b) } }
        acts.getOrNull(acts.size - 2)?.let { b -> builder.setNegativeButton(b.label?.renderedString ?: "") { _, _ -> press(b) } }
        acts.getOrNull(acts.size - 3)?.let { b -> builder.setNeutralButton(b.label?.renderedString ?: "") { _, _ -> press(b) } }
        alert = builder.create().also { a ->
            a.setOnDismissListener { if (!tapped && alert === a) onTap(d.dismiss, "") }
            a.show()
            acts.forEachIndexed { i, b ->
                val which = when (acts.size - 1 - i) { 0 -> AlertDialog.BUTTON_POSITIVE; 1 -> AlertDialog.BUTTON_NEGATIVE; else -> AlertDialog.BUTTON_NEUTRAL }
                a.getButton(which)?.let { btn ->
                    btn.isEnabled = b.off != true
                    if (b.tone != null) MV.ink(theme, b.tone)?.let { btn.setTextColor(it) }
                }
            }
        }
    }

    private fun syncSheet(s: MatchSheet?, vecs: Map<String, match.MatchVector>, theme: MVTheme, onTap: (String, String) -> Unit, slot: (MatchSlot, View?) -> View?) {
        if (s == null) { sheetId = null; sheet?.let { sheet = null; it.setOnDismissListener(null); it.dismiss() }; return }
        val nodes = listOfNotNull(s.title?.let { MatchNode(MatchNodeKind.Text(it.copy(style = it.style ?: "title"))) }) + s.body
        if (s.id == sheetId && sheet?.isShowing == true) { sheetFrag?.set(nodes, vecs); footFrag?.let { it.set(s.foot, vecs); it.visibility = if (s.foot.isEmpty()) View.GONE else View.VISIBLE }; return }
        sheet?.let { it.setOnDismissListener(null); it.dismiss() }
        sheetId = s.id
        val pad = if (s.bleed == true) 0 else MV.dp(18f).toInt()
        fun part(top: Int) = MVFragmentView(context, theme).apply {
            spacing = 16f
            this.onTap = onTap; this.slot = slot
            setPadding(pad, top, pad, pad)
        }
        val frag = part(pad)
        sheetFrag = frag
        frag.set(nodes, vecs)
        // The foot stays under the body, which scrolls by itself and gives way when the sheet has no more height.
        val foot = part(0)
        footFrag = foot
        foot.set(s.foot, vecs)
        foot.visibility = if (s.foot.isEmpty()) View.GONE else View.VISIBLE
        val body = ScrollView(context).apply { isVerticalScrollBarEnabled = false; addView(frag, ViewGroup.LayoutParams(-1, -2)) }
        val scroll = android.widget.LinearLayout(context).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            addView(body, android.widget.LinearLayout.LayoutParams(-1, -2, 1f))
            addView(foot, android.widget.LinearLayout.LayoutParams(-1, -2))
        }
        val radius = MV.dp((s.cornerRadius ?: 24.0).toFloat())
        val surface = s.bg?.let { MV.color(theme, it) } ?: theme.surfaces["sheet"] ?: theme.surfaces["raised"] ?: android.graphics.Color.WHITE
        scroll.background = GradientDrawable().apply {
            setColor(surface)
            cornerRadii = if (s.cover == true) null else floatArrayOf(radius, radius, radius, radius, 0f, 0f, 0f, 0f)
        }
        scroll.clipToOutline = true
        val d = Dialog(context, android.R.style.Theme_Translucent_NoTitleBar)
        val cover = s.cover == true
        val frac = if (cover) 1.0 else s.detents?.maxOfOrNull { detentFraction(it) } ?: 0.92
        d.setCancelable(s.dismissDisabled != true)
        d.setSheetContent(scroll, surface, s.dismissDisabled != true, frac, cover)
        d.setOnDismissListener { if (sheet === d) { sheet = null; sheetId = null; onTap(s.dismiss, "") } }
        sheet = d
        d.show()
    }

    private fun detentFraction(d: match.MatchSheetDetent): Double = when (d) {
        is match.MatchSheetDetent.Fraction -> d.v.coerceIn(0.15, 1.0)
        match.MatchSheetDetent.Medium -> 0.5
        match.MatchSheetDetent.Large -> 0.92
    }

    fun dismissAll() {
        sheet?.let { sheet = null; it.setOnDismissListener(null); it.dismiss() }
        alert?.let { alert = null; it.setOnDismissListener(null); it.dismiss() }
        sheetId = null; alertId = null
    }
}

/**
 * The app's frame: one back stack per tab, the app's tab bar over the bottom while a tab's root is on
 * screen, and the system back (call [back] from the activity's back callback). Pages get the window's
 * insets, plus the tab bar's height on a root.
 */
class MVAppHost(context: Context) : ViewGroup(context) {
    private val stacks = LinkedHashMap<String, ArrayList<MVHostPage>>()
    var selected: String = ""; private set
    /** The app's tab bar; it lays itself out at the bottom and is hidden on pushed pages. */
    var tabBar: View? = null
        set(v) { field?.let { removeView(it) }; field = v; lastBarH = 0; v?.let { addView(it) }; requestLayout() }
    /** Told after every change of what is on screen (tab or stack). */
    var onChange: () -> Unit = {}
    private var sysTop = 0
    private var sysBottom = 0
    private var lastBarH = 0

    init {
        ViewCompat.setOnApplyWindowInsetsListener(this) { _, ins ->
            // Edge-to-edge windows can stay full height while the IME is up.
            // The keyboard already includes the navigation bar area.
            val bars = ins.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val top = bars.top
            val bottom = maxOf(bars.bottom, ins.getInsets(WindowInsetsCompat.Type.ime()).bottom)
            if (top != sysTop || bottom != sysBottom) { sysTop = top; sysBottom = bottom; requestLayout() }
            ins
        }
    }

    val top: MVHostPage? get() = stacks[selected]?.lastOrNull()
    val depth: Int get() = stacks[selected]?.size ?: 0

    /** Adds a tab with its root page; the first tab added is selected. */
    fun addTab(key: String, root: MVHostPage) {
        stacks[key] = arrayListOf(root)
        root.view.visibility = GONE
        addView(root.view, 0)
        if (selected.isEmpty()) select(key)
    }

    fun hasTab(key: String): Boolean = stacks.containsKey(key)

    /** Ends every page (its sheet, its source); the host is not used again. */
    fun destroyPages() {
        settle()
        for ((_, stack) in stacks) stack.forEach { it.destroyed() }
        stacks.clear()
    }

    fun select(key: String) {
        if (key == selected || stacks[key] == null) return
        settle()
        top?.let { it.view.visibility = GONE; it.hidden() }
        selected = key
        top?.let { it.view.visibility = VISIBLE; it.shown() }
        requestLayout(); onChange()
    }

    /** The page move under way ([MVPushMotion]); a new one ends it first, so its end action always runs. */
    private var motion: android.animation.Animator? = null
    /** The back gesture under way: the top page follows the finger over the page below. */
    private var gesture: MVPushMotion.Gesture? = null
    /** A let-go gesture still finishing its pop or springing back. */
    private var leaving: MVPushMotion.Gesture? = null

    private fun settle() {
        motion?.end(); motion = null
        leaving?.finish(); leaving = null
        dropGesture()
    }

    /** Pushes [page] on the selected tab; [replaceTop] takes the current top page out once it is covered. */
    fun push(page: MVHostPage, replaceTop: Boolean = false) {
        settle()
        val stack = stacks[selected] ?: return
        val below = stack.last()
        val replaces = replaceTop && stack.size > 1
        if (replaces) stack.removeAt(stack.size - 1)
        (page as? MVMatchPage)?.canPop = true
        stack += page
        addView(page.view, indexOfChild(tabBar).takeIf { it >= 0 } ?: childCount)
        page.shown()
        motion = MVPushMotion.push(page.view, below.view) {
            if (replaces) { removeView(below.view); below.destroyed() } else if (stack.lastOrNull() !== below) { below.view.visibility = GONE; below.hidden() }
        }
        requestLayout(); onChange()
    }

    /** A let-go gesture handed to the top page's own back: a pop that back asks for finishes it. */
    private var committing: MVPushMotion.Gesture? = null

    /** Pops the top page of the selected tab; false at its root. */
    fun pop(): Boolean {
        val g = committing
        committing = null
        return pop(g)
    }

    private fun pop(g: MVPushMotion.Gesture?): Boolean {
        if (g == null) settle()
        val stack = stacks[selected] ?: return false
        if (stack.size <= 1) return false
        val gone = stack.removeAt(stack.size - 1)
        val now = stack.last()
        now.view.visibility = VISIBLE; now.shown()
        val end = { removeView(gone.view); gone.destroyed() }
        if (g != null) { leaving = g; g.commit { if (leaving === g) leaving = null; end() } } else motion = MVPushMotion.pop(gone.view, now.view, end)
        requestLayout(); onChange()
        return true
    }

    /** Back to the selected tab's root: the pages between go at once, the top one leaves the usual way. */
    fun popToRoot() {
        settle()
        val stack = stacks[selected] ?: return
        while (stack.size > 2) { val p = stack.removeAt(stack.size - 2); removeView(p.view); p.destroyed() }
        pop()
    }

    /** The system back: the page first, then the stack; false when the host has nothing to go back to. */
    fun back(): Boolean {
        val g = gesture ?: return top?.back() == true || pop()
        gesture = null
        // The page's own back first (a screen's `onBack`): when it pops, synchronously, the pop
        // finishes from where the finger let go. One that does something else springs back.
        committing = g
        val used = top?.back() == true
        if (committing == null) return true
        committing = null
        if (!used) return pop(g)
        springBack(g)
        return true
    }

    /**
     * The system back gesture began (predictive back; [fromLeftEdge] is the edge swiped from). True when
     * the gesture will drag the top page, which then follows [backProgressed] until [back] (let go) or
     * [backCancelled]. False when the back is for the page's sheet or the page is a root: the back then
     * arrives as a plain [back].
     */
    fun backStarted(fromLeftEdge: Boolean): Boolean {
        settle()
        val stack = stacks[selected] ?: return false
        if (stack.size <= 1 || stack.last().backStaysOnPage) return false
        val below = stack[stack.size - 2]
        below.view.visibility = VISIBLE
        requestLayout()
        gesture = MVPushMotion.Gesture(stack.last().view, below.view, fromLeftEdge)
        return true
    }

    /** The gesture's progress, 0 (at rest) to 1 (as far as it goes). */
    fun backProgressed(progress: Float) { gesture?.progress(progress) }

    /** The gesture was let go short of a back: the page springs back over the one below. */
    fun backCancelled() {
        val g = gesture ?: return
        gesture = null
        springBack(g)
    }

    private fun springBack(g: MVPushMotion.Gesture) {
        val stack = stacks[selected]
        val below = stack?.getOrNull(stack.size - 2)
        leaving = g
        g.cancel {
            if (leaving === g) leaving = null
            if (below != null && stack.lastOrNull() !== below) below.view.visibility = GONE
        }
    }

    private fun dropGesture() {
        val g = gesture ?: return
        gesture = null
        g.abandon()
        val stack = stacks[selected] ?: return
        stack.getOrNull(stack.size - 2)?.view?.visibility = GONE
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec); val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        val bar = tabBar
        val onRoot = depth <= 1
        bar?.visibility = if (onRoot) VISIBLE else GONE
        if (onRoot && bar != null) {
            bar.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.AT_MOST))
            lastBarH = bar.measuredHeight
        }
        val childW = MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
        val childH = MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
        for ((_, stack) in stacks) for ((i, p) in stack.withIndex()) {
            if (p.view.visibility == GONE) continue
            val root = i == 0
            p.setInsets(sysTop, if (root) maxOf(sysBottom, lastBarH) else sysBottom)
            p.view.measure(childW, childH)
        }
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l; val h = b - t
        for ((_, stack) in stacks) for (p in stack) {
            if (p.view.visibility != GONE) p.view.layout(0, 0, w, h)
        }
        tabBar?.let { if (it.visibility != GONE) it.layout(0, h - it.measuredHeight, w, h) }
    }
}

/**
 * A native Android bottom-sheet dialog hosting any [MVPageSource]: optional host title/subtitle,
 * a scrolling body ([MVFragmentView]), and an optional pinned footer (`screen.foot`), plus any nested
 * dialogs or sheets via [MVPresented].
 */
class MVSheetDialog(
    private val context: Context,
    private val theme: MVTheme,
    private val source: MVPageSource,
    private val title: MatchText? = null,
    private val subtitle: MatchText? = null,
    private val dropHeader: Boolean = false,
    private val spacingDp: Float = 14f,
    private val canDismiss: () -> Boolean = { true },
    private val onPrepareWindow: (android.view.Window) -> Unit = {},
    private val onDismiss: () -> Unit = {},
) {
    private val onTap: (String, String) -> Unit = { a, x -> source.tap(a, x) }
    private val slot: (MatchSlot, View?) -> View? = { s, old -> source.slot(s, old) }
    private var currentScreen: MatchScreen? = null
    private val headFrag = MVFragmentView(context, theme).apply {
        spacing = 4f
        val pad = MV.dp(18f).toInt()
        setPadding(pad, pad, pad, MV.dp(6f).toInt())
        visibility = View.GONE
    }
    private val bodyFrag = MVFragmentView(context, theme).apply {
        spacing = spacingDp
        this.onTap = this@MVSheetDialog.onTap
        this.slot = this@MVSheetDialog.slot
    }
    private val footFrag = MVFragmentView(context, theme).apply {
        spacing = 8f
        this.onTap = this@MVSheetDialog.onTap
        this.slot = this@MVSheetDialog.slot
    }
    private val scroll = ScrollView(context).apply {
        isVerticalScrollBarEnabled = false
        addView(bodyFrag, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    private val presented = MVPresented(context)
    private val panelBackground = GradientDrawable()
    private var maxFrac = 0.92
    private var dialog: Dialog? = null
    private var closed = false
    private var started = false

    private val sheetView = object : ViewGroup(context) {
        init {
            addView(headFrag)
            addView(scroll)
            addView(footFrag)
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val w = MeasureSpec.getSize(widthMeasureSpec)
            val screenH = context.resources.displayMetrics.heightPixels
            val specMax = if (MeasureSpec.getMode(heightMeasureSpec) != MeasureSpec.UNSPECIFIED) MeasureSpec.getSize(heightMeasureSpec) else screenH
            val maxH = minOf((screenH * maxFrac).toInt(), specMax)
            val exactW = MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
            val any = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            if (headFrag.visibility == VISIBLE) headFrag.measure(exactW, any)
            if (footFrag.visibility == VISIBLE) footFrag.measure(exactW, any)
            val headH = if (headFrag.visibility == VISIBLE) headFrag.measuredHeight else 0
            val footH = if (footFrag.visibility == VISIBLE) footFrag.measuredHeight else 0
            val avail = (maxH - headH - footH - paddingBottom).coerceAtLeast(0)
            scroll.measure(exactW, MeasureSpec.makeMeasureSpec(avail, MeasureSpec.AT_MOST))
            setMeasuredDimension(w, (headH + scroll.measuredHeight + footH + paddingBottom).coerceAtMost(maxH))
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val w = r - l
            var y = 0
            if (headFrag.visibility == VISIBLE) { headFrag.layout(0, y, w, y + headFrag.measuredHeight); y += headFrag.measuredHeight }
            scroll.layout(0, y, w, y + scroll.measuredHeight); y += scroll.measuredHeight
            if (footFrag.visibility == VISIBLE) footFrag.layout(0, y, w, y + footFrag.measuredHeight)
        }
    }

    fun show() {
        if (dialog != null || closed) return
        val surface = theme.surfaces["sheet"] ?: theme.surfaces["raised"] ?: android.graphics.Color.WHITE
        val bg = panelBackground.apply {
            val r = MV.dp(24f)
            setColor(surface)
            cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
        }
        sheetView.background = bg
        sheetView.clipToOutline = true
        val d = object : Dialog(context, android.R.style.Theme_Translucent_NoTitleBar) {
            override fun cancel() {
                if (!canDismiss()) return
                val back = currentScreen?.backAction
                if (back != null) source.tap(back, "") else super.cancel()
            }
        }
        d.window?.let(onPrepareWindow)
        d.setSheetContent(sheetView, surface)
        d.setOnDismissListener { finish() }
        dialog = d
        started = true
        source.start { apply(it) }
        d.show()
    }

    fun dismiss() {
        dialog?.dismiss() ?: finish()
    }

    private fun apply(s: MatchScreen) {
        currentScreen = s
        val vecs = s.vecs ?: emptyMap()
        val pad = if (s.bleed == true) 0 else MV.dp(18f).toInt()
        val headTitle = title ?: s.title
        val headNodes = listOfNotNull(
            headTitle?.let { MatchNode(MatchNodeKind.Text(it.copy(style = it.style ?: "title"))) },
            subtitle?.let { MatchNode(MatchNodeKind.Text(it.copy(style = it.style ?: "body")), tone = "dim") },
        )
        headFrag.visibility = if (headNodes.isNotEmpty()) View.VISIBLE else View.GONE
        headFrag.set(headNodes, vecs)
        val rawBody = if (dropHeader && s.body.isNotEmpty()) s.body.drop(1) else s.body
        val nodes = listOfNotNull(s.lead) + s.peek + rawBody
        val hasFoot = s.foot.isNotEmpty()
        bodyFrag.setPadding(pad, if (headNodes.isNotEmpty()) MV.dp(8f).toInt() else pad, pad, if (hasFoot) MV.dp(8f).toInt() else pad)
        bodyFrag.set(nodes, vecs)
        footFrag.visibility = if (hasFoot) View.VISIBLE else View.GONE
        footFrag.setPadding(pad, MV.dp(8f).toInt(), pad, pad)
        footFrag.set(s.foot, vecs)
        maxFrac = s.sheet?.detents?.maxOfOrNull {
            when (it) {
                is match.MatchSheetDetent.Fraction -> it.v.coerceIn(0.15, 1.0)
                match.MatchSheetDetent.Medium -> 0.5
                match.MatchSheetDetent.Large -> 0.92
            }
        } ?: 0.92
        s.bg?.let { MV.color(theme, it) }?.let { c ->
            panelBackground.setColor(c)
        }
        presented.sync(s, theme, onTap, slot)
        sheetView.requestLayout()
    }

    private fun finish() {
        if (closed) return
        closed = true
        dialog = null
        presented.dismissAll()
        if (started) source.stop()
        onDismiss()
    }
}
