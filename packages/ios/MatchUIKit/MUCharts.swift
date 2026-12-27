import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

// Hand-drawn charts (Swift Charts is a SwiftUI framework): bar, ring, line/area, bars, multi-series, pie/donut,
// with drag selection reporting the nearest x index. A single line also takes coloured stretches, bands
// and a scrub callout (MUChartLayers.swift).

final class MUChartCanvas: UIView {
    var chart: MatchChart?
    var accent: UIColor = .systemGreen
    var track: UIColor = .systemGray
    var selected: Int?
    var onSelect: ((Int) -> Void)?
    /// The scrubbed point's index (nil: no finger down), and what hears it change (-1: lifted).
    var scrubIndex: Int?
    var onScrub: ((Int) -> Void)?
    /// The single line's geometry from the last draw: the scrub maps a finger to a point with it.
    var lineGeom: MUChartLineGeom?
    lazy var scrubPress: UILongPressGestureRecognizer = makeScrubPress()
    var scrubStart = CGPoint.zero
    /// Plot rect inside bounds for kinds that draw their own axes.
    private var plot = CGRect.zero
    private var count = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
    }

    required init?(coder: NSCoder) { fatalError() }

    private var palette: [UIColor] { [accent, .systemBlue, .systemOrange, .systemPurple, .systemPink, .systemTeal] }

    private func axisFont() -> UIFont { MU.font(size: 10, weight: .regular) }

    private func text(_ s: String, at p: CGPoint, anchor: CGPoint, color: UIColor = .secondaryLabel, font: UIFont? = nil) {
        let f = font ?? axisFont()
        let a: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: color]
        let size = (s as NSString).size(withAttributes: a)
        (s as NSString).draw(at: CGPoint(x: p.x - size.width * anchor.x, y: p.y - size.height * anchor.y), withAttributes: a)
    }

    override func draw(_ rect: CGRect) {
        guard let chart, let ctx = UIGraphicsGetCurrentContext() else { return }
        count = 0
        lineGeom = nil
        let kind = chart.kind ?? "line"
        let size = bounds.size
        switch kind {
        case "bar":
            let v = CGFloat(min(max(chart.value ?? 0, 0), 1))
            let r = size.height / 2
            ctx.setFillColor(MU.cg(track))
            UIBezierPath(roundedRect: bounds, cornerRadius: r).fill()
            if v > 0 {
                ctx.setFillColor(MU.cg(accent))
                UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: max(size.width * v, min(size.height, size.width * v)), height: size.height), cornerRadius: r).fill()
            }
        case "ring":
            let v = min(max(chart.value ?? 0, 0), 1)
            let sw = CGFloat(chart.strokeWidth ?? 7)
            let sweep = min(max(chart.sweep ?? 1.0, 0.1), 1.0)
            let startDeg = sweep < 0.99 ? (90.0 + (1.0 - sweep) * 180.0) : -90.0
            let start = CGFloat(startDeg * .pi / 180)
            let c = CGPoint(x: size.width / 2, y: size.height / 2)
            // The canvas is laid out half a stroke larger on every side: the circle itself spans the node's frame.
            let radius = min(size.width, size.height) / 2 - sw / 2 - 1 - sw / 2 + sw / 2
            ctx.setLineWidth(sw)
            ctx.setLineCap(.round)
            ctx.setStrokeColor(MU.cg(track))
            ctx.addArc(center: c, radius: radius, startAngle: start, endAngle: start + CGFloat(sweep) * 2 * .pi, clockwise: false)
            ctx.strokePath()
            if v > 0 {
                ctx.setStrokeColor(MU.cg(accent))
                ctx.addArc(center: c, radius: radius, startAngle: start, endAngle: start + CGFloat(v * sweep) * 2 * .pi, clockwise: false)
                ctx.strokePath()
            }
        case "pie", "donut":
            let pts = (chart.points ?? []).map { max(0, $0) }
            let total = pts.reduce(0, +)
            guard total > 0 else { return }
            let c = CGPoint(x: size.width / 2, y: size.height / 2)
            let outer = min(size.width, size.height) / 2
            let inner = kind == "donut" ? outer * 0.58 : 0
            var a = -CGFloat.pi / 2
            for (i, p) in pts.enumerated() where p > 0 {
                let span = CGFloat(p / total) * 2 * .pi
                // 1.5pt angular inset between sectors.
                let insetO = pts.count > 1 ? min(0.75 / outer, span / 4) : 0
                let insetI = pts.count > 1 && inner > 0 ? min(0.75 / inner, span / 4) : insetO
                let path = UIBezierPath()
                path.addArc(withCenter: c, radius: outer, startAngle: a + insetO, endAngle: a + span - insetO, clockwise: true)
                if inner > 0 {
                    path.addArc(withCenter: c, radius: inner, startAngle: a + span - insetI, endAngle: a + insetI, clockwise: false)
                } else {
                    path.addLine(to: c)
                }
                path.close()
                path.lineJoinStyle = .round
                let col = MU.cg(palette[i % palette.count])
                ctx.setFillColor(col)
                ctx.setStrokeColor(col)
                path.fill()
                if pts.count > 1 { path.lineWidth = 3; ctx.saveGState(); path.addClip(); path.stroke(); ctx.restoreGState() }
                a += span
            }
        default:
            if kind == "bars" || !(chart.series ?? []).isEmpty { drawSeries(chart, kind: kind, ctx: ctx) } else { drawLine(chart, kind: kind, ctx: ctx) }
        }
    }

    private static func nice(_ lo: Double, _ hi: Double, _ n: Int) -> [Double] {
        let span = max(hi - lo, 1e-9)
        let raw = span / Double(max(n, 1))
        let mag = pow(10, floor(log10(raw)))
        let norm = raw / mag
        let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag
        var out: [Double] = []
        var v = floor(lo / step) * step
        while v <= hi + step * 0.001 { if v >= lo - step * 0.001 { out.append(v) }; v += step }
        return out
    }

    private static func fmt(_ v: Double) -> String {
        if abs(v) >= 1000 { return String(format: "%g", (v / 100).rounded() / 10) + "K" }
        return v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v)
    }

    /// Multi-series lines/areas and bar charts with automatic axes, like Swift Charts' defaults.
    private func drawSeries(_ chart: MatchChart, kind: String, ctx: CGContext) {
        let series: [MatchChartSeries] = {
            if let s = chart.series, !s.isEmpty { return s }
            return [MatchChartSeries(name: "Series", points: chart.points ?? [], color: chart.color)]
        }()
        let n = series.map { $0.points.count }.max() ?? 0
        count = n
        guard n > 0 else { return }
        let all = series.flatMap { $0.points }
        var lo = min(all.min() ?? 0, 0), hi = max(all.max() ?? 1, 0)
        if kind != "bars" && chart.area != true && kind != "area" { lo = all.min() ?? 0 }
        let axes = chart.axis != "none"
        let ticks = axes ? Self.nice(lo, hi, 4) : []
        if let f = ticks.first, let l = ticks.last { lo = min(lo, f); hi = max(hi, l) }
        if hi - lo < 1e-9 { hi = lo + 1 }
        let size = bounds.size
        let right: CGFloat = axes ? 30 : 0
        let bottom: CGFloat = axes ? 18 : 0
        plot = CGRect(x: 0, y: axes ? 6 : 0, width: size.width - right, height: size.height - bottom - (axes ? 6 : 0))
        let yFor = { (v: Double) -> CGFloat in self.plot.maxY - self.plot.height * CGFloat((v - lo) / (hi - lo)) }
        let bars = kind == "bars"
        // Bars sit in bands; line points sit on band centres so selection maps the same way for both.
        let band = plot.width / CGFloat(bars ? n : max(n - 1, 1))
        let xFor = { (i: Int) -> CGFloat in bars ? self.plot.minX + band * (CGFloat(i) + 0.5) : self.plot.minX + band * CGFloat(i) }

        if axes {
            ctx.setLineWidth(0.5)
            ctx.setStrokeColor(MU.cg(UIColor.separator))
            for t in ticks {
                let y = MU.px(yFor(t))
                ctx.move(to: CGPoint(x: plot.minX, y: y)); ctx.addLine(to: CGPoint(x: plot.maxX, y: y))
                ctx.strokePath()
                text(Self.fmt(t), at: CGPoint(x: plot.maxX + 4, y: y), anchor: CGPoint(x: 0, y: 0.5))
            }
            let labels = chart.xLabels ?? []
            let every = max(1, Int(ceil(Double(n) / 6)))
            for i in stride(from: 0, to: n, by: every) {
                let s = i < labels.count ? labels[i] : String(i)
                text(s, at: CGPoint(x: xFor(i), y: plot.maxY + 4), anchor: CGPoint(x: i == 0 && !bars ? 0 : 0.5, y: 0))
            }
        }

        for (si, ser) in series.enumerated() {
            let col = MU.color(ser.color) ?? palette[si % palette.count]
            if bars {
                let groupW = band * 0.7
                let w = groupW / CGFloat(series.count)
                ctx.setFillColor(MU.cg(col))
                for (i, v) in ser.points.enumerated() {
                    let x = xFor(i) - groupW / 2 + w * CGFloat(si)
                    let y0 = yFor(0), y1 = yFor(v)
                    let r = CGRect(x: x, y: min(y0, y1), width: max(1, w - (series.count > 1 ? 1 : 0)), height: abs(y1 - y0))
                    UIBezierPath(roundedRect: r, cornerRadius: min(4, r.width / 2, r.height / 2)).fill()
                }
            } else if ser.points.count >= 1 {
                let path = CGMutablePath()
                for (i, v) in ser.points.enumerated() {
                    let p = CGPoint(x: xFor(i), y: yFor(v))
                    if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
                }
                if chart.area == true || kind == "area" {
                    let area = path.mutableCopy()!
                    area.addLine(to: CGPoint(x: xFor(ser.points.count - 1), y: yFor(lo)))
                    area.addLine(to: CGPoint(x: xFor(0), y: yFor(lo)))
                    area.closeSubpath()
                    ctx.addPath(area)
                    ctx.setFillColor(MU.cg(col.withAlphaComponent(0.22)))
                    ctx.fillPath()
                }
                ctx.addPath(path)
                ctx.setStrokeColor(MU.cg(col))
                ctx.setLineWidth(CGFloat(chart.strokeWidth ?? 2))
                ctx.setLineCap(.round)
                ctx.setLineJoin(.round)
                ctx.strokePath()
            }
        }
        if let sel = selected, sel >= 0, sel < n {
            ctx.setStrokeColor(MU.cg(UIColor.label.withAlphaComponent(0.35)))
            ctx.setLineWidth(1)
            ctx.setLineDash(phase: 0, lengths: [3, 3])
            ctx.move(to: CGPoint(x: xFor(sel), y: plot.minY)); ctx.addLine(to: CGPoint(x: xFor(sel), y: plot.maxY))
            ctx.strokePath()
        }
    }

    /// Single-series sparkline/line/area: the same geometry as the SwiftUI Canvas path.
    private func drawLine(_ chart: MatchChart, kind: String, ctx: CGContext) {
        let pts = chart.points ?? []
        guard !pts.isEmpty else { return }
        let size = bounds.size
        var minV = pts.min() ?? 0
        var maxV = pts.max() ?? 1
        if case .range(let lo, let hi) = chart.domain {
            minV = lo; maxV = hi
        } else if chart.domain == .padded {
            let rawSpan = max(maxV - minV, 1e-6)
            minV -= rawSpan * 0.1
            maxV += rawSpan * 0.1
        }
        let padY: CGFloat = 10
        let plotW = max(0, size.width - 6)
        let plotH = max(0, size.height - padY * 2)
        let gridCount = chart.grid ?? 3
        let geom = MUChartLineGeom(count: pts.count, minV: minV, maxV: maxV, padY: padY, plotW: plotW, plotH: plotH)
        lineGeom = geom
        drawBands(chart, geom: geom, ctx: ctx)
        if chart.axis != "none" {
            ctx.saveGState()
            ctx.setStrokeColor(MU.cg(track))
            ctx.setLineWidth(1)
            ctx.setLineDash(phase: 0, lengths: [3, 4])
            for i in 0..<gridCount {
                let y = padY + plotH * CGFloat(i) / CGFloat(max(gridCount - 1, 1))
                ctx.move(to: CGPoint(x: 0, y: y)); ctx.addLine(to: CGPoint(x: plotW, y: y))
            }
            ctx.strokePath()
            ctx.setLineDash(phase: 0, lengths: [])
            ctx.move(to: CGPoint(x: plotW, y: padY)); ctx.addLine(to: CGPoint(x: plotW, y: padY + plotH))
            ctx.strokePath()
            ctx.restoreGState()
        }
        let line = CGMutablePath()
        var last = CGPoint.zero
        for (idx, raw) in pts.enumerated() {
            last = CGPoint(x: geom.x(idx), y: geom.y(raw))
            if idx == 0 { line.move(to: last) } else { line.addLine(to: last) }
        }
        let segments = chart.segments ?? []
        if (chart.area == true || kind == "area") && !segments.isEmpty {
            fillSegments(segments, pts: pts, geom: geom, ctx: ctx)
        } else if chart.area == true || kind == "area" {
            let area = line.mutableCopy()!
            area.addLine(to: CGPoint(x: plotW, y: padY + plotH))
            area.addLine(to: CGPoint(x: 0, y: padY + plotH))
            area.closeSubpath()
            ctx.saveGState()
            ctx.addPath(area)
            ctx.clip()
            let cols = [MU.cg(accent.withAlphaComponent(0.25)), MU.cg(accent.withAlphaComponent(0))] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: cols, locations: nil) {
                ctx.drawLinearGradient(g, start: CGPoint(x: 0, y: padY), end: CGPoint(x: 0, y: padY + plotH), options: [])
            }
            ctx.restoreGState()
        }
        ctx.addPath(segments.isEmpty ? line : uncoveredLine(segments, pts: pts, geom: geom))
        ctx.setStrokeColor(MU.cg(accent))
        ctx.setLineWidth(CGFloat(chart.strokeWidth ?? 2))
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.strokePath()
        strokeSegments(segments, pts: pts, geom: geom, width: CGFloat(chart.strokeWidth ?? 2), ctx: ctx)
        if let i = selected, onSelect != nil, pts.indices.contains(i) {
            ctx.setStrokeColor(MU.cg(UIColor.label.withAlphaComponent(0.35)))
            ctx.setLineWidth(1)
            ctx.setLineDash(phase: 0, lengths: [3, 3])
            ctx.move(to: CGPoint(x: geom.x(i), y: padY))
            ctx.addLine(to: CGPoint(x: geom.x(i), y: padY + plotH))
            ctx.strokePath()
        }
        if let i = scrubIndex, pts.indices.contains(i) {
            drawScrub(chart, index: i, pts: pts, geom: geom, ctx: ctx)
        } else if chart.dot ?? false {
            ctx.setFillColor(MU.cg(accent.withAlphaComponent(0.18)))
            ctx.fillEllipse(in: CGRect(x: last.x - 13, y: last.y - 13, width: 26, height: 26))
            ctx.setFillColor(MU.cg(accent))
            ctx.fillEllipse(in: CGRect(x: last.x - 4.2, y: last.y - 4.2, width: 8.4, height: 8.4))
        }
    }

    // MARK: selection

    private func select(_ touches: Set<UITouch>) {
        if let x = touches.first?.location(in: self).x { select(x: x) }
    }

    /// Selects the point nearest to x (view coordinates) and reports its index; a drag calls this for every move.
    func select(x: CGFloat) {
        guard onSelect != nil else { return }
        // A selectable line uses exactly the same domain, labels and insets as a static line.
        if let geom = lineGeom {
            let idx = geom.index(atX: x)
            if idx != selected { selected = idx; setNeedsDisplay(); onSelect?(idx) }
            return
        }
        guard count > 0, plot.width > 0 else { return }
        let bars = chart?.kind == "bars"
        let band = plot.width / CGFloat(bars ? count : max(count - 1, 1))
        let i = bars ? Int(((x - plot.minX) / band).rounded(.down)) : Int(((x - plot.minX) / band).rounded())
        let idx = min(max(i, 0), count - 1)
        if idx != selected { selected = idx; setNeedsDisplay(); onSelect?(idx) }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) { if onSelect != nil { select(touches) } else { super.touchesBegan(touches, with: event) } }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) { if onSelect != nil { select(touches) } else { super.touchesMoved(touches, with: event) } }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        if onSelect != nil { selected = nil; setNeedsDisplay() } else { super.touchesEnded(touches, with: event) }
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        if onSelect != nil { selected = nil; setNeedsDisplay() } else { super.touchesCancelled(touches, with: event) }
    }
}

final class MUChartContent: MUContent {
    private let canvas = MUChartCanvas()
    private var chart: MatchChart?
    private var kind = "line"
    private var yLabels: [UILabel] = []
    private var xLabels: [UILabel] = []

    override init(host: MUNodeView) {
        super.init(host: host)
        host.addSubview(canvas)
    }

    override var ignoresSurface: Bool { true }

    private var simpleLine: Bool {
        guard let c = chart else { return false }
        return !(kind == "bar" || kind == "ring" || kind == "pie" || kind == "donut" || kind == "bars" || !(c.series ?? []).isEmpty)
    }

    private func labels(_ texts: [String], into store: inout [UILabel], mono: Bool) {
        while store.count > texts.count { store.removeLast().removeFromSuperview() }
        while store.count < texts.count {
            let l = UILabel()
            l.textColor = .secondaryLabel
            host.addSubview(l)
            store.append(l)
        }
        for (i, t) in texts.enumerated() {
            store[i].text = t
            store[i].font = MU.font(size: 12, weight: .medium, monoDigits: mono)
        }
    }

    override func configure(_ node: MatchNode) {
        guard case .chart(let c) = node.kind else { return }
        chart = c
        kind = c.kind ?? "line"
        canvas.chart = c
        canvas.accent = MU.color(c.color) ?? MU.tone(node.tone) ?? MU.theme.tint ?? UIColor(red: 0.62, green: 0.91, blue: 0.44, alpha: 1)
        canvas.track = MU.color(c.bg) ?? MU.theme.surfaces["line"] ?? UIColor.label.withAlphaComponent(0.14)
        let interactive = kind != "bar" && kind != "ring" && kind != "pie" && kind != "donut" && (!simpleLine || c.selectAction != nil)
        if interactive {
            let ctx = ctx
            let action = c.selectAction
            canvas.onSelect = { i in if let action { ctx.onTap(action, String(i)) } }
        } else { canvas.onSelect = nil }
        canvas.configureScrub(c, ctx: ctx)
        canvas.isUserInteractionEnabled = interactive || c.scrubs
        canvas.setNeedsDisplay()
        let axes = simpleLine && c.axis != "none"
        labels(axes ? (c.yLabels ?? []) : [], into: &yLabels, mono: true)
        labels(axes ? (c.xLabels ?? []) : [], into: &xLabels, mono: false)
        host.setKids(kind == "ring" ? (c.children ?? []) : [], env: childEnv())
    }

    override var greedyW: Bool { kind != "ring" }

    private var yLabelW: CGFloat {
        yLabels.reduce(0) { max($0, MU.textSize($1.text ?? "", font: $1.font, width: nil, lines: 1).width) }
    }

    override func measure(_ p: MUProposal) -> CGSize {
        guard let c = chart else { return .zero }
        switch kind {
        case "bar": return CGSize(width: p.w ?? 120, height: c.h.map { CGFloat($0) } ?? MU.theme.barHeight)
        case "ring":
            let s = CGFloat(c.size ?? 72)
            return CGSize(width: s, height: s)
        case "pie", "donut": return CGSize(width: p.w ?? 160, height: CGFloat(c.size ?? c.h ?? 160))
        default:
            if !simpleLine { return CGSize(width: p.w ?? 240, height: CGFloat(c.h ?? 160)) }
            var h = CGFloat(c.h ?? 150)
            if !xLabels.isEmpty { h += 8 + MU.font(size: 12, weight: .medium).lineHeight }
            return CGSize(width: p.w ?? 240, height: h)
        }
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        guard let c = chart else { return }
        if kind == "ring" {
            let sw = CGFloat(c.strokeWidth ?? 7)
            canvas.frame = rect.insetBy(dx: -sw / 2 - 1, dy: -sw / 2 - 1)
            var total: CGFloat = 0
            let sizes = kids.map { $0.measure(MUProposal(rect.width)) }
            for s in sizes { total += s.height }
            total += 2 * CGFloat(max(0, kids.count - 1))
            var y = rect.midY - total / 2
            for (i, k) in kids.enumerated() {
                k.place(CGRect(x: rect.midX - sizes[i].width / 2, y: y, width: sizes[i].width, height: sizes[i].height))
                y += sizes[i].height + 2
            }
            return
        }
        guard simpleLine else { canvas.frame = rect; return }
        let h = CGFloat(c.h ?? 150)
        let yw = yLabels.isEmpty ? 0 : yLabelW + 8
        canvas.frame = CGRect(x: rect.minX, y: rect.minY, width: rect.width - yw, height: h)
        if !yLabels.isEmpty {
            let lh = yLabels[0].font.lineHeight
            for (i, l) in yLabels.enumerated() {
                let t = yLabels.count > 1 ? CGFloat(i) / CGFloat(yLabels.count - 1) : 0.5
                let w = MU.textSize(l.text ?? "", font: l.font, width: nil, lines: 1).width
                l.frame = CGRect(x: rect.maxX - w, y: rect.minY + (h - lh) * t, width: w, height: lh)
            }
        }
        if !xLabels.isEmpty {
            let lh = xLabels[0].font.lineHeight
            let span = rect.width - 34
            for (i, l) in xLabels.enumerated() {
                let w = MU.textSize(l.text ?? "", font: l.font, width: nil, lines: 1).width
                let t = xLabels.count > 1 ? CGFloat(i) / CGFloat(xLabels.count - 1) : 0.5
                l.frame = CGRect(x: rect.minX + (span - w) * t, y: rect.minY + h + 8, width: w, height: lh)
            }
        }
    }
}
