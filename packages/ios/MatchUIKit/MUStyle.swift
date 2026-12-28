import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

// MatchUIKit: SwiftUI-free renderer for the Match wire tree.
// Style tokens, colour/font/symbol caches and backdrop parsing shared by every node view.

@MainActor enum MU {
    /// Traits of the hosting root; CGColor-only properties (borders, gradients, shadows) resolve against these.
    static var traits = UITraitCollection.current
    static var scale: CGFloat = 2
    /// The palette and text styles of the host being rendered or touched; each host sets it on entry.
    static var theme = MUTheme.standard
    static var baseTint: UIColor = .systemBlue
    /// The wire's name for `baseTint`. Compare this, not colours: a theme's own tint hides `baseTint`,
    /// and two dynamic colours made from one name are not equal.
    static var baseTintName: String?
    static var tint: UIColor {
        get { theme.tint ?? baseTint }
        set { baseTint = newValue }
    }

    @inline(__always) static func px(_ v: CGFloat) -> CGFloat { (v * scale).rounded() / scale }
    @inline(__always) static func ceilPx(_ v: CGFloat) -> CGFloat { (v * scale - 0.01).rounded(.up) / scale }
    static func cg(_ c: UIColor) -> CGColor { c.resolvedColor(with: traits).cgColor }

    /// Called when Dynamic Type or the colour scheme changes: every cached metric may be stale.
    static func invalidateMetrics() {
        fontCache.removeAll()
        lineHeights.removeAll()
        styleSize.removeAll()
        symbolCache.removeAll()
        textCache.removeAll()
        theme.gradientCache.removeAll()
    }

    static func tone(_ tone: String?) -> UIColor? {
        if let tone, let c = theme.tones[tone] { return c }
        switch tone {
        case "ink", "primary": return .label
        case "dim", "secondary": return .secondaryLabel
        case "tertiary": return .tertiaryLabel
        case "accent": return tint
        case "green": return UIColor(red: 0.20, green: 0.78, blue: 0.35, alpha: 1)
        case "amber": return UIColor(red: 1.00, green: 0.72, blue: 0.00, alpha: 1)
        case "orange": return UIColor(red: 1.00, green: 0.58, blue: 0.00, alpha: 1)
        case "red": return UIColor(red: 1.00, green: 0.27, blue: 0.23, alpha: 1)
        case "blue": return UIColor(red: 0.04, green: 0.52, blue: 1.00, alpha: 1)
        case "violet": return UIColor(red: 0.69, green: 0.32, blue: 0.87, alpha: 1)
        case "slate": return UIColor(red: 0.56, green: 0.58, blue: 0.62, alpha: 1)
        default: return nil
        }
    }

    /// A tone as the colour of words and icons. The engine's own tones are bright, right for a fill and on a dark
    /// screen; in light mode words take a darker value, 4.5:1 or better on white and on a soft fill of the same
    /// tone. A tone the theme sets is used as it is. `LIGHT_INK` in packages/jsx/native-feel.mjs has the same values.
    static func ink(_ name: String?) -> UIColor? {
        guard let name, theme.tones[name] == nil, let light = lightInks[name], let bright = tone(name) else { return tone(name) }
        return UIColor { $0.userInterfaceStyle == .dark ? bright : light }
    }
    private static let lightInks: [String: UIColor] = [
        "green": rgb(0x17702F), "amber": rgb(0x8F5200), "orange": rgb(0xB03C00), "red": rgb(0xC00018),
        "blue": rgb(0x0058C4), "violet": rgb(0x8A3DB3), "slate": rgb(0x5F646E),
    ]
    private static func rgb(_ v: Int) -> UIColor {
        UIColor(red: CGFloat(v >> 16) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }
    /// `color` for words and icons: a tone's name gives its `ink`.
    static func inkColor(_ raw: String?) -> UIColor? {
        if let raw, lightInks[raw] != nil { return ink(raw) }
        return color(raw)
    }

    static func color(_ raw: String?) -> UIColor? {
        guard let raw, !raw.isEmpty else { return nil }
        if raw == "accent" { return tint }
        let th = theme
        // UIKit interns clear colors, so a transparent UIColor cannot represent a cache miss.
        if let c = th.colorCache[raw] { return c }
        let c = parseColor(raw.trimmingCharacters(in: .whitespacesAndNewlines))
        if let c { th.colorCache[raw] = c }
        return c
    }

    private static func parseColor(_ s: String) -> UIColor? {
        if let t = tone(s) { return t }
        // `on:<tone>`: the ink on that tone's solid fill (a solid badge's words).
        if s.hasPrefix("on:") { return (theme.fills[String(s.dropFirst(3))] ?? theme.fills[""])?.ink ?? .white }
        if s == "transparent" || s == "clear" { return .clear }
        if s == "line" { return UIColor.label.withAlphaComponent(0.14) }
        if s.hasPrefix("rgba("), s.hasSuffix(")") {
            let p = s.dropFirst(5).dropLast().split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            if p.count == 4 { return UIColor(red: p[0] / 255, green: p[1] / 255, blue: p[2] / 255, alpha: p[3]) }
        }
        guard s.hasPrefix("#"), let v = UInt64(s.dropFirst(), radix: 16) else { return nil }
        if s.count == 7 {
            return UIColor(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
        } else if s.count == 9 {
            return UIColor(red: CGFloat((v >> 24) & 0xFF) / 255, green: CGFloat((v >> 16) & 0xFF) / 255, blue: CGFloat((v >> 8) & 0xFF) / 255, alpha: CGFloat(v & 0xFF) / 255)
        }
        return nil
    }

    static func hex(_ c: UIColor) -> String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        c.getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
    }

    static func sfSymbol(_ icon: String?) -> String? {
        guard let icon else { return nil }
        return theme.icon?(icon) ?? MatchIconMap.table[icon] ?? icon
    }

    static func weight(_ raw: String?) -> UIFont.Weight {
        switch raw {
        case "ultralight": return .ultraLight
        case "thin": return .thin
        case "light": return .light
        case "medium": return .medium
        case "semibold": return .semibold
        case "bold": return .bold
        case "heavy": return .heavy
        case "black": return .black
        default: return .regular
        }
    }

    static func token(_ style: String?) -> (size: CGFloat, weight: UIFont.Weight, textStyle: UIFont.TextStyle, mono: Bool) {
        switch style {
        case "display": return (34, .bold, .largeTitle, false)
        case "hero": return (28, .bold, .title1, true)
        case "title": return (20, .bold, .title3, false)
        case "lead": return (17, .semibold, .headline, false)
        case "sub": return (14, .regular, .subheadline, false)
        case "label": return (13, .medium, .footnote, false)
        case "caption": return (12, .regular, .caption1, false)
        case "detail": return (13, .regular, .footnote, false)
        case "value": return (18, .semibold, .headline, true)
        case "mono": return (14, .regular, .callout, true)
        case "button": return (15, .semibold, .callout, false)
        case "eyebrow": return (11, .semibold, .caption2, false)
        case "badge": return (11, .semibold, .caption2, false)
        default: return (15, .regular, .body, false)
        }
    }

    private struct FontKey: Hashable {
        let size, weight: CGFloat
        let monoDigits: Bool
        let family: String?
        let italic: Bool
    }
    private static var fontCache: [FontKey: UIFont] = [:]
    static var styleSize: [UIFont.TextStyle: CGFloat] = [:]

    static func font(size: CGFloat, weight: UIFont.Weight, monoDigits: Bool = false, family: String? = nil, italic: Bool = false) -> UIFont {
        let key = FontKey(size: size, weight: weight.rawValue, monoDigits: monoDigits, family: family, italic: italic)
        if let f = fontCache[key] { return f }
        var f: UIFont
        if let family, !["sans", "serif", "rounded", "mono"].contains(family), let custom = UIFont(name: family, size: size) {
            f = custom
        } else {
            f = monoDigits ? UIFont.monospacedDigitSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
            let design: UIFontDescriptor.SystemDesign? = family == "serif" ? .serif : (family == "rounded" ? .rounded : (family == "mono" ? .monospaced : nil))
            if let design, let d = f.fontDescriptor.withDesign(design) { f = UIFont(descriptor: d, size: size) }
        }
        if italic, let d = f.fontDescriptor.withSymbolicTraits(f.fontDescriptor.symbolicTraits.union(.traitItalic)) { f = UIFont(descriptor: d, size: size) }
        fontCache[key] = f
        return f
    }

    static func themedSize(_ base: CGFloat, style: UIFont.TextStyle) -> CGFloat {
        guard theme.scalesText, traits.preferredContentSizeCategory != .large else { return base }
        let measured = UIFontMetrics(forTextStyle: style).scaledValue(for: base, compatibleWith: traits)
        #if MATCH_CANVAS && targetEnvironment(macCatalyst)
        // Catalyst reports AX2 on the view but can return unscaled metrics. These curves
        // reproduce the 3x iPhone 17 measurements from OT_TEXT_METRICS, rounded to a pixel.
        if measured == base && traits.preferredContentSizeCategory == .accessibilityLarge {
            let factor: CGFloat
            switch style {
            case .largeTitle: factor = 25 / 18
            case .title1: factor = 1.5
            case .title3: factor = 1.76
            case .subheadline: factor = 1.8
            case .footnote: factor = 11 / 6
            case .caption1: factor = 2
            case .caption2: factor = 29 / 13
            case .callout: factor = 13 / 7
            default: factor = 20 / 11
            }
            return (base * 3 * factor).rounded() / 3
        }
        #endif
        return measured
    }

    /// Text with no explicit size follows Dynamic Type through its token's text style.
    static func font(for t: MatchText) -> UIFont {
        let tok = token(t.style)
        let themed = theme.textStyles[t.style ?? "body"]
        let size: CGFloat
        if let s = t.size { size = CGFloat(s) }
        else if let themed { size = themedSize(themed.size, style: tok.textStyle) }
        else if let s = styleSize[tok.textStyle] { size = s } else {
            let s = UIFont.preferredFont(forTextStyle: tok.textStyle, compatibleWith: traits).pointSize
            styleSize[tok.textStyle] = s
            size = s
        }
        let monospaced = themed?.monospaced == true || (theme.monoIsMonospaced && t.mono == true)
        return font(size: size, weight: t.weight != nil ? weight(t.weight) : (themed?.weight ?? tok.weight), monoDigits: (t.mono ?? false) || (themed?.mono ?? tok.mono), family: t.fontFamily ?? (monospaced ? "mono" : nil), italic: t.italic == true)
    }

    static func textColor(_ t: MatchText, nodeTone: String?) -> UIColor {
        inkColor(t.color) ?? ink(t.tone ?? nodeTone) ?? theme.textStyles[t.style ?? "body"]?.color ?? tone("ink") ?? .label
    }

    static func cased(_ t: MatchText) -> String {
        let s = t.renderedString
        if t.casing == "upper" || (t.casing == nil && theme.textStyles[t.style ?? "body"]?.caps == true) { return s.uppercased() }
        if t.casing == "lower" { return s.lowercased() }
        return s
    }

    private struct SymbolKey: Hashable {
        let name: String
        let size, weight: CGFloat
        let variable: Double?
    }
    private static var symbolCache: [SymbolKey: UIImage] = [:]

    /// A host's `icon` hook may answer `asset:<Name>`: the app's own drawing (an image asset, a
    /// 24-point square with a 2-point margin), drawn as a template in the square a symbol of
    /// `size` points fills.
    static let ownPrefix = "asset:"
    static func own(_ name: String, size: CGFloat) -> UIImage? {
        let asset = String(name.dropFirst(ownPrefix.count))
        guard let art = theme.art?(asset) ?? UIImage(named: asset) else { return nil }
        let side = (size * 1.4).rounded()
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            art.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        }.withRenderingMode(.alwaysTemplate)
    }

    /// A symbol or one of the app's own drawings, at the platform's default size (menus, bars).
    static func image(_ name: String?, size: CGFloat = 17) -> UIImage? {
        guard let name else { return nil }
        return name.hasPrefix(ownPrefix) ? symbol(name, size: size, weight: .regular) : UIImage(systemName: name)
    }
    static func symbol(_ name: String, size: CGFloat, weight: UIFont.Weight, variable: Double? = nil) -> UIImage? {
        let key = SymbolKey(name: name, size: size, weight: weight.rawValue, variable: variable)
        if let i = symbolCache[key] { return i }
        if name.hasPrefix(ownPrefix) {
            let img = own(name, size: size)
            if let img { symbolCache[key] = img }
            return img
        }
        let w: UIImage.SymbolWeight
        switch weight {
        case .ultraLight: w = .ultraLight
        case .thin: w = .thin
        case .light: w = .light
        case .regular: w = .regular
        case .medium: w = .medium
        case .bold: w = .bold
        case .heavy: w = .heavy
        case .black: w = .black
        default: w = .semibold
        }
        let cfg = UIImage.SymbolConfiguration(pointSize: size, weight: w)
        let img = variable != nil ? UIImage(systemName: name, variableValue: variable!, configuration: cfg) : UIImage(systemName: name, withConfiguration: cfg)
        if let img { symbolCache[key] = img }
        return img
    }

    private static let sizer = UILabel()
    struct TextKey: Hashable { let s: String; let font: ObjectIdentifier; let w: Int; let lines: Int }
    static var textCache: [TextKey: CGSize] = [:]

    /// The height UILabel gives one line of this font. It is what gets drawn, and it is not always
    /// `font.lineHeight` (Mac Catalyst lays lines out taller), so single lines are sized by it too.
    private static var lineHeights: [ObjectIdentifier: CGFloat] = [:]
    static func lineHeight(_ font: UIFont) -> CGFloat {
        if let h = lineHeights[ObjectIdentifier(font)] { return h }
        sizer.font = font
        sizer.text = "Ag"
        sizer.numberOfLines = 1
        let h = max(sizer.sizeThatFits(CGSize(width: 1000, height: 1000)).height, font.lineHeight)
        lineHeights[ObjectIdentifier(font)] = h
        return h
    }

    static func textSize(_ s: String, font: UIFont, width: CGFloat?, lines: Int) -> CGSize {
        let key = TextKey(s: s, font: ObjectIdentifier(font), w: width.map { Int(($0 * 2).rounded(.down)) } ?? -1, lines: lines)
        if let c = textCache[key] { return c }
        let box = CGSize(width: width ?? .greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        var r = (s as NSString).boundingRect(with: box, options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font], context: nil)
        if let width, r.height > font.lineHeight * 1.5 {
            // Text that really wraps is sized by a UILabel: its line breaking and line height are what will be
            // drawn, and a box even a fraction too small makes the label drop the last line.
            sizer.font = font
            sizer.text = s
            sizer.numberOfLines = lines
            r.size = sizer.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        }
        let lh = lineHeight(font)
        var h = r.height <= font.lineHeight * 1.5 && !s.isEmpty ? max(r.height, lh) : r.height
        if lines > 0 { h = min(h, ceil(lh) * CGFloat(lines)) }
        // A wrapped UILabel needs a hair more than the measured line, or it truncates the last word instead.
        let size = CGSize(width: width == nil ? ceil(r.width * 2) / 2 : min(ceil(r.width + 0.75), max(width!, 1)), height: ceil(h * 2) / 2)
        if textCache.count > 20000 { textCache.removeAll(keepingCapacity: true) }
        textCache[key] = size
        return size
    }

    static func attributedSize(_ s: NSAttributedString, width: CGFloat?, lines: Int, lineHeight: CGFloat) -> CGSize {
        let box = CGSize(width: width ?? .greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        let r = s.boundingRect(with: box, options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
        var h = r.height
        if lines > 0 { h = min(h, lineHeight * CGFloat(lines)) }
        return CGSize(width: ceil(r.width * 2) / 2, height: ceil(h * 2) / 2)
    }

    static func boxAlign(_ a: String?) -> (CGFloat, CGFloat) {
        switch a {
        case "center": return (0.5, 0.5)
        case "top": return (0.5, 0)
        case "bottom": return (0.5, 1)
        case "top-start": return (0, 0)
        case "top-end": return (1, 0)
        case "bottom-start": return (0, 1)
        case "bottom-end": return (1, 1)
        case "trailing": return (1, 0.5)
        default: return (0, 0.5)
        }
    }

    // MARK: backdrops

    struct Backdrop {
        enum Kind { case color(UIColor), linear, radial, angular, material(UIBlurEffect.Style) }
        var kind: Kind
        var colors: [UIColor] = []
        var locations: [NSNumber]?
        var start = CGPoint(x: 0.5, y: 0)
        var end = CGPoint(x: 0.5, y: 1)
        var center = CGPoint(x: 0.5, y: 0)
    }

    private static func splitTop(_ body: Substring) -> [String] {
        var parts: [String] = []
        var depth = 0
        var cur = ""
        for ch in body {
            if ch == "(" { depth += 1 } else if ch == ")" { depth -= 1 }
            if ch == "," && depth == 0 { parts.append(cur); cur = "" } else { cur.append(ch) }
        }
        parts.append(cur)
        return parts
    }

    private static func stops(_ body: Substring) -> ([UIColor], [NSNumber]?)? {
        let parts = splitTop(body)
        guard parts.count >= 2 else { return nil }
        var cols: [UIColor] = []
        var locs: [NSNumber] = []
        var explicit = false
        for (i, p) in parts.enumerated() {
            var c = p
            var loc = Double(i) / Double(max(parts.count - 1, 1))
            if let at = p.firstIndex(of: "@"), let l = Double(p[p.index(after: at)...].trimmingCharacters(in: .whitespaces)) {
                c = String(p[..<at]); loc = min(max(l, 0), 1); explicit = true
            }
            guard let col = color(c) else { continue }
            cols.append(col)
            locs.append(NSNumber(value: loc))
        }
        guard cols.count >= 2 else { return nil }
        return (cols, explicit ? locs : nil)
    }

    /// Same grammar as the SwiftUI MatchBackdrop: mesh(WxH):…, material:kind, angular:…, radial[(x,y)]:…, linear(deg):…, "a,b", colour.
    static func backdrop(_ spec: String) -> Backdrop? {
        if let b = theme.gradientCache[spec] { return b }
        var out: Backdrop?
        if spec.hasPrefix("mesh("), let close = spec.firstIndex(of: ")"), let colon = spec[close...].firstIndex(of: ":") {
            // No UIKit mesh gradient: approximated by the diagonal of the mesh colours.
            let cols = splitTop(spec[spec.index(after: colon)...]).compactMap { color($0) }
            if cols.count >= 2 {
                out = Backdrop(kind: .linear, colors: cols, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 1, y: 1))
            } else if let c = cols.first { out = Backdrop(kind: .color(c)) }
        } else if spec.hasPrefix("material:") {
            let style: UIBlurEffect.Style
            switch String(spec.dropFirst(9)) {
            case "ultraThin": style = .systemUltraThinMaterial
            case "thin": style = .systemThinMaterial
            case "thick": style = .systemThickMaterial
            case "bar": style = .systemChromeMaterial
            default: style = .systemMaterial
            }
            out = Backdrop(kind: .material(style))
        } else if spec.hasPrefix("angular:") {
            if let (c, l) = stops(spec.dropFirst(8)) {
                out = Backdrop(kind: .angular, colors: c, locations: l, center: CGPoint(x: 0.5, y: 0.5))
            } else if let c = color(String(spec.dropFirst(8))) { out = Backdrop(kind: .color(c)) }
        } else if spec.hasPrefix("radial") {
            var center = CGPoint(x: 0.5, y: 0)
            var body = spec.dropFirst(6)
            if body.hasPrefix("("), let close = body.firstIndex(of: ")"), let colon = body[close...].firstIndex(of: ":") {
                let xy = body[body.index(after: body.startIndex)..<close].split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
                if xy.count >= 2 { center = CGPoint(x: xy[0], y: xy[1]) }
                body = body[body.index(after: colon)...]
            } else if body.hasPrefix(":") { body = body.dropFirst() }
            if let (c, l) = stops(body) {
                out = Backdrop(kind: .radial, colors: c, locations: l, center: center)
            } else if let c = color(String(body)) { out = Backdrop(kind: .color(c)) }
        } else if spec.hasPrefix("vertical:") || spec.hasPrefix("horizontal:") {
            // vertical:a,b,… runs top to bottom, horizontal:a,b,… leading to trailing (Compose's verticalGradient).
            let vertical = spec.hasPrefix("vertical:")
            let body = spec[spec.index(after: spec.firstIndex(of: ":")!)...]
            if let (c, l) = stops(body) {
                out = Backdrop(kind: .linear, colors: c, locations: l,
                               start: vertical ? CGPoint(x: 0.5, y: 0) : CGPoint(x: 0, y: 0.5),
                               end: vertical ? CGPoint(x: 0.5, y: 1) : CGPoint(x: 1, y: 0.5))
            } else if let c = color(String(body)) { out = Backdrop(kind: .color(c)) }
        } else if spec.hasPrefix("linear("), let close = spec.firstIndex(of: ")"), let colon = spec[close...].firstIndex(of: ":") {
            let deg = Double(spec[spec.index(spec.startIndex, offsetBy: 7)..<close]) ?? 180
            let rad = (deg - 90) * .pi / 180
            let dx = cos(rad) * 0.5, dy = sin(rad) * 0.5
            let body = spec[spec.index(after: colon)...]
            if let (c, l) = stops(body) {
                out = Backdrop(kind: .linear, colors: c, locations: l, start: CGPoint(x: 0.5 - dx, y: 0.5 - dy), end: CGPoint(x: 0.5 + dx, y: 0.5 + dy))
            } else if let c = color(String(body)) { out = Backdrop(kind: .color(c)) }
        } else if let c = color(spec) {
            out = Backdrop(kind: .color(c))
        } else if let (c, l) = stops(spec[...]) {
            out = Backdrop(kind: .linear, colors: c, locations: l)
        }
        if let out { theme.gradientCache[spec] = out }
        return out
    }

    // MARK: menus

    static func menu(_ items: [MatchButton], title: String = "", onTap: @escaping (String, String) -> Void) -> UIMenu {
        var groups: [[UIMenuElement]] = [[]]
        for item in items {
            if item.style == "divider" || (item.label == nil && item.icon == nil) { groups.append([]); continue }
            let img = image(sfSymbol(item.icon))
            var attrs: UIMenuElement.Attributes = []
            if item.tone == "red" { attrs.insert(.destructive) }
            if item.off ?? false { attrs.insert(.disabled) }
            let tap = item.tap
            groups[groups.count - 1].append(UIAction(title: item.label?.renderedString ?? "", image: img, attributes: attrs) { _ in
                if let tap { onTap(tap.action, tap.arg) }
            })
        }
        if groups.count == 1 { return UIMenu(title: title, children: groups[0]) }
        return UIMenu(title: title, children: groups.filter { !$0.isEmpty }.map { UIMenu(title: "", options: .displayInline, children: $0) })
    }

    static func alert(_ dlg: MatchDialog, sheet: Bool, source: UIView?, onTap: @escaping (String, String) -> Void, done: @escaping () -> Void = {}) -> UIAlertController {
        let ac = UIAlertController(title: dlg.title.renderedString, message: dlg.body?.renderedString, preferredStyle: sheet ? .actionSheet : .alert)
        for act in dlg.actions {
            let style: UIAlertAction.Style = act.style == "cancel" ? .cancel : (act.tone == "red" ? .destructive : .default)
            let tap = act.tap
            let action = UIAlertAction(title: act.label?.renderedString ?? "OK", style: style) { _ in
                if let tap { onTap(tap.action, tap.arg) }
                done()
            }
            action.isEnabled = !(act.off ?? false)
            ac.addAction(action)
        }
        if dlg.actions.isEmpty { ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() }) }
        if let source, let pop = ac.popoverPresentationController { pop.sourceView = source; pop.sourceRect = source.bounds }
        return ac
    }
}

/// Draws a Match backdrop spec. Gradient layers are view-backed so they follow UIKit animations.
final class MUBackdropView: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }
    private var spec: MU.Backdrop?
    private var effect: UIVisualEffectView?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError() }

    func set(_ b: MU.Backdrop?) {
        spec = b
        let g = layer as! CAGradientLayer
        effect?.removeFromSuperview(); effect = nil
        g.colors = nil
        backgroundColor = nil
        guard let b else { return }
        switch b.kind {
        case .color(let c):
            backgroundColor = c
        case .material(let style):
            let ev = UIVisualEffectView(effect: UIBlurEffect(style: style))
            ev.frame = bounds
            ev.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(ev)
            effect = ev
        case .linear:
            g.type = .axial
            g.colors = b.colors.map { MU.cg($0) }
            g.locations = b.locations
            g.startPoint = b.start
            g.endPoint = b.end
        case .radial:
            g.type = .radial
            g.colors = b.colors.map { MU.cg($0) }
            g.locations = b.locations
            setNeedsLayout()
        case .angular:
            g.type = .conic
            g.colors = b.colors.map { MU.cg($0) }
            g.locations = b.locations
            g.startPoint = b.center
            g.endPoint = CGPoint(x: 1, y: 0.5)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let b = spec, case .radial = b.kind, bounds.width > 0, bounds.height > 0 else { return }
        let g = layer as! CAGradientLayer
        g.startPoint = b.center
        // SwiftUI's radial uses a fixed 420pt end radius.
        g.endPoint = CGPoint(x: b.center.x + 420 / bounds.width, y: b.center.y + 420 / bounds.height)
    }
}

final class MUShapeView: UIView {
    override class var layerClass: AnyClass { CAShapeLayer.self }
    var shape: CAShapeLayer { layer as! CAShapeLayer }
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = nil
    }
    required init?(coder: NSCoder) { fatalError() }
}

final class MUImageCache {
    static let shared = MUImageCache()
    private let cache = NSCache<NSURL, UIImage>()
    func get(_ url: URL) -> UIImage? { cache.object(forKey: url as NSURL) }
    func set(_ image: UIImage, for url: URL) { cache.setObject(image, forKey: url as NSURL) }
}
