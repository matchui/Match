import SwiftUI
import UIKit

// Benchmark host: times the SwiftUI Match renderer against the UIKit prototype on the same wire trees.
// Mac Catalyst, release build. Times are main-thread CPU for "set tree -> layout -> CATransaction.flush()".

struct BenchSpec: Decodable {
    struct Item: Decodable { let name: String; let screen: MatchScreen }
    struct Pair: Decodable { let name: String; let a: MatchScreen; let b: MatchScreen }
    struct Switch: Decodable {
        let action, data, part: String
        let tabs, facts: [String]
    }
    struct Input: Decodable {
        let name, bundle, facts, part: String
        let config: [String: String]
        let replay: [[String]]?
    }
    var inputs: [Input]?
    var toggle: Switch?
    let bundle: String
    let out: String
    let iters: Int
    let renderers: [String]
    let fixtures: [Item]
    let stress: [Pair]
    let scroll: MatchScreen?
    /// Path of a JSON array of {name, screen}: every recorded case, each rendered once through the public fragment view.
    var everyCase: String?
    let shots: String?
}

@inline(__always) func nowNs() -> UInt64 { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) }
func ms(_ a: UInt64, _ b: UInt64) -> Double { Double(b - a) / 1_000_000 }

struct Stat: Encodable {
    let n: Int, median: Double, p95: Double, min: Double, mean: Double
    init(_ xs: [Double]) {
        let s = xs.sorted()
        n = s.count
        median = s.isEmpty ? 0 : s[s.count / 2]
        p95 = s.isEmpty ? 0 : s[Swift.min(s.count - 1, Int(Double(s.count) * 0.95))]
        min = s.first ?? 0
        mean = s.isEmpty ? 0 : s.reduce(0, +) / Double(s.count)
    }
}

@MainActor protocol BenchRenderer: AnyObject {
    var view: UIView { get }
    func set(_ screen: MatchScreen)
    var fallbacks: Int { get }
}

struct SwiftUIRoot: View {
    let nodes: [MatchNode]
    let vecs: [String: MatchVector]
    let lazy: Bool
    var body: some View {
        let ctx = MatchRenderContext(onTap: { _, _ in }, vectors: vecs)
        ScrollView(showsIndicators: false) {
            Group {
                if lazy {
                    LazyVStack(alignment: .leading, spacing: 14) { MatchChildren(nodes, ctx: ctx) }
                } else {
                    VStack(alignment: .leading, spacing: 14) { MatchChildren(nodes, ctx: ctx) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .background(Color(.systemBackground))
        .environment(\.colorScheme, .dark)
    }
}

@MainActor final class SwiftUIBench: BenchRenderer {
    let host: UIHostingController<SwiftUIRoot>
    let lazy: Bool
    var view: UIView { host.view }
    var fallbacks: Int { 0 }
    init(lazy: Bool) {
        self.lazy = lazy
        host = UIHostingController(rootView: SwiftUIRoot(nodes: [], vecs: [:], lazy: lazy))
        host.overrideUserInterfaceStyle = .dark
        host.safeAreaRegions = []
    }
    func set(_ screen: MatchScreen) {
        host.rootView = SwiftUIRoot(nodes: screen.peek + screen.body, vecs: screen.vecs ?? [:], lazy: lazy)
    }
}

func layerStats(_ l: CALayer) -> (count: Int, hash: Int) {
    var count = 0
    var h = Hasher()
    func walk(_ l: CALayer) {
        count += 1
        h.combine(Int(l.frame.origin.x * 2)); h.combine(Int(l.frame.origin.y * 2))
        h.combine(Int(l.frame.width * 2)); h.combine(Int(l.frame.height * 2))
        for s in l.sublayers ?? [] { walk(s) }
    }
    walk(l)
    return (count, h.finalize())
}

func viewCount(_ v: UIView) -> Int { 1 + v.subviews.reduce(0) { $0 + viewCount($1) } }

@MainActor final class Bench {
    let spec: BenchSpec
    let container: UIView
    var results: [[String: Any]] = []
    let size = CGSize(width: 390, height: 844)

    init(spec: BenchSpec, container: UIView) { self.spec = spec; self.container = container }

    func make(_ name: String) -> BenchRenderer {
        switch name {
        case "swiftui-lazy": return SwiftUIBench(lazy: true)
        case "swiftui-full": return SwiftUIBench(lazy: false)
        default: return makeExtraRenderer(name)
        }
    }

    func commit(_ v: UIView) {
        v.setNeedsLayout()
        v.layoutIfNeeded()
        CATransaction.flush()
    }

    func spin(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }

    func mount(_ r: BenchRenderer) {
        r.view.frame = CGRect(origin: .zero, size: size)
        container.addSubview(r.view)
    }

    func stat(_ xs: [Double]) -> [String: Any] {
        let s = Stat(xs)
        return ["n": s.n, "median": s.median, "p95": s.p95, "min": s.min, "mean": s.mean]
    }

    func record(_ scenario: String, _ caseName: String, _ renderer: String, _ phases: [String: [Double]], extra: [String: Any] = [:]) {
        var row: [String: Any] = ["scenario": scenario, "case": caseName, "renderer": renderer]
        for (k, v) in phases { row[k] = stat(v) }
        for (k, v) in extra { row[k] = v }
        results.append(row)
        if let data = try? JSONSerialization.data(withJSONObject: ["results": results], options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: spec.out), options: .atomic)
        }
        let med = phases.mapValues { Stat($0).median }
        FileHandle.standardError.write("\(scenario) \(caseName) \(renderer) \(med.sorted { $0.key < $1.key }.map { "\($0.key)=\(String(format: "%.2f", $0.value))" }.joined(separator: " ")) \(extra)\n".data(using: .utf8)!)
    }

    // Cold: brand-new renderer + first layout + commit.
    func cold(_ name: String, _ screen: MatchScreen, _ rn: String, scenario: String, maxIters: Int = .max) {
        var times: [Double] = []
        var syncOK = true
        var layers = 0, views = 0, fallbacks = 0
        for i in 0..<(Swift.min(spec.iters, maxIters) + 3) { autoreleasepool {
            let t0 = nowNs()
            let r = make(rn)
            mount(r)
            r.set(screen)
            commit(r.view)
            let t1 = nowNs()
            if i >= 3 { times.append(ms(t0, t1)) }
            if i == 0 {
                let a = layerStats(r.view.layer)
                spin(0.12)
                commit(r.view)
                let b = layerStats(r.view.layer)
                syncOK = a.hash == b.hash && a.count == b.count
                layers = b.count; views = viewCount(r.view); fallbacks = r.fallbacks
            }
            r.view.removeFromSuperview()
        } }
        spin(0.02)
        record(scenario, name, rn, ["render": times], extra: ["sync": syncOK, "layers": layers, "views": views, "fallbacks": fallbacks])
    }

    // Update: same renderer, alternate between two trees.
    func update(_ name: String, _ a: MatchScreen, _ b: MatchScreen, _ rn: String, scenario: String, maxIters: Int = .max) {
        let r = make(rn)
        mount(r)
        r.set(a); commit(r.view); spin(0.05)
        var times: [Double] = []
        var syncOK = true
        for i in 0..<(Swift.min(spec.iters, maxIters) * 2 + 4) {
            let s = i % 2 == 0 ? b : a
            let t0 = nowNs()
            r.set(s)
            commit(r.view)
            let t1 = nowNs()
            if i >= 4 { times.append(ms(t0, t1)) }
            if i == 0 {
                let x = layerStats(r.view.layer)
                spin(0.12); commit(r.view)
                let y = layerStats(r.view.layer)
                syncOK = x.hash == y.hash && x.count == y.count
            }
        }
        record(scenario, name, rn, ["render": times], extra: ["sync": syncOK])
        r.view.removeFromSuperview()
    }

    /// The first change a freshly mounted screen sees, with the text-size cache emptied: no earlier pass has
    /// measured the new strings, which is what an update with new content costs.
    func firstUpdate(_ name: String, _ a: MatchScreen, _ b: MatchScreen, _ rn: String) {
        var times: [Double] = []
        for i in 0..<14 { autoreleasepool {
            let r = make(rn)
            mount(r)
            let (from, to) = i % 2 == 0 ? (a, b) : (b, a)
            r.set(from); commit(r.view); spin(0.02)
            MU.textCache.removeAll()
            let t0 = nowNs()
            r.set(to)
            commit(r.view)
            let t1 = nowNs()
            if i >= 2 { times.append(ms(t0, t1)) }
            r.view.removeFromSuperview()
        } }
        record("first-update", name, rn, ["render": times])
    }

    // Live: real JS runtime in the loop, phases timed separately.
    func live(_ name: String, _ rn: String, script: String, setup: (MatchJSXRuntime) -> Void, step: (MatchJSXRuntime, Int) -> Void) {
        guard let rt = try? MatchJSXRuntime(script: script) else { return }
        setup(rt)
        guard var cur = rt.screen() else { return }
        let r = make(rn)
        mount(r)
        r.set(cur); commit(r.view); spin(0.05)
        var js: [Double] = [], dec: [Double] = [], ren: [Double] = [], total: [Double] = []
        var changed = 0
        let n = spec.iters * 2 + 4
        for i in 0..<n {
            let t0 = nowNs()
            step(rt, i)
            let t1 = nowNs()
            guard let s = rt.screen() else { continue }
            let t2 = nowNs()
            r.set(s)
            commit(r.view)
            let t3 = nowNs()
            if s != cur { changed += 1 }
            cur = s
            if i >= 4 { js.append(ms(t0, t1)); dec.append(ms(t1, t2)); ren.append(ms(t2, t3)); total.append(ms(t0, t3)) }
        }
        record("live", name, rn, ["js": js, "decode": dec, "render": ren, "total": total], extra: ["changed": "\(changed)/\(n)"])
        r.view.removeFromSuperview()
    }

    func shot(_ r: BenchRenderer, _ path: String) {
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 2
        let img = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            r.view.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true)
        }
        try? img.pngData()?.write(to: URL(fileURLWithPath: path))
    }

    // Drive the actual bundle and update the same mounted UIKit hierarchy in both directions.
    func measureSwitch(_ toggle: BenchSpec.Switch, _ script: String, _ rn: String) {
        let rt = try! MatchJSXRuntime(script: script)
        rt.update(factsJson: toggle.facts[0])
        precondition(rt.setConfig(key: "data", json: toggle.data))
        let r = make(rn)
        mount(r)
        r.set(rt.screen(part: toggle.part)!)
        commit(r.view)
        spin(0.05)
        var samples = Array(repeating: [String: [Double]](), count: 2)
        for i in 0..<(spec.iters + 3) * 2 {
            let j = (i + 1) % 2
            autoreleasepool {
                let start = nowNs()
                precondition(rt.tap(action: toggle.action, arg: toggle.tabs[j]))
                precondition(rt.drainCommandsJson().contains(toggle.tabs[j]))
                rt.update(factsJson: toggle.facts[j])
                let updated = nowNs()
                let screen = rt.screen(part: toggle.part)!
                let decoded = nowNs()
                r.set(screen)
                commit(r.view)
                let end = nowNs()
                if i >= 6 {
                    samples[j]["js", default: []].append(ms(start, updated))
                    samples[j]["decode", default: []].append(ms(updated, decoded))
                    samples[j]["render", default: []].append(ms(decoded, end))
                    samples[j]["total", default: []].append(ms(start, end))
                }
            }
        }
        for j in 0..<2 { record("live", toggle.tabs[j], rn, samples[j], extra: ["changed": spec.iters]) }
        if rn == "uikit", toggle.action == "profile_tab", let scroll = r.view as? UIScrollView {
            precondition(rt.tap(action: toggle.action, arg: "trails"))
            rt.update(factsJson: toggle.facts[1])
            r.set(rt.screen(part: toggle.part)!)
            for _ in 0..<5 {
                precondition(rt.tap(action: "profile_load_more"))
                r.set(rt.screen(part: toggle.part)!)
                commit(scroll)
            }
            func feed(_ view: UIView) -> MUNodeView? {
                if let row = view as? MUNodeView, row.kind == .windowList { return row }
                for child in view.subviews { if let found = feed(child) { return found } }
                return nil
            }
            guard let list = feed(scroll) else { preconditionFailure("missing windowed profile feed") }
            let height = scroll.contentSize.height
            var peak = 0, first: CGFloat?, bottom: CGFloat?
            for i in (0...40).map({ $0 }) + [0] {
                scroll.contentOffset.y = (height - scroll.bounds.height) * CGFloat(i) / 40
                commit(scroll)
                peak = max(peak, list.kids.count)
                if i == 0 {
                    if let first { precondition(first == list.kids.first?.frame.minY) }
                    first = list.kids.first?.frame.minY
                }
                if i == 40 { bottom = list.kids.last?.frame.maxY }
                precondition(scroll.contentSize.height == height)
            }
            precondition(peak > 0 && peak < 40 && (bottom ?? 0) > scroll.bounds.height * 3)
            print("Profile scroll peak mounted rows \(peak), height \(height)")
        }
        r.view.removeFromSuperview()
    }

    // Time a new screen with prepared bindings. Session creation and file IO
    // are excluded so the store can be measured independently.
    func measureInput(_ input: BenchSpec.Input, _ rn: String) {
        let script = try! String(contentsOfFile: input.bundle, encoding: .utf8)
        // CPU consumed by a sequence of facts on a mounted screen. A batch
        // represents one second of input, replayed without idle time.
        if let replay = input.replay {
            let rt = try! MatchJSXRuntime(script: script)
            rt.update(factsJson: input.facts)
            var last = rt.screen(part: input.part)!
            let r = make(rn)
            mount(r)
            r.set(last)
            commit(r.view)
            var cpu = [Double]()
            for (i, batch) in replay.enumerated() {
                let start = clock_gettime_nsec_np(CLOCK_PROCESS_CPUTIME_ID)
                for facts in batch {
                    autoreleasepool {
                        rt.update(factsJson: facts)
                        let next = rt.screen(part: input.part)!
                        if next != last {
                            r.set(next)
                            commit(r.view)
                            last = next
                        }
                    }
                }
                if i >= 3 { cpu.append(ms(start, clock_gettime_nsec_np(CLOCK_PROCESS_CPUTIME_ID))) }
            }
            record("replay", input.name, rn, ["cpu": cpu])
            r.view.removeFromSuperview()
            return
        }
        var samples = [String: [Double]]()
        var views = 0
        for i in 0..<(spec.iters + 3) {
            autoreleasepool {
                let rt = try! MatchJSXRuntime(script: script)
                let r = make(rn)
                mount(r)
                let start = nowNs()
                for key in input.config.keys.sorted() {
                    precondition(rt.setConfig(key: key, json: input.config[key]!), "Rejected \(input.name) \(key)")
                }
                rt.update(factsJson: input.facts)
                let configured = nowNs()
                let screen = rt.screen(part: input.part)!
                let decoded = nowNs()
                r.set(screen)
                commit(r.view)
                let end = nowNs()
                views = viewCount(r.view)
                if i >= 3 {
                    samples["config", default: []].append(ms(start, configured))
                    samples["decode", default: []].append(ms(configured, decoded))
                    samples["render", default: []].append(ms(decoded, end))
                    samples["total", default: []].append(ms(start, end))
                }
                r.view.removeFromSuperview()
            }
        }
        record("input", input.name, rn, samples, extra: ["views": views])
    }

    func run() {
        pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0)
        let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "benchmark")
        defer { ProcessInfo.processInfo.endActivity(activity) }
        let script = (try? String(contentsOfFile: spec.bundle, encoding: .utf8)) ?? ""
        if let inputs = spec.inputs {
            for input in inputs {
                for rn in spec.renderers { measureInput(input, rn) }
            }
            return
        }
        if let toggle = spec.toggle {
            for rn in spec.renderers { measureSwitch(toggle, script, rn) }
            return
        }
        // Process warm-up (fonts, SF Symbols, SwiftUI/UIKit one-time init).
        for rn in spec.renderers {
            for f in spec.fixtures.prefix(3) {
                let r = make(rn); mount(r); r.set(f.screen); commit(r.view); spin(0.05); r.view.removeFromSuperview()
            }
        }
        if let shots = spec.shots {
            try? FileManager.default.createDirectory(atPath: shots, withIntermediateDirectories: true)
            for rn in spec.renderers where rn != "swiftui-lazy" {
                for f in spec.fixtures {
                    let r = make(rn); mount(r); r.set(f.screen); commit(r.view); spin(0.25)
                    shot(r, "\(shots)/\(f.name).\(rn).png")
                    r.view.removeFromSuperview()
                }
            }
        }
        let rns = spec.renderers
        if let screen = spec.scroll, rns.contains("uikit") {
            let r = make("uikit")
            mount(r)
            let scroll = r.view as! UIScrollView
            r.set(screen)
            commit(scroll)
            var samples: [Double] = []
            for step in 1...600 {
                let start = nowNs()
                scroll.contentOffset.y = CGFloat(step <= 300 ? step : 600 - step) * 20
                commit(scroll)
                samples.append(ms(start, nowNs()))
                if step == 300 {
                    let bottom = scroll.subviews.compactMap { ($0 as? MUNodeView)?.frame.maxY }.max() ?? 0
                    precondition(bottom >= scroll.bounds.maxY, "Deferred rows did not fill the viewport")
                }
            }
            record("scroll", "1000 rows down and back", "uikit", ["render": samples])
            scroll.removeFromSuperview()
        }
        // Reuse check: a view tree updated A -> B must end up with the same layer geometry as a fresh render of B.
        for rn in rns where rn == "uikit" {
            var bad: [String] = []
            for i in 0..<spec.fixtures.count {
                let a = spec.fixtures[i], b = spec.fixtures[(i + 1) % spec.fixtures.count]
                let r = make(rn); mount(r); r.set(a.screen); commit(r.view); r.set(b.screen); commit(r.view)
                let f = make(rn); mount(f); f.set(b.screen); commit(f.view)
                let x = layerStats(r.view.layer), y = layerStats(f.view.layer)
                _ = (x, y)
                do {
                    // Compared node by node; UIScrollView's own indicator views (class names starting "_UI") are skipped.
                    var why = ""
                    let own: (CALayer) -> Bool = { l in !(l.delegate.map { "\(type(of: $0))".hasPrefix("_UI") } ?? false) }
                    func diff(_ p: CALayer, _ q: CALayer, _ depth: Int) {
                        if !why.isEmpty { return }
                        // Siblings are matched by geometry, not by order: a reused parent keeps its old subviews
                        // in front of the new ones, which only matters where siblings overlap.
                        let key: (CALayer) -> [CGFloat] = { [$0.frame.minY, $0.frame.minX, $0.frame.width, $0.frame.height, CGFloat(($0.sublayers ?? []).count)] }
                        let visible: (CALayer) -> Bool = { own($0) && !$0.isHidden }
                        let ps = (p.sublayers ?? []).filter(visible).sorted { key($0).lexicographicallyPrecedes(key($1)) }
                        let qs = (q.sublayers ?? []).filter(visible).sorted { key($0).lexicographicallyPrecedes(key($1)) }
                        if p.frame != q.frame || ps.count != qs.count {
                            why = "depth \(depth) \(p.delegate.map { "\(type(of: $0))" } ?? "\(type(of: p))") reused \(p.frame) kids \(ps.count) vs fresh \(q.frame) kids \(qs.count)"
                            return
                        }
                        // Order only shows where siblings overlap: such pairs must stack the same way in both trees.
                        if ps.count <= 120 {
                            let po = (p.sublayers ?? []), qo = (q.sublayers ?? [])
                            for i in 0..<ps.count { for j in (i + 1)..<ps.count where ps[i].frame.insetBy(dx: 0.5, dy: 0.5).intersects(ps[j].frame.insetBy(dx: 0.5, dy: 0.5)) {
                                let pi = po.firstIndex { $0 === ps[i] }!, pj = po.firstIndex { $0 === ps[j] }!
                                let qi = qo.firstIndex { $0 === qs[i] }!, qj = qo.firstIndex { $0 === qs[j] }!
                                if (pi < pj) != (qi < qj), key(ps[i]) != key(ps[j]) { why = "depth \(depth) overlapping siblings stacked differently at \(ps[i].frame) / \(ps[j].frame)"; return }
                            } }
                        }
                        for (u, v) in zip(ps, qs) { diff(u, v, depth + 1) }
                    }
                    diff(r.view.layer, f.view.layer, 0)
                    if !why.isEmpty { bad.append("\(a.name)->\(b.name): \(why)") }
                }
                r.view.removeFromSuperview(); f.view.removeFromSuperview()
            }
            if spec.bundle.isEmpty {
                for i in 0..<spec.fixtures.count {
                    if let why = themeCheck(spec.fixtures[i].screen, other: spec.fixtures[(i + 1) % spec.fixtures.count].screen, in: container) { bad.append("theme \(spec.fixtures[i].name): \(why)") }
                }
            }
            results.append(["scenario": "reuse-check", "case": "all fixture pairs", "renderer": rn, "mismatches": bad])
            FileHandle.standardError.write("reuse-check \(rn) mismatches: \(bad)\n".data(using: .utf8)!)
        }
        if let path = spec.everyCase, let data = FileManager.default.contents(atPath: path),
           let all = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            var failed: [String] = [], rendered = 0, empty = 0
            let v = MUFragmentView()
            v.frame = CGRect(x: 0, y: 0, width: 358, height: 10)
            container.addSubview(v)
            for c in all {
                let name = c["name"] as? String ?? "?"
                guard let obj = c["screen"], let d = try? JSONSerialization.data(withJSONObject: obj),
                      let s = try? JSONDecoder().decode(MatchScreen.self, from: d) else { failed.append(name); continue }
                var nodes = (s.lead.map { [$0] } ?? []) + s.peek + s.body + s.foot
                if let sh = s.sheet { nodes += sh.body }
                v.set(nodes, vectors: s.vecs ?? [:])
                let h = v.height(forWidth: 358)
                v.frame.size.height = h; v.layoutIfNeeded()
                if !h.isFinite || h < 0 { failed.append(name + " (height \(h))") } else if nodes.isEmpty { empty += 1 } else { rendered += 1 }
            }
            v.removeFromSuperview()
            results.append(["scenario": "every-case", "case": "all", "renderer": "uikit", "rendered": rendered, "empty": empty, "failed": failed])
            FileHandle.standardError.write("every-case: \(rendered) rendered, \(empty) empty, failed \(failed)\n".data(using: .utf8)!)
        }
        // Renderers are interleaved per case so each comparison is taken under the same machine conditions.
        for f in spec.fixtures { for rn in rns { cold(f.name, f.screen, rn, scenario: "cold") } }
        for p in spec.stress {
            for rn in rns {
                // Non-lazy SwiftUI needs ~1.5 s per cold render of 1000 rows; skipped to keep the run short.
                if rn == "swiftui-full" && p.name.hasPrefix("1000") { continue }
                cold(p.name, p.a, rn, scenario: "stress-cold", maxIters: 4)
                // Recorded screens are small: more samples, because a->b and b->a cost differently.
                update(p.name, p.a, p.b, rn, scenario: "stress-update", maxIters: spec.bundle.isEmpty ? 60 : 8)
                if spec.bundle.isEmpty { firstUpdate(p.name, p.a, p.b, rn) }
            }
        }
        if spec.fixtures.count >= 2 {
            let a = spec.fixtures.first { $0.name == "overview" } ?? spec.fixtures[0]
            let b = spec.fixtures.first { $0.name == "controls" } ?? spec.fixtures[1]
            let c = spec.fixtures.first { $0.name == "tagalong-list" } ?? spec.fixtures[1]
            for rn in rns { update("overview<->controls", a.screen, b.screen, rn, scenario: "swap") }
            for rn in rns { update("overview<->tagalong-list", a.screen, c.screen, rn, scenario: "swap") }
            for rn in rns { update("overview (identical tree)", a.screen, a.screen, rn, scenario: "swap") }
        }
        if !script.isEmpty {
            let goHome: (MatchJSXRuntime) -> Void = { rt in
                if let s = rt.screen(), let ta = s.tabAction { _ = rt.tap(action: ta, arg: "home") }
            }
            for rn in rns { live("tick (1 text changes)", rn, script: script, setup: goHome) { rt, _ in _ = rt.advance(ms: 1500) } }
            for rn in rns { live("tap skeleton toggle", rn, script: script, setup: goHome) { rt, _ in _ = rt.tap(action: "@btn-skeleton", arg: "") } }
            for rn in rns {
                live("tab switch home<->controls", rn, script: script, setup: goHome) { rt, i in
                    _ = rt.tap(action: "__tab", arg: i % 2 == 0 ? "controls" : "home")
                }
            }
            for rn in rns {
                live("tab switch home<->tagalong", rn, script: script, setup: goHome) { rt, i in
                    _ = rt.tap(action: "__tab", arg: i % 2 == 0 ? "tagalong" : "home")
                }
            }
        }
        let data = try! JSONSerialization.data(withJSONObject: ["results": results], options: [.prettyPrinted, .sortedKeys])
        try! data.write(to: URL(fileURLWithPath: spec.out))
    }
}

final class BenchSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo s: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: ws)
        let vc = UIViewController()
        vc.view.backgroundColor = .black
        w.rootViewController = vc
        w.overrideUserInterfaceStyle = .dark
        w.makeKeyAndVisible()
        window = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            MainActor.assumeIsolated {
                let args = ProcessInfo.processInfo.arguments
                guard let i = args.firstIndex(of: "--spec"), i + 1 < args.count,
                      let data = try? Data(contentsOf: URL(fileURLWithPath: args[i + 1])) else {
                    FileHandle.standardError.write("missing --spec\n".data(using: .utf8)!); exit(2)
                }
                do {
                    let spec = try JSONDecoder().decode(BenchSpec.self, from: data)
                    Bench(spec: spec, container: vc.view).run()
                    exit(0)
                } catch {
                    FileHandle.standardError.write("spec decode: \(error)\n".data(using: .utf8)!); exit(3)
                }
            }
        }
    }
}

final class BenchAppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: s.role)
        c.delegateClass = BenchSceneDelegate.self
        return c
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(BenchAppDelegate.self))
