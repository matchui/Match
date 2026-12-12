import SwiftUI
import UIKit

// Benchmark adapter for the MatchUIKit engine: the same scrolling column the SwiftUI root builds
// (lazy, 14pt spacing, 16/8/24 padding), with no host chrome around it.
@MainActor final class MUBenchRoot: UIScrollView {
    let ctx = MUContext()
    private var column: MUColumn!

    override init(frame: CGRect) {
        super.init(frame: frame)
        showsVerticalScrollIndicator = false
        backgroundColor = UIColor(white: 0.11, alpha: 1)
        overrideUserInterfaceStyle = .dark
        MU.traits = UITraitCollection(userInterfaceStyle: .dark)
        column = MUColumn(ctx: ctx, container: self)
        column.lazy = true
        column.insets = UIEdgeInsets(top: 8, left: 16, bottom: 24, right: 16)
        ctx.invalidate = { [weak self] in self?.column.markDirty(); self?.setNeedsLayout() }
    }

    required init?(coder: NSCoder) { fatalError() }

    func set(_ screen: MatchScreen) {
        ctx.vectors = screen.vecs ?? [:]
        column.set(screen.peek + screen.body)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard column.dirty || column.needsMoreRows(in: bounds) || lastWidth != bounds.width else { return }
        lastWidth = bounds.width
        let h = column.layout(width: bounds.width, visible: bounds)
        contentSize = CGSize(width: bounds.width, height: h)
    }

    private var lastWidth: CGFloat = -1
}

@MainActor final class UIKitBench: BenchRenderer {
    let root = MUBenchRoot(frame: .zero)
    var view: UIView { root }
    /// The engine has no SwiftUI fallback path left.
    var fallbacks: Int { 0 }
    func set(_ screen: MatchScreen) { root.set(screen) }
}

// MARK: - Island: MatchUIKit fragments inside a SwiftUI screen (how an app with a SwiftUI shell embeds Match)

struct MUIsland: UIViewRepresentable {
    let nodes: [MatchNode]
    let vecs: [String: MatchVector]
    // The engine's public embeddable view: what an app's SwiftUI wrapper would hold.
    func makeUIView(context: Context) -> MUFragmentView { MUFragmentView() }
    func updateUIView(_ v: MUFragmentView, context: Context) { v.set(nodes, vectors: vecs) }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: MUFragmentView, context: Context) -> CGSize? {
        let w = proposal.width ?? 358
        guard w.isFinite, w > 0 else { return nil }
        return CGSize(width: w, height: uiView.height(forWidth: w))
    }
}

struct IslandRoot: View {
    let peek: [MatchNode]
    let body_: [MatchNode]
    let vecs: [String: MatchVector]
    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 14) {
                // Native SwiftUI around the fragments, as in an app screen.
                Text("Native header").font(.headline)
                if !peek.isEmpty { MUIsland(nodes: peek, vecs: vecs) }
                Divider()
                MUIsland(nodes: body_, vecs: vecs)
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
        }
        .background(Color(.systemBackground))
        .environment(\.colorScheme, .dark)
    }
}

/// The same shell with the SwiftUI renderer in the fragments' place (what such an app has today).
struct SwiftUIFragmentRoot: View {
    let peek: [MatchNode]
    let body_: [MatchNode]
    let vecs: [String: MatchVector]
    var body: some View {
        let ctx = MatchRenderContext(onTap: { _, _ in }, vectors: vecs)
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 14) {
                Text("Native header").font(.headline)
                if !peek.isEmpty { VStack(alignment: .leading, spacing: 14) { MatchChildren(peek, ctx: ctx) } }
                Divider()
                VStack(alignment: .leading, spacing: 14) { MatchChildren(body_, ctx: ctx) }
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
        }
        .background(Color(.systemBackground))
        .environment(\.colorScheme, .dark)
    }
}

@MainActor final class HostedBench<Root: View>: BenchRenderer {
    let host: UIHostingController<Root>
    let build: (MatchScreen) -> Root
    var view: UIView { host.view }
    var fallbacks: Int { 0 }
    init(_ build: @escaping (MatchScreen) -> Root) {
        self.build = build
        host = UIHostingController(rootView: build(MatchScreen.benchEmpty))
        host.overrideUserInterfaceStyle = .dark
        host.safeAreaRegions = []
    }
    func set(_ screen: MatchScreen) { host.rootView = build(screen) }
}

extension MatchScreen {
    static let benchEmpty = try! JSONDecoder().decode(MatchScreen.self, from: Data(#"{"v":1,"lead":null,"peek":[],"body":[],"foot":[]}"#.utf8))
}

@MainActor func makeExtraRenderer(_ name: String) -> BenchRenderer {
    switch name {
    case "uikit": return UIKitBench()
    case "island-uikit": return HostedBench { IslandRoot(peek: $0.peek, body_: $0.body, vecs: $0.vecs ?? [:]) }
    case "island-swiftui": return HostedBench { SwiftUIFragmentRoot(peek: $0.peek, body_: $0.body, vecs: $0.vecs ?? [:]) }
    default: preconditionFailure("unknown renderer \(name)")
    }
}

// MARK: - Theme check: two fragments with different themes must not leak into each other.

@MainActor func themeCheck(_ screen: MatchScreen, other: MatchScreen, in container: UIView) -> String? {
    func theme(_ ink: UIColor, _ size: CGFloat) -> MUTheme {
        let t = MUTheme()
        t.tones = ["ink": ink, "dim": ink.withAlphaComponent(0.6), "accent": ink]
        t.tint = ink
        t.textStyles = ["body": MUTextStyle(size: size), "label": MUTextStyle(size: size - 2, weight: .medium, caps: true)]
        return t
    }
    func fragment(_ t: MUTheme, x: CGFloat) -> MUFragmentView {
        let v = MUFragmentView(theme: t)
        v.frame = CGRect(x: x, y: 0, width: 358, height: 10)
        container.addSubview(v)
        return v
    }
    func shot(_ v: MUFragmentView) -> Data {
        v.frame.size.height = v.height(forWidth: 358)
        func redraw(_ x: UIView) { x.setNeedsDisplay(); x.setNeedsLayout(); x.subviews.forEach(redraw) }
        redraw(v); v.layoutIfNeeded(); CATransaction.flush()
        let f = UIGraphicsImageRendererFormat(); f.scale = 1
        return UIGraphicsImageRenderer(bounds: v.bounds, format: f).image { v.layer.render(in: $0.cgContext) }.pngData() ?? Data()
    }
    let nodes = screen.peek + screen.body, others = other.peek + other.body
    let red = theme(.systemRed, 19), blue = theme(.systemBlue, 13)
    let alone = fragment(red, x: 0); alone.set(nodes, vectors: screen.vecs ?? [:])
    let s0 = shot(alone); alone.removeFromSuperview()
    let a = fragment(red, x: 0), b = fragment(blue, x: 400)
    a.set(nodes, vectors: screen.vecs ?? [:]); b.set(nodes, vectors: screen.vecs ?? [:])
    let sb = shot(b)
    let s1 = shot(a)                                   // redrawn after the other theme was the last one used
    a.set(others, vectors: other.vecs ?? [:]); _ = shot(b)
    a.set(nodes, vectors: screen.vecs ?? [:]); _ = shot(b)
    a.refresh(); _ = shot(b)
    let s2 = shot(a)                                   // rebuilt and refreshed in between
    a.removeFromSuperview(); b.removeFromSuperview()
    if s0 == sb { return nil }                          // nothing themed on this screen: nothing to compare
    if s0 != s1 { return "redraw after another theme differs" }
    if s0 != s2 { return "update after another theme differs" }
    return nil
}
