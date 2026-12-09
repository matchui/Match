import UIKit
#if MATCH_WITH_SWIFTUI
import SwiftUI
#endif

// Dev harness: renders fixture cases of a Match bundle in a real app window (Mac Catalyst) and saves a
// screenshot per case. Built twice from this file: the SwiftUI-free MatchUIKit host, and (MATCH_WITH_SWIFTUI)
// the SwiftUI MatchAppHost as the visual reference.

struct HarnessCase: Decodable {
    let name: String
    let facts: String
    let taps: [[String]]?
    let drive: Bool?
    let scrollY: Double?
    let wait: Double?
    let expect: [String]?
}

struct HarnessSpec: Decodable {
    let find: String?
    let bundle: String
    let out: String
    let width: Double
    let height: Double
    let cases: [HarnessCase]
}

@MainActor final class Harness {
    static let shared = Harness()
    var window: UIWindow!
    var spec: HarnessSpec!
    var report: [[String: Any]] = []
    var log: [String] = []

    func start(_ w: UIWindow) {
        window = w
        guard CommandLine.arguments.count > 1, let data = FileManager.default.contents(atPath: CommandLine.arguments[1]),
              let s = try? JSONDecoder().decode(HarnessSpec.self, from: data) else {
            FileHandle.standardError.write("usage: harness <spec.json>\n".data(using: .utf8)!)
            exit(2)
        }
        spec = s
        if let ws = w.windowScene {
            let size = CGSize(width: s.width, height: s.height)
            ws.sizeRestrictions?.minimumSize = size
            ws.sizeRestrictions?.maximumSize = size
            ws.requestGeometryUpdate(.Mac(systemFrame: CGRect(x: 80, y: 80, width: s.width, height: s.height)))
        }
        Task { await run() }
    }

    func pause(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1_000_000_000)) }

    func run() async {
        await pause(0.5)
        for c in spec.cases {
            for k in UserDefaults.standard.dictionaryRepresentation().keys where k.hasPrefix("match.") { UserDefaults.standard.removeObject(forKey: k) }
            log = []
            let t0 = CFAbsoluteTimeGetCurrent()
            let (root, tap) = makeHost(c)
            window.rootViewController = root
            window.layoutIfNeeded()
            CATransaction.flush()
            let first = (CFAbsoluteTimeGetCurrent() - t0) * 1000
            await pause(c.wait ?? 0.7)
            for t in c.taps ?? [] where t.count >= 1 {
                tap(t[0], t.count > 1 ? t[1] : "")
                await pause(0.9)
            }
            if let y = c.scrollY, let sv = firstScroll(root.view) {
                sv.setContentOffset(CGPoint(x: 0, y: y - sv.adjustedContentInset.top), animated: false)
                await pause(0.4)
            }
            var entry: [String: Any] = ["name": c.name, "firstMs": first]
            if c.drive == true { entry["controls"] = controls(window) }
            if c.drive == true {
                entry["driven"] = drive(root.view)
                await pause(0.6)
            }
            if let want = c.expect {
                let have = labels(window)
                entry["missing"] = want.filter { w in !have.contains(w) }
            }
            shot(c.name)
            if let f = spec.find { entry["found"] = find(window, f) }
            if let p = root.presentedViewController {
                var d = String(describing: type(of: p))
                if let a = p as? UIAlertController { d += " style=\(a.preferredStyle == .alert ? "alert" : "actionSheet") title=\(a.title ?? "") message=\(a.message ?? "") actions=\(a.actions.map { $0.title ?? "" })" }
                if let sp = p.sheetPresentationController, p.modalPresentationStyle != .fullScreen { d += " detents=\(sp.detents.count) grabber=\(sp.prefersGrabberVisible)" }
                d += " frame=\(p.view.frame) labels=\(labels(p.view).prefix(8))"
                entry["presented"] = d
                let r = UIGraphicsImageRenderer(bounds: p.view.bounds)
                let img = r.image { ctx in p.view.layer.render(in: ctx.cgContext) }
                try? img.pngData()?.write(to: URL(fileURLWithPath: spec.out + "/" + c.name + "-presented.png"))
            }
            entry["actions"] = log
            entry["views"] = count(window)
            report.append(entry)
            if let p = window.rootViewController?.presentedViewController { p.dismiss(animated: false); await pause(0.3) }
        }
        let data = try! JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
        try! data.write(to: URL(fileURLWithPath: spec.out + "/report.json"))
        exit(0)
    }

    func controls(_ v: UIView, _ depth: Int = 0) -> [String] {
        var out: [String] = []
        if v is UIControl || v is UITextView { out.append("\(type(of: v)) hidden=\(v.isHidden) win=\(v.window != nil) parent=\(v.superview.map { String(describing: type(of: $0)) } ?? "-")") }
        for s in v.subviews { out += controls(s, depth + 1) }
        return out
    }

    /// Debug aid: frames of every label whose text contains the needle, with its ancestors' sizes.
    func find(_ v: UIView, _ needle: String) -> [String] {
        var out: [String] = []
        if let l = v as? UILabel, (l.text ?? "").contains(needle) {
            var chain: [String] = []
            var p = l.superview
            while let x = p, chain.count < 4 { chain.append("\(type(of: x)) \(x.frame)"); p = x.superview }
            out.append("frame=\(l.frame) lines=\(l.numberOfLines) font=\(l.font.pointSize) fits=\(l.sizeThatFits(CGSize(width: 1000, height: 1000))) in \(chain)")
        }
        for s in v.subviews { out += find(s, needle) }
        return out
    }

    func labels(_ v: UIView) -> [String] {
        var out: [String] = []
        if let l = v as? UILabel, let t = l.text, !t.isEmpty, !l.isHidden { out.append(t) }
        for s in v.subviews { out += labels(s) }
        return out
    }

    func count(_ v: UIView) -> Int { 1 + v.subviews.reduce(0) { $0 + count($1) } }

    func firstScroll(_ v: UIView) -> UIScrollView? {
        if v.isHidden { return nil }
        if let s = v as? UIScrollView, s.window != nil, s.bounds.height > 300 { return s }
        for sub in v.subviews { if let s = firstScroll(sub) { return s } }
        return nil
    }

    /// Operates every native control once, the way a touch would end, and returns what was driven.
    func drive(_ root: UIView) -> [String] {
        var out: [String] = []
        var found: [UIView] = []
        func collect(_ v: UIView) {
            if isExtension(v) || v is UISwitch || v is UISlider || v is UIStepper || v is UISegmentedControl || v is UIDatePicker || v is UITextField || v is UITextView { found.append(v); return }
            for sub in v.subviews { collect(sub) }
        }
        collect(root)
        func walk(_ v: UIView) {
            window.layoutIfNeeded()
            guard !v.isHidden, v.window != nil else { out.append("lost \(type(of: v))"); return }
            switch v {
            case let s as UISwitch where s.isEnabled:
                s.setOn(!s.isOn, animated: false); s.sendActions(for: .valueChanged); out.append("switch")
            case let s as UISlider where s.isEnabled:
                s.value = (s.minimumValue + s.maximumValue) * 0.75; s.sendActions(for: .valueChanged); out.append("slider")
            case let s as UIStepper where s.isEnabled:
                s.value += s.stepValue; s.sendActions(for: .valueChanged); out.append("stepper")
            case let s as UISegmentedControl where s.numberOfSegments > 1:
                s.selectedSegmentIndex = (s.selectedSegmentIndex + 1) % s.numberOfSegments; s.sendActions(for: .valueChanged); out.append("segmented")
            case let d as UIDatePicker:
                d.date = d.date.addingTimeInterval(86400); d.sendActions(for: .valueChanged); out.append("date")
            case let f as UITextField:
                f.text = "typed"; f.sendActions(for: .editingChanged); _ = f.delegate?.textFieldShouldReturn?(f); out.append("field")
            case let t as UITextView where t.isEditable:
                t.text = "typed"; t.delegate?.textViewDidChange?(t); out.append("textview")
            default:
                #if !MATCH_WITH_SWIFTUI
                if let c = v as? MUChartCanvas { c.select(x: c.bounds.width * 0.5); out.append("chart") }
                if let p = v as? HarnessProbe { p.fire(); out.append("slot") }
                #endif
            }
        }
        for v in found { walk(v) }
        return out
    }

    func isExtension(_ v: UIView) -> Bool {
        #if MATCH_WITH_SWIFTUI
        return false
        #else
        return v is HarnessProbe || (v as? MUChartCanvas)?.onSelect != nil
        #endif
    }

    #if !MATCH_WITH_SWIFTUI
    weak var currentHost: MUAppHostController?
    #endif

    func shot(_ name: String) {
        let r = UIGraphicsImageRenderer(bounds: window.bounds)
        let img = r.image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try? img.pngData()?.write(to: URL(fileURLWithPath: spec.out + "/" + name + ".png"))
    }

    func makeHost(_ c: HarnessCase) -> (UIViewController, (String, String) -> Void) {
        #if MATCH_WITH_SWIFTUI
        // The SwiftUI host owns its model privately; taps go through a second model is not possible, so the
        // reference build only supports facts (no taps).
        let vc = UIHostingController(rootView: MatchAppHost(bundleName: spec.bundle, initialFactsJson: c.facts))
        return (vc, { _, _ in })
        #else
        // "probe" is what an app's own native extension looks like: a UIKit view returned for a slot name.
        let host = MUAppHostController(bundleName: spec.bundle, initialFactsJson: c.facts, slot: { [weak self] s in
            guard s.name == "probe" else { return nil }
            let p = HarnessProbe()
            p.update(slot: s)
            p.send = { json in self?.log.append("event(probe)"); self?.currentHost?.model.event(json: json) }
            return p
        })
        currentHost = host
        let inner = host.ctx.onTap
        host.ctx.onTap = { [weak self] a, b in self?.log.append(a + "(" + b + ")"); inner(a, b) }
        return (host, { [weak host] a, b in host?.model.tap(a, b) })
        #endif
    }
}

#if !MATCH_WITH_SWIFTUI
/// A stand-in for an app's native extension: shows the state JSX gives it and sends an event back.
final class HarnessProbe: UIControl, MUSlotUpdating {
    private let label = UILabel()
    private var fired = 0
    var send: (String) -> Void = { _ in }

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.textAlignment = .center
        addSubview(label)
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(slot: MatchSlot) { label.text = "native " + (slot.state ?? "-") }
    func fire() { fired += 1; send("{\"type\":\"probe\",\"value\":\(fired)}") }
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: 56) }
    override func layoutSubviews() { super.layoutSubviews(); label.frame = bounds }
}
#endif

#if MATCH_WITH_SWIFTUI
final class RefSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: ws)
        w.rootViewController = UIViewController()
        w.makeKeyAndVisible()
        window = w
        Harness.shared.start(w)
    }
}

final class RefAppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let cfg = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        cfg.delegateClass = RefSceneDelegate.self
        return cfg
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(RefAppDelegate.self))
#else
MainActor.assumeIsolated { MUApp.didShow = { w, _ in Harness.shared.start(w) } }
MUApp.run { UIViewController() }
#endif
