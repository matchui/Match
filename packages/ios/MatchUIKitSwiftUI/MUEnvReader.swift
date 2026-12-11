import MatchUIKit
import SwiftUI
import UIKit

public extension MatchEnv {
    /// Updates `MatchEnv` from SwiftUI's `dynamicTypeSize` and `colorScheme`. Called from a view's body,
    /// so it never reads the key window inside the update: the window size and safe area are the last
    /// read, refreshed right after (see `readsWindow`).
    @MainActor
    func update(dynamicType: DynamicTypeSize, scheme: ColorScheme) {
        update(contentSizeCategory: Self.category(dynamicType), dark: scheme == .dark, readsWindow: false)
    }

    static func category(_ d: DynamicTypeSize) -> UIContentSizeCategory {
        switch d {
        case .xSmall: .extraSmall
        case .small: .small
        case .medium: .medium
        case .large: .large
        case .xLarge: .extraLarge
        case .xxLarge: .extraExtraLarge
        case .xxxLarge: .extraExtraExtraLarge
        case .accessibility1: .accessibilityMedium
        case .accessibility2: .accessibilityLarge
        case .accessibility3: .accessibilityExtraLarge
        case .accessibility4: .accessibilityExtraExtraLarge
        case .accessibility5: .accessibilityExtraExtraExtraLarge
        @unknown default: .large
        }
    }
}

/// Keeps `MatchEnv` in step with the SwiftUI environment; applied at the app's root and by every Match host.
@MainActor
public struct MatchEnvReader: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicType
    @Environment(\.colorScheme) private var scheme

    public init() {}

    public func body(content: Content) -> some View {
        let _ = MatchEnv.shared.update(dynamicType: dynamicType, scheme: scheme)
        content
    }
}

/// A Match slot whose content is still SwiftUI inside a UIKit host.
/// `.fill`: the slot's box decides the size and the content fills it.
/// `.fit`: the slot is as tall as the content at its width, and tells the Match layout when that changes.
@MainActor
public final class MUHostedSlotView: UIView {
    public enum Sizing { case fill, fit }

    private let host = UIHostingController(rootView: AnyView(EmptyView()))
    private let sizing: Sizing
    private var contentHeight: CGFloat?

    public init<Content: View>(_ sizing: Sizing, _ content: Content) {
        self.sizing = sizing
        super.init(frame: .zero)
        backgroundColor = .clear
        host.view.backgroundColor = .clear
        // A slot sits inside the page: no safe area of its own, no bar insets.
        host.safeAreaRegions = []
        switch sizing {
        case .fill:
            host.rootView = AnyView(content)
        case .fit:
            host.rootView = AnyView(content
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { [weak self] h in
                    self?.heightChanged(h)
                })
        }
        addSubview(host.view)
    }

    required init?(coder: NSCoder) { fatalError("made in code") }

    public override var intrinsicContentSize: CGSize {
        guard sizing == .fit else { return CGSize(width: UIView.noIntrinsicMetric, height: UIView.noIntrinsicMetric) }
        let height = contentHeight ?? host.sizeThatFits(in: CGSize(width: bounds.width > 0 ? bounds.width : 360,
                                                                   height: .greatestFiniteMagnitude)).height
        return CGSize(width: UIView.noIntrinsicMetric, height: height)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let height = sizing == .fit ? max(bounds.height, contentHeight ?? 0) : bounds.height
        host.view.frame = CGRect(x: 0, y: 0, width: bounds.width, height: height)
    }

    private func heightChanged(_ height: CGFloat) {
        guard abs(height - (contentHeight ?? -1)) > 0.5 else { return }
        contentHeight = height
        // The host's own frame follows now: the engine may size this slot to the new height in the
        // same pass (from `intrinsicContentSize`) without its bounds changing, so no layout would come.
        setNeedsLayout()
        invalidateIntrinsicContentSize()
        muSlotSizeChanged()
    }
}
