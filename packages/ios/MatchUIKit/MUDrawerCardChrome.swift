import UIKit

/// Theme tokens for `MapDrawerView` (set once at launch by the app).
@MainActor
public enum MapDrawerTheme {
    public static var cardBG: UIColor = .secondarySystemBackground
    public static var gripColor: UIColor = .quaternaryLabel
    public static var cornerRadius: CGFloat = 24
    #if DEBUG
    public static var onFreezeRendered: ((Bool, Bool, ObjectIdentifier) -> Void)?
    #endif
}

/// The UIKit drawer's card (`MapDrawerView`): the shadow, the opaque or glass
/// surface, the clip its content is drawn through, and the grab handle — the
/// SwiftUI drawer's `DrawerInsetShape` fill, `.shadow`, `.clipShape` and `grip`.
@MainActor
public final class MapDrawerCardChrome {
    public let shadowView = UIView()
    /// The opaque fill, or the glass.
    public let surfaceView: UIView
    /// Clips the content to the card's shape.
    public let clipView = UIView()
    /// The grab handle's row: a 38×5 capsule with 8 above and 4 below
    /// (`MapDrawerMetrics.gripHeight`). Hidden from VoiceOver.
    public let gripView = UIView()
    private let gripCapsule = UIView()

    /// `.shadow(color: .black.opacity(glass ? 0.12 : 0.2), radius: 24, y: -8)`.
    private static let shadowRadius: CGFloat = 24
    private var roundsBottom = false

    public init(glass: Bool) {
        if glass {
            let effectView = UIVisualEffectView(effect: nil)
            // `otGlassEffect(.regular)`: Liquid Glass on iOS 26, the ultra-thin material before it.
            if #available(iOS 26.0, *) {
                effectView.effect = UIGlassEffect()
            } else {
                effectView.effect = UIBlurEffect(style: .systemUltraThinMaterial)
            }
            surfaceView = effectView
        } else {
            let fill = UIView()
            fill.backgroundColor = MapDrawerTheme.cardBG
            surfaceView = fill
        }

        shadowView.isUserInteractionEnabled = false
        shadowView.layer.shadowColor = UIColor.black.cgColor
        shadowView.layer.shadowOpacity = glass ? 0.12 : 0.2
        shadowView.layer.shadowRadius = Self.shadowRadius
        shadowView.layer.shadowOffset = CGSize(width: 0, height: -8)

        for view in [surfaceView, clipView] {
            view.clipsToBounds = true
            view.layer.cornerRadius = MapDrawerTheme.cornerRadius
            view.layer.cornerCurve = .continuous
        }
        surfaceView.isUserInteractionEnabled = false

        gripCapsule.backgroundColor = MapDrawerTheme.gripColor
        gripCapsule.layer.cornerRadius = 2.5
        gripCapsule.isUserInteractionEnabled = false
        gripView.addSubview(gripCapsule)
        gripView.isAccessibilityElement = false
        gripView.accessibilityElementsHidden = true
    }

    /// Add the shadow, surface and clip to `host`, bottom to top.
    public func install(in host: UIView) {
        host.addSubview(shadowView)
        host.addSubview(surfaceView)
        host.addSubview(clipView)
    }

    /// Place the card's shape (already inset) in the host's space. Inside an
    /// animation block, everything — the shadow's path included — follows it.
    public func layout(shape: CGRect, floating: Bool = false) {
        // As Android: a sheet rises from the bottom edge and rounds its top; a floating card
        // touches no edge and rounds all four corners.
        roundsBottom = floating
        let corners: CACornerMask = floating
            ? [.layerMinXMinYCorner, .layerMaxXMinYCorner, .layerMinXMaxYCorner, .layerMaxXMaxYCorner]
            : [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        for view in [surfaceView, clipView] where view.layer.maskedCorners != corners { view.layer.maskedCorners = corners }
        shadowView.frame = shape
        setShadowPath(size: shape.size)
        surfaceView.frame = shape
        clipView.frame = shape
    }

    /// Lay the grip row out across `width`.
    public func layoutGrip(width: CGFloat) {
        gripView.frame = CGRect(x: 0, y: 0, width: width, height: MapDrawerMetrics.gripHeight)
        gripCapsule.frame = CGRect(x: (width - 38) / 2, y: 8, width: 38, height: 5)
    }

    /// `shadowPath` is not animated by `UIView.animate`, so it follows the
    /// enclosing animation by hand.
    private func setShadowPath(size: CGSize) {
        let path = UIBezierPath(roundedRect: CGRect(origin: .zero, size: size),
                                byRoundingCorners: roundsBottom ? .allCorners : [.topLeft, .topRight],
                                cornerRadii: CGSize(width: MapDrawerTheme.cornerRadius, height: MapDrawerTheme.cornerRadius)).cgPath
        let layer = shadowView.layer
        let duration = UIView.inheritedAnimationDuration
        if duration > 0, let from = layer.presentation()?.shadowPath ?? layer.shadowPath {
            let animation = CABasicAnimation(keyPath: "shadowPath")
            animation.fromValue = from
            animation.toValue = path
            animation.duration = duration
            animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(animation, forKey: "shadowPath")
        }
        layer.shadowPath = path
    }
}

/// Fixed sizes the drawer and its content have to agree on.
public enum MapDrawerMetrics {
    /// The grab handle plus its padding.
    public static let gripHeight: CGFloat = 17
    /// The shared system tab bar floats *over* the drawer — that's what lets the map run to the bottom of the screen.
    public static let tabBarClearance: CGFloat = 96
    /// What a measured action block needs added to become a peek height.
    public static let peekChrome: CGFloat = gripHeight + tabBarClearance
}
