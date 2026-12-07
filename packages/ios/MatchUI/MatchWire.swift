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

    enum CodingKeys: String, CodingKey {
        case key = "k", literal = "v", spans, style = "s", tone, color, align, maxLines = "ml", size = "sz", weight = "wt", mono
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
    public let children: [MatchNode]?

    enum CodingKeys: String, CodingKey {
        case dir, gap, align, pad, padX = "px", padY = "py", surface = "sf", bg, radius = "r", w, h, border = "bd", borderWidth = "bw", dashed = "dash", bleed, fill, offsetX = "ox", offsetY = "oy", children = "c"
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
    public let children: [MatchNode]?

    public var tap: MatchTap? { action.map { MatchTap(action: $0, arg: arg ?? "") } }

    enum CodingKeys: String, CodingKey {
        case action = "a", arg = "x", label, icon = "i", trailingIcon = "ti", style = "s", lit, off, busy, fill, surface = "sf", tone, bg, color, border = "bd", radius = "r", w, h, pad, padX = "px", padY = "py", items, compact, children = "c"
    }
}

public struct MatchInput: Codable, Equatable, Sendable {
    public let label: MatchText?
    public let placeholder: MatchText?
    public let value: String?
    public let kind: String?
    public let off: Bool?
    public let min: Double?
    public let max: Double?
    public let step: Double?
    public let bg: String?
    public let color: String?
    public let radius: Int?
    public let size: Int?

    enum CodingKeys: String, CodingKey {
        case label, placeholder = "ph", value = "v", kind, off, min, max, step, bg, color, radius = "r", size = "sz"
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
    public let ratio: Double?
    public let w: Double?
    public let h: Double?
    public let size: Double?
    public let radius: Double?
    public let rot: Double?
    public let color: String?
    public let ring: Bool?
    public let dot: Bool?
    public let blur: Int?
    public let weight: String?
    public let vec: String?

    enum CodingKeys: String, CodingKey {
        case url, icon = "i", sfSymbol = "sf", initials = "ini", hue, fit, ratio = "rat", w, h, size = "sz", radius = "r", rot, color, ring, dot, blur, weight = "wt", vec
    }
}

public struct MatchList: Codable, Equatable, Sendable {
    public let dir: String?
    public let cols: [Int]?
    public let gap: Double?
    public let children: [MatchNode]?

    enum CodingKeys: String, CodingKey { case dir, cols, gap, children = "c" }
}

public struct MatchChart: Codable, Equatable, Sendable {
    public let kind: String?
    public let value: Double?
    public let points: [Double]?
    public let xLabels: [String]?
    public let yLabels: [String]?
    public let h: Double?
    public let size: Double?
    public let strokeWidth: Double?
    public let color: String?
    public let bg: String?
    public let grid: Int?
    public let dot: Bool?
    public let children: [MatchNode]?

    enum CodingKeys: String, CodingKey {
        case kind, value = "v", points = "pts", xLabels = "xl", yLabels = "yl", h, size = "sz", strokeWidth = "bw", color, bg, grid, dot, children = "c"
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
    public let actions: [MatchButton]
    public let dismiss: String
}

public struct MatchSheet: Codable, Equatable, Sendable {
    public let id: String
    public let title: MatchText?
    public let bg: String?
    public let body: [MatchNode]
    public let foot: [MatchNode]
    public let dismiss: String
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

    private enum Keys: String, CodingKey { case t, id, tone, a, x, flex }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let t = try c.decode(String.self, forKey: .t)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        tone = try c.decodeIfPresent(String.self, forKey: .tone)
        tap = try c.decodeIfPresent(String.self, forKey: .a).map {
            MatchTap(action: $0, arg: (try? c.decodeIfPresent(String.self, forKey: .x)) ?? "")
        }
        flex = try c.decodeIfPresent(Int.self, forKey: .flex)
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

    enum CodingKeys: String, CodingKey {
        case v, lead, peek, body, foot, vecs, dialog, sheet, bg, footFloat, anim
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
    }
}
