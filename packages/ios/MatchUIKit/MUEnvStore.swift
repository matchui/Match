import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

/// The screen's environment (the JSX runtime's `useEnv()`): size and safe area in points, scheme,
/// text size category, reduced motion, size class, locale and direction. Every `MatchJSXRuntime`
/// sends it as `env` config before its next facts, so a screen picks its large-text layout itself.
public final class MatchEnv: @unchecked Sendable {
    public static let shared = MatchEnv()

    /// The app's active language code (wired at launch; defaults to `Locale.current.identifier`).
    public nonisolated(unsafe) var localeProvider: () -> String = { Locale.current.identifier }

    private let lock = NSLock()
    private var value = ""

    private init() {
        MatchJSXRuntime.envProvider = { [weak self] in self?.json ?? "" }
    }

    /// The environment's JSON; empty until a host has updated it.
    public var json: String { lock.lock(); defer { lock.unlock() }; return value }

    private struct Wire: Encodable {
        let w: Int, h: Int, top: Int, bottom: Int
        let scheme: String, dynamicType: String, reduceMotion: Bool, sizeClass: String, locale: String, rtl: Bool
    }

    /// Text size category and dark mode from a UIKit trait collection; window size and safe area from the key window.
    @MainActor
    public func update(traits: UITraitCollection) {
        update(contentSizeCategory: traits.preferredContentSizeCategory, dark: traits.userInterfaceStyle == .dark)
    }

    @MainActor
    public func update(contentSizeCategory: UIContentSizeCategory, dark: Bool) {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        let size = window?.bounds.size ?? .zero
        let insets = window?.safeAreaInsets ?? .zero
        let wire = Wire(
            w: Int(size.width), h: Int(size.height), top: Int(insets.top), bottom: Int(insets.bottom),
            scheme: dark ? "dark" : "light",
            dynamicType: Self.dynamicTypeName(contentSizeCategory),
            reduceMotion: UIAccessibility.isReduceMotionEnabled,
            sizeClass: window?.traitCollection.horizontalSizeClass == .regular ? "regular" : "compact",
            locale: localeProvider(),
            rtl: UIApplication.shared.userInterfaceLayoutDirection == .rightToLeft
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        guard let data = try? encoder.encode(wire) else { return }
        let s = String(decoding: data, as: UTF8.self)
        lock.lock(); value = s; lock.unlock()
    }

    public static func dynamicTypeName(_ c: UIContentSizeCategory) -> String {
        switch c {
        case .extraSmall: return "xSmall"
        case .small: return "small"
        case .medium: return "medium"
        case .extraLarge: return "xLarge"
        case .extraExtraLarge: return "xxLarge"
        case .extraExtraExtraLarge: return "xxxLarge"
        case .accessibilityMedium: return "accessibility1"
        case .accessibilityLarge: return "accessibility2"
        case .accessibilityExtraLarge: return "accessibility3"
        case .accessibilityExtraExtraLarge: return "accessibility4"
        case .accessibilityExtraExtraExtraLarge: return "accessibility5"
        default: return "large"
        }
    }
}
