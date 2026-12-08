import Foundation

// Synthesized Codable wire model for Match UI's 12 orthogonal primitives:
// stack, row, text, button, input, toggle, image, list, sheet, dialog, chart, slot.

public struct MatchTap: Equatable, Sendable {
    public let action: String
    public let arg: String
    public init(action: String, arg: String = "") { self.action = action; self.arg = arg }
}

public struct MatchText: Codable, Equatable, Sendable {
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

    enum CodingKeys: String, CodingKey {
        case key = "k", literal = "v", spans, style = "s", tone, color, align, maxLines = "ml", size = "sz", weight = "wt", mono, fontFamily = "ff", italic = "it", tracking = "tk", leading = "ld", casing = "cs", background = "bg", radius = "r", underline = "ul", strike = "st", contentTransition = "ct"
    }

    public var renderedString: String {
        if let spans, !spans.isEmpty { return spans.map(\.renderedString).joined() }
        return literal ?? key ?? ""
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
    public let sectionHeader: MatchText?
    public let sectionFooter: MatchText?
    public let children: [MatchNode]?

    enum CodingKeys: String, CodingKey {
        case dir, gap, align, pad, padX = "px", padY = "py", surface = "sf", bg, radius = "r", w, h, border = "bd", borderWidth = "bw", dashed = "dash", bleed, fill, offsetX = "ox", offsetY = "oy", isSection = "sec", sectionHeader = "hd", sectionFooter = "ft", children = "c"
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

    enum CodingKeys: String, CodingKey {
        case gap, fit, valign = "va", justify, pad, padX = "px", padY = "py", surface = "sf", bg, radius = "r", border = "bd", borderWidth = "bw", w, h, fill, offsetX = "ox", offsetY = "oy", children = "c"
    }
}

public struct MatchShareSpec: Codable, Equatable, Sendable {
    public let text: String?
    public let url: String?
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
    public let href: String?
    public let share: MatchShareSpec?
    public let holdMs: Double?
    public let holdColor: String?
    public let holdLabel: MatchText?
    public let children: [MatchNode]?

    public var tap: MatchTap? { action.map { MatchTap(action: $0, arg: arg ?? "") } }

    enum CodingKeys: String, CodingKey {
        case action = "a", arg = "x", label, icon = "i", trailingIcon = "ti", style = "s", lit, off, busy, fill, surface = "sf", tone, bg, color, border = "bd", radius = "r", w, h, pad, padX = "px", padY = "py", items, compact, href, share = "shr", holdMs = "hm", holdColor = "hc", holdLabel = "hl", children = "c"
    }
}

public struct MatchChoiceItem: Codable, Equatable, Sendable {
    public let x: String
    public let label: MatchText
    public let on: Bool?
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
    public let bg: String?
    public let color: String?
    public let radius: Int?
    public let size: Int?

    enum CodingKeys: String, CodingKey {
        case label, placeholder = "ph", value = "v", kind, off, live, focus = "foc", min, max, step, items, pickStyle = "ps", submitLabel = "sl", bg, color, radius = "r", size = "sz"
    }
}

public struct MatchToggle: Codable, Equatable, Sendable {
    public let on: Bool
    public let label: MatchText
    public let off: Bool?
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
    public let ring: Bool?
    public let dot: Bool?
    public let blur: Int?
    public let weight: String?
    public let vec: String?

    enum CodingKeys: String, CodingKey {
        case url, icon = "i", sfSymbol = "sf", initials = "ini", hue, fit, fill, ratio = "rat", w, h, size = "sz", radius = "r", rot, color, colors = "cls", mode = "md", effect = "fx", ring, dot, blur, weight = "wt", vec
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
    public let effect: String?
    public let anchor: String?
    public let scrollTo: String?
    public let deleteAction: String?
    public let moveAction: String?
    public let children: [MatchNode]?

    enum CodingKeys: String, CodingKey {
        case dir, cols, minItemW = "miw", gap, snap, peek = "pk", itemWidth = "iw", index = "ix", indexAction = "ia", style = "s", sticky = "st", effect = "fx", anchor = "anc", scrollTo = "sct", deleteAction = "da", moveAction = "ma", children = "c"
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

    enum CodingKeys: String, CodingKey {
        case kind, value = "v", points = "pts", series = "ser", xLabels = "xl", yLabels = "yl", h, size = "sz", strokeWidth = "bw", sweep = "swp", color, bg, grid, dot, domain = "dom", axis = "ax", area, selectAction = "sa", children = "c"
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

    enum CodingKeys: String, CodingKey {
        case name = "slot", label, state, form = "x", value = "n", box, props = "p"
    }
}

public struct MatchDialog: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText
    public let body: MatchText?
    public let style: String?
    public let actions: [MatchButton]
    public let dismiss: String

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
    public let body: [MatchNode]
    public let foot: [MatchNode]
    public let dismiss: String

    enum CodingKeys: String, CodingKey { case id, title, bg, bleed, detents = "dt", cover = "cv", body, foot, dismiss }
}

public struct MatchToolbar: Codable, Equatable, Sendable {
    public let lead: [MatchNode]?
    public let trail: [MatchNode]?
    public let bottom: [MatchNode]?

    enum CodingKeys: String, CodingKey { case lead = "l", trail = "t", bottom = "b" }
}

public struct MatchSearch: Codable, Equatable, Sendable {
    public let value: String
    public let prompt: MatchText?
    public let action: String

    enum CodingKeys: String, CodingKey { case value = "v", prompt = "ph", action = "a" }
}

public struct MatchTabItem: Codable, Equatable, Sendable {
    public let x: String
    public let label: MatchText
    public let icon: String
    public let badge: String?

    enum CodingKeys: String, CodingKey { case x, label, icon = "i", badge }
}

public struct MatchPage: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText?
    public let titleMode: String?
    public let toolbar: MatchToolbar?
    public let bg: String?
    public let bleed: Bool?
    public let backAction: String?
    public let body: [MatchNode]
    public let foot: [MatchNode]?

    enum CodingKeys: String, CodingKey { case id, title = "tt", titleMode = "tm", toolbar = "tb", bg, bleed, backAction = "back", body, foot }
}

public struct MatchShadow: Codable, Equatable, Sendable {
    public let y: Double
    public let blur: Double
    public let color: String?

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

    enum CodingKeys: String, CodingKey { case longPress = "lp", doubleTap = "dt", appear = "ap", disappear = "dis", dragEnd = "dg" }
}

public struct MatchSwipeActions: Codable, Equatable, Sendable {
    public let leading: [MatchButton]?
    public let trailing: [MatchButton]?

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
        case unknown(String)
    }

    public let kind: Kind
    public let id: String?
    public let tone: String?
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
    public let redacted: Bool?
    public let sensory: String?
    public let badge: String?
    public let tint: String?

    private enum Keys: String, CodingKey {
        case t, id, tone, a, x, flex, opacity = "op", rotate = "rt", scale = "sc", clip, z, layer = "ly", aspect = "ar", maxW = "mw", backdropBlur = "bb"
        case pad, padX = "px", padY = "py", w, h, minW = "nw", minH = "nh", maxH = "mh", fill, offsetX = "ox", offsetY = "oy"
        case surface = "sf", bg, radius = "r", border = "bd", borderWidth = "bw", dashed = "dash", shadow = "sh", blur = "bl", hidden = "hid", disabled = "off"
        case a11yLabel = "al", a11yHint = "ah", a11yHeading = "ahd", a11yHidden = "ahl"
        case transition = "tr", anim = "an", matchId = "mg"
        case on = "ev", contextMenu = "cm", swipeActions = "sw"
        case priority = "pri", fixedSize = "fix", ignoresSafeArea = "ed", place = "pl"
        case scrollEffect = "se", popover = "pop", redacted = "red", sensory = "sen", badge = "bdg", tint = "tnt"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let t = try c.decode(String.self, forKey: .t)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        tone = try c.decodeIfPresent(String.self, forKey: .tone)
        tap = try c.decodeIfPresent(String.self, forKey: .a).map {
            MatchTap(action: $0, arg: (try? c.decodeIfPresent(String.self, forKey: .x)) ?? "")
        }
        flex = try c.decodeIfPresent(Int.self, forKey: .flex)
        opacity = try c.decodeIfPresent(Double.self, forKey: .opacity)
        rotate = try c.decodeIfPresent(Double.self, forKey: .rotate)
        scale = try c.decodeIfPresent(Double.self, forKey: .scale)
        clip = try c.decodeIfPresent(Bool.self, forKey: .clip)
        z = try c.decodeIfPresent(Double.self, forKey: .z)
        layer = try c.decodeIfPresent(String.self, forKey: .layer)
        aspect = try c.decodeIfPresent(Double.self, forKey: .aspect)
        maxW = try c.decodeIfPresent(Double.self, forKey: .maxW)
        backdropBlur = try c.decodeIfPresent(Double.self, forKey: .backdropBlur)
        pad = try c.decodeIfPresent(Double.self, forKey: .pad)
        padX = try c.decodeIfPresent(Double.self, forKey: .padX)
        padY = try c.decodeIfPresent(Double.self, forKey: .padY)
        w = try c.decodeIfPresent(Double.self, forKey: .w)
        h = try c.decodeIfPresent(Double.self, forKey: .h)
        minW = try c.decodeIfPresent(Double.self, forKey: .minW)
        minH = try c.decodeIfPresent(Double.self, forKey: .minH)
        maxH = try c.decodeIfPresent(Double.self, forKey: .maxH)
        fill = try c.decodeIfPresent(Bool.self, forKey: .fill)
        offsetX = try c.decodeIfPresent(Double.self, forKey: .offsetX)
        offsetY = try c.decodeIfPresent(Double.self, forKey: .offsetY)
        surface = try c.decodeIfPresent(String.self, forKey: .surface)
        bg = try c.decodeIfPresent(String.self, forKey: .bg)
        radius = try c.decodeIfPresent(Double.self, forKey: .radius)
        border = try c.decodeIfPresent(String.self, forKey: .border)
        borderWidth = try c.decodeIfPresent(Double.self, forKey: .borderWidth)
        dashed = try c.decodeIfPresent(Bool.self, forKey: .dashed)
        shadow = try c.decodeIfPresent(MatchShadow.self, forKey: .shadow)
        blur = try c.decodeIfPresent(Double.self, forKey: .blur)
        hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden)
        disabled = try c.decodeIfPresent(Bool.self, forKey: .disabled)
        a11yLabel = try c.decodeIfPresent(String.self, forKey: .a11yLabel)
        a11yHint = try c.decodeIfPresent(String.self, forKey: .a11yHint)
        a11yHeading = try c.decodeIfPresent(Bool.self, forKey: .a11yHeading)
        a11yHidden = try c.decodeIfPresent(Bool.self, forKey: .a11yHidden)
        transition = try c.decodeIfPresent(String.self, forKey: .transition)
        anim = try c.decodeIfPresent(String.self, forKey: .anim)
        matchId = try c.decodeIfPresent(String.self, forKey: .matchId)
        on = try? c.decodeIfPresent(MatchEvents.self, forKey: .on)
        contextMenu = try c.decodeIfPresent([MatchButton].self, forKey: .contextMenu)
        swipeActions = try c.decodeIfPresent(MatchSwipeActions.self, forKey: .swipeActions)
        priority = try c.decodeIfPresent(Double.self, forKey: .priority)
        fixedSize = try c.decodeIfPresent(MatchFixedSize.self, forKey: .fixedSize)
        ignoresSafeArea = try c.decodeIfPresent(String.self, forKey: .ignoresSafeArea)
        place = try c.decodeIfPresent(String.self, forKey: .place)
        scrollEffect = try c.decodeIfPresent(String.self, forKey: .scrollEffect)
        popover = try c.decodeIfPresent([MatchNode].self, forKey: .popover)
        redacted = try c.decodeIfPresent(Bool.self, forKey: .redacted)
        sensory = try c.decodeIfPresent(String.self, forKey: .sensory)
        badge = try c.decodeIfPresent(String.self, forKey: .badge)
        tint = try c.decodeIfPresent(String.self, forKey: .tint)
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
        default: kind = .unknown(t)
        }
    }

    public func encode(to encoder: Encoder) throws {}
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
    public let title: MatchText?
    public let titleMode: String?
    public let toolbar: MatchToolbar?
    public let search: MatchSearch?
    public let refreshAction: String?
    public let pages: [MatchPage]?
    public let tabs: [MatchTabItem]?
    public let tab: String?
    public let tabAction: String?

    enum CodingKeys: String, CodingKey {
        case v, lead, peek, body, foot, vecs, dialog, sheet, bg, footFloat, anim, bleed, scheme, tint, back, fit, layout = "lay", head, scrollYAction = "sy", scrollStep = "ss"
        case title = "tt", titleMode = "tm", toolbar = "tb", search = "sr", refreshAction = "rf", pages = "pg", tabs, tab, tabAction = "ta"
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
        title = try c.decodeIfPresent(MatchText.self, forKey: .title)
        titleMode = try c.decodeIfPresent(String.self, forKey: .titleMode)
        toolbar = try c.decodeIfPresent(MatchToolbar.self, forKey: .toolbar)
        search = try c.decodeIfPresent(MatchSearch.self, forKey: .search)
        refreshAction = try c.decodeIfPresent(String.self, forKey: .refreshAction)
        pages = try c.decodeIfPresent([MatchPage].self, forKey: .pages)
        tabs = try c.decodeIfPresent([MatchTabItem].self, forKey: .tabs)
        tab = try c.decodeIfPresent(String.self, forKey: .tab)
        tabAction = try c.decodeIfPresent(String.self, forKey: .tabAction)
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
    }
}
