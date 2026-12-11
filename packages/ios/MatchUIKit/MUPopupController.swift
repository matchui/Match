import UIKit

/// Match's native popup shell (docs/NATIVE_UX.md): a card floating over a dimmed screen, anchored
/// to the bottom edge inside the device's own corners, dark glass with a lit rim. The dim only
/// fades; the card alone slides. `onClose` adds the round close button and lets a tap on the dim
/// dismiss it.
@MainActor
open class MUPopupController: UIViewController {
    public struct Style {
        public var cardFill: UIColor
        public var closeInk: UIColor
        public var closeLabel: String

        public init(cardFill: UIColor = UIColor.secondarySystemBackground.withAlphaComponent(0.82),
                    closeInk: UIColor = .label,
                    closeLabel: String = "Close") {
            self.cardFill = cardFill
            self.closeInk = closeInk
            self.closeLabel = closeLabel
        }
    }

    private let content: UIViewController
    private let contentHeight: (CGFloat) -> CGFloat
    private let onClose: (() -> Void)?
    private let style: Style
    /// Runs once the card has gone (open the next screen then).
    public var onGone: (() -> Void)?
    /// The content's in-flight state (a choice being carried out): set by whoever made the content.
    public var setBusy: (Bool) -> Void = { _ in }

    private let dim = UIView()
    private let card = UIView()
    private let glass = UIVisualEffectView(effect: nil)
    private let rim = CAGradientLayer()
    private let rimMask = CAShapeLayer()
    private let fill = UIView()
    private var closeButton: UIButton?
    private var shown = false

    private static let side: CGFloat = 5
    private static let pad = UIEdgeInsets(top: 16, left: 16, bottom: 6, right: 16)
    private static let maxWidth: CGFloat = 460

    public init(content: UIViewController,
                height: @escaping (CGFloat) -> CGFloat,
                style: Style = Style(),
                onClose: (() -> Void)? = nil) {
        self.content = content
        self.contentHeight = height
        self.style = style
        self.onClose = onClose
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("made in code") }

    open override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.accessibilityViewIsModal = true
        dim.backgroundColor = UIColor.black.withAlphaComponent(0.4)
        dim.alpha = 0
        dim.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(closeTapped)))
        view.addSubview(dim)

        card.layer.cornerCurve = .continuous
        fill.backgroundColor = style.cardFill
        if #available(iOS 26.0, *) { glass.effect = UIGlassEffect() } else { glass.effect = UIBlurEffect(style: .systemUltraThinMaterialDark) }
        for v in [fill, glass] {
            v.isUserInteractionEnabled = false
            card.addSubview(v)
        }
        rim.colors = [UIColor.white.withAlphaComponent(0.30).cgColor, UIColor.white.withAlphaComponent(0.06).cgColor,
                      UIColor.white.withAlphaComponent(0.14).cgColor]
        rimMask.fillColor = nil
        rimMask.strokeColor = UIColor.black.cgColor
        rimMask.lineWidth = 2
        rim.mask = rimMask
        card.layer.addSublayer(rim)
        view.addSubview(card)

        addChild(content)
        content.view.backgroundColor = .clear
        card.addSubview(content.view)
        content.didMove(toParent: self)

        if onClose != nil {
            var config = UIButton.Configuration.plain()
            config.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold))
            config.baseForegroundColor = style.closeInk
            let b = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.closeTapped() })
            if #available(iOS 26.0, *) { b.configuration = .glass(); b.configuration?.image = config.image; b.configuration?.baseForegroundColor = style.closeInk }
            b.accessibilityLabel = style.closeLabel
            card.addSubview(b)
            closeButton = b
        }
    }

    @objc private func closeTapped() { onClose?() }

    private func shape(_ size: CGSize) -> UIBezierPath {
        let top: CGFloat = 38, bottom: CGFloat = 50
        let r = CGRect(origin: .zero, size: size)
        let p = UIBezierPath()
        p.move(to: CGPoint(x: r.minX + top, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX - top, y: r.minY))
        p.addArc(withCenter: CGPoint(x: r.maxX - top, y: r.minY + top), radius: top, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - bottom))
        p.addArc(withCenter: CGPoint(x: r.maxX - bottom, y: r.maxY - bottom), radius: bottom, startAngle: 0, endAngle: .pi / 2, clockwise: true)
        p.addLine(to: CGPoint(x: r.minX + bottom, y: r.maxY))
        p.addArc(withCenter: CGPoint(x: r.minX + bottom, y: r.maxY - bottom), radius: bottom, startAngle: .pi / 2, endAngle: .pi, clockwise: true)
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + top))
        p.addArc(withCenter: CGPoint(x: r.minX + top, y: r.minY + top), radius: top, startAngle: .pi, endAngle: 1.5 * .pi, clockwise: true)
        p.close()
        return p
    }

    open override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        dim.frame = view.bounds
        let width = min(Self.maxWidth, view.bounds.width - 2 * Self.side)
        let inner = width - Self.pad.left - Self.pad.right
        let h = ceil(contentHeight(inner))
        let cardH = Self.pad.top + h + Self.pad.bottom + max(0, view.safeAreaInsets.bottom - Self.side)
        let x = (view.bounds.width - width) / 2
        let restY = view.bounds.height - Self.side - cardH
        card.bounds = CGRect(x: 0, y: 0, width: width, height: cardH)
        card.center = CGPoint(x: x + width / 2, y: (shown ? restY : view.bounds.height + 60) + cardH / 2)
        let path = shape(card.bounds.size)
        let mask = CAShapeLayer()
        mask.path = path.cgPath
        card.layer.mask = mask
        fill.frame = card.bounds
        glass.frame = card.bounds
        rim.frame = card.bounds
        rimMask.path = path.cgPath
        content.view.frame = CGRect(x: Self.pad.left, y: Self.pad.top, width: inner, height: h)
        closeButton?.frame = CGRect(x: width - 16 - 44, y: 16, width: 44, height: 44)
    }

    public func contentChanged() {
        guard isViewLoaded else { return }
        UIView.animate(withDuration: 0.25) { self.view.setNeedsLayout(); self.view.layoutIfNeeded() }
    }

    open override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !shown else { return }
        shown = true
        UIView.animate(springDuration: 0.38, bounce: 0.12) {
            self.dim.alpha = 1
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    public func hide() {
        guard shown else { dismiss(animated: false) { [onGone] in onGone?() }; return }
        shown = false
        UIView.animate(withDuration: 0.22, delay: 0, options: .curveEaseIn) {
            self.dim.alpha = 0
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        } completion: { _ in
            self.dismiss(animated: false) { [onGone = self.onGone] in onGone?() }
        }
    }
}
