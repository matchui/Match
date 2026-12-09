import SwiftUI
import UIKit

// The iOS lane of tools/match-dev: the app's real Match renderer (the UIKit
// engine, Packages/MatchUIKit, behind OnlyTrails/MatchUI/MatchUIKitBridge's
// MatchPartsView) and theme files compiled alone into a hidden Mac
// Catalyst app, so a screen draws through SwiftUI + UIKit without building
// the app or booting a simulator. It renders what tools/match-dev asks in
// <dir>/req.json and writes <dir>/out/ios/<seq>-<name>.png plus
// <dir>/out/ios/done.json, then waits for the next request.
//
// Catalyst draws with the iPad idiom at iOS point sizes; fonts, controls,
// Dynamic Type and RTL are the real ones. Slots show their name only.

struct DevRequest: Decodable {
    struct Item: Decodable { let name: String; let screen: MatchScreen }
    let seq: Int
    let items: [Item]
    let lproj: String?
    let dark: Bool?
    let big: Bool?
    let width: Double?
    let colors: String?
    let rtl: Bool?
}

struct DevSlot: View {
    let slot: MatchSlot
    var body: some View {
        Text("slot: \(slot.name)")
            .font(.system(size: 12, design: .monospaced))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .padding(.horizontal, 10)
            .frame(minWidth: 44, minHeight: 44)
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4])).foregroundStyle(.secondary))
    }
}

/// As MatchHostView draws a screen by default: lead, peek, body and foot in one engine fragment.
struct DevScreen: View {
    let screen: MatchScreen
    let engine: MatchEngineScreen?
    let cockpit: Bool
    var body: some View {
        let ctx = MatchContext(onTap: { _, _ in }, slot: { (s: MatchSlot) in DevSlot(slot: s) })
        VStack(alignment: .leading, spacing: OTSpace.lg) {
            MatchPartsView(screen: engine, parts: [.lead, .peek, .body, .foot], context: ctx, spacing: OTSpace.lg)
            if let sh = screen.sheet {
                VStack(alignment: .leading, spacing: OTSpace.lg) {
                    if let title = sh.title { Text(MatchFormat.string(title)).font(.system(size: 20, weight: .bold)) }
                    MatchPartsView(screen: engine, parts: [.sheetBody], context: ctx, spacing: OTSpace.lg)
                    if !sh.foot.isEmpty { MatchPartsView(screen: engine, parts: [.sheetFoot], context: ctx, spacing: 10) }
                }
                .padding(20)
                .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 24))
            }
            if let d = screen.dialog { DevAlert(dialog: d) }
        }
        .padding(16)
        .matchColors(cockpit ? .cockpit : .page)
    }
}

/// The screen's dialog as UIKit draws an alert (MatchHostView presents it with
/// `.alert`, which a snapshot cannot capture): the same words, roles and order,
/// in a 270 pt alert after the content. A cancel choice goes last when stacked
/// and first (left) side by side; destructive is red.
struct DevAlert: View {
    let dialog: MatchDialog
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let ordered = dialog.actions.count > 2
            ? dialog.actions.filter { $0.style != .cancel } + dialog.actions.filter { $0.style == .cancel }
            : dialog.actions.filter { $0.style == .cancel } + dialog.actions.filter { $0.style != .cancel }
        let line = Color.secondary.opacity(0.35)
        let button = { (b: MatchButton) in
            Text(b.label.map(MatchFormat.string) ?? "")
                .font(.system(size: 17, weight: b.style == .cancel ? .semibold : .regular))
                .foregroundStyle(b.tone == .red ? Color.red : Color.accentColor)
                .lineLimit(1)
            .padding(.horizontal, 10)
            .frame(minWidth: 44, minHeight: 44)
        }
        VStack(spacing: 0) {
            VStack(spacing: 4) {
                Text(MatchFormat.string(dialog.title)).font(.system(size: 17, weight: .semibold))
                if let b = dialog.body { Text(MatchFormat.string(b)).font(.system(size: 13)) }
            }
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16).padding(.vertical, 19)
            Rectangle().fill(line).frame(height: 0.5)
            if ordered.count > 2 {
                ForEach(Array(ordered.enumerated()), id: \.offset) { i, b in
                    if i > 0 { Rectangle().fill(line).frame(height: 0.5) }
                    button(b)
                }
            } else {
                HStack(spacing: 0) {
                    ForEach(Array(ordered.enumerated()), id: \.offset) { i, b in
                        if i > 0 { Rectangle().fill(line).frame(width: 0.5) }
                        button(b)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(width: 270)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
        .background(Color.black.opacity(0.32), in: RoundedRectangle(cornerRadius: 14))
    }
}

@MainActor final class Renderer {
    let dir: URL
    var window: UIWindow
    var lastSeq = -1
    var lastUse = Date()

    init(dir: URL, window: UIWindow) { self.dir = dir; self.window = window }

    func poll() {
        let req = dir.appendingPathComponent("req.json")
        guard let data = try? Data(contentsOf: req) else { return }
        let r: DevRequest
        do { r = try JSONDecoder().decode(DevRequest.self, from: data) } catch {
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

    func render(_ r: DevRequest) async {
        let t0 = Date()
        if let code = r.lproj, let lang = AppLanguage(rawValue: code) { Lang.shared.set(lang) }
        let out = dir.appendingPathComponent("out/ios")
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let width = CGFloat(r.width ?? 390)
        let style: UIUserInterfaceStyle = (r.dark ?? false) ? .dark : .light
        window.overrideUserInterfaceStyle = style
        var files: [String] = []
        // The raw JSON of each item's screen, for the engine's own decoder.
        let raw = ((try? JSONSerialization.jsonObject(with: (try? Data(contentsOf: dir.appendingPathComponent("req.json"))) ?? Data())) as? [String: Any])?["items"] as? [[String: Any]] ?? []
        for (i, item) in r.items.enumerated() {
            let cockpit = r.colors == "cockpit"
            let json = i < raw.count ? (try? JSONSerialization.data(withJSONObject: raw[i]["screen"] ?? [:])) : nil
            let engine = json.flatMap { MatchEngineScreen.decode($0) }
            let view = DevScreen(screen: item.screen, engine: engine, cockpit: cockpit)
                .frame(width: width, alignment: .topLeading)
                .background(cockpit ? OTDark.cardBG : OT.appBG)
                .environment(\.dynamicTypeSize, (r.big ?? false) ? .accessibility2 : .large)
                .environment(\.layoutDirection, (r.rtl ?? false) ? .rightToLeft : .leftToRight)
                .environment(\.locale, Locale(identifier: r.lproj ?? "en"))
                .id(UUID())
            // A screen with a title or a back is drawn the way the app hosts it: in a navigation
            // stack, through the app's own MatchScreenChrome, so the bar's glass, its back button
            // and the page behind are the app's (a button in a button or a stray backdrop shows).
            let barred = item.screen.title != nil || item.screen.backAction != nil
            let measure = UIHostingController(rootView: view)
            let contentHeight = measure.sizeThatFits(in: CGSize(width: width, height: 20000)).height
            let root: AnyView = barred
                ? AnyView(NavigationStack {
                    ScrollView { view }
                        .modifier(MatchScreenChrome(chrome: .navigationBar, title: item.screen.title.map(MatchFormat.string),
                                                    backAction: item.screen.backAction, tap: { _ in }))
                        .background(cockpit ? OTDark.cardBG : OT.appBG)
                  }
                  .frame(width: width, height: ceil(contentHeight) + 64))
                : AnyView(view)
            let host = UIHostingController(rootView: root)
            host.overrideUserInterfaceStyle = style
            host.view.backgroundColor = .clear
            host.safeAreaRegions = barred ? .all : []
            let size = host.sizeThatFits(in: CGSize(width: width, height: 20000))
            host.view.frame = CGRect(origin: .zero, size: CGSize(width: width, height: ceil(size.height)))
            window.rootViewController?.view.addSubview(host.view)
            host.view.setNeedsLayout(); host.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(120))
            host.view.setNeedsLayout(); host.view.layoutIfNeeded()
            let fitted = host.sizeThatFits(in: CGSize(width: width, height: 20000))
            if abs(fitted.height - host.view.bounds.height) > 0.5 { host.view.frame.size.height = ceil(fitted.height); host.view.layoutIfNeeded(); try? await Task.sleep(for: .milliseconds(40)) }
            let fmt = UIGraphicsImageRendererFormat(); fmt.scale = 2; fmt.opaque = true
            let bounds = host.view.bounds
            let img = UIGraphicsImageRenderer(size: bounds.size, format: fmt).image { _ in
                host.view.drawHierarchy(in: bounds, afterScreenUpdates: true)
            }
            host.view.removeFromSuperview()
            let safe = item.name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }
            let name = "\(r.seq)-\(String(safe)).png"
            try? img.pngData()?.write(to: out.appendingPathComponent(name))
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
