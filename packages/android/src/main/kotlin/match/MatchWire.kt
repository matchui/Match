package match

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.*

// Standalone Jetpack Compose wire model & single-pass decoder at 1:1 parity with MatchWire.swift.
// Every model is @Immutable for Compose strong-skipping; optional modifiers are boxed into
// MatchNodeModifiers? with a precomputed chromeFlags bitmask + structuralHash.

@Immutable
data class MatchTap(val action: String, val arg: String = "")

@Immutable
data class MatchShadow(val y: Double = 4.0, val blur: Double = 12.0, val color: String? = null)

@Immutable
data class MatchEvents(
    val longPress: String? = null,
    val doubleTap: String? = null,
    val appear: String? = null,
    val disappear: String? = null,
    val dragEnd: String? = null,
)

@Immutable
data class MatchSwipeActions(
    val leading: List<MatchButton>? = null,
    val trailing: List<MatchButton>? = null,
)

@Immutable
data class MatchShareSpec(val text: String? = null, val url: String? = null)

@Immutable
data class MatchChoiceItem(val x: String, val label: MatchText, val on: Boolean? = null)

@Immutable
data class MatchChartSeries(val name: String? = null, val points: List<Double>, val color: String? = null)

@Immutable
data class MatchVecPath(
    val d: String,
    val fill: String? = null,
    val stroke: String? = null,
    val strokeWidth: Double? = null,
    val opacity: Double? = null,
)

@Immutable
data class MatchVector(val vb: List<Double>, val paths: List<MatchVecPath>)

@Immutable
data class MatchText(
    val key: String? = null,
    val literal: String? = null,
    val spans: List<MatchText>? = null,
    val style: String? = null,
    val tone: String? = null,
    val color: String? = null,
    val align: String? = null,
    val maxLines: Int? = null,
    val size: Double? = null,
    val weight: String? = null,
    val mono: Boolean? = null,
    val fontFamily: String? = null,
    val italic: Boolean? = null,
    val tracking: Double? = null,
    val leading: Double? = null,
    val casing: String? = null,
    val background: String? = null,
    val radius: Double? = null,
    val underline: Boolean? = null,
    val strike: Boolean? = null,
    val contentTransition: String? = null,
    val minScale: Double? = null,
    val selectable: Boolean? = null,
    val markdown: Boolean? = null,
    val timer: Double? = null,
    val timerStyle: String? = null,
    val gradient: String? = null,
) {
    val renderedString: String
        get() = if (!spans.isNullOrEmpty()) spans.joinToString("") { it.renderedString } else (literal ?: key ?: "")

    val isPlainText: Boolean
        get() = spans.isNullOrEmpty() && background == null && tracking == null && underline != true && strike != true && markdown != true
}

@Immutable
data class MatchStack(
    val dir: String? = null,
    val gap: Double? = null,
    val align: String? = null,
    val bleed: Boolean? = null,
    val isSection: Boolean? = null,
    val disclosure: Boolean? = null,
    val sectionHeader: MatchText? = null,
    val sectionFooter: MatchText? = null,
    val children: List<MatchNode>? = null,
)

@Immutable
data class MatchRow(
    val gap: Double? = null,
    val fit: String? = null,
    val valign: String? = null,
    val justify: String? = null,
    val children: List<MatchNode>? = null,
)

@Immutable
data class MatchButton(
    val action: String? = null,
    val arg: String? = null,
    val label: MatchText? = null,
    val icon: String? = null,
    val trailingIcon: String? = null,
    val style: String? = null,
    val lit: Boolean? = null,
    val off: Boolean? = null,
    val busy: Boolean? = null,
    val fill: Boolean? = null,
    val surface: String? = null,
    val tone: String? = null,
    val bg: String? = null,
    val color: String? = null,
    val border: String? = null,
    val radius: Double? = null,
    val w: Double? = null,
    val h: Double? = null,
    val pad: Double? = null,
    val padX: Double? = null,
    val padY: Double? = null,
    val items: List<MatchButton>? = null,
    val compact: Boolean? = null,
    val href: String? = null,
    val share: MatchShareSpec? = null,
    val holdMs: Double? = null,
    val holdColor: String? = null,
    val holdLabel: MatchText? = null,
    val children: List<MatchNode>? = null,
) {
    val tap: MatchTap? get() = action?.let { MatchTap(it, arg ?: "") }
}

@Immutable
data class MatchInput(
    val label: MatchText? = null,
    val placeholder: MatchText? = null,
    val value: String? = null,
    val kind: String? = null,
    val off: Boolean? = null,
    val live: Boolean? = null,
    val focus: Boolean? = null,
    val min: Double? = null,
    val max: Double? = null,
    val step: Double? = null,
    val items: List<MatchChoiceItem>? = null,
    val pickStyle: String? = null,
    val submitLabel: String? = null,
    val contentType: String? = null,
    val autoCorrect: Boolean? = null,
    val autoCap: String? = null,
    val keyboardDone: Boolean? = null,
    val bg: String? = null,
    val color: String? = null,
    val radius: Int? = null,
    val size: Int? = null,
)

@Immutable
data class MatchToggle(val on: Boolean, val label: MatchText, val off: Boolean? = null)

@Immutable
data class MatchImage(
    val url: String? = null,
    val icon: String? = null,
    val sfSymbol: String? = null,
    val initials: String? = null,
    val hue: Int? = null,
    val fit: String? = null,
    val fill: Boolean? = null,
    val ratio: Double? = null,
    val w: Double? = null,
    val h: Double? = null,
    val size: Double? = null,
    val radius: Double? = null,
    val rot: Double? = null,
    val color: String? = null,
    val colors: List<String>? = null,
    val mode: String? = null,
    val effect: String? = null,
    val variableValue: Double? = null,
    val ring: Boolean? = null,
    val dot: Boolean? = null,
    val blur: Int? = null,
    val weight: String? = null,
    val vec: String? = null,
)

@Immutable
data class MatchList(
    val dir: String? = null,
    val cols: List<Int>? = null,
    val minItemW: Double? = null,
    val gap: Double? = null,
    val snap: String? = null,
    val peek: Double? = null,
    val itemWidth: String? = null,
    val index: Int? = null,
    val indexAction: String? = null,
    val style: String? = null,
    val sticky: Boolean? = null,
    val hideSeparator: Boolean? = null,
    val effect: String? = null,
    val anchor: String? = null,
    val scrollTo: String? = null,
    val deleteAction: String? = null,
    val moveAction: String? = null,
    val children: List<MatchNode>? = null,
)

@Immutable
data class MatchChart(
    val kind: String? = null,
    val value: Double? = null,
    val points: List<Double>? = null,
    val series: List<MatchChartSeries>? = null,
    val xLabels: List<String>? = null,
    val yLabels: List<String>? = null,
    val h: Double? = null,
    val size: Double? = null,
    val strokeWidth: Double? = null,
    val sweep: Double? = null,
    val color: String? = null,
    val bg: String? = null,
    val grid: Int? = null,
    val dot: Boolean? = null,
    val axis: String? = null,
    val area: Boolean? = null,
    val selectAction: String? = null,
    val children: List<MatchNode>? = null,
)

@Immutable
data class MatchSlot(
    val name: String,
    val label: MatchText? = null,
    val state: String? = null,
    val form: String? = null,
    val value: Double? = null,
    val box: List<Double>? = null,
    val props: Map<String, String>? = null,
)

@Immutable
data class MatchDialog(
    val id: String,
    val title: MatchText,
    val body: MatchText? = null,
    val style: String? = null,
    val actions: List<MatchButton>,
    val dismiss: String,
)

@Immutable
data class MatchSheet(
    val id: String,
    val title: MatchText? = null,
    val bg: String? = null,
    val bleed: Boolean? = null,
    val cover: Boolean? = null,
    val dismissDisabled: Boolean? = null,
    val cornerRadius: Double? = null,
    val body: List<MatchNode>,
    val foot: List<MatchNode>,
    val dismiss: String,
)

@Immutable
data class MatchToolbar(
    val lead: List<MatchNode>? = null,
    val trail: List<MatchNode>? = null,
    val bottom: List<MatchNode>? = null,
)

@Immutable
data class MatchSearch(val value: String, val prompt: MatchText? = null, val action: String)

@Immutable
data class MatchTabItem(val x: String, val label: MatchText, val icon: String, val badge: String? = null)

@Immutable
data class MatchPage(
    val id: String,
    val title: MatchText? = null,
    val titleMode: String? = null,
    val toolbar: MatchToolbar? = null,
    val bg: String? = null,
    val bleed: Boolean? = null,
    val backAction: String? = null,
    val zoomId: String? = null,
    val body: List<MatchNode>,
    val foot: List<MatchNode>? = null,
)

object MatchChromeFlag {
    const val SURFACE = 1 shl 0
    const val GEOMETRY = 1 shl 1
    const val EVENTS = 1 shl 2
    const val BORDER = 1 shl 3
    const val VISUAL_FX = 1 shl 4
    const val A11Y = 1 shl 5
    const val OUTER_MASK = GEOMETRY or EVENTS or A11Y
}

@Immutable
data class MatchNodeModifiers(
    val tap: MatchTap? = null,
    val flex: Int? = null,
    val opacity: Double? = null,
    val rotate: Double? = null,
    val scale: Double? = null,
    val clip: Boolean? = null,
    val z: Double? = null,
    val layer: String? = null,
    val aspect: Double? = null,
    val maxW: Double? = null,
    val backdropBlur: Double? = null,
    val pad: Double? = null,
    val padEdges: List<Double>? = null,
    val padX: Double? = null,
    val padY: Double? = null,
    val w: Double? = null,
    val h: Double? = null,
    val minW: Double? = null,
    val minH: Double? = null,
    val maxH: Double? = null,
    val fill: Boolean? = null,
    val offsetX: Double? = null,
    val offsetY: Double? = null,
    val surface: String? = null,
    val bg: String? = null,
    val radius: Double? = null,
    val radiusCorners: List<Double>? = null,
    val border: String? = null,
    val borderWidth: Double? = null,
    val dashed: Boolean? = null,
    val shadow: MatchShadow? = null,
    val blur: Double? = null,
    val hidden: Boolean? = null,
    val disabled: Boolean? = null,
    val a11yLabel: String? = null,
    val a11yHeading: Boolean? = null,
    val on: MatchEvents? = null,
    val contextMenu: List<MatchButton>? = null,
    val swipeActions: MatchSwipeActions? = null,
    val place: String? = null,
    val redacted: Boolean? = null,
    val badge: String? = null,
    val tint: String? = null,
    val hitTest: Boolean? = null,
    val blend: String? = null,
    val mask: String? = null,
    val loop: String? = null,
    val zoomId: String? = null,
) {
    val chromeFlags: Int
        get() {
            var f = 0
            if (pad != null || padEdges != null || padX != null || padY != null ||
                w != null || h != null || minW != null || minH != null || maxH != null ||
                fill == true || offsetX != null || offsetY != null ||
                surface != null || bg != null || radius != null || radiusCorners != null ||
                border != null || shadow != null || blur != null
            ) f = f or MatchChromeFlag.SURFACE
            if (opacity != null || rotate != null || scale != null || clip == true ||
                z != null || aspect != null || maxW != null || disabled == true ||
                hidden == true || hitTest == false || blend != null || mask != null || loop != null
            ) f = f or MatchChromeFlag.GEOMETRY
            if (on != null || !contextMenu.isNullOrEmpty()) f = f or MatchChromeFlag.EVENTS
            if (border != null && border != "none") f = f or MatchChromeFlag.BORDER
            if (shadow != null || blur != null || offsetX != null || offsetY != null) f = f or MatchChromeFlag.VISUAL_FX
            if (a11yLabel != null || a11yHeading == true || redacted == true) f = f or MatchChromeFlag.A11Y
            return f
        }
}

@Immutable
sealed interface MatchNodeKind {
    @Immutable data class Stack(val v: MatchStack) : MatchNodeKind
    @Immutable data class Row(val v: MatchRow) : MatchNodeKind
    @Immutable data class Text(val v: MatchText) : MatchNodeKind
    @Immutable data class Button(val v: MatchButton) : MatchNodeKind
    @Immutable data class Input(val v: MatchInput) : MatchNodeKind
    @Immutable data class Toggle(val v: MatchToggle) : MatchNodeKind
    @Immutable data class Image(val v: MatchImage) : MatchNodeKind
    @Immutable data class ListNode(val v: MatchList) : MatchNodeKind
    @Immutable data class Chart(val v: MatchChart) : MatchNodeKind
    @Immutable data class Slot(val v: MatchSlot) : MatchNodeKind
    @Immutable data class Unknown(val tag: String) : MatchNodeKind
}

@Immutable
class MatchNode(
    val kind: MatchNodeKind,
    val id: String? = null,
    val tone: String? = null,
    val modifiers: MatchNodeModifiers? = null,
) {
    val chromeFlags: Int = modifiers?.chromeFlags ?: 0
    val structuralHash: Int = computeHash()

    private fun computeHash(): Int {
        var h = 31 * chromeFlags + (id?.hashCode() ?: 0)
        h = 31 * h + (tone?.hashCode() ?: 0)
        h = 31 * h + kind.hashCode()
        return h
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is MatchNode) return false
        if (structuralHash != other.structuralHash) return false
        if (chromeFlags != other.chromeFlags || id != other.id || tone != other.tone) return false
        return modifiers == other.modifiers && kind == other.kind
    }

    override fun hashCode(): Int = structuralHash
}

@Immutable
data class MatchScreen(
    val v: Int = 1,
    val lead: MatchNode? = null,
    val peek: List<MatchNode> = emptyList(),
    val body: List<MatchNode> = emptyList(),
    val foot: List<MatchNode> = emptyList(),
    val vecs: Map<String, MatchVector> = emptyMap(),
    val dialog: MatchDialog? = null,
    val sheet: MatchSheet? = null,
    val bg: String? = null,
    val anim: Boolean? = null,
    val bleed: Boolean? = null,
    val scheme: String? = null,
    val tint: String? = null,
    val back: MatchNode? = null,
    val fit: Boolean? = null,
    val layout: String? = null,
    val head: List<MatchNode> = emptyList(),
    val title: MatchText? = null,
    val titleMode: String? = null,
    /** The screen's way back (`<Screen onBack>`): a tap action the host's bar sends. */
    val backAction: String? = null,
    val toolbar: MatchToolbar? = null,
    val search: MatchSearch? = null,
    val refreshAction: String? = null,
    val pages: List<MatchPage>? = null,
    val tabs: List<MatchTabItem>? = null,
    val tab: String? = null,
    val tabAction: String? = null,
)

// MARK: - Fast Single-Pass JSON Decoder

object MatchWireDecoder {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun decodeScreen(raw: String): MatchScreen {
        val obj = json.parseToJsonElement(raw).jsonObject
        return parseScreen(obj)
    }

    private fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.dbl(k: String): Double? = (this[k] as? JsonPrimitive)?.doubleOrNull
    private fun JsonObject.int(k: String): Int? = (this[k] as? JsonPrimitive)?.intOrNull
    private fun JsonObject.bool(k: String): Boolean? = (this[k] as? JsonPrimitive)?.booleanOrNull
    private fun JsonObject.obj(k: String): JsonObject? = this[k] as? JsonObject
    private fun JsonObject.arr(k: String): JsonArray? = this[k] as? JsonArray

    private fun parseDoubleList(el: JsonElement?): List<Double>? {
        val a = el as? JsonArray ?: return null
        return a.mapNotNull { (it as? JsonPrimitive)?.doubleOrNull }
    }

    private fun parseIntList(el: JsonElement?): List<Int>? {
        val a = el as? JsonArray ?: return null
        return a.mapNotNull { (it as? JsonPrimitive)?.intOrNull }
    }

    private fun parseStringList(el: JsonElement?): List<String>? {
        val a = el as? JsonArray ?: return null
        return a.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
    }

    private fun parseText(o: JsonObject?): MatchText? {
        if (o == null) return null
        return MatchText(
            key = o.str("k"), literal = o.str("v"),
            spans = o.arr("spans")?.mapNotNull { parseText(it as? JsonObject) },
            style = o.str("s"), tone = o.str("tone"), color = o.str("color"), align = o.str("align"),
            maxLines = o.int("ml"), size = o.dbl("sz"), weight = o.str("wt"), mono = o.bool("mono"),
            fontFamily = o.str("ff"), italic = o.bool("it"), tracking = o.dbl("tk"), leading = o.dbl("ld"),
            casing = o.str("cs"), background = o.str("bg"), radius = o.dbl("r"), underline = o.bool("ul"),
            strike = o.bool("st"), contentTransition = o.str("ct"),
            minScale = o.dbl("ms"), selectable = o.bool("sel"), markdown = o.bool("md"),
            timer = o.dbl("tm"), timerStyle = o.str("ts"), gradient = o.str("gr"),
        )
    }

    private fun parseButton(o: JsonObject): MatchButton = MatchButton(
        action = o.str("a"), arg = o.str("x"), label = parseText(o.obj("label")),
        icon = o.str("i"), trailingIcon = o.str("ti"), style = o.str("s"),
        lit = o.bool("lit"), off = o.bool("off"), busy = o.bool("busy"), fill = o.bool("fill"),
        surface = o.str("sf"), tone = o.str("tone"), bg = o.str("bg"), color = o.str("color"),
        border = o.str("bd"), radius = o.dbl("r"), w = o.dbl("w"), h = o.dbl("h"),
        pad = o.dbl("pad"), padX = o.dbl("px"), padY = o.dbl("py"),
        items = o.arr("items")?.mapNotNull { (it as? JsonObject)?.let(::parseButton) },
        compact = o.bool("compact"), href = o.str("href"),
        share = o.obj("shr")?.let { MatchShareSpec(it.str("text"), it.str("url")) },
        holdMs = o.dbl("hm"), holdColor = o.str("hc"), holdLabel = parseText(o.obj("hl")),
        children = o.arr("c")?.mapNotNull { (it as? JsonObject)?.let(::parseNode) },
    )

    private fun parseShadow(el: JsonElement?): MatchShadow? {
        if (el == null) return null
        if (el is JsonPrimitive) {
            return if (el.contentOrNull == "lifted") MatchShadow(10.0, 24.0, "rgba(0,0,0,0.38)")
            else MatchShadow(4.0, 12.0, "rgba(0,0,0,0.22)")
        }
        val o = el as? JsonObject ?: return null
        return MatchShadow(o.dbl("y") ?: 4.0, o.dbl("b") ?: 12.0, o.str("c"))
    }

    private fun parseChoiceItems(a: JsonArray?): List<MatchChoiceItem>? =
        a?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val lbl = parseText(o.obj("label")) ?: return@mapNotNull null
            MatchChoiceItem(o.str("x") ?: "", lbl, o.bool("on"))
        }

    fun parseNode(o: JsonObject): MatchNode {
        val t = o.str("t") ?: ""
        val id = o.str("id")
        val tone = o.str("tone")
        val isImage = t == "image"

        val padEl = o["pad"]
        val padEdges = if (padEl is JsonArray && padEl.size == 4) parseDoubleList(padEl) else null
        val pad = if (padEl is JsonPrimitive) padEl.doubleOrNull else null

        val radEl = o["r"]
        val radiusCorners = if (radEl is JsonArray && radEl.size == 4) parseDoubleList(radEl) else null
        val radius = if (radEl is JsonPrimitive) radEl.doubleOrNull else null

        val tapAction = o.str("a")
        val tapArg = o.str("x")
        val sf = if (isImage) null else o.str("sf")

        val hasMod = tapAction != null || o.containsKey("flex") || o.containsKey("op") || o.containsKey("rt") ||
            o.containsKey("sc") || o.containsKey("clip") || o.containsKey("z") || o.containsKey("ly") ||
            o.containsKey("ar") || o.containsKey("mw") || o.containsKey("bb") || pad != null || padEdges != null ||
            o.containsKey("px") || o.containsKey("py") || o.containsKey("w") || o.containsKey("h") ||
            o.containsKey("nw") || o.containsKey("nh") || o.containsKey("mh") || o.containsKey("fill") ||
            o.containsKey("ox") || o.containsKey("oy") || sf != null || o.containsKey("bg") ||
            radius != null || radiusCorners != null || o.containsKey("bd") || o.containsKey("bw") ||
            o.containsKey("dash") || o.containsKey("sh") || o.containsKey("bl") || o.containsKey("hid") ||
            o.containsKey("off") || o.containsKey("al") || o.containsKey("ahd") || o.containsKey("ev") ||
            o.containsKey("cm") || o.containsKey("sw") || o.containsKey("pl") || o.containsKey("red") ||
            o.containsKey("bdg") || o.containsKey("tnt") || o.containsKey("ht") || o.containsKey("bm") ||
            o.containsKey("mk") || o.containsKey("lp") || o.containsKey("zm")

        val mods = if (!hasMod) null else MatchNodeModifiers(
            tap = tapAction?.let { MatchTap(it, tapArg ?: "") },
            flex = o.int("flex"), opacity = o.dbl("op"), rotate = o.dbl("rt"), scale = o.dbl("sc"),
            clip = o.bool("clip"), z = o.dbl("z"), layer = o.str("ly"), aspect = o.dbl("ar"),
            maxW = o.dbl("mw"), backdropBlur = o.dbl("bb"),
            pad = pad, padEdges = padEdges, padX = o.dbl("px"), padY = o.dbl("py"),
            w = o.dbl("w"), h = o.dbl("h"), minW = o.dbl("nw"), minH = o.dbl("nh"), maxH = o.dbl("mh"),
            fill = o.bool("fill"), offsetX = o.dbl("ox"), offsetY = o.dbl("oy"),
            surface = sf, bg = o.str("bg"), radius = radius, radiusCorners = radiusCorners,
            border = o.str("bd"), borderWidth = o.dbl("bw"), dashed = o.bool("dash"),
            shadow = parseShadow(o["sh"]), blur = o.dbl("bl"), hidden = o.bool("hid"), disabled = o.bool("off"),
            a11yLabel = o.str("al"), a11yHeading = o.bool("ahd"),
            on = o.obj("ev")?.let { MatchEvents(it.str("lp"), it.str("dt"), it.str("ap"), it.str("dis"), it.str("dg")) },
            contextMenu = o.arr("cm")?.mapNotNull { (it as? JsonObject)?.let(::parseButton) },
            swipeActions = o.obj("sw")?.let {
                MatchSwipeActions(
                    it.arr("l")?.mapNotNull { b -> (b as? JsonObject)?.let(::parseButton) },
                    it.arr("t")?.mapNotNull { b -> (b as? JsonObject)?.let(::parseButton) },
                )
            },
            place = o.str("pl"), redacted = o.bool("red"), badge = o.str("bdg"), tint = o.str("tnt"),
            hitTest = o.bool("ht"), blend = o.str("bm"), mask = o.str("mk"), loop = o.str("lp"), zoomId = o.str("zm"),
        )

        val children = o.arr("c")?.mapNotNull { (it as? JsonObject)?.let(::parseNode) }
        val kind: MatchNodeKind = when (t) {
            "stack" -> MatchNodeKind.Stack(
                MatchStack(
                    dir = o.str("dir"), gap = o.dbl("gap"), align = o.str("align"),
                    bleed = o.bool("bleed"), isSection = o.bool("sec"), disclosure = o.bool("disc"),
                    sectionHeader = parseText(o.obj("hd")), sectionFooter = parseText(o.obj("ft")),
                    children = children,
                )
            )
            "row" -> MatchNodeKind.Row(
                MatchRow(gap = o.dbl("gap"), fit = o.str("fit"), valign = o.str("va"), justify = o.str("justify"), children = children)
            )
            "text" -> MatchNodeKind.Text(parseText(o) ?: MatchText())
            "button" -> MatchNodeKind.Button(parseButton(o))
            "input" -> MatchNodeKind.Input(
                MatchInput(
                    label = parseText(o.obj("label")), placeholder = parseText(o.obj("ph")),
                    value = o.str("v"), kind = o.str("kind"), off = o.bool("off"), live = o.bool("live"),
                    focus = o.bool("foc"), min = o.dbl("min"), max = o.dbl("max"), step = o.dbl("step"),
                    items = parseChoiceItems(o.arr("items")), pickStyle = o.str("ps"), submitLabel = o.str("sl"),
                    contentType = o.str("ct"), autoCorrect = o.bool("ac"), autoCap = o.str("cap"), keyboardDone = o.bool("kd"),
                    bg = o.str("bg"), color = o.str("color"), radius = o.int("r"), size = o.int("sz"),
                )
            )
            "toggle" -> MatchNodeKind.Toggle(
                MatchToggle(on = o.bool("on") ?: false, label = parseText(o.obj("label")) ?: MatchText(literal = ""), off = o.bool("off"))
            )
            "image" -> MatchNodeKind.Image(
                MatchImage(
                    url = o.str("url"), icon = o.str("i"), sfSymbol = o.str("sf"),
                    initials = o.str("ini"), hue = o.int("hue"), fit = o.str("fit"), fill = o.bool("fill"),
                    ratio = o.dbl("rat"), w = o.dbl("w"), h = o.dbl("h"), size = o.dbl("sz"),
                    radius = radius, rot = o.dbl("rot"), color = o.str("color"),
                    colors = parseStringList(o["cls"]), mode = o.str("md"), effect = o.str("fx"),
                    variableValue = o.dbl("vv"), ring = o.bool("ring"), dot = o.bool("dot"),
                    blur = o.int("blur"), weight = o.str("wt"), vec = o.str("vec"),
                )
            )
            "list" -> MatchNodeKind.ListNode(
                MatchList(
                    dir = o.str("dir"), cols = parseIntList(o["cols"]), minItemW = o.dbl("miw"),
                    gap = o.dbl("gap"), snap = o.str("snap"), peek = o.dbl("pk"), itemWidth = o.str("iw"),
                    index = o.int("ix"), indexAction = o.str("ia"), style = o.str("s"),
                    sticky = o.bool("st"), hideSeparator = o.bool("hsep"), effect = o.str("fx"),
                    anchor = o.str("anc"), scrollTo = o.str("sct"), deleteAction = o.str("da"),
                    moveAction = o.str("ma"), children = children,
                )
            )
            "chart" -> MatchNodeKind.Chart(
                MatchChart(
                    kind = o.str("kind"), value = o.dbl("v"), points = parseDoubleList(o["pts"]),
                    series = o.arr("ser")?.mapNotNull { el ->
                        val so = el as? JsonObject ?: return@mapNotNull null
                        MatchChartSeries(so.str("name"), parseDoubleList(so["points"]) ?: emptyList(), so.str("color"))
                    },
                    xLabels = parseStringList(o["xl"]), yLabels = parseStringList(o["yl"]),
                    h = o.dbl("h"), size = o.dbl("sz"), strokeWidth = o.dbl("bw"), sweep = o.dbl("swp"),
                    color = o.str("color"), bg = o.str("bg"), grid = o.int("grid"), dot = o.bool("dot"),
                    axis = o.str("ax"), area = o.bool("area"), selectAction = o.str("sa"), children = children,
                )
            )
            "slot" -> MatchNodeKind.Slot(
                MatchSlot(
                    name = o.str("slot") ?: "", label = parseText(o.obj("label")),
                    state = o.str("state"), form = o.str("x"), value = o.dbl("n"),
                    box = parseDoubleList(o["box"]),
                    props = o.obj("p")?.mapValues { (_, v) -> (v as? JsonPrimitive)?.contentOrNull ?: "" },
                )
            )
            else -> MatchNodeKind.Unknown(t)
        }
        return MatchNode(kind, id, tone, mods)
    }

    private fun parseNodes(a: JsonArray?): List<MatchNode> =
        a?.mapNotNull { (it as? JsonObject)?.let(::parseNode) } ?: emptyList()

    private fun parseVectors(o: JsonObject?): Map<String, MatchVector> {
        if (o == null || o.isEmpty()) return emptyMap()
        val out = LinkedHashMap<String, MatchVector>(o.size)
        for ((k, v) in o) {
            val vo = v as? JsonObject ?: continue
            val vb = parseDoubleList(vo["vb"]) ?: listOf(0.0, 0.0, 100.0, 100.0)
            val paths = vo.arr("p")?.mapNotNull { pe ->
                val po = pe as? JsonObject ?: return@mapNotNull null
                MatchVecPath(
                    d = po.str("d") ?: return@mapNotNull null,
                    fill = po.str("f"),
                    stroke = po.str("s"),
                    strokeWidth = po.dbl("sw"),
                    opacity = po.dbl("o"),
                )
            } ?: emptyList()
            out[k] = MatchVector(vb, paths)
        }
        return out
    }

    private fun parseToolbar(o: JsonObject?): MatchToolbar? {
        if (o == null) return null
        return MatchToolbar(parseNodes(o.arr("l")), parseNodes(o.arr("t")), parseNodes(o.arr("b")))
    }

    private fun parseScreen(o: JsonObject): MatchScreen = MatchScreen(
        v = o.int("v") ?: 1,
        lead = o.obj("lead")?.let(::parseNode),
        peek = parseNodes(o.arr("peek")),
        body = parseNodes(o.arr("body")),
        foot = parseNodes(o.arr("foot")),
        vecs = parseVectors(o.obj("vecs")),
        dialog = o.obj("dialog")?.let { d ->
            MatchDialog(
                id = d.str("id") ?: "",
                title = parseText(d.obj("title")) ?: MatchText(literal = ""),
                body = parseText(d.obj("body")),
                style = d.str("s"),
                actions = d.arr("actions")?.mapNotNull { (it as? JsonObject)?.let(::parseButton) } ?: emptyList(),
                dismiss = d.str("dismiss") ?: "",
            )
        },
        sheet = o.obj("sheet")?.let { s ->
            MatchSheet(
                id = s.str("id") ?: "",
                title = parseText(s.obj("title")),
                bg = s.str("bg"), bleed = s.bool("bleed"), cover = s.bool("cv"),
                dismissDisabled = s.bool("dd"), cornerRadius = s.dbl("cr"),
                body = parseNodes(s.arr("body")), foot = parseNodes(s.arr("foot")),
                dismiss = s.str("dismiss") ?: "",
            )
        },
        bg = o.str("bg"), anim = o.bool("anim"), bleed = o.bool("bleed"),
        scheme = o.str("scheme"), tint = o.str("tint"),
        back = o.obj("back")?.let(::parseNode),
        fit = o.bool("fit"), layout = o.str("lay"),
        head = parseNodes(o.arr("head")),
        title = parseText(o.obj("tt")), titleMode = o.str("tm"), backAction = o.str("ba"),
        toolbar = parseToolbar(o.obj("tb")),
        search = o.obj("sr")?.let { MatchSearch(it.str("v") ?: "", parseText(it.obj("ph")), it.str("a") ?: "") },
        refreshAction = o.str("rf"),
        pages = o.arr("pg")?.mapNotNull { pe ->
            val p = pe as? JsonObject ?: return@mapNotNull null
            MatchPage(
                id = p.str("id") ?: "", title = parseText(p.obj("tt")), titleMode = p.str("tm"),
                toolbar = parseToolbar(p.obj("tb")), bg = p.str("bg"), bleed = p.bool("bleed"),
                backAction = p.str("back"), zoomId = p.str("zm"),
                body = parseNodes(p.arr("body")), foot = parseNodes(p.arr("foot")),
            )
        },
        tabs = o.arr("tabs")?.mapNotNull { te ->
            val t = te as? JsonObject ?: return@mapNotNull null
            MatchTabItem(t.str("x") ?: "", parseText(t.obj("label")) ?: MatchText(literal = ""), t.str("i") ?: "", t.str("badge"))
        },
        tab = o.str("tab"), tabAction = o.str("ta"),
    )
}
