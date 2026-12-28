import UIKit

// Standalone, app-agnostic Mac Catalyst renderer for Match screens. Compiled together with MatchUIKit, the engine iOS
// apps ship (packages/ios/MatchUIKit), so Mac previews and parity tests are drawn by the same code as the phone.
// Slots show their name: the host has none of an app's own views.

struct CatalystRequest: Decodable {
    struct Item: Decodable {
        let name: String
        let screen: MatchScreen
    }
    let seq: Int
    let items: [Item]
    let dark: Bool?
    let width: Double?
    let minHeight: Double?
    let keyboardAudit: Bool?
    let overlapAudit: Bool?
    /// Large text (accessibility2), as the web renderer's `--big`.
    let big: Bool?
    let locale: String?
    /// The language reads right to left.
    let rtl: Bool?
    /// Catalog key → words in `locale`.
    let strings: [String: String]?
    /// The app's look as data (runner.mjs reads it from the web renderer's tokens and the schema's icon table).
    let theme: Theme?
    /// Or the colours a bundle brings itself (`createMatchBundle({ theme })`), put together as `MUTheme.bundle` does in an app.
    let bundleTheme: [String: [String: String]]?

    struct Theme: Decodable {
        struct Style: Decodable { let size: Double; let weight: Int; let color: String?; let caps: Bool?; let mono: Bool?; let digits: Bool? }
        /// Colours by token name ("bg", "raised", "ink", "green", "green-ink", …), one set per scheme.
        let light: [String: String]
        let dark: [String: String]
        let text: [String: Style]
        let icons: [String: String]
        /// The app's own drawings, by asset name: what an icon says as "asset:<Name>".
        let art: [String: MatchVector]?
    }
}

/// What the pictures cannot say: words without a translation, icons that do not exist, content past the edge.
@MainActor enum CatalystAudit {
    static var missingKeys = Set<String>(), missingIcons = Set<String>()
    static func start() { missingKeys = []; missingIcons = [] }

    // The gallery lays everything out in one long picture. Use the app's real
    // controller for keyboard checks, without a JS action or an extra layout pass.
    static func layoutIssues(_ screen: MatchScreen, window: UIWindow, width: CGFloat, theme: MUTheme, keyboardAudit: Bool, overlapAudit: Bool) -> [String] {
        let ctx = MUContext()
        ctx.theme = theme
        ctx.vectors = screen.vecs ?? [:]
        let controller = MUScreenController(ctx: ctx)
        let page = screen.pages?.last.map { MUPageSpec.page($0, screen: screen) }
            ?? MUPageSpec.root(screen, customBackground: false, backgroundScrollable: false)
        controller.set(page)
        let visible: UIViewController = screen.sheet.map {
            MUSheetController(sheet: $0, ctx: ctx, fallbackBg: screen.bg) as UIViewController
        } ?? controller
        let view = visible.view!
        view.frame = CGRect(x: 0, y: 0, width: width, height: 844)
        window.addSubview(view)
        defer { view.removeFromSuperview() }
        view.setNeedsLayout()
        view.layoutIfNeeded()
        let layout = overlapAudit ? layoutFrames(view) : []
        if !keyboardAudit { return layout }
        var fields: [UIView] = []
        func walk(_ v: UIView) {
            if v.isHidden || v.alpha == 0 { return }
            if (v as? UITextField)?.isEnabled == true || (v as? UITextView)?.isEditable == true {
                fields.append(v)
                return
            }
            v.subviews.forEach(walk)
        }
        walk(view)
        guard !fields.isEmpty else { return layout + ["keyboard-audit: no editable field rendered"] }
        var failures: [String] = []
        let center = NotificationCenter.default
        func keyboard(_ height: CGFloat) {
            let rect = CGRect(x: 0, y: view.bounds.height - height, width: width, height: height)
            let frame = view.convert(rect, to: window.screen.coordinateSpace)
            center.post(name: height == 0 ? UIResponder.keyboardWillHideNotification : UIResponder.keyboardWillChangeFrameNotification,
                object: nil, userInfo: [UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: frame),
                                        UIResponder.keyboardAnimationDurationUserInfoKey: 0.0])
        }
        for (index, field) in fields.enumerated() {
            let single = field is UITextField
            center.post(name: single ? UITextField.textDidBeginEditingNotification : UITextView.textDidBeginEditingNotification, object: field)
            for height in [CGFloat(320), 390] {
                keyboard(height)
                // Simulate editing while the keyboard stays up, including focus transfers.
                if let f = field as? UITextField { f.text = (f.text ?? "") + "x" }
                if let t = field as? UITextView { t.text += "x" }
                center.post(name: single ? UITextField.textDidChangeNotification : UITextView.textDidChangeNotification, object: field)
                view.layoutIfNeeded()
                var rect = field.convert(field.bounds, to: view)
                var limit = view.bounds.maxY - height
                var top = view.safeAreaInsets.top
                if screen.sheet == nil {
                    let viewport = controller.inputViewport(for: field)
                    limit = min(limit, viewport.maxY)
                    top = max(top, viewport.minY)
                }
                if rect.height > limit - top, let text = field as? UITextView, let end = text.selectedTextRange?.end {
                    rect = text.convert(text.caretRect(for: end), to: view)
                }
                if rect.minY < top - 0.5 || rect.maxY > limit + 0.5 || rect.isEmpty {
                    let id = field.accessibilityIdentifier ?? "input #\(index + 1)"
                    failures.append("keyboard-overlap: \(id) spans \(Int(rect.minY))…\(Int(rect.maxY))pt outside \(Int(top))…\(Int(limit))pt while typing with a \(Int(height))pt keyboard")
                }
            }
            center.post(name: single ? UITextField.textDidEndEditingNotification : UITextView.textDidEndEditingNotification, object: field)
        }
        keyboard(0)
        withExtendedLifetime(visible) {}
        return layout + failures
    }

    // Emit visible boxes in paint order. Canvas and UIKit use the same
    // collision rules so intentional media overlays are treated identically.
    static func layoutFrames(_ root: UIView) -> [String] {
        var frames = [[String: Any]]()
        func visit(_ v: UIView, parent: Int, clip: CGRect, scroll: UIScrollView?) {
            guard !v.isHidden, v.alpha > 0.01 else { return }
            let whole = v.convert(v.bounds, to: root), rect = whole.intersection(clip)
            let nextClip = v.clipsToBounds ? rect : clip
            guard !nextClip.isEmpty else { return }
            var index = parent
            if let view = v as? MUNodeView, !rect.isEmpty {
                let n = view.node
                let kind: String
                switch n.kind {
                case .text: kind = "text"
                case .button: kind = "button"
                case .input: kind = "input"
                case .toggle: kind = "toggle"
                case .image(let image): kind = image.icon != nil || image.sfSymbol != nil ? "icon" : "image"
                case .stack(let stack): kind = stack.dir == "z" ? "box" : "stack"
                case .row: kind = "row"
                default: kind = "other"
                }
                // Floating toolbars can temporarily cover rows that scroll
                // completely clear. Keep collisions between co-scrolling nodes.
                let remaining = scroll.map { max(0, $0.contentSize.height + $0.adjustedContentInset.bottom - $0.bounds.maxY) } ?? 0
                index = frames.count
                frames.append(["parent": parent, "scrollRemaining": remaining, "kind": kind, "id": n.id ?? "", "tap": n.tap != nil,
                               "surface": n.surface ?? "", "bg": n.bg ?? "",
                               "cut": abs(rect.height - whole.height) > 0.5,
                               "x": rect.minX, "y": rect.minY, "w": rect.width, "h": rect.height])
            }
            for subview in v.subviews { visit(subview, parent: index, clip: nextClip, scroll: v as? UIScrollView ?? scroll) }
        }
        visit(root, parent: -1, clip: root.bounds, scroll: nil)
        guard let data = try? JSONSerialization.data(withJSONObject: frames) else { return ["layout-audit: invalid frames"] }
        return ["layout-frames:" + String(decoding: data, as: UTF8.self)]
    }

    static func issues(_ root: UIView) -> [String] {
        var past: [String] = []
        func walk(_ v: UIView) {
            if v.isHidden || v.alpha == 0 || v is UIScrollView { return }
            if let l = v as? UILabel, let words = l.text, !words.isEmpty, l.bounds.width > 0 {
                let r = l.convert(l.bounds, to: root)
                if r.maxX > root.bounds.maxX + 1.5 || r.minX < -1.5 { past.append(String(words.prefix(40))) }
            }
            v.subviews.forEach(walk)
        }
        walk(root)
        var out: [String] = []
        if !missingKeys.isEmpty { out.append("missingKeys(\(missingKeys.sorted().joined(separator: ",")))") }
        if !missingIcons.isEmpty { out.append("missingIcons(\(missingIcons.sorted().joined(separator: ",")))") }
        if !past.isEmpty { out.append("overflows(\(past.count)): \(past.prefix(3).joined(separator: " / "))") }
        return out
    }
}

extension UIColor {
    convenience init?(css: String?) {
        guard let css, css.hasPrefix("#"), css.count == 7, let v = UInt32(css.dropFirst(), radix: 16) else { return nil }
        self.init(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
    }
}

@MainActor private func label(_ text: String, size: CGFloat, weight: UIFont.Weight, center: Bool = false) -> UILabel {
    let l = UILabel()
    l.text = text
    l.font = .systemFont(ofSize: size, weight: weight)
    l.numberOfLines = 0
    l.textAlignment = center ? .center : .natural
    return l
}

/// A slot draws its name in a dashed box.
final class CatalystSlotView: UIView, MUSlotHugging {
    private let name = UILabel()
    private let dash = CAShapeLayer()

    init(slot: MatchSlot) {
        super.init(frame: .zero)
        name.text = "slot: \(slot.name)"
        name.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        name.textColor = .secondaryLabel
        name.textAlignment = .center
        name.lineBreakMode = .byTruncatingTail
        dash.fillColor = nil
        dash.lineDashPattern = [4, 4]
        layer.addSublayer(dash)
        addSubview(name)
    }
    required init?(coder: NSCoder) { fatalError("CatalystSlotView is created in code") }
    /// In a row it hugs its name, as the web and Android hosts' slots do: one that filled a row would leave its neighbours nothing.
    var idealSlotWidth: CGFloat? { max(44, ceil(name.intrinsicContentSize.width) + 20) }
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: 44) }
    override func layoutSubviews() {
        super.layoutSubviews()
        name.frame = bounds
        dash.frame = bounds
        dash.strokeColor = UIColor.secondaryLabel.resolvedColor(with: traitCollection).cgColor
        dash.path = UIBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 12).cgPath
    }
}

/// Views one under another at the full width, each as tall as it needs.
final class CatalystColumn: UIView {
    var rows: [UIView] = [] { didSet { oldValue.forEach { $0.removeFromSuperview() }; rows.forEach(addSubview) } }
    var insets = UIEdgeInsets.zero
    var spacing: CGFloat = 14

    private func height(of row: UIView, _ width: CGFloat) -> CGFloat {
        switch row {
        case let f as MUFragmentView: return f.height(forWidth: width)
        case let c as CatalystColumn: return c.height(forWidth: width)
        default: return ceil(row.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
        }
    }

    @discardableResult func height(forWidth width: CGFloat) -> CGFloat {
        let inner = max(0, width - insets.left - insets.right)
        var y = insets.top
        for (i, row) in rows.enumerated() {
            if i > 0 { y += spacing }
            let h = height(of: row, inner)
            row.frame = CGRect(x: insets.left, y: y, width: inner, height: h)
            y += h
        }
        return y + insets.bottom
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        height(forWidth: bounds.width)
    }
}

/// A whole screen: the host's bar, lead, peek, body and foot, then its sheet and its dialog over the bottom.
final class CatalystScreenView: UIView {
    private let backdrop = MUBackdropView()
    private let page = CatalystColumn()
    private let shade = UIView()
    private let card = CatalystColumn()
    private let covered: Bool
    private let cover: Bool

    init(screen: MatchScreen, dark: Bool, theme: MUTheme, background: UIColor?) {
        covered = screen.sheet != nil || screen.dialog != nil
        cover = screen.dialog == nil && screen.sheet?.cover == true
        super.init(frame: .zero)
        backgroundColor = background ?? (dark ? UIColor(red: 0.04, green: 0.05, blue: 0.05, alpha: 1) : UIColor(red: 0.96, green: 0.96, blue: 0.97, alpha: 1))
        MU.tint = MU.color(screen.tint) ?? theme.tint ?? .systemBlue
        let vectors = screen.vecs ?? [:]
        func fragment(_ nodes: [MatchNode], spacing: CGFloat = 14) -> MUFragmentView {
            let f = MUFragmentView(theme: theme)
            f.spacing = spacing
            f.slot = { CatalystSlotView(slot: $0) }
            f.set(nodes, vectors: vectors)
            return f
        }
        if let bg = screen.bg {
            backdrop.set(MU.backdrop(bg))
            addSubview(backdrop)
        }
        var rows: [UIView] = []
        // The host's bar (<Screen title onBack>), drawn as the app draws it: a screen checked here
        // without it would look like a page with no title and no way back.
        if screen.title != nil || screen.backAction != nil {
            let words = (screen.backAction != nil ? "‹  " : "") + (screen.title.map { MUFormat.string($0) } ?? "")
            rows.append(label(words, size: 20, weight: .bold))
        }
        let nodes = screen.head + (screen.lead.map { [$0] } ?? []) + screen.peek + screen.body
        if !nodes.isEmpty { rows.append(fragment(nodes)) }
        if !screen.foot.isEmpty { rows.append(fragment(screen.foot, spacing: 10)) }
        page.rows = rows
        page.insets = UIEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        addSubview(page)

        guard covered else { return }
        shade.backgroundColor = UIColor.black.withAlphaComponent(0.45)
        addSubview(shade)
        card.backgroundColor = .secondarySystemGroupedBackground
        card.layer.cornerRadius = 24
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        card.insets = UIEdgeInsets(top: 20, left: 16, bottom: 20, right: 16)
        if let dialog = screen.dialog {
            card.rows = [label(MUFormat.string(dialog.title), size: 17, weight: .semibold, center: true)]
                + (dialog.body.map { [label(MUFormat.string($0), size: 13, weight: .regular, center: true)] } ?? [])
                + dialog.actions.map { action in
                    let l = label(action.label.map { MUFormat.string($0) } ?? "", size: 17, weight: action.style == "cancel" ? .semibold : .regular, center: true)
                    l.textColor = action.tone == "red" ? .systemRed : .systemBlue
                    return l
                }
        } else if let sheet = screen.sheet {
            if let bg = MU.color(sheet.bg) { card.backgroundColor = bg }
            if sheet.bleed == true { card.insets = .zero }
            if cover { card.layer.cornerRadius = 0 }
            card.rows = (sheet.title.map { [label(MUFormat.string($0), size: 17, weight: .semibold, center: true)] } ?? [])
                + [fragment(sheet.body)] + (sheet.foot.isEmpty ? [] : [fragment(sheet.foot, spacing: 10)])
        }
        addSubview(card)
    }
    required init?(coder: NSCoder) { fatalError("CatalystScreenView is created in code") }

    func height(forWidth width: CGFloat) -> CGFloat {
        max(page.height(forWidth: width), cover ? card.height(forWidth: width) : covered ? card.height(forWidth: width - 16) + 60 : 0)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        backdrop.frame = bounds
        page.frame = bounds
        guard covered else { return }
        shade.frame = bounds
        if cover { card.frame = bounds; return }
        let h = card.height(forWidth: bounds.width - 16)
        card.frame = CGRect(x: 8, y: bounds.height - h - 8, width: bounds.width - 16, height: h)
    }
}

@MainActor final class CatalystRenderer {
    let dir: URL
    var window: UIWindow
    var lastSeq = -1
    var lastUse = Date()
    /// the request file read last: every request is a new file, so an unchanged one is not read (and decoded) again
    var lastFile = ""

    init(dir: URL, window: UIWindow) {
        self.dir = dir
        self.window = window
    }

    func poll() {
        let req = dir.appendingPathComponent("req.json")
        var info = stat()
        guard stat(req.path, &info) == 0 else { return }
        let file = "\(info.st_ino) \(info.st_mtimespec.tv_sec) \(info.st_mtimespec.tv_nsec)"
        guard file != lastFile else {
            if Date().timeIntervalSince(lastUse) > 7200 { exit(0) }
            return
        }
        guard let data = try? Data(contentsOf: req) else { return }
        lastFile = file
        let r: CatalystRequest
        do {
            r = try JSONDecoder().decode(CatalystRequest.self, from: data)
        } catch {
            if let seq = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["seq"] as? Int, seq != lastSeq {
                lastSeq = seq
                writeDone(seq: seq, files: [], ms: 0, error: "decode: \(error)")
            }
            return
        }
        guard r.seq != lastSeq else { return }
        lastSeq = r.seq
        lastUse = Date()
        Task { await render(r) }
    }

    private let encoding = DispatchQueue(label: "match.png", attributes: .concurrent)
    private let encoded = DispatchGroup()

    /// A screen that fixes its scheme is drawn in it, as the app and the web renderer do.
    private func dark(_ item: CatalystRequest.Item, _ r: CatalystRequest) -> Bool {
        item.screen.scheme == "dark" || (item.screen.scheme != "light" && (r.dark ?? true))
    }

    func render(_ r: CatalystRequest) async {
        let t0 = Date()
        let out = dir.appendingPathComponent("out")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let width = CGFloat(r.width ?? 390)
        let minH = r.minHeight.map { CGFloat($0) }
        window.traitOverrides.layoutDirection = r.rtl == true ? .rightToLeft : .leftToRight
        window.traitOverrides.preferredContentSizeCategory = r.big == true ? .accessibilityLarge : .large
        let light = look(r, dark: false), night = look(r, dark: true)
        install(strings: r.strings ?? [:], locale: r.locale ?? "en")

        let safe = r.items.enumerated().map { i, item in
            "\(r.seq)-\(i)-" + String(item.name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }) + ".png"
        }
        // A group is laid out in the window together and committed once; its pictures are then read one by one, and
        // encoded off the main thread. Screens of one scheme only: the window has one.
        var next = 0
        var issues: [String: [String]] = [:]
        while next < r.items.count {
            let isDark = dark(r.items[next], r)
            var end = next, tall: CGFloat = 0
            var hosts: [CatalystScreenView] = []
            let style: UIUserInterfaceStyle = isDark ? .dark : .light
            window.overrideUserInterfaceStyle = style
            while end < r.items.count, end - next < 24, tall < 16000, dark(r.items[end], r) == isDark {
                CatalystAudit.start()
                let host = CatalystScreenView(screen: r.items[end].screen, dark: isDark, theme: isDark ? night : light,
                                              background: UIColor(css: (isDark ? r.theme?.dark : r.theme?.light)?["bg"] ?? r.bundleTheme?[isDark ? "dark" : "light"]?["background"]))
                host.overrideUserInterfaceStyle = style
                host.semanticContentAttribute = r.rtl == true ? .forceRightToLeft : .unspecified
                window.rootViewController?.view.addSubview(host)
                // In the window first: fonts, colours and text size come from its traits.
                let height = min(max(host.height(forWidth: width), minH ?? 0, 120), 8000)
                host.frame = CGRect(x: 0, y: 0, width: width, height: height)
                host.layoutIfNeeded()
                var found = CatalystAudit.issues(host)
                if r.keyboardAudit == true || r.overlapAudit == true {
                    found += CatalystAudit.layoutIssues(r.items[end].screen, window: window, width: width, theme: isDark ? night : light,
                                                         keyboardAudit: r.keyboardAudit == true, overlapAudit: r.overlapAudit == true)
                }
                if !found.isEmpty { issues[safe[end]] = found }
                hosts.append(host)
                tall += height
                end += 1
            }
            CATransaction.flush()
            let fmt = UIGraphicsImageRendererFormat()
            fmt.scale = 2
            fmt.opaque = true
            for (i, host) in hosts.enumerated() {
                let bounds = host.bounds
                let img = UIGraphicsImageRenderer(size: bounds.size, format: fmt).image { _ in
                    host.drawHierarchy(in: bounds, afterScreenUpdates: i == 0)
                }
                let file = out.appendingPathComponent(safe[next + i])
                encoding.async(group: encoded) { try? img.pngData()?.write(to: file) }
            }
            hosts.forEach { $0.removeFromSuperview() }
            next = end
            await Task.yield()
        }
        await withCheckedContinuation { done in encoded.notify(queue: .main) { done.resume() } }
        let files = safe
        writeDone(seq: r.seq, files: files, ms: Int(Date().timeIntervalSince(t0) * 1000), error: nil, issues: issues)
    }

    /// The theme for one scheme: the app's, sent as data and put together as an app's own bridge does; else the engine's.
    private func look(_ r: CatalystRequest, dark: Bool) -> MUTheme {
        MU.invalidateMetrics()
        let theme = r.bundleTheme.flatMap(MUTheme.bundle) ?? MUTheme()
        let big = r.big == true
        theme.scalesText = big
        if let t = r.theme {
            let colors = (dark ? t.dark : t.light).compactMapValues { UIColor(css: $0) }
            let white = UIColor.white, inverse = colors["inverse-ink"] ?? .white
            theme.tones = colors.merging(["primary": colors["ink"], "secondary": colors["dim"], "accent": colors["green"], "greenInk": colors["green-ink"]]
                .compactMapValues { $0 }) { a, _ in a }
            if let text = colors["orange-text"] { theme.tones["orange"] = text }
            for (name, ink) in ["green": colors["green-ink"] ?? white, "red": white, "orange": white, "amber": inverse, "blue": inverse, "ink": inverse, "violet": inverse, "slate": inverse] {
                if let fill = colors[name] { theme.fills[name] = (fill, ink) }
            }
            if let green = theme.fills["green"] { theme.fills[""] = green }
            theme.tint = colors["green"]
            theme.applyStandardLooks()
            let weights: [Int: UIFont.Weight] = [400: .regular, 500: .medium, 600: .semibold, 700: .bold, 800: .heavy]
            for (name, s) in t.text {
                var style = MUTextStyle(size: s.size, weight: weights[s.weight] ?? .regular, mono: s.digits ?? false, caps: s.caps ?? false, color: s.color.flatMap { colors[$0] })
                style.monospaced = s.mono ?? false
                theme.textStyles[name] = style
            }
        } else if big {
            // Catalyst answers its preferred fonts unscaled; a theme's styles go through the engine's measured curves.
            let usual = UITraitCollection(preferredContentSizeCategory: .large)
            for name in ["display", "hero", "title", "lead", "sub", "label", "caption", "detail", "value", "mono", "button", "eyebrow", "badge", "body"] {
                let token = MU.token(name)
                let size = UIFont.preferredFont(forTextStyle: token.textStyle, compatibleWith: usual).pointSize
                theme.textStyles[name] = MUTextStyle(size: size, weight: token.weight, mono: token.mono)
            }
        }
        let icons = r.theme?.icons ?? [:]
        let art = r.theme?.art ?? [:]
        var drawn: [String: UIImage] = [:]
        theme.art = { name in
            if let image = drawn[name] { return image }
            guard let vector = art[name] else { return nil }
            return MainActor.assumeIsolated {
                let view = MUVectorView(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
                view.vector = vector
                let fmt = UIGraphicsImageRendererFormat()
                fmt.scale = 6
                let image = UIGraphicsImageRenderer(size: view.bounds.size, format: fmt).image { _ in view.draw(view.bounds) }
                drawn[name] = image
                return image
            }
        }
        theme.icon = { name in
            let symbol = icons[name] ?? MatchIconMap.table[name] ?? name
            if symbol.hasPrefix(MU.ownPrefix) ? art[String(symbol.dropFirst(MU.ownPrefix.count))] == nil : UIImage(systemName: symbol) == nil { MainActor.assumeIsolated { _ = CatalystAudit.missingIcons.insert(name) } }
            return symbol
        }
        return theme
    }

    /// The words: the request's catalog strings in its language; a key without one shows as the key.
    private func install(strings: [String: String], locale: String) {
        let numbers = NumberFormatter()
        numbers.locale = Locale(identifier: locale)
        numbers.numberStyle = .decimal
        MUFormat.install(MULocale(
            tr: { key in
                if let words = strings[key] { return words }
                if !strings.isEmpty { MainActor.assumeIsolated { _ = CatalystAudit.missingKeys.insert(key) } }
                return key
            },
            hasKey: { strings[$0] != nil },
            number: { value, digits in
                numbers.minimumFractionDigits = digits
                numbers.maximumFractionDigits = digits
                return numbers.string(from: value as NSNumber) ?? String(value)
            },
            localeCode: { locale },
            // the wire's unit codes; a project without these words shows the number alone
            unitKey: { unit in
                let keys = ["", "unit.km", "unit.mi", "unit.m", "unit.ft", "unit.kmh", "unit.mph", "unit.per_km", "unit.per_mi", "unit.percent"]
                guard keys.indices.contains(unit), strings[keys[unit]] != nil else { return nil }
                return keys[unit]
            },
            isPercentUnit: { $0 == 9 }
        ))
    }

    func writeDone(seq: Int, files: [String], ms: Int, error: String?, issues: [String: [String]] = [:]) {
        let out = dir.appendingPathComponent("out")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        var obj: [String: Any] = ["seq": seq, "files": files, "ms": ms, "pid": getpid(), "issues": issues]
        if let error { obj["error"] = error }
        if let d = try? JSONSerialization.data(withJSONObject: obj) {
            try? d.write(to: out.appendingPathComponent("done.json"), options: .atomic)
        }
    }
}

final class CatalystSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    var renderer: CatalystRenderer?
    var timer: Timer?

    func scene(_ scene: UIScene, willConnectTo s: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: ws)
        w.rootViewController = UIViewController()
        w.tintAdjustmentMode = .normal
        w.makeKeyAndVisible()
        window = w
        let args = ProcessInfo.processInfo.arguments
        let dir = args.firstIndex(of: "--dir").map { URL(fileURLWithPath: args[$0 + 1]) }
            ?? URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("match-catalyst")
        let r = CatalystRenderer(dir: dir, window: w)
        renderer = r
        try? "\(getpid())".write(to: dir.appendingPathComponent("catalyst.pid"), atomically: true, encoding: .utf8)
        timer = Timer.scheduledTimer(withTimeInterval: 0.04, repeats: true) { _ in
            MainActor.assumeIsolated { r.poll() }
        }
    }
}

final class CatalystAppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: s.role)
        c.delegateClass = CatalystSceneDelegate.self
        return c
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(CatalystAppDelegate.self))
