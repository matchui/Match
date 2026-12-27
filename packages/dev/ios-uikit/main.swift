import UIKit
#if MATCH_WITH_SWIFTUI
import SwiftUI
#endif

// Dev harness: renders fixture cases of a Match bundle in a real app window (Mac Catalyst) and saves a
// screenshot per case. Built twice from this file: the SwiftUI-free MatchUIKit host, and (MATCH_WITH_SWIFTUI)
// the SwiftUI MatchAppHost as the visual reference.

#if !MATCH_WITH_SWIFTUI
// Catalyst lacks the iPhone edge gesture. Drive an interactive UIKit pop with
// a deterministic slide and forward both lifecycle callbacks to the real host.
@MainActor final class SwipeProbe: NSObject, UINavigationControllerDelegate, UIViewControllerAnimatedTransitioning {
    let driver = UIPercentDrivenInteractiveTransition()
    let host: MUAppHostController
    init(_ host: MUAppHostController) { self.host = host }
    func navigationController(_ nav: UINavigationController, willShow vc: UIViewController, animated: Bool) {
        host.navigationController(nav, willShow: vc, animated: animated)
    }
    func navigationController(_ nav: UINavigationController, didShow vc: UIViewController, animated: Bool) {
        host.navigationController(nav, didShow: vc, animated: animated)
    }
    func navigationController(_ nav: UINavigationController, animationControllerFor op: UINavigationController.Operation,
                              from: UIViewController, to: UIViewController) -> UIViewControllerAnimatedTransitioning? { self }
    func navigationController(_ nav: UINavigationController, interactionControllerFor animator: UIViewControllerAnimatedTransitioning) -> UIViewControllerInteractiveTransitioning? { driver }
    func transitionDuration(using context: UIViewControllerContextTransitioning?) -> TimeInterval { 0.4 }
    func animateTransition(using context: UIViewControllerContextTransitioning) {
        let from = context.view(forKey: .from)!, to = context.view(forKey: .to)!
        let initial = from.frame
        to.frame = context.finalFrame(for: context.viewController(forKey: .to)!)
        context.containerView.insertSubview(to, belowSubview: from)
        UIView.animate(withDuration: transitionDuration(using: context), delay: 0, options: .curveLinear) {
            from.frame = initial.offsetBy(dx: initial.width, dy: 0)
        } completion: { _ in
            let done = !context.transitionWasCancelled
            if !done { to.removeFromSuperview() }
            context.completeTransition(done)
            from.frame = initial
        }
    }
}
#endif

struct HarnessCase: Decodable {
    let name: String
    let facts: String
    let taps: [[String]]?
    let events: [String]?
    let clock: Double?
    let drive: Bool?
    let scrollY: Double?
    let wait: Double?
    let fast: Bool?
    let swipe: Bool?
    let expect: [String]?
    let expectFits: [String]?
    let expectCentered: [String]?
    let expectPages: [String]?
    let expectSheet: String?
    let expectNoSheet: Bool?
}

struct HarnessSpec: Decodable {
    let find: String?
    let bundle: String
    let out: String
    let width: Double
    let height: Double
    let phoneInsets: Bool?
    let cases: [HarnessCase]
}

@MainActor final class Harness {
    static let shared = Harness()
    var window: UIWindow!
    var spec: HarnessSpec!
    var report: [[String: Any]] = []
    var log: [String] = []

    func start(_ w: UIWindow) {
        // Catalyst may connect multiple scenes. Only the first owns the report.
        guard window == nil else { return }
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

    // Match the geometry sent to useViewport by MatchCanvas. Desktop windows
    // already have a title bar, so add only the missing portion of each inset.
    private func applyPhoneInsets(_ vc: UIViewController) {
        guard spec.phoneInsets == true else { return }
        let safe = vc.view.safeAreaInsets
        vc.additionalSafeAreaInsets = UIEdgeInsets(top: max(0, 59 - safe.top), left: 0,
            bottom: max(0, 34 - safe.bottom), right: 0)
        vc.view.setNeedsLayout()
        vc.view.layoutIfNeeded()
    }

    func run() async {
        await pause(0.5)
        for c in spec.cases {
            for k in UserDefaults.standard.dictionaryRepresentation().keys where k.hasPrefix("match.") { UserDefaults.standard.removeObject(forKey: k) }
            log = []
            let t0 = CFAbsoluteTimeGetCurrent()
            let (root, tap) = makeHost(c)
            // A desktop window manager can ignore the requested mobile aspect ratio.
            let container = UIViewController()
            window.rootViewController = container
            container.addChild(root)
            root.view.frame = CGRect(x: 0, y: 0, width: spec.width, height: spec.height)
            container.view.addSubview(root.view)
            root.didMove(toParent: container)
            window.layoutIfNeeded()
            applyPhoneInsets(root)
            CATransaction.flush()
            let first = (CFAbsoluteTimeGetCurrent() - t0) * 1000
            // Synchronous model actions in deterministic fixtures can settle together.
            // Keep normal delays for native controls and presentation transitions.
            let fast = c.fast == true && c.drive != true
            if !fast { await pause(c.wait ?? 0.7) }
            var errors = [String]()
            var tapCount = 0
            for (index, t) in (c.taps ?? []).enumerated() {
                let wasPresenting = root.presentedViewController != nil
                guard let action = t.first, tap(action, t.count > 1 ? t[1] : "") else {
                    errors.append("Unhandled fixture tap #\(index + 1): \(t.first ?? "<missing>")")
                    break
                }
                tapCount += 1
                if !fast {
                    await pause(c.wait ?? 0.9)
                    if wasPresenting || root.presentedViewController != nil {
                        for _ in 0..<24 {
                            guard let p = root.presentedViewController,
                                  p.isBeingPresented || p.isBeingDismissed || p.transitionCoordinator != nil else { break }
                            await pause(0.05)
                        }
                    }
                }
            }
            #if !MATCH_WITH_SWIFTUI
            if let host = root as? MUAppHostController {
                for json in c.events ?? [] { host.model.event(json: json) }
                if let ms = c.clock { host.model.advanceFixtureClock(by: ms) }
                if !fast && (c.events != nil || (c.clock ?? 0) > 0) { await pause(c.wait ?? 0.2) }
            }
            #endif
            if fast {
                window.layoutIfNeeded()
                CATransaction.flush()
                await pause(c.wait ?? 0.18)
            }
            #if !MATCH_WITH_SWIFTUI
            if spec.phoneInsets == true, let p = root.presentedViewController as? MUSheetController, p.sheet.cover == true {
                applyPhoneInsets(p)
                await pause(0.08)
            }
            #endif
            if let y = c.scrollY, let sv = firstScroll(root.view) {
                sv.setContentOffset(CGPoint(x: 0, y: y - sv.adjustedContentInset.top), animated: false)
                await pause(0.4)
            }
            var entry: [String: Any] = ["name": c.name, "firstMs": first]
            #if !MATCH_WITH_SWIFTUI
            entry["tapCount"] = tapCount
            func activeNav(_ vc: UIViewController) -> UINavigationController? {
                if let tab = vc as? UITabBarController, let active = tab.selectedViewController { return activeNav(active) }
                if let nav = vc as? UINavigationController { return nav }
                return vc.children.compactMap { activeNav($0) }.first
            }
            let ids = activeNav(root)?.viewControllers.dropFirst().compactMap { ($0 as? MUScreenController)?.pageId } ?? []
            entry["pages"] = ids
            if let expected = c.expectPages, ids != expected {
                errors.append("Expected pages \(expected), rendered \(ids)")
            }
            if let host = root as? MUAppHostController {
                let screen = host.model.screen
                if screen == nil { errors.append(host.model.errorMessage ?? "Missing runtime screen") }
                let pages = screen?.pages?.map(\.id) ?? []
                if ids != pages { errors.append("Runtime pages \(pages), UIKit pages \(ids)") }
                let presented = root.presentedViewController as? MUSheetController
                let sheet = presented?.sheet.id
                if let sheet { entry["sheet"] = sheet }
                if sheet != screen?.sheet?.id {
                    errors.append("Runtime sheet \(screen?.sheet?.id ?? "<none>"), UIKit sheet \(sheet ?? "<none>")")
                }
                if c.expectNoSheet == true && sheet != nil || c.expectSheet != nil && c.expectSheet != sheet {
                    errors.append("Expected sheet \(c.expectSheet ?? "<none>"), rendered \(sheet ?? "<none>")")
                }
                if let p = presented, p.sheet.cover != true, let sp = p.sheetPresentationController,
                   p.sheet.detents == [.large] && sp.detents.map(\.identifier) != [.large] {
                    errors.append("Expected a large native detent")
                }
            }
            func namedView(_ v: UIView, _ id: String) -> UIView? {
                guard !v.isHidden, v.alpha > 0 else { return nil }
                if v.accessibilityIdentifier == id { return v }
                for child in v.subviews { if let found = namedView(child, id) { return found } }
                return nil
            }
            var centers = [String: Double]()
            for id in c.expectCentered ?? [] {
                guard let v = namedView(root.view, id) else { errors.append("Missing centered view " + id); continue }
                let x = v.convert(v.bounds, to: root.view).midX
                centers[id] = x
                if abs(x - spec.width / 2) > 1 { errors.append("\(id) center \(x) should be \(spec.width / 2)") }
            }
            if let top = activeNav(root)?.topViewController as? MUScreenController, top.spec.centerContent,
               let first = c.expectCentered?.first, let last = c.expectCentered?.last,
               let start = namedView(top.view, first), let end = namedView(top.view, last) {
                let mid = (start.convert(start.bounds, to: top.view).minY + end.convert(end.bounds, to: top.view).maxY) / 2
                let target = top.view.bounds.inset(by: top.view.safeAreaInsets).midY
                entry["verticalCenter"] = mid
                entry["targetCenter"] = target
                if abs(mid - target) > 2 { errors.append("Vertical center \(mid) should be \(target)") }
            }
            entry["centers"] = centers
            entry["layoutErrors"] = errors
            #endif
            if c.drive == true { entry["controls"] = controls(window) }
            if c.drive == true {
                entry["driven"] = drive(root.view)
                await pause(0.6)
            }
            if let want = c.expect {
                let have = labels(root.presentedViewController?.view ?? window)
                entry["missing"] = want.filter { w in !have.contains(w) }
            }
            if let want = c.expectFits {
                entry["unfitted"] = want.filter { !fits(root.presentedViewController?.view ?? window, $0) }
            }
            entry["labels"] = measuredLabels(root.presentedViewController?.view ?? root.view)
            shot(c.name)
            #if !MATCH_WITH_SWIFTUI
            if let p = root.presentedViewController as? MUSheetController, p.sheet.cover != true {
                // Catalyst presents a desktop-sized panel in another window.
                // Also render the same sheet body at the requested phone width.
                let preview = MUSheetController(sheet: p.sheet, ctx: p.ctx, fallbackBg: nil)
                container.addChild(preview)
                // Use the same initial detent as UIKit, even though Catalyst
                // presents a separate desktop window with different dimensions.
                let fraction: Double
                switch p.sheet.detents?.first ?? .medium {
                case .medium: fraction = 0.5
                case .large: fraction = 1
                case .fraction(let value): fraction = min(1, max(0.15, Double(value)))
                }
                let sheetHeight = 34 + (spec.height - 58 - 34) * fraction
                preview.view.frame = CGRect(x: 0, y: spec.height - sheetHeight, width: spec.width, height: sheetHeight)
                // The desktop panel dims a separate window. Recreate the
                // phone backdrop for this composited preview only.
                let dimmer = UIView(frame: container.view.bounds)
                dimmer.backgroundColor = UIColor.black.withAlphaComponent(0.45)
                container.view.addSubview(dimmer)
                preview.view.layer.cornerRadius = p.sheet.cornerRadius.map { CGFloat($0) } ?? 38
                preview.view.layer.cornerCurve = .continuous
                preview.view.clipsToBounds = true
                container.view.addSubview(preview.view)
                preview.didMove(toParent: container)
                preview.view.layoutIfNeeded()
                await pause(0.15)
                entry["labels"] = measuredLabels(preview.view)
                shot(c.name)
                preview.willMove(toParent: nil)
                preview.view.removeFromSuperview()
                preview.removeFromParent()
                dimmer.removeFromSuperview()
            }
            if root.presentedViewController == nil, let expected = c.expectPages, !expected.isEmpty, let nav = activeNav(root),
               let host = root as? MUAppHostController {
                // Exercise UIKit's own pop and require the runtime stack to follow it.
                if c.swipe == true, let from = nav.topViewController as? MUScreenController {
                    let bar = nav.navigationBar
                    let anchor = bar.convert(bar.bounds, to: from.view)
                    let tabs = nav.tabBarController?.tabBar
                    let oldMask = tabs?.mask
                    let oldHeaderMask = bar.mask
                    let original = nav.delegate
                    var frames = [[String: Double]]()
                    for cancel in [true, false] {
                        let probe = SwipeProbe(host)
                        nav.delegate = probe
                        guard nav.popViewController(animated: true) === from else {
                            errors.append("Cannot start interactive pop")
                            break
                        }
                        await pause(0.08)
                        for fraction in [0.25, 0.5, 0.75] {
                            probe.driver.update(fraction)
                            await pause(0.1)
                            let header = from.view.subviews.first { $0.accessibilityIdentifier == "match.swipe.header" } ?? bar
                            let layer = header.layer.presentation() ?? header.layer
                            let page = from.view.layer.presentation() ?? from.view.layer
                            let position = layer.convert(layer.bounds, to: page)
                            let x = page.convert(page.bounds, to: window.layer.presentation() ?? window.layer).minX
                            frames.append(["progress": fraction, "pageX": x, "dx": position.minX - anchor.minX, "dy": position.minY - anchor.minY])
                            if let tabs, tabs.mask === oldMask && !tabs.isHidden && tabs.alpha > 0 {
                                errors.append("Tabs can obscure the outgoing footer at \(fraction)")
                            }
                            if !cancel { shot(c.name + "-swipe-" + String(Int(fraction * 100))) }
                            if abs(x - fraction * anchor.width) > 3 { errors.append("Pop progress mismatch at \(fraction): \(x)") }
                            if abs(position.minX - anchor.minX) > 1 || abs(position.minY - anchor.minY) > 1 {
                                errors.append("Header drift at \(fraction): \(position) vs \(anchor)")
                            }
                        }
                        if cancel { probe.driver.cancel() } else { probe.driver.finish() }
                        await pause(0.65)
                        nav.delegate = original
                        if from.view.subviews.contains(where: { $0.accessibilityIdentifier == "match.swipe.header" }) {
                            errors.append("Transition header left behind")
                        }
                        if bar.mask !== oldHeaderMask || tabs?.mask !== oldMask {
                            errors.append("Navigation controls still masked after swipe")
                        }
                        if cancel {
                            let restored = bar.convert(bar.bounds, to: from.view)
                            if abs(restored.minX - anchor.minX) > 1 || abs(restored.minY - anchor.minY) > 1 {
                                errors.append("Header shifted after cancellation")
                            }
                            entry["afterCancel"] = host.model.screen?.pages?.map(\.id) ?? []
                            if nav.topViewController !== from || nav.isNavigationBarHidden ||
                               host.model.screen?.pages?.map(\.id) != expected {
                                errors.append("Cancelled swipe did not restore the original page")
                                break
                            }
                            shot(c.name + "-cancel")
                        } else {
                            if !nav.isNavigationBarHidden { errors.append("Root navigation bar is visible") }
                            shot(c.name + "-pop")
                        }
                    }
                    nav.delegate = original
                    entry["swipeFrames"] = frames
                    entry["layoutErrors"] = errors
                } else {
                    nav.popViewController(animated: false)
                    await pause(0.08)
                }
                let after = host.model.screen?.pages?.map(\.id) ?? []
                entry["afterPop"] = after
                if after != Array(expected.dropLast()) {
                    errors.append("Native pop left pages \(after)")
                    entry["layoutErrors"] = errors
                }
            }
            #endif
            if let f = spec.find { entry["found"] = find(window, f) }
            if let p = root.presentedViewController {
                var d = String(describing: type(of: p))
                if let a = p as? UIAlertController { d += " style=\(a.preferredStyle == .alert ? "alert" : "actionSheet") title=\(a.title ?? "") message=\(a.message ?? "") actions=\(a.actions.map { $0.title ?? "" })" }
                if let sp = p.sheetPresentationController, p.modalPresentationStyle != .fullScreen { d += " detents=\(sp.detents.count) grabber=\(sp.prefersGrabberVisible)" }
                d += " frame=\(p.view.frame) labels=\(labels(p.view).prefix(8))"
                entry["presented"] = d
                let r = UIGraphicsImageRenderer(bounds: p.view.bounds)
                let img = r.image { _ in p.view.drawHierarchy(in: p.view.bounds, afterScreenUpdates: true) }
                try? img.pngData()?.write(to: URL(fileURLWithPath: spec.out + "/" + c.name + "-presented.png"))
            }
            #if !MATCH_WITH_SWIFTUI
            if c.expectSheet != nil, let host = root as? MUAppHostController,
               let p = host.presentedViewController as? MUSheetController, p.sheet.dismissDisabled != true,
               let pc = p.presentationController {
                // Programmatic dismissal does not issue the swipe callback.
                // Replay that callback explicitly after the native dismissal.
                let delegate = pc.delegate
                p.dismiss(animated: false)
                await pause(0.1)
                delegate?.presentationControllerDidDismiss?(pc)
                await pause(0.12)
                let ids = host.model.screen?.pages?.map(\.id) ?? []
                if host.model.screen?.sheet != nil || host.presentedViewController != nil || ids != (c.expectPages ?? ids) {
                    errors.append("Dismissal did not restore the source stack")
                }
                entry["afterDismiss"] = ids
                entry["layoutErrors"] = errors
            }
            #endif
            entry["actions"] = log
            entry["views"] = count(window)
            report.append(entry)
            if let p = root.presentedViewController { p.dismiss(animated: false); await pause(0.3) }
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
        if let tv = v as? UITextView, !tv.isEditable, (tv.text ?? "").contains(needle) {
            out.append("selectable frame=\(tv.frame) fits=\(tv.sizeThatFits(CGSize(width: 1000, height: 1000)))")
        }
        for s in v.subviews { out += find(s, needle) }
        return out
    }

    // Exact UIKit wrapping check, independent of the renderer's layout estimates.
    func fits(_ v: UIView, _ text: String) -> Bool {
        guard !v.isHidden, v.alpha > 0 else { return false }
        if let label = v as? UILabel, label.text == text, label.bounds.width > 0 {
            let probe = UILabel()
            probe.numberOfLines = 0
            probe.font = label.font
            probe.attributedText = label.attributedText
            let size = probe.sizeThatFits(CGSize(width: label.bounds.width, height: .greatestFiniteMagnitude))
            return size.height <= label.bounds.height + 0.5 && size.width <= label.bounds.width + 0.5
        }
        return v.subviews.contains { fits($0, text) }
    }

    func labels(_ v: UIView) -> [String] {
        var out: [String] = []
        if let l = v as? UILabel, let t = l.text, !t.isEmpty, !l.isHidden { out.append(t) }
        // Match renders selectable text with a read-only UITextView.
        // Editable input is deliberately excluded from expected label checks.
        if let tv = v as? UITextView, !tv.isHidden, !tv.isEditable, let text = tv.text, !text.isEmpty {
            out.append(text)
        }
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

    // Measure the active surface only. Hidden navigation stacks and labels behind a
    // sheet would otherwise mask missing content. Coordinates are in logical points.
    func measuredLabels(_ surface: UIView) -> [[String: Any]] {
        var result = [[String: Any]]()
        let viewport = CGRect(x: 0, y: 0, width: spec.width, height: spec.height)
        func visit(_ view: UIView, clip: CGRect) {
            guard !view.isHidden, view.alpha > 0.01 else { return }
            let rect = view.convert(view.bounds, to: view.window)
            if let label = view as? UILabel, let text = label.text, !text.isEmpty, rect.width > 0 {
                let ink = label.textRect(forBounds: label.bounds, limitedToNumberOfLines: label.numberOfLines)
                let frame = label.convert(ink, to: label.window)
                let lines = max(1, Int((ink.height / max(1, label.font.lineHeight)).rounded()))
                result.append(["text": text, "x": frame.midX, "y": frame.midY, "lines": lines,
                               "visible": clip.insetBy(dx: -1, dy: -1).contains(frame)])
            }
            let next = view.clipsToBounds ? clip.intersection(rect) : clip
            for child in view.subviews { visit(child, clip: next) }
        }
        visit(surface, clip: viewport)
        return result
    }

    func shot(_ name: String) {
        let bounds = CGRect(x: 0, y: 0, width: spec.width, height: spec.height)
        let r = UIGraphicsImageRenderer(bounds: bounds)
        let img = r.image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try? img.pngData()?.write(to: URL(fileURLWithPath: spec.out + "/" + name + ".png"))
    }

    func makeHost(_ c: HarnessCase) -> (UIViewController, (String, String) -> Bool) {
        #if MATCH_WITH_SWIFTUI
        // The SwiftUI host owns its model privately; taps go through a second model is not possible, so the
        // reference build only supports facts (no taps).
        let vc = UIHostingController(rootView: MatchAppHost(bundleName: spec.bundle, initialFactsJson: c.facts))
        return (vc, { _, _ in false })
        #else
        // "probe" is what an app's own native extension looks like: a UIKit view returned for a slot name.
        let host = MUAppHostController(bundleName: spec.bundle, initialFactsJson: c.facts, slot: { [weak self] s in
            guard s.name == "probe" else { return nil }
            let p = HarnessProbe()
            p.update(slot: s)
            p.send = { json in self?.log.append("event(probe)"); self?.currentHost?.model.event(json: json) }
            return p
        })
        if c.clock != nil { host.model.advanceFixtureClock() }
        currentHost = host
        let inner = host.ctx.onTap
        host.ctx.onTap = { [weak self] a, b in self?.log.append(a + "(" + b + ")"); inner(a, b) }
        return (host, { [weak host] a, b in host?.model.dispatchTap(a, b) ?? false })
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
