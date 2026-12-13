import MatchUIKit
import UIKit

// The iOS lane of tools/match-dev: the app's real Match renderer (the UIKit
// engine, MatchUIKit, through OnlyTrails/MatchUI/MatchUIKitBridge's
// MatchFragments) and theme files compiled alone into a hidden Mac
// Catalyst app, so a screen draws through UIKit without building
// the app or booting a simulator. It renders what tools/match-dev asks in
// <dir>/req.json and writes <dir>/out/ios/<seq>-<name>.png plus
// <dir>/out/ios/done.json, then waits for the next request.
//
// Catalyst draws with the iPad idiom at iOS point sizes; fonts, controls,
// Dynamic Type and RTL are the real ones. Slots show their name only.

struct DevRequest: Decodable {
    struct Item: Decodable { let name: String; let screen: MatchScreen }
    let seq: Int
    let lanes: [String]?
    let items: [Item]
    let lproj: String?
    let dark: Bool?
    let big: Bool?
    let width: Double?
    let colors: String?
    let rtl: Bool?
}

/// A slot draws its name in a dashed box (the host has none of the app's slot views).
@MainActor func devSlot(_ slot: MatchSlot) -> UIView {
    let label = UILabel()
    label.text = "slot: \(slot.name)"
    label.clipsToBounds = true
    label.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
    label.textColor = .secondaryLabel
    label.textAlignment = .center
    // The renderer assigns the slot frame. Auto Layout would expand a thumbnail to the label's width.
    label.lineBreakMode = .byTruncatingTail
    let dash = CAShapeLayer()
    dash.strokeColor = UIColor.secondaryLabel.cgColor
    dash.fillColor = nil
    dash.lineDashPattern = [4, 4]
    label.layer.addSublayer(dash)
    DispatchQueue.main.async { dash.path = UIBezierPath(roundedRect: label.bounds.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 12).cgPath }
    return label
}

/// Some regions of a screen in one engine fragment, as the app's UIKit hosts draw them.
@MainActor func devFragment(_ engine: MatchEngineScreen?, _ parts: [MatchEnginePart], colors: MatchColors, spacing: CGFloat) -> UIView {
    let f = MatchFragments.make(colors: colors)
    f.spacing = spacing
    f.appSlots { devSlot($0) }
    f.show(engine, parts)
    return f
}

/// As a page draws a screen by default: lead, peek, body and foot, then its sheet and its
/// dialog (an alert as UIKit draws one, since a snapshot cannot capture a presented alert).
@MainActor func devScreen(_ screen: MatchScreen, engine: MatchEngineScreen?, colors: MatchColors) -> UIView {
    let column = UIStackView()
    column.axis = .vertical
    column.alignment = .fill
    column.spacing = OTSpace.lg
    column.isLayoutMarginsRelativeArrangement = true
    // The headless host has its own Mac window insets. Only include the fixture's 16 pt margin.
    column.insetsLayoutMarginsFromSafeArea = false
    column.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
    column.addArrangedSubview(devFragment(engine, [.lead, .peek, .body, .foot], colors: colors, spacing: OTSpace.lg))
    if let sh = screen.sheet {
        let card = UIStackView()
        card.axis = .vertical
        card.spacing = OTSpace.lg
        card.isLayoutMarginsRelativeArrangement = true
        card.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 20, leading: 20, bottom: 20, trailing: 20)
        card.backgroundColor = UIColor.secondaryLabel.withAlphaComponent(0.12)
        card.layer.cornerRadius = 24
        if let title = sh.title {
            let l = UILabel()
            l.text = MatchFormat.string(title)
            l.font = .systemFont(ofSize: 20, weight: .bold)
            l.numberOfLines = 0
            card.addArrangedSubview(l)
        }
        card.addArrangedSubview(devFragment(engine, [.sheetBody], colors: colors, spacing: OTSpace.lg))
        if !sh.foot.isEmpty { card.addArrangedSubview(devFragment(engine, [.sheetFoot], colors: colors, spacing: 10)) }
        column.addArrangedSubview(card)
    }
    if let d = screen.dialog { column.addArrangedSubview(devAlert(d)) }
    return column
}

/// The dialog as a 270 pt alert: the same words, roles and order. A cancel choice goes last
/// when stacked and first (left) side by side; destructive is red.
@MainActor func devAlert(_ dialog: MatchDialog) -> UIView {
    let ordered = dialog.actions.count > 2
        ? dialog.actions.filter { $0.style != .cancel } + dialog.actions.filter { $0.style == .cancel }
        : dialog.actions.filter { $0.style == .cancel } + dialog.actions.filter { $0.style != .cancel }
    func label(_ text: String, size: CGFloat, weight: UIFont.Weight, color: UIColor = .label) -> UILabel {
        let l = UILabel()
        l.text = text
        l.font = .systemFont(ofSize: size, weight: weight)
        l.textColor = color
        l.textAlignment = .center
        l.numberOfLines = 0
        return l
    }
    func line(vertical: Bool) -> UIView {
        let v = UIView()
        v.backgroundColor = UIColor.secondaryLabel.withAlphaComponent(0.35)
        v.translatesAutoresizingMaskIntoConstraints = false
        (vertical ? v.widthAnchor : v.heightAnchor).constraint(equalToConstant: 0.5).isActive = true
        return v
    }
    let alert = UIStackView()
    alert.axis = .vertical
    let words = UIStackView()
    words.axis = .vertical
    words.spacing = 4
    words.isLayoutMarginsRelativeArrangement = true
    words.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 19, leading: 16, bottom: 19, trailing: 16)
    words.addArrangedSubview(label(MatchFormat.string(dialog.title), size: 17, weight: .semibold))
    if let b = dialog.body { words.addArrangedSubview(label(MatchFormat.string(b), size: 13, weight: .regular)) }
    alert.addArrangedSubview(words)
    alert.addArrangedSubview(line(vertical: false))
    let buttons = UIStackView()
    buttons.axis = ordered.count > 2 ? .vertical : .horizontal
    buttons.distribution = ordered.count > 2 ? .fill : .fillProportionally
    for (i, b) in ordered.enumerated() {
        if i > 0 { buttons.addArrangedSubview(line(vertical: buttons.axis == .horizontal)) }
        let l = label(b.label.map(MatchFormat.string) ?? "", size: 17, weight: b.style == .cancel ? .semibold : .regular,
                      color: b.tone == .red ? .systemRed : .tintColor)
        l.numberOfLines = 1
        l.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        buttons.addArrangedSubview(l)
    }
    if buttons.axis == .horizontal, let first = buttons.arrangedSubviews.first {
        for v in buttons.arrangedSubviews where v is UILabel && v !== first { v.widthAnchor.constraint(equalTo: first.widthAnchor).isActive = true }
    }
    alert.addArrangedSubview(buttons)
    alert.backgroundColor = .secondarySystemBackground
    alert.layer.cornerRadius = 14
    alert.clipsToBounds = true
    alert.translatesAutoresizingMaskIntoConstraints = false
    alert.widthAnchor.constraint(equalToConstant: 270).isActive = true
    let scrim = UIView()
    scrim.backgroundColor = UIColor.black.withAlphaComponent(0.32)
    scrim.layer.cornerRadius = 14
    scrim.addSubview(alert)
    NSLayoutConstraint.activate([
        alert.centerXAnchor.constraint(equalTo: scrim.centerXAnchor),
        alert.topAnchor.constraint(equalTo: scrim.topAnchor, constant: 28),
        alert.bottomAnchor.constraint(equalTo: scrim.bottomAnchor, constant: -28),
    ])
    return scrim
}

@MainActor final class Renderer {
    let dir: URL
    var window: UIWindow
    var lastSeq = -1
    var lastRequestFile: UInt64?
    var lastUse = Date()

    init(dir: URL, window: UIWindow) { self.dir = dir; self.window = window }

    func poll() {
        let req = dir.appendingPathComponent("req.json")
        if Date().timeIntervalSince(lastUse) > 7200 { exit(0) }
        // match-dev atomically replaces this file. Avoid decoding a full screen batch at 20 Hz.
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: req.path),
              let inode = attrs[.systemFileNumber] as? NSNumber,
              inode.uint64Value != lastRequestFile,
              let data = try? Data(contentsOf: req) else { return }
        lastRequestFile = inode.uint64Value
        let r: DevRequest
        do { r = try JSONDecoder().decode(DevRequest.self, from: data) } catch {
            if let seq = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["seq"] as? Int, seq != lastSeq {
                lastSeq = seq
                writeDone(seq: seq, files: [], ms: 0, error: "decode: \(error)")
            }
            return
        }
        guard r.seq != lastSeq, r.lanes?.contains("ios") != false else { return }
        lastSeq = r.seq
        lastUse = Date()
        Task { await render(r) }
    }

    func render(_ r: DevRequest) async {
        let t0 = Date()
        if let code = r.lproj, let lang = AppLanguage(rawValue: code) { Lang.shared.set(lang) }
        let out = dir.appendingPathComponent("out/ios")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let width = CGFloat(r.width ?? 390)
        let style: UIUserInterfaceStyle = (r.dark ?? false) ? .dark : .light
        window.overrideUserInterfaceStyle = style
        window.traitOverrides.preferredContentSizeCategory = (r.big ?? false) ? .accessibilityLarge : .large
        var files: [String] = []
        // The raw JSON of each item's screen, for the engine's own decoder.
        let raw = ((try? JSONSerialization.jsonObject(with: (try? Data(contentsOf: dir.appendingPathComponent("req.json"))) ?? Data())) as? [String: Any])?["items"] as? [[String: Any]] ?? []
        for (i, item) in r.items.enumerated() {
            let cockpit = r.colors == "cockpit"
            let json = i < raw.count ? (try? JSONSerialization.data(withJSONObject: raw[i]["screen"] ?? [:])) : nil
            let engine = json.flatMap { MatchEngineScreen.decode($0) }
            let colors: MatchColors = cockpit ? .cockpit : .page
            let page = UIViewController()
            page.view.backgroundColor = cockpit ? NavInk.cardBG : OTColor.appBG
            let content = devScreen(item.screen, engine: engine, colors: colors)
            content.translatesAutoresizingMaskIntoConstraints = false
            page.view.addSubview(content)
            // A screen with a title or a back is drawn the way the app hosts it: under a navigation
            // bar with the title, and the screen's back in place of the system's.
            let barred = item.screen.title != nil || item.screen.backAction != nil
            let host: UIViewController
            if barred {
                let nav = UINavigationController(rootViewController: page)
                page.navigationItem.title = item.screen.title.map(MatchFormat.string)
                page.navigationItem.largeTitleDisplayMode = .never
                if item.screen.backAction != nil {
                    page.navigationItem.leftBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), style: .plain, target: nil, action: nil)
                }
                host = nav
            } else {
                host = page
            }
            NSLayoutConstraint.activate([
                content.leadingAnchor.constraint(equalTo: page.view.leadingAnchor),
                content.trailingAnchor.constraint(equalTo: page.view.trailingAnchor),
                content.topAnchor.constraint(equalTo: barred ? page.view.safeAreaLayoutGuide.topAnchor : page.view.topAnchor),
            ])
            host.overrideUserInterfaceStyle = style
            host.view.semanticContentAttribute = (r.rtl ?? false) ? .forceRightToLeft : .forceLeftToRight
            host.traitOverrides.preferredContentSizeCategory = (r.big ?? false) ? .accessibilityLarge : .large
            window.rootViewController?.addChild(host)
            window.rootViewController?.view.addSubview(host.view)
            func fit() {
                let h = content.systemLayoutSizeFitting(CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                                                        withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
                host.view.frame = CGRect(x: 0, y: 0, width: width, height: ceil(h) + (barred ? 64 : 0))
                host.view.setNeedsLayout(); host.view.layoutIfNeeded()
            }
            fit()
            try? await Task.sleep(for: .milliseconds(120))
            fit()
            let fmt = UIGraphicsImageRendererFormat(); fmt.scale = 2; fmt.opaque = true
            let bounds = host.view.bounds
            let img = UIGraphicsImageRenderer(size: bounds.size, format: fmt).image { _ in
                host.view.drawHierarchy(in: bounds, afterScreenUpdates: true)
            }
            host.view.removeFromSuperview()
            host.removeFromParent()
            let safe = item.name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }
            let name = "\(r.seq)-\(String(safe)).png"
            do {
                guard let data = img.pngData() else { throw CocoaError(.fileWriteUnknown) }
                try data.write(to: out.appendingPathComponent(name))
            } catch {
                writeDone(seq: r.seq, files: files, ms: 0, error: "Writing \(name): \(error.localizedDescription)")
                return
            }
            files.append(name)
        }
        writeDone(seq: r.seq, files: files, ms: Int(Date().timeIntervalSince(t0) * 1000), error: nil)
    }

    func writeDone(seq: Int, files: [String], ms: Int, error: String?) {
        let out = dir.appendingPathComponent("out/ios")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        var o: [String: Any] = ["seq": seq, "files": files, "ms": ms, "pid": getpid()]
        if let error { o["error"] = error }
        if let d = try? JSONSerialization.data(withJSONObject: o) {
            try? d.write(to: out.appendingPathComponent("done.json"), options: .atomic)
        }
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    var renderer: Renderer?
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
            ?? URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("match-dev")
        let r = Renderer(dir: dir, window: w)
        renderer = r
        try? "\(getpid())".write(to: dir.appendingPathComponent("ios.pid"), atomically: true, encoding: .utf8)
        timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in MainActor.assumeIsolated { r.poll() } }
    }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: s.role)
        c.delegateClass = SceneDelegate.self
        return c
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
