import UIKit

/// A lightweight, self-sizing `UIView` hosting one part of a Match screen (either sharing a parent
/// `MUScreenDriver` or owning its own). Handles optional surface chrome, content insets,
/// `height(forWidth:)`, `huggingWidth(max:)`, `intrinsicContentSize`, and `muSlotSizeChanged()`.
@MainActor
public final class MUPartView: UIView {
    public enum Surface {
        case none
        /// A pill surface with a fill and optional hairline stroke.
        case capsule(fill: UIColor, stroke: UIColor? = nil)
        /// A rounded card with fill, corner radius, optional stroke, and optional shadow.
        case card(fill: UIColor, radius: CGFloat, stroke: UIColor? = nil, shadow: Bool = true)
    }

    public let driver: MUScreenDriver
    public let fragment: MUFragmentView
    private let surfaceView = UIView()
    public var surface: Surface { didSet { applySurface(); setNeedsLayout() } }
    public var contentInsets: UIEdgeInsets = .zero { didSet { onHeightChange?(); setNeedsLayout() } }
    public var onHeightChange: (() -> Void)?

    public init(
        driver: MUScreenDriver,
        screenPart: String? = nil,
        parts: @escaping () -> [MUScreenPart] = { [.lead, .peek, .body, .foot] },
        theme: MUTheme? = nil,
        spacing: CGFloat = 12,
        surface: Surface = .none
    ) {
        self.driver = driver
        self.fragment = MUFragmentView(theme: theme)
        self.surface = surface
        super.init(frame: .zero)
        backgroundColor = .clear
        surfaceView.isUserInteractionEnabled = false
        addSubview(surfaceView)
        fragment.backgroundColor = .clear
        fragment.spacing = spacing
        fragment.onHeightChange = { [weak self] in
            self?.invalidateIntrinsicContentSize()
            self?.setNeedsLayout()
            self?.muSlotSizeChanged()
            self?.onHeightChange?()
        }
        addSubview(fragment)
        driver.attach(fragment, screenPart: screenPart, parts: parts)
        applySurface()
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("made in code") }

    /// Starts the underlying driver (safe to call if already started).
    public func start(presenter: UIViewController?) {
        if driver.presenter == nil { driver.presenter = presenter }
        driver.start(traits: traitCollection)
    }

    /// True when the fragment currently draws no subviews.
    public var isEmpty: Bool { fragment.subviews.isEmpty }

    public func height(forWidth width: CGFloat) -> CGFloat {
        let inner = max(0, width - contentInsets.left - contentInsets.right)
        let h = fragment.fittingHeight(forWidth: inner)
        return h > 0 ? h + contentInsets.top + contentInsets.bottom : 0
    }

    /// The narrowest width up to `maxWidth` the content takes without growing taller.
    public func huggingWidth(max maxWidth: CGFloat) -> CGFloat {
        let insetsH = contentInsets.left + contentInsets.right
        let full = fragment.fittingHeight(forWidth: max(0, maxWidth - insetsH))
        guard full > 0 else { return 0 }
        var lo: CGFloat = 24, hi = max(24, maxWidth - insetsH)
        while hi - lo > 1 {
            let mid = ((lo + hi) / 2).rounded(.down)
            if fragment.fittingHeight(forWidth: mid) > full + 0.5 { lo = mid } else { hi = mid }
        }
        return min(maxWidth, hi.rounded(.up) + insetsH)
    }

    public override var intrinsicContentSize: CGSize {
        let w = bounds.width > 0 ? bounds.width : 320
        return CGSize(width: UIView.noIntrinsicMetric, height: height(forWidth: w))
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        let w = size.width > 0 ? size.width : 320
        return CGSize(width: w, height: height(forWidth: w))
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        surfaceView.frame = bounds
        if case .capsule = surface { surfaceView.layer.cornerRadius = bounds.height / 2 }
        fragment.frame = bounds.inset(by: contentInsets)
        if case .card(_, let radius, _, let shadow) = surface, shadow {
            layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: radius).cgPath
        }
    }

    public override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        if previous?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory {
            driver.environmentChanged(traitCollection)
        }
        applySurface()
    }

    private func applySurface() {
        layer.shadowOpacity = 0
        switch surface {
        case .none:
            surfaceView.isHidden = true
            surfaceView.backgroundColor = .clear
            surfaceView.layer.borderWidth = 0
        case .capsule(let fill, let stroke):
            surfaceView.isHidden = false
            surfaceView.backgroundColor = fill.resolvedColor(with: traitCollection)
            surfaceView.layer.cornerCurve = .continuous
            surfaceView.layer.borderWidth = stroke != nil ? 1 : 0
            surfaceView.layer.borderColor = stroke?.resolvedColor(with: traitCollection).cgColor
        case .card(let fill, let radius, let stroke, let shadow):
            surfaceView.isHidden = false
            surfaceView.backgroundColor = fill.resolvedColor(with: traitCollection)
            surfaceView.layer.cornerRadius = radius
            surfaceView.layer.cornerCurve = .continuous
            surfaceView.layer.borderWidth = stroke != nil ? 1 : 0
            surfaceView.layer.borderColor = stroke?.resolvedColor(with: traitCollection).cgColor
            if shadow {
                layer.shadowColor = UIColor.black.cgColor
                layer.shadowOpacity = 0.3
                layer.shadowRadius = 12
                layer.shadowOffset = CGSize(width: 0, height: 6)
            }
        }
    }
}
