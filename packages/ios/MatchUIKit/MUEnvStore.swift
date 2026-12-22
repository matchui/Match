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
        let w: Int, h: Int, top: Int, bottom: Int, left: Int, right: Int
        let scheme: String, dynamicType: String, reduceMotion: Bool, sizeClass: String, locale: String, rtl: Bool
    }

    /// Text size category and dark mode from a UIKit trait collection; window size and safe area from the key window.
    @MainActor
    public func update(traits: UITraitCollection) {
        update(contentSizeCategory: traits.preferredContentSizeCategory, dark: traits.userInterfaceStyle == .dark)
    }

    /// The key window's size, safe area and size class, as last read.
    private struct WindowMetrics { var size: CGSize; var insets: UIEdgeInsets; var regular: Bool }
    @MainActor private var window: WindowMetrics?
    @MainActor private var last: (category: UIContentSizeCategory, dark: Bool)?
    @MainActor private var refreshQueued = false

    @MainActor
    private func readWindow() -> WindowMetrics {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        let m = WindowMetrics(size: window?.bounds.size ?? .zero, insets: window?.safeAreaInsets ?? .zero,
                              regular: window?.traitCollection.horizontalSizeClass == .regular)
        self.window = m
        return m
    }

    /// `readsWindow: false` is for a caller inside a SwiftUI update (a view's body): the key window's
    /// safe area asks the status bar's owner, which can be the very hosting controller being updated,
    /// and AttributeGraph then finds a cycle and stops updating that view for good (a presented
    /// full-screen page froze on its first frame). Such a call keeps the last window metrics and
    /// reads the window again right after the update.
    @MainActor
    public func update(contentSizeCategory: UIContentSizeCategory, dark: Bool, readsWindow: Bool = true) {
        last = (contentSizeCategory, dark)
        let m: WindowMetrics
        if readsWindow {
            m = readWindow()
        } else {
            m = window ?? WindowMetrics(size: UIScreen.main.bounds.size, insets: .zero, regular: false)
            if !refreshQueued {
                refreshQueued = true
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.refreshQueued = false
                    if let last = self.last { self.update(contentSizeCategory: last.category, dark: last.dark) }
                }
            }
        }
        let wire = Wire(
            w: Int(m.size.width), h: Int(m.size.height), top: Int(m.insets.top), bottom: Int(m.insets.bottom),
            left: Int(m.insets.left), right: Int(m.insets.right),
            scheme: dark ? "dark" : "light",
            dynamicType: Self.dynamicTypeName(contentSizeCategory),
            reduceMotion: UIAccessibility.isReduceMotionEnabled,
            sizeClass: m.regular ? "regular" : "compact",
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
