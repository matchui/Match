import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

// MARK: - Widget Family

/// Cross-platform Match home screen / lock screen widget family identifiers.
/// Matches the TypeScript `WidgetFamily` union in `packages/jsx/runtime/types.ts`.
public enum MatchWidgetFamily: String, Codable, CaseIterable, Hashable, Sendable {
    case small = "small"
    case medium = "medium"
    case large = "large"
    case extraLarge = "extra-large"
    case accessoryCircular = "accessory-circular"
    case accessoryRectangular = "accessory-rectangular"
    case accessoryInline = "accessory-inline"

    /// Canonical logical size in points for snapshot pre-rendering.
    public var defaultSize: (w: Double, h: Double) {
        switch self {
        case .small: return (170, 170)
        case .medium: return (364, 170)
        case .large: return (364, 378)
        case .extraLarge: return (716, 378)
        case .accessoryCircular: return (76, 76)
        case .accessoryRectangular: return (172, 76)
        case .accessoryInline: return (220, 24)
        }
    }

    public var isAccessory: Bool {
        switch self {
        case .accessoryCircular, .accessoryRectangular, .accessoryInline:
            return true
        default:
            return false
        }
    }

    #if canImport(WidgetKit)
    public init(widgetKitFamily: WidgetFamily) {
        switch widgetKitFamily {
        case .systemSmall: self = .small
        case .systemMedium: self = .medium
        case .systemLarge: self = .large
        case .systemExtraLarge: self = .extraLarge
        #if compiler(>=6.4) && !os(tvOS) && !os(watchOS)
        case .systemExtraLargePortrait: self = .extraLarge
        #endif
        case .accessoryCircular: self = .accessoryCircular
        case .accessoryRectangular: self = .accessoryRectangular
        case .accessoryInline: self = .accessoryInline
        @unknown default: self = .small
        }
    }
    #endif
}

// MARK: - Widget Wire Model (Extension-Safe, Match Wire v1 Compatible)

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

public struct MatchWidgetDocument: Codable, Equatable, Sendable {
    public let v: Int
    public let body: [MatchWidgetNode]
    public let bg: String?
    public let scheme: String?
    public let tint: String?
    public let widget: MatchWidgetMeta?

    public init(
        v: Int = 1,
        body: [MatchWidgetNode] = [],
        bg: String? = nil,
        scheme: String? = nil,
        tint: String? = nil,
        widget: MatchWidgetMeta? = nil
    ) {
        self.v = v
        self.body = body
        self.bg = bg
        self.scheme = scheme
        self.tint = tint
        self.widget = widget
    }

    enum CodingKeys: String, CodingKey {
        case v, body, bg, scheme, tint, widget
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        v = try c.decodeIfPresent(Int.self, forKey: .v) ?? 1
        body = try c.decodeIfPresent([MatchWidgetNode].self, forKey: .body) ?? []
        bg = try c.decodeIfPresent(String.self, forKey: .bg)
        scheme = try c.decodeIfPresent(String.self, forKey: .scheme)
        tint = try c.decodeIfPresent(String.self, forKey: .tint)
        widget = try c.decodeIfPresent(MatchWidgetMeta.self, forKey: .widget)
    }

    public static func decode(from data: Data) throws -> MatchWidgetDocument {
        try JSONDecoder().decode(MatchWidgetDocument.self, from: data)
    }

    public static func decode(from json: String) throws -> MatchWidgetDocument {
        guard let data = json.data(using: .utf8) else {
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Invalid UTF-8 widget JSON"))
        }
        return try decode(from: data)
    }
}

// MARK: - Text

public struct MatchWidgetText: Codable, Equatable, Hashable, Sendable {
    public let key: String?
    public let literal: String?
    public let spans: [MatchWidgetText]?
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
    public let casing: String?
    public let background: String?
    public let radius: Double?
    public let underline: Bool?
    public let strike: Bool?
    public let minScale: Double?
    public let timer: Double?
    public let timerStyle: String?
    public let fallback: String?

    enum CodingKeys: String, CodingKey {
        case key = "k", literal = "v", spans, style = "s", tone, color, align
        case maxLines = "ml", size = "sz", weight = "wt", mono, fontFamily = "ff"
        case italic = "it", tracking = "tk", casing = "cs", background = "bg"
        case radius = "r", underline = "ul", strike = "st", minScale = "ms"
        case timer = "tm", timerStyle = "ts", fallback = "d"
    }

    public var renderedString: String {
        if let spans, !spans.isEmpty {
            return spans.map(\.renderedString).joined()
        }
        if let literal { return literal }
        if let fallback { return fallback }
        return key ?? ""
    }
}

// MARK: - Node Primitives

public struct MatchWidgetStack: Codable, Equatable, Sendable {
    public let dir: String?
    public let gap: Double?
    public let align: String?
    public let valign: String?
    public let justify: String?
    public let children: [MatchWidgetNode]?

    enum CodingKeys: String, CodingKey {
        case dir, gap, align, valign = "va", justify, children = "c"
    }
}

public struct MatchWidgetRow: Codable, Equatable, Sendable {
    public let gap: Double?
    public let align: String?
    public let valign: String?
    public let justify: String?
    public let children: [MatchWidgetNode]?

    enum CodingKeys: String, CodingKey {
        case gap, align, valign = "va", justify, children = "c"
    }
}

public struct MatchWidgetButton: Codable, Equatable, Sendable {
    public let action: String?
    public let arg: String?
    public let label: MatchWidgetText?
    public let icon: String?
    public let trailingIcon: String?
    public let style: String?
    public let tone: String?
    public let bg: String?
    public let color: String?
    public let border: String?
    public let radius: Double?
    public let pad: Double?
    public let padX: Double?
    public let padY: Double?
    public let href: String?
    public let children: [MatchWidgetNode]?

    enum CodingKeys: String, CodingKey {
        case action = "a", arg = "x", label, icon = "i", trailingIcon = "ti"
        case style = "s", tone, bg, color, border = "bd", radius = "r"
        case pad, padX = "px", padY = "py", href, children = "c"
    }
}

public struct MatchWidgetImage: Codable, Equatable, Sendable {
    public let url: String?
    public let icon: String?
    public let sfSymbol: String?
    public let iconColor: String?
    public let iconSize: Double?
    public let iconWeight: String?
    public let initials: String?
    public let fit: String?
    public let aspect: Double?

    // Accept both the original widget documents and Image nodes from Match JSX.
    private enum JSX: String, CodingKey { case sz, color }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let js = try decoder.container(keyedBy: JSX.self)
        url = try c.decodeIfPresent(String.self, forKey: .url)
        icon = try c.decodeIfPresent(String.self, forKey: .icon)
        sfSymbol = try c.decodeIfPresent(String.self, forKey: .sfSymbol)
        iconColor = try c.decodeIfPresent(String.self, forKey: .iconColor) ?? js.decodeIfPresent(String.self, forKey: .color)
        iconSize = try c.decodeIfPresent(Double.self, forKey: .iconSize) ?? js.decodeIfPresent(Double.self, forKey: .sz)
        iconWeight = try c.decodeIfPresent(String.self, forKey: .iconWeight)
        initials = try c.decodeIfPresent(String.self, forKey: .initials)
        fit = try c.decodeIfPresent(String.self, forKey: .fit)
        aspect = try c.decodeIfPresent(Double.self, forKey: .aspect)
    }

    enum CodingKeys: String, CodingKey {
        case url, icon = "i", sfSymbol = "sf", iconColor = "ic"
        case iconSize = "isz", iconWeight = "iw", initials = "ini"
        case fit, aspect = "ar"
    }
}

public struct MatchWidgetChart: Codable, Equatable, Sendable {
    public let kind: String?
    public let value: Double?
    public let points: [Double]?
    public let color: String?
    public let trackColor: String?
    public let strokeWidth: Double?
    public let height: Double?
    public let radius: Double?

    private enum JSX: String, CodingKey { case kind, bw }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let js = try decoder.container(keyedBy: JSX.self)
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? js.decodeIfPresent(String.self, forKey: .kind)
        value = try c.decodeIfPresent(Double.self, forKey: .value)
        points = try c.decodeIfPresent([Double].self, forKey: .points)
        color = try c.decodeIfPresent(String.self, forKey: .color)
        trackColor = try c.decodeIfPresent(String.self, forKey: .trackColor)
        strokeWidth = try c.decodeIfPresent(Double.self, forKey: .strokeWidth) ?? js.decodeIfPresent(Double.self, forKey: .bw)
        height = try c.decodeIfPresent(Double.self, forKey: .height)
        radius = try c.decodeIfPresent(Double.self, forKey: .radius)
    }

    enum CodingKeys: String, CodingKey {
        case kind = "k", value = "v", points = "pts", color, trackColor = "trk"
        case strokeWidth = "sw", height = "h", radius = "r"
    }
}

public struct MatchWidgetNode: Codable, Equatable, Sendable {
    public indirect enum Kind: Equatable, Sendable {
        case stack(MatchWidgetStack)
        case row(MatchWidgetRow)
        case text(MatchWidgetText)
        case button(MatchWidgetButton)
        case image(MatchWidgetImage)
        case chart(MatchWidgetChart)
        case spacer
        case divider
        case unsupported(String)
    }

    public let kind: Kind
    public let id: String?
    public let tone: String?
    public let flex: Int?
    public let opacity: Double?
    public let clip: Bool?
    public let pad: Double?
    public let padEdges: [Double]?
    public let padX: Double?
    public let padY: Double?
    public let w: Double?
    public let h: Double?
    public let minW: Double?
    public let minH: Double?
    public let maxW: Double?
    public let maxH: Double?
    public let fill: Bool?
    public let surface: String?
    public let bg: String?
    public let radius: Double?
    public let border: String?
    public let borderWidth: Double?
    public let hidden: Bool?
    public let a11yLabel: String?
    public let linkUrl: String?
    public let tapAction: String?
    public let tapArg: String?

    enum Keys: String, CodingKey {
        case t, id, tone, flex, opacity = "op", clip, pad, padX = "px", padY = "py"
        case w, h, minW = "nw", minH = "nh", maxW = "mw", maxH = "mh", fill
        case surface = "sf", bg, radius = "r", border = "bd", borderWidth = "bw"
        case hidden = "hid", a11yLabel = "al", linkUrl = "lu", a, x, sp, div
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let t = try c.decode(String.self, forKey: .t)
        self.id = try c.decodeIfPresent(String.self, forKey: .id)
        self.tone = try c.decodeIfPresent(String.self, forKey: .tone)
        self.flex = try? c.decodeIfPresent(Int.self, forKey: .flex)
        self.opacity = try c.decodeIfPresent(Double.self, forKey: .opacity)
        self.clip = try c.decodeIfPresent(Bool.self, forKey: .clip)
        if let p = try? c.decodeIfPresent(Double.self, forKey: .pad) {
            self.pad = p
            self.padEdges = nil
        } else if let edges = try? c.decodeIfPresent([Double].self, forKey: .pad), edges.count == 4 {
            self.pad = nil
            self.padEdges = edges
        } else {
            self.pad = nil
            self.padEdges = nil
        }
        self.padX = try c.decodeIfPresent(Double.self, forKey: .padX)
        self.padY = try c.decodeIfPresent(Double.self, forKey: .padY)
        self.w = try c.decodeIfPresent(Double.self, forKey: .w)
        self.h = try c.decodeIfPresent(Double.self, forKey: .h)
        self.minW = try c.decodeIfPresent(Double.self, forKey: .minW)
        self.minH = try c.decodeIfPresent(Double.self, forKey: .minH)
        self.maxW = try c.decodeIfPresent(Double.self, forKey: .maxW)
        self.maxH = try c.decodeIfPresent(Double.self, forKey: .maxH)
        self.fill = try c.decodeIfPresent(Bool.self, forKey: .fill)
        self.surface = try c.decodeIfPresent(String.self, forKey: .surface)
        self.bg = try c.decodeIfPresent(String.self, forKey: .bg)
        self.radius = try? c.decodeIfPresent(Double.self, forKey: .radius)
        self.border = try c.decodeIfPresent(String.self, forKey: .border)
        self.borderWidth = try c.decodeIfPresent(Double.self, forKey: .borderWidth)
        self.hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden)
        self.a11yLabel = try c.decodeIfPresent(String.self, forKey: .a11yLabel)
        self.linkUrl = try c.decodeIfPresent(String.self, forKey: .linkUrl)
        self.tapAction = try c.decodeIfPresent(String.self, forKey: .a)
        self.tapArg = try? c.decodeIfPresent(String.self, forKey: .x)

        let isSpacer = (try? c.decodeIfPresent(Bool.self, forKey: .sp)) == true
        let isDivider = (try? c.decodeIfPresent(Bool.self, forKey: .div)) == true

        switch t {
        case "stack":
            if isSpacer {
                self.kind = .spacer
            } else if isDivider {
                self.kind = .divider
            } else {
                self.kind = .stack(try MatchWidgetStack(from: decoder))
            }
        case "row":
            self.kind = .row(try MatchWidgetRow(from: decoder))
        case "text":
            self.kind = .text(try MatchWidgetText(from: decoder))
        case "button":
            self.kind = .button(try MatchWidgetButton(from: decoder))
        case "image":
            self.kind = .image(try MatchWidgetImage(from: decoder))
        case "chart":
            self.kind = .chart(try MatchWidgetChart(from: decoder))
        default:
            self.kind = .unsupported(t)
        }
    }

    public func encode(to encoder: Encoder) throws {}
}
