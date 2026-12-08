import SwiftUI
import Charts
import PhotosUI
import MapKit
import AVFoundation

// Pure SwiftUI renderer for Match UI's orthogonal primitives (P0–P10).

public struct MatchRenderContext {
    public let onTap: (String, String) -> Void
    public let slot: (MatchSlot) -> AnyView
    public let vectors: [String: MatchVector]
    public let vectorsVersion: Int
    public let namespace: Namespace.ID?

    public init(
        onTap: @escaping (String, String) -> Void,
        slot: @escaping (MatchSlot) -> AnyView = { _ in AnyView(EmptyView()) },
        vectors: [String: MatchVector] = [:],
        vectorsVersion: Int = 0,
        namespace: Namespace.ID? = nil
    ) {
        self.onTap = onTap
        self.slot = slot
        self.vectors = vectors
        self.vectorsVersion = vectorsVersion
        self.namespace = namespace
    }

    public func tap(_ t: MatchTap) { onTap(t.action, t.arg) }
}

// MARK: - Theme & Style Tokens (P0 + P6)

public enum MatchTheme {
    public static func toneColor(_ tone: String?) -> Color? {
        switch tone {
        case "ink", "primary": return .primary
        case "dim", "secondary": return .secondary
        case "tertiary": return Color(.tertiaryLabel)
        case "accent": return .accentColor
        case "green": return Color(red: 0.20, green: 0.78, blue: 0.35)
        case "amber": return Color(red: 1.00, green: 0.72, blue: 0.00)
        case "orange": return Color(red: 1.00, green: 0.58, blue: 0.00)
        case "red": return Color(red: 1.00, green: 0.27, blue: 0.23)
        case "blue": return Color(red: 0.04, green: 0.52, blue: 1.00)
        case "violet": return Color(red: 0.69, green: 0.32, blue: 0.87)
        case "slate": return Color(red: 0.56, green: 0.58, blue: 0.62)
        default: return nil
        }
    }

    public static func textToken(_ style: String?) -> (size: CGFloat, weight: Font.Weight, textStyle: Font.TextStyle, mono: Bool) {
        switch style {
        case "display": return (34, .bold, .largeTitle, false)
        case "hero": return (28, .bold, .title, true)
        case "title": return (20, .bold, .title3, false)
        case "lead": return (17, .semibold, .headline, false)
        case "sub": return (14, .regular, .subheadline, false)
        case "label": return (13, .medium, .footnote, false)
        case "caption": return (12, .regular, .caption, false)
        case "detail": return (13, .regular, .footnote, false)
        case "value": return (18, .semibold, .headline, true)
        case "mono": return (14, .regular, .callout, true)
        case "button": return (15, .semibold, .callout, false)
        case "eyebrow": return (11, .semibold, .caption2, false)
        case "badge": return (11, .semibold, .caption2, false)
        default: return (15, .regular, .body, false)
        }
    }
}

public enum MatchStyle {
    @inline(__always)
    private static func hexNibble(_ b: UInt8) -> UInt64? {
        switch b {
        case 48...57: return UInt64(b - 48)       // '0'...'9'
        case 65...70: return UInt64(b - 55)       // 'A'...'F'
        case 97...102: return UInt64(b - 87)      // 'a'...'f'
        default: return nil
        }
    }

    public static func color(_ raw: String?) -> Color? {
        guard let raw, !raw.isEmpty else { return nil }
        // Fast path: #RRGGBB or #RRGGBBAA directly from UTF-8 bytes (zero String allocations)
        let utf8 = raw.utf8
        if utf8.first == 35 /* '#' */ {
            let count = utf8.count
            if count == 7 || count == 9 {
                var val: UInt64 = 0
                var idx = utf8.index(after: utf8.startIndex)
                var ok = true
                while idx < utf8.endIndex {
                    guard let n = hexNibble(utf8[idx]) else { ok = false; break }
                    val = (val << 4) | n
                    utf8.formIndex(after: &idx)
                }
                if ok {
                    if count == 7 {
                        return Color(red: Double((val >> 16) & 0xFF) / 255, green: Double((val >> 8) & 0xFF) / 255, blue: Double(val & 0xFF) / 255)
                    } else {
                        return Color(red: Double((val >> 24) & 0xFF) / 255, green: Double((val >> 16) & 0xFF) / 255, blue: Double((val >> 8) & 0xFF) / 255, opacity: Double(val & 0xFF) / 255)
                    }
                }
            }
        }
        if let semantic = MatchTheme.toneColor(raw) { return semantic }
        if raw == "transparent" || raw == "clear" { return .clear }
        if raw == "line" { return Color.primary.opacity(0.14) }
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s == "transparent" || s == "clear" { return .clear }
        if let semantic = MatchTheme.toneColor(s) { return semantic }
        if s == "line" { return Color.primary.opacity(0.14) }
        if s.hasPrefix("rgba(") && s.hasSuffix(")") {
            let parts = s.dropFirst(5).dropLast().split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            if parts.count == 4 {
                return Color(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, opacity: parts[3])
            }
        }
        guard s.hasPrefix("#") else { return nil }
        let hex = String(s.dropFirst())
        guard let val = UInt64(hex, radix: 16) else { return nil }
        if hex.count == 6 {
            return Color(red: Double((val >> 16) & 0xFF) / 255, green: Double((val >> 8) & 0xFF) / 255, blue: Double(val & 0xFF) / 255)
        } else if hex.count == 8 {
            return Color(red: Double((val >> 24) & 0xFF) / 255, green: Double((val >> 16) & 0xFF) / 255, blue: Double((val >> 8) & 0xFF) / 255, opacity: Double(val & 0xFF) / 255)
        }
        return nil
    }

    public static func fontWeight(_ raw: String?) -> Font.Weight {
        switch raw {
        case "ultralight": return .ultraLight
        case "thin": return .thin
        case "light": return .light
        case "regular": return .regular
        case "medium": return .medium
        case "semibold": return .semibold
        case "bold": return .bold
        case "heavy": return .heavy
        case "black": return .black
        default: return .regular
        }
    }

    public static func sfSymbol(_ icon: String?) -> String? {
        guard let icon else { return nil }
        return MatchIconMap.table[icon] ?? icon
    }

    public static func boxAlign(_ a: String?) -> Alignment {
        switch a {
        case "center": return .center
        case "top": return .top
        case "bottom": return .bottom
        case "top-start": return .topLeading
        case "top-end": return .topTrailing
        case "bottom-start": return .bottomLeading
        case "bottom-end": return .bottomTrailing
        case "trailing": return .trailing
        default: return .leading
        }
    }

    public static func hAlign(_ a: String?) -> HorizontalAlignment {
        switch a {
        case "center": return .center
        case "trailing": return .trailing
        default: return .leading
        }
    }

    public static func transition(_ raw: String?) -> AnyTransition {
        switch raw {
        case "fade": return .opacity
        case "scale": return .scale.combined(with: .opacity)
        case "slide": return .slide.combined(with: .opacity)
        case "push-top": return .move(edge: .top).combined(with: .opacity)
        case "push-bottom": return .move(edge: .bottom).combined(with: .opacity)
        case "push-leading": return .move(edge: .leading).combined(with: .opacity)
        case "push-trailing": return .move(edge: .trailing).combined(with: .opacity)
        case "blur": return .opacity.combined(with: .scale(scale: 0.96))
        default: return .identity
        }
    }

    public static func animation(_ raw: String?) -> Animation? {
        switch raw {
        case "none": return nil
        case "spring": return .spring(response: 0.36, dampingFraction: 0.78)
        case "bouncy": return .bouncy(duration: 0.42)
        case "smooth": return .smooth(duration: 0.3)
        default: return nil
        }
    }
}

// MARK: - Rich Backdrop (P6: linear(deg), radial(x,y), angular, material)

public struct MatchBackdrop: View {
    public let spec: String
    public init(spec: String) { self.spec = spec }

    private func parseStops(_ raw: Substring) -> Gradient? {
        let parts = raw.split(separator: ",")
        guard parts.count >= 2 else { return nil }
        var stops: [Gradient.Stop] = []
        var hasExplicit = false
        for (idx, part) in parts.enumerated() {
            if let at = part.firstIndex(of: "@"),
               let col = MatchStyle.color(String(part[..<at])),
               let loc = Double(part[part.index(after: at)...].trimmingCharacters(in: .whitespaces)) {
                hasExplicit = true
                stops.append(Gradient.Stop(color: col, location: CGFloat(min(max(loc, 0), 1))))
            } else if let col = MatchStyle.color(String(part)) {
                let loc = CGFloat(idx) / CGFloat(max(parts.count - 1, 1))
                stops.append(Gradient.Stop(color: col, location: loc))
            }
        }
        guard stops.count >= 2 else { return nil }
        return hasExplicit ? Gradient(stops: stops) : Gradient(colors: stops.map(\.color))
    }

    public var body: some View {
        if spec.hasPrefix("mesh("), let close = spec.firstIndex(of: ")"), let colon = spec[close...].firstIndex(of: ":") {
            let dims = spec[spec.index(spec.startIndex, offsetBy: 5)..<close].split(separator: "x").compactMap { Int($0) }
            let cols = spec[spec.index(after: colon)...].split(separator: ",").compactMap { MatchStyle.color(String($0)) }
            let w = max(2, dims.first ?? 3)
            let h = max(2, dims.count > 1 ? dims[1] : 3)
            if #available(iOS 18.0, *), cols.count >= w * h {
                let pts: [SIMD2<Float>] = (0..<h).flatMap { y in
                    (0..<w).map { x in SIMD2<Float>(Float(x) / Float(w - 1), Float(y) / Float(h - 1)) }
                }
                MeshGradient(width: w, height: h, points: pts, colors: Array(cols.prefix(w * h)))
            } else if cols.count >= 2 {
                LinearGradient(colors: cols, startPoint: .topLeading, endPoint: .bottomTrailing)
            } else {
                cols.first ?? Color.clear
            }
        } else if spec.hasPrefix("material:") {
            let kind = String(spec.dropFirst(9))
            switch kind {
            case "ultraThin": Rectangle().fill(.ultraThinMaterial)
            case "thin": Rectangle().fill(.thinMaterial)
            case "thick": Rectangle().fill(.thickMaterial)
            case "bar": Rectangle().fill(.bar)
            default: Rectangle().fill(.regularMaterial)
            }
        } else if spec.hasPrefix("angular:") {
            if let g = parseStops(spec.dropFirst(8)) {
                AngularGradient(gradient: g, center: .center)
            } else {
                MatchStyle.color(String(spec.dropFirst(8))) ?? Color.clear
            }
        } else if spec.hasPrefix("radial") {
            let (center, body) = parseCenterAndBody(prefix: "radial", defaultCenter: UnitPoint(x: 0.5, y: 0.0))
            if let g = parseStops(body) {
                RadialGradient(gradient: g, center: center, startRadius: 10, endRadius: 420)
            } else {
                MatchStyle.color(String(body)) ?? Color.clear
            }
        } else if spec.hasPrefix("linear("), let close = spec.firstIndex(of: ")"), let colon = spec[close...].firstIndex(of: ":") {
            let deg = Double(spec[spec.index(spec.startIndex, offsetBy: 7)..<close]) ?? 180
            let rad = (deg - 90) * .pi / 180
            let dx = cos(rad) * 0.5
            let dy = sin(rad) * 0.5
            let start = UnitPoint(x: 0.5 - dx, y: 0.5 - dy)
            let end = UnitPoint(x: 0.5 + dx, y: 0.5 + dy)
            let body = spec[spec.index(after: colon)...]
            if let g = parseStops(body) {
                LinearGradient(gradient: g, startPoint: start, endPoint: end)
            } else {
                MatchStyle.color(String(body)) ?? Color.clear
            }
        } else {
            if let g = parseStops(spec[...]) {
                LinearGradient(gradient: g, startPoint: .top, endPoint: .bottom)
            } else if let c = MatchStyle.color(spec) {
                c
            } else {
                Color.clear
            }
        }
    }

    private func parseCenterAndBody(prefix: String, defaultCenter: UnitPoint) -> (UnitPoint, Substring) {
        let rest = spec.dropFirst(prefix.count)
        if rest.hasPrefix("("), let close = rest.firstIndex(of: ")"), let colon = rest[close...].firstIndex(of: ":") {
            let coords = rest[rest.index(after: rest.startIndex)..<close].split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            let pt = coords.count >= 2 ? UnitPoint(x: coords[0], y: coords[1]) : defaultCenter
            return (pt, rest[rest.index(after: colon)...])
        }
        if rest.hasPrefix(":") {
            return (defaultCenter, rest.dropFirst())
        }
        return (defaultCenter, rest)
    }
}

// MARK: - Layouts: MatchMaxWidth (fixed), MatchFlow (P0 wrap), MatchCenterSnapBehavior (iOS 18–25)

private struct MatchMaxWidth: Layout {
    let maxWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let width = min(proposal.width ?? maxWidth, maxWidth)
        let fitted = child.sizeThatFits(ProposedViewSize(width: width, height: proposal.height))
        return CGSize(width: min(fitted.width, width), height: fitted.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let child = subviews.first else { return }
        child.place(at: bounds.origin, proposal: ProposedViewSize(width: min(bounds.width, maxWidth), height: bounds.height))
    }
}

private struct MatchFlow: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowH: CGFloat = 0
        var usedW: CGFloat = 0
        for sub in subviews {
            let sz = sub.sizeThatFits(.unspecified)
            if x > 0 && x + sz.width > maxW {
                x = 0
                y += rowH + spacing
                rowH = 0
            }
            x += sz.width + spacing
            usedW = max(usedW, x - spacing)
            rowH = max(rowH, sz.height)
        }
        return CGSize(width: proposal.width ?? usedW, height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowH: CGFloat = 0
        for sub in subviews {
            let sz = sub.sizeThatFits(.unspecified)
            if x > bounds.minX && x + sz.width > bounds.maxX {
                x = bounds.minX
                y += rowH + spacing
                rowH = 0
            }
            sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz))
            x += sz.width + spacing
            rowH = max(rowH, sz.height)
        }
    }
}

private struct MatchItemCentersKey: PreferenceKey {
    static var defaultValue: [Int: CGFloat] = [:]
    static func reduce(value: inout [Int: CGFloat], nextValue: () -> [Int: CGFloat]) {
        value.merge(nextValue(), uniquingKeysWith: { _, new in new })
    }
}

private struct MatchCenterSnapBehavior: ScrollTargetBehavior {
    let centers: [CGFloat]

    func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
        guard !centers.isEmpty else { return }
        let proposedCenter = target.rect.midX
        guard let nearest = centers.min(by: { abs($0 - proposedCenter) < abs($1 - proposedCenter) }) else { return }
        target.rect.origin.x = max(0, nearest - context.containerSize.width / 2)
    }
}

private struct MatchBackdropBlur<Content: View>: View {
    let content: Content
    let radius: CGFloat
    let blur: Double
    let bg: String?
    @Environment(\.colorScheme) private var colorScheme

    private var material: Material {
        if blur <= 8 { return .ultraThinMaterial }
        if blur <= 16 { return .thinMaterial }
        if blur <= 28 { return .regularMaterial }
        return .thickMaterial
    }

    private var bgIsDark: Bool? {
        guard let bg, let hash = bg.firstIndex(of: "#") else { return nil }
        let hex = String(bg[hash...].dropFirst().prefix(6))
        guard hex.count == 6, let value = UInt64(hex, radix: 16) else { return nil }
        let r = Double((value >> 16) & 0xff) / 255
        let g = Double((value >> 8) & 0xff) / 255
        let b = Double(value & 0xff) / 255
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 0.5
    }

    var body: some View {
        let scheme: ColorScheme = (bgIsDark ?? (colorScheme == .dark)) ? .dark : .light
        content.background {
            RoundedRectangle(cornerRadius: radius >= 999 ? 999 : radius, style: .continuous)
                .fill(material)
                .environment(\.colorScheme, scheme)
        }
    }
}

// MARK: - Shared Menu Builder (P3: reused by Button Menu & ContextMenu)

@ViewBuilder
private func matchMenuItems(_ items: [MatchButton], ctx: MatchRenderContext) -> some View {
    ForEach(Array(items.enumerated()), id: \.offset) { _, item in
        if item.style == "divider" || (item.label == nil && item.icon == nil) {
            Divider()
        } else {
            Button(role: item.tone == "red" ? .destructive : nil) {
                if let t = item.tap { ctx.tap(t) }
            } label: {
                if let sym = MatchStyle.sfSymbol(item.icon) {
                    Label(item.label?.renderedString ?? "", systemImage: sym)
                } else {
                    Text(item.label?.renderedString ?? "")
                }
            }
            .disabled(item.off ?? false)
        }
    }
}

// MARK: - Stable Identity Child Helper (P2, zero-allocation RandomAccessCollection)

private struct MatchIndexedNode: Identifiable {
    let offset: Int
    let node: MatchNode
    var id: String { node.id ?? "#\(offset)" }
}

private struct MatchIndexedNodes: RandomAccessCollection {
    let nodes: [MatchNode]
    var startIndex: Int { nodes.startIndex }
    var endIndex: Int { nodes.endIndex }
    subscript(position: Int) -> MatchIndexedNode {
        MatchIndexedNode(offset: position, node: nodes[position])
    }
}

@inline(__always)
private func matchIndexed(_ nodes: [MatchNode]) -> MatchIndexedNodes {
    MatchIndexedNodes(nodes: nodes)
}

public struct MatchChildren: View {
    let nodes: [MatchNode]
    let ctx: MatchRenderContext
    let stretch: Bool

    public init(_ nodes: [MatchNode], ctx: MatchRenderContext, stretch: Bool = false) {
        self.nodes = nodes
        self.ctx = ctx
        self.stretch = stretch
    }

    public var body: some View {
        ForEach(matchIndexed(nodes)) { item in
            MatchNodeView(node: item.node, ctx: ctx, forceExpand: stretch).equatable()
        }
    }
}

// MARK: - Shared Surface & Universal Node Chrome (P1 + P2 + P3 + P8)

private func matchNodeHasExplicitSize(_ node: MatchNode) -> Bool {
    if node.w != nil || node.h != nil { return true }
    if case .image(let i) = node.kind { return i.w != nil || i.h != nil || i.size != nil }
    return false
}

private extension View {
    @ViewBuilder
    func matchClipIfNeeded(radius: CGFloat, enabled: Bool) -> some View {
        if enabled {
            self.clipShape(RoundedRectangle(cornerRadius: radius >= 999 ? 999 : radius, style: .continuous))
        } else {
            self
        }
    }

    @ViewBuilder
    func matchGlass(surface: String?, tint: Color? = nil, interactive: Bool = false, radius: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius >= 999 ? 999 : radius, style: .continuous)
        if surface == "glass-dark" {
            if #available(iOS 26.0, *) {
                self.glassEffect(.regular.tint(Color.black.opacity(0.45)), in: shape)
            } else {
                self.background {
                    ZStack {
                        shape.fill(.ultraThinMaterial).environment(\.colorScheme, .dark)
                        shape.fill(Color.black.opacity(0.25))
                    }
                }
            }
        } else if surface == "glass" || surface == "glass-tint" {
            if #available(iOS 26.0, *) {
                let base: Glass = (surface == "glass-tint" && tint != nil) ? .regular.tint(tint!.opacity(0.55)) : .regular
                self.glassEffect(interactive ? base.interactive() : base, in: shape)
            } else {
                self.background(.ultraThinMaterial, in: shape)
            }
        } else {
            self
        }
    }

    @ViewBuilder
    func matchScrollTargetBehavior(_ snap: String?, centers: [CGFloat]) -> some View {
        if snap != nil {
            if #available(iOS 26.0, *) {
                self.scrollTargetBehavior(.viewAligned(anchor: snap == "c" ? .center : nil))
            } else if snap == "c", !centers.isEmpty {
                self.scrollTargetBehavior(MatchCenterSnapBehavior(centers: centers))
            } else {
                self.scrollTargetBehavior(.viewAligned)
            }
        } else {
            self
        }
    }

    @ViewBuilder
    func matchScrollPosition(id: Binding<Int?>, snap: String?) -> some View {
        if snap == "c" {
            self.scrollPosition(id: id, anchor: .center)
        } else {
            self.scrollPosition(id: id)
        }
    }

    /// Surface chrome (W1: typed ViewModifier, zero AnyView boxes).
    func matchSurfaceChrome(
        _ node: MatchNode,
        expanded: Bool,
        interactive: Bool,
        defaultRadius: CGFloat = 0,
        frameAlignment: Alignment = .center,
        forceClip: Bool = false,
        surfaceOverride: String? = nil,
        bgOverride: String? = nil,
        fallbackFill: Color? = nil
    ) -> some View {
        modifier(MatchSurfaceChromeModifier(
            node: node,
            expanded: expanded,
            interactive: interactive,
            defaultRadius: defaultRadius,
            frameAlignment: frameAlignment,
            forceClip: forceClip,
            surfaceOverride: surfaceOverride,
            bgOverride: bgOverride,
            fallbackFill: fallbackFill
        ))
    }

    /// Universal outer modifiers applied to every node (W1 typed ViewModifier + W3/W5/W6).
    func matchNodeChrome(_ node: MatchNode, ctx: MatchRenderContext) -> some View {
        modifier(MatchNodeChromeModifier(node: node, ctx: ctx))
    }
}

// MARK: - W1: Typed ViewModifiers (eliminates ~12 AnyView wrappers per node)

private struct MatchSurfaceChromeModifier: ViewModifier {
    let node: MatchNode
    let expanded: Bool
    let interactive: Bool
    let defaultRadius: CGFloat
    let frameAlignment: Alignment
    let forceClip: Bool
    let surfaceOverride: String?
    let bgOverride: String?
    let fallbackFill: Color?

    func body(content: Content) -> some View {
        let sf = surfaceOverride ?? node.surface
        let bg = bgOverride ?? node.bg
        let r = CGFloat(node.radius ?? Double(defaultRadius))
        let padH = CGFloat(node.padX ?? node.pad ?? 0)
        let padV = CGFloat(node.padY ?? node.pad ?? 0)
        let isGlass = sf == "glass" || sf == "glass-tint" || sf == "glass-dark"
        let shape = RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous)

        let surfaceFill: Color? = {
            if bg != nil || isGlass { return nil }
            switch sf {
            case "solid": return MatchTheme.toneColor(node.tone) ?? Color.primary.opacity(0.14)
            case "soft": return (MatchTheme.toneColor(node.tone) ?? Color.primary).opacity(0.14)
            case "inset": return Color(.secondarySystemGroupedBackground)
            case "elevated": return Color(.tertiarySystemGroupedBackground)
            case "line": return Color.primary.opacity(0.14)
            default: return fallbackFill
            }
        }()

        let padded = Group {
            if let edges = node.padEdges, edges.count == 4 {
                content.padding(EdgeInsets(
                    top: CGFloat(edges[0]),
                    leading: CGFloat(edges[3]),
                    bottom: CGFloat(edges[2]),
                    trailing: CGFloat(edges[1])
                ))
            } else if padH > 0 || padV > 0 {
                content
                    .padding(.horizontal, padH)
                    .padding(.vertical, padV)
            } else {
                content
            }
        }

        let hasFixedFrame = node.w != nil || node.h != nil
        let hasFlexFrame = node.minW != nil || node.minH != nil || node.maxH != nil || ((node.fill == true || expanded) && node.w == nil)
        let framed = Group {
            if hasFixedFrame && hasFlexFrame {
                padded
                    .frame(width: node.w.map { CGFloat($0) }, height: node.h.map { CGFloat($0) }, alignment: frameAlignment)
                    .frame(
                        minWidth: node.minW.map { CGFloat($0) },
                        maxWidth: (node.fill == true || expanded) && node.w == nil ? .infinity : nil,
                        minHeight: node.minH.map { CGFloat($0) },
                        maxHeight: node.maxH.map { CGFloat($0) },
                        alignment: frameAlignment
                    )
            } else if hasFixedFrame {
                padded.frame(width: node.w.map { CGFloat($0) }, height: node.h.map { CGFloat($0) }, alignment: frameAlignment)
            } else if hasFlexFrame {
                padded.frame(
                    minWidth: node.minW.map { CGFloat($0) },
                    maxWidth: (node.fill == true || expanded) && node.w == nil ? .infinity : nil,
                    minHeight: node.minH.map { CGFloat($0) },
                    maxHeight: node.maxH.map { CGFloat($0) },
                    alignment: frameAlignment
                )
            } else {
                padded
            }
        }

        let hasBgFill = !isGlass && (bg != nil || surfaceFill != nil)
        let unevenShape: UnevenRoundedRectangle? = {
            guard let rc = node.radiusCorners, rc.count == 4 else { return nil }
            return UnevenRoundedRectangle(
                topLeadingRadius: CGFloat(rc[0]),
                bottomLeadingRadius: CGFloat(rc[3]),
                bottomTrailingRadius: CGFloat(rc[2]),
                topTrailingRadius: CGFloat(rc[1]),
                style: .continuous
            )
        }()
        let skipOuterClip: Bool = {
            if case .image(let img) = node.kind, img.dot == true { return true }
            return false
        }()
        let bgApplied = Group {
            if hasBgFill {
                let withBg = framed.background {
                    if let bg {
                        MatchBackdrop(spec: bg)
                    } else if let surfaceFill {
                        surfaceFill
                    }
                }
                if skipOuterClip {
                    withBg
                } else if let unevenShape {
                    withBg.clipShape(unevenShape)
                } else {
                    withBg.matchClipIfNeeded(radius: r, enabled: r > 0 || forceClip)
                }
            } else if skipOuterClip {
                framed
            } else if let unevenShape, !isGlass {
                framed.clipShape(unevenShape)
            } else {
                framed.matchClipIfNeeded(radius: r, enabled: !isGlass && (r > 0 || forceClip))
            }
        }

        let bordered = Group {
            if !isGlass, node.chromeFlags.contains(.border), let bd = node.border, let c = MatchStyle.color(bd) {
                let bw = CGFloat(node.borderWidth ?? 1)
                bgApplied.overlay {
                    if node.dashed == true {
                        shape.strokeBorder(c, style: StrokeStyle(lineWidth: bw, dash: [5, 4]))
                    } else {
                        shape.strokeBorder(c, lineWidth: bw)
                    }
                }
            } else {
                bgApplied
            }
        }

        let glassed = Group {
            if isGlass {
                bordered.matchGlass(surface: sf, tint: MatchStyle.color(bg) ?? MatchTheme.toneColor(node.tone), interactive: interactive, radius: r)
            } else {
                bordered
            }
        }

        if node.chromeFlags.contains(.visualFx) {
            let shadowed = Group {
                if let sh = node.shadow {
                    glassed.shadow(
                        color: MatchStyle.color(sh.color) ?? Color.black.opacity(0.24),
                        radius: CGFloat(sh.blur),
                        x: 0,
                        y: CGFloat(sh.y)
                    )
                } else {
                    glassed
                }
            }
            let blurred = Group {
                if let bl = node.blur, bl > 0 {
                    shadowed.blur(radius: CGFloat(bl))
                } else {
                    shadowed
                }
            }
            if node.offsetX != nil || node.offsetY != nil {
                blurred.offset(x: CGFloat(node.offsetX ?? 0), y: CGFloat(node.offsetY ?? 0))
            } else {
                blurred
            }
        } else {
            glassed
        }
    }
}

private struct MatchGeometryChromeModifier: ViewModifier {
    let node: MatchNode

    func body(content: Content) -> some View {
        content
            .opacity((node.opacity ?? 1) * (node.disabled == true ? 0.45 : 1) * (node.hidden == true ? 0 : 1))
            .rotationEffect(.degrees(node.rotate ?? 0))
            .scaleEffect(node.scale ?? 1)
            .modifier(MatchMaxWModifier(maxW: node.maxW))
            .modifier(MatchAspectModifier(aspect: node.aspect, hasExplicitSize: matchNodeHasExplicitSize(node)))
            .modifier(MatchBackdropBlurModifier(blur: node.backdropBlur, radius: CGFloat(node.radius ?? 0), bg: node.bg))
            .matchClipIfNeeded(radius: CGFloat(node.radius ?? 0), enabled: node.clip == true)
            .zIndex(node.z ?? 0)
            .disabled(node.disabled == true)
            .layoutPriority(node.priority ?? 0)
            .modifier(MatchFixedSizeModifier(fixed: node.fixedSize))
            .modifier(MatchSafeAreaModifier(edges: node.ignoresSafeArea))
            .modifier(MatchScrollFxModifier(effect: node.scrollEffect))
            .modifier(MatchExtraFxModifier(hitTest: node.hitTest, blend: node.blend, mask: node.mask, loop: node.loop))
    }
}

private struct MatchExtraFxModifier: ViewModifier {
    let hitTest: Bool?
    let blend: String?
    let mask: String?
    let loop: String?
    @State private var phase = false

    private func blendMode(_ raw: String) -> BlendMode {
        switch raw {
        case "multiply": return .multiply
        case "screen": return .screen
        case "overlay": return .overlay
        case "darken": return .darken
        case "lighten": return .lighten
        case "plusLighter": return .plusLighter
        default: return .normal
        }
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        let step1 = Group {
            if hitTest == false { content.allowsHitTesting(false) } else { content }
        }
        let step2 = Group {
            if let bm = blend { step1.blendMode(blendMode(bm)) } else { step1 }
        }
        let step3 = Group {
            switch mask {
            case "fade-bottom":
                step2.mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.78), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
            case "fade-top":
                step2.mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.22), .init(color: .black, location: 1)], startPoint: .top, endPoint: .bottom))
            case "fade-x":
                step2.mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.08), .init(color: .black, location: 0.92), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing))
            case "fade-y":
                step2.mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.08), .init(color: .black, location: 0.92), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
            default:
                step2
            }
        }
        switch loop {
        case "pulse":
            step3
                .opacity(phase ? 0.55 : 1.0)
                .animation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true), value: phase)
                .onAppear { phase = true }
        case "spin":
            step3
                .rotationEffect(.degrees(phase ? 360 : 0))
                .animation(.linear(duration: 1.4).repeatForever(autoreverses: false), value: phase)
                .onAppear { phase = true }
        case "shimmer":
            step3
                .opacity(phase ? 0.45 : 0.95)
                .animation(.easeInOut(duration: 0.85).repeatForever(autoreverses: true), value: phase)
                .onAppear { phase = true }
        default:
            step3
        }
    }
}

private struct MatchMaxWModifier: ViewModifier {
    let maxW: Double?
    func body(content: Content) -> some View {
        if let mw = maxW { MatchMaxWidth(maxWidth: CGFloat(mw)) { content } } else { content }
    }
}

private struct MatchAspectModifier: ViewModifier {
    let aspect: Double?
    let hasExplicitSize: Bool
    func body(content: Content) -> some View {
        if let ar = aspect {
            if hasExplicitSize { content.aspectRatio(CGFloat(ar), contentMode: .fit) }
            else { content.frame(maxWidth: .infinity).aspectRatio(CGFloat(ar), contentMode: .fit) }
        } else {
            content
        }
    }
}

private struct MatchBackdropBlurModifier: ViewModifier {
    let blur: Double?
    let radius: CGFloat
    let bg: String?
    func body(content: Content) -> some View {
        if let bb = blur { MatchBackdropBlur(content: content, radius: radius, blur: bb, bg: bg) } else { content }
    }
}

private struct MatchFixedSizeModifier: ViewModifier {
    let fixed: MatchFixedSize?
    func body(content: Content) -> some View {
        switch fixed {
        case .both: content.fixedSize()
        case .horizontal: content.fixedSize(horizontal: true, vertical: false)
        case .vertical: content.fixedSize(horizontal: false, vertical: true)
        case nil: content
        }
    }
}

private struct MatchSafeAreaModifier: ViewModifier {
    let edges: String?
    func body(content: Content) -> some View {
        if let ed = edges {
            content.ignoresSafeArea(edges: ed == "top" ? .top : (ed == "bottom" ? .bottom : .all))
        } else {
            content
        }
    }
}

private struct MatchScrollFxModifier: ViewModifier {
    let effect: String?
    func body(content: Content) -> some View {
        switch effect {
        case "fade":
            content.scrollTransition { c, phase in c.opacity(phase.isIdentity ? 1 : 0.25) }
        case "scale":
            content.scrollTransition { c, phase in c.scaleEffect(phase.isIdentity ? 1 : 0.90).opacity(phase.isIdentity ? 1 : 0.65) }
        case "parallax":
            content.visualEffect { c, geo in
                let offset = geo.frame(in: .scrollView).minY
                return c.offset(y: min(40, max(-40, offset * -0.15)))
            }
        default:
            content
        }
    }
}

private struct MatchMatchedGeoModifier: ViewModifier {
    let matchId: String?
    let zoomId: String?
    let namespace: Namespace.ID?
    func body(content: Content) -> some View {
        let base = Group {
            if let mg = matchId, let ns = namespace { content.matchedGeometryEffect(id: mg, in: ns) } else { content }
        }
        if #available(iOS 18.0, *), let zm = zoomId, let ns = namespace {
            base.matchedTransitionSource(id: zm, in: ns)
        } else {
            base
        }
    }
}

private struct MatchAnimModifier: ViewModifier {
    let node: MatchNode
    func body(content: Content) -> some View {
        if let anim = node.anim {
            content.animation(MatchStyle.animation(anim), value: node)
        } else {
            content
        }
    }
}

private struct MatchInteractiveChromeModifier: ViewModifier {
    let node: MatchNode
    let ctx: MatchRenderContext
    @State private var showPopover = false
    @State private var showActionSheet = false
    @State private var sensoryTick = 0

    func body(content: Content) -> some View {
        content
            .modifier(MatchPopoverModifier(nodes: node.popover, show: $showPopover, ctx: ctx))
            .modifier(MatchActionSheetModifier(dialog: node.actionSheet, show: $showActionSheet, ctx: ctx))
            .modifier(MatchSensoryModifier(kind: node.sensory, trigger: sensoryTick))
            .simultaneousGesture(
                TapGesture().onEnded {
                    if node.sensory != nil { sensoryTick += 1 }
                    if let pop = node.popover, !pop.isEmpty { showPopover = true }
                    if node.actionSheet != nil { showActionSheet = true }
                }
            )
    }
}

private struct MatchActionSheetModifier: ViewModifier {
    let dialog: MatchDialog?
    @Binding var show: Bool
    let ctx: MatchRenderContext

    func body(content: Content) -> some View {
        if let dlg = dialog {
            content.confirmationDialog(
                dlg.title.renderedString,
                isPresented: $show,
                titleVisibility: .visible
            ) {
                ForEach(Array(dlg.actions.enumerated()), id: \.offset) { _, act in
                    Button(
                        act.label?.renderedString ?? "OK",
                        role: act.tone == "red" ? .destructive : (act.style == "cancel" ? .cancel : nil)
                    ) {
                        if let t = act.tap { ctx.tap(t) }
                    }
                }
            } message: {
                if let body = dlg.body { Text(body.renderedString) }
            }
        } else {
            content
        }
    }
}

private struct MatchA11yMiscModifier: ViewModifier {
    let node: MatchNode

    func body(content: Content) -> some View {
        content
            .redacted(reason: node.redacted == true ? .placeholder : [])
            .badge(node.badge.map(Text.init))
            .tint(MatchStyle.color(node.tint))
            .accessibilityLabel(node.a11yLabel ?? "")
            .accessibilityHint(node.a11yHint ?? "")
            .accessibilityHidden(node.a11yHidden == true)
            .modifier(MatchA11yHeadingModifier(isHeading: node.a11yHeading == true))
    }
}

private struct MatchNodeChromeModifier: ViewModifier {
    let node: MatchNode
    let ctx: MatchRenderContext

    @ViewBuilder
    func body(content: Content) -> some View {
        let flags = node.chromeFlags
        if !flags.hasOuterChrome {
            content
        } else {
            let s1 = Group {
                if flags.contains(.geometry) { content.modifier(MatchGeometryChromeModifier(node: node)) }
                else { content }
            }
            let s2 = Group {
                if flags.contains(.matchedGeo) { s1.modifier(MatchMatchedGeoModifier(matchId: node.matchId, zoomId: node.zoomId, namespace: ctx.namespace)) }
                else { s1 }
            }
            let s3 = Group {
                if flags.contains(.transition) { s2.transition(MatchStyle.transition(node.transition)) }
                else { s2 }
            }
            let s4 = Group {
                if flags.contains(.anim) { s3.modifier(MatchAnimModifier(node: node)) }
                else { s3 }
            }
            let s5 = Group {
                if flags.contains(.events) { s4.modifier(MatchEventsModifier(on: node.on, ctx: ctx)) }
                else { s4 }
            }
            let s6 = Group {
                if flags.contains(.contextMenu) { s5.modifier(MatchContextMenuModifier(items: node.contextMenu, ctx: ctx)) }
                else { s5 }
            }
            let s7 = Group {
                if flags.contains(.swipeActions) { s6.modifier(MatchSwipeActionsModifier(swipe: node.swipeActions, ctx: ctx)) }
                else { s6 }
            }
            let s8 = Group {
                if flags.contains(.popoverOrSensory) { s7.modifier(MatchInteractiveChromeModifier(node: node, ctx: ctx)) }
                else { s7 }
            }
            if flags.contains(.a11yOrMisc) {
                s8.modifier(MatchA11yMiscModifier(node: node))
            } else {
                s8
            }
        }
    }
}

private struct MatchEventsModifier: ViewModifier {
    let on: MatchEvents?
    let ctx: MatchRenderContext

    @ViewBuilder
    func body(content: Content) -> some View {
        if let on {
            let a = Group {
                if let dt = on.doubleTap { content.onTapGesture(count: 2) { ctx.onTap(dt, "") } }
                else { content }
            }
            let b = Group {
                if let lp = on.longPress { a.onLongPressGesture { ctx.onTap(lp, "") } }
                else { a }
            }
            let c = Group {
                if let dg = on.dragEnd {
                    b.gesture(DragGesture(minimumDistance: 12).onEnded { val in
                        ctx.onTap(dg, "\(Int(val.translation.width)),\(Int(val.translation.height))")
                    })
                } else { b }
            }
            let d = Group {
                if let ap = on.appear { c.onAppear { ctx.onTap(ap, "") } }
                else { c }
            }
            if let dis = on.disappear {
                d.onDisappear { ctx.onTap(dis, "") }
            } else {
                d
            }
        } else {
            content
        }
    }
}

private struct MatchContextMenuModifier: ViewModifier {
    let items: [MatchButton]?
    let ctx: MatchRenderContext

    func body(content: Content) -> some View {
        if let items, !items.isEmpty {
            content.contextMenu { matchMenuItems(items, ctx: ctx) }
        } else {
            content
        }
    }
}

private struct MatchSwipeActionsModifier: ViewModifier {
    let swipe: MatchSwipeActions?
    let ctx: MatchRenderContext

    func body(content: Content) -> some View {
        let step1 = Group {
            if let trailing = swipe?.trailing, !trailing.isEmpty {
                content.swipeActions(edge: .trailing) { matchMenuItems(trailing, ctx: ctx) }
            } else {
                content
            }
        }
        if let leading = swipe?.leading, !leading.isEmpty {
            step1.swipeActions(edge: .leading) { matchMenuItems(leading, ctx: ctx) }
        } else {
            step1
        }
    }
}

private struct MatchPopoverModifier: ViewModifier {
    let nodes: [MatchNode]?
    @Binding var show: Bool
    let ctx: MatchRenderContext

    func body(content: Content) -> some View {
        if let nodes, !nodes.isEmpty {
            content.popover(isPresented: $show) {
                AnyView(
                    VStack(alignment: .leading, spacing: 10) {
                        MatchChildren(nodes, ctx: ctx)
                    }
                    .padding(14)
                )
                .presentationCompactAdaptation(.popover)
            }
        } else {
            content
        }
    }
}

private struct MatchSensoryModifier: ViewModifier {
    let kind: String?
    let trigger: Int

    func body(content: Content) -> some View {
        switch kind {
        case "impact": content.sensoryFeedback(.impact, trigger: trigger)
        case "success": content.sensoryFeedback(.success, trigger: trigger)
        case "warning": content.sensoryFeedback(.warning, trigger: trigger)
        case "error": content.sensoryFeedback(.error, trigger: trigger)
        case "selection": content.sensoryFeedback(.selection, trigger: trigger)
        default: content
        }
    }
}

private struct MatchA11yHeadingModifier: ViewModifier {
    let isHeading: Bool
    func body(content: Content) -> some View {
        if isHeading { content.accessibilityAddTraits(.isHeader) } else { content }
    }
}

// MARK: - W4: NSCache-backed AsyncImage (no flicker on re-render + local file:// support)

private final class MatchImageCache {
    static let shared = MatchImageCache()
    private let cache = NSCache<NSURL, UIImage>()
    func get(_ url: URL) -> UIImage? { cache.object(forKey: url as NSURL) }
    func set(_ image: UIImage, for url: URL) { cache.setObject(image, forKey: url as NSURL) }
}

private struct MatchCachedAsyncImage: View {
    let url: URL
    let ratio: Double?
    let fit: String?
    @State private var uiImage: UIImage?

    var body: some View {
        Group {
            if let img = uiImage ?? MatchImageCache.shared.get(url) {
                Image(uiImage: img)
                    .resizable()
                    .aspectRatio(ratio.map { CGFloat($0) }, contentMode: fit == "contain" ? .fit : .fill)
            } else {
                Color.primary.opacity(0.1)
            }
        }
        .task(id: url) {
            if MatchImageCache.shared.get(url) != nil { return }
            if url.isFileURL, let data = try? Data(contentsOf: url), let raw = UIImage(data: data) {
                let img = await raw.byPreparingForDisplay() ?? raw
                MatchImageCache.shared.set(img, for: url)
                uiImage = img
                return
            }
            if let (data, _) = try? await URLSession.shared.data(from: url), let raw = UIImage(data: data) {
                let img = await raw.byPreparingForDisplay() ?? raw
                MatchImageCache.shared.set(img, for: url)
                uiImage = img
            }
        }
    }
}

// MARK: - Root Node Dispatcher (Equatable, zero AnyView, conditional chrome fast path)

public struct MatchNodeView: View, Equatable {
    public let node: MatchNode
    public let ctx: MatchRenderContext
    public let forceExpand: Bool

    public init(node: MatchNode, ctx: MatchRenderContext, forceExpand: Bool = false) {
        self.node = node
        self.ctx = ctx
        self.forceExpand = forceExpand
    }

    public static func == (lhs: MatchNodeView, rhs: MatchNodeView) -> Bool {
        lhs.forceExpand == rhs.forceExpand &&
        lhs.ctx.vectorsVersion == rhs.ctx.vectorsVersion &&
        lhs.node == rhs.node
    }

    private var handlesOwnSurface: Bool {
        switch node.kind {
        case .stack, .row, .button, .chart: return true
        default: return false
        }
    }

    private var surfaceAlignment: Alignment {
        if case .text(let t) = node.kind {
            if t.align == "center" { return .center }
            if t.align == "trailing" { return .trailing }
            return .leading
        }
        return .center
    }

    @ViewBuilder
    private func nodeContent(expanded: Bool) -> some View {
        switch node.kind {
        case .stack(let s): StackNodeView(node: node, stack: s, expanded: expanded, ctx: ctx)
        case .row(let r): RowNodeView(node: node, row: r, expanded: expanded, ctx: ctx)
        case .text(let t): TextNodeView(text: t, nodeTone: node.tone)
        case .button(let b): ButtonNodeView(node: node, button: b, expanded: expanded, ctx: ctx)
        case .input(let i): InputNodeView(node: node, input: i, ctx: ctx)
        case .toggle(let t): ToggleNodeView(toggle: t, tap: node.tap, ctx: ctx)
        case .image(let img): ImageNodeView(image: img, nodeTone: node.tone, tap: node.tap, ctx: ctx)
        case .list(let l): ListNodeView(list: l, ctx: ctx)
        case .chart(let c): ChartNodeView(chart: c, nodeTone: node.tone, ctx: ctx)
        case .slot(let s):
            if s.name == "__map__" {
                MatchMapView(slot: s)
            } else if s.name == "__camera__" {
                MatchCameraView(slot: s)
            } else {
                ctx.slot(s)
            }
        case .unknown: EmptyView()
        }
    }

    @ViewBuilder
    private func surfaceWrapped(expanded: Bool) -> some View {
        let content = nodeContent(expanded: expanded)
        if handlesOwnSurface || (!node.chromeFlags.hasSurface && !expanded) {
            content
        } else {
            content.matchSurfaceChrome(node, expanded: expanded, interactive: node.tap != nil, frameAlignment: surfaceAlignment)
        }
    }

    @ViewBuilder
    public var body: some View {
        let expanded = forceExpand || (node.flex ?? 0) > 0
        if node.chromeFlags.hasOuterChrome {
            surfaceWrapped(expanded: expanded)
                .matchNodeChrome(node, ctx: ctx)
        } else {
            surfaceWrapped(expanded: expanded)
        }
    }
}

private struct MatchLayerNodeView: View {
    let node: MatchNode
    let fill: Bool
    let ctx: MatchRenderContext

    var body: some View {
        if fill {
            MatchNodeView(node: node, ctx: ctx).equatable()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            MatchNodeView(node: node, ctx: ctx).equatable()
        }
    }
}

// MARK: - 1. Stack

private struct StackNodeView: View {
    let node: MatchNode
    let stack: MatchStack
    let expanded: Bool
    let ctx: MatchRenderContext

    @ViewBuilder
    private func stackContent(_ normalKids: [MatchNode], align: Alignment) -> some View {
        if stack.dir == "z" {
            ZStack(alignment: align) {
                ForEach(matchIndexed(normalKids)) { item in
                    if let pl = item.node.place {
                        MatchNodeView(node: item.node, ctx: ctx).equatable()
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: MatchStyle.boxAlign(pl))
                    } else {
                        MatchNodeView(node: item.node, ctx: ctx).equatable()
                    }
                }
            }
        } else if stack.disclosure == true && stack.isSection == true {
            let rows = Array(normalKids.dropFirst())
            DisclosureGroup(stack.sectionHeader?.renderedString ?? "") {
                VStack(alignment: MatchStyle.hAlign(stack.align), spacing: CGFloat(stack.gap ?? 0)) {
                    MatchChildren(rows, ctx: ctx)
                }
            }
        } else {
            VStack(alignment: MatchStyle.hAlign(stack.align), spacing: CGFloat(stack.gap ?? 0)) {
                MatchChildren(normalKids, ctx: ctx)
            }
        }
    }

    @ViewBuilder
    private func layeredContent(_ kids: [MatchNode], align: Alignment) -> some View {
        let hasLayers = kids.contains { $0.layer != nil }
        if !hasLayers {
            stackContent(kids, align: align)
        } else {
            let normalKids = kids.filter { $0.layer == nil }
            let behindKids = kids.filter { $0.layer == "b" }
            let frontKids = kids.filter { $0.layer == "f" }
            stackContent(normalKids, align: align)
                .background(alignment: align) {
                    if !behindKids.isEmpty {
                        ZStack(alignment: align) {
                            ForEach(matchIndexed(behindKids)) { item in
                                MatchLayerNodeView(node: item.node, fill: stack.align == nil, ctx: ctx)
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: align)
                    }
                }
                .overlay(alignment: align) {
                    if !frontKids.isEmpty {
                        ZStack(alignment: align) {
                            ForEach(matchIndexed(frontKids)) { item in
                                MatchLayerNodeView(node: item.node, fill: stack.align == nil, ctx: ctx)
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: align)
                    }
                }
        }
    }

    @ViewBuilder
    private func styledContent(_ kids: [MatchNode], align: Alignment) -> some View {
        let base = layeredContent(kids, align: align)
        if node.chromeFlags.hasSurface || expanded || stack.bleed == true {
            base.matchSurfaceChrome(
                node,
                expanded: expanded,
                interactive: node.tap != nil,
                frameAlignment: align,
                forceClip: stack.bleed == true
            )
        } else {
            base
        }
    }

    var body: some View {
        let kids = stack.children ?? []
        if kids.isEmpty && node.aspect == nil && node.bg == nil && node.surface == nil && node.border == nil && node.w == nil && node.h == nil {
            Spacer(minLength: 0)
        } else {
            let align = MatchStyle.boxAlign(stack.align)
            if let tap = node.tap {
                Button { ctx.tap(tap) } label: { styledContent(kids, align: align) }.buttonStyle(.plain)
            } else {
                styledContent(kids, align: align)
            }
        }
    }
}

// MARK: - 2. Row (P0: fit=wrap & fit=stack; P3: drag hack removed; zero AnyView)

private struct RowNodeView: View {
    let node: MatchNode
    let row: MatchRow
    let expanded: Bool
    let ctx: MatchRenderContext

    @ViewBuilder
    private func hstackView(_ normalKids: [MatchNode], va: VerticalAlignment, gap: CGFloat) -> some View {
        HStack(alignment: va, spacing: gap) {
            if row.justify == "center" || row.justify == "end" { Spacer(minLength: 0) }
            if row.justify == "between" || row.justify == "around" {
                ForEach(matchIndexed(normalKids)) { item in
                    if row.justify == "between" && item.offset > 0 { Spacer(minLength: 0) }
                    if row.justify == "around" { Spacer(minLength: 0) }
                    MatchNodeView(node: item.node, ctx: ctx).equatable()
                    if row.justify == "around" && item.offset == normalKids.count - 1 { Spacer(minLength: 0) }
                }
            } else {
                MatchChildren(normalKids, ctx: ctx)
            }
            if row.justify == "center" { Spacer(minLength: 0) }
        }
    }

    @ViewBuilder
    private func rowContent(_ normalKids: [MatchNode], va: VerticalAlignment, gap: CGFloat) -> some View {
        if row.fit == "wrap" {
            MatchFlow(spacing: max(4, gap)) { MatchChildren(normalKids, ctx: ctx) }
        } else if row.fit == "stack" {
            ViewThatFits(in: .horizontal) {
                hstackView(normalKids, va: va, gap: gap)
                VStack(alignment: .leading, spacing: max(4, gap)) { MatchChildren(normalKids, ctx: ctx) }
            }
        } else {
            hstackView(normalKids, va: va, gap: gap)
        }
    }

    @ViewBuilder
    private func layeredContent(_ kids: [MatchNode], va: VerticalAlignment, gap: CGFloat) -> some View {
        let hasLayers = kids.contains { $0.layer != nil }
        if !hasLayers {
            rowContent(kids, va: va, gap: gap)
        } else {
            let normalKids = kids.filter { $0.layer == nil }
            let behindKids = kids.filter { $0.layer == "b" }
            let frontKids = kids.filter { $0.layer == "f" }
            rowContent(normalKids, va: va, gap: gap)
                .background(alignment: .center) {
                    if !behindKids.isEmpty {
                        ZStack {
                            ForEach(matchIndexed(behindKids)) { item in MatchLayerNodeView(node: item.node, fill: true, ctx: ctx) }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .overlay(alignment: .center) {
                    if !frontKids.isEmpty {
                        ZStack {
                            ForEach(matchIndexed(frontKids)) { item in MatchLayerNodeView(node: item.node, fill: true, ctx: ctx) }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
        }
    }

    @ViewBuilder
    private func styledContent(_ kids: [MatchNode], va: VerticalAlignment, gap: CGFloat, hAlign: Alignment) -> some View {
        let base = layeredContent(kids, va: va, gap: gap)
        if node.chromeFlags.hasSurface || expanded {
            base.matchSurfaceChrome(
                node,
                expanded: expanded,
                interactive: node.tap != nil,
                frameAlignment: hAlign
            )
        } else {
            base
        }
    }

    var body: some View {
        let kids = row.children ?? []
        let gap = CGFloat(row.gap ?? 0)
        let va: VerticalAlignment = row.valign == "top" ? .top : (row.valign == "bottom" ? .bottom : (row.valign == "baseline" ? .firstTextBaseline : .center))
        let hAlign: Alignment = row.justify == "center" ? .center : (row.justify == "end" ? .trailing : .leading)

        if let tap = node.tap {
            Button { ctx.tap(tap) } label: { styledContent(kids, va: va, gap: gap, hAlign: hAlign) }.buttonStyle(.plain)
        } else {
            styledContent(kids, va: va, gap: gap, hAlign: hAlign)
        }
    }
}

// MARK: - 3. Text (Fast plain-Text path; AttributedString only for rich spans/decorations)

private struct TextNodeView: View {
    let text: MatchText
    let nodeTone: String?

    private func makeAttributed() -> AttributedString {
        var attributed = AttributedString()
        if let spans = text.spans, !spans.isEmpty {
            for sp in spans { attributed.append(spanAttributed(sp)) }
        } else {
            attributed = spanAttributed(text)
        }
        return attributed
    }

    @ViewBuilder
    private var rawTextView: some View {
        let tok = MatchTheme.textToken(text.style)
        let isMono = (text.mono ?? false) || tok.mono || (text.spans?.contains { $0.mono ?? false } ?? false)
        let wt = text.weight != nil ? MatchStyle.fontWeight(text.weight) : tok.weight
        let fg = MatchStyle.color(text.color) ?? MatchTheme.toneColor(text.tone ?? nodeTone) ?? .primary
        let rawFont = fontFor(text, weight: wt)
        let font = text.italic == true ? rawFont.italic() : rawFont

        let core = Group {
            if let epochMs = text.timer {
                let date = Date(timeIntervalSince1970: epochMs / 1000.0)
                let style: Text.DateStyle = text.timerStyle == "relative" ? .relative : (text.timerStyle == "offset" ? .offset : .timer)
                Text(date, style: style).font(font)
            } else if text.markdown == true, let md = try? AttributedString(markdown: cased(text.renderedString, casing: text.casing)) {
                Text(md).font(font)
            } else if text.isPlainText {
                Text(cased(text.renderedString, casing: text.casing)).font(font)
            } else {
                Text(makeAttributed())
            }
        }

        let colored = Group {
            if let gr = text.gradient {
                let cols = gr.split(separator: ",").compactMap { MatchStyle.color(String($0)) }
                if cols.count >= 2 {
                    core.foregroundStyle(LinearGradient(colors: cols, startPoint: .leading, endPoint: .trailing))
                } else {
                    core.foregroundStyle(cols.first ?? fg)
                }
            } else if text.isPlainText || text.timer != nil || text.markdown == true {
                core.foregroundStyle(fg)
            } else {
                core
            }
        }

        if isMono {
            colored.monospacedDigit()
        } else {
            colored
        }
    }

    @ViewBuilder
    private var transitionedText: some View {
        if text.contentTransition == "num" {
            rawTextView.contentTransition(.numericText())
        } else {
            rawTextView
        }
    }

    var body: some View {
        let tok = MatchTheme.textToken(text.style)
        let baseSize = text.size.map { CGFloat($0) } ?? tok.size
        let al: TextAlignment = text.align == "center" ? .center : (text.align == "trailing" ? .trailing : .leading)
        let aligned = transitionedText
            .multilineTextAlignment(al)
            .lineSpacing(text.leading != nil ? max(0, CGFloat(text.leading!) - 1) * baseSize : 0)
            .lineLimit(text.maxLines)
            .fixedSize(horizontal: false, vertical: text.maxLines == nil)

        let scaled = Group {
            if let ms = text.minScale, ms > 0 && ms < 1 {
                aligned.minimumScaleFactor(CGFloat(ms))
            } else {
                aligned
            }
        }
        let selectable = Group {
            if text.selectable == true {
                scaled.textSelection(.enabled)
            } else {
                scaled
            }
        }

        if let a = text.align {
            selectable.frame(maxWidth: .infinity, alignment: a == "center" ? .center : (a == "trailing" ? .trailing : .leading))
        } else {
            selectable
        }
    }

    private func cased(_ value: String, casing: String?) -> String {
        if casing == "upper" { return value.uppercased() }
        if casing == "lower" { return value.lowercased() }
        return value
    }

    private func fontFor(_ t: MatchText, weight: Font.Weight) -> Font {
        let tok = MatchTheme.textToken(t.style)
        let design: Font.Design = {
            switch t.fontFamily {
            case "serif": return .serif
            case "rounded": return .rounded
            case "mono": return .monospaced
            default: return .default
            }
        }()
        if let ff = t.fontFamily, !["sans", "serif", "rounded", "mono"].contains(ff) {
            if let sz = t.size { return Font.custom(ff, size: CGFloat(sz)).weight(weight) }
            return Font.custom(ff, size: tok.size, relativeTo: tok.textStyle).weight(weight)
        }
        if let sz = t.size {
            return .system(size: CGFloat(sz), weight: weight, design: design)
        }
        // P0: Dynamic Type scaling via relativeTo when no explicit size is set
        return .system(tok.textStyle, design: design, weight: weight)
    }

    private func spanAttributed(_ t: MatchText) -> AttributedString {
        let tok = MatchTheme.textToken(t.style)
        let wt = t.weight != nil ? MatchStyle.fontWeight(t.weight) : tok.weight
        let fg = MatchStyle.color(t.color) ?? MatchTheme.toneColor(t.tone ?? nodeTone) ?? .primary
        var attr = AttributedString(cased(t.renderedString, casing: t.casing))
        var font = fontFor(t, weight: wt)
        if t.italic == true { font = font.italic() }
        attr.font = font
        attr.foregroundColor = fg
        if let bg = MatchStyle.color(t.background) { attr.backgroundColor = bg }
        if let tracking = t.tracking { attr.kern = tracking }
        if t.underline == true { attr.underlineStyle = .single }
        if t.strike == true { attr.strikethroughStyle = .single }
        return attr
    }
}

// MARK: - 4. Button (P0 styles/lit/busy/compact + P1 shared surface chrome)

private struct ButtonNodeView: View {
    let node: MatchNode
    let button: MatchButton
    let expanded: Bool
    let ctx: MatchRenderContext

    var body: some View {
        let tap = button.tap ?? node.tap
        let style = button.style ?? "primary"
        let isGlass = node.surface == "glass" || node.surface == "glass-tint" || node.surface == "glass-dark" || style == "glass" || style == "glass-prominent"
        let toneCol = MatchTheme.toneColor(button.tone ?? node.tone) ?? Color.accentColor

        let defaultBg: String? = {
            if node.bg != nil || isGlass { return nil }
            switch style {
            case "primary": return button.tone == "red" ? "#FF453A" : nil
            case "chip": return button.lit == true ? nil : nil
            default: return nil
            }
        }()

        let fg: Color = {
            if let c = MatchStyle.color(button.color) { return c }
            switch style {
            case "outline", "plain", "cancel": return MatchTheme.toneColor(button.tone ?? node.tone) ?? .primary
            case "chip": return button.lit == true ? .white : (MatchTheme.toneColor(button.tone ?? node.tone) ?? .primary)
            default: return .white
            }
        }()

        let content = Group {
            if button.busy == true {
                ProgressView().tint(fg)
            } else if let kids = button.children, !kids.isEmpty {
                HStack(spacing: 6) { MatchChildren(kids, ctx: ctx) }
            } else {
                HStack(spacing: button.compact == true ? 4 : 6) {
                    if let sym = MatchStyle.sfSymbol(button.icon) {
                        Image(systemName: sym).font(.system(size: button.compact == true ? 13 : 16, weight: .semibold))
                    }
                    if let label = button.label {
                        Text(label.renderedString).font(.system(size: button.compact == true ? 13 : 15, weight: .semibold))
                    }
                    if let sym = MatchStyle.sfSymbol(button.trailingIcon) {
                        Image(systemName: sym).font(.system(size: 13, weight: .semibold))
                    }
                }
            }
        }

        let hasCustomPad = node.pad != nil || node.padX != nil || node.padY != nil
        let defaultPadH: CGFloat = hasCustomPad ? 0 : (style == "plain" || style == "icon" ? 0 : (button.compact == true || style == "chip" ? 14 : 20))
        let defaultPadV: CGFloat = hasCustomPad ? 0 : (style == "plain" || style == "icon" ? 0 : (button.compact == true || style == "chip" ? 7 : 13))

        let fallbackFill: Color? = {
            if node.bg != nil || isGlass || defaultBg != nil { return nil }
            switch style {
            case "primary": return toneCol
            case "chip": return button.lit == true ? toneCol : Color.primary.opacity(0.10)
            case "tool", "round": return Color.primary.opacity(0.10)
            default: return nil
            }
        }()

        let fgStyled = content.foregroundStyle(fg)
        let padStyled = Group {
            if defaultPadH > 0 || defaultPadV > 0 {
                fgStyled.padding(.horizontal, defaultPadH).padding(.vertical, defaultPadV)
            } else {
                fgStyled
            }
        }
        let defaultRadius: CGFloat = (style == "primary" || style == "chip" || style == "round") ? 999 : 14
        let chromed = padStyled.matchSurfaceChrome(
            node,
            expanded: expanded,
            interactive: true,
            defaultRadius: defaultRadius,
            surfaceOverride: isGlass ? (node.surface ?? "glass") : node.surface,
            bgOverride: node.bg ?? defaultBg,
            fallbackFill: fallbackFill
        )
        let styledBase = Group {
            if style == "outline" && node.border == nil {
                chromed.overlay {
                    RoundedRectangle(cornerRadius: CGFloat(node.radius ?? Double(defaultRadius)), style: .continuous)
                        .strokeBorder(toneCol.opacity(0.5), lineWidth: 1)
                }
            } else {
                chromed
            }
        }

        if let items = button.items, !items.isEmpty {
            Menu { matchMenuItems(items, ctx: ctx) } label: { styledBase }
                .disabled(button.off ?? false)
        } else if let href = button.href, let url = URL(string: href) {
            Link(destination: url) { styledBase }
                .disabled(button.off ?? false)
        } else if let shr = button.share {
            let item = shr.url ?? shr.text ?? ""
            ShareLink(item: item) { styledBase }
                .disabled(button.off ?? false)
        } else if let hm = button.holdMs, hm > 0, let tap {
            MatchHoldButton(
                durationMs: hm,
                idleLabel: button.label?.renderedString ?? "",
                holdingLabel: button.holdLabel?.renderedString ?? button.label?.renderedString ?? "",
                baseColor: MatchStyle.color(node.bg) ?? Color(red: 0.23, green: 0.12, blue: 0.10),
                fillColor: MatchStyle.color(button.holdColor) ?? Color(red: 0.90, green: 0.36, blue: 0.25),
                fgColor: fg,
                height: CGFloat(node.h ?? 56),
                radius: CGFloat(node.radius ?? 14),
                onComplete: { ctx.tap(tap) }
            )
            .disabled(button.off ?? false)
        } else {
            Button {
                if let tap { ctx.tap(tap) }
            } label: { styledBase }
                .buttonStyle(.plain)
                .disabled(button.off ?? false)
        }
    }
}

private struct MatchHoldButton: View {
    let durationMs: Double
    let idleLabel: String
    let holdingLabel: String
    let baseColor: Color
    let fillColor: Color
    let fgColor: Color
    let height: CGFloat
    let radius: CGFloat
    let onComplete: () -> Void
    @State private var progress: CGFloat = 0
    @State private var holding = false
    @State private var holdTask: Task<Void, Never>?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius >= 999 ? 999 : radius, style: .continuous)
        ZStack {
            baseColor
            GeometryReader { geo in
                fillColor
                    .frame(width: geo.size.width * progress)
                    .frame(maxHeight: .infinity)
            }
            Text(holding ? holdingLabel : idleLabel)
                .font(.system(size: holding ? 16 : 15, weight: .bold))
                .foregroundStyle(fgColor)
                .contentTransition(.interpolate)
        }
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .clipShape(shape)
        .overlay {
            if holding {
                shape.strokeBorder(fillColor.opacity(0.85), lineWidth: 1.5)
            }
        }
        .scaleEffect(holding ? 0.96 : 1.0)
        .animation(.spring(response: 0.24, dampingFraction: 0.72), value: holding)
        .contentShape(shape)
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !holding else { return }
                    holding = true
                    UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                    withAnimation(.linear(duration: durationMs / 1000.0)) { progress = 1 }
                    holdTask?.cancel()
                    holdTask = Task {
                        try? await Task.sleep(nanoseconds: UInt64(durationMs * 1_000_000))
                        guard !Task.isCancelled else { return }
                        await MainActor.run {
                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                            onComplete()
                            holding = false
                            progress = 0
                        }
                    }
                }
                .onEnded { _ in
                    holdTask?.cancel()
                    holdTask = nil
                    holding = false
                    withAnimation(.easeOut(duration: 0.2)) { progress = 0 }
                }
        )
    }
}

private final class MatchCameraPreviewUIView: UIView {
    private let session = AVCaptureSession()
    private let previewLayer = AVCaptureVideoPreviewLayer()
    private var configured = false
    private var currentPosition: AVCaptureDevice.Position = .back
    private var activeDevice: AVCaptureDevice?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.session = session
        layer.addSublayer(previewLayer)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        previewLayer.frame = bounds
    }

    func configure(position: AVCaptureDevice.Position, torch: Bool) {
        if !configured || currentPosition != position {
            configured = true
            currentPosition = position
            let status = AVCaptureDevice.authorizationStatus(for: .video)
            if status == .authorized {
                startSession(position: position, torch: torch)
            } else if status == .notDetermined {
                AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                    guard granted else { return }
                    DispatchQueue.main.async { self?.startSession(position: position, torch: torch) }
                }
            }
        } else {
            setTorch(torch)
        }
    }

    private func startSession(position: AVCaptureDevice.Position, torch: Bool) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            self.session.beginConfiguration()
            self.session.sessionPreset = .high
            for inp in self.session.inputs { self.session.removeInput(inp) }
            let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
                ?? AVCaptureDevice.default(for: .video)
            self.activeDevice = device
            if let device, let input = try? AVCaptureDeviceInput(device: device), self.session.canAddInput(input) {
                self.session.addInput(input)
            }
            self.session.commitConfiguration()
            if !self.session.isRunning { self.session.startRunning() }
            self.setTorch(torch)
        }
    }

    private func setTorch(_ on: Bool) {
        guard let device = activeDevice, device.hasTorch else { return }
        do {
            try device.lockForConfiguration()
            device.torchMode = on ? .on : .off
            device.unlockForConfiguration()
        } catch {}
    }

    deinit {
        if session.isRunning {
            let s = session
            DispatchQueue.global(qos: .utility).async { s.stopRunning() }
        }
    }
}

private struct MatchCameraView: UIViewRepresentable {
    let slot: MatchSlot

    func makeUIView(context: Context) -> MatchCameraPreviewUIView {
        MatchCameraPreviewUIView()
    }

    func updateUIView(_ uiView: MatchCameraPreviewUIView, context: Context) {
        let p = slot.props ?? [:]
        let pos: AVCaptureDevice.Position = p["facing"] == "front" ? .front : .back
        let torch = p["torch"] == "1"
        uiView.configure(position: pos, torch: torch)
    }
}

private struct MatchMapPin: Decodable {
    let lat: Double
    let lng: Double
    let label: String?
    let icon: String?
    let color: String?
}

private struct MatchMapView: View {
    let slot: MatchSlot

    var body: some View {
        let p = slot.props ?? [:]
        let lat = Double(p["lat"] ?? "") ?? 37.3346
        let lng = Double(p["lng"] ?? "") ?? -122.009
        let span = Double(p["span"] ?? "") ?? 0.03
        let isDark = p["dark"] == "1"
        let isStatic = p["static"] == "1"
        let routeColor = MatchStyle.color(p["rc"]) ?? Color(red: 0.78, green: 0.96, blue: 0.32)
        let pins: [MatchMapPin] = {
            guard let raw = p["pins"]?.data(using: .utf8) else { return [] }
            return (try? JSONDecoder().decode([MatchMapPin].self, from: raw)) ?? []
        }()
        let routeCoords: [CLLocationCoordinate2D] = {
            guard let raw = p["route"]?.data(using: .utf8),
                  let pts = try? JSONDecoder().decode([[Double]].self, from: raw) else { return [] }
            return pts.compactMap { $0.count >= 2 ? CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) : nil }
        }()
        let region = MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
            span: MKCoordinateSpan(latitudeDelta: span, longitudeDelta: span)
        )

        Map(initialPosition: .region(region), interactionModes: isStatic ? [] : .all) {
            if routeCoords.count >= 2 {
                MapPolyline(coordinates: routeCoords)
                    .stroke(routeColor, style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
            }
            ForEach(Array(pins.enumerated()), id: \.offset) { _, pin in
                let coord = CLLocationCoordinate2D(latitude: pin.lat, longitude: pin.lng)
                let col = MatchStyle.color(pin.color) ?? .red
                if let icon = pin.icon {
                    Annotation(pin.label ?? "", coordinate: coord) {
                        ZStack {
                            Circle().fill(col).frame(width: 28, height: 28)
                            Image(systemName: MatchStyle.sfSymbol(icon) ?? icon)
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(.white)
                        }
                        .shadow(radius: 3)
                    }
                } else {
                    Marker(pin.label ?? "", coordinate: coord).tint(col)
                }
            }
        }
        .mapStyle(.standard(elevation: .flat))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

// MARK: - 5. Input (P5: covers every native SwiftUI control kind)

private struct InputNodeView: View {
    let node: MatchNode
    let input: MatchInput
    let ctx: MatchRenderContext
    @State private var draft = ""
    @State private var pickedPhoto: PhotosPickerItem?
    @FocusState private var focused: Bool

    private static let isoFormatter = ISO8601DateFormatter()

    private func send(_ value: String) {
        if let tap = node.tap { ctx.onTap(tap.action, value) }
    }

    private func submitLbl(_ raw: String?) -> SwiftUI.SubmitLabel {
        switch raw {
        case "go": return .go
        case "search": return .search
        case "send": return .send
        case "next": return .next
        default: return .done
        }
    }

    private func contentType(_ raw: String?) -> UITextContentType? {
        switch raw {
        case "otp": return .oneTimeCode
        case "email": return .emailAddress
        case "password": return .password
        case "name": return .name
        case "url": return .URL
        case "phone": return .telephoneNumber
        default: return nil
        }
    }

    private func autoCapType(_ raw: String?) -> TextInputAutocapitalization? {
        switch raw {
        case "none": return .never
        case "words": return .words
        case "sentences": return .sentences
        default: return nil
        }
    }

    private func keyboardType(_ kind: String?) -> UIKeyboardType {
        switch kind {
        case "email": return .emailAddress
        case "number": return .decimalPad
        case "url": return .URL
        case "phone": return .phonePad
        default: return .default
        }
    }

    var body: some View {
        let kind = input.kind ?? "text"
        let disabled = input.off ?? false

        Group {
            switch kind {
            case "slider":
                let lo = input.min ?? 0
                let hi = input.max ?? 100
                let val = Binding<Double>(
                    get: { Double(input.value ?? "") ?? lo },
                    set: { send(String(format: "%.2f", $0)) }
                )
                if let step = input.step, step > 0 {
                    Slider(value: val, in: lo...hi, step: step)
                } else {
                    Slider(value: val, in: lo...hi)
                }

            case "stepper":
                let lo = input.min ?? 0
                let hi = input.max ?? 100
                let step = input.step ?? 1
                let val = Binding<Double>(
                    get: { Double(input.value ?? "") ?? lo },
                    set: { send(String(Int($0.rounded()))) }
                )
                Stepper(value: val, in: lo...hi, step: step) {
                    Text(input.label?.renderedString ?? "\(Int(val.wrappedValue))")
                }

            case "date", "time", "datetime":
                let comps: DatePickerComponents = kind == "time" ? .hourAndMinute : (kind == "datetime" ? [.date, .hourAndMinute] : .date)
                let iso = Self.isoFormatter
                let val = Binding<Date>(
                    get: { iso.date(from: input.value ?? "") ?? Date() },
                    set: { send(iso.string(from: $0)) }
                )
                DatePicker(input.label?.renderedString ?? "", selection: val, displayedComponents: comps)

            case "color":
                let val = Binding<Color>(
                    get: { MatchStyle.color(input.value) ?? .accentColor },
                    set: { send(hexString(from: $0)) }
                )
                ColorPicker(input.label?.renderedString ?? "Color", selection: val)

            case "pick":
                let items = input.items ?? []
                let sel = Binding<String>(
                    get: { input.value ?? items.first?.x ?? "" },
                    set: { send($0) }
                )
                let picker = Picker(input.label?.renderedString ?? "", selection: sel) {
                    ForEach(items, id: \.x) { item in
                        Text(item.label.renderedString).tag(item.x)
                    }
                }
                switch input.pickStyle {
                case "segmented":
                    picker.pickerStyle(.segmented)
                case "wheel":
                    picker.pickerStyle(.wheel)
                case "inline":
                    picker.pickerStyle(.inline)
                default:
                    if let lbl = input.label, !lbl.renderedString.isEmpty {
                        HStack(alignment: .center, spacing: 8) {
                            Text(lbl.renderedString)
                                .lineLimit(1)
                            Spacer(minLength: 8)
                            picker
                                .labelsHidden()
                                .pickerStyle(.menu)
                                .fixedSize(horizontal: true, vertical: true)
                        }
                    } else {
                        picker
                            .pickerStyle(.menu)
                            .fixedSize(horizontal: true, vertical: true)
                    }
                }

            case "photo":
                PhotosPicker(selection: $pickedPhoto, matching: .images) {
                    HStack(spacing: 8) {
                        Image(systemName: "photo.on.rectangle.angled")
                        Text(input.label?.renderedString ?? "Choose Photo")
                    }
                    .font(.system(size: 15, weight: .semibold))
                }
                .onChange(of: pickedPhoto) { _, item in
                    guard let item else { return }
                    Task {
                        if let data = try? await item.loadTransferable(type: Data.self) {
                            let url = FileManager.default.temporaryDirectory.appendingPathComponent("match-photo-\(UUID().uuidString).jpg")
                            try? data.write(to: url)
                            await MainActor.run { send(url.absoluteString) }
                        }
                    }
                }

            case "progress":
                if let raw = input.value, let v = Double(raw) {
                    ProgressView(value: min(max(v, 0), 1)) {
                        if let lbl = input.label { Text(lbl.renderedString) }
                    }
                    .tint(MatchStyle.color(input.color) ?? MatchTheme.toneColor(node.tone))
                } else {
                    ProgressView(input.label?.renderedString ?? "")
                        .tint(MatchStyle.color(input.color) ?? MatchTheme.toneColor(node.tone))
                }

            case "password":
                SecureField(input.placeholder?.renderedString ?? "", text: $draft)
                    .font(.system(size: CGFloat(input.size ?? 16), weight: .regular))
                    .foregroundStyle(MatchStyle.color(input.color) ?? .primary)
                    .padding(12)
                    .background(MatchStyle.color(input.bg) ?? Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: CGFloat(input.radius ?? 12)))
                    .focused($focused)
                    .submitLabel(submitLbl(input.submitLabel))
                    .onSubmit { send(draft) }
                    .onChange(of: draft) { _, new in if input.live == true && new != (input.value ?? "") { send(new) } }

            default:
                TextField(
                    input.placeholder?.renderedString ?? "",
                    text: $draft,
                    axis: kind == "multiline" ? .vertical : .horizontal
                )
                .lineLimit(kind == "multiline" ? 3...8 : 1...1)
                .keyboardType(keyboardType(kind))
                .textContentType(contentType(input.contentType))
                .autocorrectionDisabled(input.autoCorrect == false)
                .textInputAutocapitalization(autoCapType(input.autoCap))
                .font(.system(size: CGFloat(input.size ?? 16), weight: .regular))
                .foregroundStyle(MatchStyle.color(input.color) ?? .primary)
                .padding(12)
                .background(MatchStyle.color(input.bg) ?? Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: CGFloat(input.radius ?? 12)))
                .focused($focused)
                .submitLabel(submitLbl(input.submitLabel))
                .onSubmit { send(draft) }
                .onChange(of: draft) { _, new in if input.live == true && new != (input.value ?? "") { send(new) } }
                .toolbar {
                    if input.keyboardDone == true {
                        ToolbarItemGroup(placement: .keyboard) {
                            Spacer()
                            Button("Done") { focused = false; send(draft) }
                        }
                    }
                }
            }
        }
        .disabled(disabled)
        .onAppear {
            draft = input.value ?? ""
            if input.focus == true { focused = true }
        }
        .onChange(of: input.value) { _, new in
            if let new, new != draft { draft = new }
        }
        .onChange(of: input.focus) { _, new in
            if let new { focused = new }
        }
    }

    private func hexString(from color: Color) -> String {
        let ui = UIColor(color)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        ui.getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
    }
}

// MARK: - 6. Toggle

private struct ToggleNodeView: View {
    let toggle: MatchToggle
    let tap: MatchTap?
    let ctx: MatchRenderContext

    var body: some View {
        Toggle(isOn: Binding(get: { toggle.on }, set: { _ in if let tap { ctx.tap(tap) } })) {
            TextNodeView(text: toggle.label, nodeTone: nil)
        }
        .disabled(toggle.off ?? false)
    }
}

// MARK: - 7. Image (P0 initials avatar + ring + dot, P2 symbolEffect, P6 symbolRenderingMode)

private struct ImageNodeView: View {
    let image: MatchImage
    let nodeTone: String?
    let tap: MatchTap?
    let ctx: MatchRenderContext

    @ViewBuilder
    private func applySymbolMode<V: View>(_ v: V) -> some View {
        switch image.mode {
        case "hierarchical":
            v.symbolRenderingMode(.hierarchical)
        case "palette":
            let colors = (image.colors ?? []).compactMap { MatchStyle.color($0) }
            if colors.count >= 2 {
                v.symbolRenderingMode(.palette).foregroundStyle(colors[0], colors[1])
            } else {
                v.symbolRenderingMode(.palette)
            }
        case "multicolor":
            v.symbolRenderingMode(.multicolor)
        default:
            v
        }
    }

    @ViewBuilder
    private func applySymbolStyle<V: View>(_ v: V) -> some View {
        let base = applySymbolMode(v)
        switch image.effect {
        case "pulse": base.symbolEffect(.pulse)
        case "bounce": base.symbolEffect(.bounce, value: image.icon)
        case "wiggle": base.symbolEffect(.wiggle)
        case "breathe": base.symbolEffect(.breathe)
        default: base
        }
    }

    var body: some View {
        let sz = CGFloat(image.size ?? 44)
        let r = CGFloat(image.radius ?? 0)
        let view = Group {
            if let vec = image.vec, let vector = ctx.vectors[vec] {
                let aspect = vector.vb.count == 4 && vector.vb[3] > 0 ? CGFloat(vector.vb[2] / vector.vb[3]) : 1
                MatchVectorDrawing(vector: vector, currentColor: MatchStyle.color(image.color) ?? MatchTheme.toneColor(nodeTone) ?? .primary)
                    .aspectRatio(aspect, contentMode: .fit)
                    .frame(width: image.fill == true ? nil : (image.w ?? image.size).map { CGFloat($0) }, height: (image.h ?? image.size).map { CGFloat($0) })
                    .frame(maxWidth: image.fill == true ? .infinity : nil)
                    .clipShape(RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous))
                    .rotationEffect(.degrees(image.rot ?? 0))
                    .blur(radius: CGFloat(image.blur ?? 0))
            } else if let sym = image.sfSymbol ?? MatchStyle.sfSymbol(image.icon) {
                let rawIcon = image.variableValue != nil
                    ? Image(systemName: sym, variableValue: image.variableValue!)
                    : Image(systemName: sym)
                let icon = rawIcon
                    .font(.system(size: CGFloat(image.size ?? 18), weight: image.weight == nil ? .semibold : MatchStyle.fontWeight(image.weight)))
                    .foregroundStyle(MatchStyle.color(image.color) ?? MatchTheme.toneColor(nodeTone) ?? .primary)
                    .rotationEffect(.degrees(image.rot ?? 0))
                applySymbolStyle(icon)
            } else if let urlStr = image.url, let url = URL(string: urlStr) {
                MatchCachedAsyncImage(url: url, ratio: image.ratio, fit: image.fit)
                .frame(width: image.fill == true ? nil : (image.w ?? image.size).map { CGFloat($0) }, height: (image.h ?? image.size).map { CGFloat($0) })
                .frame(maxWidth: image.fill == true ? .infinity : nil)
                .clipShape(RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous))
            } else if let ini = image.initials {
                let bg = Color(hue: Double(image.hue ?? 200) / 360.0, saturation: 0.58, brightness: 0.52)
                ZStack {
                    Circle().fill(bg)
                    Text(ini).font(.system(size: sz * 0.38, weight: .semibold)).foregroundStyle(.white)
                }
                .frame(width: sz, height: sz)
            }
        }
        let decorated = Group {
            if image.ring == true || image.dot == true {
                view
                    .overlay {
                        if image.ring == true {
                            Circle().strokeBorder(Color(.systemBackground), lineWidth: 2)
                        }
                    }
                    .overlay(alignment: .bottomTrailing) {
                        if image.dot == true {
                            Circle().fill(Color.green).frame(width: max(8, sz * 0.24), height: max(8, sz * 0.24))
                                .overlay(Circle().strokeBorder(Color(.systemBackground), lineWidth: 1.5))
                        }
                    }
            } else {
                view
            }
        }
        if let tap { Button { ctx.tap(tap) } label: { decorated }.buttonStyle(.plain) } else { decorated }
    }
}

// MARK: - 8. List (P7 native List/Form + sticky, P8 adaptive Grid + Scroll + carousel)

private struct ListNodeView: View {
    let list: MatchList
    let ctx: MatchRenderContext
    @State private var scrollPos: Int?
    @State private var itemCenters: [Int: CGFloat] = [:]
    @State private var hasAppeared = false

    var body: some View {
        let kids = list.children ?? []
        let gap = CGFloat(list.gap ?? 10)

        if let miw = list.minItemW, miw > 0 {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: CGFloat(miw)), spacing: gap)], spacing: gap) {
                MatchChildren(kids, ctx: ctx, stretch: true)
            }
        } else if let cols = list.cols, let count = cols.first, count > 0 {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: gap), count: count), spacing: gap) {
                MatchChildren(kids, ctx: ctx, stretch: true)
            }
        } else if list.dir == "sv" {
            // P8: Nested vertical ScrollView + ScrollViewReader + defaultScrollAnchor
            ScrollViewReader { proxy in
                ScrollView(showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: gap) {
                        ForEach(matchIndexed(kids)) { item in
                            MatchNodeView(node: item.node, ctx: ctx).id(item.node.id ?? "")
                        }
                    }
                }
                .defaultScrollAnchor(list.anchor == "bottom" ? .bottom : .top)
                .onChange(of: list.scrollTo) { _, target in
                    if let target, !target.isEmpty {
                        withAnimation(.snappy(duration: 0.25)) { proxy.scrollTo(target, anchor: .bottom) }
                    }
                }
            }
        } else if list.dir == "h" {
            let needsLegacySnap: Bool = {
                guard list.snap == "c" else { return false }
                if #available(iOS 26.0, *) { return false }
                return true
            }()
            let sortedCenters = needsLegacySnap ? itemCenters.keys.sorted().compactMap { itemCenters[$0] } : []
            let hScroll = ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: gap) {
                    ForEach(matchIndexed(kids)) { item in
                        let idx = item.offset
                        let ch = item.node
                        let itemBase = Group {
                            if list.itemWidth == "p" {
                                MatchNodeView(node: ch, ctx: ctx).equatable().containerRelativeFrame(.horizontal)
                            } else {
                                MatchNodeView(node: ch, ctx: ctx).equatable()
                            }
                        }
                        let itemMeasured = Group {
                            if needsLegacySnap {
                                itemBase.background {
                                    GeometryReader { g in
                                        Color.clear.preference(key: MatchItemCentersKey.self, value: [idx: g.frame(in: .named("matchHScroll")).midX])
                                    }
                                }
                            } else {
                                itemBase
                            }
                        }
                        if list.effect == "c" {
                            itemMeasured.scrollTransition { content, phase in
                                content
                                    .scaleEffect(phase.isIdentity ? 1.0 : 0.92)
                                    .opacity(phase.isIdentity ? 1.0 : 0.72)
                            }
                            .id(idx)
                        } else {
                            itemMeasured.id(idx)
                        }
                    }
                }
                .scrollTargetLayout()
            }
            let hScrollSnapped = Group {
                if needsLegacySnap {
                    hScroll
                        .coordinateSpace(name: "matchHScroll")
                        .onPreferenceChange(MatchItemCentersKey.self) { itemCenters = $0 }
                } else {
                    hScroll
                }
            }
            hScrollSnapped
                .matchScrollTargetBehavior(list.snap, centers: sortedCenters)
                .contentMargins(.horizontal, CGFloat(list.peek ?? 0), for: .scrollContent)
                .matchScrollPosition(id: $scrollPos, snap: list.snap)
                .scrollClipDisabled()
                .fixedSize(horizontal: false, vertical: true)
                .onAppear {
                    scrollPos = list.index
                    hasAppeared = true
                }
                .onChange(of: list.index) { _, new in
                    if scrollPos != new {
                        withAnimation(.snappy(duration: 0.22)) { scrollPos = new }
                    }
                }
                .onChange(of: scrollPos) { _, new in
                    guard hasAppeared, let new, let action = list.indexAction else { return }
                    if list.index != nil && new != list.index {
                        ctx.onTap(action, String(new))
                    } else if list.index == nil && new != 0 {
                        ctx.onTap(action, String(new))
                    }
                }
        } else if let style = list.style, style == "inset" || style == "grouped" || (style == "plain" && list.sticky != true) {
            // P7: Real SwiftUI List with Sections, swipeActions, onDelete, onMove
            let listView = List {
                ForEach(matchIndexed(kids)) { item in
                    let ch = item.node
                    if case .stack(let st) = ch.kind, st.isSection == true {
                        let rows = Array((st.children ?? []).dropFirst())
                        Section {
                            ForEach(matchIndexed(rows)) { rowItem in
                                MatchNodeView(node: rowItem.node, ctx: ctx)
                                    .listRowSeparator(list.hideSeparator == true ? .hidden : .automatic)
                            }
                            .onDelete { offsets in
                                if let da = list.deleteAction, let first = offsets.first { ctx.onTap(da, String(first)) }
                            }
                            .onMove { from, to in
                                if let ma = list.moveAction, let f = from.first { ctx.onTap(ma, "\(f),\(to)") }
                            }
                        } header: {
                            if let hd = st.sectionHeader { Text(hd.renderedString) }
                        } footer: {
                            if let ft = st.sectionFooter { Text(ft.renderedString) }
                        }
                    } else {
                        MatchNodeView(node: ch, ctx: ctx)
                            .listRowSeparator(list.hideSeparator == true ? .hidden : .automatic)
                    }
                }
                .onDelete { offsets in
                    if let da = list.deleteAction, let first = offsets.first { ctx.onTap(da, String(first)) }
                }
                .onMove { from, to in
                    if let ma = list.moveAction, let f = from.first { ctx.onTap(ma, "\(f),\(to)") }
                }
            }
            .frame(minHeight: 220)
            if style == "inset" { listView.listStyle(.insetGrouped) }
            else if style == "grouped" { listView.listStyle(.grouped) }
            else { listView.listStyle(.plain) }
        } else if list.sticky == true {
            LazyVStack(alignment: .leading, spacing: gap, pinnedViews: .sectionHeaders) {
                ForEach(matchIndexed(kids)) { item in
                    let ch = item.node
                    if case .stack(let st) = ch.kind, st.isSection == true {
                        let all = st.children ?? []
                        Section {
                            MatchChildren(Array(all.dropFirst()), ctx: ctx)
                        } header: {
                            if let first = all.first { MatchNodeView(node: first, ctx: ctx) }
                        }
                    } else {
                        MatchNodeView(node: ch, ctx: ctx)
                            .listRowSeparator(list.hideSeparator == true ? .hidden : .automatic)
                    }
                }
            }
        } else {
            LazyVStack(alignment: .leading, spacing: gap) {
                MatchChildren(kids, ctx: ctx)
            }
        }
    }
}

// MARK: - 9. Chart (P0 bar & ring + P10 Swift Charts multi-series/bars/pie/donut/selection)

private struct ChartNodeView: View {
    let chart: MatchChart
    let nodeTone: String?
    let ctx: MatchRenderContext
    @State private var selectedX: Int?

    var body: some View {
        let accent = MatchStyle.color(chart.color) ?? MatchTheme.toneColor(nodeTone) ?? Color(red: 0.62, green: 0.91, blue: 0.44)
        let track = MatchStyle.color(chart.bg) ?? Color.primary.opacity(0.14)
        let kind = chart.kind ?? "line"

        if kind == "bar" {
            // P0: Progress bar
            let v = min(max(chart.value ?? 0, 0), 1)
            let h = CGFloat(chart.h ?? 8)
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(track)
                    Capsule().fill(accent).frame(width: geo.size.width * v)
                }
            }
            .frame(height: h)
        } else if kind == "ring" {
            // P0 + open-arc gauge (`sweep`) with optional centered children
            let v = min(max(chart.value ?? 0, 0), 1)
            let sz = CGFloat(chart.size ?? 72)
            let sw = CGFloat(chart.strokeWidth ?? 7)
            let sweep = min(max(chart.sweep ?? 1.0, 0.1), 1.0)
            let startDeg = sweep < 0.99 ? (90.0 + (1.0 - sweep) * 180.0) : -90.0
            ZStack {
                Circle()
                    .trim(from: 0, to: sweep)
                    .stroke(track, style: StrokeStyle(lineWidth: sw, lineCap: .round))
                    .rotationEffect(.degrees(startDeg))
                Circle()
                    .trim(from: 0, to: v * sweep)
                    .stroke(accent, style: StrokeStyle(lineWidth: sw, lineCap: .round))
                    .rotationEffect(.degrees(startDeg))
                if let kids = chart.children, !kids.isEmpty {
                    VStack(spacing: 2) { MatchChildren(kids, ctx: ctx) }
                }
            }
            .frame(width: sz, height: sz)
        } else if kind == "pie" || kind == "donut" {
            // P10: Swift Charts SectorMark
            let pts = chart.points ?? []
            let labels = chart.xLabels ?? []
            let palette: [Color] = [accent, .blue, .orange, .purple, .pink, .teal]
            let sz = CGFloat(chart.size ?? chart.h ?? 160)
            Chart {
                ForEach(Array(pts.enumerated()), id: \.offset) { idx, val in
                    let lbl = idx < labels.count ? labels[idx] : "S\(idx + 1)"
                    SectorMark(
                        angle: .value(lbl, max(0, val)),
                        innerRadius: kind == "donut" ? .ratio(0.58) : .ratio(0),
                        angularInset: 1.5
                    )
                    .cornerRadius(4)
                    .foregroundStyle(palette[idx % palette.count])
                }
            }
            .frame(height: sz)
        } else if kind == "bars" || (chart.series != nil && !(chart.series!.isEmpty)) || chart.selectAction != nil {
            // P10: Swift Charts multi-series / bar / interactive selection
            let series: [MatchChartSeries] = {
                if let s = chart.series, !s.isEmpty { return s }
                return [MatchChartSeries(name: "Series", points: chart.points ?? [], color: chart.color)]
            }()
            let xLabels = chart.xLabels ?? []
            let h = CGFloat(chart.h ?? 160)
            let palette: [Color] = [accent, .blue, .orange, .purple, .pink, .teal]

            Chart {
                ForEach(Array(series.enumerated()), id: \.offset) { sIdx, ser in
                    let col = MatchStyle.color(ser.color) ?? palette[sIdx % palette.count]
                    let sName = ser.name ?? "S\(sIdx + 1)"
                    ForEach(Array(ser.points.enumerated()), id: \.offset) { idx, val in
                        if kind == "bars" {
                            BarMark(x: .value("X", idx), y: .value("Y", val))
                                .foregroundStyle(col)
                                .cornerRadius(4)
                        } else {
                            if chart.area == true || kind == "area" {
                                AreaMark(x: .value("X", idx), y: .value("Y", val), series: .value("S", sName))
                                    .foregroundStyle(col.opacity(0.22))
                            }
                            LineMark(x: .value("X", idx), y: .value("Y", val), series: .value("S", sName))
                                .foregroundStyle(col)
                                .lineStyle(StrokeStyle(lineWidth: CGFloat(chart.strokeWidth ?? 2), lineCap: .round, lineJoin: .round))
                        }
                    }
                }
                if let sel = selectedX {
                    RuleMark(x: .value("Selected", sel))
                        .foregroundStyle(Color.primary.opacity(0.35))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
            }
            .chartXAxis(chart.axis == "none" ? .hidden : .automatic)
            .chartYAxis(chart.axis == "none" ? .hidden : .automatic)
            .chartXSelection(value: $selectedX)
            .onChange(of: selectedX) { _, new in
                if let new, let sa = chart.selectAction { ctx.onTap(sa, String(new)) }
            }
            .frame(height: h)
            .overlay(alignment: .bottomLeading) {
                if !xLabels.isEmpty && chart.axis != "none" { EmptyView() }
            }
        } else {
            // Fast Canvas path for single-series line/area & axis-less sparklines
            let pts = chart.points ?? []
            let h = CGFloat(chart.h ?? 150)
            let yLabels = chart.yLabels ?? []
            let xLabels = chart.xLabels ?? []

            VStack(spacing: 8) {
                HStack(alignment: .center, spacing: 8) {
                    Canvas { gc, size in
                        guard pts.count >= 2 else { return }
                        var minV = pts.min() ?? 0
                        var maxV = pts.max() ?? 1
                        if case .range(let lo, let hi) = chart.domain {
                            minV = lo; maxV = hi
                        } else if chart.domain == .padded {
                            let rawSpan = max(maxV - minV, 1e-6)
                            minV -= rawSpan * 0.1
                            maxV += rawSpan * 0.1
                        }
                        let span = max(maxV - minV, 1e-6)
                        let padY: CGFloat = 10
                        let plotW = size.width - 6
                        let plotH = size.height - padY * 2
                        let gridCount = chart.grid ?? 3
                        if chart.axis != "none" {
                            for i in 0..<gridCount {
                                let y = padY + plotH * CGFloat(i) / CGFloat(max(gridCount - 1, 1))
                                var g = Path(); g.move(to: CGPoint(x: 0, y: y)); g.addLine(to: CGPoint(x: plotW, y: y))
                                gc.stroke(g, with: .color(track), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                            }
                            var vRule = Path(); vRule.move(to: CGPoint(x: plotW, y: padY)); vRule.addLine(to: CGPoint(x: plotW, y: padY + plotH))
                            gc.stroke(vRule, with: .color(track), lineWidth: 1)
                        }

                        var line = Path()
                        var last = CGPoint.zero
                        var areaPath = Path()
                        for (idx, rawVal) in pts.enumerated() {
                            let val = min(max(rawVal, minV), maxV)
                            let x = plotW * CGFloat(idx) / CGFloat(pts.count - 1)
                            let y = padY + plotH * (1 - CGFloat((val - minV) / span))
                            last = CGPoint(x: x, y: y)
                            if idx == 0 { line.move(to: last); areaPath.move(to: last) } else { line.addLine(to: last); areaPath.addLine(to: last) }
                        }
                        if chart.area == true || kind == "area" {
                            areaPath.addLine(to: CGPoint(x: plotW, y: padY + plotH))
                            areaPath.addLine(to: CGPoint(x: 0, y: padY + plotH))
                            areaPath.closeSubpath()
                            gc.fill(areaPath, with: .linearGradient(Gradient(colors: [accent.opacity(0.25), accent.opacity(0)]), startPoint: CGPoint(x: 0, y: padY), endPoint: CGPoint(x: 0, y: padY + plotH)))
                        }
                        gc.stroke(line, with: .color(accent), style: StrokeStyle(lineWidth: CGFloat(chart.strokeWidth ?? 2), lineCap: .round, lineJoin: .round))
                        if chart.dot ?? false {
                            gc.fill(Path(ellipseIn: CGRect(x: last.x - 13, y: last.y - 13, width: 26, height: 26)), with: .color(accent.opacity(0.18)))
                            gc.fill(Path(ellipseIn: CGRect(x: last.x - 4.2, y: last.y - 4.2, width: 8.4, height: 8.4)), with: .color(accent))
                        }
                    }
                    .frame(height: h)

                    if !yLabels.isEmpty && chart.axis != "none" {
                        VStack(alignment: .trailing) {
                            ForEach(Array(yLabels.enumerated()), id: \.offset) { idx, lbl in
                                if idx > 0 { Spacer(minLength: 0) }
                                Text(lbl).font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).monospacedDigit()
                            }
                        }
                        .frame(height: h)
                    }
                }
                if !xLabels.isEmpty && chart.axis != "none" {
                    HStack {
                        ForEach(Array(xLabels.enumerated()), id: \.offset) { idx, lbl in
                            if idx > 0 { Spacer(minLength: 0) }
                            Text(lbl).font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.trailing, 34)
                }
            }
        }
    }
}
