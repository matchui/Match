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
    /// Large text (accessibility2), as the web renderer's `--big`.
    let big: Bool?
    let locale: String?
    /// Catalog key → words in `locale`.
    let strings: [String: String]?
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
final class CatalystSlotView: UIView {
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

    init(screen: MatchScreen, dark: Bool) {
        covered = screen.sheet != nil || screen.dialog != nil
        super.init(frame: .zero)
        backgroundColor = dark ? UIColor(red: 0.04, green: 0.05, blue: 0.05, alpha: 1) : UIColor(red: 0.96, green: 0.96, blue: 0.97, alpha: 1)
        MU.tint = MU.color(screen.tint) ?? .systemBlue
        let vectors = screen.vecs ?? [:]
        func fragment(_ nodes: [MatchNode], spacing: CGFloat = 14) -> MUFragmentView {
            let f = MUFragmentView()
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
            card.rows = (sheet.title.map { [label(MUFormat.string($0), size: 17, weight: .semibold, center: true)] } ?? [])
                + [fragment(sheet.body)] + (sheet.foot.isEmpty ? [] : [fragment(sheet.foot, spacing: 10)])
        }
        addSubview(card)
    }
    required init?(coder: NSCoder) { fatalError("CatalystScreenView is created in code") }

    func height(forWidth width: CGFloat) -> CGFloat {
        max(page.height(forWidth: width), covered ? card.height(forWidth: width - 16) + 60 : 0)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        backdrop.frame = bounds
        page.frame = bounds
        guard covered else { return }
        shade.frame = bounds
        let h = card.height(forWidth: bounds.width - 16)
        card.frame = CGRect(x: 8, y: bounds.height - h - 8, width: bounds.width - 16, height: h)
    }
}

@MainActor final class CatalystRenderer {
    let dir: URL
    var window: UIWindow
    var lastSeq = -1
    var lastUse = Date()

    init(dir: URL, window: UIWindow) {
        self.dir = dir
        self.window = window
    }

    func poll() {
        let req = dir.appendingPathComponent("req.json")
        guard let data = try? Data(contentsOf: req) else { return }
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
        guard r.seq != lastSeq else {
            if Date().timeIntervalSince(lastUse) > 7200 { exit(0) }
            return
        }
        lastSeq = r.seq
        lastUse = Date()
        Task { await render(r) }
    }

    func render(_ r: CatalystRequest) async {
        let t0 = Date()
        let out = dir.appendingPathComponent("out")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let width = CGFloat(r.width ?? 390)
        let minH = r.minHeight.map { CGFloat($0) }
        window.traitOverrides.preferredContentSizeCategory = r.big == true ? .accessibilityLarge : .large
        setTextSize(big: r.big == true)
        install(strings: r.strings ?? [:], locale: r.locale ?? "en")

        var files: [String] = []
        for item in r.items {
            // A screen that fixes its scheme is drawn in it, as the app and the web renderer do.
            let isDark = item.screen.scheme == "dark" || (item.screen.scheme != "light" && (r.dark ?? true))
            let style: UIUserInterfaceStyle = isDark ? .dark : .light
            window.overrideUserInterfaceStyle = style
            let host = CatalystScreenView(screen: item.screen, dark: isDark)
            host.overrideUserInterfaceStyle = style
            window.rootViewController?.view.addSubview(host)
            // In the window first: fonts, colours and text size come from its traits.
            let targetH = min(max(host.height(forWidth: width), minH ?? 0, 120), 4000)
            host.frame = CGRect(x: 0, y: 0, width: width, height: targetH)
            host.setNeedsLayout()
            host.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(45))

            let fmt = UIGraphicsImageRendererFormat()
            fmt.scale = 2
            fmt.opaque = true
            let bounds = host.bounds
            let img = UIGraphicsImageRenderer(size: bounds.size, format: fmt).image { _ in
                host.drawHierarchy(in: bounds, afterScreenUpdates: true)
            }
            host.removeFromSuperview()

            let safe = item.name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }
            let name = "\(r.seq)-\(files.count)-\(String(safe)).png"
            try? img.pngData()?.write(to: out.appendingPathComponent(name))
            files.append(name)
        }
        writeDone(seq: r.seq, files: files, ms: Int(Date().timeIntervalSince(t0) * 1000), error: nil)
    }

    /// Large text. Catalyst answers its preferred fonts unscaled, so the standard theme is given a style for each of the
    /// engine's text tokens (as apps with scaling text do): those go through the engine's measured curves.
    private func setTextSize(big: Bool) {
        let theme = MUTheme.standard
        theme.scalesText = big
        theme.textStyles = [:]
        MU.invalidateMetrics()
        guard big else { return }
        let usual = UITraitCollection(preferredContentSizeCategory: .large)
        for name in ["display", "hero", "title", "lead", "sub", "label", "caption", "detail", "value", "mono", "button", "eyebrow", "badge", "body"] {
            let token = MU.token(name)
            let size = UIFont.preferredFont(forTextStyle: token.textStyle, compatibleWith: usual).pointSize
            theme.textStyles[name] = MUTextStyle(size: size, weight: token.weight, mono: token.mono)
        }
    }

    /// The words: the request's catalog strings in its language; a key without one shows as the key.
    private func install(strings: [String: String], locale: String) {
        let numbers = NumberFormatter()
        numbers.locale = Locale(identifier: locale)
        numbers.numberStyle = .decimal
        MUFormat.install(MULocale(
            tr: { strings[$0] ?? $0 },
            hasKey: { strings[$0] != nil },
            number: { value, digits in
                numbers.minimumFractionDigits = digits
                numbers.maximumFractionDigits = digits
                return numbers.string(from: value as NSNumber) ?? String(value)
            },
            localeCode: { locale },
            unitKey: { _ in nil }
        ))
    }

    func writeDone(seq: Int, files: [String], ms: Int, error: String?) {
        let out = dir.appendingPathComponent("out")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        var obj: [String: Any] = ["seq": seq, "files": files, "ms": ms, "pid": getpid()]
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
