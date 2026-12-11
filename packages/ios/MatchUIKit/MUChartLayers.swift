import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

// A single line chart's extra layers: coloured stretches (`segments`), horizontal bands (`bands`) and the
// scrub (a guide, a dot and a callout under the finger, `scrubLabels`, reported through `scrubAction`).
// The scrub yields to the page: a drag that turns out vertical is the scroll's, not the chart's.

/// Where a single line's points sit in the canvas.
struct MUChartLineGeom {
    let count: Int
    let minV: Double
    let maxV: Double
    let padY: CGFloat
    let plotW: CGFloat
    let plotH: CGFloat

    func x(_ i: Int) -> CGFloat { count > 1 ? plotW * CGFloat(i) / CGFloat(count - 1) : 0 }

    func y(_ v: Double) -> CGFloat {
        let c = min(max(v, minV), maxV)
        return padY + plotH * (1 - CGFloat((c - minV) / max(maxV - minV, 1e-6)))
    }

    /// The point nearest to view x.
    func index(atX px: CGFloat) -> Int {
        guard count > 1, plotW > 0 else { return 0 }
        let i = Int((min(max(px, 0), plotW) / plotW * CGFloat(count - 1)).rounded())
        return min(max(i, 0), count - 1)
    }
}

extension MUChartCanvas: UIGestureRecognizerDelegate {
    // MARK: bands and segments

    func drawBands(_ chart: MatchChart, geom: MUChartLineGeom, ctx: CGContext) {
        guard let bands = chart.bands, !bands.isEmpty else { return }
        for b in bands {
            let top = geom.y(max(b.from, b.to)), bottom = geom.y(min(b.from, b.to))
            guard bottom - top > 0.5 else { continue }
            let base = MU.color(b.color) ?? accent
            ctx.setFillColor(MU.cg(MU.cg(base).alpha >= 0.99 ? base.withAlphaComponent(0.12) : base))
            ctx.fill(CGRect(x: 0, y: top, width: geom.plotW, height: bottom - top))
            if let label = b.label, !label.isEmpty {
                let a: [NSAttributedString.Key: Any] = [.font: MU.font(size: 10, weight: .medium, monoDigits: true),
                                                        .foregroundColor: UIColor.secondaryLabel]
                let sz = (label as NSString).size(withAttributes: a)
                guard sz.height <= bottom - top + 2 else { continue }
                (label as NSString).draw(at: CGPoint(x: geom.plotW - sz.width - 4, y: top + 1), withAttributes: a)
            }
        }
    }

    /// The area under each stretch, in the stretch's colour as given.
    func fillSegments(_ segments: [MatchChartSegment], pts: [Double], geom: MUChartLineGeom, ctx: CGContext) {
        let floor = geom.padY + geom.plotH
        for seg in segments {
            let lo = max(0, seg.from), hi = min(pts.count - 1, seg.to)
            guard hi > lo, let col = MU.color(seg.color) else { continue }
            let path = CGMutablePath()
            path.move(to: CGPoint(x: geom.x(lo), y: floor))
            for i in lo...hi { path.addLine(to: CGPoint(x: geom.x(i), y: geom.y(pts[i]))) }
            path.addLine(to: CGPoint(x: geom.x(hi), y: floor))
            path.closeSubpath()
            ctx.addPath(path)
            ctx.setFillColor(MU.cg(col))
            ctx.fillPath()
        }
    }

    /// The plain line where no stretch covers it (a stretch draws its own part).
    func uncoveredLine(_ segments: [MatchChartSegment], pts: [Double], geom: MUChartLineGeom) -> CGPath {
        var covered = [Bool](repeating: false, count: max(pts.count - 1, 0))
        for seg in segments {
            let lo = max(0, seg.from), hi = min(seg.to, covered.count)
            guard lo < hi else { continue }
            for e in lo..<hi { covered[e] = true }
        }
        let path = CGMutablePath()
        var open = false
        for (e, c) in covered.enumerated() {
            if c { open = false; continue }
            if !open { path.move(to: CGPoint(x: geom.x(e), y: geom.y(pts[e]))); open = true }
            path.addLine(to: CGPoint(x: geom.x(e + 1), y: geom.y(pts[e + 1])))
        }
        return path
    }

    /// The line over each stretch, in the stretch's colour at full strength.
    func strokeSegments(_ segments: [MatchChartSegment], pts: [Double], geom: MUChartLineGeom, width: CGFloat, ctx: CGContext) {
        for seg in segments {
            let lo = max(0, seg.from), hi = min(pts.count - 1, seg.to)
            guard hi > lo, let col = MU.color(seg.color) else { continue }
            let path = CGMutablePath()
            path.move(to: CGPoint(x: geom.x(lo), y: geom.y(pts[lo])))
            for i in (lo + 1)...hi { path.addLine(to: CGPoint(x: geom.x(i), y: geom.y(pts[i]))) }
            ctx.saveGState()
            ctx.addPath(path)
            ctx.setStrokeColor(MU.cg(col.withAlphaComponent(1)))
            ctx.setLineWidth(seg.dash == true ? max(1, width * 0.8) : width)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            if seg.dash == true { ctx.setLineDash(phase: 0, lengths: [4, 4]) }
            ctx.strokePath()
            ctx.restoreGState()
        }
    }

    /// The colour the line has at point i.
    private func color(at i: Int, _ chart: MatchChart) -> UIColor {
        for seg in (chart.segments ?? []).reversed() where i >= seg.from && i <= seg.to {
            if let c = MU.color(seg.color) { return c.withAlphaComponent(1) }
        }
        return accent
    }

    // MARK: scrub

    func drawScrub(_ chart: MatchChart, index i: Int, pts: [Double], geom: MUChartLineGeom, ctx: CGContext) {
        let p = CGPoint(x: geom.x(i), y: geom.y(pts[i]))
        let ink = color(at: i, chart)
        ctx.saveGState()
        ctx.setStrokeColor(MU.cg(UIColor.label.withAlphaComponent(0.4)))
        ctx.setLineWidth(1)
        ctx.move(to: CGPoint(x: p.x, y: 0)); ctx.addLine(to: CGPoint(x: p.x, y: bounds.height))
        ctx.strokePath()
        ctx.restoreGState()
        ctx.setFillColor(MU.cg(ink.withAlphaComponent(0.22)))
        ctx.fillEllipse(in: CGRect(x: p.x - 9, y: p.y - 9, width: 18, height: 18))
        ctx.setFillColor(MU.cg(ink))
        ctx.fillEllipse(in: CGRect(x: p.x - 4, y: p.y - 4, width: 8, height: 8))
        guard let labels = chart.scrubLabels, labels.indices.contains(i), !labels[i].isEmpty else { return }
        drawCallout(labels[i], at: p, ctx: ctx)
    }

    /// An always-dark bubble with white words over the point (under it when there is no room above),
    /// kept inside the chart's width.
    private func drawCallout(_ text: String, at p: CGPoint, ctx: CGContext) {
        let a: [NSAttributedString.Key: Any] = [.font: MU.font(size: 12, weight: .bold, monoDigits: true), .foregroundColor: UIColor.white]
        let s = text as NSString
        let size = s.boundingRect(with: CGSize(width: bounds.width - 16, height: .greatestFiniteMagnitude),
                                  options: [.usesLineFragmentOrigin], attributes: a, context: nil).size
        let w = ceil(size.width) + 16, h = ceil(size.height) + 10
        var y = p.y - 14 - h
        if y < 0 { y = min(p.y + 14, bounds.height - h) }
        let x = min(max(p.x - w / 2, 0), max(bounds.width - w, 0))
        let box = CGRect(x: x, y: y, width: w, height: h)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 2), blur: 4, color: UIColor.black.withAlphaComponent(0.3).cgColor)
        ctx.setFillColor(UIColor(red: 0x1B / 255, green: 0x1F / 255, blue: 0x1C / 255, alpha: 1).cgColor)
        ctx.addPath(UIBezierPath(roundedRect: box, cornerRadius: 6).cgPath)
        ctx.fillPath()
        ctx.restoreGState()
        s.draw(with: box.insetBy(dx: 8, dy: 5), options: [.usesLineFragmentOrigin], attributes: a, context: nil)
    }

    func configureScrub(_ chart: MatchChart, ctx: MUContext) {
        let on = chart.scrubs && chart.kind != "bars" && (chart.series ?? []).isEmpty && chart.selectAction == nil
        if on {
            if scrubPress.view == nil { addGestureRecognizer(scrubPress) }
            let action = chart.scrubAction
            onScrub = action.map { a in { i in ctx.onTap(a, String(i)) } }
        } else {
            if scrubPress.view != nil { removeGestureRecognizer(scrubPress) }
            onScrub = nil
            scrubIndex = nil
        }
    }

    func makeScrubPress() -> UILongPressGestureRecognizer {
        let press = UILongPressGestureRecognizer(target: self, action: #selector(scrubbed(_:)))
        press.minimumPressDuration = 0
        press.allowableMovement = .greatestFiniteMagnitude
        press.cancelsTouchesInView = false
        press.delegate = self
        return press
    }

    @objc private func scrubbed(_ g: UILongPressGestureRecognizer) {
        let p = g.location(in: self)
        switch g.state {
        case .began:
            scrubStart = p
            scrubTo(p.x)
        case .changed:
            let dx = p.x - scrubStart.x, dy = p.y - scrubStart.y
            if abs(dy) > 10, abs(dy) > abs(dx) {
                // A vertical drag is the page's: let go, and stay let go for the rest of this touch.
                g.isEnabled = false
                g.isEnabled = true
                return
            }
            scrubTo(p.x)
        default:
            endScrub()
        }
    }

    private func scrubTo(_ x: CGFloat) {
        guard let geom = lineGeom, geom.count > 0 else { return }
        let i = geom.index(atX: x)
        guard i != scrubIndex else { return }
        scrubIndex = i
        setNeedsDisplay()
        onScrub?(i)
    }

    private func endScrub() {
        guard scrubIndex != nil else { return }
        scrubIndex = nil
        setNeedsDisplay()
        onScrub?(-1)
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        g === scrubPress
    }
}
