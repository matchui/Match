import UIKit
#if canImport(MatchCore)
@_exported import MatchCore
#endif

// Embedding Match in an app that keeps its own screens: a fragment view that draws a list of nodes and
// reports its height, and the theme an app gives it. No bundle, no navigation: the app owns the session
// (JS or compiled) and hands over decoded screens.

/// How one text style is drawn by a theme at the default content size.
public struct MUTextStyle {
    public var size: CGFloat
    public var weight: UIFont.Weight
    public var mono: Bool
    /// The whole style is set in the monospaced design.
    public var monospaced = false
    public var caps: Bool
    public var color: UIColor?

    public init(size: CGFloat, weight: UIFont.Weight = .regular, mono: Bool = false, caps: Bool = false, color: UIColor? = nil) {
        self.size = size; self.weight = weight; self.mono = mono; self.caps = caps; self.color = color
    }
}

/// How a button of one style (or a menu label of one style) is drawn, when an app's own button rules
/// replace the engine's. Colours are named: "pair" is the fill/ink pair of the button's tone, "tone" its
/// tone colour, anything else a colour or tone name the theme knows.
public struct MUButtonLook {
    public var padH: CGFloat, padV: CGFloat
    public var radius: CGFloat
    public var labelSize: CGFloat, labelWeight: UIFont.Weight
    public var iconSize: CGFloat, iconWeight: UIFont.Weight
    public var gap: CGFloat
    /// "pair", a colour name, "glass", or nil for no fill.
    public var fill: String?
    /// "pair", or "tone:<fallback colour name>".
    public var ink: String
    public var outline: String?
    public var hidesLabel = false
    public var minWidth: CGFloat = 0, minHeight: CGFloat = 0
    /// Takes the offered width when it is not inside a row.
    public var fillsWidth = false
    public var fallbackIcon: String?

    public init(padH: CGFloat, padV: CGFloat, radius: CGFloat, labelSize: CGFloat = 15, labelWeight: UIFont.Weight = .semibold,
                iconSize: CGFloat = 15, iconWeight: UIFont.Weight = .semibold, gap: CGFloat = 6, fill: String? = nil, ink: String = "tone:ink", outline: String? = nil) {
        self.padH = padH; self.padV = padV; self.radius = radius; self.labelSize = labelSize; self.labelWeight = labelWeight
        self.iconSize = iconSize; self.iconWeight = iconWeight; self.gap = gap; self.fill = fill; self.ink = ink; self.outline = outline
    }
}

/// An app's text field: its type, colours and padding, with the label drawn above the field.
public struct MUInputLook {
    public var fontSize: CGFloat = 15
    public var weight: UIFont.Weight = .semibold
    public var fill: String = "raised"
    public var ink: String = "ink"
    public var padV: CGFloat = 10
    public var radius: CGFloat = 12
    public var labelGap: CGFloat = 6
    /// A tone or colour for a 1 pt outline, nil for none. Keeps a field visible where its fill
    /// meets a background of the same darkness (a true-black sheet).
    public var border: String? = nil
    public init() {}
}

/// An app's palette and type scale. Several can be live at once (one per fragment); anything a theme
/// leaves out falls back to the engine's defaults.
@MainActor public final class MUTheme {
    public static let standard = MUTheme()

    /// Colours for tone names ("ink", "dim", "green", …) and for any other name the screens use as a colour.
    public var tones: [String: UIColor] = [:] { didSet { dropCaches() } }
    public var tint: UIColor? { didSet { dropCaches() } }
    /// A filled button's background and the colour of the words on it, by tone name ("" = no tone).
    public var fills: [String: (fill: UIColor, ink: UIColor)] = [:]
    /// Fill by surface name ("default", "inset", "elevated", "line"), replacing the engine's.
    public var surfaces: [String: UIColor] = [:] { didSet { dropCaches() } }
    /// A hairline drawn round a stack with this surface unless its border says otherwise.
    public var surfaceBorders: [String: UIColor] = [:]
    /// A stack with a surface or a background takes the offered width unless it says `fill: false`.
    public var surfaceFillsWidth = false
    /// The app's button rules by style: "primary", "chip", "chip.lit", … and "" for any other; a button with
    /// a menu looks up "menu.<menu style>" (plus ".compact"). Empty keeps the engine's own buttons.
    public var buttonLooks: [String: MUButtonLook] = [:]
    /// Text fields drawn the app's way; nil keeps the engine's.
    public var inputLook: MUInputLook?
    /// Avatar backgrounds, picked by the avatar's hue number; empty keeps the engine's hue wheel.
    public var avatarColors: [UIColor] = []
    /// An empty stack with `flex` takes an equal share of a row (as a flexible frame does) rather than only
    /// what the other children leave.
    public var flexSpacersShare = false
    /// A toggle or field that is off is dimmed as a whole; false leaves that to the control's own disabled look.
    public var dimsDisabledControls = true
    /// Strength of the colour in a `glass-tint` surface.
    public var glassTintAlpha: CGFloat = 0.55
    /// Opacity of a button that is off.
    public var disabledButtonAlpha: CGFloat = 0.45
    /// Height of a bar chart that gives none.
    public var barHeight: CGFloat = 8
    /// A text marked `mono` uses the monospaced design, not only fixed-width digits.
    public var monoIsMonospaced = false
    /// Apply Dynamic Type to themed typography and button labels. Explicit point sizes stay fixed.
    public var scalesText = false
    /// Keyed by text style name ("body", "title", "caption", …).
    public var textStyles: [String: MUTextStyle] = [:]
    /// The app's icon names as SF Symbol names.
    public var icon: ((String) -> String?)?
    /// The drawing for an `asset:<Name>` icon, for a host that has it as something other than an image asset.
    public var art: ((String) -> UIImage?)?
    var colorCache: [String: UIColor] = [:]
    var gradientCache: [String: MU.Backdrop] = [:]

    public init() {}

    /// The standard look in a bundle's colours (`createMatchBundle({ theme })`, read with `MatchBundleMeta.read(code).theme`):
    /// one theme for both schemes. Give it to `MUAppHostController(theme:)`. Nil when the bundle declares none.
    public static func bundle(_ schemes: [String: [String: String]]) -> MUTheme? {
        guard let light = schemes["light"], !light.isEmpty else { return nil }
        let dark = schemes["dark"] ?? light
        func color(_ name: String) -> UIColor? {
            guard let l = MU.color(light[name] ?? dark[name]), let d = MU.color(dark[name] ?? light[name]) else { return nil }
            return UIColor { $0.userInterfaceStyle == .dark ? d : l }
        }
        let out = MUTheme()
        var tones: [String: UIColor] = [:]
        for name in Set(light.keys).union(dark.keys) { tones[name] = color(name) }
        for (name, from) in [("bg", "background"), ("primary", "ink"), ("secondary", "dim"), ("tertiary", "dim")] where tones[name] == nil { tones[name] = tones[from] }
        out.tones = tones
        out.tint = tones["tint"]
        if let ink = tones["ink"], let background = tones["background"] { out.fills["ink"] = (ink, background) }
        for name in ["green", "red", "orange", "amber", "blue", "violet", "slate"] { if let c = tones[name] { out.fills[name] = (c, .white) } }
        if let tint = tones["tint"] { out.fills[""] = (tint, .white) }
        if let raised = tones["raised"], let line = tones["line"] {
            out.surfaces = ["default": raised, "elevated": raised, "inset": raised.withAlphaComponent(0.6), "line": line]
            out.surfaceBorders = ["default": line, "elevated": line, "inset": line]
        }
        return out
    }

    private func dropCaches() {
        colorCache.removeAll()
        gradientCache.removeAll()
    }

    /// Installs Match's standard button/menu/input looks, surface fills, and layout defaults
    /// using the palette tones already populated in `tones` / `fills`.
    public func applyStandardLooks(
        buttonStyles: [String] = ["primary", "glass-prominent", "glass", "plain", "outline", "cancel", "chip", "round", "icon", "tool"],
        avatarHues: [UInt32] = [0xE2725B, 0xE9A23B, 0x58B368, 0x3FA7A0, 0x4F8FE6, 0x8F6FE0, 0xD0609A]
    ) {
        if let raised = tones["raised"], let line = tones["line"] {
            surfaces = ["default": raised, "elevated": raised, "inset": raised.withAlphaComponent(0.6), "line": line]
            surfaceBorders = ["default": line, "elevated": line, "inset": line]
        }
        surfaceFillsWidth = true
        monoIsMonospaced = true

        func look(_ style: String) -> MUButtonLook {
            let chip = style == "chip", icon = style == "icon"
            var l = MUButtonLook(
                padH: icon ? 0 : (chip ? 12 : (style == "plain" ? 4 : 16)),
                padV: icon ? 0 : (chip ? 6 : (style == "plain" ? 4 : 11)),
                radius: chip || style == "round" || icon ? 999 : 14,
                labelSize: chip ? 13 : 15,
                iconSize: chip ? 12 : (icon ? 17 : 15)
            )
            switch style {
            case "primary", "glass-prominent": l.fill = "glass-pair"; l.ink = "pair"
            case "glass": l.fill = "glass"
            case "plain": l.fill = nil
            default: l.fill = "raised"
            }
            if style == "outline" || chip { l.outline = "line" }
            if icon { l.hidesLabel = true; l.minWidth = 42; l.minHeight = 42 }
            l.fillsWidth = ["primary", "outline", "cancel", "glass", "glass-prominent"].contains(style)
            return l
        }
        var looks: [String: MUButtonLook] = [:]
        for s in buttonStyles { looks[s] = look(s) }
        var litChip = look("chip")
        litChip.fill = "pair"; litChip.ink = "pair"; litChip.outline = nil
        looks["chip.lit"] = litChip
        looks[""] = look("tool")

        var menuFill = MUButtonLook(padH: 12, padV: 6, radius: 999, labelSize: 13, labelWeight: .bold, iconSize: 13, iconWeight: .bold, fill: "green", ink: "greenInk")
        menuFill.minHeight = 32
        let menuChip = MUButtonLook(padH: 12, padV: 6, radius: 999, labelSize: 13, iconSize: 12, gap: 5, fill: "raised", ink: "tone:ink", outline: "line")
        var menuLink = MUButtonLook(padH: 11, padV: 6, radius: 999, labelSize: 13, iconSize: 12, gap: 5, fill: nil, ink: "tone:green")
        menuLink.minHeight = 32
        var menuCircle = MUButtonLook(padH: 0, padV: 0, radius: 999, iconSize: 17, iconWeight: .bold, fill: "glass", ink: "tone:ink")
        menuCircle.hidesLabel = true; menuCircle.minWidth = 48; menuCircle.minHeight = 48; menuCircle.fallbackIcon = "ellipsis"
        for (name, base) in [("fill", menuFill), ("chip", menuChip), ("link", menuLink)] {
            looks["menu." + name] = base
            var compact = base
            compact.hidesLabel = true; compact.padH = 9; compact.gap = 0
            looks["menu." + name + ".compact"] = compact
        }
        looks["menu.circle"] = menuCircle
        buttonLooks = looks
        disabledButtonAlpha = 0.45 * 0.5
        var input = MUInputLook()
        input.border = "line"
        inputLook = input
        avatarColors = avatarHues.map {
            UIColor(red: CGFloat(($0 >> 16) & 0xFF) / 255, green: CGFloat(($0 >> 8) & 0xFF) / 255, blue: CGFloat($0 & 0xFF) / 255, alpha: 1)
        }
        barHeight = 6
        glassTintAlpha = 0.28
        flexSpacersShare = true
        dimsDisabledControls = false
    }
}

public extension UIView {
    /// For an app's slot view: its intrinsic height changed, so the Match layout around it must run again.
    @MainActor func muSlotSizeChanged() {
        var v: UIView? = superview
        while let x = v {
            if let n = x as? MUNodeView { n.invalidateUp(); return }
            v = x.superview
        }
    }
}

/// A run of Match nodes laid out top to bottom at the view's width.
@MainActor public final class MUFragmentView: UIView {
    public let theme: MUTheme
    /// A tap on a node: its action and argument.
    public var onTap: (String, String) -> Void = { _, _ in } { didSet { ctx.onTap = onTap } }
    /// The app's own view for a slot node; nil shows a labelled placeholder.
    public var slot: (MatchSlot) -> UIView? = { _ in nil } { didSet { ctx.slot = slot } }
    /// Called when the height the content needs may have changed (a late image, a new screen).
    public var onHeightChange: (() -> Void)?
    #if DEBUG
    /// Told when a size query's answer and the placed height differ (the self-check above).
    public static var onMeasureMismatch: ((CGFloat, CGFloat) -> Void)?
    #endif
    // Setting the same value changes nothing: a host that sets these in its own layout pass
    // (onboarding's foot) would otherwise ask for layout again from inside it, forever.
    public var spacing: CGFloat = 14 { didSet { guard spacing != oldValue else { return }; column.spacing = spacing; contentChanged() } }
    public var insets: UIEdgeInsets = .zero { didSet { guard insets != oldValue else { return }; column.insets = insets; contentChanged() } }

    private let ctx = MUContext()
    private var column: MUColumn!
    private var laidWidth: CGFloat = -1
    private var height: CGFloat = 0
    private var measuredWidth: CGFloat = -1
    private var measuredHeight: CGFloat = 0
    private var barKey: MatchToolbar?
    private var barApplied = false

    public init(theme: MUTheme? = nil) {
        let theme = theme ?? .standard
        self.theme = theme
        super.init(frame: .zero)
        ctx.theme = theme
        column = MUColumn(ctx: ctx, container: self)
        ctx.invalidate = { [weak self] in self?.contentChanged() }
    }

    public required init?(coder: NSCoder) { fatalError("MUFragmentView is created in code") }

    /// Everything that resolves a colour, font or icon runs after this, so two fragments can differ.
    private func enter() {
        ctx.enter(traits: traitCollection)
    }

    private func contentChanged() {
        column.markDirty()
        laidWidth = -1
        measuredWidth = -1
        invalidateIntrinsicContentSize()
        setNeedsLayout()
        onHeightChange?()
    }

    /// Replaces the nodes. Views of nodes that are still there (same id, or same place) are kept and updated.
    public func set(_ nodes: [MatchNode], vectors: [String: MatchVector] = [:], animated: Bool = false) {
        enter()
        ctx.vectors = vectors
        let animate = animated && window != nil
        // Set before the diff so removed nodes play their exit transition.
        ctx.animating = animate
        guard column.set(nodes) else { ctx.animating = false; return }
        if animate {
            UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
                self.contentChanged()
                self.layoutIfNeeded()
            } completion: { _ in self.ctx.animating = false }
        } else {
            contentChanged()
        }
    }

    /// The height the content takes at a width; lays the content out at that width.
    public func height(forWidth width: CGFloat) -> CGFloat {
        if width == laidWidth, !column.dirty { return height }
        enter()
        laidWidth = width
        height = column.layout(width: width)
        return height
    }

    /// The height the content takes at a width, measured without laying anything out: what a size
    /// query (SwiftUI's sizeThatFits) asks. Placement waits for this view's own layout pass.
    public func fittingHeight(forWidth width: CGFloat) -> CGFloat {
        if width == laidWidth, !column.dirty { return height }
        if width == measuredWidth, !column.dirty { return measuredHeight }
        enter()
        measuredWidth = width
        measuredHeight = column.measureHeight(width: width)
        return measuredHeight
    }

    /// The natural width the content wants, up to `maxWidth`.
    public func fittingWidth(maxWidth: CGFloat) -> CGFloat {
        enter()
        return column.measureWidth(maxWidth: maxWidth)
    }

    /// Re-resolves every text, colour and font without a new screen: call after the app's language,
    /// units or theme values change (the nodes are the same, so `set` alone would change nothing).
    public func refresh() {
        enter()
        MU.textCache.removeAll()
        theme.colorCache.removeAll()
        theme.gradientCache.removeAll()
        column.refreshTraits()
        contentChanged()
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: fittingHeight(forWidth: size.width))
    }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: bounds.width > 0 ? fittingHeight(forWidth: bounds.width) : UIView.noIntrinsicMetric)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        // Every pass runs under this fragment's own theme and traits, even when the height is
        // cached: the node views laid out after this read the globals, and the last fragment to
        // enter may be another page's (Explore's), which re-measured this page mid-pull.
        enter()
        let before = height
        #if DEBUG
        // Self-check: the height a size query got (measured, nothing placed) must be the height
        // the content takes once placed. A difference is what draws a section over the next one.
        let answered = measuredWidth == bounds.width ? measuredHeight : nil
        #endif
        if height(forWidth: bounds.width) != before { invalidateIntrinsicContentSize(); onHeightChange?() }
        // Fresh positions after every pass, so a laid-out screen is right before any scroll.
        if !ctx.fxNodes.isEmpty { ctx.applyScrollFx(root: self) }
        #if DEBUG
        if let answered, abs(answered - height) > 0.5 {
            NSLog("[MatchUIKit] measure/place mismatch: measured %.1f, placed %.1f at width %.1f (%@)",
                  answered, height, bounds.width, accessibilityIdentifier ?? "screen")
            MUFragmentView.onMeasureMismatch?(answered, height)
        }
        #endif
    }

    /// The screen's navigation-bar chrome on a bar the app owns: its title, its toolbar's lead and
    /// trail items (menus included; taps reach `onTap`) and `barOver`'s floating bar. For a
    /// fragment that is a whole page in the app's own navigation stack. Rebuilds the items only
    /// when the toolbar changed.
    public func applyBarChrome(_ screen: MatchScreen?, to item: UINavigationItem, title: Bool = true) {
        if title, item.title != screen?.title?.renderedString { item.title = screen?.title?.renderedString }
        MUBarChrome.applyBarOver(screen?.barOver, to: item)
        let toolbar = screen?.toolbar
        guard !barApplied || barKey != toolbar else { return }
        barApplied = true
        barKey = toolbar
        item.leftBarButtonItems = MUBarChrome.items(toolbar?.lead, ctx: ctx)
        item.leftItemsSupplementBackButton = true
        item.rightBarButtonItems = MUBarChrome.items(toolbar?.trail, ctx: ctx).reversed()
    }

    /// The scroll source feeding this fragment's scroll effects, when it is embedded in a scrolling
    /// container the app owns; never called in a fixed embed, effects then stay identity.
    public func applyScroll(y: CGFloat, viewportHeight: CGFloat) {
        enter()
        ctx.fxScrollY = y
        ctx.fxViewportH = viewportHeight
        ctx.applyScrollFx(root: self)
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return }
        var r: UIResponder? = next
        while let x = r, !(x is UIViewController) { r = x.next }
        ctx.presenter = r as? UIViewController
    }

    public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        enter()
        return super.hitTest(point, with: event)
    }

    public override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        guard previous?.userInterfaceStyle != traitCollection.userInterfaceStyle || previous?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory else { return }
        enter()
        MU.invalidateMetrics()
        theme.colorCache.removeAll()
        column.refreshTraits()
        contentChanged()
    }
}

// MARK: - Host helpers

/// Which regions of a Match screen a fragment view renders.
public enum MUScreenPart: Sendable {
    case lead, peek, body, bodyWithoutHeader, foot, sheetBody, sheetFoot
}

public extension MatchScreen {
    /// `<Screen animate>`: changes between screens animate.
    var animates: Bool { anim == true }
    var hasFoot: Bool { !foot.isEmpty }
    var hasSheet: Bool { sheet != nil }
    var hasDialog: Bool { dialog != nil }
    /// `<Screen bleed>`: the screen runs to the window's edges; the host adds no padding of its own.
    var bleeds: Bool { bleed == true }
    /// `<Screen barOver>`: the bar floats over the content, which starts under it.
    var floatsBar: Bool { (barOver ?? 0) > 0 }

    func nodes(_ parts: [MUScreenPart]) -> [MatchNode] {
        var out: [MatchNode] = []
        for p in parts {
            switch p {
            case .lead: if let l = lead { out.append(l) }
            case .peek: out += peek
            case .body: out += body
            // A subpage's back row (`page_back_header`) is the way back, never a duplicate title: kept.
            case .bodyWithoutHeader:
                out += body.first?.id == "page_back_header" ? body : Array(body.dropFirst())
            case .foot: out += foot
            case .sheetBody: out += sheet?.body ?? []
            case .sheetFoot: out += sheet?.foot ?? []
            }
        }
        return out
    }
}

public extension MUFragmentView {
    /// Draws some regions of a screen; nothing while there is no screen.
    func show(_ screen: MatchScreen?, _ parts: [MUScreenPart], animated: Bool = false) {
        set(screen?.nodes(parts) ?? [], vectors: screen?.vecs ?? [:], animated: animated)
    }
}

/// A slot the app draws nothing for: zero tall (a plain `UIView` gets the engine's default slot height).
public final class MUEmptySlotView: UIView {
    public override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: 0) }
}

public extension UIApplication {
    /// The controller on top of the active window (what a UIKit page presents from).
    @MainActor
    var muTopViewController: UIViewController? {
        let scene = connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
            ?? connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return scene?.windows.first(where: \.isKeyWindow)?.rootViewController?.mu_top
    }
}

/// Host commands any Match screen may queue (`HOST_COMMANDS`).
public enum MUHostCommand: Equatable, Sendable {
    case toast(key: String, literal: String)
    case clearError

    public static func parseAll(_ data: Data) -> [MUHostCommand] {
        guard let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return [] }
        func str(_ d: [String: Any], _ k: String) -> String {
            if let s = d[k] as? String { return s }
            if let b = d[k] as? Bool { return b ? "true" : "false" }
            if let n = d[k] as? NSNumber { return n.stringValue }
            return ""
        }
        return arr.compactMap { d in
            switch d["c"] as? String {
            case "toast": return .toast(key: str(d, "k"), literal: str(d, "v"))
            case "clear_error": return .clearError
            default: return nil
            }
        }
    }
}

/// App-wide wiring for `MUScreenDriver` and `MUPageController` (localized words, toast colors, tracing).
@MainActor
public enum MUHost {
    public static let environmentChangedNotification = Notification.Name("matchHostEnvironmentChanged")

    /// Optional performance span hook (`beginSpan(name)` returns an end-of-span closure).
    public static var beginSpan: ((String) -> (() -> Void))?
    public static var toastText: (_ key: String, _ literal: String) -> String = { k, v in k.isEmpty ? v : v }
    public static var backButtonLabel: () -> String = { "Back" }
    public static var closeButtonLabel: () -> String = { "Close" }
    public static var toastBackground: UIColor = .label
    public static var toastTextColor: UIColor = .systemBackground

    public static func notifyEnvironmentChanged() {
        NotificationCenter.default.post(name: environmentChangedNotification, object: nil)
    }

    @discardableResult
    static func span<T>(_ name: String, _ body: () throws -> T) rethrows -> T {
        let end = beginSpan?(name)
        defer { end?() }
        return try body()
    }
}
