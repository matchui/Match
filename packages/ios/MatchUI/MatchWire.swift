import Foundation

// Synthesized wire model for Match UI's 12 orthogonal primitives:
// stack, row, text, button, input, toggle, image, list, sheet, dialog, chart, slot.
//
// Performance architecture:
// - `MatchNode` is a compact ~64-byte value type (down from 824 bytes) by boxing
//   rare universal modifiers into an immutable `MatchNodeModifiers?` class.
// - `chromeFlags` is a precomputed bitmask so the engine skips unused
//   chrome and gesture recognizers completely.
// - `structuralHash` enables O(1) fast-path rejection in `Equatable` diffs.

public struct MatchTap: Equatable, Hashable, Sendable {
    public let action: String
    public let arg: String
    public init(action: String, arg: String = "") { self.action = action; self.arg = arg }
}

public struct MatchText: Codable, Equatable, Hashable, Sendable {
    public let key: String?
    public let literal: String?
    public let spans: [MatchText]?
    public let style: String?
    public let tone: String?
    public let color: String?
    public let align: String?
    public let maxLines: Int?
    public let size: Double?
    public let weight: String?
    public let mono: Bool?
    public let fontFamily: String?
    public let italic: Bool?
    public let tracking: Double?
    public let leading: Double?
    public let casing: String?
    public let background: String?
    public let radius: Double?
    public let underline: Bool?
    public let strike: Bool?
    public let contentTransition: String?
    public let minScale: Double?
    public let selectable: Bool?
    public let markdown: Bool?
    public let timer: Double?
    public let timerStyle: String?
    public let gradient: String?
    /// One line that scrolls when it doesn't fit: rests, scrolls to its end, rests, starts again.
    public let marquee: Bool?
    /// A number the app formats in its own units and locale: `[kind, value, decimals, unit]`.
    public let num: [Double]?
    /// Values for the placeholders of `key`'s template.
    public let args: [MatchTextArg]?
    /// Template to use when the app has no string for `key`.
    public let fallback: String?
    /// A span's own tap: its words are a link inside the text.
    public let action: String?

    public init(
        key: String? = nil,
        literal: String? = nil,
        spans: [MatchText]? = nil,
        style: String? = nil,
        tone: String? = nil,
        color: String? = nil,
        align: String? = nil,
        maxLines: Int? = nil,
        size: Double? = nil,
        weight: String? = nil,
        mono: Bool? = nil,
        fontFamily: String? = nil,
        italic: Bool? = nil,
        tracking: Double? = nil,
        leading: Double? = nil,
        casing: String? = nil,
        background: String? = nil,
        radius: Double? = nil,
        underline: Bool? = nil,
        strike: Bool? = nil,
        contentTransition: String? = nil,
        minScale: Double? = nil,
        selectable: Bool? = nil,
        markdown: Bool? = nil,
        timer: Double? = nil,
        timerStyle: String? = nil,
        gradient: String? = nil,
        marquee: Bool? = nil,
        num: [Double]? = nil,
        args: [MatchTextArg]? = nil,
        fallback: String? = nil,
        action: String? = nil
    ) {
        self.action = action
        self.key = key; self.literal = literal; self.spans = spans; self.style = style
        self.tone = tone; self.color = color; self.align = align; self.maxLines = maxLines
        self.size = size; self.weight = weight; self.mono = mono; self.fontFamily = fontFamily
        self.italic = italic; self.tracking = tracking; self.leading = leading; self.casing = casing
        self.background = background; self.radius = radius; self.underline = underline
        self.strike = strike; self.contentTransition = contentTransition
        self.minScale = minScale; self.selectable = selectable; self.markdown = markdown
        self.timer = timer; self.timerStyle = timerStyle; self.gradient = gradient
        self.marquee = marquee
        self.num = num; self.args = args; self.fallback = fallback
    }

    enum CodingKeys: String, CodingKey {
        case key = "k", literal = "v", spans, style = "s", tone, color, align, maxLines = "ml", size = "sz", weight = "wt", mono, fontFamily = "ff", italic = "it", tracking = "tk", leading = "ld", casing = "cs", background = "bg", radius = "r", underline = "ul", strike = "st", contentTransition = "ct", minScale = "ms", selectable = "sel", markdown = "md", timer = "tm", timerStyle = "ts", gradient = "gr", marquee = "mq"
        case num = "n", args, fallback = "d", action = "a"
    }

    /// The app's words for a text that names a catalog key or a number instead of carrying a literal
    /// (its language, plural rules and units). Set once at launch, on the main thread; nil shows the key.
    public nonisolated(unsafe) static var resolver: ((MatchText) -> String)?

    /// Some of its words are a link.
    public var hasLinks: Bool { spans?.contains { $0.action != nil } == true }

    public var renderedString: String {
        if num != nil, let r = MatchText.resolver { return r(self) }
        if let spans, !spans.isEmpty { return spans.map(\.renderedString).joined() }
        if let literal { return literal }
        if key != nil, let r = MatchText.resolver { return r(self) }
        return key ?? ""
    }

    /// True when this text can render as a plain SwiftUI `Text` without constructing `AttributedString`.
    @inlinable
    public var isPlainText: Bool {
        (spans == nil || spans!.isEmpty) &&
        background == nil &&
        tracking == nil &&
        underline != true &&
        strike != true
    }
}

/// One placeholder value of a catalog template: a number, literal words, another key, a count, or a nested text.
public indirect enum MatchTextArg: Codable, Equatable, Hashable, Sendable {
    case num([Double])
    case literal(String)
    case key(String)
    case int(Int)
    case text(MatchText)

    private enum Keys: String, CodingKey { case n, v, k, i, text }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        if let v = try c.decodeIfPresent([Double].self, forKey: .n) { self = .num(v) }
        else if let v = try c.decodeIfPresent(String.self, forKey: .v) { self = .literal(v) }
        else if let v = try c.decodeIfPresent(String.self, forKey: .k) { self = .key(v) }
        else if let v = try c.decodeIfPresent(Double.self, forKey: .i) { self = .int(Int(v)) }
        else if let v = try c.decodeIfPresent(MatchText.self, forKey: .text) { self = .text(v) }
        else { throw DecodingError.dataCorrupted(.init(codingPath: c.codingPath, debugDescription: "empty text arg")) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .num(let v): try c.encode(v, forKey: .n)
        case .literal(let v): try c.encode(v, forKey: .v)
        case .key(let v): try c.encode(v, forKey: .k)
        case .int(let v): try c.encode(v, forKey: .i)
        case .text(let v): try c.encode(v, forKey: .text)
        }
    }
}

public struct MatchStack: Codable, Equatable, Sendable {
    public let dir: String?
    public let gap: Double?
    public let align: String?
    public let pad: Double?
    public let padX: Double?
    public let padY: Double?
    public let surface: String?
    public let bg: String?
    public let radius: Double?
    public let w: Double?
    public let h: Double?
    public let border: String?
    public let borderWidth: Double?
    public let dashed: Bool?
    public let bleed: Bool?
    public let fill: Bool?
    public let offsetX: Double?
    public let offsetY: Double?
    public let isSection: Bool?
    public let disclosure: Bool?
    public let sectionHeader: MatchText?
    public let sectionFooter: MatchText?
    public let children: [MatchNode]?

    public init(
        dir: String? = nil, gap: Double? = nil, align: String? = nil,
        pad: Double? = nil, padX: Double? = nil, padY: Double? = nil,
        surface: String? = nil, bg: String? = nil, radius: Double? = nil,
        w: Double? = nil, h: Double? = nil, border: String? = nil,
        borderWidth: Double? = nil, dashed: Bool? = nil, bleed: Bool? = nil,
        fill: Bool? = nil, offsetX: Double? = nil, offsetY: Double? = nil,
        isSection: Bool? = nil, disclosure: Bool? = nil, sectionHeader: MatchText? = nil, sectionFooter: MatchText? = nil,
        children: [MatchNode]? = nil
    ) {
        self.dir = dir; self.gap = gap; self.align = align
        self.pad = pad; self.padX = padX; self.padY = padY
        self.surface = surface; self.bg = bg; self.radius = radius
        self.w = w; self.h = h; self.border = border
        self.borderWidth = borderWidth; self.dashed = dashed; self.bleed = bleed
        self.fill = fill; self.offsetX = offsetX; self.offsetY = offsetY
        self.isSection = isSection; self.disclosure = disclosure; self.sectionHeader = sectionHeader; self.sectionFooter = sectionFooter
        self.children = children
    }

    enum CodingKeys: String, CodingKey {
        case dir, gap, align, pad, padX = "px", padY = "py", surface = "sf", bg, radius = "r", w, h, border = "bd", borderWidth = "bw", dashed = "dash", bleed, fill, offsetX = "ox", offsetY = "oy", isSection = "sec", disclosure = "disc", sectionHeader = "hd", sectionFooter = "ft", children = "c"
    }
}

public struct MatchRow: Codable, Equatable, Sendable {
    public let gap: Double?
    public let fit: String?
    public let valign: String?
    public let justify: String?
    public let pad: Double?
    public let padX: Double?
    public let padY: Double?
    public let surface: String?
    public let bg: String?
    public let radius: Double?
    public let border: String?
    public let borderWidth: Double?
    public let w: Double?
    public let h: Double?
    public let fill: Bool?
    public let offsetX: Double?
    public let offsetY: Double?
    public let children: [MatchNode]?

    public init(
        gap: Double? = nil, fit: String? = nil, valign: String? = nil, justify: String? = nil,
        pad: Double? = nil, padX: Double? = nil, padY: Double? = nil,
        surface: String? = nil, bg: String? = nil, radius: Double? = nil,
        border: String? = nil, borderWidth: Double? = nil, w: Double? = nil, h: Double? = nil,
        fill: Bool? = nil, offsetX: Double? = nil, offsetY: Double? = nil,
        children: [MatchNode]? = nil
    ) {
        self.gap = gap; self.fit = fit; self.valign = valign; self.justify = justify
        self.pad = pad; self.padX = padX; self.padY = padY
        self.surface = surface; self.bg = bg; self.radius = radius
        self.border = border; self.borderWidth = borderWidth; self.w = w; self.h = h
        self.fill = fill; self.offsetX = offsetX; self.offsetY = offsetY
        self.children = children
    }

    enum CodingKeys: String, CodingKey {
        case gap, fit, valign = "va", justify, pad, padX = "px", padY = "py", surface = "sf", bg, radius = "r", border = "bd", borderWidth = "bw", w, h, fill, offsetX = "ox", offsetY = "oy", children = "c"
    }
}

public struct MatchShareSpec: Codable, Equatable, Sendable {
    public let text: String?
    public let url: String?
    public init(text: String? = nil, url: String? = nil) { self.text = text; self.url = url }
}

public struct MatchButton: Codable, Equatable, Sendable {
    public let action: String?
    public let arg: String?
    public let label: MatchText?
    public let icon: String?
    public let trailingIcon: String?
    public let style: String?
    public let lit: Bool?
    public let off: Bool?
    public let busy: Bool?
    public let fill: Bool?
    public let surface: String?
    public let tone: String?
    public let bg: String?
    public let color: String?
    public let border: String?
    public let radius: Double?
    public let w: Double?
    public let h: Double?
    public let pad: Double?
    public let padX: Double?
    public let padY: Double?
    public let items: [MatchButton]?
    public let compact: Bool?
    /// How a button with `items` draws its label ("fill", "chip", "link", "circle").
    public let menuStyle: String?
    public let href: String?
    public let share: MatchShareSpec?
    public let holdMs: Double?
    public let holdColor: String?
    public let holdLabel: MatchText?
    public let children: [MatchNode]?

    public init(
        action: String? = nil, arg: String? = nil, label: MatchText? = nil,
        icon: String? = nil, trailingIcon: String? = nil, style: String? = nil,
        lit: Bool? = nil, off: Bool? = nil, busy: Bool? = nil, fill: Bool? = nil,
        surface: String? = nil, tone: String? = nil, bg: String? = nil, color: String? = nil,
        border: String? = nil, radius: Double? = nil, w: Double? = nil, h: Double? = nil,
        pad: Double? = nil, padX: Double? = nil, padY: Double? = nil,
        items: [MatchButton]? = nil, compact: Bool? = nil, href: String? = nil,
        share: MatchShareSpec? = nil, holdMs: Double? = nil, holdColor: String? = nil,
        holdLabel: MatchText? = nil, children: [MatchNode]? = nil
    ,
        menuStyle: String? = nil
    ) {
        self.action = action; self.arg = arg; self.label = label
        self.menuStyle = menuStyle
        self.icon = icon; self.trailingIcon = trailingIcon; self.style = style
        self.lit = lit; self.off = off; self.busy = busy; self.fill = fill
        self.surface = surface; self.tone = tone; self.bg = bg; self.color = color
        self.border = border; self.radius = radius; self.w = w; self.h = h
        self.pad = pad; self.padX = padX; self.padY = padY
        self.items = items; self.compact = compact; self.href = href
        self.share = share; self.holdMs = holdMs; self.holdColor = holdColor
        self.holdLabel = holdLabel; self.children = children
    }

    public var tap: MatchTap? { action.map { MatchTap(action: $0, arg: arg ?? "") } }

    enum CodingKeys: String, CodingKey {
        case action = "a", arg = "x", label, icon = "i", trailingIcon = "ti", style = "s", lit, off, busy, fill, surface = "sf", tone, bg, color, border = "bd", radius = "r", w, h, pad, padX = "px", padY = "py", items, compact, menuStyle = "ms", href, share = "shr", holdMs = "hm", holdColor = "hc", holdLabel = "hl", children = "c"
    }
}

public struct MatchChoiceItem: Codable, Equatable, Sendable {
    public let x: String
    public let label: MatchText
    public let on: Bool?
    public init(x: String, label: MatchText, on: Bool? = nil) { self.x = x; self.label = label; self.on = on }
}

public struct MatchInput: Codable, Equatable, Sendable {
    public let label: MatchText?
    public let placeholder: MatchText?
    public let value: String?
    public let kind: String?
    public let off: Bool?
    public let live: Bool?
    public let focus: Bool?
    public let min: Double?
    public let max: Double?
    public let step: Double?
    public let items: [MatchChoiceItem]?
    public let pickStyle: String?
    public let submitLabel: String?
    public let contentType: String?
    public let autoCorrect: Bool?
    public let autoCap: String?
    public let keyboardDone: Bool?
    public let bg: String?
    public let color: String?
    public let radius: Int?
    public let size: Int?

    public init(
        label: MatchText? = nil, placeholder: MatchText? = nil, value: String? = nil,
        kind: String? = nil, off: Bool? = nil, live: Bool? = nil, focus: Bool? = nil,
        min: Double? = nil, max: Double? = nil, step: Double? = nil,
        items: [MatchChoiceItem]? = nil, pickStyle: String? = nil, submitLabel: String? = nil,
        contentType: String? = nil, autoCorrect: Bool? = nil, autoCap: String? = nil, keyboardDone: Bool? = nil,
        bg: String? = nil, color: String? = nil, radius: Int? = nil, size: Int? = nil
    ) {
        self.label = label; self.placeholder = placeholder; self.value = value
        self.kind = kind; self.off = off; self.live = live; self.focus = focus
        self.min = min; self.max = max; self.step = step
        self.items = items; self.pickStyle = pickStyle; self.submitLabel = submitLabel
        self.contentType = contentType; self.autoCorrect = autoCorrect; self.autoCap = autoCap; self.keyboardDone = keyboardDone
        self.bg = bg; self.color = color; self.radius = radius; self.size = size
    }

    enum CodingKeys: String, CodingKey {
        case label, placeholder = "ph", value = "v", kind, off, live, focus = "foc", min, max, step, items, pickStyle = "ps", submitLabel = "sl", contentType = "ct", autoCorrect = "ac", autoCap = "cap", keyboardDone = "kd", bg, color, radius = "r", size = "sz"
    }
}

public struct MatchToggle: Codable, Equatable, Sendable {
    public let on: Bool
    public let label: MatchText
    public let off: Bool?
    public init(on: Bool, label: MatchText, off: Bool? = nil) { self.on = on; self.label = label; self.off = off }
}

public struct MatchImage: Codable, Equatable, Sendable {
    public let url: String?
    public let icon: String?
    public let sfSymbol: String?
    public let initials: String?
    public let hue: Int?
    public let fit: String?
    public let fill: Bool?
    public let ratio: Double?
    public let w: Double?
    public let h: Double?
    public let size: Double?
    public let radius: Double?
    public let rot: Double?
    public let color: String?
    public let colors: [String]?
    public let mode: String?
    public let effect: String?
    public let variableValue: Double?
    public let ring: Bool?
    public let dot: Bool?
    public let blur: Int?
    public let weight: String?
    public let vec: String?

    public init(
        url: String? = nil, icon: String? = nil, sfSymbol: String? = nil,
        initials: String? = nil, hue: Int? = nil, fit: String? = nil, fill: Bool? = nil,
        ratio: Double? = nil, w: Double? = nil, h: Double? = nil, size: Double? = nil,
        radius: Double? = nil, rot: Double? = nil, color: String? = nil, colors: [String]? = nil,
        mode: String? = nil, effect: String? = nil, variableValue: Double? = nil, ring: Bool? = nil, dot: Bool? = nil,
        blur: Int? = nil, weight: String? = nil, vec: String? = nil
    ) {
        self.url = url; self.icon = icon; self.sfSymbol = sfSymbol
        self.initials = initials; self.hue = hue; self.fit = fit; self.fill = fill
        self.ratio = ratio; self.w = w; self.h = h; self.size = size
        self.radius = radius; self.rot = rot; self.color = color; self.colors = colors
        self.mode = mode; self.effect = effect; self.variableValue = variableValue; self.ring = ring; self.dot = dot
        self.blur = blur; self.weight = weight; self.vec = vec
    }

    enum CodingKeys: String, CodingKey {
        case url, icon = "i", sfSymbol = "sf", initials = "ini", hue, fit, fill, ratio = "rat", w, h, size = "sz", radius = "r", rot, color, colors = "cls", mode = "md", effect = "fx", variableValue = "vv", ring, dot, blur, weight = "wt", vec
    }
}

public struct MatchList: Codable, Equatable, Sendable {
    public let dir: String?
    public let cols: [Int]?
    public let minItemW: Double?
    public let gap: Double?
    public let snap: String?
    public let peek: Double?
    public let itemWidth: String?
    public let index: Int?
    public let indexAction: String?
    public let style: String?
    public let sticky: Bool?
    public let hideSeparator: Bool?
    public let effect: String?
    public let anchor: String?
    public let scrollTo: String?
    public let deleteAction: String?
    public let moveAction: String?
    public let children: [MatchNode]?

    public init(
        dir: String? = nil, cols: [Int]? = nil, minItemW: Double? = nil, gap: Double? = nil,
        snap: String? = nil, peek: Double? = nil, itemWidth: String? = nil,
        index: Int? = nil, indexAction: String? = nil, style: String? = nil,
        sticky: Bool? = nil, hideSeparator: Bool? = nil, effect: String? = nil, anchor: String? = nil,
        scrollTo: String? = nil, deleteAction: String? = nil, moveAction: String? = nil,
        children: [MatchNode]? = nil
    ) {
        self.dir = dir; self.cols = cols; self.minItemW = minItemW; self.gap = gap
        self.snap = snap; self.peek = peek; self.itemWidth = itemWidth
        self.index = index; self.indexAction = indexAction; self.style = style
        self.sticky = sticky; self.hideSeparator = hideSeparator; self.effect = effect; self.anchor = anchor
        self.scrollTo = scrollTo; self.deleteAction = deleteAction; self.moveAction = moveAction
        self.children = children
    }

    enum CodingKeys: String, CodingKey {
        case dir, cols, minItemW = "miw", gap, snap, peek = "pk", itemWidth = "iw", index = "ix", indexAction = "ia", style = "s", sticky = "st", hideSeparator = "hsep", effect = "fx", anchor = "anc", scrollTo = "sct", deleteAction = "da", moveAction = "ma", children = "c"
    }
}

public enum MatchChartDomain: Codable, Equatable, Sendable {
    case range(Double, Double)
    case padded

    public init(from decoder: Decoder) throws {
        if let arr = try? [Double](from: decoder), arr.count >= 2 {
            self = .range(arr[0], arr[1])
        } else if let raw = try? String(from: decoder), raw == "p" {
            self = .padded
        } else {
            self = .padded
        }
    }

    public func encode(to encoder: Encoder) throws {}
}

public struct MatchChartSeries: Codable, Equatable, Sendable {
    public let name: String?
    public let points: [Double]
    public let color: String?
    public init(name: String? = nil, points: [Double], color: String? = nil) {
        self.name = name; self.points = points; self.color = color
    }
}

/// A stretch of a line chart drawn in its own colour: points `from`...`to` (indices, inclusive).
/// The line takes the colour at full opacity; an area chart fills under the stretch with it as given.
/// `dash` draws the stretch's line dashed (a gap with no readings, say).
public struct MatchChartSegment: Codable, Equatable, Sendable {
    public let from: Int
    public let to: Int
    public let color: String
    public let dash: Bool?
    public init(from: Int, to: Int, color: String, dash: Bool? = nil) {
        self.from = from; self.to = to; self.color = color; self.dash = dash
    }
    enum CodingKeys: String, CodingKey { case from = "f", to = "t", color = "c", dash = "d" }
}

/// A horizontal band behind a line chart: y values `from`...`to` in the data's units, filled with
/// `color` (a fully opaque colour is drawn faint), `label` at its trailing edge.
public struct MatchChartBand: Codable, Equatable, Sendable {
    public let from: Double
    public let to: Double
    public let color: String?
    public let label: String?
    public init(from: Double, to: Double, color: String? = nil, label: String? = nil) {
        self.from = from; self.to = to; self.color = color; self.label = label
    }
    enum CodingKeys: String, CodingKey { case from = "f", to = "t", color = "c", label = "l" }
}

public struct MatchChart: Codable, Equatable, Sendable {
    public let kind: String?
    public let value: Double?
    public let points: [Double]?
    public let series: [MatchChartSeries]?
    public let xLabels: [String]?
    public let yLabels: [String]?
    public let h: Double?
    public let size: Double?
    public let strokeWidth: Double?
    public let sweep: Double?
    public let color: String?
    public let bg: String?
    public let grid: Int?
    public let dot: Bool?
    public let domain: MatchChartDomain?
    public let axis: String?
    public let area: Bool?
    public let selectAction: String?
    public let children: [MatchNode]?
    /// Stretches of the line in their own colour (`chart.segments`).
    public let segments: [MatchChartSegment]?
    /// Horizontal bands behind the line (`chart.bands`).
    public let bands: [MatchChartBand]?
    /// The callout's text for each point while a finger scrubs (`chart.scrub`); "\n" breaks a line.
    public let scrubLabels: [String]?
    /// Fired with the scrubbed point's index as it changes, and "-1" when the finger lifts.
    public let scrubAction: String?

    public init(
        kind: String? = nil, value: Double? = nil, points: [Double]? = nil,
        series: [MatchChartSeries]? = nil, xLabels: [String]? = nil, yLabels: [String]? = nil,
        h: Double? = nil, size: Double? = nil, strokeWidth: Double? = nil, sweep: Double? = nil,
        color: String? = nil, bg: String? = nil, grid: Int? = nil, dot: Bool? = nil,
        domain: MatchChartDomain? = nil, axis: String? = nil, area: Bool? = nil,
        selectAction: String? = nil, children: [MatchNode]? = nil,
        segments: [MatchChartSegment]? = nil, bands: [MatchChartBand]? = nil,
        scrubLabels: [String]? = nil, scrubAction: String? = nil
    ) {
        self.kind = kind; self.value = value; self.points = points
        self.series = series; self.xLabels = xLabels; self.yLabels = yLabels
        self.h = h; self.size = size; self.strokeWidth = strokeWidth; self.sweep = sweep
        self.color = color; self.bg = bg; self.grid = grid; self.dot = dot
        self.domain = domain; self.axis = axis; self.area = area
        self.selectAction = selectAction; self.children = children
        self.segments = segments; self.bands = bands
        self.scrubLabels = scrubLabels; self.scrubAction = scrubAction
    }

    /// Scrubbing is on when the chart has callout labels or a scrub action.
    public var scrubs: Bool { scrubAction != nil || !(scrubLabels ?? []).isEmpty }

    enum CodingKeys: String, CodingKey {
        case kind, value = "v", points = "pts", series = "ser", xLabels = "xl", yLabels = "yl", h, size = "sz", strokeWidth = "bw", sweep = "swp", color, bg, grid, dot, domain = "dom", axis = "ax", area, selectAction = "sa", children = "c"
        case segments = "seg", bands = "bnd", scrubLabels = "scl", scrubAction = "ska"
    }
}

public struct MatchSlot: Codable, Equatable, Sendable {
    public let name: String
    public let label: MatchText?
    public let state: String?
    public let form: String?
    public let value: Double?
    public let box: [Double]?
    public let props: [String: String]?

    public init(
        name: String, label: MatchText? = nil, state: String? = nil,
        form: String? = nil, value: Double? = nil, box: [Double]? = nil,
        props: [String: String]? = nil
    ) {
        self.name = name; self.label = label; self.state = state
        self.form = form; self.value = value; self.box = box; self.props = props
    }

    enum CodingKeys: String, CodingKey {
        case name = "slot", label, state, form = "x", value = "n", box, props = "p"
    }
}

/// `t:"canvas"`: the drawing's program (MUCanvasCore.swift), and the nodes placed on it.
public struct MatchCanvas: Codable, Equatable, Sendable {
    public let program: String
    public let children: [MatchNode]?

    public init(program: String, children: [MatchNode]? = nil) {
        self.program = program; self.children = children
    }

    enum CodingKeys: String, CodingKey {
        case program = "cv", children = "c"
    }
}

public struct MatchDialog: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText
    public let body: MatchText?
    public let style: String?
    public let actions: [MatchButton]
    public let dismiss: String

    public init(id: String, title: MatchText, body: MatchText? = nil, style: String? = nil, actions: [MatchButton], dismiss: String) {
        self.id = id; self.title = title; self.body = body; self.style = style; self.actions = actions; self.dismiss = dismiss
    }

    enum CodingKeys: String, CodingKey { case id, title, body, style = "s", actions, dismiss }
}

public enum MatchSheetDetent: Codable, Equatable, Sendable {
    case medium
    case large
    case fraction(Double)

    public init(from decoder: Decoder) throws {
        if let s = try? String(from: decoder) {
            self = s == "medium" ? .medium : .large
        } else if let f = try? Double(from: decoder) {
            self = .fraction(f)
        } else {
            self = .large
        }
    }

    public func encode(to encoder: Encoder) throws {}
}

public struct MatchSheet: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText?
    public let bg: String?
    public let bleed: Bool?
    public let detents: [MatchSheetDetent]?
    public let cover: Bool?
    public let dismissDisabled: Bool?
    public let cornerRadius: Double?
    public let zoomId: String?
    public let body: [MatchNode]
    public let foot: [MatchNode]
    public let dismiss: String

    public init(
        id: String, title: MatchText? = nil, bg: String? = nil, bleed: Bool? = nil,
        detents: [MatchSheetDetent]? = nil, cover: Bool? = nil,
        dismissDisabled: Bool? = nil, cornerRadius: Double? = nil, zoomId: String? = nil,
        body: [MatchNode], foot: [MatchNode], dismiss: String
    ) {
        self.id = id; self.title = title; self.bg = bg; self.bleed = bleed
        self.detents = detents; self.cover = cover
        self.dismissDisabled = dismissDisabled; self.cornerRadius = cornerRadius; self.zoomId = zoomId
        self.body = body; self.foot = foot; self.dismiss = dismiss
    }

    enum CodingKeys: String, CodingKey { case id, title, bg, bleed, detents = "dt", cover = "cv", dismissDisabled = "dd", cornerRadius = "cr", zoomId = "zm", body, foot, dismiss }
}

public struct MatchToolbar: Codable, Equatable, Sendable {
    public let lead: [MatchNode]?
    public let trail: [MatchNode]?
    public let bottom: [MatchNode]?

    public init(lead: [MatchNode]? = nil, trail: [MatchNode]? = nil, bottom: [MatchNode]? = nil) {
        self.lead = lead; self.trail = trail; self.bottom = bottom
    }

    enum CodingKeys: String, CodingKey { case lead = "l", trail = "t", bottom = "b" }
}

public struct MatchSearch: Codable, Equatable, Sendable {
    public let value: String
    public let prompt: MatchText?
    public let action: String

    public init(value: String, prompt: MatchText? = nil, action: String) {
        self.value = value; self.prompt = prompt; self.action = action
    }

    enum CodingKeys: String, CodingKey { case value = "v", prompt = "ph", action = "a" }
}

public struct MatchTabItem: Codable, Equatable, Sendable {
    public let x: String
    public let label: MatchText
    public let icon: String
    public let badge: String?
    /// What VoiceOver says, for a tab that shows only its icon.
    public let a11yLabel: String?

    public init(x: String, label: MatchText, icon: String, badge: String? = nil, a11yLabel: String? = nil) {
        self.x = x; self.label = label; self.icon = icon; self.badge = badge; self.a11yLabel = a11yLabel
    }

    enum CodingKeys: String, CodingKey { case x, label, icon = "i", badge, a11yLabel = "al" }
}

public struct MatchPage: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText?
    public let titleMode: String?
    public let toolbar: MatchToolbar?
    public let bg: String?
    public let bleed: Bool?
    public let backAction: String?
    public let zoomId: String?
    public let refreshAction: String?
    public let layout: String?
    public let body: [MatchNode]
    public let foot: [MatchNode]?

    public init(
        id: String, title: MatchText? = nil, titleMode: String? = nil, toolbar: MatchToolbar? = nil,
        bg: String? = nil, bleed: Bool? = nil, backAction: String? = nil, zoomId: String? = nil,
        refreshAction: String? = nil, layout: String? = nil, body: [MatchNode], foot: [MatchNode]? = nil
    ) {
        self.id = id; self.title = title; self.titleMode = titleMode; self.toolbar = toolbar
        self.bg = bg; self.bleed = bleed; self.backAction = backAction; self.zoomId = zoomId
        self.refreshAction = refreshAction; self.layout = layout; self.body = body; self.foot = foot
    }

    enum CodingKeys: String, CodingKey { case id, title = "tt", titleMode = "tm", toolbar = "tb", bg, bleed, backAction = "back", zoomId = "zm", refreshAction = "rf", layout = "lay", body, foot }
}

public struct MatchShadow: Codable, Equatable, Sendable {
    public let y: Double
    public let blur: Double
    public let color: String?

    public init(y: Double, blur: Double, color: String? = nil) {
        self.y = y; self.blur = blur; self.color = color
    }

    public init(from decoder: Decoder) throws {
        if let preset = try? String(from: decoder) {
            if preset == "lifted" { y = 10; blur = 24; color = "rgba(0,0,0,0.38)" }
            else { y = 4; blur = 12; color = "rgba(0,0,0,0.22)" }
        } else {
            let c = try decoder.container(keyedBy: Keys.self)
            y = (try? c.decodeIfPresent(Double.self, forKey: .y)) ?? 4
            blur = (try? c.decodeIfPresent(Double.self, forKey: .b)) ?? 12
            color = try? c.decodeIfPresent(String.self, forKey: .c)
        }
    }

    private enum Keys: String, CodingKey { case y, b, c }
    public func encode(to encoder: Encoder) throws {}
}

public struct MatchEvents: Codable, Equatable, Sendable {
    public let longPress: String?
    public let doubleTap: String?
    public let appear: String?
    public let disappear: String?
    public let dragEnd: String?

    public init(longPress: String? = nil, doubleTap: String? = nil, appear: String? = nil, disappear: String? = nil, dragEnd: String? = nil) {
        self.longPress = longPress; self.doubleTap = doubleTap; self.appear = appear; self.disappear = disappear; self.dragEnd = dragEnd
    }

    enum CodingKeys: String, CodingKey { case longPress = "lp", doubleTap = "dt", appear = "ap", disappear = "dis", dragEnd = "dg" }
}

public struct MatchSwipeActions: Codable, Equatable, Sendable {
    public let leading: [MatchButton]?
    public let trailing: [MatchButton]?

    public init(leading: [MatchButton]? = nil, trailing: [MatchButton]? = nil) {
        self.leading = leading; self.trailing = trailing
    }

    enum CodingKeys: String, CodingKey { case leading = "l", trailing = "t" }
}

public enum MatchFixedSize: Codable, Equatable, Sendable {
    case both
    case horizontal
    case vertical

    public init(from decoder: Decoder) throws {
        if let b = try? Bool(from: decoder), b { self = .both; return }
        if let s = try? String(from: decoder) {
            if s == "h" { self = .horizontal; return }
            if s == "v" { self = .vertical; return }
        }
        self = .both
    }

    public func encode(to encoder: Encoder) throws {}
}

// MARK: - Chrome Bitmask & Boxed Modifiers

public struct MatchChromeFlags: OptionSet, Equatable, Sendable {
    public let rawValue: UInt16
    public init(rawValue: UInt16) { self.rawValue = rawValue }

    public static let surface          = MatchChromeFlags(rawValue: 1 << 0)
    public static let geometry         = MatchChromeFlags(rawValue: 1 << 1)
    public static let matchedGeo       = MatchChromeFlags(rawValue: 1 << 2)
    public static let transition       = MatchChromeFlags(rawValue: 1 << 3)
    public static let anim             = MatchChromeFlags(rawValue: 1 << 4)
    public static let events           = MatchChromeFlags(rawValue: 1 << 5)
    public static let contextMenu      = MatchChromeFlags(rawValue: 1 << 6)
    public static let swipeActions     = MatchChromeFlags(rawValue: 1 << 7)
    public static let popoverOrSensory = MatchChromeFlags(rawValue: 1 << 8)
    public static let a11yOrMisc       = MatchChromeFlags(rawValue: 1 << 9)
    public static let visualFx         = MatchChromeFlags(rawValue: 1 << 10)
    public static let border           = MatchChromeFlags(rawValue: 1 << 11)

    public static let outerMask: MatchChromeFlags = [
        .geometry, .matchedGeo, .transition, .anim, .events,
        .contextMenu, .swipeActions, .popoverOrSensory, .a11yOrMisc
    ]

    @inlinable public var hasSurface: Bool { contains(.surface) }
    @inlinable public var hasOuterChrome: Bool { !intersection(.outerMask).isEmpty }
}

/// Immutable boxed storage for all optional universal modifiers.
/// Plain nodes (Text, Icon, Spacer, unstyled Stack/Row) keep `modifiers == nil` (0 extra bytes).
public final class MatchNodeModifiers: Equatable, Sendable {
    public let tap: MatchTap?
    public let flex: Int?
    public let opacity: Double?
    public let rotate: Double?
    public let scale: Double?
    public let clip: Bool?
    public let z: Double?
    public let layer: String?
    public let aspect: Double?
    public let maxW: Double?
    public let backdropBlur: Double?
    // P1: Universal modifiers
    public let pad: Double?
    public let padEdges: [Double]?
    public let padX: Double?
    public let padY: Double?
    public let w: Double?
    public let h: Double?
    public let minW: Double?
    public let minH: Double?
    public let maxH: Double?
    public let fill: Bool?
    public let offsetX: Double?
    public let offsetY: Double?
    public let surface: String?
    public let bg: String?
    public let radius: Double?
    public let radiusCorners: [Double]?
    public let border: String?
    public let borderWidth: Double?
    public let dashed: Bool?
    public let shadow: MatchShadow?
    public let blur: Double?
    public let hidden: Bool?
    public let disabled: Bool?
    public let a11yLabel: String?
    public let a11yHint: String?
    public let a11yHeading: Bool?
    public let a11yHidden: Bool?
    // P2: Identity & motion
    public let transition: String?
    public let anim: String?
    public let matchId: String?
    // P3: General events, contextMenu, swipeActions
    public let on: MatchEvents?
    public let contextMenu: [MatchButton]?
    public let swipeActions: MatchSwipeActions?
    // P8: Layout extras
    public let priority: Double?
    public let fixedSize: MatchFixedSize?
    public let ignoresSafeArea: String?
    public let place: String?
    // Wave 2 (W3, W5, W6)
    public let scrollEffect: String?
    public let popover: [MatchNode]?
    public let actionSheet: MatchDialog?
    public let redacted: Bool?
    public let sensory: String?
    public let badge: String?
    public let tint: String?
    // High-coverage SwiftUI extensions
    public let hitTest: Bool?
    public let blend: String?
    public let mask: String?
    public let loop: String?
    public let zoomId: String?
    /// Deep-link URL for widget nodes (iOS WidgetKit `Link` / Android `PendingIntent`).
    public let linkUrl: String?
    public let gesture: MatchGesture?

    public init(
        tap: MatchTap? = nil, flex: Int? = nil, opacity: Double? = nil, rotate: Double? = nil,
        scale: Double? = nil, clip: Bool? = nil, z: Double? = nil, layer: String? = nil,
        aspect: Double? = nil, maxW: Double? = nil, backdropBlur: Double? = nil,
        pad: Double? = nil, padEdges: [Double]? = nil, padX: Double? = nil, padY: Double? = nil,
        w: Double? = nil, h: Double? = nil, minW: Double? = nil, minH: Double? = nil, maxH: Double? = nil,
        fill: Bool? = nil, offsetX: Double? = nil, offsetY: Double? = nil,
        surface: String? = nil, bg: String? = nil, radius: Double? = nil, radiusCorners: [Double]? = nil,
        border: String? = nil, borderWidth: Double? = nil, dashed: Bool? = nil,
        shadow: MatchShadow? = nil, blur: Double? = nil, hidden: Bool? = nil, disabled: Bool? = nil,
        a11yLabel: String? = nil, a11yHint: String? = nil, a11yHeading: Bool? = nil, a11yHidden: Bool? = nil,
        transition: String? = nil, anim: String? = nil, matchId: String? = nil,
        on: MatchEvents? = nil, contextMenu: [MatchButton]? = nil, swipeActions: MatchSwipeActions? = nil,
        priority: Double? = nil, fixedSize: MatchFixedSize? = nil, ignoresSafeArea: String? = nil, place: String? = nil,
        scrollEffect: String? = nil, popover: [MatchNode]? = nil, actionSheet: MatchDialog? = nil, redacted: Bool? = nil,
        sensory: String? = nil, badge: String? = nil, tint: String? = nil,
        hitTest: Bool? = nil, blend: String? = nil, mask: String? = nil, loop: String? = nil, zoomId: String? = nil,
        linkUrl: String? = nil, gesture: MatchGesture? = nil
    ) {
        self.gesture = gesture
        self.tap = tap; self.flex = flex; self.opacity = opacity; self.rotate = rotate
        self.scale = scale; self.clip = clip; self.z = z; self.layer = layer
        self.aspect = aspect; self.maxW = maxW; self.backdropBlur = backdropBlur
        self.pad = pad; self.padEdges = padEdges; self.padX = padX; self.padY = padY
        self.w = w; self.h = h; self.minW = minW; self.minH = minH; self.maxH = maxH
        self.fill = fill; self.offsetX = offsetX; self.offsetY = offsetY
        self.surface = surface; self.bg = bg; self.radius = radius; self.radiusCorners = radiusCorners
        self.border = border; self.borderWidth = borderWidth; self.dashed = dashed
        self.shadow = shadow; self.blur = blur; self.hidden = hidden; self.disabled = disabled
        self.a11yLabel = a11yLabel; self.a11yHint = a11yHint; self.a11yHeading = a11yHeading; self.a11yHidden = a11yHidden
        self.transition = transition; self.anim = anim; self.matchId = matchId
        self.on = on; self.contextMenu = contextMenu; self.swipeActions = swipeActions
        self.priority = priority; self.fixedSize = fixedSize; self.ignoresSafeArea = ignoresSafeArea; self.place = place
        self.scrollEffect = scrollEffect; self.popover = popover; self.actionSheet = actionSheet; self.redacted = redacted
        self.sensory = sensory; self.badge = badge; self.tint = tint
        self.hitTest = hitTest; self.blend = blend; self.mask = mask; self.loop = loop; self.zoomId = zoomId
        self.linkUrl = linkUrl
    }

    public var chromeFlags: MatchChromeFlags {
        var f = MatchChromeFlags()
        if pad != nil || padEdges != nil || padX != nil || padY != nil || w != nil || h != nil ||
            minW != nil || minH != nil || maxH != nil || fill == true ||
            offsetX != nil || offsetY != nil || surface != nil || bg != nil ||
            radius != nil || radiusCorners != nil || border != nil || shadow != nil || blur != nil {
            f.insert(.surface)
        }
        if opacity != nil || rotate != nil || scale != nil || clip == true || z != nil ||
            aspect != nil || maxW != nil || backdropBlur != nil || disabled == true ||
            hidden == true || priority != nil || fixedSize != nil ||
            ignoresSafeArea != nil || scrollEffect != nil ||
            hitTest == false || blend != nil || mask != nil || loop != nil {
            f.insert(.geometry)
        }
        if matchId != nil || zoomId != nil { f.insert(.matchedGeo) }
        if transition != nil { f.insert(.transition) }
        if anim != nil { f.insert(.anim) }
        if on != nil || gesture != nil { f.insert(.events) }
        if let cm = contextMenu, !cm.isEmpty { f.insert(.contextMenu) }
        if swipeActions != nil { f.insert(.swipeActions) }
        if (popover != nil && !popover!.isEmpty) || actionSheet != nil || sensory != nil { f.insert(.popoverOrSensory) }
        if redacted == true || badge != nil || tint != nil ||
            a11yLabel != nil || a11yHint != nil || a11yHeading == true || a11yHidden == true {
            f.insert(.a11yOrMisc)
        }
        if shadow != nil || blur != nil || offsetX != nil || offsetY != nil {
            f.insert(.visualFx)
        }
        if let bd = border, bd != "none" {
            f.insert(.border)
        }
        return f
    }

    public static func == (lhs: MatchNodeModifiers, rhs: MatchNodeModifiers) -> Bool {
        if lhs === rhs { return true }
        return lhs.tap == rhs.tap && lhs.flex == rhs.flex && lhs.opacity == rhs.opacity &&
            lhs.rotate == rhs.rotate && lhs.scale == rhs.scale && lhs.clip == rhs.clip &&
            lhs.z == rhs.z && lhs.layer == rhs.layer && lhs.aspect == rhs.aspect &&
            lhs.maxW == rhs.maxW && lhs.backdropBlur == rhs.backdropBlur &&
            lhs.pad == rhs.pad && lhs.padX == rhs.padX && lhs.padY == rhs.padY &&
            lhs.w == rhs.w && lhs.h == rhs.h && lhs.minW == rhs.minW && lhs.minH == rhs.minH &&
            lhs.maxH == rhs.maxH && lhs.fill == rhs.fill && lhs.offsetX == rhs.offsetX &&
            lhs.offsetY == rhs.offsetY && lhs.surface == rhs.surface && lhs.bg == rhs.bg &&
            lhs.radius == rhs.radius && lhs.border == rhs.border && lhs.borderWidth == rhs.borderWidth &&
            lhs.dashed == rhs.dashed && lhs.shadow == rhs.shadow && lhs.blur == rhs.blur &&
            lhs.hidden == rhs.hidden && lhs.disabled == rhs.disabled &&
            lhs.a11yLabel == rhs.a11yLabel && lhs.a11yHint == rhs.a11yHint &&
            lhs.a11yHeading == rhs.a11yHeading && lhs.a11yHidden == rhs.a11yHidden &&
            lhs.transition == rhs.transition && lhs.anim == rhs.anim && lhs.matchId == rhs.matchId &&
            lhs.on == rhs.on && lhs.contextMenu == rhs.contextMenu && lhs.swipeActions == rhs.swipeActions &&
            lhs.priority == rhs.priority && lhs.fixedSize == rhs.fixedSize &&
            lhs.ignoresSafeArea == rhs.ignoresSafeArea && lhs.place == rhs.place &&
            lhs.scrollEffect == rhs.scrollEffect && lhs.popover == rhs.popover &&
            lhs.actionSheet == rhs.actionSheet && lhs.redacted == rhs.redacted && lhs.sensory == rhs.sensory &&
            lhs.badge == rhs.badge && lhs.tint == rhs.tint &&
            lhs.padEdges == rhs.padEdges && lhs.radiusCorners == rhs.radiusCorners &&
            lhs.hitTest == rhs.hitTest && lhs.blend == rhs.blend &&
            lhs.mask == rhs.mask && lhs.loop == rhs.loop && lhs.zoomId == rhs.zoomId && lhs.linkUrl == rhs.linkUrl && lhs.gesture == rhs.gesture
    }
}

public struct MatchNode: Codable, Equatable, Sendable {
    public indirect enum Kind: Equatable, Sendable {
        case stack(MatchStack)
        case row(MatchRow)
        case text(MatchText)
        case button(MatchButton)
        case input(MatchInput)
        case toggle(MatchToggle)
        case image(MatchImage)
        case list(MatchList)
        case chart(MatchChart)
        case slot(MatchSlot)
        case canvas(MatchCanvas)
        case unknown(String)
    }

    public let kind: Kind
    public let id: String?
    public let tone: String?
    public let modifiers: MatchNodeModifiers?
    public let chromeFlags: MatchChromeFlags
    public let structuralHash: Int

    public init(
        kind: Kind,
        id: String? = nil,
        tone: String? = nil,
        modifiers: MatchNodeModifiers? = nil
    ) {
        self.kind = kind
        self.id = id
        self.tone = tone
        self.modifiers = modifiers
        let flags = modifiers?.chromeFlags ?? []
        self.chromeFlags = flags
        var h = Hasher()
        h.combine(flags.rawValue)
        h.combine(id)
        h.combine(tone)
        switch kind {
        case .stack(let s):
            h.combine(1)
            h.combine(s.dir)
            h.combine(s.gap)
            h.combine(s.children?.count ?? 0)
            if let kids = s.children {
                for k in kids { h.combine(k.structuralHash) }
            }
        case .row(let r):
            h.combine(2)
            h.combine(r.gap)
            h.combine(r.justify)
            h.combine(r.children?.count ?? 0)
            if let kids = r.children {
                for k in kids { h.combine(k.structuralHash) }
            }
        case .text(let t):
            h.combine(3)
            h.combine(t.literal)
            h.combine(t.key)
            h.combine(t.style)
            h.combine(t.color)
            h.combine(t.spans?.count ?? 0)
        case .button(let b):
            h.combine(4)
            h.combine(b.action)
            h.combine(b.arg)
            h.combine(b.lit)
            h.combine(b.off)
            h.combine(b.busy)
            h.combine(b.label?.literal)
            h.combine(b.children?.count ?? 0)
            if let kids = b.children {
                for k in kids { h.combine(k.structuralHash) }
            }
        case .input(let i):
            h.combine(5)
            h.combine(i.kind)
            h.combine(i.value)
            h.combine(i.off)
        case .toggle(let tg):
            h.combine(6)
            h.combine(tg.on)
            h.combine(tg.off)
        case .image(let img):
            h.combine(7)
            h.combine(img.url)
            h.combine(img.icon)
            h.combine(img.sfSymbol)
            h.combine(img.vec)
            h.combine(img.initials)
        case .list(let l):
            h.combine(8)
            h.combine(l.dir)
            h.combine(l.index)
            h.combine(l.children?.count ?? 0)
            if let kids = l.children {
                for k in kids { h.combine(k.structuralHash) }
            }
        case .chart(let c):
            h.combine(9)
            h.combine(c.kind)
            h.combine(c.value)
            h.combine(c.points?.count ?? 0)
            h.combine(c.segments?.count ?? 0)
            h.combine(c.bands?.count ?? 0)
        case .slot(let sl):
            h.combine(10)
            h.combine(sl.name)
            h.combine(sl.state)
        case .canvas(let cv):
            h.combine(12)
            h.combine(cv.program)
            h.combine(cv.children?.count ?? 0)
        case .unknown(let u):
            h.combine(11)
            h.combine(u)
        }
        self.structuralHash = h.finalize()
    }

    // Inline accessors for the rare modifiers
    @inlinable public var tap: MatchTap? { modifiers?.tap }
    @inlinable public var flex: Int? { modifiers?.flex }
    @inlinable public var opacity: Double? { modifiers?.opacity }
    @inlinable public var rotate: Double? { modifiers?.rotate }
    @inlinable public var scale: Double? { modifiers?.scale }
    @inlinable public var clip: Bool? { modifiers?.clip }
    @inlinable public var z: Double? { modifiers?.z }
    @inlinable public var layer: String? { modifiers?.layer }
    @inlinable public var aspect: Double? { modifiers?.aspect }
    @inlinable public var maxW: Double? { modifiers?.maxW }
    @inlinable public var backdropBlur: Double? { modifiers?.backdropBlur }
    @inlinable public var pad: Double? { modifiers?.pad }
    @inlinable public var padEdges: [Double]? { modifiers?.padEdges }
    @inlinable public var padX: Double? { modifiers?.padX }
    @inlinable public var padY: Double? { modifiers?.padY }
    @inlinable public var w: Double? { modifiers?.w }
    @inlinable public var h: Double? { modifiers?.h }
    @inlinable public var minW: Double? { modifiers?.minW }
    @inlinable public var minH: Double? { modifiers?.minH }
    @inlinable public var maxH: Double? { modifiers?.maxH }
    @inlinable public var fill: Bool? { modifiers?.fill }
    @inlinable public var offsetX: Double? { modifiers?.offsetX }
    @inlinable public var offsetY: Double? { modifiers?.offsetY }
    @inlinable public var surface: String? { modifiers?.surface }
    @inlinable public var bg: String? { modifiers?.bg }
    @inlinable public var radius: Double? { modifiers?.radius }
    @inlinable public var radiusCorners: [Double]? { modifiers?.radiusCorners }
    @inlinable public var border: String? { modifiers?.border }
    @inlinable public var borderWidth: Double? { modifiers?.borderWidth }
    @inlinable public var dashed: Bool? { modifiers?.dashed }
    @inlinable public var shadow: MatchShadow? { modifiers?.shadow }
    @inlinable public var blur: Double? { modifiers?.blur }
    @inlinable public var hidden: Bool? { modifiers?.hidden }
    @inlinable public var disabled: Bool? { modifiers?.disabled }
    @inlinable public var a11yLabel: String? { modifiers?.a11yLabel }
    @inlinable public var a11yHint: String? { modifiers?.a11yHint }
    @inlinable public var a11yHeading: Bool? { modifiers?.a11yHeading }
    @inlinable public var a11yHidden: Bool? { modifiers?.a11yHidden }
    @inlinable public var transition: String? { modifiers?.transition }
    @inlinable public var anim: String? { modifiers?.anim }
    @inlinable public var matchId: String? { modifiers?.matchId }
    @inlinable public var on: MatchEvents? { modifiers?.on }
    @inlinable public var contextMenu: [MatchButton]? { modifiers?.contextMenu }
    @inlinable public var swipeActions: MatchSwipeActions? { modifiers?.swipeActions }
    @inlinable public var priority: Double? { modifiers?.priority }
    @inlinable public var fixedSize: MatchFixedSize? { modifiers?.fixedSize }
    @inlinable public var ignoresSafeArea: String? { modifiers?.ignoresSafeArea }
    @inlinable public var place: String? { modifiers?.place }
    @inlinable public var scrollEffect: String? { modifiers?.scrollEffect }
    @inlinable public var popover: [MatchNode]? { modifiers?.popover }
    @inlinable public var actionSheet: MatchDialog? { modifiers?.actionSheet }
    @inlinable public var redacted: Bool? { modifiers?.redacted }
    @inlinable public var sensory: String? { modifiers?.sensory }
    @inlinable public var badge: String? { modifiers?.badge }
    @inlinable public var tint: String? { modifiers?.tint }
    @inlinable public var hitTest: Bool? { modifiers?.hitTest }
    @inlinable public var blend: String? { modifiers?.blend }
    @inlinable public var mask: String? { modifiers?.mask }
    @inlinable public var loop: String? { modifiers?.loop }
    @inlinable public var zoomId: String? { modifiers?.zoomId }
    @inlinable public var linkUrl: String? { modifiers?.linkUrl }
    @inlinable public var gesture: MatchGesture? { modifiers?.gesture }

    public static func == (lhs: MatchNode, rhs: MatchNode) -> Bool {
        if lhs.structuralHash != rhs.structuralHash { return false }
        if lhs.chromeFlags != rhs.chromeFlags { return false }
        if lhs.id != rhs.id || lhs.tone != rhs.tone { return false }
        if lhs.modifiers !== rhs.modifiers && lhs.modifiers != rhs.modifiers { return false }
        return lhs.kind == rhs.kind
    }

    private enum Keys: String, CodingKey {
        case t, id, tone, a, x, flex, opacity = "op", rotate = "rt", scale = "sc", clip, z, layer = "ly", aspect = "ar", maxW = "mw", backdropBlur = "bb"
        case pad, padX = "px", padY = "py", w, h, minW = "nw", minH = "nh", maxH = "mh", fill, offsetX = "ox", offsetY = "oy"
        case surface = "sf", bg, radius = "r", border = "bd", borderWidth = "bw", dashed = "dash", shadow = "sh", blur = "bl", hidden = "hid", disabled = "off"
        case a11yLabel = "al", a11yHint = "ah", a11yHeading = "ahd", a11yHidden = "ahl"
        case transition = "tr", anim = "an", matchId = "mg"
        case on = "ev", contextMenu = "cm", swipeActions = "sw"
        case priority = "pri", fixedSize = "fix", ignoresSafeArea = "ed", place = "pl"
        case scrollEffect = "se", popover = "pop", redacted = "red", sensory = "sen", badge = "bdg", tint = "tnt"
        case actionSheet = "as", hitTest = "ht", blend = "bm", mask = "mk", loop = "lp", zoomId = "zm", linkUrl = "lu", gesture = "gs"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let t = try c.decode(String.self, forKey: .t)
        let id = try c.decodeIfPresent(String.self, forKey: .id)
        let tone = try c.decodeIfPresent(String.self, forKey: .tone)

        // Single-pass over present keys only (avoids ~55 dictionary lookups per plain node!)
        var tapAction: String?
        var tapArg: String?
        var flex: Int?
        var opacity: Double?; var rotate: Double?; var scale: Double?; var clip: Bool?
        var z: Double?; var layer: String?; var aspect: Double?; var maxW: Double?; var backdropBlur: Double?
        var pad: Double?; var padX: Double?; var padY: Double?
        var w: Double?; var h: Double?; var minW: Double?; var minH: Double?; var maxH: Double?
        var fill: Bool?; var offsetX: Double?; var offsetY: Double?
        var surface: String?; var bg: String?; var radius: Double?
        var border: String?; var borderWidth: Double?; var dashed: Bool?
        var shadow: MatchShadow?; var blur: Double?; var hidden: Bool?; var disabled: Bool?
        var a11yLabel: String?; var a11yHint: String?; var a11yHeading: Bool?; var a11yHidden: Bool?
        var transition: String?; var anim: String?; var matchId: String?
        var on: MatchEvents?; var contextMenu: [MatchButton]?; var swipeActions: MatchSwipeActions?
        var priority: Double?; var fixedSize: MatchFixedSize?; var ignoresSafeArea: String?; var place: String?
        var scrollEffect: String?; var popover: [MatchNode]?; var redacted: Bool?
        var sensory: String?; var badge: String?; var tint: String?
        var actionSheet: MatchDialog?; var hitTest: Bool?; var blend: String?; var mask: String?; var loop: String?; var zoomId: String?; var linkUrl: String?
        var gesture: MatchGesture?
        var hasAnyMod = false

        for key in c.allKeys {
            switch key {
            case .t, .id, .tone: continue
            case .a: tapAction = try c.decodeIfPresent(String.self, forKey: .a); hasAnyMod = true
            case .x: tapArg = try? c.decodeIfPresent(String.self, forKey: .x)
            case .flex: flex = try? c.decodeIfPresent(Int.self, forKey: .flex); if flex != nil { hasAnyMod = true }
            case .opacity: opacity = try c.decodeIfPresent(Double.self, forKey: .opacity); hasAnyMod = true
            case .rotate: rotate = try c.decodeIfPresent(Double.self, forKey: .rotate); hasAnyMod = true
            case .scale: scale = try c.decodeIfPresent(Double.self, forKey: .scale); hasAnyMod = true
            case .clip: clip = try c.decodeIfPresent(Bool.self, forKey: .clip); hasAnyMod = true
            case .z: z = try c.decodeIfPresent(Double.self, forKey: .z); hasAnyMod = true
            case .layer: layer = try c.decodeIfPresent(String.self, forKey: .layer); hasAnyMod = true
            case .aspect: aspect = try c.decodeIfPresent(Double.self, forKey: .aspect); hasAnyMod = true
            case .maxW: maxW = try c.decodeIfPresent(Double.self, forKey: .maxW); hasAnyMod = true
            case .backdropBlur: backdropBlur = try c.decodeIfPresent(Double.self, forKey: .backdropBlur); hasAnyMod = true
            case .pad: pad = try c.decodeIfPresent(Double.self, forKey: .pad); hasAnyMod = true
            case .padX: padX = try c.decodeIfPresent(Double.self, forKey: .padX); hasAnyMod = true
            case .padY: padY = try c.decodeIfPresent(Double.self, forKey: .padY); hasAnyMod = true
            case .w: w = try c.decodeIfPresent(Double.self, forKey: .w); hasAnyMod = true
            case .h: h = try c.decodeIfPresent(Double.self, forKey: .h); hasAnyMod = true
            case .minW: minW = try c.decodeIfPresent(Double.self, forKey: .minW); hasAnyMod = true
            case .minH: minH = try c.decodeIfPresent(Double.self, forKey: .minH); hasAnyMod = true
            case .maxH: maxH = try c.decodeIfPresent(Double.self, forKey: .maxH); hasAnyMod = true
            case .fill: fill = try c.decodeIfPresent(Bool.self, forKey: .fill); hasAnyMod = true
            case .offsetX: offsetX = try c.decodeIfPresent(Double.self, forKey: .offsetX); hasAnyMod = true
            case .offsetY: offsetY = try c.decodeIfPresent(Double.self, forKey: .offsetY); hasAnyMod = true
            case .surface: surface = try c.decodeIfPresent(String.self, forKey: .surface); hasAnyMod = true
            case .bg: bg = try c.decodeIfPresent(String.self, forKey: .bg); hasAnyMod = true
            case .radius: radius = try c.decodeIfPresent(Double.self, forKey: .radius); hasAnyMod = true
            case .border: border = try c.decodeIfPresent(String.self, forKey: .border); hasAnyMod = true
            case .borderWidth: borderWidth = try c.decodeIfPresent(Double.self, forKey: .borderWidth); hasAnyMod = true
            case .dashed: dashed = try c.decodeIfPresent(Bool.self, forKey: .dashed); hasAnyMod = true
            case .shadow: shadow = try c.decodeIfPresent(MatchShadow.self, forKey: .shadow); hasAnyMod = true
            case .blur: blur = try c.decodeIfPresent(Double.self, forKey: .blur); hasAnyMod = true
            case .hidden: hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden); hasAnyMod = true
            case .disabled: disabled = try c.decodeIfPresent(Bool.self, forKey: .disabled); hasAnyMod = true
            case .a11yLabel: a11yLabel = try c.decodeIfPresent(String.self, forKey: .a11yLabel); hasAnyMod = true
            case .a11yHint: a11yHint = try c.decodeIfPresent(String.self, forKey: .a11yHint); hasAnyMod = true
            case .a11yHeading: a11yHeading = try c.decodeIfPresent(Bool.self, forKey: .a11yHeading); hasAnyMod = true
            case .a11yHidden: a11yHidden = try c.decodeIfPresent(Bool.self, forKey: .a11yHidden); hasAnyMod = true
            case .transition: transition = try c.decodeIfPresent(String.self, forKey: .transition); hasAnyMod = true
            case .anim: anim = try c.decodeIfPresent(String.self, forKey: .anim); hasAnyMod = true
            case .matchId: matchId = try c.decodeIfPresent(String.self, forKey: .matchId); hasAnyMod = true
            case .on: on = try? c.decodeIfPresent(MatchEvents.self, forKey: .on); if on != nil { hasAnyMod = true }
            case .contextMenu: contextMenu = try c.decodeIfPresent([MatchButton].self, forKey: .contextMenu); hasAnyMod = true
            case .swipeActions: swipeActions = try c.decodeIfPresent(MatchSwipeActions.self, forKey: .swipeActions); hasAnyMod = true
            case .priority: priority = try c.decodeIfPresent(Double.self, forKey: .priority); hasAnyMod = true
            case .fixedSize: fixedSize = try c.decodeIfPresent(MatchFixedSize.self, forKey: .fixedSize); hasAnyMod = true
            case .ignoresSafeArea: ignoresSafeArea = try c.decodeIfPresent(String.self, forKey: .ignoresSafeArea); hasAnyMod = true
            case .place: place = try c.decodeIfPresent(String.self, forKey: .place); hasAnyMod = true
            case .scrollEffect: scrollEffect = try c.decodeIfPresent(String.self, forKey: .scrollEffect); hasAnyMod = true
            case .popover: popover = try c.decodeIfPresent([MatchNode].self, forKey: .popover); hasAnyMod = true
            case .redacted: redacted = try c.decodeIfPresent(Bool.self, forKey: .redacted); hasAnyMod = true
            case .sensory: sensory = try c.decodeIfPresent(String.self, forKey: .sensory); hasAnyMod = true
            case .badge: badge = try c.decodeIfPresent(String.self, forKey: .badge); hasAnyMod = true
            case .tint: tint = try c.decodeIfPresent(String.self, forKey: .tint); hasAnyMod = true
            case .actionSheet: actionSheet = try c.decodeIfPresent(MatchDialog.self, forKey: .actionSheet); hasAnyMod = true
            case .hitTest: hitTest = try c.decodeIfPresent(Bool.self, forKey: .hitTest); hasAnyMod = true
            case .blend: blend = try c.decodeIfPresent(String.self, forKey: .blend); hasAnyMod = true
            case .mask: mask = try c.decodeIfPresent(String.self, forKey: .mask); hasAnyMod = true
            case .loop: loop = try c.decodeIfPresent(String.self, forKey: .loop); hasAnyMod = true
            case .zoomId: zoomId = try c.decodeIfPresent(String.self, forKey: .zoomId); hasAnyMod = true
            case .linkUrl: linkUrl = try c.decodeIfPresent(String.self, forKey: .linkUrl); hasAnyMod = true
            case .gesture: gesture = try? c.decodeIfPresent(MatchGesture.self, forKey: .gesture); if gesture != nil { hasAnyMod = true }
            }
        }

        let mods: MatchNodeModifiers? = hasAnyMod ? MatchNodeModifiers(
            tap: tapAction.map { MatchTap(action: $0, arg: tapArg ?? "") },
            flex: flex, opacity: opacity, rotate: rotate, scale: scale, clip: clip,
            z: z, layer: layer, aspect: aspect, maxW: maxW, backdropBlur: backdropBlur,
            pad: pad, padX: padX, padY: padY, w: w, h: h, minW: minW, minH: minH, maxH: maxH,
            fill: fill, offsetX: offsetX, offsetY: offsetY, surface: surface, bg: bg, radius: radius,
            border: border, borderWidth: borderWidth, dashed: dashed, shadow: shadow, blur: blur,
            hidden: hidden, disabled: disabled, a11yLabel: a11yLabel, a11yHint: a11yHint,
            a11yHeading: a11yHeading, a11yHidden: a11yHidden, transition: transition, anim: anim,
            matchId: matchId, on: on, contextMenu: contextMenu, swipeActions: swipeActions,
            priority: priority, fixedSize: fixedSize, ignoresSafeArea: ignoresSafeArea, place: place,
            scrollEffect: scrollEffect, popover: popover, actionSheet: actionSheet, redacted: redacted, sensory: sensory,
            badge: badge, tint: tint, hitTest: hitTest, blend: blend, mask: mask, loop: loop, zoomId: zoomId, linkUrl: linkUrl, gesture: gesture
        ) : nil

        let kind: Kind
        switch t {
        case "stack": kind = .stack(try MatchStack(from: decoder))
        case "row": kind = .row(try MatchRow(from: decoder))
        case "text": kind = .text(try MatchText(from: decoder))
        case "button": kind = .button(try MatchButton(from: decoder))
        case "input": kind = .input(try MatchInput(from: decoder))
        case "toggle": kind = .toggle(try MatchToggle(from: decoder))
        case "image": kind = .image(try MatchImage(from: decoder))
        case "list": kind = .list(try MatchList(from: decoder))
        case "chart": kind = .chart(try MatchChart(from: decoder))
        case "slot": kind = .slot(try MatchSlot(from: decoder))
        case "canvas": kind = .canvas(try MatchCanvas(from: decoder))
        default: kind = .unknown(t)
        }
        self.init(kind: kind, id: id, tone: tone, modifiers: mods)
    }

    public func encode(to encoder: Encoder) throws {}
}

public struct MatchWidgetMeta: Codable, Equatable, Hashable, Sendable {
    public let url: String?
    public let refreshMinutes: Double?
    public let accent: String?
    public let families: [String]?
    public let pad: Double?
    public let family: String?

    public init(
        url: String? = nil,
        refreshMinutes: Double? = nil,
        accent: String? = nil,
        families: [String]? = nil,
        pad: Double? = nil,
        family: String? = nil
    ) {
        self.url = url
        self.refreshMinutes = refreshMinutes
        self.accent = accent
        self.families = families
        self.pad = pad
        self.family = family
    }
}

public struct MatchScreen: Codable, Equatable, Sendable {
    public let v: Int
    public let lead: MatchNode?
    public let peek: [MatchNode]
    public let body: [MatchNode]
    public let foot: [MatchNode]
    public let vecs: [String: MatchVector]?
    public let dialog: MatchDialog?
    public let sheet: MatchSheet?
    public let bg: String?
    public let footFloat: Bool?
    public let anim: Bool?
    public let bleed: Bool?
    public let scheme: String?
    public let tint: String?
    public let back: MatchNode?
    public let fit: Bool?
    public let layout: String?
    public let head: [MatchNode]
    public let scrollYAction: String?
    public let scrollStep: Double?
    /// dp of scroll over which the floating title bar fades in; nil keeps the bar inline.
    public let barOver: Double?
    public let title: MatchText?
    public let titleMode: String?
    /// The screen's way back (`<Screen onBack>`): a tap action the host's bar sends.
    public var backAction: String? = nil
    public let toolbar: MatchToolbar?
    public let search: MatchSearch?
    public let refreshAction: String?
    public let pages: [MatchPage]?
    public let tabs: [MatchTabItem]?
    public let tab: String?
    public let tabAction: String?
    public let widget: MatchWidgetMeta?

    public init(
        v: Int = 1, lead: MatchNode? = nil, peek: [MatchNode] = [], body: [MatchNode] = [],
        foot: [MatchNode] = [], vecs: [String: MatchVector]? = nil, dialog: MatchDialog? = nil,
        sheet: MatchSheet? = nil, bg: String? = nil, footFloat: Bool? = nil, anim: Bool? = nil,
        bleed: Bool? = nil, scheme: String? = nil, tint: String? = nil, back: MatchNode? = nil,
        fit: Bool? = nil, layout: String? = nil, head: [MatchNode] = [], scrollYAction: String? = nil,
        scrollStep: Double? = nil, barOver: Double? = nil, title: MatchText? = nil, titleMode: String? = nil,
        backAction: String? = nil, toolbar: MatchToolbar? = nil, search: MatchSearch? = nil,
        refreshAction: String? = nil, pages: [MatchPage]? = nil, tabs: [MatchTabItem]? = nil,
        tab: String? = nil, tabAction: String? = nil, widget: MatchWidgetMeta? = nil
    ) {
        self.v = v; self.lead = lead; self.peek = peek; self.body = body; self.foot = foot
        self.vecs = vecs; self.dialog = dialog; self.sheet = sheet; self.bg = bg
        self.footFloat = footFloat; self.anim = anim; self.bleed = bleed; self.scheme = scheme
        self.tint = tint; self.back = back; self.fit = fit; self.layout = layout; self.head = head
        self.scrollYAction = scrollYAction; self.scrollStep = scrollStep; self.barOver = barOver; self.title = title
        self.titleMode = titleMode; self.backAction = backAction; self.toolbar = toolbar; self.search = search
        self.refreshAction = refreshAction; self.pages = pages; self.tabs = tabs
        self.tab = tab; self.tabAction = tabAction; self.widget = widget
    }

    enum CodingKeys: String, CodingKey {
        case v, lead, peek, body, foot, vecs, dialog, sheet, bg, footFloat, anim, bleed, scheme, tint, back, fit, layout = "lay", head, scrollYAction = "sy", scrollStep = "ss", barOver = "bo"
        case title = "tt", titleMode = "tm", backAction = "ba", toolbar = "tb", search = "sr", refreshAction = "rf", pages = "pg", tabs, tab, tabAction = "ta", widget
    }

    private struct DynamicKey: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        v = try c.decode(Int.self, forKey: .v)
        lead = try c.decodeIfPresent(MatchNode.self, forKey: .lead)
        peek = try c.decodeIfPresent([MatchNode].self, forKey: .peek) ?? []
        body = try c.decodeIfPresent([MatchNode].self, forKey: .body) ?? []
        foot = try c.decodeIfPresent([MatchNode].self, forKey: .foot) ?? []
        var decoded: [String: MatchVector] = [:]
        if let nested = try? c.nestedContainer(keyedBy: DynamicKey.self, forKey: .vecs) {
            for key in nested.allKeys {
                if let vector = try? nested.decode(MatchVector.self, forKey: key) {
                    decoded[key.stringValue] = vector
                }
            }
        }
        vecs = decoded.isEmpty ? nil : decoded
        dialog = try c.decodeIfPresent(MatchDialog.self, forKey: .dialog)
        sheet = try c.decodeIfPresent(MatchSheet.self, forKey: .sheet)
        bg = try c.decodeIfPresent(String.self, forKey: .bg)
        footFloat = try c.decodeIfPresent(Bool.self, forKey: .footFloat)
        anim = try c.decodeIfPresent(Bool.self, forKey: .anim)
        bleed = try c.decodeIfPresent(Bool.self, forKey: .bleed)
        scheme = try c.decodeIfPresent(String.self, forKey: .scheme)
        tint = try c.decodeIfPresent(String.self, forKey: .tint)
        back = try c.decodeIfPresent(MatchNode.self, forKey: .back)
        fit = try c.decodeIfPresent(Bool.self, forKey: .fit)
        layout = try c.decodeIfPresent(String.self, forKey: .layout)
        head = try c.decodeIfPresent([MatchNode].self, forKey: .head) ?? []
        scrollYAction = try c.decodeIfPresent(String.self, forKey: .scrollYAction)
        scrollStep = try c.decodeIfPresent(Double.self, forKey: .scrollStep)
        barOver = try c.decodeIfPresent(Double.self, forKey: .barOver)
        title = try c.decodeIfPresent(MatchText.self, forKey: .title)
        titleMode = try c.decodeIfPresent(String.self, forKey: .titleMode)
        backAction = try c.decodeIfPresent(String.self, forKey: .backAction)
        toolbar = try c.decodeIfPresent(MatchToolbar.self, forKey: .toolbar)
        search = try c.decodeIfPresent(MatchSearch.self, forKey: .search)
        refreshAction = try c.decodeIfPresent(String.self, forKey: .refreshAction)
        pages = try c.decodeIfPresent([MatchPage].self, forKey: .pages)
        tabs = try c.decodeIfPresent([MatchTabItem].self, forKey: .tabs)
        tab = try c.decodeIfPresent(String.self, forKey: .tab)
        tabAction = try c.decodeIfPresent(String.self, forKey: .tabAction)
        widget = try c.decodeIfPresent(MatchWidgetMeta.self, forKey: .widget)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(v, forKey: .v)
        try c.encodeIfPresent(lead, forKey: .lead)
        try c.encode(peek, forKey: .peek)
        try c.encode(body, forKey: .body)
        try c.encode(foot, forKey: .foot)
        try c.encodeIfPresent(vecs, forKey: .vecs)
        try c.encodeIfPresent(dialog, forKey: .dialog)
        try c.encodeIfPresent(sheet, forKey: .sheet)
        try c.encodeIfPresent(bg, forKey: .bg)
        try c.encodeIfPresent(footFloat, forKey: .footFloat)
        try c.encodeIfPresent(anim, forKey: .anim)
        try c.encodeIfPresent(bleed, forKey: .bleed)
        try c.encodeIfPresent(scheme, forKey: .scheme)
        try c.encodeIfPresent(back, forKey: .back)
        try c.encodeIfPresent(fit, forKey: .fit)
        try c.encodeIfPresent(barOver, forKey: .barOver)
        try c.encodeIfPresent(widget, forKey: .widget)
    }
}

/// A live gesture (`gs`): what the finger may do to the view, and which events the bundle wants.
public struct MatchGesture: Codable, Equatable, Sendable {
    /// "x", "y" or "xy".
    public let axis: String?
    /// How far it goes left, up, right and down, pt; -1 = no limit.
    public let bounds: [Double]?
    public let noRubber: Bool?
    /// x, y, x, y, …
    public let snap: [Double]?
    public let end: String?
    public let pinch: [Double]?
    public let rotate: Bool?
    /// Resting x, y, scale, rotation in degrees.
    public let at: [Double]?
    public let every: Double?
    /// b(egin), c(hange), e(nd).
    public let events: String?
    public let action: String?

    public init(
        axis: String? = nil, bounds: [Double]? = nil, noRubber: Bool? = nil, snap: [Double]? = nil, end: String? = nil,
        pinch: [Double]? = nil, rotate: Bool? = nil, at: [Double]? = nil, every: Double? = nil, events: String? = nil, action: String? = nil
    ) {
        self.axis = axis; self.bounds = bounds; self.noRubber = noRubber; self.snap = snap; self.end = end
        self.pinch = pinch; self.rotate = rotate; self.at = at; self.every = every; self.events = events; self.action = action
    }

    enum CodingKeys: String, CodingKey {
        case axis = "d", bounds = "b", noRubber = "nr", snap = "sn", end = "e", pinch = "p", rotate = "r", at, every = "ms", events = "on", action = "a"
    }
}
