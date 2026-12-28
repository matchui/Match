import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

@MainActor enum MUContentFactory {
    static func make(_ kind: MUKind, host: MUNodeView) -> MUContent {
        switch kind {
        case .vstack: return MUStackContent(host: host, mode: .v)
        case .windowList: return MUWindowList(host: host)
        case .vlist, .sticky: return MUStackContent(host: host, mode: .list)
        case .zstack: return MUStackContent(host: host, mode: .z)
        case .row: return MURowContent(host: host)
        case .flow: return MUFlowContent(host: host)
        case .grid: return MUGridContent(host: host)
        case .text: return MUTextContent(host: host)
        case .richText: return MURichTextContent(host: host)
        case .icon: return MUIconContent(host: host)
        case .avatar: return MUAvatarContent(host: host)
        case .urlImage: return MUURLImageContent(host: host)
        case .vector: return MUVectorContent(host: host)
        case .button: return MUButtonContent(host: host)
        case .holdButton: return MUHoldButtonContent(host: host)
        case .input: return MUInputContent(host: host)
        case .toggle: return MUToggleContent(host: host)
        case .hlist: return MUHListContent(host: host)
        case .svlist: return MUScrollListContent(host: host)
        case .table: return MUTableContent(host: host)
        case .chart: return MUChartContent(host: host)
        case .canvas: return MUCanvasContent(host: host)
        case .map: return MUMapContent(host: host)
        case .camera: return MUCameraContent(host: host)
        case .slot: return MUSlotContent(host: host)
        case .disclosure: return MUDisclosureContent(host: host)
        case .spacer, .unknown: return MUContent(host: host)
        }
    }
}

extension MUContent {
    func childEnv(expand: Bool = false, inList: Bool = false, inRow: Bool = false) -> MUEnv {
        MUEnv(expand: expand, redacted: host.env.redacted || host.node.redacted == true, inList: inList, inRow: inRow)
    }
    var kids: [MUNodeView] { host.kids }
}

// MARK: - Stack (VStack / ZStack / plain list column)

final class MUStackContent: MUContent {
    enum Mode { case v, z, list }
    let mode: Mode
    private var gap: CGFloat = 0
    private var alignX: CGFloat = 0
    private var zAlign: (CGFloat, CGFloat) = (0, 0.5)
    private var bleed = false

    init(host: MUNodeView, mode: Mode) {
        self.mode = mode
        super.init(host: host)
    }

    override func configure(_ node: MatchNode) {
        var nodes: [MatchNode] = []
        var fill = true
        switch node.kind {
        case .stack(let s):
            nodes = s.children ?? []
            gap = CGFloat(s.gap ?? 0)
            zAlign = MU.boxAlign(s.align)
            alignX = s.align == "center" ? 0.5 : (s.align == "trailing" ? 1 : 0)
            bleed = s.bleed == true
            fill = s.align == nil
        case .list(let l):
            nodes = l.children ?? []
            gap = CGFloat(l.gap ?? 10)
            alignX = 0
            zAlign = (0, 0.5)
        default: break
        }
        host.setKids(nodes, env: childEnv(), layerFill: fill, layerAlign: zAlign)
    }

    override var chrome: MUChromeDefaults {
        var d = MUChromeDefaults()
        d.alignX = zAlign.0; d.alignY = zAlign.1
        d.clip = bleed
        return d
    }

    override var greedyW: Bool {
        if mode == .list { return true }
        return kids.contains { ($0.greedyW && !$0.isSpacer) || (mode == .z && $0.placeAlign != nil) }
    }

    override var greedyH: Bool {
        if mode == .z { return kids.contains { ($0.greedyH && !$0.isSpacer) || $0.placeAlign != nil } }
        return kids.contains { $0.isSpacer || $0.greedyH }
    }

    override func lastLineMiddle() -> CGFloat? { mode == .z ? nil : kids.last?.lastLineMiddle() }

    override func firstBaseline() -> CGFloat? {
        guard mode != .z, let k = kids.first else { return nil }
        return k.firstBaseline(k.measure(MUProposal(nil)))
    }

    // doPlace measures with the final inner bounds immediately before layout.
    // Pass those child sizes through once, without caching across layout passes.
    private var placementSizes: [CGSize] = []

    private func column(_ p: MUProposal) -> (sizes: [CGSize], size: CGSize) {
        var sizes = [CGSize](repeating: .zero, count: kids.count)
        var fixed: CGFloat = 0, mw: CGFloat = 0
        var greedy: [Int] = []
        for (i, k) in kids.enumerated() {
            if k.isSpacer { greedy.append(i); continue }
            if k.greedyH && p.h != nil { greedy.append(i); continue }
            let s = k.measure(MUProposal(p.w, nil))
            sizes[i] = s
            fixed += s.height
            mw = max(mw, s.width)
        }
        let gaps = gap * CGFloat(max(0, kids.count - 1))
        var total = fixed + gaps
        if let h = p.h, !greedy.isEmpty {
            let share = max(0, h - fixed - gaps) / CGFloat(greedy.count)
            for i in greedy {
                if kids[i].isSpacer { sizes[i] = CGSize(width: 0, height: share) } else {
                    var s = kids[i].measure(MUProposal(p.w, share))
                    s.height = share
                    sizes[i] = s
                    mw = max(mw, s.width)
                }
            }
            total = max(total, h)
        }
        if mode == .list, let w = p.w { mw = w }
        return (sizes, CGSize(width: mw, height: total))
    }

    override func measure(_ p: MUProposal) -> CGSize {
        if mode == .z {
            var h: CGFloat = 0, mw: CGFloat = 0
            var placed = false
            for k in kids where !k.isSpacer {
                let s = k.measure(p)
                h = max(h, s.height)
                mw = max(mw, s.width)
                if k.placeAlign != nil { placed = true }
            }
            if placed {
                if let w = p.w { mw = w }
                if let ph = p.h { h = ph }
            }
            return CGSize(width: mw, height: h)
        }
        let result = column(p)
        if p.h != nil { placementSizes = result.sizes }
        return result.size
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        if mode == .z {
            for k in kids {
                let s = k.measure(MUProposal(inner.width, inner.height))
                if let pa = k.placeAlign {
                    k.place(CGRect(x: inner.minX + (inner.width - s.width) * pa.0, y: inner.minY + (inner.height - s.height) * pa.1, width: s.width, height: s.height))
                } else {
                    k.place(CGRect(x: rect.minX + (rect.width - s.width) * zAlign.0, y: rect.minY + (rect.height - s.height) * zAlign.1, width: s.width, height: s.height))
                }
            }
            return
        }
        let sizes = placementSizes
        placementSizes = []
        // With slack to hand out the column starts at the top; otherwise it sits where the frame alignment put it.
        let stretch = kids.contains { $0.isSpacer || $0.greedyH } && inner.height > rect.height - 0.5
        let x0 = mode == .list ? inner.minX : rect.minX
        let w = mode == .list ? inner.width : rect.width
        var y = stretch ? inner.minY : rect.minY
        for (i, k) in kids.enumerated() {
            let s = sizes[i]
            k.place(CGRect(x: x0 + (w - s.width) * alignX, y: y, width: s.width, height: s.height))
            y += s.height + gap
        }
    }
}

// MARK: - Row (HStack)

class MURowContent: MUContent {
    var gap: CGFloat = 0
    var justify: String?
    var valign: String?
    /// "stack": the children go one under another when they do not fit side by side.
    var fit: String?

    /// True when a `fit: "stack"` row is too wide for the width it is offered.
    private func stacks(_ w: CGFloat?) -> Bool {
        guard fit == "stack", let w, kids.count > 1 else { return false }
        var total = gap * CGFloat(max(0, kids.count - 1))
        // A flex child (a text column) wraps, so it only needs a fair share of the
        // width, not its one-line width: it counts at most a quarter of the row.
        for k in kids where !k.isSpacer {
            let ideal = k.measure(MUProposal(nil)).width
            total += (k.node.flex ?? 0) > 0 ? min(ideal, w / 4) : ideal
        }
        return total > w + 0.5
    }

    override func configure(_ node: MatchNode) {
        guard case .row(let r) = node.kind else { return }
        fit = r.fit
        gap = CGFloat(r.gap ?? 0)
        justify = r.justify
        valign = r.valign
        host.setKids(r.children ?? [], env: childEnv(inRow: true))
    }

    override var chrome: MUChromeDefaults {
        var d = MUChromeDefaults()
        d.alignX = justify == "center" ? 0.5 : (justify == "end" ? 1 : 0)
        return d
    }

    private var spacedJustify: Bool { justify == "between" || justify == "around" || justify == "center" || justify == "end" }
    override var greedyW: Bool { spacedJustify || kids.contains { $0.greedyW } }
    override var greedyH: Bool { kids.contains { $0.greedyH && !$0.isSpacer } }

    private var gapCount: Int {
        let n = kids.count
        switch justify {
        case "between": return max(0, 2 * (n - 1))
        case "around": return 2 * n
        case "center": return n + 1
        case "end": return n
        default: return max(0, n - 1)
        }
    }

    /// HStack-like distribution: higher layout priority first, then least flexible first; each is offered an
    /// equal share of what is left. Spacers take whatever remains.
    private var placementSizes: [CGSize]?

    private func sizes(_ p: MUProposal) -> [CGSize] {
        let n = kids.count
        guard let w = p.w else { return kids.map { $0.isSpacer ? .zero : $0.measure(MUProposal(nil, p.h)) } }
        var out = [CGSize](repeating: .zero, count: n)
        var remaining = w - gap * CGFloat(gapCount)
        var order: [(i: Int, ideal: CGSize?, pr: Double, flex: Bool)] = []
        order.reserveCapacity(n)
        var flexCount = 0
        for (i, k) in kids.enumerated() where !k.isSpacer {
            let flex = (k.node.flex ?? 0) > 0
            if flex { flexCount += 1 }
            order.append((i, k.greedyW ? nil : k.measure(MUProposal(nil, p.h)), k.priority, flex))
        }
        // A child with `flex` takes what the others leave (Compose `weight`, CSS `flex: 1 1 0`): the
        // others share the row among themselves first, so a pill beside a flexible label keeps its words
        // on one line instead of being offered half the row.
        var left = order.count - flexCount
        if order.count > 1 {
            order.sort { a, b in
                if a.flex != b.flex { return !a.flex }
                if a.pr != b.pr { return a.pr > b.pr }
                switch (a.ideal, b.ideal) {
                case (nil, nil): return a.i < b.i
                case (nil, _): return false
                case (_, nil): return true
                case (let x?, let y?): return x.width == y.width ? a.i < b.i : x.width < y.width
                }
            }
        }
        for o in order {
            if left == 0 { left = flexCount }
            let share = max(0, remaining) / CGFloat(max(left, 1))
            let s: CGSize
            if let ideal = o.ideal { s = ideal.width > share ? kids[o.i].measure(MUProposal(share, p.h)) : ideal } else { s = kids[o.i].measure(MUProposal(share, p.h)) }
            out[o.i] = s
            remaining -= s.width
            left -= 1
        }
        return out
    }

    override func firstBaseline() -> CGFloat? {
        var best: CGFloat?
        for k in kids where !k.isSpacer {
            let s = k.measure(MUProposal(nil))
            let b = k.firstBaseline(s)
            best = max(best ?? 0, b)
        }
        return best
    }

    override func measure(_ p: MUProposal) -> CGSize {
        placementSizes = nil
        if stacks(p.w), let w = p.w {
            var h: CGFloat = 0, widest: CGFloat = 0
            for k in kids where !k.isSpacer { let s = k.measure(MUProposal(w)); h += s.height; widest = max(widest, s.width) }
            return CGSize(width: greedyW ? w : widest, height: h + gap * CGFloat(max(0, kids.filter { !$0.isSpacer }.count - 1)))
        }
        let ss = sizes(p)
        if p.h != nil { placementSizes = ss }
        var total: CGFloat = gap * CGFloat(gapCount), h: CGFloat = 0
        if valign == "baseline" {
            var maxB: CGFloat = 0
            for (i, k) in kids.enumerated() where !k.isSpacer { maxB = max(maxB, k.firstBaseline(ss[i])) }
            for (i, k) in kids.enumerated() where !k.isSpacer { h = max(h, maxB - k.firstBaseline(ss[i]) + ss[i].height) }
        } else {
            for s in ss { h = max(h, s.height) }
        }
        for s in ss { total += s.width }
        if let w = p.w, greedyW { return CGSize(width: w, height: h) }
        return CGSize(width: total, height: h)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        if stacks(rect.width) {
            var y = rect.minY
            for k in kids {
                if k.isSpacer { k.place(CGRect(x: rect.minX, y: y, width: 0, height: 0)); continue }
                let s = k.measure(MUProposal(rect.width))
                k.place(CGRect(x: rect.minX, y: y, width: k.greedyW ? rect.width : s.width, height: s.height))
                y += s.height + gap
            }
            return
        }
        // A shrink-wrapped row needs a new distribution at its narrower width.
        let measured = rect.width == inner.width ? placementSizes : nil
        placementSizes = nil
        let ss = measured ?? sizes(MUProposal(rect.width, inner.height))
        var used: CGFloat = gap * CGFloat(gapCount)
        var spacers = 0
        for (i, k) in kids.enumerated() { used += ss[i].width; if k.isSpacer { spacers += 1 } }
        let n = kids.count
        switch justify {
        case "between": spacers += max(0, n - 1)
        case "around": spacers += n + 1
        case "center": spacers += 2
        case "end": spacers += 1
        default: break
        }
        let spacerW = spacers > 0 ? max(0, rect.width - used) / CGFloat(spacers) : 0
        var maxB: CGFloat = 0
        if valign == "baseline" { for (i, k) in kids.enumerated() where !k.isSpacer { maxB = max(maxB, k.firstBaseline(ss[i])) } }
        // Beside a field that grows, the buttons keep to the middle of its last line, so they are level with it at one
        // line and stay at the bottom at five.
        let lastLine = valign == "bottom" ? kids.lazy.compactMap { $0.lastLineMiddle() }.first : nil
        var x = rect.minX
        if justify == "center" || justify == "end" { x += spacerW + gap }
        for (i, k) in kids.enumerated() {
            if justify == "between" && i > 0 { x += spacerW + gap }
            if justify == "around" { x += spacerW + gap }
            var s = ss[i]
            if k.isSpacer {
                k.place(CGRect(x: x, y: rect.minY, width: spacerW, height: 0))
                x += spacerW + gap
                continue
            }
            if k.greedyH { s.height = rect.height }
            let y: CGFloat
            switch valign {
            case "top": y = rect.minY
            case "stretch": y = rect.minY; s.height = rect.height
            case "bottom":
                let lift = lastLine.map { k.lastLineMiddle() == nil ? max(0, $0 - s.height / 2) : 0 } ?? 0
                y = max(rect.minY, rect.maxY - s.height - lift)
            case "baseline": y = rect.minY + maxB - k.firstBaseline(s)
            default: y = rect.midY - s.height / 2
            }
            k.place(CGRect(x: x, y: y, width: s.width, height: s.height))
            x += s.width + gap
        }
    }
}

// MARK: - Flow (wrapping row) and Grid

final class MUFlowContent: MUContent {
    private var gap: CGFloat = 4
    private var justify: String?
    private var valign: String?

    override func configure(_ node: MatchNode) {
        guard case .row(let r) = node.kind else { return }
        gap = max(4, CGFloat(r.gap ?? 0))
        justify = r.justify
        valign = r.valign
        host.setKids(r.children ?? [], env: childEnv())
    }

    // Each line reserves the largest extent on either side of its alignment point.
    private func alignmentY(_ k: MUNodeView, _ size: CGSize) -> CGFloat {
        switch valign {
        case "top": return 0
        case "bottom": return size.height
        case "baseline": return k.firstBaseline(size)
        default: return size.height / 2
        }
    }

    override var greedyW: Bool { true }

    override func measure(_ p: MUProposal) -> CGSize {
        let maxW = p.w ?? .greatestFiniteMagnitude
        var x: CGFloat = 0, y: CGFloat = 0, above: CGFloat = 0, below: CGFloat = 0, used: CGFloat = 0
        for k in kids {
            let s = k.measure(MUProposal(nil))
            if x > 0 && x + s.width > maxW + 0.5 { x = 0; y += above + below + gap; above = 0; below = 0 }
            x += s.width + gap
            used = max(used, x - gap)
            let a = alignmentY(k, s)
            above = max(above, a)
            below = max(below, s.height - a)
        }
        return CGSize(width: p.w ?? used, height: y + above + below)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        // Break into lines first, then place each line at the start, centre or end (`justify`), as web and Compose do.
        var lines: [[(MUNodeView, CGSize, CGFloat)]] = [[]]
        var x: CGFloat = 0
        for k in kids {
            let s = k.measure(MUProposal(nil))
            if x > 0 && inner.minX + x + s.width > inner.maxX + 0.5 { lines.append([]); x = 0 }
            lines[lines.count - 1].append((k, s, alignmentY(k, s)))
            x += s.width + gap
        }
        let share: CGFloat = justify == "center" ? 0.5 : (justify == "end" ? 1 : 0)
        var y = rect.minY
        for line in lines where !line.isEmpty {
            let lineW = line.reduce(0) { $0 + $1.1.width } + gap * CGFloat(line.count - 1)
            var lx = inner.minX + max(0, inner.width - lineW) * share
            let above = line.reduce(0) { max($0, $1.2) }
            let below = line.reduce(0) { max($0, $1.1.height - $1.2) }
            for (k, s, a) in line {
                k.place(CGRect(origin: CGPoint(x: lx, y: y + above - a), size: s))
                lx += s.width + gap
            }
            y += above + below + gap
        }
    }
}

final class MUGridContent: MUContent {
    private var gap: CGFloat = 10
    private var cols = 1
    private var minItemW: CGFloat?

    override func configure(_ node: MatchNode) {
        guard case .list(let l) = node.kind else { return }
        gap = CGFloat(l.gap ?? 10)
        cols = l.cols?.first ?? 1
        minItemW = l.minItemW.flatMap { $0 > 0 ? CGFloat($0) : nil }
        host.setKids(l.children ?? [], env: childEnv(expand: true))
    }

    override var greedyW: Bool { true }

    private func columns(_ w: CGFloat) -> (Int, CGFloat) {
        var count = cols
        if let miw = minItemW { count = Int((w + gap) / (miw + gap)) }
        count = max(1, count)
        return (count, (w - gap * CGFloat(count - 1)) / CGFloat(count))
    }

    override func measure(_ p: MUProposal) -> CGSize {
        let width = p.w ?? 320
        let (count, colW) = columns(width)
        var h: CGFloat = 0
        var i = 0
        while i < kids.count {
            var rowH: CGFloat = 0
            for j in i..<min(i + count, kids.count) { rowH = max(rowH, kids[j].measure(MUProposal(colW)).height) }
            h += rowH + (i > 0 ? gap : 0)
            i += count
        }
        return CGSize(width: width, height: h)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let (count, colW) = columns(inner.width)
        var y = rect.minY
        var i = 0
        while i < kids.count {
            let end = min(i + count, kids.count)
            let sizes = (i..<end).map { kids[$0].measure(MUProposal(colW)) }
            let rowH = sizes.reduce(0) { max($0, $1.height) }
            for j in i..<end {
                let s = sizes[j - i]
                let x = inner.minX + CGFloat(j - i) * (colW + gap)
                kids[j].place(CGRect(x: x + (colW - s.width) / 2, y: y + (rowH - s.height) / 2, width: s.width, height: s.height))
            }
            y += rowH + gap
            i = end
        }
    }
}

// MARK: - Text

final class MUTextContent: MUContent {
    private let label = UILabel()
    private var string = ""
    private var font: UIFont = .systemFont(ofSize: 15)
    private var lines = 0
    private var fill = false
    private var alignX: CGFloat = 0
    private var configured = false
    /// One line that scrolls when it doesn't fit (`mq`): the label rides in a clipping view.
    private var marquee = false
    private var clip: UIView?
    private var marqueeOver: CGFloat = 0

    override init(host: MUNodeView) {
        super.init(host: host)
        label.lineBreakMode = .byTruncatingTail
        label.backgroundColor = .clear
        label.isOpaque = false
        host.addSubview(label)
    }

    override func configure(_ node: MatchNode) {
        guard case .text(let t) = node.kind else { return }
        label.accessibilityIdentifier = node.id
        let s = MU.cased(t)
        let f = MU.font(for: t)
        let changed = configured && s != string
        string = s
        font = f
        marquee = t.marquee == true
        lines = marquee ? 1 : (t.maxLines ?? 0)
        fill = t.align != nil
        setMarqueeHost(marquee)
        alignX = t.align == "center" ? 0.5 : (t.align == "trailing" ? 1 : 0)
        if changed && t.contentTransition == "num" && label.window != nil {
            let tr = CATransition()
            tr.type = .push
            tr.subtype = .fromTop
            tr.duration = 0.2
            label.layer.add(tr, forKey: "mu.num")
        }
        if label.text != s { label.text = s }
        if label.font !== f { label.font = f }
        label.numberOfLines = lines
        label.textAlignment = t.align == "center" ? .center : (t.align == "trailing" ? .right : .natural)
        if host.env.redacted {
            label.textColor = .clear
            label.backgroundColor = UIColor.label.withAlphaComponent(0.16)
            label.layer.cornerRadius = 4
            label.layer.masksToBounds = true
        } else {
            label.textColor = MU.textColor(t, nodeTone: node.tone)
            if label.layer.masksToBounds { label.backgroundColor = .clear; label.layer.masksToBounds = false }
        }
        if let ms = t.minScale, ms > 0, ms < 1 { label.adjustsFontSizeToFitWidth = true; label.minimumScaleFactor = CGFloat(ms) } else if label.adjustsFontSizeToFitWidth { label.adjustsFontSizeToFitWidth = false }
        configured = true
    }

    override var chrome: MUChromeDefaults {
        var d = MUChromeDefaults()
        d.alignX = alignX
        return d
    }

    override var greedyW: Bool { fill }
    override func firstBaseline() -> CGFloat? { font.ascender }

    override func measure(_ p: MUProposal) -> CGSize {
        let ideal = MU.textSize(string, font: font, width: nil, lines: lines)
        var s = ideal
        if let w = p.w, ideal.width > w {
            // With a scale floor the text shrinks before it wraps.
            // One line that does not fit truncates across the whole offered width (wrapping would stop at a word).
            if lines == 1 { s = CGSize(width: w, height: ideal.height) } else { s = MU.textSize(string, font: font, width: w, lines: lines) }
        }
        if fill, let w = p.w { s.width = w }
        return s
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let frame = CGRect(x: MU.px(rect.minX), y: MU.px(rect.minY), width: rect.width, height: rect.height)
        guard let clip else {
            label.frame = frame
            return
        }
        clip.frame = frame
        let ideal = MU.textSize(string, font: font, width: nil, lines: 1).width
        let over = UIAccessibility.isReduceMotionEnabled ? 0 : ceil(ideal - frame.width)
        label.frame = CGRect(x: 0, y: 0, width: over > 1 ? ceil(ideal) : frame.width, height: frame.height)
        runMarquee(over: over > 1 ? over : 0)
    }

    private func setMarqueeHost(_ on: Bool) {
        if on, clip == nil {
            let c = UIView()
            c.clipsToBounds = true
            c.isUserInteractionEnabled = false
            c.backgroundColor = .clear
            label.removeFromSuperview()
            c.addSubview(label)
            host.addSubview(c)
            clip = c
        } else if !on, let c = clip {
            label.layer.removeAnimation(forKey: "mu.marquee")
            label.removeFromSuperview()
            c.removeFromSuperview()
            host.addSubview(label)
            clip = nil
            marqueeOver = 0
            label.lineBreakMode = .byTruncatingTail
        }
    }

    /// Rests at the start, scrolls the hidden part into view at a reading pace, rests at
    /// the end, then starts over. Text that fits stays still and truncates as usual.
    private func runMarquee(over: CGFloat) {
        let key = "mu.marquee"
        guard over > 0 else {
            label.layer.removeAnimation(forKey: key)
            label.lineBreakMode = .byTruncatingTail
            marqueeOver = 0
            return
        }
        label.lineBreakMode = .byClipping
        if over == marqueeOver, label.layer.animation(forKey: key) != nil { return }
        marqueeOver = over
        let rest: CFTimeInterval = 2, endRest: CFTimeInterval = 1.5
        let scroll = CFTimeInterval(over / 30)
        let total = rest + scroll + endRest
        let a = CAKeyframeAnimation(keyPath: "transform.translation.x")
        a.values = [0, 0, -over, -over]
        a.keyTimes = [0, NSNumber(value: rest / total), NSNumber(value: (rest + scroll) / total), 1]
        a.timingFunctions = [CAMediaTimingFunction(name: .linear), CAMediaTimingFunction(name: .easeInEaseOut), CAMediaTimingFunction(name: .linear)]
        a.duration = total
        a.repeatCount = .infinity
        a.isRemovedOnCompletion = false
        label.layer.add(a, forKey: key)
    }
}

/// Spans, markdown, live timers, gradient fills, custom leading and selectable text.
final class MURichTextContent: MUContent, UITextViewDelegate {
    private var label: UILabel?
    private var textView: UITextView?
    private var attributed = NSAttributedString()
    private var lines = 0
    private var fill = false
    private var alignX: CGFloat = 0
    private var lineHeight: CGFloat = 18
    private var ascender: CGFloat = 12
    private var gradient: [UIColor]?
    private var timerDate: Date?
    private var timerStyle: String?
    private var timer: Timer?
    private var text: MatchText?
    private var tone: String?

    private func attrs(_ t: MatchText, base: MatchText?) -> [NSAttributedString.Key: Any] {
        var a: [NSAttributedString.Key: Any] = [.font: MU.font(for: t), .foregroundColor: MU.textColor(t, nodeTone: tone)]
        if let bg = MU.color(t.background) { a[.backgroundColor] = bg }
        if let k = t.tracking { a[.kern] = k }
        if t.underline == true { a[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if t.strike == true { a[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        return a
    }

    private func build(_ t: MatchText) -> NSAttributedString {
        let out = NSMutableAttributedString()
        if let d = timerDate {
            out.append(NSAttributedString(string: Self.timerString(d, style: timerStyle), attributes: attrs(t, base: nil)))
        } else if t.markdown == true, let md = try? NSAttributedString(markdown: MU.cased(t), options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) {
            let m = NSMutableAttributedString(attributedString: md)
            let base = MU.font(for: t)
            let full = NSRange(location: 0, length: m.length)
            m.addAttribute(.foregroundColor, value: MU.textColor(t, nodeTone: tone), range: full)
            m.enumerateAttribute(.inlinePresentationIntent, in: full) { v, r, _ in
                var f = base
                if let raw = v as? NSNumber {
                    let intent = InlinePresentationIntent(rawValue: raw.uintValue)
                    var traits = base.fontDescriptor.symbolicTraits
                    if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
                    if intent.contains(.emphasized) { traits.insert(.traitItalic) }
                    if intent.contains(.code) { f = UIFont.monospacedSystemFont(ofSize: base.pointSize, weight: .regular) } else if let d = base.fontDescriptor.withSymbolicTraits(traits) { f = UIFont(descriptor: d, size: base.pointSize) }
                    if intent.contains(.strikethrough) { m.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: r) }
                }
                m.addAttribute(.font, value: f, range: r)
            }
            out.append(m)
        } else if let spans = t.spans, !spans.isEmpty {
            for (n, sp) in spans.enumerated() {
                var a = attrs(sp, base: t)
                if sp.action != nil { a[.link] = URL(string: "match-tap:\(n)") }
                out.append(NSAttributedString(string: MU.cased(sp), attributes: a))
            }
        } else {
            out.append(NSAttributedString(string: MU.cased(t), attributes: attrs(t, base: nil)))
        }
        let ps = NSMutableParagraphStyle()
        ps.alignment = t.align == "center" ? .center : (t.align == "trailing" ? .right : .natural)
        if let ld = t.leading {
            let size = MU.font(for: t).pointSize
            ps.lineSpacing = max(0, CGFloat(ld) - 1) * size
        }
        out.addAttribute(.paragraphStyle, value: ps, range: NSRange(location: 0, length: out.length))
        return out
    }

    static func timerString(_ date: Date, style: String?) -> String {
        let delta = date.timeIntervalSinceNow
        let secs = Int(abs(delta).rounded(.down))
        switch style {
        case "relative":
            let f = DateComponentsFormatter()
            f.unitsStyle = .abbreviated
            f.allowedUnits = secs >= 3600 ? [.hour, .minute] : [.minute, .second]
            return f.string(from: TimeInterval(secs)) ?? ""
        case "offset":
            let f = DateComponentsFormatter()
            f.unitsStyle = .full
            f.maximumUnitCount = 1
            f.allowedUnits = [.day, .hour, .minute, .second]
            return (delta >= 0 ? "-" : "+") + (f.string(from: TimeInterval(secs)) ?? "")
        default:
            let h = secs / 3600, m = (secs % 3600) / 60, s = secs % 60
            return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
        }
    }

    override func configure(_ node: MatchNode) {
        guard case .text(let t) = node.kind else { return }
        text = t
        tone = node.tone
        timerDate = t.timer.map { Date(timeIntervalSince1970: $0 / 1000) }
        timerStyle = t.timerStyle
        lines = t.maxLines ?? 0
        fill = t.align != nil
        alignX = t.align == "center" ? 0.5 : (t.align == "trailing" ? 1 : 0)
        let f = MU.font(for: t)
        lineHeight = f.lineHeight
        ascender = f.ascender
        gradient = t.gradient.map { $0.split(separator: ",").compactMap { MU.color(String($0)) } }
        attributed = build(t)
        // A label has no links: UITextView gives them their touch area, their pressed state and VoiceOver's rotor.
        if t.selectable == true || t.hasLinks {
            label?.removeFromSuperview(); label = nil
            let tv = textView ?? UITextView()
            if textView == nil {
                tv.isEditable = false
                tv.isScrollEnabled = false
                tv.backgroundColor = .clear
                tv.textContainerInset = .zero
                tv.textContainer.lineFragmentPadding = 0
                tv.linkTextAttributes = [:] // a link looks as its span says
                tv.delegate = self
                host.addSubview(tv)
                textView = tv
            }
            tv.accessibilityIdentifier = node.id
            tv.attributedText = attributed
            tv.textContainer.maximumNumberOfLines = lines
        } else {
            textView?.removeFromSuperview(); textView = nil
            let l = label ?? UILabel()
            l.accessibilityIdentifier = node.id
            if label == nil {
                l.backgroundColor = .clear
                l.lineBreakMode = .byTruncatingTail
                host.addSubview(l)
                label = l
            }
            l.attributedText = attributed
            l.numberOfLines = lines
            l.lineBreakMode = .byTruncatingTail
            if host.env.redacted { l.alpha = 0.2 } else if l.alpha != 1 { l.alpha = 1 }
        }
        timer?.invalidate(); timer = nil
        if timerDate != nil {
            timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.tick() }
            }
        }
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
        guard case .link(let url) = textItem.content, url.scheme == "match-tap", let n = Int(url.absoluteString.dropFirst("match-tap:".count)),
              let spans = text?.spans, spans.indices.contains(n), let action = spans[n].action else { return nil }
        return UIAction { [weak self] _ in self?.host.ctx.onTap(action, "") }
    }

    /// No system preview for a link: what it does is the app's to say.
    func textView(_ textView: UITextView, menuConfigurationFor textItem: UITextItem, defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? { nil }

    private func tick() {
        guard let t = text, host.window != nil else { return }
        let before = attributed.string.count
        attributed = build(t)
        label?.attributedText = attributed
        if attributed.string.count != before { host.invalidateUp() }
    }

    deinit { timer?.invalidate() }

    override var chrome: MUChromeDefaults {
        var d = MUChromeDefaults()
        d.alignX = alignX
        return d
    }

    override var greedyW: Bool { fill }
    override func firstBaseline() -> CGFloat? { ascender }

    override func measure(_ p: MUProposal) -> CGSize {
        var s = MU.attributedSize(attributed, width: nil, lines: lines, lineHeight: lineHeight)
        if let w = p.w, s.width > w {
            s = MU.attributedSize(attributed, width: w, lines: lines, lineHeight: lineHeight)
            // UILabel can wrap attributed strings differently from boundingRect.
            // Measure at the final width so the last line is not silently cut.
            if lines != 1, let drawn = label ?? textView {
                let width = fill ? w : s.width
                if width > 0 {
                    s.height = ceil(drawn.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
                }
            }
        }
        if fill, let w = p.w { s.width = w }
        return s
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let f = CGRect(x: MU.px(rect.minX), y: MU.px(rect.minY), width: rect.width, height: rect.height)
        label?.frame = f
        textView?.frame = f
        if let cols = gradient, let l = label, f.width > 0, f.height > 0 {
            if cols.count >= 2 {
                // Gradient text: a pattern colour the width of the label, leading to trailing.
                let img = UIGraphicsImageRenderer(size: CGSize(width: f.width, height: 1)).image { c in
                    if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: cols.map { MU.cg($0) } as CFArray, locations: nil) {
                        c.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: f.width, y: 0), options: [])
                    }
                }
                let m = NSMutableAttributedString(attributedString: attributed)
                m.addAttribute(.foregroundColor, value: UIColor(patternImage: img), range: NSRange(location: 0, length: m.length))
                l.attributedText = m
            } else if let c = cols.first {
                l.textColor = c
            }
        }
    }
}

// MARK: - Images

final class MUIconContent: MUContent {
    private let view = UIImageView()
    private var size = CGSize.zero
    private var effect: String?

    override init(host: MUNodeView) {
        super.init(host: host)
        view.contentMode = .center
        host.addSubview(view)
    }

    override func configure(_ node: MatchNode) {
        guard case .image(let i) = node.kind else { return }
        let name = i.sfSymbol ?? MU.sfSymbol(i.icon) ?? "questionmark"
        let col = MU.inkColor(i.color) ?? MU.ink(node.tone) ?? .label
        var img = MU.symbol(name, size: CGFloat(i.size ?? 18), weight: i.weight == nil ? .semibold : MU.weight(i.weight), variable: i.variableValue)
        switch i.mode {
        case "hierarchical": img = img?.applyingSymbolConfiguration(UIImage.SymbolConfiguration(hierarchicalColor: col))
        case "multicolor": img = img?.applyingSymbolConfiguration(UIImage.SymbolConfiguration.preferringMulticolor())
        case "palette":
            let cols = (i.colors ?? []).compactMap { MU.color($0) }
            if cols.count >= 2 { img = img?.applyingSymbolConfiguration(UIImage.SymbolConfiguration(paletteColors: cols)) }
        default: break
        }
        if view.image !== img { view.image = img }
        view.tintColor = col
        size = img?.size ?? .zero
        if let rot = i.rot { view.transform = CGAffineTransform(rotationAngle: CGFloat(rot) * .pi / 180) } else if !view.transform.isIdentity { view.transform = .identity }
        if i.effect != effect {
            view.removeAllSymbolEffects()
            switch i.effect {
            case "pulse": view.addSymbolEffect(.pulse)
            case "bounce": view.addSymbolEffect(.bounce, options: .nonRepeating)
            case "wiggle": view.addSymbolEffect(.wiggle)
            case "breathe": view.addSymbolEffect(.breathe)
            default: break
            }
            effect = i.effect
        }
        view.alpha = host.env.redacted ? 0.25 : 1
    }

    override func measure(_ p: MUProposal) -> CGSize { size }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let t = view.transform
        view.transform = .identity
        view.frame = CGRect(x: MU.px(rect.minX), y: MU.px(rect.minY), width: rect.width, height: rect.height)
        view.transform = t
    }
}

final class MUAvatarContent: MUContent {
    private let label = UILabel()
    private var dot: UIView?
    private var side: CGFloat = 44

    override init(host: MUNodeView) {
        super.init(host: host)
        label.textAlignment = .center
        label.textColor = .white
        label.layer.masksToBounds = true
        host.addSubview(label)
    }

    override func configure(_ node: MatchNode) {
        guard case .image(let i) = node.kind else { return }
        side = CGFloat(i.size ?? 44)
        label.text = i.initials
        label.font = MU.font(size: side * 0.38, weight: .semibold)
        let palette = MU.theme.avatarColors
        if palette.isEmpty { label.backgroundColor = UIColor(hue: CGFloat(i.hue ?? 200) / 360, saturation: 0.58, brightness: 0.52, alpha: 1) }
        else { let h = Int(i.hue ?? 0); label.backgroundColor = palette[((h % palette.count) + palette.count) % palette.count] }
        label.layer.cornerRadius = side / 2
        label.layer.borderWidth = i.ring == true ? 2 : 0
        label.layer.borderColor = MU.cg(.systemBackground)
        if i.dot == true {
            let d = dot ?? UIView()
            if dot == nil { host.addSubview(d); dot = d }
            let ds = max(8, side * 0.24)
            d.bounds = CGRect(x: 0, y: 0, width: ds, height: ds)
            d.backgroundColor = .systemGreen
            d.layer.cornerRadius = ds / 2
            d.layer.borderWidth = 1.5
            d.layer.borderColor = MU.cg(.systemBackground)
        } else { dot?.removeFromSuperview(); dot = nil }
    }

    override func measure(_ p: MUProposal) -> CGSize { CGSize(width: side, height: side) }

    override func layout(_ rect: CGRect, inner: CGRect) {
        label.frame = rect
        if let d = dot { d.center = CGPoint(x: rect.maxX - d.bounds.width / 2, y: rect.maxY - d.bounds.height / 2) }
    }
}

// MARK: - Button

/// Transparent control laid over a button node: real UIControl tracking, highlight, menus and accessibility.
final class MUTapButton: UIButton {
    var onHighlight: ((Bool) -> Void)?
    override var isHighlighted: Bool { didSet { if oldValue != isHighlighted { onHighlight?(isHighlighted) } } }
}

final class MUButtonContent: MURowContent {
    private var label: UILabel?
    private var icon: UIImageView?
    private var trail: UIImageView?
    private var spinner: UIActivityIndicatorView?
    private let control = MUTapButton(type: .custom)
    private var string = ""
    private var font: UIFont = .systemFont(ofSize: 15, weight: .semibold)
    private var iconSize = CGSize.zero
    private var trailSize = CGSize.zero
    private var innerGap: CGFloat = 6
    private var defaults = MUChromeDefaults()
    private var button: MatchButton?
    private var busy = false
    private var look: MUButtonLook?
    private var lines = 0

    /// The app's look for this button, when the theme carries button rules.
    private func themedLook(_ b: MatchButton) -> MUButtonLook? {
        let looks = MU.theme.buttonLooks
        if looks.isEmpty { return nil }
        if let items = b.items, !items.isEmpty {
            let key = "menu." + (b.menuStyle ?? "fill")
            return (b.compact == true ? looks[key + ".compact"] : nil) ?? looks[key] ?? looks[""]
        }
        let style = b.style ?? "primary"
        return (b.lit == true ? looks[style + ".lit"] : nil) ?? looks[style] ?? looks[""]
    }

    override var fillOverride: Bool? {
        guard let look, let b = button, b.items?.isEmpty != false else { return nil }
        let n = host.node
        if let explicit = n.fill { return explicit }
        if (n.flex ?? 0) > 0, n.w == nil { return true }
        return !host.env.inRow && n.w == nil && look.fillsWidth
    }

    private func configureThemed(_ node: MatchNode, _ b: MatchButton, _ look: MUButtonLook) {
        var d = MUChromeDefaults()
        let tone = b.tone ?? node.tone
        let pair = MU.theme.fills[tone ?? ""] ?? MU.theme.fills[""]
        d.interactive = true
        let isMenu = b.items?.isEmpty == false
        if isMenu || (node.bg == nil && node.surface == nil) {
            switch look.fill {
            case nil: break
            case "pair": d.fill = pair?.fill ?? MU.tint
            case "glass": d.surface = "glass"
            case "glass-pair": d.surface = "glass"; d.glassTint = pair?.fill ?? MU.tint
            case let name?: d.fill = MU.color(name)
            }
        }
        let fg: UIColor = MU.color(b.color) ?? {
            if look.ink == "pair" { return pair?.ink ?? .white }
            let fallback = look.ink.hasPrefix("tone:") ? String(look.ink.dropFirst(5)) : look.ink
            return MU.ink(tone) ?? MU.color(fallback) ?? .label
        }()
        if node.padX == nil && node.pad == nil { d.padH = look.padH }
        if node.padY == nil && node.pad == nil { d.padV = look.padV }
        d.radius = look.radius
        if node.border == nil || node.border == "none", let o = look.outline { d.outline = MU.color(o) }
        // An explicit size wins over the style's minimum, as on web and Android.
        d.minW = node.w.map { min(look.minWidth, CGFloat($0)) } ?? look.minWidth
        d.minH = node.h.map { min(look.minHeight, CGFloat($0)) } ?? look.minHeight
        defaults = d
        busy = b.busy == true
        spinner?.removeFromSuperview(); spinner = nil
        lines = MU.theme.scalesText && MU.traits.preferredContentSizeCategory > .large && node.h == nil ? 0 : 1
        if let kidNodes = b.children, !kidNodes.isEmpty, !isMenu {
            clearBuiltin()
            gap = 6; justify = nil; valign = nil
            host.setKids(kidNodes, env: childEnv(inRow: true))
        } else {
            host.setKids([], env: childEnv())
            innerGap = look.gap
            // A busy button swaps its icon for a spinner and keeps its words.
            let iconName = busy ? nil : (MU.sfSymbol(b.icon) ?? look.fallbackIcon)
            if busy {
                let sp = UIActivityIndicatorView(style: .medium)
                sp.transform = CGAffineTransform(scaleX: 0.8, y: 0.8)
                sp.color = fg; sp.startAnimating()
                host.addSubview(sp); spinner = sp
            }
            if let name = iconName {
                let iv = icon ?? UIImageView()
                if icon == nil { iv.contentMode = .center; host.addSubview(iv); icon = iv }
                // A button sized smaller than its style fits its glyph inside
                // that size (as Android): an owned glyph is drawn in a 1.4x square.
                let cap = [node.w, node.h].compactMap { $0 }.min().map { CGFloat($0) / 1.4 }
                iv.image = MU.symbol(name, size: min(look.iconSize, cap ?? look.iconSize), weight: look.iconWeight)
                iv.tintColor = fg
                iconSize = iv.image?.size ?? .zero
            } else if busy {
                icon?.removeFromSuperview(); icon = nil; iconSize = CGSize(width: 16, height: 16)
            } else { icon?.removeFromSuperview(); icon = nil; iconSize = .zero }
            if !look.hidesLabel, let lab = b.label {
                let l = label ?? UILabel()
                if label == nil { l.backgroundColor = .clear; host.addSubview(l); label = l }
                l.numberOfLines = lines
                l.lineBreakMode = lines == 1 ? .byTruncatingTail : .byWordWrapping
                string = lab.renderedString
                font = MU.font(size: MU.themedSize(look.labelSize, style: .callout), weight: look.labelWeight)
                if l.text != string { l.text = string }
                l.font = font
                l.textColor = fg
                if host.env.redacted { l.alpha = 0.2 } else if l.alpha != 1 { l.alpha = 1 }
            } else { label?.removeFromSuperview(); label = nil; string = "" }
            if let name = MU.sfSymbol(b.trailingIcon), !isMenu {
                let iv = trail ?? UIImageView()
                if trail == nil { iv.contentMode = .center; host.addSubview(iv); trail = iv }
                iv.image = MU.symbol(name, size: 12, weight: .semibold)
                iv.tintColor = fg
                trailSize = iv.image?.size ?? .zero
            } else { trail?.removeFromSuperview(); trail = nil; trailSize = .zero }
        }
    }

    override init(host: MUNodeView) {
        super.init(host: host)
        control.addAction(UIAction { [weak self] _ in self?.fire() }, for: .touchUpInside)
        control.onHighlight = { [weak host] on in host?.setHighlighted(on) }
        host.addSubview(control)
    }

    override var handlesTap: Bool { true }
    override var chrome: MUChromeDefaults { defaults }
    override var greedyW: Bool { kids.isEmpty ? false : super.greedyW }
    override var greedyH: Bool { false }

    private func fire() {
        guard let b = button else { return }
        host.performTapSideEffects()
        if let href = b.href, URL(string: href) != nil {
            // The app's `link.open`: its own links open in the app, the rest in the browser.
            MUVerbs.call("link.open", ["url": href], presenter: ctx.presenter)
        } else if let shr = b.share {
            let item = shr.url ?? shr.text ?? ""
            let vc = UIActivityViewController(activityItems: [URL(string: item).flatMap { $0.scheme != nil ? $0 as Any : nil } ?? item], applicationActivities: nil)
            vc.popoverPresentationController?.sourceView = host
            vc.popoverPresentationController?.sourceRect = host.bounds
            ctx.presenter?.mu_top.present(vc, animated: true)
        } else {
            ctx.tap(b.tap ?? host.node.tap)
        }
    }

    override func configure(_ node: MatchNode) {
        guard case .button(let b) = node.kind else { return }
        button = b
        look = themedLook(b)
        lines = 0
        if let look { configureThemed(node, b, look) } else { configureCore(node, b) }
        control.isEnabled = !(b.off ?? false)
        host.alpha = CGFloat((node.opacity ?? 1) * (node.hidden == true ? 0 : 1)) * ((b.off ?? false) || node.disabled == true ? MU.theme.disabledButtonAlpha : 1)
        if let items = b.items, !items.isEmpty {
            let ctx = ctx
            control.menu = MU.menu(items) { a, x in ctx.onTap(a, x) }
            control.showsMenuAsPrimaryAction = true
        } else if control.menu != nil {
            control.menu = nil
            control.showsMenuAsPrimaryAction = false
        }
        control.accessibilityIdentifier = node.id
        control.accessibilityHint = node.a11yHint
        control.accessibilityLabel = node.a11yLabel ?? b.label?.renderedString ?? MU.sfSymbol(b.icon)
        host.bringSubviewToFront(control)
    }

    private func configureCore(_ node: MatchNode, _ b: MatchButton) {
        let style = b.style ?? "primary"
        var d = MUChromeDefaults()
        let glass = node.surface == "glass" || node.surface == "glass-tint" || node.surface == "glass-dark" || style == "glass" || style == "glass-prominent"
        let toneCol = MU.tone(b.tone ?? node.tone) ?? MU.tint
        // A theme may pair each tone with the colour that reads on it (a pale fill needs dark words).
        let pair = MU.theme.fills[b.tone ?? node.tone ?? ""]
        d.interactive = true
        if glass { d.surface = node.surface ?? "glass" }
        // Prominent glass is tinted with its tone, like the system's prominent glass, so its white label reads.
        if style == "glass-prominent" && node.surface == nil { d.glassTint = pair?.fill ?? toneCol }
        if node.bg == nil && !glass {
            if style == "primary" && b.tone == "red" { d.bg = "#FF453A" } else {
                switch style {
                case "primary": d.fill = pair?.fill ?? toneCol
                case "chip": d.fill = b.lit == true ? (pair?.fill ?? toneCol) : UIColor.label.withAlphaComponent(0.10)
                case "tool", "round": d.fill = UIColor.label.withAlphaComponent(0.10)
                default: break
                }
            }
        }
        // Clear glass shows what is behind it, so its words are ink as on any surface; only tinted glass takes white.
        let clear = glass && style != "glass-prominent" && (node.surface == nil || node.surface == "glass")
        let fg: UIColor = MU.color(b.color) ?? {
            switch style {
            case "outline", "plain", "cancel": return MU.ink(b.tone ?? node.tone) ?? .label
            case "chip" where b.lit != true: return MU.ink(b.tone ?? node.tone) ?? .label
            // Their fill is a tenth of ink, so white would vanish on it in light mode.
            case "tool" where !glass && node.bg == nil, "round" where !glass && node.bg == nil: return MU.ink(b.tone ?? node.tone) ?? .label
            default: return clear ? (MU.ink(b.tone ?? node.tone) ?? .label) : (pair?.ink ?? .white)
            }
        }()
        if node.pad == nil && node.padX == nil && node.padY == nil && style != "plain" && style != "icon" {
            let small = b.compact == true || style == "chip"
            d.padH = small ? 14 : 20
            d.padV = small ? 7 : 13
        }
        d.radius = (style == "primary" || style == "chip" || style == "round") ? 999 : 14
        if style == "outline" && node.border == nil { d.outline = toneCol.withAlphaComponent(0.5) }
        defaults = d
        busy = b.busy == true

        if busy {
            host.setKids([], env: childEnv())
            clearBuiltin()
            let sp = spinner ?? UIActivityIndicatorView(style: .medium)
            if spinner == nil { host.addSubview(sp); spinner = sp }
            sp.color = fg
            sp.startAnimating()
        } else {
            spinner?.removeFromSuperview(); spinner = nil
            if let kidNodes = b.children, !kidNodes.isEmpty {
                clearBuiltin()
                gap = 6; justify = nil; valign = nil
                host.setKids(kidNodes, env: childEnv())
            } else {
                host.setKids([], env: childEnv())
                configureBuiltin(b, fg: fg)
            }
        }
    }

    private func clearBuiltin() {
        label?.removeFromSuperview(); label = nil
        icon?.removeFromSuperview(); icon = nil
        trail?.removeFromSuperview(); trail = nil
        string = ""
    }

    private func configureBuiltin(_ b: MatchButton, fg: UIColor) {
        let compact = b.compact == true
        innerGap = compact ? 4 : 6
        if let name = MU.sfSymbol(b.icon) {
            let iv = icon ?? UIImageView()
            if icon == nil { iv.contentMode = .center; host.addSubview(iv); icon = iv }
            iv.image = MU.symbol(name, size: compact ? 13 : 16, weight: .semibold)
            iv.tintColor = fg
            iconSize = iv.image?.size ?? .zero
        } else { icon?.removeFromSuperview(); icon = nil; iconSize = .zero }
        if let lab = b.label {
            let l = label ?? UILabel()
            if label == nil { l.backgroundColor = .clear; l.numberOfLines = 0; host.addSubview(l); label = l }
            string = lab.renderedString
            font = MU.font(size: compact ? 13 : 15, weight: .semibold)
            if l.text != string { l.text = string }
            l.font = font
            l.textColor = fg
            if host.env.redacted { l.alpha = 0.2 } else if l.alpha != 1 { l.alpha = 1 }
        } else { label?.removeFromSuperview(); label = nil; string = "" }
        if let name = MU.sfSymbol(b.trailingIcon) {
            let iv = trail ?? UIImageView()
            if trail == nil { iv.contentMode = .center; host.addSubview(iv); trail = iv }
            iv.image = MU.symbol(name, size: 13, weight: .semibold)
            iv.tintColor = fg
            trailSize = iv.image?.size ?? .zero
        } else { trail?.removeFromSuperview(); trail = nil; trailSize = .zero }
    }

    private func builtin(_ w: CGFloat?) -> (label: CGSize, total: CGSize) {
        var fixed: CGFloat = 0
        var count = 0
        var h: CGFloat = 0
        if icon != nil || (look != nil && busy) { fixed += iconSize.width; h = max(h, iconSize.height); count += 1 }
        if trail != nil { fixed += trailSize.width; h = max(h, trailSize.height); count += 1 }
        var ls = CGSize.zero
        if label != nil {
            count += 1
            let gaps = innerGap * CGFloat(max(0, count - 1))
            ls = MU.textSize(string, font: font, width: nil, lines: lines)
            if let w, ls.width > w - fixed - gaps { ls = MU.textSize(string, font: font, width: max(10, w - fixed - gaps), lines: lines) }
            h = max(h, ls.height)
        }
        let gaps = innerGap * CGFloat(max(0, count - 1))
        return (ls, CGSize(width: fixed + ls.width + gaps, height: h))
    }

    override func firstBaseline() -> CGFloat? { kids.isEmpty ? (label != nil ? font.ascender : nil) : super.firstBaseline() }

    override func measure(_ p: MUProposal) -> CGSize {
        if busy && look == nil { return CGSize(width: 20, height: 20) }
        if kids.isEmpty { return builtin(p.w).total }
        return super.measure(p)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        control.frame = host.bounds
        if busy && look == nil { spinner?.center = CGPoint(x: rect.midX, y: rect.midY); return }
        if !kids.isEmpty { super.layout(rect, inner: inner); host.bringSubviewToFront(control); return }
        let b = builtin(inner.width)
        var x = rect.minX
        if busy, icon == nil, let sp = spinner {
            sp.center = CGPoint(x: MU.px(x + iconSize.width / 2), y: MU.px(rect.midY))
            x += iconSize.width + innerGap
        }
        if let iv = icon {
            iv.frame = CGRect(x: MU.px(x), y: MU.px(rect.midY - iconSize.height / 2), width: iconSize.width, height: iconSize.height)
            x += iconSize.width + innerGap
        }
        if let l = label {
            l.frame = CGRect(x: MU.px(x), y: MU.px(rect.midY - b.label.height / 2), width: b.label.width, height: b.label.height)
            x += b.label.width + innerGap
        }
        if let tv = trail {
            tv.frame = CGRect(x: MU.px(x), y: MU.px(rect.midY - trailSize.height / 2), width: trailSize.width, height: trailSize.height)
        }
    }
}

/// Press-and-hold button: the fill sweeps across while held and the action fires when it completes.
final class MUHoldButtonContent: MUContent {
    private let fillView = UIView()
    private let label = UILabel()
    private let control = MUTapButton(type: .custom)
    private var duration: Double = 1
    private var idle = "", holding = ""
    private var height: CGFloat = 56
    private var work: DispatchWorkItem?
    private var fillColor: UIColor = .systemRed
    private var defaults = MUChromeDefaults()
    private var tap: MatchTap?

    override init(host: MUNodeView) {
        super.init(host: host)
        fillView.isUserInteractionEnabled = false
        label.textAlignment = .center
        host.addSubview(fillView)
        host.addSubview(label)
        host.addSubview(control)
        control.addAction(UIAction { [weak self] _ in self?.begin() }, for: .touchDown)
        control.addAction(UIAction { [weak self] _ in self?.cancel() }, for: [.touchUpInside, .touchUpOutside, .touchCancel])
    }

    override var handlesTap: Bool { true }
    override var greedyW: Bool { true }
    override var chrome: MUChromeDefaults { defaults }

    override func configure(_ node: MatchNode) {
        guard case .button(let b) = node.kind else { return }
        tap = b.tap ?? node.tap
        duration = (b.holdMs ?? 1000) / 1000
        idle = b.label?.renderedString ?? ""
        holding = b.holdLabel?.renderedString ?? idle
        height = CGFloat(node.h ?? 56)
        fillColor = MU.color(b.holdColor) ?? UIColor(red: 0.90, green: 0.36, blue: 0.25, alpha: 1)
        fillView.backgroundColor = fillColor
        var d = MUChromeDefaults()
        d.radius = 14
        d.clip = true
        if node.bg == nil { d.fill = UIColor(red: 0.23, green: 0.12, blue: 0.10, alpha: 1) }
        defaults = d
        label.text = idle
        label.font = MU.font(size: 15, weight: .bold)
        label.textColor = MU.color(b.color) ?? .white
        control.isEnabled = !(b.off ?? false)
        control.accessibilityIdentifier = node.id
        control.accessibilityHint = node.a11yHint
        control.accessibilityLabel = node.a11yLabel ?? idle
    }

    private func begin() {
        guard work == nil else { return }
        UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        label.text = holding
        label.font = MU.font(size: 16, weight: .bold)
        host.layer.borderColor = MU.cg(fillColor.withAlphaComponent(0.85))
        host.layer.borderWidth = 1.5
        let full = host.bounds
        UIView.animate(withDuration: 0.24, delay: 0, usingSpringWithDamping: 0.72, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.host.transform = CGAffineTransform(scaleX: 0.96, y: 0.96)
        }
        UIView.animate(withDuration: duration, delay: 0, options: [.curveLinear, .allowUserInteraction]) { self.fillView.frame = full }
        let w = DispatchWorkItem { [weak self] in
            guard let self else { return }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            self.work = nil
            self.reset(animated: false)
            self.ctx.tap(self.tap)
        }
        work = w
        DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: w)
    }

    private func cancel() {
        guard let w = work else { return }
        w.cancel()
        work = nil
        reset(animated: true)
    }

    private func reset(animated: Bool) {
        label.text = idle
        label.font = MU.font(size: 15, weight: .bold)
        host.layer.borderWidth = 0
        let apply = {
            self.host.transform = .identity
            self.fillView.frame = CGRect(x: 0, y: 0, width: 0, height: self.host.bounds.height)
        }
        fillView.layer.removeAllAnimations()
        if let p = fillView.layer.presentation() { fillView.frame = p.frame }
        if animated { UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .beginFromCurrentState], animations: apply) } else { apply() }
    }

    override func measure(_ p: MUProposal) -> CGSize { CGSize(width: p.w ?? 200, height: height) }

    override func layout(_ rect: CGRect, inner: CGRect) {
        control.frame = host.bounds
        label.frame = host.bounds
        if work == nil { fillView.frame = CGRect(x: 0, y: 0, width: 0, height: host.bounds.height) }
    }
}

// MARK: - Disclosure section

final class MUDisclosureContent: MUContent {
    private let header = MUTapButton(type: .system)
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)))
    private let title = UILabel()
    private var open = false
    private var gap: CGFloat = 0
    private var alignX: CGFloat = 0

    override init(host: MUNodeView) {
        super.init(host: host)
        title.font = .preferredFont(forTextStyle: .body)
        title.textColor = MU.tint
        chevron.tintColor = MU.tint
        chevron.contentMode = .center
        host.addSubview(title)
        host.addSubview(chevron)
        host.addSubview(header)
        header.addAction(UIAction { [weak self] _ in self?.toggle() }, for: .touchUpInside)
    }

    private func toggle() {
        open.toggle()
        for k in kids { k.isHidden = !open }
        UIView.animate(withDuration: 0.2) { self.chevron.transform = self.open ? CGAffineTransform(rotationAngle: .pi / 2) : .identity }
        host.invalidateUp()
    }

    override func configure(_ node: MatchNode) {
        guard case .stack(let s) = node.kind else { return }
        title.text = s.sectionHeader?.renderedString ?? ""
        header.accessibilityLabel = title.text
        gap = CGFloat(s.gap ?? 0)
        alignX = s.align == "center" ? 0.5 : (s.align == "trailing" ? 1 : 0)
        host.setKids(Array((s.children ?? []).dropFirst()), env: childEnv())
        for k in kids { k.isHidden = !open }
    }

    override var greedyW: Bool { true }
    private var headerH: CGFloat { max(title.font.lineHeight, 22) }

    override func measure(_ p: MUProposal) -> CGSize {
        var h = headerH
        if open {
            for k in kids { h += k.measure(MUProposal(p.w)).height + gap }
            h += 8
        }
        return CGSize(width: p.w ?? 240, height: h)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let hh = headerH
        header.frame = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: hh)
        title.frame = CGRect(x: rect.minX, y: rect.minY, width: rect.width - 24, height: hh)
        chevron.bounds = CGRect(x: 0, y: 0, width: 20, height: hh)
        chevron.center = CGPoint(x: rect.maxX - 10, y: rect.minY + hh / 2)
        guard open else { return }
        var y = rect.minY + hh + 8
        for k in kids {
            let s = k.measure(MUProposal(rect.width))
            k.place(CGRect(x: rect.minX + (rect.width - s.width) * alignX, y: y, width: s.width, height: s.height))
            y += s.height + gap
        }
    }
}
