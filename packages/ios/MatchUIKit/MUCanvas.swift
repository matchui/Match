import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

/// Paints what `MUCanvasProgram.layout` gives: every decision about the drawing is made there.
final class MUCanvasView: UIView {
    private var program: MUCanvasProgram?
    private var items: [MUCanvasItem] = []
    private var laidSize: CGSize = .zero

    /// A backing store of 12 million pixels at most (about 48 MB): a taller canvas is drawn softer instead.
    private static let maxPixels: CGFloat = 12_000_000

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Lays the program out for a size and gives back the placed children's spots, in points.
    func show(_ p: MUCanvasProgram?, size: CGSize) -> [(x: CGFloat, y: CGFloat, ax: CGFloat, ay: CGFloat)] {
        if p != program || size != laidSize {
            program = p
            laidSize = size
            items = p?.layout(width: Double(size.width), height: Double(size.height)) ?? []
            fitScale()
            setNeedsDisplay()
        }
        return items.compactMap {
            guard case .placed(_, let x, let y, let ax, let ay) = $0 else { return nil }
            return (CGFloat(x), CGFloat(y), CGFloat(ax), CGFloat(ay))
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        fitScale()
    }

    private func fitScale() {
        guard window != nil, laidSize.width > 0, laidSize.height > 0 else { return }
        let scale = min(max(1, traitCollection.displayScale), (Self.maxPixels / (laidSize.width * laidSize.height)).squareRoot())
        if contentScaleFactor != scale { contentScaleFactor = scale }
    }

    private func path(_ d: MUCanvasPath) -> CGPath {
        let path = CGMutablePath()
        var i = 0
        func point() -> CGPoint { defer { i += 2 }; return CGPoint(x: d.n[i], y: d.n[i + 1]) }
        for c in d.c {
            switch c {
            case 77: path.move(to: point())
            case 76: path.addLine(to: point())
            case 67:
                let a = point(), b = point(), end = point()
                path.addCurve(to: end, control1: a, control2: b)
            default: path.closeSubpath()
            }
        }
        return path
    }

    /// Nil for a colour the theme doesn't know: that shape is left out, the rest is drawn.
    private func color(_ token: String) -> CGColor? {
        let picked = MUCanvasProgram.pick(token, dark: traitCollection.userInterfaceStyle == .dark)
        guard let c = MU.color(picked.color) else { return nil }
        let resolved = c.resolvedColor(with: traitCollection).cgColor
        return picked.alpha < 1 ? resolved.copy(alpha: resolved.alpha * CGFloat(picked.alpha)) : resolved
    }

    /// Paints the clipped area with a gradient of the program's.
    private func paint(_ ctx: CGContext, _ index: Int, _ at: [Double]) {
        guard let g = program?.gradients[index] else { return }
        let colors = g.colors.compactMap { color($0) }
        guard colors.count == g.colors.count else { return }
        // Offsets that never go back, as on Android.
        var last: CGFloat = 0
        let offsets = g.offsets.map { o -> CGFloat in last = max(last, min(max(CGFloat(o), 0), 1)); return last }
        guard let grad = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray, locations: offsets) else { return }
        let options: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        let start = CGPoint(x: at[0], y: at[1])
        if g.linear {
            ctx.drawLinearGradient(grad, start: start, end: CGPoint(x: at[2], y: at[3]), options: options)
        } else {
            ctx.drawRadialGradient(grad, startCenter: start, startRadius: 0, endCenter: start, endRadius: CGFloat(at[2]), options: options)
        }
    }

    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        for item in items {
            switch item {
            case .placed: break
            case .pop: ctx.restoreGState()
            case .clip(let d, let evenOdd):
                ctx.saveGState()
                ctx.addPath(path(d))
                ctx.clip(using: evenOdd ? .evenOdd : .winding)
            case .fill(let d, let evenOdd, let what, let opacity):
                let rule: CGPathFillRule = evenOdd ? .evenOdd : .winding
                ctx.saveGState()
                ctx.setAlpha(CGFloat(opacity))
                ctx.addPath(path(d))
                switch what {
                case .color(let token):
                    if let c = color(token) { ctx.setFillColor(c); ctx.fillPath(using: rule) }
                case .gradient(let i, let at):
                    ctx.clip(using: rule)
                    paint(ctx, i, at)
                }
                ctx.restoreGState()
            case .stroke(let d, let what, let w, let dash, let cap, let join, let miter, let opacity):
                ctx.saveGState()
                ctx.setAlpha(CGFloat(opacity))
                ctx.addPath(path(d))
                ctx.setLineWidth(CGFloat(w))
                ctx.setLineCap(cap == "r" ? .round : cap == "s" ? .square : .butt)
                ctx.setLineJoin(join == "r" ? .round : join == "b" ? .bevel : .miter)
                ctx.setMiterLimit(CGFloat(miter))
                if !dash.isEmpty { ctx.setLineDash(phase: 0, lengths: dash.map { CGFloat($0) }) }
                switch what {
                case .color(let token):
                    if let c = color(token) { ctx.setStrokeColor(c); ctx.strokePath() }
                case .gradient(let i, let at):
                    ctx.replacePathWithStrokedPath()
                    ctx.clip()
                    paint(ctx, i, at)
                }
                ctx.restoreGState()
            }
        }
    }
}

final class MUCanvasContent: MUContent {
    private let view = MUCanvasView()
    private var text: String?
    private var target: MUCanvasProgram?
    /// What is on screen: between two drawings while one becomes the other.
    private var now: MUCanvasProgram?
    private var before: MUCanvasProgram?
    private var link: CADisplayLink?
    private var started: CFTimeInterval = 0
    private var box: CGRect = .zero
    private var fixedW = false
    private var fixedH = false

    override init(host: MUNodeView) {
        super.init(host: host)
        host.addSubview(view)
    }

    deinit { link?.invalidate() }

    override func configure(_ node: MatchNode) {
        guard case .canvas(let c) = node.kind else { return }
        fixedW = node.w != nil
        fixedH = node.h != nil
        if text != c.program {
            text = c.program
            before = now
            target = MUCanvasProgram(c.program)
            now = target
            link?.invalidate()
            link = nil
            if let target, target.ms > 0, !UIAccessibility.isReduceMotionEnabled, before != nil || target.ops.contains(where: { $0.drawIn }) {
                now = target.moved(from: before, 0)
                started = 0
                let l = CADisplayLink(target: MUCanvasTick(self), selector: #selector(MUCanvasTick.step(_:)))
                l.add(to: .main, forMode: .common)
                link = l
            }
        }
        host.setKids(c.children ?? [], env: childEnv())
        if !box.isEmpty { show() }
    }

    fileprivate func tick(_ l: CADisplayLink) {
        guard let target else { return }
        // The clock starts when it is on screen, so a line drawn in is seen from its start.
        if started == 0 { started = l.timestamp }
        let t = min(1, (l.targetTimestamp - started) * 1000 / target.ms)
        now = target.moved(from: before, MUCanvasProgram.ease(t))
        show()
        if t >= 1 {
            l.invalidate()
            link = nil
            before = nil
        }
    }

    override func traitsChanged() { view.setNeedsDisplay() }
    override var greedyW: Bool { !fixedW }

    override func measure(_ p: MUProposal) -> CGSize {
        let vb = target?.viewBox
        let w = p.w ?? CGFloat(vb?[2] ?? 0)
        if fixedH, let h = p.h { return CGSize(width: w, height: h) }
        guard let vb else { return CGSize(width: w, height: 0) }
        return CGSize(width: w, height: w * CGFloat(vb[3] / vb[2]))
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        box = rect
        view.frame = rect
        show()
    }

    private func show() {
        let spots = view.show(now, size: box.size)
        for (i, kid) in kids.enumerated() {
            kid.isHidden = i >= spots.count
            guard i < spots.count else { continue }
            let at = spots[i]
            let s = kid.measure(MUProposal(box.width, nil))
            kid.place(CGRect(x: box.minX + at.x - s.width * at.ax, y: box.minY + at.y - s.height * at.ay, width: s.width, height: s.height))
        }
    }
}

/// `CADisplayLink` keeps its target, so the content cannot be it.
@MainActor private final class MUCanvasTick: NSObject {
    private weak var content: MUCanvasContent?
    init(_ content: MUCanvasContent) { self.content = content }
    @objc func step(_ link: CADisplayLink) {
        if let content { content.tick(link) } else { link.invalidate() }
    }
}
