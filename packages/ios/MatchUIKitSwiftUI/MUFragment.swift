import MatchUIKit
import SwiftUI
import UIKit

// MatchUIKit inside a SwiftUI shell: one representable for the nodes, and SwiftUI slot views
// hosted inside the UIKit tree. Its own module (MatchUIKitSwiftUI) so the engine itself links no
// SwiftUI. An app whose shell is UIKit does not need this file.

/// Some Match nodes drawn by the UIKit engine at the width SwiftUI offers, as tall as they need.
///
///     MUFragment(nodes: screen.body, vectors: screen.vecs ?? [:], theme: { AppTheme.cockpit },
///                onTap: { action, arg in session.tap(action, arg) },
///                slot: { slot in AnyView(AppSlot(slot: slot)) })
public struct MUFragment: UIViewRepresentable {
    private let nodes: [MatchNode]
    private let vectors: [String: MatchVector]
    private let theme: () -> MUTheme
    private let spacing: CGFloat
    private let wordsKey: String
    private let onTap: (String, String) -> Void
    private let slot: (MatchSlot) -> AnyView

    /// - theme: read once, when the view is made; give a different `id` to the view to change palette.
    /// - wordsKey: anything that changes when resolved words must change with the same nodes
    ///   (the app's language, its units); the locale of the environment is added to it.
    /// - slot: the app's SwiftUI view for a slot. It is drawn in the environment around the fragment
    ///   and re-evaluated on every update of the parent, so it may capture the parent's state.
    public init(nodes: [MatchNode], vectors: [String: MatchVector] = [:], theme: @escaping () -> MUTheme,
                spacing: CGFloat = 14, wordsKey: String = "",
                onTap: @escaping (String, String) -> Void,
                slot: @escaping (MatchSlot) -> AnyView = { _ in AnyView(EmptyView()) }) {
        self.nodes = nodes; self.vectors = vectors; self.theme = theme; self.spacing = spacing
        self.wordsKey = wordsKey; self.onTap = onTap; self.slot = slot
    }

    @MainActor
    public final class Coordinator {
        var onTap: (String, String) -> Void = { _, _ in }
        var slot: (MatchSlot) -> AnyView = { _ in AnyView(EmptyView()) }
        var environment = EnvironmentValues()
        var wordsKey: String?
        private let slots = NSHashTable<MUSwiftUISlotView>.weakObjects()

        func make(_ s: MatchSlot) -> UIView {
            let v = MUSwiftUISlotView(owner: self, slot: s)
            slots.add(v)
            return v
        }

        /// A hosted view does not inherit the environment, and slot views read environment objects.
        func content(_ s: MatchSlot) -> AnyView {
            AnyView(slot(s).environment(\.self, environment))
        }

        func refreshSlots() {
            for v in slots.allObjects { v.apply() }
        }
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> MUFragmentView {
        let v = MUFragmentView(theme: theme())
        let c = context.coordinator
        v.backgroundColor = .clear
        v.onTap = { [weak c] action, arg in c?.onTap(action, arg) }
        v.slot = { [weak c] s in c?.make(s) }
        return v
    }

    public func updateUIView(_ v: MUFragmentView, context: Context) {
        let c = context.coordinator
        c.onTap = onTap
        c.slot = slot
        c.environment = context.environment
        if v.spacing != spacing { v.spacing = spacing }
        // Same nodes, new language: the engine keeps resolved words until told.
        let words = wordsKey + "|" + context.environment.locale.identifier
        if c.wordsKey != words {
            if c.wordsKey != nil { v.refresh() }
            c.wordsKey = words
        }
        v.set(nodes, vectors: vectors, animated: context.transaction.animation != nil)
        c.refreshSlots()
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, uiView: MUFragmentView, context: Context) -> CGSize? {
        // A parent that offers no width (fixedSize, a horizontal scroll) gets the width the fragment
        // already has, or the screen's: the engine lays out at a width, it has no natural one.
        var w = proposal.width ?? 0
        if !w.isFinite || w <= 0 { w = uiView.bounds.width > 0 ? uiView.bounds.width : (uiView.window?.bounds.width ?? UIScreen.main.bounds.width) }
        // Measure only: placing views here (inside SwiftUI's update) re-enters an embedded slot's graph.
        return CGSize(width: w, height: uiView.fittingHeight(forWidth: w))
    }
}

/// One slot's SwiftUI view inside the UIKit tree. A stopgap for existing SwiftUI slot views:
/// a new slot view is a UIView (docs/ADOPTION.md, "Hosting Match screens").
final class MUSwiftUISlotView: UIView, MUSlotUpdating, MUSlotHugging {
    private let hosting = UIHostingController(rootView: AnyView(EmptyView()))
    private weak var owner: MUFragment.Coordinator?
    private var slot: MatchSlot
    private var reported: CGFloat = -1

    init(owner: MUFragment.Coordinator, slot: MatchSlot) {
        self.owner = owner
        self.slot = slot
        super.init(frame: .zero)
        hosting.view.backgroundColor = .clear
        hosting.safeAreaRegions = []
        addSubview(hosting.view)
        apply()
    }

    required init?(coder: NSCoder) { fatalError("made in code") }

    func update(slot: MatchSlot) {
        self.slot = slot
        apply()
    }

    func apply() {
        guard let owner else { return }
        hosting.rootView = owner.content(slot)
        idealCache = nil
        checkHeight()
    }

    /// The height the SwiftUI view wants at this view's width. A view with no height of its own
    /// (a map) reports none, and the slot's box or the engine's default decides.
    override var intrinsicContentSize: CGSize {
        let w = bounds.width > 0 ? bounds.width : (window?.bounds.width ?? 390)
        let h = hosting.sizeThatFits(in: CGSize(width: w, height: .greatestFiniteMagnitude)).height
        return CGSize(width: UIView.noIntrinsicMetric, height: h.isFinite && h < 5000 ? h.rounded(.up) : UIView.noIntrinsicMetric)
    }

    /// The SwiftUI view's own width (an 80 pt avatar) for a row to hug, or nil for a view that takes
    /// what it is given. Asked of the engine only for a slot in a row, once per content change.
    private var idealCache: CGFloat??

    var idealSlotWidth: CGFloat? {
        if let cached = idealCache { return cached }
        let screen = window?.bounds.width ?? 390
        let ideal = hosting.sizeThatFits(in: CGSize(width: screen, height: .greatestFiniteMagnitude)).width
        let w: CGFloat? = ideal.isFinite && ideal > 0 && ideal < screen * 0.9 ? ideal.rounded(.up) : nil
        idealCache = .some(w)
        return w
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        hosting.view.frame = bounds
        checkHeight()
    }

    private func checkHeight() {
        let h = intrinsicContentSize.height
        guard abs(h - reported) > 0.5 else { return }
        reported = h
        muSlotSizeChanged()
    }
}
