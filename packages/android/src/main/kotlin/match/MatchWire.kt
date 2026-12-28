package match

// Wire model for Match UI, at 1:1 parity with match/packages/ios/MatchUI/MatchWire.swift
// (same wire keys, same defaults, same decode quirks). Kotlin stdlib only: no Compose,
// no kotlinx.serialization — the Views engine and plain-JVM tests compile this file.
//
// Identity semantics the Views engine relies on: when MatchWireDecoder re-decodes a screen,
// every unchanged subtree comes back as the *identical* MatchNode instance (===), so the
// engine can treat reference equality as "unchanged" in O(1) and walk only changed paths.
// A changed node is a new instance, but its unchanged children are still the old instances.
// MatchNode.equals therefore checks identity first and only then compares structurally
// (structural equality is kept for tests).

data class MatchTap(val action: String, val arg: String = "")

data class MatchShadow(val y: Double = 4.0, val blur: Double = 12.0, val color: String? = null)

data class MatchEvents(
    val longPress: String? = null,
    val doubleTap: String? = null,
    val appear: String? = null,
    val disappear: String? = null,
    val dragEnd: String? = null,
)

data class MatchSwipeActions(
    val leading: List<MatchButton>? = null,
    val trailing: List<MatchButton>? = null,
)

data class MatchShareSpec(val text: String? = null, val url: String? = null)

data class MatchChoiceItem(val x: String, val label: MatchText, val on: Boolean? = null)

data class MatchChartSeries(val name: String? = null, val points: List<Double>, val color: String? = null)

/** A stretch of a line chart in its own colour: points [from]..[to] (indices, inclusive); [dash] draws it dashed. */
data class MatchChartSegment(val from: Int, val to: Int, val color: String, val dash: Boolean? = null)

/** A horizontal band behind a line chart: y values [from]..[to] in the data's units. */
data class MatchChartBand(val from: Double, val to: Double, val color: String? = null, val label: String? = null)

sealed interface MatchChartDomain {
    data class Range(val lo: Double, val hi: Double) : MatchChartDomain
    data object Padded : MatchChartDomain
}

sealed interface MatchSheetDetent {
    data object Medium : MatchSheetDetent
    data object Large : MatchSheetDetent
    data class Fraction(val v: Double) : MatchSheetDetent
}

sealed interface MatchFixedSize {
    data object Both : MatchFixedSize
    data object Horizontal : MatchFixedSize
    data object Vertical : MatchFixedSize
}

// MARK: - Vectors (MatchVector.swift)

sealed interface MatchVecPaint {
    data object Current : MatchVecPaint
    data class Color(val hex: String) : MatchVecPaint
    data class Gradient(val index: Int) : MatchVecPaint
}

data class MatchVecStop(val offset: Double, val color: String)

data class MatchVecPath(
    val d: String,
    val fill: MatchVecPaint? = null,
    val stroke: MatchVecPaint? = null,
    val strokeWidth: Double? = null,
    val lineCap: String? = null,
    val lineJoin: String? = null,
    val miterLimit: Double? = null,
    val dash: List<Double>? = null,
    val fillRule: String? = null,
    val opacity: Double? = null,
)

data class MatchVecGradient(
    val kind: String,
    val x1: Double? = null,
    val y1: Double? = null,
    val x2: Double? = null,
    val y2: Double? = null,
    val cx: Double? = null,
    val cy: Double? = null,
    val r: Double? = null,
    val fx: Double? = null,
    val fy: Double? = null,
    val stops: List<MatchVecStop> = emptyList(),
    val matrix: List<Double>? = null,
)

data class MatchVector(
    val vb: List<Double>,
    val p: List<MatchVecPath>,
    val g: List<MatchVecGradient>? = null,
)

// MARK: - Text

/// One placeholder value of a catalog template: a number, literal words, another key, a count, or a nested text.
sealed interface MatchTextArg {
    data class Num(val v: List<Double>) : MatchTextArg
    data class Literal(val v: String) : MatchTextArg
    data class Key(val v: String) : MatchTextArg
    data class IntArg(val v: Int) : MatchTextArg
    data class TextArg(val v: MatchText) : MatchTextArg
}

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
    /** A number the app formats in its own units and locale: `[kind, value, decimals, unit]`. */
    val num: List<Double>? = null,
    /** Values for the placeholders of `key`'s template. */
    val args: List<MatchTextArg>? = null,
    /** Template to use when the app has no string for `key`. */
    val fallback: String? = null,
    /** A span's own tap: its words are a link inside the text. */
    val action: String? = null,
) {
    val renderedString: String
        get() {
            if (num != null) resolver?.let { return it(this) }
            if (!spans.isNullOrEmpty()) return spans.joinToString("") { it.renderedString }
            if (literal != null) return literal
            if (key != null) resolver?.let { return it(this) }
            return key ?: ""
        }

    /// True when this text can render as a plain platform Text without constructing an attributed string.
    val isPlainText: Boolean
        get() = spans.isNullOrEmpty() &&
            background == null &&
            tracking == null &&
            underline != true &&
            strike != true

    companion object {
        /// The app's words for a text that names a catalog key or a number instead of carrying a literal
        /// (its language, plural rules and units). Set once at launch, on the main thread; null shows the key.
        var resolver: ((MatchText) -> String)? = null
    }
}

// MARK: - Node kinds

data class MatchStack(
    val dir: String? = null,
    val gap: Double? = null,
    val align: String? = null,
    val pad: Double? = null,
    val padX: Double? = null,
    val padY: Double? = null,
    val surface: String? = null,
    val bg: String? = null,
    val radius: Double? = null,
    val w: Double? = null,
    val h: Double? = null,
    val border: String? = null,
    val borderWidth: Double? = null,
    val dashed: Boolean? = null,
    val bleed: Boolean? = null,
    val fill: Boolean? = null,
    val offsetX: Double? = null,
    val offsetY: Double? = null,
    val isSection: Boolean? = null,
    val disclosure: Boolean? = null,
    val sectionHeader: MatchText? = null,
    val sectionFooter: MatchText? = null,
    val children: List<MatchNode>? = null,
)

data class MatchRow(
    val gap: Double? = null,
    val fit: String? = null,
    val valign: String? = null,
    val justify: String? = null,
    val pad: Double? = null,
    val padX: Double? = null,
    val padY: Double? = null,
    val surface: String? = null,
    val bg: String? = null,
    val radius: Double? = null,
    val border: String? = null,
    val borderWidth: Double? = null,
    val w: Double? = null,
    val h: Double? = null,
    val fill: Boolean? = null,
    val offsetX: Double? = null,
    val offsetY: Double? = null,
    val children: List<MatchNode>? = null,
)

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
    /** How a button with `items` draws its label ("fill", "chip", "link", "circle"). */
    val menuStyle: String? = null,
    val href: String? = null,
    val share: MatchShareSpec? = null,
    val holdMs: Double? = null,
    val holdColor: String? = null,
    val holdLabel: MatchText? = null,
    val children: List<MatchNode>? = null,
) {
    val tap: MatchTap? get() = action?.let { MatchTap(it, arg ?: "") }
}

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

data class MatchToggle(val on: Boolean, val label: MatchText, val off: Boolean? = null)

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
    val domain: MatchChartDomain? = null,
    val axis: String? = null,
    val area: Boolean? = null,
    val selectAction: String? = null,
    val children: List<MatchNode>? = null,
    val segments: List<MatchChartSegment>? = null,
    val bands: List<MatchChartBand>? = null,
    /** The callout's text for each point while a finger scrubs; "\n" breaks a line. */
    val scrubLabels: List<String>? = null,
    /** Fired with the scrubbed point's index as it changes, and "-1" when the finger lifts. */
    val scrubAction: String? = null,
) {
    val scrubs: Boolean get() = scrubAction != null || !scrubLabels.isNullOrEmpty()
}

data class MatchSlot(
    val name: String,
    val label: MatchText? = null,
    val state: String? = null,
    val form: String? = null,
    val value: Double? = null,
    val box: List<Double>? = null,
    val props: Map<String, String>? = null,
)

// MARK: - Chrome-level objects

data class MatchDialog(
    val id: String,
    val title: MatchText,
    val body: MatchText? = null,
    val style: String? = null,
    val actions: List<MatchButton>,
    val dismiss: String,
)

data class MatchSheet(
    val id: String,
    val title: MatchText? = null,
    val bg: String? = null,
    val bleed: Boolean? = null,
    val detents: List<MatchSheetDetent>? = null,
    val cover: Boolean? = null,
    val dismissDisabled: Boolean? = null,
    val cornerRadius: Double? = null,
    val body: List<MatchNode>,
    val foot: List<MatchNode>,
    val dismiss: String,
)

data class MatchToolbar(
    val lead: List<MatchNode>? = null,
    val trail: List<MatchNode>? = null,
    val bottom: List<MatchNode>? = null,
)

data class MatchSearch(val value: String, val prompt: MatchText? = null, val action: String)

data class MatchTabItem(val x: String, val label: MatchText, val icon: String, val badge: String? = null,
    /** What TalkBack says, for a tab that shows only its icon. */
    val a11yLabel: String? = null)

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
    val refreshAction: String? = null,
    val layout: String? = null,
)

// MARK: - Chrome bitmask & boxed modifiers

object MatchChromeFlag {
    const val SURFACE = 1 shl 0
    const val GEOMETRY = 1 shl 1
    const val MATCHED_GEO = 1 shl 2
    const val TRANSITION = 1 shl 3
    const val ANIM = 1 shl 4
    const val EVENTS = 1 shl 5
    const val CONTEXT_MENU = 1 shl 6
    const val SWIPE_ACTIONS = 1 shl 7
    const val POPOVER_OR_SENSORY = 1 shl 8
    const val A11Y_OR_MISC = 1 shl 9
    const val VISUAL_FX = 1 shl 10
    const val BORDER = 1 shl 11
    const val OUTER_MASK = GEOMETRY or MATCHED_GEO or TRANSITION or ANIM or EVENTS or
        CONTEXT_MENU or SWIPE_ACTIONS or POPOVER_OR_SENSORY or A11Y_OR_MISC
}

fun chromeHasSurface(flags: Int): Boolean = flags and MatchChromeFlag.SURFACE != 0
fun chromeHasOuterChrome(flags: Int): Boolean = flags and MatchChromeFlag.OUTER_MASK != 0

/// Immutable boxed storage for all optional universal modifiers.
/// Plain nodes (Text, Icon, Spacer, unstyled Stack/Row) keep `modifiers == null`.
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
    val a11yHint: String? = null,
    val a11yHeading: Boolean? = null,
    val a11yHidden: Boolean? = null,
    val transition: String? = null,
    val anim: String? = null,
    val matchId: String? = null,
    val on: MatchEvents? = null,
    val contextMenu: List<MatchButton>? = null,
    val swipeActions: MatchSwipeActions? = null,
    val priority: Double? = null,
    val fixedSize: MatchFixedSize? = null,
    val ignoresSafeArea: String? = null,
    val place: String? = null,
    val scrollEffect: String? = null,
    val popover: List<MatchNode>? = null,
    val actionSheet: MatchDialog? = null,
    val redacted: Boolean? = null,
    val sensory: String? = null,
    val badge: String? = null,
    val tint: String? = null,
    val hitTest: Boolean? = null,
    val blend: String? = null,
    val mask: String? = null,
    val loop: String? = null,
    val zoomId: String? = null,
    val linkUrl: String? = null,
    val gesture: MatchGesture? = null,
) {
    val chromeFlags: Int
        get() {
            var f = 0
            if (pad != null || padEdges != null || padX != null || padY != null || w != null || h != null ||
                minW != null || minH != null || maxH != null || fill == true ||
                offsetX != null || offsetY != null || surface != null || bg != null ||
                radius != null || radiusCorners != null || border != null || shadow != null || blur != null
            ) f = f or MatchChromeFlag.SURFACE
            if (opacity != null || rotate != null || scale != null || clip == true || z != null ||
                aspect != null || maxW != null || backdropBlur != null || disabled == true ||
                hidden == true || priority != null || fixedSize != null ||
                ignoresSafeArea != null || scrollEffect != null ||
                hitTest == false || blend != null || mask != null || loop != null
            ) f = f or MatchChromeFlag.GEOMETRY
            if (matchId != null || zoomId != null) f = f or MatchChromeFlag.MATCHED_GEO
            if (transition != null) f = f or MatchChromeFlag.TRANSITION
            if (anim != null) f = f or MatchChromeFlag.ANIM
            if (on != null || gesture != null) f = f or MatchChromeFlag.EVENTS
            if (!contextMenu.isNullOrEmpty()) f = f or MatchChromeFlag.CONTEXT_MENU
            if (swipeActions != null) f = f or MatchChromeFlag.SWIPE_ACTIONS
            if (!popover.isNullOrEmpty() || actionSheet != null || sensory != null) f = f or MatchChromeFlag.POPOVER_OR_SENSORY
            if (redacted == true || badge != null || tint != null ||
                a11yLabel != null || a11yHint != null || a11yHeading == true || a11yHidden == true
            ) f = f or MatchChromeFlag.A11Y_OR_MISC
            if (shadow != null || blur != null || offsetX != null || offsetY != null) f = f or MatchChromeFlag.VISUAL_FX
            if (border != null && border != "none") f = f or MatchChromeFlag.BORDER
            return f
        }
}

sealed interface MatchNodeKind {
    data class Stack(val v: MatchStack) : MatchNodeKind
    data class Row(val v: MatchRow) : MatchNodeKind
    data class Text(val v: MatchText) : MatchNodeKind
    data class Button(val v: MatchButton) : MatchNodeKind
    data class Input(val v: MatchInput) : MatchNodeKind
    data class Toggle(val v: MatchToggle) : MatchNodeKind
    data class Image(val v: MatchImage) : MatchNodeKind
    data class ListNode(val v: MatchList) : MatchNodeKind
    data class Chart(val v: MatchChart) : MatchNodeKind
    data class Slot(val v: MatchSlot) : MatchNodeKind
    data class Canvas(val v: MatchCanvas) : MatchNodeKind
    data class Unknown(val tag: String) : MatchNodeKind
}

class MatchNode(
    val kind: MatchNodeKind,
    val id: String? = null,
    val tone: String? = null,
    val modifiers: MatchNodeModifiers? = null,
) {
    val chromeFlags: Int = modifiers?.chromeFlags ?: 0

    // Lazily computed so decoding never pays an eager O(subtree) hash per node.
    private val structuralHash: Int by lazy {
        var h = 31 * chromeFlags + (id?.hashCode() ?: 0)
        h = 31 * h + (tone?.hashCode() ?: 0)
        h = 31 * h + kind.hashCode()
        h = 31 * h + (modifiers?.hashCode() ?: 0)
        h
    }

    // Inline accessors mirroring MatchWire.swift, so the engine port reads like the Swift.
    val tap: MatchTap? get() = modifiers?.tap
    val flex: Int? get() = modifiers?.flex
    val opacity: Double? get() = modifiers?.opacity
    val rotate: Double? get() = modifiers?.rotate
    val scale: Double? get() = modifiers?.scale
    val clip: Boolean? get() = modifiers?.clip
    val z: Double? get() = modifiers?.z
    val layer: String? get() = modifiers?.layer
    val aspect: Double? get() = modifiers?.aspect
    val maxW: Double? get() = modifiers?.maxW
    val backdropBlur: Double? get() = modifiers?.backdropBlur
    val pad: Double? get() = modifiers?.pad
    val padEdges: List<Double>? get() = modifiers?.padEdges
    val padX: Double? get() = modifiers?.padX
    val padY: Double? get() = modifiers?.padY
    val w: Double? get() = modifiers?.w
    val h: Double? get() = modifiers?.h
    val minW: Double? get() = modifiers?.minW
    val minH: Double? get() = modifiers?.minH
    val maxH: Double? get() = modifiers?.maxH
    val fill: Boolean? get() = modifiers?.fill
    val offsetX: Double? get() = modifiers?.offsetX
    val offsetY: Double? get() = modifiers?.offsetY
    val surface: String? get() = modifiers?.surface
    val bg: String? get() = modifiers?.bg
    val radius: Double? get() = modifiers?.radius
    val radiusCorners: List<Double>? get() = modifiers?.radiusCorners
    val border: String? get() = modifiers?.border
    val borderWidth: Double? get() = modifiers?.borderWidth
    val dashed: Boolean? get() = modifiers?.dashed
    val shadow: MatchShadow? get() = modifiers?.shadow
    val blur: Double? get() = modifiers?.blur
    val hidden: Boolean? get() = modifiers?.hidden
    val disabled: Boolean? get() = modifiers?.disabled
    val a11yLabel: String? get() = modifiers?.a11yLabel
    val a11yHint: String? get() = modifiers?.a11yHint
    val a11yHeading: Boolean? get() = modifiers?.a11yHeading
    val a11yHidden: Boolean? get() = modifiers?.a11yHidden
    val transition: String? get() = modifiers?.transition
    val anim: String? get() = modifiers?.anim
    val matchId: String? get() = modifiers?.matchId
    val on: MatchEvents? get() = modifiers?.on
    val contextMenu: List<MatchButton>? get() = modifiers?.contextMenu
    val swipeActions: MatchSwipeActions? get() = modifiers?.swipeActions
    val priority: Double? get() = modifiers?.priority
    val fixedSize: MatchFixedSize? get() = modifiers?.fixedSize
    val ignoresSafeArea: String? get() = modifiers?.ignoresSafeArea
    val place: String? get() = modifiers?.place
    val scrollEffect: String? get() = modifiers?.scrollEffect
    val popover: List<MatchNode>? get() = modifiers?.popover
    val actionSheet: MatchDialog? get() = modifiers?.actionSheet
    val redacted: Boolean? get() = modifiers?.redacted
    val sensory: String? get() = modifiers?.sensory
    val badge: String? get() = modifiers?.badge
    val tint: String? get() = modifiers?.tint
    val hitTest: Boolean? get() = modifiers?.hitTest
    val blend: String? get() = modifiers?.blend
    val mask: String? get() = modifiers?.mask
    val loop: String? get() = modifiers?.loop
    val zoomId: String? get() = modifiers?.zoomId
    val linkUrl: String? get() = modifiers?.linkUrl
    val gesture: MatchGesture? get() = modifiers?.gesture

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is MatchNode) return false
        if (chromeFlags != other.chromeFlags || id != other.id || tone != other.tone) return false
        return modifiers == other.modifiers && kind == other.kind
    }

    override fun hashCode(): Int = structuralHash
}

data class MatchWidgetMeta(
    val url: String? = null,
    val refreshMinutes: Double? = null,
    val accent: String? = null,
    val families: List<String>? = null,
    val pad: Double? = null,
    val family: String? = null,
)

data class MatchScreen(
    val v: Int = 1,
    val lead: MatchNode? = null,
    val peek: List<MatchNode> = emptyList(),
    val body: List<MatchNode> = emptyList(),
    val foot: List<MatchNode> = emptyList(),
    val vecs: Map<String, MatchVector>? = null,
    val dialog: MatchDialog? = null,
    val sheet: MatchSheet? = null,
    val bg: String? = null,
    val footFloat: Boolean? = null,
    val anim: Boolean? = null,
    val bleed: Boolean? = null,
    val scheme: String? = null,
    val tint: String? = null,
    val back: MatchNode? = null,
    val fit: Boolean? = null,
    val layout: String? = null,
    val head: List<MatchNode> = emptyList(),
    val scrollYAction: String? = null,
    val scrollStep: Double? = null,
    /** dp of scroll over which the floating title bar fades in; null keeps the bar inline. */
    val barOver: Double? = null,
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
    val widget: MatchWidgetMeta? = null,
)
