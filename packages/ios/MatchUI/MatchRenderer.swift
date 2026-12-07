import SwiftUI

// Pure SwiftUI renderer for Match UI's 12 orthogonal primitives.

public struct MatchRenderContext {
    public let onTap: (String, String) -> Void
    public let slot: (MatchSlot) -> AnyView

    public init(onTap: @escaping (String, String) -> Void, slot: @escaping (MatchSlot) -> AnyView = { _ in AnyView(EmptyView()) }) {
        self.onTap = onTap
        self.slot = slot
    }

    public func tap(_ t: MatchTap) { onTap(t.action, t.arg) }
}

public enum MatchStyle {
    public static func color(_ raw: String?) -> Color? {
        guard let raw else { return nil }
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s == "transparent" || s == "clear" { return .clear }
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
        let map: [String: String] = [
            "home": "house.fill", "credit-card": "creditcard", "users": "person.2", "globe": "globe",
            "plus": "plus", "chevron-down": "chevron.down", "chevron-right": "chevron.right", "chevron-up": "chevron.up",
            "arrow-up-down": "arrow.up.arrow.down", "arrow-down": "arrow.down", "arrow-up": "arrow.up", "arrow-left": "arrow.left",
            "help-circle": "questionmark.circle", "bell": "bell", "wallet": "wallet.bifold.fill",
            "sliders-vertical": "slider.vertical.3", "gift": "gift", "qr-code": "qrcode",
            "rotate-ccw": "clock.arrow.circlepath", "repeat": "arrow.triangle.2.circlepath",
            "x": "xmark", "delete": "delete.left.fill", "trending-up": "chart.line.uptrend.xyaxis",
            "info": "info.circle", "send": "paperplane", "check": "checkmark", "search": "magnifyingglass",
            "star": "star.fill", "star-outline": "star",
            "clock": "clock", "map-pin": "mappin.and.ellipse", "share": "square.and.arrow.up",
            "mail": "envelope.fill", "ticket": "ticket.fill", "more-horizontal": "ellipsis",
            "menu": "line.3.horizontal", "cloud-sun": "cloud.sun", "compass": "safari.fill",
            "message-circle": "bubble.left.fill", "chevron-left": "chevron.left",
            "sparkles": "sparkles", "calendar": "calendar", "check-circle": "checkmark.circle.fill",
            "calendar-plus": "calendar.badge.plus", "safari": "safari", "flag": "flag",
            "poster": "doc.richtext", "qr-viewfinder": "qrcode.viewfinder", "link": "link",
            "airplane": "airplane", "airplane-departure": "airplane.departure",
            "airplane-arrival": "airplane.arrival", "lock": "lock.fill",
            "copy": "doc.on.doc", "download": "arrow.down.to.line",
            "walk": "figure.walk", "seat": "figure.seated.seatbelt",
            "passport": "book.closed.fill", "person": "person.crop.circle.fill",
            "arrow-up-right": "arrow.up.right.circle.fill", "arrow-down-right": "arrow.down.right.circle.fill",
        ]
        return map[icon] ?? icon
    }
}

public struct MatchBackdrop: View {
    public let spec: String
    public init(spec: String) { self.spec = spec }

    public var body: some View {
        let isRadial = spec.hasPrefix("radial:")
        let raw = isRadial ? String(spec.dropFirst(7)) : spec
        let stops = raw.split(separator: ",").compactMap { MatchStyle.color(String($0)) }
        if stops.count >= 2 {
            if isRadial {
                RadialGradient(colors: stops, center: UnitPoint(x: 0.5, y: 0.0), startRadius: 10, endRadius: 420)
            } else {
                LinearGradient(colors: stops, startPoint: .top, endPoint: .bottom)
            }
        } else if let c = stops.first {
            c
        } else {
            Color.clear
        }
    }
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
        if surface == "glass" || surface == "glass-tint" {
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
}

public struct MatchNodeView: View {
    public let node: MatchNode
    public let ctx: MatchRenderContext

    public init(node: MatchNode, ctx: MatchRenderContext) {
        self.node = node
        self.ctx = ctx
    }

    public var body: some View {
        let expanded = (node.flex ?? 0) > 0
        let base = Group {
            switch node.kind {
            case .stack(let s): StackNodeView(stack: s, tap: node.tap, expanded: expanded, ctx: ctx)
            case .row(let r): RowNodeView(row: r, tap: node.tap, expanded: expanded, ctx: ctx)
            case .text(let t): TextNodeView(text: t)
            case .button(let b): ButtonNodeView(button: b, nodeTap: node.tap, expanded: expanded, ctx: ctx)
            case .input(let i): InputNodeView(input: i, tap: node.tap, ctx: ctx)
            case .toggle(let t): ToggleNodeView(toggle: t, tap: node.tap, ctx: ctx)
            case .image(let img): ImageNodeView(image: img, tap: node.tap, ctx: ctx)
            case .list(let l): ListNodeView(list: l, ctx: ctx)
            case .chart(let c): ChartNodeView(chart: c, ctx: ctx)
            case .slot(let s): ctx.slot(s)
            case .unknown: EmptyView()
            }
        }
        if expanded {
            let align: Alignment = {
                if case .stack(let s) = node.kind, s.align == "center" { return .center }
                if case .stack(let s) = node.kind, s.align == "trailing" { return .trailing }
                if case .button = node.kind { return .center }
                return .leading
            }()
            base.frame(maxWidth: .infinity, alignment: align)
        } else {
            base
        }
    }
}

private struct StackNodeView: View {
    let stack: MatchStack
    let tap: MatchTap?
    let expanded: Bool
    let ctx: MatchRenderContext

    var body: some View {
        let kids = stack.children ?? []
        let r = CGFloat(stack.radius ?? 0)
        let padH = CGFloat(stack.padX ?? stack.pad ?? 0)
        let padV = CGFloat(stack.padY ?? stack.pad ?? 0)

        if kids.isEmpty && stack.bg == nil && stack.surface == nil && stack.w == nil && stack.h == nil {
            Spacer(minLength: 0)
        } else {
            let content: AnyView = stack.dir == "z"
                ? AnyView(ZStack(alignment: boxAlign(stack.align)) {
                    ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
                })
                : AnyView(VStack(alignment: hAlign(stack.align), spacing: CGFloat(stack.gap ?? 0)) {
                    ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
                })

            let isGlass = stack.surface == "glass" || stack.surface == "glass-tint"
            let styled = content
                .padding(.horizontal, padH)
                .padding(.vertical, padV)
                .frame(width: stack.w.map { CGFloat($0) }, height: stack.h.map { CGFloat($0) }, alignment: boxAlign(stack.align))
                .frame(maxWidth: (stack.fill == true || expanded) && stack.w == nil ? .infinity : nil, alignment: boxAlign(stack.align))
                .background { if !isGlass, let bg = stack.bg { MatchBackdrop(spec: bg) } }
                .matchClipIfNeeded(radius: r, enabled: !isGlass && (r > 0 || stack.bleed == true))
                .overlay {
                    if !isGlass, let bd = stack.border, bd != "none", let c = MatchStyle.color(bd) {
                        RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous)
                            .strokeBorder(c, lineWidth: CGFloat(stack.borderWidth ?? 1))
                    }
                }
                .matchGlass(surface: stack.surface, tint: MatchStyle.color(stack.bg), interactive: tap != nil, radius: r)
                .offset(x: CGFloat(stack.offsetX ?? 0), y: CGFloat(stack.offsetY ?? 0))

            if let tap {
                Button { ctx.tap(tap) } label: { styled }.buttonStyle(.plain)
            } else {
                styled
            }
        }
    }

    private func hAlign(_ a: String?) -> HorizontalAlignment {
        switch a {
        case "center": return .center
        case "trailing": return .trailing
        default: return .leading
        }
    }

    private func boxAlign(_ a: String?) -> Alignment {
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
}

private struct RowNodeView: View {
    let row: MatchRow
    let tap: MatchTap?
    let expanded: Bool
    let ctx: MatchRenderContext

    var body: some View {
        let kids = row.children ?? []
        let r = CGFloat(row.radius ?? 0)
        let padH = CGFloat(row.padX ?? row.pad ?? 0)
        let padV = CGFloat(row.padY ?? row.pad ?? 0)
        let va: VerticalAlignment = row.valign == "top" ? .top : (row.valign == "bottom" ? .bottom : (row.valign == "baseline" ? .firstTextBaseline : .center))

        let isGlass = row.surface == "glass" || row.surface == "glass-tint"
        let layout = HStack(alignment: va, spacing: CGFloat(row.gap ?? 0)) {
            if row.justify == "center" || row.justify == "end" { Spacer(minLength: 0) }
            ForEach(Array(kids.enumerated()), id: \.offset) { idx, ch in
                if row.justify == "between" && idx > 0 { Spacer(minLength: 0) }
                MatchNodeView(node: ch, ctx: ctx)
            }
            if row.justify == "center" { Spacer(minLength: 0) }
        }
        .padding(.horizontal, padH)
        .padding(.vertical, padV)
        .frame(width: row.w.map { CGFloat($0) }, height: row.h.map { CGFloat($0) })
        .frame(
            maxWidth: (row.fill == true || expanded) && row.w == nil ? .infinity : nil,
            alignment: row.justify == "center" ? .center : (row.justify == "end" ? .trailing : .leading)
        )
        .background { if !isGlass, let bg = row.bg { MatchBackdrop(spec: bg) } }
        .matchClipIfNeeded(radius: r, enabled: !isGlass && r > 0)
        .overlay {
            if !isGlass, let bd = row.border, bd != "none", let c = MatchStyle.color(bd) {
                RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous)
                    .strokeBorder(c, lineWidth: CGFloat(row.borderWidth ?? 1))
            }
        }
        .matchGlass(surface: row.surface, tint: MatchStyle.color(row.bg), interactive: tap != nil, radius: r)

        if let tap {
            layout
                .contentShape(RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous))
                .onTapGesture { ctx.tap(tap) }
                .simultaneousGesture(
                    DragGesture(minimumDistance: 18)
                        .onEnded { value in
                            if abs(value.translation.height) > abs(value.translation.width) {
                                ctx.tap(tap)
                            }
                        }
                )
        } else {
            layout
        }
    }
}

private struct TextNodeView: View {
    let text: MatchText

    var body: some View {
        let rendered: Text = {
            if let spans = text.spans, !spans.isEmpty {
                return spans.reduce(Text("")) { acc, sp in acc + styled(sp) }
            }
            return styled(text)
        }()
        let al: TextAlignment = text.align == "center" ? .center : (text.align == "trailing" ? .trailing : .leading)
        rendered
            .multilineTextAlignment(al)
            .lineLimit(text.maxLines)
            .fixedSize(horizontal: false, vertical: text.maxLines == nil)
            .frame(maxWidth: text.align != nil ? .infinity : nil, alignment: text.align == "center" ? .center : (text.align == "trailing" ? .trailing : .leading))
    }

    private func styled(_ t: MatchText) -> Text {
        let sz = CGFloat(t.size ?? 15)
        let wt = MatchStyle.fontWeight(t.weight)
        let fg = MatchStyle.color(t.color) ?? .white
        var out = Text(t.renderedString).font(.system(size: sz, weight: wt)).foregroundColor(fg)
        if t.mono ?? false { out = out.monospacedDigit() }
        return out
    }
}

private struct ButtonNodeView: View {
    let button: MatchButton
    let nodeTap: MatchTap?
    let expanded: Bool
    let ctx: MatchRenderContext

    var body: some View {
        let tap = button.tap ?? nodeTap
        let r = CGFloat(button.radius ?? 14)
        let padH = CGFloat(button.padX ?? button.pad ?? 0)
        let padV = CGFloat(button.padY ?? button.pad ?? 0)
        let fg = MatchStyle.color(button.color) ?? .white

        let content = Group {
            if let kids = button.children, !kids.isEmpty {
                HStack(spacing: 6) {
                    ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
                }
            } else {
                HStack(spacing: 6) {
                    if let sym = MatchStyle.sfSymbol(button.icon) {
                        Image(systemName: sym).font(.system(size: 16, weight: .semibold))
                    }
                    if let label = button.label {
                        Text(label.renderedString).font(.system(size: 15, weight: .semibold))
                    }
                    if let sym = MatchStyle.sfSymbol(button.trailingIcon) {
                        Image(systemName: sym).font(.system(size: 13, weight: .semibold))
                    }
                }
            }
        }
        let isGlass = button.surface == "glass" || button.surface == "glass-tint" || button.style == "glass"
        let styledContent = content
            .foregroundStyle(fg)
            .padding(.horizontal, padH)
            .padding(.vertical, padV)
            .frame(width: button.w.map { CGFloat($0) }, height: button.h.map { CGFloat($0) })
            .frame(maxWidth: (button.fill == true || expanded) && button.w == nil ? .infinity : nil)
            .background { if !isGlass, let bg = button.bg { MatchBackdrop(spec: bg) } }
            .matchClipIfNeeded(radius: r, enabled: !isGlass && r > 0)
            .overlay {
                if !isGlass, let bd = button.border, bd != "none", let c = MatchStyle.color(bd) {
                    RoundedRectangle(cornerRadius: r >= 999 ? 999 : r, style: .continuous).strokeBorder(c, lineWidth: 1)
                }
            }
            .matchGlass(surface: isGlass ? (button.surface ?? "glass") : nil, tint: MatchStyle.color(button.bg), interactive: true, radius: r)

        if let items = button.items, !items.isEmpty {
            Menu {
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
            } label: { styledContent }
                .disabled(button.off ?? false)
        } else {
            Button {
                if let tap { ctx.tap(tap) }
            } label: { styledContent }
                .buttonStyle(.plain)
                .disabled(button.off ?? false)
        }
    }
}

private struct InputNodeView: View {
    let input: MatchInput
    let tap: MatchTap?
    let ctx: MatchRenderContext
    @State private var draft = ""

    var body: some View {
        TextField(input.placeholder?.renderedString ?? "", text: $draft)
            .font(.system(size: CGFloat(input.size ?? 16), weight: .semibold))
            .foregroundStyle(MatchStyle.color(input.color) ?? .white)
            .padding(12)
            .background(MatchStyle.color(input.bg) ?? Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: CGFloat(input.radius ?? 12)))
            .onAppear { draft = input.value ?? "" }
            .onSubmit { if let tap { ctx.onTap(tap.action, draft) } }
    }
}

private struct ToggleNodeView: View {
    let toggle: MatchToggle
    let tap: MatchTap?
    let ctx: MatchRenderContext

    var body: some View {
        Toggle(isOn: Binding(get: { toggle.on }, set: { _ in if let tap { ctx.tap(tap) } })) {
            TextNodeView(text: toggle.label)
        }
    }
}

private struct ImageNodeView: View {
    let image: MatchImage
    let tap: MatchTap?
    let ctx: MatchRenderContext

    var body: some View {
        let view = Group {
            if let sym = image.sfSymbol ?? MatchStyle.sfSymbol(image.icon) {
                Image(systemName: sym)
                    .font(.system(size: CGFloat(image.size ?? 18), weight: .semibold))
                    .foregroundStyle(MatchStyle.color(image.color) ?? .white)
                    .rotationEffect(.degrees(image.rot ?? 0))
            } else if let urlStr = image.url, let url = URL(string: urlStr) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image { img.resizable().scaledToFill() } else { Color.white.opacity(0.1) }
                }
                .frame(width: (image.w ?? image.size).map { CGFloat($0) }, height: (image.h ?? image.size).map { CGFloat($0) })
                .clipShape(RoundedRectangle(cornerRadius: CGFloat(image.radius ?? 0), style: .continuous))
            }
        }
        if let tap { Button { ctx.tap(tap) } label: { view }.buttonStyle(.plain) } else { view }
    }
}

private struct ListNodeView: View {
    let list: MatchList
    let ctx: MatchRenderContext

    var body: some View {
        let kids = list.children ?? []
        let gap = CGFloat(list.gap ?? 10)
        if let cols = list.cols, let count = cols.first, count > 0 {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: gap), count: count), spacing: gap) {
                ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
            }
        } else if list.dir == "h" {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: gap) {
                    ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
                }
            }
            .scrollClipDisabled()
            .fixedSize(horizontal: false, vertical: true)
        } else {
            LazyVStack(alignment: .leading, spacing: gap) {
                ForEach(Array(kids.enumerated()), id: \.offset) { _, ch in MatchNodeView(node: ch, ctx: ctx) }
            }
        }
    }
}

private struct ChartNodeView: View {
    let chart: MatchChart
    let ctx: MatchRenderContext

    var body: some View {
        let accent = MatchStyle.color(chart.color) ?? Color(red: 0.62, green: 0.91, blue: 0.44)
        let track = MatchStyle.color(chart.bg) ?? Color.white.opacity(0.14)
        let pts = chart.points ?? []
        let h = CGFloat(chart.h ?? 150)
        let yLabels = chart.yLabels ?? []
        let xLabels = chart.xLabels ?? []

        VStack(spacing: 8) {
            HStack(alignment: .center, spacing: 8) {
                Canvas { gc, size in
                    guard pts.count >= 2 else { return }
                    let minV = pts.min() ?? 0
                    let maxV = pts.max() ?? 1
                    let span = max(maxV - minV, 1e-6)
                    let padY: CGFloat = 10
                    let plotW = size.width - 6
                    let plotH = size.height - padY * 2
                    let gridCount = chart.grid ?? 3
                    for i in 0..<gridCount {
                        let y = padY + plotH * CGFloat(i) / CGFloat(max(gridCount - 1, 1))
                        var g = Path(); g.move(to: CGPoint(x: 0, y: y)); g.addLine(to: CGPoint(x: plotW, y: y))
                        gc.stroke(g, with: .color(track), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                    }
                    var vRule = Path(); vRule.move(to: CGPoint(x: plotW, y: padY)); vRule.addLine(to: CGPoint(x: plotW, y: padY + plotH))
                    gc.stroke(vRule, with: .color(track), lineWidth: 1)

                    var line = Path()
                    var last = CGPoint.zero
                    for (idx, val) in pts.enumerated() {
                        let x = plotW * CGFloat(idx) / CGFloat(pts.count - 1)
                        let y = padY + plotH * (1 - CGFloat((val - minV) / span))
                        last = CGPoint(x: x, y: y)
                        if idx == 0 { line.move(to: last) } else { line.addLine(to: last) }
                    }
                    gc.stroke(line, with: .color(accent), style: StrokeStyle(lineWidth: CGFloat(chart.strokeWidth ?? 2), lineCap: .round, lineJoin: .round))
                    if chart.dot ?? false {
                        gc.fill(Path(ellipseIn: CGRect(x: last.x - 13, y: last.y - 13, width: 26, height: 26)), with: .color(accent.opacity(0.18)))
                        gc.fill(Path(ellipseIn: CGRect(x: last.x - 4.2, y: last.y - 4.2, width: 8.4, height: 8.4)), with: .color(accent))
                    }
                }
                .frame(height: h)

                if !yLabels.isEmpty {
                    VStack(alignment: .trailing) {
                        ForEach(Array(yLabels.enumerated()), id: \.offset) { idx, lbl in
                            if idx > 0 { Spacer(minLength: 0) }
                            Text(lbl).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.white.opacity(0.65)).monospacedDigit()
                        }
                    }
                    .frame(height: h)
                }
            }
            if !xLabels.isEmpty {
                HStack {
                    ForEach(Array(xLabels.enumerated()), id: \.offset) { idx, lbl in
                        if idx > 0 { Spacer(minLength: 0) }
                        Text(lbl).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.white.opacity(0.65))
                    }
                }
                .padding(.trailing, 34)
            }
        }
    }
}
