import SwiftUI
#if canImport(WidgetKit)
import WidgetKit
#endif
#if canImport(AppIntents)
import AppIntents
#endif

/// Pure SwiftUI WidgetKit renderer for Match Wire v1 widget documents.
/// Strictly App-Extension safe: zero UIApplication references, zero UIKit host views.
public struct MatchWidgetView: View {
    public let document: MatchWidgetDocument
    public let family: MatchWidgetFamily
    public let appGroup: String?

    public init(
        document: MatchWidgetDocument,
        family: MatchWidgetFamily = .small,
        appGroup: String? = nil
    ) {
        self.document = document
        self.family = family
        self.appGroup = appGroup
    }

    @Environment(\.colorScheme) private var envScheme

    private var effectiveDark: Bool {
        if document.scheme == "light" { return false }
        if document.scheme == "dark" { return true }
        return envScheme == .dark
    }

    private var rootPadding: CGFloat {
        if let pad = document.widget?.pad { return CGFloat(pad) }
        return family.isAccessory ? 0 : 14
    }

    public var body: some View {
        let content = VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(document.body.enumerated()), id: \.offset) { _, node in
                MatchWidgetNodeView(node: node, isDark: effectiveDark, appGroup: appGroup)
            }
        }
        .padding(rootPadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .modifier(MatchWidgetRootURLModifier(urlString: document.widget?.url))

        #if canImport(WidgetKit)
        if #available(iOS 17.0, macOS 14.0, *) {
            content.containerBackground(for: .widget) {
                MatchWidgetBackgroundView(spec: document.bg, isDark: effectiveDark, isAccessory: family.isAccessory)
            }
        } else {
            content.background(
                MatchWidgetBackgroundView(spec: document.bg, isDark: effectiveDark, isAccessory: family.isAccessory)
            )
        }
        #else
        content.background(
            MatchWidgetBackgroundView(spec: document.bg, isDark: effectiveDark, isAccessory: family.isAccessory)
        )
        #endif
    }
}

private struct MatchWidgetRootURLModifier: ViewModifier {
    let urlString: String?
    func body(content: Content) -> some View {
        if let urlString, let url = URL(string: urlString) {
            content.widgetURL(url)
        } else {
            content
        }
    }
}

// MARK: - Background Fill (Solid or Linear Gradient)

private struct MatchWidgetBackgroundView: View {
    let spec: String?
    let isDark: Bool
    let isAccessory: Bool

    var body: some View {
        if isAccessory {
            Color.clear
        } else if let spec, !spec.isEmpty {
            let stops = MatchWidgetColor.parseGradient(spec)
            if stops.count >= 2 {
                LinearGradient(colors: stops, startPoint: .topLeading, endPoint: .bottomTrailing)
            } else if let color = MatchWidgetColor.parse(spec, isDark: isDark) {
                color
            } else {
                defaultBackground
            }
        } else {
            defaultBackground
        }
    }

    private var defaultBackground: Color {
        isDark ? Color(red: 0.09, green: 0.09, blue: 0.11) : Color(red: 0.97, green: 0.97, blue: 0.98)
    }
}

// MARK: - Node Renderer

private struct MatchWidgetNodeView: View {
    let node: MatchWidgetNode
    let isDark: Bool
    let appGroup: String?

    var body: some View {
        if node.hidden == true {
            EmptyView()
        } else {
            let base = AnyView(renderCore)
                .modifier(MatchWidgetChromeModifier(node: node, isDark: isDark))
            if let href = resolvedLinkURL, let url = URL(string: href) {
                Link(destination: url) { base }
                    .buttonStyle(.plain)
            } else {
                base
            }
        }
    }

    private var resolvedLinkURL: String? {
        if let lu = node.linkUrl, !lu.isEmpty { return lu }
        if case .button(let b) = node.kind, let href = b.href, !href.isEmpty { return href }
        return nil
    }

    @ViewBuilder
    private var renderCore: some View {
        switch node.kind {
        case .spacer:
            Spacer(minLength: 0)

        case .divider:
            Rectangle()
                .fill(isDark ? Color.white.opacity(0.12) : Color.black.opacity(0.10))
                .frame(height: 0.5)

        case .stack(let st):
            renderStack(st)

        case .row(let row):
            renderRow(row)

        case .text(let tx):
            renderText(tx)

        case .button(let btn):
            renderButton(btn)

        case .image(let img):
            renderImage(img)

        case .chart(let ch):
            renderChart(ch)

        case .unsupported:
            EmptyView()
        }
    }

    @ViewBuilder
    private func renderStack(_ st: MatchWidgetStack) -> some View {
        let kids = st.children ?? []
        let spacing = CGFloat(st.gap ?? 0)
        switch st.dir {
        case "h":
            HStack(alignment: verticalAlignment(st.valign), spacing: spacing) {
                if st.justify == "end" || st.justify == "center" { Spacer(minLength: 0) }
                ForEach(Array(kids.enumerated()), id: \.offset) { idx, child in
                    if st.justify == "between" && idx > 0 { Spacer(minLength: 0) }
                    MatchWidgetNodeView(node: child, isDark: isDark, appGroup: appGroup)
                }
                if st.justify == "center" { Spacer(minLength: 0) }
            }
        case "z":
            ZStack(alignment: zAlignment(align: st.align, valign: st.valign)) {
                ForEach(Array(kids.enumerated()), id: \.offset) { _, child in
                    MatchWidgetNodeView(node: child, isDark: isDark, appGroup: appGroup)
                }
            }
        default:
            VStack(alignment: horizontalAlignment(st.align), spacing: spacing) {
                if st.justify == "end" || st.justify == "center" { Spacer(minLength: 0) }
                ForEach(Array(kids.enumerated()), id: \.offset) { idx, child in
                    if st.justify == "between" && idx > 0 { Spacer(minLength: 0) }
                    MatchWidgetNodeView(node: child, isDark: isDark, appGroup: appGroup)
                }
                if st.justify == "center" { Spacer(minLength: 0) }
            }
        }
    }

    @ViewBuilder
    private func renderRow(_ row: MatchWidgetRow) -> some View {
        let kids = row.children ?? []
        let spacing = CGFloat(row.gap ?? 6)
        HStack(alignment: verticalAlignment(row.valign), spacing: spacing) {
            if row.justify == "end" || row.justify == "center" { Spacer(minLength: 0) }
            ForEach(Array(kids.enumerated()), id: \.offset) { idx, child in
                if row.justify == "between" && idx > 0 { Spacer(minLength: 0) }
                MatchWidgetNodeView(node: child, isDark: isDark, appGroup: appGroup)
            }
            if row.justify == "center" { Spacer(minLength: 0) }
        }
    }

    @ViewBuilder
    private func renderText(_ tx: MatchWidgetText) -> some View {
        let font = matchFont(for: tx)
        let fg = MatchWidgetColor.resolve(color: tx.color, tone: tx.tone ?? node.tone, isDark: isDark)
        let textView: Text = {
            if let ts = tx.timer {
                let date = Date(timeIntervalSince1970: ts > 1e11 ? ts / 1000.0 : ts)
                switch tx.timerStyle {
                case "relative": return Text(date, style: .relative)
                case "offset": return Text(date, style: .offset)
                default: return Text(date, style: .timer)
                }
            }
            var str = tx.renderedString
            if tx.casing == "upper" { str = str.uppercased() }
            else if tx.casing == "lower" { str = str.lowercased() }
            return Text(str)
        }()

        textView
            .font(font)
            .foregroundStyle(fg)
            .multilineTextAlignment(textAlignment(tx.align))
            .lineLimit(tx.maxLines)
            .minimumScaleFactor(CGFloat(tx.minScale ?? 1.0))
            .tracking(CGFloat(tx.tracking ?? 0))
    }

    @ViewBuilder
    private func renderButton(_ btn: MatchWidgetButton) -> some View {
        let fg = MatchWidgetColor.resolve(color: btn.color, tone: btn.tone ?? node.tone, isDark: isDark)
        let bgColor: Color = {
            if let bg = btn.bg, let c = MatchWidgetColor.parse(bg, isDark: isDark) { return c }
            switch btn.style {
            case "primary": return Color.accentColor
            case "chip", "soft": return isDark ? Color.white.opacity(0.12) : Color.black.opacity(0.07)
            default: return .clear
            }
        }()
        let labelColor: Color = btn.style == "primary" && btn.color == nil ? .white : fg
        let corner = CGFloat(btn.radius ?? (btn.style == "chip" ? 999 : 10))

        Group {
            if let kids = btn.children, !kids.isEmpty {
                HStack(spacing: 6) {
                    ForEach(Array(kids.enumerated()), id: \.offset) { _, child in
                        MatchWidgetNodeView(node: child, isDark: isDark, appGroup: appGroup)
                    }
                }
            } else {
                HStack(spacing: 5) {
                    if let icon = btn.icon {
                        Image(systemName: MatchWidgetIcons.sfSymbol(for: icon))
                            .font(.system(size: 13, weight: .semibold))
                    }
                    if let label = btn.label {
                        renderText(label)
                    }
                    if let ti = btn.trailingIcon {
                        Image(systemName: MatchWidgetIcons.sfSymbol(for: ti))
                            .font(.system(size: 12, weight: .semibold))
                    }
                }
                .foregroundStyle(labelColor)
            }
        }
        .padding(.horizontal, CGFloat(btn.padX ?? btn.pad ?? (btn.style == "plain" ? 0 : 10)))
        .padding(.vertical, CGFloat(btn.padY ?? btn.pad ?? (btn.style == "plain" ? 0 : 6)))
        .background(bgColor, in: RoundedRectangle(cornerRadius: corner, style: .continuous))
    }

    @ViewBuilder
    private func renderImage(_ img: MatchWidgetImage) -> some View {
        if let sym = img.sfSymbol ?? img.icon {
            let size = CGFloat(img.iconSize ?? node.w ?? node.h ?? 20)
            let weight = fontWeight(img.iconWeight)
            let tint = MatchWidgetColor.resolve(color: img.iconColor, tone: node.tone, isDark: isDark)
            Image(systemName: MatchWidgetIcons.sfSymbol(for: sym))
                .font(.system(size: size, weight: weight))
                .foregroundStyle(tint)
        } else if let ini = img.initials {
            let size = CGFloat(node.w ?? node.h ?? 32)
            Text(ini)
                .font(.system(size: size * 0.42, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(Color.accentColor, in: Circle())
        } else if let urlStr = img.url {
            if let loaded = loadWidgetImage(urlStr) {
                let resized = loaded.resizable()
                if img.fit == "contain" {
                    resized.aspectRatio(contentMode: .fit)
                } else {
                    resized.aspectRatio(contentMode: .fill)
                }
            } else {
                Image(systemName: "photo")
                    .foregroundStyle(.secondary)
            }
        } else {
            EmptyView()
        }
    }

    @ViewBuilder
    private func renderChart(_ ch: MatchWidgetChart) -> some View {
        let accent = MatchWidgetColor.resolve(color: ch.color, tone: node.tone, isDark: isDark)
        let track = MatchWidgetColor.parse(ch.trackColor, isDark: isDark)
            ?? (isDark ? Color.white.opacity(0.14) : Color.black.opacity(0.08))

        switch ch.kind {
        case "ring":
            let progress = max(0, min(1, ch.value ?? 0))
            let sw = CGFloat(ch.strokeWidth ?? 6)
            ZStack {
                Circle()
                    .stroke(track, lineWidth: sw)
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(accent, style: StrokeStyle(lineWidth: sw, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            .padding(sw / 2)

        case "bars":
            let pts = ch.points ?? []
            let maxVal = max(pts.max() ?? 1, 0.0001)
            let barH = CGFloat(ch.height ?? node.h ?? 40)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Array(pts.enumerated()), id: \.offset) { _, val in
                    let frac = max(0.08, min(1, val / maxVal))
                    RoundedRectangle(cornerRadius: CGFloat(ch.radius ?? 3), style: .continuous)
                        .fill(accent)
                        .frame(maxWidth: .infinity)
                        .frame(height: barH * CGFloat(frac))
                }
            }
            .frame(height: barH, alignment: .bottom)

        case "line", "area":
            let pts = ch.points ?? []
            let chartH = CGFloat(ch.height ?? node.h ?? 40)
            GeometryReader { geo in
                if pts.count >= 2 {
                    let lo = pts.min() ?? 0
                    let hi = max(pts.max() ?? 1, lo + 0.0001)
                    let span = hi - lo
                    let stepX = geo.size.width / CGFloat(pts.count - 1)
                    let linePath = Path { p in
                        for (i, v) in pts.enumerated() {
                            let x = CGFloat(i) * stepX
                            let y = geo.size.height * (1 - CGFloat((v - lo) / span))
                            if i == 0 { p.move(to: CGPoint(x: x, y: y)) }
                            else { p.addLine(to: CGPoint(x: x, y: y)) }
                        }
                    }
                    if ch.kind == "area" {
                        Path { p in
                            p.addPath(linePath)
                            p.addLine(to: CGPoint(x: geo.size.width, y: geo.size.height))
                            p.addLine(to: CGPoint(x: 0, y: geo.size.height))
                            p.closeSubpath()
                        }
                        .fill(LinearGradient(colors: [accent.opacity(0.35), accent.opacity(0.02)], startPoint: .top, endPoint: .bottom))
                    }
                    linePath.stroke(accent, style: StrokeStyle(lineWidth: CGFloat(ch.strokeWidth ?? 2), lineCap: .round, lineJoin: .round))
                }
            }
            .frame(height: chartH)

        default: // "bar" progress bar
            let progress = max(0, min(1, ch.value ?? 0))
            let barH = CGFloat(ch.height ?? node.h ?? 6)
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(track)
                    Capsule()
                        .fill(accent)
                        .frame(width: max(barH, geo.size.width * CGFloat(progress)))
                }
            }
            .frame(height: barH)
        }
    }

    // MARK: - Helpers

    private func loadWidgetImage(_ source: String) -> Image? {
        #if canImport(UIKit)
        if source.hasPrefix("data:image/"),
           let comma = source.firstIndex(of: ","),
           let data = Data(base64Encoded: String(source[source.index(after: comma)...])),
           let ui = UIImage(data: data) {
            return Image(uiImage: ui)
        }
        if source.hasPrefix("file://"), let url = URL(string: source), let ui = UIImage(contentsOfFile: url.path) {
            return Image(uiImage: ui)
        }
        if let appGroup,
           let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup),
           let ui = UIImage(contentsOfFile: root.appendingPathComponent(source).path) {
            return Image(uiImage: ui)
        }
        if let ui = UIImage(named: source) {
            return Image(uiImage: ui)
        }
        #endif
        return nil
    }

    private func horizontalAlignment(_ align: String?) -> HorizontalAlignment {
        switch align {
        case "center": return .center
        case "trailing": return .trailing
        default: return .leading
        }
    }

    private func verticalAlignment(_ valign: String?) -> VerticalAlignment {
        switch valign {
        case "top": return .top
        case "bottom": return .bottom
        case "baseline": return .firstTextBaseline
        default: return .center
        }
    }

    private func zAlignment(align: String?, valign: String?) -> Alignment {
        let h = horizontalAlignment(align)
        let v = verticalAlignment(valign)
        return Alignment(horizontal: h, vertical: v)
    }

    private func textAlignment(_ align: String?) -> TextAlignment {
        switch align {
        case "center": return .center
        case "trailing": return .trailing
        default: return .leading
        }
    }

    private func fontWeight(_ wt: String?) -> Font.Weight {
        switch wt {
        case "ultralight": return .ultraLight
        case "thin": return .thin
        case "light": return .light
        case "medium": return .medium
        case "semibold": return .semibold
        case "bold": return .bold
        case "heavy": return .heavy
        case "black": return .black
        default: return .regular
        }
    }

    private func matchFont(for tx: MatchWidgetText) -> Font {
        let (defaultSize, defaultWeight): (CGFloat, Font.Weight) = {
            switch tx.style {
            case "hero": return (32, .bold)
            case "display": return (24, .bold)
            case "title": return (18, .semibold)
            case "value": return (20, .bold)
            case "lead": return (16, .medium)
            case "sub": return (14, .semibold)
            case "button": return (13, .semibold)
            case "label": return (12, .medium)
            case "eyebrow": return (10, .semibold)
            case "badge": return (10, .bold)
            case "caption", "detail": return (11, .regular)
            case "mono": return (13, .medium)
            default: return (14, .regular)
            }
        }()
        let sz = tx.size.map { CGFloat($0) } ?? defaultSize
        let wt = tx.weight.map { fontWeight($0) } ?? defaultWeight
        let design: Font.Design = {
            if tx.mono == true || tx.style == "mono" || tx.fontFamily == "mono" { return .monospaced }
            if tx.fontFamily == "serif" { return .serif }
            if tx.fontFamily == "rounded" { return .rounded }
            return .default
        }()
        let base = Font.system(size: sz, weight: wt, design: design)
        return tx.italic == true ? base.italic() : base
    }
}

// MARK: - Universal Chrome Modifier

private struct MatchWidgetChromeModifier: ViewModifier {
    let node: MatchWidgetNode
    let isDark: Bool

    func body(content: Content) -> some View {
        let r = CGFloat(node.radius ?? (node.surface != nil ? 12 : 0))
        content
            .padding(edgeInsets)
            .frame(
                minWidth: node.minW.map { CGFloat($0) },
                idealWidth: node.w.map { CGFloat($0) },
                maxWidth: node.fill == true || (node.flex ?? 0) > 0 ? .infinity : node.maxW.map { CGFloat($0) },
                minHeight: node.minH.map { CGFloat($0) },
                idealHeight: node.h.map { CGFloat($0) },
                maxHeight: node.maxH.map { CGFloat($0) }
            )
            .frame(width: node.w.map { CGFloat($0) }, height: node.h.map { CGFloat($0) })
            .background(backgroundShape(radius: r))
            .overlay(borderShape(radius: r))
            .clipShape(RoundedRectangle(cornerRadius: r, style: .continuous))
            .opacity(node.opacity ?? 1.0)
            .modifier(MatchWidgetA11yModifier(label: node.a11yLabel))
    }

    private var edgeInsets: EdgeInsets {
        if let e = node.padEdges, e.count == 4 {
            return EdgeInsets(top: CGFloat(e[0]), leading: CGFloat(e[3]), bottom: CGFloat(e[2]), trailing: CGFloat(e[1]))
        }
        let h = CGFloat(node.padX ?? node.pad ?? 0)
        let v = CGFloat(node.padY ?? node.pad ?? 0)
        return EdgeInsets(top: v, leading: h, bottom: v, trailing: h)
    }

    @ViewBuilder
    private func backgroundShape(radius: CGFloat) -> some View {
        if let bg = node.bg, !bg.isEmpty {
            let stops = MatchWidgetColor.parseGradient(bg)
            if stops.count >= 2 {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(LinearGradient(colors: stops, startPoint: .topLeading, endPoint: .bottomTrailing))
            } else if let c = MatchWidgetColor.parse(bg, isDark: isDark) {
                RoundedRectangle(cornerRadius: radius, style: .continuous).fill(c)
            }
        } else if let sf = node.surface {
            let fill: Color = {
                switch sf {
                case "elevated", "solid": return isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.05)
                case "soft", "inset", "glass", "glass-dark", "glass-tint": return isDark ? Color.white.opacity(0.06) : Color.black.opacity(0.04)
                default: return .clear
                }
            }()
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(fill)
        }
    }

    @ViewBuilder
    private func borderShape(radius: CGFloat) -> some View {
        if let bd = node.border, bd != "none" {
            let strokeColor = MatchWidgetColor.parse(bd, isDark: isDark)
                ?? (isDark ? Color.white.opacity(0.14) : Color.black.opacity(0.10))
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .stroke(strokeColor, lineWidth: CGFloat(node.borderWidth ?? 1))
        }
    }
}

private struct MatchWidgetA11yModifier: ViewModifier {
    let label: String?
    func body(content: Content) -> some View {
        if let label, !label.isEmpty {
            content.accessibilityLabel(Text(label))
        } else {
            content
        }
    }
}

// MARK: - Color & Icon Helpers

public enum MatchWidgetColor {
    public static func resolve(color: String?, tone: String?, isDark: Bool) -> Color {
        if let color, let c = parse(color, isDark: isDark) { return c }
        switch tone {
        case "dim": return isDark ? Color.white.opacity(0.62) : Color.black.opacity(0.55)
        case "green": return Color(red: 0.20, green: 0.78, blue: 0.35)
        case "amber": return Color(red: 0.96, green: 0.62, blue: 0.04)
        case "orange": return Color(red: 1.00, green: 0.58, blue: 0.00)
        case "red": return Color(red: 1.00, green: 0.27, blue: 0.23)
        case "blue": return Color(red: 0.04, green: 0.52, blue: 1.00)
        case "violet": return Color(red: 0.69, green: 0.32, blue: 0.87)
        case "slate": return Color(red: 0.56, green: 0.56, blue: 0.58)
        default: return isDark ? .white : Color(red: 0.08, green: 0.08, blue: 0.10)
        }
    }

    public static func parseGradient(_ spec: String) -> [Color] {
        let parts = spec.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count >= 2 else { return [] }
        let colors = parts.compactMap { parse($0, isDark: true) }
        return colors.count >= 2 ? colors : []
    }

    public static func parse(_ raw: String?, isDark: Bool) -> Color? {
        guard let raw = raw?.trimmingCharacters(in: .whitespaces), !raw.isEmpty else { return nil }
        if raw == "clear" || raw == "transparent" { return .clear }
        if raw.hasPrefix("#") {
            let hex = String(raw.dropFirst())
            var val: UInt64 = 0
            guard Scanner(string: hex).scanHexInt64(&val) else { return nil }
            switch hex.count {
            case 6:
                let r = Double((val >> 16) & 0xFF) / 255.0
                let g = Double((val >> 8) & 0xFF) / 255.0
                let b = Double(val & 0xFF) / 255.0
                return Color(red: r, green: g, blue: b)
            case 8:
                let r = Double((val >> 24) & 0xFF) / 255.0
                let g = Double((val >> 16) & 0xFF) / 255.0
                let b = Double((val >> 8) & 0xFF) / 255.0
                let a = Double(val & 0xFF) / 255.0
                return Color(red: r, green: g, blue: b, opacity: a)
            default:
                return nil
            }
        }
        return nil
    }
}

private enum MatchWidgetIcons {
    private static let map: [String: String] = [
        "play": "play.fill",
        "pause": "pause.fill",
        "headphones": "headphones",
        "flame": "flame.fill",
        "fire": "flame.fill",
        "star": "star.fill",
        "heart": "heart.fill",
        "check": "checkmark.circle.fill",
        "clock": "clock.fill",
        "calendar": "calendar",
        "bookmark": "bookmark.fill",
        "chevron-right": "chevron.right",
        "arrow-right": "arrow.right",
        "sparkles": "sparkles",
        "book": "book.fill",
        "waveform": "waveform",
        "bolt": "bolt.fill",
    ]

    static func sfSymbol(for name: String) -> String {
        map[name] ?? name
    }
}
