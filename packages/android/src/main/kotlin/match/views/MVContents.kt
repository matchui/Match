package match.views

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Path
import android.text.Layout
import android.util.Log
import android.view.View
import android.view.ViewGroup
import match.MatchNode
import match.MatchNodeKind
import match.MatchVerbs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// Per-kind content: vstack/zstack/spacer/row/text/button/toggle/icon/avatar.
// Port of MUContents.swift. TODO(port): flow/grid/lists/chart/rich text/menus/hold/disclosure.

fun makeContent(kind: MVKind, host: MVNodeView): MVContent = when (kind) {
    MVKind.WindowList -> MVWindowList(host)
    MVKind.SVList -> MVScrollListContent(host)
    MVKind.VStack, MVKind.VList, MVKind.Sticky, MVKind.Table, MVKind.Disclosure -> MVStackContent(host, MVStackContent.Mode.V)
    MVKind.ZStack -> MVStackContent(host, MVStackContent.Mode.Z)
    MVKind.Row -> MVRowContent(host)
    MVKind.Flow -> MVFlowContent(host)
    MVKind.HList -> MVHListContent(host)
    MVKind.Grid -> MVGridContent(host)
    MVKind.Chart -> MVChartContent(host)
    MVKind.Canvas -> MVCanvasContent(host)
    MVKind.Text, MVKind.RichText -> MVTextContent(host)
    MVKind.Icon -> MVIconContent(host)
    MVKind.Vector -> MVVectorContent(host)
    MVKind.Input -> MVInputContent(host)
    MVKind.UrlImage -> MVUrlImageContent(host)
    MVKind.Avatar -> MVAvatarContent(host)
    MVKind.Button, MVKind.HoldButton -> MVButtonContent(host)
    MVKind.Toggle -> MVToggleContent(host)
    MVKind.Spacer -> MVContent(host)
    MVKind.Slot, MVKind.Map, MVKind.Camera -> MVSlotContent(host)
    else -> MVPlaceholderContent(host, kind)
}

private val loggedKinds = HashSet<MVKind>()

class MVPlaceholderContent(host: MVNodeView, private val kind: MVKind) : MVContent(host) {
    init {
        if (loggedKinds.add(kind) && android.util.Log.isLoggable("MatchViews", Log.DEBUG)) Log.d("MatchViews", "placeholder for $kind")
    }
    override fun measure(p: MVProposal): Pair<Float, Float> {
        val w = host.node.w?.let { MV.dp(it.toFloat()) } ?: 0f
        val h = host.node.h?.let { MV.dp(it.toFloat()) } ?: 0f
        return w to h
    }
}

// MARK: - Stack

class MVStackContent(host: MVNodeView, private val mode: Mode) : MVContent(host) {
    enum class Mode { V, Z }
    private var gap = 0f
    private var alignX = 0f
    private var zAlign = 0f to 0.5f

    override fun configure(node: MatchNode) {
        var nodes: List<MatchNode> = emptyList()
        var fill = true
        val k = node.kind
        if (k is MatchNodeKind.Stack) {
            nodes = k.v.children ?: emptyList()
            gap = MV.dp((k.v.gap ?: 0).toFloat())
            zAlign = MV.boxAlign(k.v.align)
            alignX = if (k.v.align == "center") 0.5f else if (k.v.align == "trailing") 1f else 0f
            fill = k.v.align == null
        } else if (k is MatchNodeKind.ListNode) {
            nodes = k.v.children ?: emptyList()
            gap = MV.dp((k.v.gap ?: 10).toFloat())
        }
        host.setKids(nodes, childEnv(), fill, zAlign)
    }

    override val chrome: MVChromeDefaults get() = MVChromeDefaults().also { it.alignX = zAlign.first; it.alignY = zAlign.second }
    override val heightDependent: Boolean get() = greedyH
    override val greedyW: Boolean get() = kids.any { (it.greedyW && !it.isSpacer) || (mode == Mode.Z && it.placeAlign != null) }
    override val greedyH: Boolean get() =
        if (mode == Mode.Z) kids.any { (it.greedyH && !it.isSpacer) || it.placeAlign != null }
        else kids.any { it.isSpacer || it.greedyH }

    override fun firstBaseline(): Float? {
        if (mode == Mode.Z) return null
        val k = kids.firstOrNull() ?: return null
        return k.firstBaseline(k.measureNode(MVProposal(null)))
    }

    private fun column(p: MVProposal): Pair<Array<Pair<Float, Float>>, Pair<Float, Float>> {
        val sizes = Array(kids.size) { 0f to 0f }
        var fixed = 0f; var mw = 0f
        val greedy = ArrayList<Int>()
        for ((i, k) in kids.withIndex()) {
            if (k.isSpacer) { greedy.add(i); continue }
            if (k.greedyH && p.h != null) { greedy.add(i); continue }
            val s = k.measureNode(MVProposal(p.w, null))
            sizes[i] = s
            fixed += s.second
            mw = max(mw, s.first)
        }
        val gaps = gap * max(0, kids.size - 1)
        var total = fixed + gaps
        val h = p.h
        if (h != null && greedy.isNotEmpty()) {
            val share = max(0f, h - fixed - gaps) / greedy.size
            for (i in greedy) {
                if (kids[i].isSpacer) sizes[i] = 0f to share
                else {
                    var s = kids[i].measureNode(MVProposal(p.w, share))
                    s = s.first to share
                    sizes[i] = s
                    mw = max(mw, s.first)
                }
            }
            total = max(total, h)
        }
        return sizes to (mw to total)
    }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        if (mode == Mode.Z) {
            var h = 0f; var mw = 0f; var placed = false
            for (k in kids) {
                if (k.isSpacer) continue
                val s = k.measureNode(p)
                h = max(h, s.second); mw = max(mw, s.first)
                if (k.placeAlign != null) placed = true
            }
            if (placed) { p.w?.let { mw = it }; p.h?.let { h = it } }
            return mw to h
        }
        return column(p).second
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        if (mode == Mode.Z) {
            zLayout(x, y, w, h)
            return
        }
        val c = column(MVProposal(innerW, innerH))
        val stretch = kids.any { it.isSpacer || it.greedyH } && innerH > h - 0.5f
        var cy = if (stretch) padTopOf() else y
        for ((i, k) in kids.withIndex()) {
            val s = c.first[i]
            k.place(x + (w - s.first) * alignX, cy, s.first, s.second)
            cy += s.second + gap
        }
    }
    private fun padTopOf() = 0f // stacking starts at the content rect's top; inner offset applied by caller frame
    private fun zLayout(x: Float, y: Float, w: Float, h: Float) {
        for (k in kids) {
            val s = k.measureNode(MVProposal(w, h))
            val pa = k.placeAlign
            if (pa != null) k.place(x + (w - s.first) * pa.first, y + (h - s.second) * pa.second, s.first, s.second)
            else k.place(x + (w - s.first) * zAlign.first, y + (h - s.second) * zAlign.second, s.first, s.second)
        }
    }
}

// MARK: - Row


open class MVRowContent(host: MVNodeView) : MVContent(host) {
    var gap = 0f
    var justify: String? = null
    var valign: String? = null
    var fit: String? = null

    private fun stacks(w: Float?): Boolean {
        if (fit != "stack" || w == null || kids.size <= 1) return false
        var total = gap * max(0, kids.size - 1)
        for (k in kids) {
            if (k.isSpacer) continue
            val ideal = k.measureNode(MVProposal(null)).first
            total += if ((k.node.flex ?: 0) > 0) min(ideal, w / 4) else ideal
        }
        return total > w + 0.5f
    }

    // Compose's isGlassToolbar: a row of glass leaves led by a glass-prominent one is drawn
    // as one floating capsule; the buttons inside drop their own surface (env.inToolbar).
    private var glassToolbar = false

    private fun detectGlassToolbar(children: List<MatchNode>): Boolean {
        val leaves = ArrayList<Pair<match.MatchButton, MatchNode>>()
        fun collect(n: MatchNode): Boolean {
            val k = n.kind
            return when (k) {
                is MatchNodeKind.Button -> { leaves.add(k.v to n); true }
                is MatchNodeKind.Row -> n.surface == null && n.bg == null && (k.v.children?.all(::collect) == true)
                is MatchNodeKind.Stack -> n.surface == null && n.bg == null && !k.v.children.isNullOrEmpty() && k.v.children!!.all(::collect)
                else -> false
            }
        }
        if (!children.all(::collect) || leaves.size < 2) return false
        fun glassy(p: Pair<match.MatchButton, MatchNode>) =
            p.first.style == "glass" || p.first.style == "glass-prominent" || p.second.surface == "glass" ||
                (!(p.first.items.isNullOrEmpty()) && p.first.menuStyle == "circle")
        return leaves.all(::glassy) && leaves.any { it.first.style == "glass-prominent" }
    }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Row) return
        fit = k.v.fit
        gap = MV.dp((k.v.gap ?: 0).toFloat())
        justify = k.v.justify
        valign = k.v.valign
        val children = k.v.children ?: emptyList()
        glassToolbar = !host.env.inToolbar && detectGlassToolbar(children)
        host.setKids(children, childEnv(inRow = true, inToolbar = glassToolbar))
    }

    override val chrome: MVChromeDefaults get() = MVChromeDefaults().also {
        it.alignX = if (justify == "center") 0.5f else if (justify == "end") 1f else 0f
        if (glassToolbar) {
            it.fill = ctx.theme.surfaces["raised"]
            it.radius = 999f
            it.padH = 6f; it.padV = 6f
            it.elevationDp = 3f
            it.marginH = 6f; it.marginT = 6f; it.marginB = 10f
        }
    }

    private val spacedJustify: Boolean get() = justify == "between" || justify == "around" || justify == "center" || justify == "end"
    override val greedyW: Boolean get() = spacedJustify || kids.any { it.greedyW }
    override val greedyH: Boolean get() = kids.any { it.greedyH && !it.isSpacer }

    private val hasSpacer: Boolean get() = kids.any { it.isSpacer }

    private val gapCount: Int get() {
        val n = kids.size
        return when (justify) {
            "between" -> max(0, 2 * (n - 1))
            "around" -> 2 * n
            "center" -> n + 1
            "end" -> n
            else -> if (hasSpacer) max(0, n - 1 - kids.count { it.isSpacer }) else max(0, n - 1)
        }
    }

    private fun rowGap(w: Float?, nonSpacerIdealSum: Float): Float {
        if (justify != null || w == null || !hasSpacer || gapCount <= 0) return gap
        return min(gap, max(0f, (w - nonSpacerIdealSum) / gapCount))
    }

    fun sizes(p: MVProposal): Pair<Array<Pair<Float, Float>>, Float> {
        val n = kids.size
        val w = p.w ?: return Array(n) { if (kids[it].isSpacer) 0f to 0f else kids[it].measureNode(MVProposal(null, p.h)) } to gap
        val out = Array(n) { 0f to 0f }
        class O(val i: Int, val ideal: Pair<Float, Float>?, val pr: Double)
        val order = ArrayList<O>()
        var nonSpacerIdealSum = 0f
        for ((i, k) in kids.withIndex()) {
            if (k.isSpacer) continue
            val ideal = if (k.greedyW) null else k.measureNode(MVProposal(null, p.h))
            if (ideal != null) nonSpacerIdealSum += ideal.first
            order.add(O(i, ideal, k.priority))
        }
        val effectiveGap = rowGap(w, nonSpacerIdealSum)
        var remaining = w - effectiveGap * gapCount
        val flexCount = order.count { (kids[it.i].node.flex ?: 0) > 0 }
        var left = order.size - flexCount
        if (order.size > 1) order.sortWith { a, b ->
            val fa = (kids[a.i].node.flex ?: 0) > 0; val fb = (kids[b.i].node.flex ?: 0) > 0
            if (fa != fb) (if (fa) 1 else -1)
            else if (a.pr != b.pr) (if (a.pr > b.pr) -1 else 1)
            else when {
                a.ideal == null && b.ideal == null -> a.i - b.i
                a.ideal == null -> 1
                b.ideal == null -> -1
                else -> if (a.ideal.first == b.ideal.first) a.i - b.i else if (a.ideal.first < b.ideal.first) -1 else 1
            }
        }
        var fillTargets: HashMap<Int, Float>? = null
        var fillChecked = false
        for ((idx, o) in order.withIndex()) {
            if (left == 0) left = flexCount
            val isNonFlexGreedy = o.ideal == null && (kids[o.i].node.flex ?: 0) == 0
            if (isNonFlexGreedy && !fillChecked && left >= 2) {
                fillChecked = true
                val group = order.subList(idx, idx + left)
                if (group.all { kids[it.i].node.fill == true && (kids[it.i].node.flex ?: 0) == 0 }) {
                    val nats = group.map { kids[it.i].measureNode(MVProposal(null, p.h)).first }
                    val equal = max(0f, remaining) / group.size
                    val sumNat = nats.sum()
                    if (nats.any { it > equal + 0.5f } && sumNat <= remaining + 0.5f) {
                        val extra = max(0f, remaining - sumNat) / group.size
                        fillTargets = HashMap<Int, Float>(group.size).also { m ->
                            group.forEachIndexed { gi, item -> m[item.i] = nats[gi] + extra }
                        }
                    }
                }
            }
            val share = fillTargets?.get(o.i) ?: (max(0f, remaining) / max(left, 1))
            val s = if (o.ideal != null && o.ideal.first <= share) o.ideal else kids[o.i].measureNode(MVProposal(share, p.h))
            out[o.i] = s
            remaining -= s.first
            left -= 1
        }
        return out to effectiveGap
    }

    override fun firstBaseline(): Float? {
        var best: Float? = null
        for (k in kids) {
            if (k.isSpacer) continue
            val s = k.measureNode(MVProposal(null))
            best = max(best ?: 0f, k.firstBaseline(s))
        }
        return best
    }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val w = p.w
        if (stacks(w) && w != null) {
            var h = 0f; var widest = 0f; var count = 0
            for (k in kids) {
                if (k.isSpacer) continue
                val s = k.measureNode(MVProposal(w))
                h += s.second; widest = max(widest, s.first); count++
            }
            return (if (greedyW) w else widest) to (h + gap * max(0, count - 1))
        }
        val (ss, effectiveGap) = sizes(p)
        var total = effectiveGap * gapCount; var h = 0f
        for (s in ss) { total += s.first; h = max(h, s.second) }
        if (w != null && greedyW) return w to h
        return total to h
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        if (stacks(w)) {
            var cy = y
            for (k in kids) {
                if (k.isSpacer) { k.place(x, cy, 0f, 0f); continue }
                val s = k.measureNode(MVProposal(w))
                k.place(x, cy, if (k.greedyW) w else s.first, s.second)
                cy += s.second + gap
            }
            return
        }
        val (ss, effectiveGap) = sizes(MVProposal(w, innerH))
        val explicitSpacer = justify == null && hasSpacer
        var used = effectiveGap * gapCount
        var spacers = 0
        for ((i, k) in kids.withIndex()) { used += ss[i].first; if (k.isSpacer) spacers++ }
        val n = kids.size
        when (justify) {
            "between" -> spacers += max(0, n - 1)
            "around" -> spacers += n + 1
            "center" -> spacers += 2
            "end" -> spacers += 1
        }
        val spacerW = if (spacers > 0) max(0f, w - used) / spacers else 0f
        // Baseline rows align the kids' first baselines on the largest one (MUNodeView.firstBaseline).
        var maxBaseline = 0f
        if (valign == "baseline") for ((i, k) in kids.withIndex()) {
            if (!k.isSpacer) maxBaseline = max(maxBaseline, k.firstBaseline(ss[i]))
        }
        var cx = x
        if (justify == "center" || justify == "end") cx += spacerW + effectiveGap
        for ((i, k) in kids.withIndex()) {
            if (justify == "between" && i > 0) cx += spacerW + effectiveGap
            if (justify == "around") cx += spacerW + effectiveGap
            var s = ss[i]
            if (k.isSpacer) {
                k.place(cx, y, spacerW, 0f)
                cx += spacerW + (if (explicitSpacer) 0f else effectiveGap)
                continue
            }
            if (k.greedyH || valign == "stretch") s = s.first to h
            val ky = when (valign) {
                "top", "stretch" -> y
                "bottom" -> y + h - s.second
                "baseline" -> y + maxBaseline - k.firstBaseline(s)
                else -> y + (h - s.second) / 2
            }
            k.place(cx, ky, s.first, s.second)
            val advanceGap = if (explicitSpacer) {
                if ((i + 1 until n).any { !kids[it].isSpacer }) effectiveGap else 0f
            } else effectiveGap
            cx += s.first + advanceGap
        }
    }
}


/** A button menu or a cm context menu: item labels in order with their icon (a lit item's check) and
 *  tone, disabled items greyed (compose's DropdownMenu items; iOS UIMenu). A list popup on the system's
 *  menu surface, never taller than the room between the system bars (an edge-to-edge window's
 *  PopupMenu would run under the status bar), scrolling when its items need more. */
fun showButtonMenu(anchor: View, items: List<match.MatchButton>, ctx: MVContext) {
    val c = anchor.context
    val size = MV.dp(24f).toInt()
    // The popup is drawn by the system in its own theme, not on the screen's surface: an untoned icon
    // takes the popup's text colour, not the screen's ink (light ink on a dark sheet).
    val a = c.obtainStyledAttributes(intArrayOf(android.R.attr.textColorPrimary))
    val menuInk = a.getColor(0, Color.BLACK)
    a.recycle()
    val indent = items.any { it.icon != null }
    val rows = items.map { item -> menuRow(c, item, ctx, menuInk, if (indent) size else 0) }
    val popup = android.widget.ListPopupWindow(c)
    popup.anchorView = anchor
    popup.isModal = true
    popup.setAdapter(object : android.widget.BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(position: Int) = items[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup?) = rows[position]
        override fun areAllItemsEnabled() = false
        override fun isEnabled(position: Int) = !(items[position].off ?: false)
    })
    popup.setOnItemClickListener { _, _, position, _ ->
        popup.dismiss()
        items[position].tap?.let { ctx.onTap(it.action, it.arg) }
    }
    val unbounded = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
    var w = 0; var h = 0
    for (r in rows) { r.measure(unbounded, unbounded); w = maxOf(w, r.measuredWidth); h += r.measuredHeight }
    val pad = MV.dp(8f).toInt()
    popup.setContentWidth(maxOf(w, MV.dp(112f).toInt()))
    // Room above and below the anchor inside the system bars (and a cutout).
    val wi = anchor.rootWindowInsets
    @Suppress("DEPRECATION")
    val bars: Pair<Int, Int> = when {
        wi == null -> 0 to 0
        android.os.Build.VERSION.SDK_INT >= 30 -> wi.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout()).let { it.top to it.bottom }
        else -> wi.systemWindowInsetTop to wi.systemWindowInsetBottom
    }
    val loc = IntArray(2).also { anchor.getLocationInWindow(it) }
    val screenH = anchor.rootView.height
    val above = loc[1] - bars.first - pad
    val below = screenH - bars.second - loc[1] - anchor.height - pad
    val content = h + 2 * pad
    if (content > below) popup.height = minOf(content, maxOf(above, below))
    popup.show()
}

private fun menuRow(c: android.content.Context, item: match.MatchButton, ctx: MVContext, menuInk: Int, size: Int): View {
    val on = !(item.off ?: false)
    val tone = MV.ink(ctx.theme, item.tone)?.takeIf { on }
    val label = item.label?.renderedString ?: ""
    return android.widget.TextView(c).apply {
        text = label
        setTextColor(tone ?: menuInk)
        textSize = 16f
        alpha = if (on) 1f else 0.38f
        minHeight = MV.dp(48f).toInt()
        gravity = android.view.Gravity.CENTER_VERTICAL
        val side = MV.dp(12f).toInt()
        setPaddingRelative(side, 0, MV.dp(16f).toInt(), 0)
        compoundDrawablePadding = side
        val icon = item.icon?.takeIf { size > 0 }?.let { ctx.theme.icon(it) }?.let { path ->
            android.graphics.drawable.ShapeDrawable(android.graphics.drawable.shapes.PathShape(path, 24f, 24f)).apply {
                intrinsicWidth = size; intrinsicHeight = size
                setBounds(0, 0, size, size)
                paint.color = tone ?: menuInk
            }
        }
        // Rows with no icon keep the label column of the rows that have one.
        val blank = android.graphics.drawable.ColorDrawable(Color.TRANSPARENT).apply { setBounds(0, 0, size, size) }
        setCompoundDrawablesRelative(icon ?: blank.takeIf { size > 0 }, null, null, null)
        layoutParams = android.widget.AbsListView.LayoutParams(-1, -2)
    }
}


// MARK: - Horizontal list / pager (port of MUHListContent; pager = itemWidth "p", one page per flick)

class MVHListContent(host: MVNodeView) : MVContent(host) {
    private val scroll = android.widget.HorizontalScrollView(host.context)
    // A plain container: FrameLayout.onLayout would re-place the engine-positioned kids at
    // their (never measured) android sizes, crushing them to 0x0 inside the rail.
    private val box = object : ViewGroup(host.context) {
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}
    }
    private var list: match.MatchList? = null
    private var gap = MV.dp(10f)
    private var peek = 0f
    private var index: Int? = null
    private var reported: Int? = null
    private var frames = ArrayList<FloatArray>() // x, w per kid
    private var laidOut = false
    private var settling = false

    override val kidsParent: ViewGroup get() = box
    override val greedyW: Boolean get() = true

    init {
        scroll.isHorizontalScrollBarEnabled = false
        scroll.clipToPadding = false
        scroll.clipChildren = false
        scroll.addView(box)
        host.addView(scroll)
        scroll.setOnTouchListener { _, ev ->
            if (ev.action == android.view.MotionEvent.ACTION_DOWN) {
                scroll.removeCallbacks(settleChecker)
                scroll.postDelayed(settleChecker, 80)
            }
            false
        }
    }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.ListNode) return
        val l = k.v
        val old = list
        list = l
        gap = MV.dp((l.gap ?: 10).toFloat())
        peek = MV.dp((l.peek ?: 0).toFloat())
        host.setKids(l.children ?: emptyList(), childEnv())
        if (l.index != old?.index && l.index != null && laidOut) {
            index = l.index
            scroll.post { scrollToIndex(l.index!!, true) }
        } else if (!laidOut) index = l.index
    }

    private fun itemWidth(w: Float?): Float? =
        if (list?.itemWidth == "p" && w != null) max(0f, w - peek * 2) else null

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val iw = itemWidth(p.w)
        var h = 0f; var total = 0f
        for (k in kids) {
            val s = k.measureNode(MVProposal(iw, null))
            h = max(h, s.second)
            total += (iw ?: s.first) + gap
        }
        return (p.w ?: max(0f, total - gap + peek * 2)) to h
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        val iw = itemWidth(w)
        var cx = peek
        frames.clear()
        var maxH = 0f
        val sizes = kids.map { k ->
            var s = k.measureNode(MVProposal(iw, null))
            if (iw != null) s = iw to s.second
            s
        }
        for (s in sizes) maxH = max(maxH, s.second)
        for ((i, k) in kids.withIndex()) {
            frames.add(floatArrayOf(cx, sizes[i].first))
            cx += sizes[i].first + gap
        }
        val contentW = max(w, cx - gap + peek)
        scroll.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + max(maxH, h)).toInt())
        box.layout(0, 0, contentW.toInt(), maxH.toInt())
        for ((i, k) in kids.withIndex()) {
            val s = sizes[i]
            k.place(frames[i][0], 0f, s.first, s.second)
        }
        if (!laidOut) {
            laidOut = true
            val i = index
            if (i != null && i > 0) scroll.post { scrollToIndex(i, false) }
        }
    }

    private fun target(i: Int): Float {
        if (i !in frames.indices || frames.isEmpty()) return 0f
        val maxX = max(0f, (frames.last()[0] + frames.last()[1] + peek) - scroll.width)
        val x = if (list?.snap == "c") frames[i][0] + frames[i][1] / 2 - scroll.width / 2 else frames[i][0] - peek
        return min(max(0f, x), maxX)
    }

    private fun scrollToIndex(i: Int, animated: Boolean) {
        val t = target(i).toInt()
        if (animated) scroll.smoothScrollTo(t, 0) else scroll.scrollTo(t, 0)
        reported = i
    }

    private fun nearest(x: Float): Int {
        var best = 0; var dist = Float.MAX_VALUE
        for (i in frames.indices) {
            val d = kotlin.math.abs(target(i) - x)
            if (d < dist) { dist = d; best = i }
        }
        return best
    }

    // Snap + one-page-per-flick settle, and the settled-page report (never for programmatic moves).
    private val settleChecker = object : Runnable {
        var lastX = -1
        var userScrolled = false
        override fun run() {
            if (list?.snap == null && list?.itemWidth != "p") return
            val sx = scroll.scrollX.toFloat()
            if (sx == lastX.toFloat()) {
                // at rest: snap to the nearest item, one page per flick
                val i = nearest(sx)
                val t = target(i)
                if (kotlin.math.abs(t - sx) > 1f) {
                    scroll.smoothScrollTo(t.toInt(), 0)
                    scroll.postDelayed(this, 80)
                    return
                }
                report(i)
                return
            }
            lastX = sx.toInt()
            scroll.postDelayed(this, 80)
        }
    }

    private fun report(i: Int) {
        val action = list?.indexAction ?: return
        if (frames.isEmpty() || i == reported) return
        reported = i
        val controlled = list?.index
        if (controlled != null && i == controlled) return
        if (controlled == null && i == 0) return
        ctx.onTap(action, i.toString())
    }

}

// MARK: - Nested vertical scroll (port of MUScrollListContent): `<Scroll anchor scrollTo>`

class MVScrollListContent(host: MVNodeView) : MVContent(host) {
    private val scroll = object : android.widget.ScrollView(host.context) {
        // a feed inside a scrolling page takes the drag while it has somewhere to go
        override fun onInterceptTouchEvent(ev: android.view.MotionEvent): Boolean {
            if (ev.actionMasked == android.view.MotionEvent.ACTION_DOWN && box.height > height) parent?.requestDisallowInterceptTouchEvent(true)
            return super.onInterceptTouchEvent(ev)
        }
    }
    private val box = object : ViewGroup(host.context) {
        override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(View.MeasureSpec.getSize(w), contentH.toInt())
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}
    }
    private val frame = android.widget.FrameLayout(host.context)
    private val column = MVColumn(ctx, box)
    private var list: match.MatchList? = null
    private var contentH = 0f
    private var laidOut = false
    private var pending: String? = null

    override val greedyW: Boolean get() = true
    override val greedyH: Boolean get() = true
    override val heightDependent: Boolean get() = true

    init {
        scroll.isVerticalScrollBarEnabled = false
        box.clipChildren = false
        scroll.addView(box)
        // the views around it do not clip: the frame does
        frame.addView(scroll)
        host.addView(frame)
    }

    override fun configure(node: MatchNode) {
        val l = (node.kind as? MatchNodeKind.ListNode)?.v ?: return
        if (!l.scrollTo.isNullOrEmpty() && l.scrollTo != list?.scrollTo) pending = l.scrollTo
        list = l
        column.spacing = MV.dp((l.gap ?: 10).toFloat())
        column.set(l.children.orEmpty(), childEnv())
    }

    override fun traitsChanged() = column.refreshTraits()

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val w = p.w ?: MV.dp(320f)
        val h = p.h
        if (h != null) return w to h
        column.markDirty()
        return w to column.measureHeight(w)
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        val atBottom = scroll.scrollY >= contentH - scroll.height - MV.dp(4f)
        contentH = column.layout(innerW)
        // the specs are the same as last time: without this the views keep the height the rows had then, and the next
        // layout pass scrolls back to what fits in it
        box.forceLayout(); scroll.forceLayout(); frame.forceLayout()
        frame.measure(View.MeasureSpec.makeMeasureSpec(innerW.toInt(), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(innerH.toInt(), View.MeasureSpec.EXACTLY))
        frame.layout(x.toInt(), y.toInt(), (x + innerW).toInt(), (y + innerH).toInt())
        box.layout(0, 0, innerW.toInt(), contentH.toInt())
        val maxY = max(0f, contentH - innerH)
        val to = pending?.let(column::frameOf)
        if (to != null) {
            pending = null
            // as tall as its rows: it is the page that scrolls
            if (maxY < 1f) { inPage(to); laidOut = true; return }
            val at = min(maxY, max(0f, to.first + to.second - innerH)).toInt()
            if (laidOut) scroll.post { scroll.smoothScrollTo(0, at) } else scroll.scrollTo(0, at)
        } else if (list?.anchor == "bottom" && (!laidOut || atBottom)) scroll.scrollTo(0, maxY.toInt())
        laidOut = true
    }

    private fun inPage(row: Pair<Float, Float>) = scroll.post {
        var y = row.first
        var at: View = scroll
        while (true) {
            val up = at.parent as? View ?: return@post
            if (up is android.widget.ScrollView) { up.smoothScrollTo(0, max(0f, y + row.second - up.height / 2f).toInt()); return@post }
            y += at.y
            at = up
        }
    }
}

// MARK: - Grid (port of MUGridContent): cols / minItemW columns, equal cell widths, gap both ways

class MVGridContent(host: MVNodeView) : MVContent(host) {
    private var gap = MV.dp(10f)
    private var cols = 1
    private var minItemW: Float? = null

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.ListNode) return
        val l = k.v
        gap = MV.dp((l.gap ?: 10).toFloat())
        cols = l.cols?.firstOrNull() ?: 1
        minItemW = l.minItemW?.let { if (it > 0) MV.dp(it.toFloat()) else null }
        host.setKids(l.children ?: emptyList(), childEnv(expand = true))
    }

    override val greedyW: Boolean get() = true

    private fun columns(w: Float): Pair<Int, Float> {
        var count = cols
        minItemW?.let { count = ((w + gap) / (it + gap)).toInt() }
        count = max(1, count)
        return count to (w - gap * (count - 1)) / count
    }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val width = p.w ?: MV.dp(320f)
        val (count, colW) = columns(width)
        var h = 0f
        var i = 0
        while (i < kids.size) {
            var rowH = 0f
            for (j in i until min(i + count, kids.size)) rowH = max(rowH, kids[j].measureNode(MVProposal(colW, null)).second)
            h += rowH + (if (i > 0) gap else 0f)
            i += count
        }
        return width to h
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        val (count, colW) = columns(innerW)
        var cy = y
        var i = 0
        while (i < kids.size) {
            val end = min(i + count, kids.size)
            val sizes = (i until end).map { kids[it].measureNode(MVProposal(colW, null)) }
            var rowH = 0f
            for (s in sizes) rowH = max(rowH, s.second)
            for (j in i until end) {
                val s = sizes[j - i]
                val kx = x + (j - i) * (colW + gap)
                kids[j].place(kx + (colW - s.first) / 2, cy, s.first, s.second)
            }
            cy += rowH + gap
            i = end
        }
    }
}

// MARK: - Flow (row fit:"wrap"): lines of children, gap both ways, justify per line; spacers never laid out.

class MVFlowContent(host: MVNodeView) : MVContent(host) {
    private var gap = MV.dp(4f)
    private var justify: String? = null
    private var valign: String? = null

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Row) return
        gap = MV.dp(max(4f, (k.v.gap ?: 0).toFloat()))
        justify = k.v.justify
        valign = k.v.valign
        host.setKids(k.v.children ?: emptyList(), childEnv())
    }

    private fun alignmentY(k: MVNodeView, size: Pair<Float, Float>) = when (valign) {
        "top" -> 0f
        "bottom" -> size.second
        "baseline" -> k.firstBaseline(size)
        else -> size.second / 2
    }

    override val greedyW: Boolean get() = true

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val maxW = p.w ?: Float.MAX_VALUE
        var x = 0f; var y = 0f; var above = 0f; var below = 0f; var used = 0f
        for (k in kids) {
            if (k.isSpacer) continue
            val s = k.measureNode(MVProposal(null))
            if (x > 0 && x + s.first > maxW + 0.5f) { x = 0f; y += above + below + gap; above = 0f; below = 0f }
            x += s.first + gap
            used = max(used, x - gap)
            val a = alignmentY(k, s)
            above = max(above, a)
            below = max(below, s.second - a)
        }
        return (p.w ?: used) to (y + above + below)
    }

    private class Item(val view: MVNodeView, val size: Pair<Float, Float>, val alignmentY: Float)

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        val lines = ArrayList<ArrayList<Item>>()
        var line = ArrayList<Item>()
        var lx = 0f
        for (k in kids) {
            if (k.isSpacer) continue
            val s = k.measureNode(MVProposal(null))
            if (lx > 0 && x + lx + s.first > x + innerW + 0.5f) { lines.add(line); line = ArrayList(); lx = 0f }
            line.add(Item(k, s, alignmentY(k, s)))
            lx += s.first + gap
        }
        if (line.isNotEmpty()) lines.add(line)
        val share = if (justify == "center") 0.5f else if (justify == "end") 1f else 0f
        var cy = y
        for (l in lines) {
            var lineW = gap * (l.size - 1)
            var above = 0f
            var below = 0f
            for (t in l) {
                lineW += t.size.first
                above = max(above, t.alignmentY)
                below = max(below, t.size.second - t.alignmentY)
            }
            var kx = x + max(0f, innerW - lineW) * share
            for (t in l) {
                t.view.place(kx, cy + above - t.alignmentY, t.size.first, t.size.second)
                kx += t.size.first + gap
            }
            cy += above + below + gap
        }
    }
}

// MARK: - Text: a custom view drawing a cached BoringLayout/StaticLayout

class MVTextView(host: MVNodeView) : View(host.context) {
    var text = ""
    var layout: Layout? = null
    val paint = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG)

    /** Words that are a link: where they are in the text and what a tap on them does. */
    class Link(val start: Int, val end: Int, val words: String, val tap: () -> Unit)
    var links: List<Link> = emptyList()
    private var pressed: Link? = null

    private fun linkAt(x: Float, y: Float): Link? {
        val l = layout ?: return null
        if (links.isEmpty() || y < 0 || y > l.height) return null
        val line = l.getLineForVertical(y.toInt())
        if (x < l.getLineLeft(line) || x > l.getLineRight(line)) return null
        val at = l.getOffsetForHorizontal(line, x)
        return links.firstOrNull { at >= it.start && at <= it.end }
    }

    // Only a touch on a link is taken; any other goes to what the text is in.
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: android.view.MotionEvent): Boolean {
        when (e.actionMasked) {
            android.view.MotionEvent.ACTION_DOWN -> pressed = linkAt(e.x, e.y)
            android.view.MotionEvent.ACTION_UP -> { val on = pressed; pressed = null; if (on != null && linkAt(e.x, e.y) === on) { on.tap(); return true } }
            android.view.MotionEvent.ACTION_CANCEL -> pressed = null
        }
        return pressed != null || super.onTouchEvent(e)
    }

    // TalkBack offers each link as an action of the text.
    override fun onInitializeAccessibilityNodeInfo(info: android.view.accessibility.AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        links.forEachIndexed { n, link -> info.addAction(android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(LINK_ACTION + n, link.words)) }
    }

    override fun performAccessibilityAction(action: Int, args: android.os.Bundle?): Boolean {
        val link = links.getOrNull(action - LINK_ACTION) ?: return super.performAccessibilityAction(action, args)
        link.tap()
        return true
    }

    private companion object { const val LINK_ACTION = 0x02000000 }

    override fun onDraw(canvas: Canvas) {
        val l = layout ?: return
        canvas.save()
        l.draw(canvas)
        canvas.restore()
    }
}

/** A run's own size and font, over the text's base paint. */
class MVFontSpan(private val sizePx: Float, private val face: android.graphics.Typeface) : android.text.style.MetricAffectingSpan() {
    override fun updateMeasureState(p: android.text.TextPaint) { p.textSize = sizePx; p.typeface = face }
    override fun updateDrawState(p: android.text.TextPaint) { p.textSize = sizePx; p.typeface = face }
}

class MVTextContent(host: MVNodeView) : MVContent(host) {
    private val view = MVTextView(host)
    private var string: CharSequence = ""
    private var spanKey = 0
    private var lines = 0
    private var fill = false
    private var alignX = 0f
    private var alignI = 0
    private var widthPx = 0

    init { host.addView(view) }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Text) return
        val t = k.v
        val tok = MV.token(ctx.theme, t.style)
        view.paint.textSize = MV.sp(t.size?.toFloat() ?: tok.size)
        view.paint.typeface = MV.typeface(if (t.weight != null) MV.weight(t.weight) else tok.weight, (t.mono == true) || tok.mono)
        view.paint.color = MV.textColor(ctx.theme, t, node.tone)
        view.paint.fontFeatureSettings = if (tok.tabular || t.mono == true) "tnum" else null
        view.paint.isUnderlineText = t.underline == true
        view.paint.isStrikeThruText = t.strike == true
        view.paint.letterSpacing = t.tracking?.let { (it / (t.size ?: tok.size.toDouble())).toFloat() } ?: 0f
        val spans = t.spans
        view.links = emptyList()
        if (spans.isNullOrEmpty()) { string = MV.cased(ctx.theme, t); spanKey = if (t.isPlainText) 0 else t.hashCode() or 1 }
        else {
            // Each run in its own style, size, weight and colour (compose's AnnotatedString of t.spans).
            val b = android.text.SpannableStringBuilder()
            var inks = 0 // the runs' resolved colours: one text under two themes is two layouts
            val links = ArrayList<MVTextView.Link>()
            for (sp in spans) {
                val start = b.length
                b.append(MV.cased(ctx.theme, sp))
                val st = MV.token(ctx.theme, sp.style ?: t.style)
                val upright = MV.typeface(sp.weight?.let(MV::weight) ?: st.weight, sp.mono == true || st.mono || sp.fontFamily == "mono")
                val face = if (sp.italic == true) android.graphics.Typeface.create(upright, if (upright.isBold) android.graphics.Typeface.BOLD_ITALIC else android.graphics.Typeface.ITALIC) else upright
                b.setSpan(MVFontSpan(MV.sp(sp.size?.toFloat() ?: st.size), face), start, b.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                val fg = MV.inkColor(ctx.theme, sp.color) ?: MV.ink(ctx.theme, sp.tone ?: node.tone) ?: MV.textColor(ctx.theme, sp.copy(tone = null), null)
                b.setSpan(android.text.style.ForegroundColorSpan(fg), start, b.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                inks = inks * 31 + fg
                MV.color(ctx.theme, sp.background)?.let { b.setSpan(android.text.style.BackgroundColorSpan(it), start, b.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
                if (sp.underline == true) b.setSpan(android.text.style.UnderlineSpan(), start, b.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (sp.strike == true) b.setSpan(android.text.style.StrikethroughSpan(), start, b.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sp.action?.let { action -> links += MVTextView.Link(start, b.length, b.substring(start)) { ctx.onTap(action, "") } }
            }
            view.links = links
            string = b
            spanKey = (t.hashCode() * 31 + inks) or 1
        }
        // Screen readers read the drawn text (compose's Text semantics); a11y labels on the node win.
        view.contentDescription = node.a11yLabel ?: string.toString()
        lines = t.maxLines ?: 0
        fill = t.align != null
        alignX = if (t.align == "center") 0.5f else if (t.align == "trailing") 1f else 0f
        alignI = if (t.align == "center") 1 else if (t.align == "trailing") 2 else 0
    }

    override val chrome: MVChromeDefaults get() = MVChromeDefaults().also { it.alignX = alignX }
    override val greedyW: Boolean get() = fill
    override fun firstBaseline(): Float? =
        if (spanKey != 0) MV.textLayout(string, view.paint, if (widthPx > 0) widthPx else 0, lines, alignI, spanKey).getLineBaseline(0).toFloat() else -view.paint.ascent()

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val ideal = MV.textSize(string, view.paint, 0, lines, alignI, spanKey)
        var w = ideal[0]; var h = ideal[1]
        val pw = p.w
        if (pw != null && ideal[0] > pw) {
            if (lines == 1) { w = pw } else {
                val wrapped = MV.textSize(string, view.paint, pw.toInt(), lines, alignI, spanKey)
                w = wrapped[0]; h = wrapped[1]
            }
        }
        if (fill && pw != null) w = pw
        // Whole-pixel ceiling: the layout pass draws at this width, so measure and draw can never disagree.
        return kotlin.math.ceil(w) to kotlin.math.ceil(h)
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        widthPx = max(1, kotlin.math.ceil(w).toInt())
        view.layout = MV.textLayout(string, view.paint, widthPx, lines, alignI, spanKey)
        view.layout(x.toInt(), y.toInt(), (x + widthPx).toInt(), (y + h).toInt())
    }
}


// MARK: - URL image: fit cover/contain/fit-width, ratio, fixed sizes, placeholder fill while loading

class MVUrlImageContent(host: MVNodeView) : MVContent(host) {
    private var loadGen = 0
    private val view = object : android.widget.ImageView(host.context), MVImageTarget {
        var gen = 0
        var onBitmap: (() -> Unit)? = null
        override fun setBitmap(b: android.graphics.Bitmap) {
            post {
                if (!isActive()) return@post
                setImageBitmap(b)
                onBitmap?.invoke()
            }
        }
        override fun setDrawable(d: android.graphics.drawable.Drawable) {
            post {
                if (!isActive()) return@post
                setImageDrawable(d)
                onBitmap?.invoke()
            }
        }
        override fun isActive() = gen == loadGen
    }
    private var fit = "cover"
    private var ratio: Double? = null
    private var fixedW: Float? = null
    private var fixedH: Float? = null
    private var cornerRadius = 0f
    private var intrinsic = 0f to 0f
    private var loaded = false

    init {
        view.scaleType = android.widget.ImageView.ScaleType.CENTER_CROP
        view.clipToOutline = true
        view.outlineProvider = object : android.view.ViewOutlineProvider() {
            override fun getOutline(v: View, outline: android.graphics.Outline) {
                val r = if (cornerRadius >= MV.dp(999f)) minOf(v.width, v.height) / 2f else cornerRadius
                if (r > 0f) outline.setRoundRect(0, 0, v.width, v.height, r)
                else outline.setRect(0, 0, v.width, v.height)
            }
        }
        host.addView(view)
        view.onBitmap = {
            loaded = true
            view.background = null
            val d = view.drawable
            if (d != null) intrinsic = d.intrinsicWidth.toFloat() to d.intrinsicHeight.toFloat()
            // Only a layout-affecting arrival re-lays out: a fixed height or ratio never changes.
            if (fixedH == null && ratio == null) host.invalidateUp()
            else host.invalidate()
        }
    }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Image) return
        val i = k.v
        fit = i.fit ?: "cover"
        ratio = i.ratio?.takeIf { it > 0.0 && i.h == null && i.size == null }
        fixedW = (i.w ?: i.size)?.let { MV.dp(it.toFloat()) }
        fixedH = (i.h ?: i.size)?.let { MV.dp(it.toFloat()) }
        cornerRadius = MV.dp((node.radius ?: i.radius ?: 0.0).toFloat())
        view.invalidateOutline()
        view.scaleType = when (fit) {
            "contain" -> android.widget.ImageView.ScaleType.FIT_CENTER
            "fit-width" -> android.widget.ImageView.ScaleType.CENTER_CROP // width constrained anyway; crop fills
            else -> android.widget.ImageView.ScaleType.CENTER_CROP
        }
        val url = i.url
        if (!url.isNullOrBlank()) {
            loadGen++
            view.gen = loadGen
            ctx.theme.imageLoader(url, view)
        }
    }

    override val ignoresSurface: Boolean get() = true

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val w = fixedW
        val h = fixedH
        if (w != null && h != null) return w to h
        val r = ratio
        val pw = w ?: p.w
        if (r != null && pw != null) return pw to pw / r.toFloat()
        // As MUURLImageContent: the picture's own aspect once it is in, else a 0.6 placeholder.
        val natural = if (loaded && intrinsic.first > 0 && intrinsic.second > 0) intrinsic.first / intrinsic.second else null
        if (h != null) return (pw ?: natural?.let { h * it } ?: h) to h
        val ww = pw ?: MV.dp(120f)
        if (natural != null) return ww to ww / natural
        return ww to (p.h ?: ww * 0.6f)
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
    }
}

// MARK: - Icon

class MVIconContent(host: MVNodeView) : MVContent(host) {
    private val path = Path()
    private val view = object : View(host.context) {
        var tint = Color.BLACK
        var rot = 0f
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(canvas: Canvas) {
            val s = minOf(width, height) / 24f
            canvas.save()
            canvas.translate(width / 2f, height / 2f)
            canvas.rotate(rot)
            canvas.scale(s, s)
            canvas.translate(-12f, -12f)
            paint.color = tint
            canvas.drawPath(path, paint)
            canvas.restore()
        }
    }
    private var size = 0f to 0f

    init { host.addView(view) }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Image) return
        val i = k.v
        val name = i.icon ?: i.sfSymbol ?: "question"
        val p = ctx.theme.icon(name)
        path.reset()
        // addPath keeps the outline but not the fill rule: an icon's cut-outs need it.
        if (p != null) { path.addPath(p); path.fillType = p.fillType }
        val side = MV.dp((i.size ?: 18).toFloat())
        size = side to side
        view.tint = MV.inkColor(ctx.theme, i.color) ?: MV.ink(ctx.theme, node.tone) ?: MV.tone(ctx.theme, "ink") ?: Color.BLACK
        view.rot = (i.rot ?: 0.0).toFloat()
        view.invalidate()
    }

    override fun measure(p: MVProposal) = size
    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
    }
}

// MARK: - Avatar

class MVAvatarContent(host: MVNodeView) : MVContent(host) {
    private val view = object : View(host.context) {
        var initials = ""
        var bg = Color.GRAY
        var ring = false
        var ringColor = Color.WHITE
        var side = 0f
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        val tp = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textAlign = android.graphics.Paint.Align.CENTER }
        override fun onDraw(canvas: Canvas) {
            paint.color = bg
            val r = minOf(width, height) / 2f
            canvas.drawCircle(width / 2f, height / 2f, r, paint)
            if (ring) {
                paint.style = android.graphics.Paint.Style.STROKE
                paint.strokeWidth = MV.dp(2f)
                paint.color = ringColor
                canvas.drawCircle(width / 2f, height / 2f, r - paint.strokeWidth / 2, paint)
                paint.style = android.graphics.Paint.Style.FILL
            }
            tp.textSize = MV.sp(side * 0.38f)
            tp.typeface = MV.typeface(700, false)
            val ty = height / 2f - (tp.descent() + tp.ascent()) / 2
            canvas.drawText(initials, width / 2f, ty, tp)
        }
    }
    private var side = MV.dp(44f)

    init { host.addView(view) }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Image) return
        val i = k.v
        side = MV.dp((i.size ?: 44).toFloat())
        view.side = (i.size ?: 44).toFloat()
        view.initials = i.initials ?: ""
        val palette = ctx.theme.avatarColors
        view.bg = if (palette.isEmpty()) Color.GRAY else palette[(((i.hue ?: 0).toInt() % palette.size) + palette.size) % palette.size]
        view.ring = i.ring == true
        view.ringColor = MV.tone(ctx.theme, "dotRing") ?: Color.WHITE
        view.invalidate()
    }

    override fun measure(p: MVProposal) = side to side
    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
    }
}

// MARK: - Button

class MVButtonContent(host: MVNodeView) : MVRowContent(host) {
    private var labelText = ""
    private var labelLines = 1
    private var labelPaint = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    private var iconPath: Path? = null
    private var iconTint = Color.WHITE
    private var iconSizePx = 0f
    private var trailPath: Path? = null
    private var trailSizePx = 0f
    private var innerGap = MV.dp(6f)
    private var defaults = MVChromeDefaults()
    private var look: MVButtonLook? = null
    private var busy = false
    private val labelView = object : View(host.context) {
        var layout: Layout? = null
        override fun onDraw(canvas: Canvas) { layout?.draw(canvas) }
    }
    private val iconView = object : View(host.context) {
        var path: Path? = null
        var tint = Color.WHITE
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(canvas: Canvas) {
            val p = path ?: return
            val s = minOf(width, height) / 24f
            canvas.save(); canvas.scale(s, s)
            paint.color = tint
            canvas.drawPath(p, paint)
            canvas.restore()
        }
    }
    private val trailView = object : View(host.context) {
        var path: Path? = null
        var tint = Color.WHITE
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(canvas: Canvas) {
            val p = path ?: return
            val s = minOf(width, height) / 24f
            canvas.save(); canvas.scale(s, s)
            paint.color = tint
            canvas.drawPath(p, paint)
            canvas.restore()
        }
    }
    private var hasLabel = false
    private var hasIcon = false
    private var hasTrail = false
    private var tap: match.MatchTap? = null

    init {
        host.setOnClickListener(null)
    }

    override val handlesTap: Boolean get() = true
    override val chrome: MVChromeDefaults get() = defaults
    override val greedyW: Boolean get() = if (kids.isEmpty()) false else super.greedyW
    override val greedyH: Boolean get() = false

    override val fillOverride: Boolean? get() {
        val l = look ?: return null
        val n = host.node
        n.fill?.let { return it }
        if ((n.flex ?: 0) > 0 && n.w == null) return true
        return !host.env.inRow && n.w == null && l.fillsWidth
    }

    private fun themedLook(b: match.MatchButton): MVButtonLook? {
        val looks = ctx.theme.buttonLooks
        if (looks.isEmpty()) return null
        if (!b.items.isNullOrEmpty()) {
            val key = "menu." + (b.menuStyle ?: "fill")
            return (if (b.compact == true) looks[key + ".compact"] else null) ?: looks[key] ?: looks[""]
        }
        val style = b.style ?: "primary"
        return (if (b.lit == true) looks["$style.lit"] else null) ?: looks[style] ?: looks[""]
    }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Button) return
        val b = k.v
        look = themedLook(b)
        // Same breakpoint as MatchEnv.xxxLarge. Fixed-height controls retain their single line.
        labelLines = if (node.h == null && host.resources.configuration.fontScale >= 1.29f) 0 else 1
        busy = b.busy == true
        val tone = b.tone ?: node.tone
        val pair = ctx.theme.fills[tone ?: ""] ?: ctx.theme.fills[""]
        val d = MVChromeDefaults()
        d.interactive = true
        val glassy = b.style == "glass" || node.surface == "glass" || look?.fill == "glass"
        val prominent = node.bg == null && (b.style == "primary" || b.style == "glass-prominent")
        val ignoredSurface = node.surface != null && node.surface in ctx.theme.buttonIgnoresSurfaces
        // Compose: a primary button is its tone whatever surface it carries.
        if (ignoredSurface || (prominent && node.surface != null)) d.surface = ""
        if (node.bg == null && (node.surface == null || d.surface == "")) {
            when {
                // In a floating toolbar a glass button is flat: a tonal pill when labelled, transparent for icons.
                glassy && host.env.inToolbar && !prominent -> {
                    val accent = pair?.first ?: ctx.theme.tint ?: Color.GRAY
                    val raised = ctx.theme.surfaces["raised"] ?: Color.DKGRAY
                    d.fill = if (b.label != null && b.style != "icon" && look?.hidesLabel != true) {
                        fun ch(x: Int, y: Int) = (x + (y - x) * 0.14f).toInt()
                        Color.argb(255, ch(Color.red(raised), Color.red(accent)), ch(Color.green(raised), Color.green(accent)), ch(Color.blue(raised), Color.blue(accent)))
                    } else Color.TRANSPARENT
                }
                prominent -> d.fill = pair?.first ?: ctx.theme.tint ?: Color.GRAY
                look?.fill == null -> if (look == null) d.fill = pair?.first ?: MV.tone(ctx.theme, tone) ?: Color.GRAY
                look?.fill == "pair" -> d.fill = pair?.first ?: ctx.theme.tint ?: Color.GRAY
                look?.fill == "glass" -> d.fill = ctx.theme.surfaces["raised"]?.let { Color.argb(240, Color.red(it), Color.green(it), Color.blue(it)) }
                look?.fill == "glass-pair" -> d.fill = pair?.first ?: ctx.theme.tint ?: Color.GRAY
                else -> d.fill = MV.color(ctx.theme, look?.fill)
            }
        }

        val fg = MV.color(ctx.theme, b.color) ?: run {
            // In a floating toolbar a glass button's words are the accent, not the pair ink (compose).
            if (glassy && host.env.inToolbar && !prominent) MV.ink(ctx.theme, tone) ?: pair?.first ?: ctx.theme.tint ?: Color.WHITE
            else if (look?.ink == "pair") pair?.second ?: Color.WHITE
            else {
                val fallback = look?.ink?.removePrefix("tone:") ?: "ink"
                MV.ink(ctx.theme, tone) ?: MV.color(ctx.theme, fallback) ?: Color.WHITE
            }
        }
        if (node.padX == null && node.pad == null) d.padH = look?.padH ?: 16f
        if (node.padY == null && node.pad == null) d.padV = look?.padV ?: 11f
        d.radius = look?.radius ?: 14f
        // The glass hairline is the toolbar's own; buttons in a toolbar drop theirs.
        if (!host.env.inToolbar && (node.border == null || node.border == "none") && look?.outline != null) d.outline = MV.color(ctx.theme, look?.outline)
        // Compose: a glass button (style or surface) keeps a hairline outline outside a toolbar, as iOS glass has its edge.
        if (!host.env.inToolbar && node.bg == null && (node.border == null || node.border == "none") && d.outline == null &&
            (b.style == "glass" || node.surface == "glass")) d.outline = MV.color(ctx.theme, "line")
        d.minW = node.w?.let { min(look?.minWidth ?: 0f, it.toFloat()) } ?: (look?.minWidth ?: 0f)
        d.minH = node.h?.let { min(look?.minHeight ?: 0f, it.toFloat()) } ?: (look?.minHeight ?: 0f)
        val touch = look?.touchMin ?: 0f
        if (touch > 0 && node.w == null && node.h == null) {
            // The tap box grows to touchMin around the drawn button (margins sit outside the chrome).
            d.marginT = max(0f, (touch - d.minH) / 2); d.marginB = d.marginT
            if (look?.hidesLabel == true) d.marginH = max(0f, (touch - max(d.minW, 2 * (look?.padH ?: 0f) + (look?.iconSize ?: 0f))) / 2)
        }
        defaults = d

        val kidNodes = b.children
        if (!kidNodes.isNullOrEmpty()) {
            gap = MV.dp(6f); justify = null; valign = null
            hasLabel = false; hasIcon = false; hasTrail = false
            host.setKids(kidNodes, childEnv(inRow = true))
        } else {
            host.setKids(emptyList(), childEnv())
            innerGap = MV.dp(look?.gap ?: 6f)
            labelText = if (look?.hidesLabel == true) "" else (b.label?.renderedString ?: "")
            labelPaint.textSize = MV.sp(look?.labelSize ?: 15f)
            labelPaint.typeface = MV.typeface(MV.weight(look?.labelWeight ?: "semibold"), false)
            labelPaint.color = fg
            hasLabel = labelText.isNotEmpty()
            val iconName = if (busy) null else (b.icon ?: look?.fallbackIcon)
            iconPath = iconName?.let { ctx.theme.icon(it) }
            iconTint = fg
            iconSizePx = if (iconPath != null) MV.dp(look?.iconSize ?: 15f) * ctx.theme.symbolScale else 0f
            hasIcon = iconPath != null
            trailPath = (b.trailingIcon ?: look?.trailIcon)?.let { ctx.theme.icon(it) }
            trailSizePx = if (trailPath != null) MV.dp(look?.trailSize ?: 14f) * ctx.theme.symbolScale else 0f
            hasTrail = trailPath != null
        }
        tap = b.tap ?: node.tap
        val menuItems = b.items
        host.isClickable = node.hitTest != false && node.disabled != true && !(b.off ?: false)
        host.alpha = ((node.opacity ?: 1.0) * (if (node.hidden == true) 0.0 else 1.0)).toFloat() * (if ((b.off ?: false) || node.disabled == true) ctx.theme.disabledButtonAlpha else 1f)
        val holdMs = b.holdMs ?: 0.0
        if (holdMs > 0 && tap != null) {
            // Hold to confirm: the tap fires once the press has lasted holdMs; letting go first cancels.
            host.setOnClickListener(null)
            val fire = Runnable { host.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS); ctx.tap(tap) }
            host.setOnTouchListener { v, e ->
                when (e.actionMasked) {
                    android.view.MotionEvent.ACTION_DOWN -> { v.isPressed = true; v.postDelayed(fire, holdMs.toLong()) }
                    android.view.MotionEvent.ACTION_UP, android.view.MotionEvent.ACTION_CANCEL -> { v.isPressed = false; v.removeCallbacks(fire) }
                }
                true
            }
        } else if (!menuItems.isNullOrEmpty()) {
            host.setOnTouchListener(null)
            val items = menuItems
            host.setOnClickListener { anchor -> showButtonMenu(anchor, items, ctx) }
        } else if (b.href != null || b.share != null) {
            // A link or a share button: performed by the app's verbs (as MatchUIKit does), not the screen.
            host.setOnTouchListener(null)
            val href = b.href
            val shr = b.share
            host.setOnClickListener { v ->
                if (href != null) MatchVerbs.call(v.context, "link.open", mapOf("url" to href))
                else if (shr != null) MatchVerbs.call(v.context, "share.sheet", mapOf("text" to shr.text.orEmpty(), "url" to shr.url.orEmpty()))
            }
        } else { host.setOnTouchListener(null); host.setOnClickListener { ctx.tap(tap) } }
        // attach/detach part views
        syncParts()
    }

    private fun syncParts() {
        fun sync(v: View, want: Boolean) {
            if (want && v.parent == null) host.addView(v)
            if (!want && v.parent != null) host.removeView(v)
        }
        sync(labelView, hasLabel)
        sync(iconView, hasIcon)
        sync(trailView, hasTrail)
        if (hasIcon) { iconView.path = iconPath; iconView.tint = iconTint }
        if (hasTrail) { trailView.path = trailPath; trailView.tint = iconTint }
    }

    private fun labelSize(w: Float?): Pair<Float, Float> {
        if (!hasLabel) return 0f to 0f
        val fixed = (if (hasIcon) iconSizePx else 0f) + (if (hasTrail) trailSizePx else 0f)
        var count = 0
        if (hasIcon) count++
        if (hasTrail) count++
        if (hasLabel) count++
        val gaps = innerGap * max(0, count - 1)
        val ideal = MV.textSize(labelText, labelPaint, 0, labelLines)
        if (w != null && ideal[0] > w - fixed - gaps) {
            val r = MV.textSize(labelText, labelPaint, max(10f, w - fixed - gaps).toInt(), labelLines)
            return kotlin.math.ceil(r[0]) to kotlin.math.ceil(r[1])
        }
        return kotlin.math.ceil(ideal[0]) to kotlin.math.ceil(ideal[1])
    }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        if (kids.isNotEmpty()) return super.measure(p)
        val ls = labelSize(p.w)
        val fixed = (if (hasIcon) iconSizePx else 0f) + (if (hasTrail) trailSizePx else 0f)
        var count = 0
        if (hasIcon) count++
        if (hasTrail) count++
        if (hasLabel) count++
        val gaps = innerGap * max(0, count - 1)
        var h = ls.second
        if (hasIcon) h = max(h, iconSizePx)
        if (hasTrail) h = max(h, trailSizePx)
        return (fixed + ls.first + gaps) to h
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        if (kids.isNotEmpty()) { super.layout(x, y, w, h, innerW, innerH); return }
        val ls = labelSize(w)
        var cx = x
        val midY = y + h / 2
        if (hasIcon) {
            iconView.layout(cx.toInt(), (midY - iconSizePx / 2).toInt(), (cx + iconSizePx).toInt(), (midY + iconSizePx / 2).toInt())
            cx += iconSizePx + innerGap
        }
        if (hasLabel) {
            val lw = max(1, kotlin.math.ceil(ls.first).toInt())
            val lh = max(1, kotlin.math.ceil(ls.second).toInt())
            val lt = (midY - lh / 2f).toInt()
            labelView.layout = MV.textLayout(labelText, labelPaint, lw, labelLines)
            labelView.layout(cx.toInt(), lt, cx.toInt() + lw, lt + lh)
            cx += lw + innerGap
        }
        if (hasTrail) {
            trailView.layout(cx.toInt(), (midY - trailSizePx / 2).toInt(), (cx + trailSizePx).toInt(), (midY + trailSizePx / 2).toInt())
        }
    }
}

// MARK: - Toggle

/** A small custom-drawn switch: track + thumb on a Canvas, a ValueAnimator on the thumb position.
 *  android.widget.Switch costs milliseconds to construct (state-list drawables, animators). */
class MVSwitchView(host: MVNodeView) : View(host.context) {
    var checked = false
        set(v) {
            if (field == v) return
            field = v
            animateThumb()
        }
    var trackOn = Color.rgb(52, 199, 89)
    var trackOff = Color.argb(90, 128, 128, 128)
    var thumbOn = Color.WHITE
    var thumbOff = Color.WHITE
    var enabledState = true
    private var thumbPos = if (checked) 1f else 0f
    private var animator: android.animation.ValueAnimator? = null
    private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)

    private fun animateThumb() {
        animator?.cancel()
        val from = thumbPos
        val to = if (checked) 1f else 0f
        if (width <= 0) { thumbPos = to; invalidate(); return }
        val a = android.animation.ValueAnimator.ofFloat(from, to)
        a.duration = 180
        a.addUpdateListener { thumbPos = it.animatedValue as Float; invalidate() }
        a.start()
        animator = a
    }

    // Material 3 geometry: a 52x32dp track centred in the 48dp-tall touch target,
    // thumb 16dp off / 24dp on, travelling between 16dp-inset centres.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(MV.dp(52f).toInt(), MV.dp(48f).toInt())
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat(); val h = height.toFloat()
        val trackW = MV.dp(52f); val trackH = MV.dp(32f)
        val tx = (w - trackW) / 2; val ty = (h - trackH) / 2
        // Disabled: the same hues washed out, as Material's disabled switch colours.
        val dim = if (isEnabled) 1f else 0.5f
        fun scaled(col: Int): Int = Color.argb((Color.alpha(col) * dim).toInt(), Color.red(col), Color.green(col), Color.blue(col))
        paint.color = scaled(if (checked) trackOn else trackOff)
        canvas.drawRoundRect(tx, ty, tx + trackW, ty + trackH, trackH / 2, trackH / 2, paint)
        val thumbR = MV.dp(8f) + MV.dp(4f) * thumbPos
        val inset = trackH / 2
        val cx = tx + inset + (trackW - 2 * inset) * thumbPos
        paint.color = scaled(if (checked) thumbOn else thumbOff)
        canvas.drawCircle(cx, h / 2, thumbR, paint)
    }
}

class MVToggleContent(host: MVNodeView) : MVContent(host) {
    private val sw = MVSwitchView(host)
    private val labelView = object : View(host.context) {
        var layout: Layout? = null
        override fun onDraw(canvas: Canvas) { layout?.draw(canvas) }
    }
    private val paint = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    private var string = ""
    private var swW = MV.dp(52f).toInt(); private var swH = MV.dp(48f).toInt()

    init {
        host.addView(labelView)
        host.addView(sw)
        sw.contentDescription = "switch"
        sw.setOnClickListener {
            // The runtime owns the value: flip for feedback, then settle back until the next screen says otherwise.
            sw.checked = !sw.checked
            sw.post { val cur = (host.node.kind as? MatchNodeKind.Toggle)?.v?.on; if (cur != null && sw.checked != cur) sw.checked = cur }
            ctx.tap(host.node.tap)
        }
    }

    override val handlesTap: Boolean get() = true
    override val greedyW: Boolean get() = true

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Toggle) return
        val t = k.v
        string = MV.cased(ctx.theme, t.label)
        val tok = MV.token(ctx.theme, t.label.style)
        paint.textSize = MV.sp(t.label.size?.toFloat() ?: tok.size)
        paint.typeface = MV.typeface(if (t.label.weight != null) MV.weight(t.label.weight) else tok.weight, t.label.mono == true || tok.mono)
        paint.color = MV.textColor(ctx.theme, t.label, node.tone)
        if (sw.checked != t.on) sw.checked = t.on
        sw.trackOn = MV.color(ctx.theme, node.tint) ?: ctx.theme.tint ?: Color.rgb(52, 199, 89)
        // Off state: dim thumb on a raised track (navSwitchColors).
        sw.trackOff = MV.tone(ctx.theme, "switchTrackOff") ?: MV.tone(ctx.theme, "raised") ?: MV.tone(ctx.theme, "line") ?: Color.argb(90, 128, 128, 128)
        sw.thumbOff = MV.tone(ctx.theme, "switchThumbOff") ?: MV.tone(ctx.theme, "dim") ?: MV.tone(ctx.theme, "soft") ?: Color.GRAY
        sw.isEnabled = !(t.off ?: false)
    }

    override fun firstBaseline(): Float? = -paint.ascent()

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val lw = p.w?.let { max(10f, it - swW - MV.dp(8f)).toInt() } ?: 0
        val ls = MV.textSize(string, paint, lw, 0)
        return (p.w ?: (ls[0] + MV.dp(8f) + swW)) to max(ls[1], swH.toFloat())
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        val lw = max(10f, w - swW - MV.dp(8f)).toInt()
        val ls = MV.textSize(string, paint, lw, 0)
        labelView.layout = MV.textLayout(string, paint, lw, 0)
        val midY = y + h / 2
        labelView.layout(x.toInt(), (midY - ls[1] / 2).toInt(), (x + ls[0]).toInt(), (midY + ls[1] / 2).toInt())
        sw.layout((x + w - swW).toInt(), (midY - swH / 2).toInt(), (x + w).toInt(), (midY + swH / 2).toInt())
    }
}


// MARK: - Slot: the app's own view in the slot's box; without a box it takes the width and its own height.

/** Holds the app's view: a layout request from inside it (compose content arriving) re-measures the node. */
class MVSlotFrame(private val host: MVNodeView) : android.widget.FrameLayout(host.context) {
    var measuring = false
    override fun requestLayout() {
        super.requestLayout()
        if (!measuring && isAttachedToWindow) host.invalidateUp()
    }
}

class MVSlotContent(host: MVNodeView) : MVContent(host) {
    private var bw: Float? = null
    private var bh: Float? = null
    private var slotName: String? = null
    private val frame = MVSlotFrame(host)
    private var slotView: View? = null

    init { host.addView(frame) }

    override fun configure(node: MatchNode) {
        val k = node.kind
        if (k !is MatchNodeKind.Slot) return
        val s = k.v
        bw = (s.box?.getOrNull(0)?.takeIf { it > 0 } ?: node.w)?.let { MV.dp(it.toFloat()) }
        bh = (s.box?.getOrNull(1)?.takeIf { it > 0 } ?: node.h)?.let { MV.dp(it.toFloat()) }
        val prev = if (s.name == slotName) slotView else null
        slotName = s.name
        val v = ctx.slot(s, prev)
        if (v !== slotView) {
            frame.measuring = true
            slotView?.let { frame.removeView(it) }
            slotView = v
            if (v != null) {
                (v.parent as? ViewGroup)?.removeView(v)
                frame.addView(v)
            }
            frame.measuring = false
        }
    }

    /** A slot view with a fixed width of its own hugs it (iOS's MUSlotHugging) instead of taking the row's leftover. */
    private val hugW: Float? get() = slotView?.layoutParams?.width?.takeIf { it > 0 }?.toFloat()
    override val greedyW: Boolean get() = bw == null && hugW == null

    // Compose's slot is a Box: the box's size, else its content's (a map that fills the width fills it).
    override fun measure(p: MVProposal): Pair<Float, Float> {
        val fw = bw ?: hugW; val fh = bh
        if (slotView == null) return (fw ?: 0f) to (fh ?: 0f)
        if (fw != null && fh != null) return fw to fh
        val ws = when {
            fw != null -> View.MeasureSpec.makeMeasureSpec(fw.toInt(), View.MeasureSpec.EXACTLY)
            p.w != null -> View.MeasureSpec.makeMeasureSpec(max(0, p.w!!.toInt()), View.MeasureSpec.EXACTLY)
            else -> View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        }
        val hs = if (fh != null) View.MeasureSpec.makeMeasureSpec(fh.toInt(), View.MeasureSpec.EXACTLY) else View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        frame.measuring = true
        frame.measure(ws, hs)
        frame.measuring = false
        return (fw ?: p.w ?: frame.measuredWidth.toFloat()) to (fh ?: frame.measuredHeight.toFloat())
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        frame.measuring = true
        frame.measure(View.MeasureSpec.makeMeasureSpec(max(0, w.toInt()), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(max(0, h.toInt()), View.MeasureSpec.EXACTLY))
        frame.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
        frame.measuring = false
    }
}

// Exact heights for a nested feed in a native or Compose scrolling parent.
// Keep only the visible rows and a margin mounted. See MUWindowList.
private class MVWindowList(host: MVNodeView) : MVContent(host), View.OnAttachStateChangeListener,
    android.view.ViewTreeObserver.OnPreDrawListener {
    private var nodes = emptyList<MatchNode>()
    private var sizes = arrayOfNulls<Pair<Float, Float>>(0)
    private var tops = FloatArray(0)
    private var gap = 0f
    private var width: Float? = null
    private var left = 0f
    private var top = 0f
    private var start = -1
    private var end = -1
    private val visible = android.graphics.Rect()
    private val accessibility = host.context.getSystemService(android.view.accessibility.AccessibilityManager::class.java)
    override val greedyW = true

    init { host.addOnAttachStateChangeListener(this) }

    override fun onViewAttachedToWindow(v: View) {
        v.viewTreeObserver.addOnPreDrawListener(this)
    }

    override fun onViewDetachedFromWindow(v: View) {
        v.viewTreeObserver.removeOnPreDrawListener(this)
    }

    override fun configure(node: MatchNode) {
        val list = (node.kind as MatchNodeKind.ListNode).v
        val next = list.children.orEmpty()
        sizes = Array(next.size) { i -> if (nodes.getOrNull(i) == next[i]) sizes[i] else null }
        nodes = next
        gap = MV.dp((list.gap ?: 10).toFloat())
        tops = FloatArray(0)
        start = -1
    }

    override fun traitsChanged() { sizes.fill(null); tops = FloatArray(0); start = -1 }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        if (width != p.w) { width = p.w; traitsChanged() }
        var probe: MVNodeView? = null
        var y = 0f
        var w = p.w ?: 0f
        tops = FloatArray(nodes.size)
        for (i in nodes.indices) {
            val n = nodes[i]
            if (sizes[i] == null) {
                val view = probe?.takeIf { it.kind == MVKind.of(n) }?.also { it.update(n, childEnv()) }
                    ?: MVNodeView(host.context, n, childEnv(), ctx)
                probe = view
                sizes[i] = view.measureNode(MVProposal(p.w))
            }
            val s = requireNotNull(sizes[i])
            tops[i] = y
            w = max(w, s.first)
            y += s.second + gap
        }
        return w to max(0f, y - gap)
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        if (tops.size != nodes.size) measure(MVProposal(innerW))
        left = x
        top = y
        start = -1
        updateWindow()
    }

    override fun onPreDraw(): Boolean {
        updateWindow()
        return true
    }

    private fun insertion(y: Float): Int {
        val index = tops.binarySearch(y)
        return if (index < 0) index.inv() else index
    }

    private fun updateWindow() {
        if (tops.size != nodes.size) return
        var lo = 0
        var hi = nodes.size
        if (accessibility?.isTouchExplorationEnabled != true && host.isAttachedToWindow) {
            if (!host.getLocalVisibleRect(visible)) hi = 0
            else {
                val margin = MV.dp(320f)
                lo = (insertion(visible.top - margin - top) - 1).coerceAtLeast(0)
                hi = insertion(visible.bottom + margin - top).coerceAtLeast(lo)
            }
        }
        if (lo == start && hi == end) return
        start = lo
        end = hi
        host.setKids(nodes.subList(lo, hi), childEnv())
        kids.forEachIndexed { j, child ->
            val i = lo + j
            val s = sizes[i]!!
            child.measureNode(MVProposal(width))
            child.place(left, top + tops[i], s.first, s.second)
        }
    }
}
