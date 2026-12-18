import SwiftUI
import UIKit

// Standalone, app-agnostic Mac Catalyst SwiftUI renderer for Match UI's 12 primitives.
// Compiles directly against match/packages/ios/MatchUI/{MatchWire.swift,MatchRenderer.swift}
// so Mac previews and parity tests run the exact same SwiftUI code that ships on iOS.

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
}

struct CatalystSlotPlaceholder: View {
    let slot: MatchSlot
    var body: some View {
        Text("slot: \(slot.name)")
            .font(.system(size: 12, design: .monospaced))
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, minHeight: 44)
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4]))
                    .foregroundStyle(.secondary.opacity(0.6))
            )
    }
}

struct CatalystScreenView: View {
    let screen: MatchScreen
    let dark: Bool
    let minHeight: CGFloat?

    var body: some View {
        let ctx = MatchRenderContext(
            onTap: { _, _ in },
            slot: { s in AnyView(CatalystSlotPlaceholder(slot: s)) },
            vectors: screen.vecs ?? [:]
        )
        let bodyNodes = screen.body
        let footNodes = screen.foot

        VStack(alignment: .leading, spacing: 14) {
            // The host's bar (<Screen title onBack>), drawn as the app draws it: a screen
            // checked here without it would look like a page with no title and no way back.
            if screen.title != nil || screen.backAction != nil {
                HStack(spacing: 10) {
                    if screen.backAction != nil {
                        Image(systemName: "chevron.backward")
                            .font(.system(size: 17, weight: .semibold))
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(Color.secondary.opacity(0.16)))
                    }
                    if let t = screen.title {
                        Text(t.renderedString).font(.system(size: 20, weight: .bold)).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
            }
            ForEach(Array(bodyNodes.enumerated()), id: \.offset) { _, node in
                MatchNodeView(node: node, ctx: ctx)
            }
            if !footNodes.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(footNodes.enumerated()), id: \.offset) { _, node in
                        MatchNodeView(node: node, ctx: ctx)
                    }
                }
                .padding(.top, 8)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .topLeading)
        .background {
            if let bg = screen.bg {
                MatchBackdrop(spec: bg)
            } else {
                dark ? Color(red: 0.04, green: 0.05, blue: 0.05) : Color(red: 0.96, green: 0.96, blue: 0.97)
            }
        }
        .overlay(alignment: .bottom) {
            if let sheet = screen.sheet {
                ZStack(alignment: .bottom) {
                    Color.black.opacity(0.45)
                    VStack(alignment: .leading, spacing: 14) {
                        if let title = sheet.title {
                            Text(title.renderedString)
                                .font(.system(size: 17, weight: .semibold))
                                .frame(maxWidth: .infinity, alignment: .center)
                                .padding(.top, 4)
                        }
                        ForEach(Array(sheet.body.enumerated()), id: \.offset) { _, node in
                            MatchNodeView(node: node, ctx: ctx)
                        }
                        if !sheet.foot.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                ForEach(Array(sheet.foot.enumerated()), id: \.offset) { _, node in
                                    MatchNodeView(node: node, ctx: ctx)
                                }
                            }
                            .padding(.top, 4)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(dark ? Color(red: 0.10, green: 0.11, blue: 0.11) : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .padding(.horizontal, 8)
                    .padding(.bottom, 8)
                }
            }
        }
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
        let isDark = r.dark ?? true
        let style: UIUserInterfaceStyle = isDark ? .dark : .light
        window.overrideUserInterfaceStyle = style

        var files: [String] = []
        for item in r.items {
            let view = CatalystScreenView(screen: item.screen, dark: isDark, minHeight: minH)
                .frame(width: width, alignment: .topLeading)
                .environment(\.colorScheme, isDark ? .dark : .light)
                .id(UUID())
            let host = UIHostingController(rootView: view)
            host.overrideUserInterfaceStyle = style
            host.view.backgroundColor = .clear
            host.safeAreaRegions = []
            let fitted = host.sizeThatFits(in: CGSize(width: width, height: 20000))
            let measuredH = fitted.height >= 19000 ? (minH ?? 844) : min(ceil(fitted.height), 4000)
            let targetH = max(measuredH, minH ?? 0, 120)
            host.view.frame = CGRect(origin: .zero, size: CGSize(width: width, height: targetH))
            window.rootViewController?.view.addSubview(host.view)
            host.view.setNeedsLayout()
            host.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(45))

            let fmt = UIGraphicsImageRendererFormat()
            fmt.scale = 2
            fmt.opaque = true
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
