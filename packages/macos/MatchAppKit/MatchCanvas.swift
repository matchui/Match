import AppKit
import CoreText

/// A lightweight display tree for the static, single-line subset of Match.
/// Geometry is local to each box, so the same layout can move with the scroll view.
@MainActor final class MatchBox {
    var frame = CGRect.zero
    private var children: [MatchBox] = []
    private var line: CTLine?
    private var baseline: CGFloat = 0
    private let fill: CGColor?
    private let radius: CGFloat
    private let label: String?
    private var lineX: CGFloat = 0

    private static func color(_ hex: String?) -> CGColor? {
        guard let hex, hex.count == 7, hex.first == "#", let n = Int(hex.dropFirst(), radix: 16) else { return nil }
        return CGColor(srgbRed: CGFloat(n >> 16) / 255, green: CGFloat((n >> 8) & 255) / 255,
                       blue: CGFloat(n & 255) / 255, alpha: 1)
    }

    init(_ node: MatchNode, width: CGFloat, truncateMiddle: Bool = false) {
        fill = Self.color(node.bg)
        radius = CGFloat(node.radius ?? 0)
        let x = CGFloat(node.padX ?? node.pad ?? 0)
        let y = CGFloat(node.padY ?? node.pad ?? 0)
        let fixedW = node.w.map { CGFloat($0) }
        let fixedH = node.h.map { CGFloat($0) }
        let available = max(0, (fixedW ?? width) - 2 * x)
        let expand = node.fill == true || (node.flex ?? 0) > 0
        let horizontal: Bool, nodes: [MatchNode], gap: CGFloat, align: String?
        switch node.kind {
        case .text(let t):
            let font = NSFont.systemFont(ofSize: CGFloat(t.size ?? 14), weight: t.weight == "semibold" ? .semibold : t.weight == "medium" ? .medium : .regular)
            let value = t.literal ?? ""
            label = value
            let string = NSAttributedString(string: value, attributes: [
                .font: font, .foregroundColor: Self.color(t.color).flatMap(NSColor.init(cgColor:)) ?? NSColor.labelColor,
            ])
            let text = CTLineCreateWithAttributedString(string)
            let intrinsic = ceil(CTLineGetTypographicBounds(text, nil, nil, nil))
            let w = fixedW ?? (expand ? width : min(width, intrinsic + 2 * x))
            let h = fixedH ?? (ceil(font.ascender - font.descender + font.leading) + 2 * y)
            frame.size = CGSize(width: w, height: h)
            baseline = round((h + font.ascender + font.descender) / 2)
            let slack = max(0, w - 2 * x - intrinsic)
            lineX = x + (t.align == "trailing" ? slack : t.align == "center" ? slack / 2 : 0)
            line = text
            if intrinsic > available {
                let token = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: string.attributes(at: 0, effectiveRange: nil)))
                line = CTLineCreateTruncatedLine(text, available, truncateMiddle ? .middle : .end, token)
            }
            return
        case .row(let r):
            horizontal = true
            nodes = r.children ?? []
            gap = CGFloat(r.gap ?? 0)
            align = r.valign
        case .stack(let s):
            horizontal = false
            nodes = s.children ?? []
            gap = CGFloat(s.gap ?? 0)
            align = s.align
        default:
            preconditionFailure("Unsupported primitive in the AppKit static renderer")
        }
        label = nil
        // Measure intrinsic children first. Remaining space is split between
        // flex children and empty, undecorated stacks (Match spacers).
        var measured = [MatchBox?](repeating: nil, count: nodes.count)
        var used = gap * CGFloat(max(0, nodes.count - 1))
        var cross: CGFloat = 0
        var flexible = 0
        for (i, n) in nodes.enumerated() {
            if case .stack(let s) = n.kind, s.children?.isEmpty != false,
               n.bg == nil, n.w == nil, n.h == nil { flexible += 1; continue }
            if horizontal && (n.flex ?? 0) > 0 { flexible += 1; continue }
            let b = MatchBox(n, width: available)
            measured[i] = b
            used += horizontal ? b.frame.width : b.frame.height
            cross = max(cross, horizontal ? b.frame.height : b.frame.width)
        }
        let extent = horizontal ? available : (fixedH.map { max(0, $0 - 2 * y) } ?? used)
        let share = flexible == 0 ? 0 : max(0, extent - used) / CGFloat(flexible)
        if horizontal && flexible > 0 {
            for i in nodes.indices where measured[i] == nil && (nodes[i].flex ?? 0) > 0 {
                let b = MatchBox(nodes[i], width: share)
                measured[i] = b
                cross = max(cross, b.frame.height)
            }
        }
        let main = used + share * CGFloat(flexible)
        frame.size.width = fixedW ?? (expand ? width : (horizontal ? main : cross) + 2 * x)
        frame.size.height = fixedH ?? (horizontal ? cross : main) + 2 * y
        var cursor = horizontal ? x : y + max(0, extent - main) / 2
        for b in measured {
            guard let b else { cursor += share + gap; continue }
            if horizontal {
                let free = frame.height - 2 * y - b.frame.height
                b.frame.origin = CGPoint(x: cursor, y: y + (align == "bottom" ? free : align == "top" ? 0 : free / 2))
                cursor += b.frame.width + gap
            } else {
                let free = frame.width - 2 * x - b.frame.width
                b.frame.origin = CGPoint(x: x + (align == "center" ? free / 2 : align == "trailing" ? free : 0), y: cursor)
                cursor += b.frame.height + gap
            }
            children.append(b)
        }
    }

    func contains(_ text: String) -> Bool {
        label == text && line != nil || children.contains { $0.contains(text) }
    }

    func draw(_ ctx: CGContext, at origin: CGPoint) {
        let rect = frame.offsetBy(dx: origin.x, dy: origin.y)
        if let fill {
            ctx.setFillColor(fill)
            if radius > 0 {
                ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
                ctx.fillPath()
            } else { ctx.fill(rect) }
        }
        if let line {
            ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
            ctx.textPosition = CGPoint(x: rect.minX + lineX, y: rect.minY + baseline)
            CTLineDraw(line, ctx)
        }
        for child in children { child.draw(ctx, at: rect.origin) }
    }
}

/// A flipped AppKit document view with a static column and optional fixed-height
/// rows. Only the mounted range has text lines and geometry.
@MainActor public final class MatchCanvas: NSView {
    public override var isFlipped: Bool { true }
    private var column: [MatchBox] = []
    private var source: [MatchNode] = []
    private var measuredWidth: CGFloat = -1
    func columnBox(at index: Int) -> MatchBox { column[index] }
    private var rows: [Int: MatchBox] = [:]
    private var range = 0..<0
    private var count = 0
    private var rowHeight: CGFloat = 1
    private var provide: ((Range<Int>) -> [MatchNode])?
    private(set) var top: CGFloat = 0
    var mounted: Range<Int> { range }
    func contains(_ text: String, inRow i: Int) -> Bool { rows[i]?.contains(text) == true }

    public func set(_ nodes: [MatchNode], width: CGFloat, count: Int = 0, rowHeight: CGFloat = 1,
                    provide: ((Range<Int>) -> [MatchNode])? = nil) {
        precondition(width > 0 && count >= 0 && rowHeight > 0 && (count == 0 || provide != nil))
        updateColumn(nodes, width: width)
        self.count = count
        self.rowHeight = rowHeight
        self.provide = provide
        if provide != nil { needsDisplay = true }
        setFrameSize(NSSize(width: width, height: top + CGFloat(count) * rowHeight))
    }

    /// Update only the content when the enclosing layout owns the frame.
    /// A new provider may return different data even for the same range.
    public func updateColumn(_ nodes: [MatchNode], width: CGFloat) {
        precondition(width > 0 && width.isFinite)
        let sameWidth = measuredWidth == width
        guard !sameWidth || nodes != source || provide != nil else { return }
        if provide != nil {
            provide = nil
            count = 0
            rows.removeAll()
            range = 0..<0
            needsDisplay = true
        }
        var y: CGFloat = 0
        var next: [MatchBox] = []
        next.reserveCapacity(nodes.count)
        for (index, node) in nodes.enumerated() {
            let old = index < column.count ? column[index] : nil
            let reuse = sameWidth && old != nil && source[index] == node
            let box: MatchBox
            if reuse, let old {
                box = old
            } else {
                box = MatchBox(node, width: width)
            }
            if !reuse || box.frame.minY != y {
                if let old { setNeedsDisplay(old.frame) }
                box.frame.origin.y = y
                setNeedsDisplay(box.frame)
            }
            next.append(box)
            y += box.frame.height
        }
        for old in column.dropFirst(nodes.count) { setNeedsDisplay(old.frame) }
        source = nodes
        column = next
        measuredWidth = width
        top = y
    }

    func prepare(_ viewport: CGRect) {
        guard let provide else { return }
        let next = MatchRowWindow.indices(in: viewport, top: top, height: rowHeight, count: count)
        guard next != range else { return }
        for i in range where !next.contains(i) { rows[i] = nil }
        MatchRowWindow.missing(in: next, from: range) { batch in
            let nodes = provide(batch)
            precondition(nodes.count == batch.count)
            for (index, node) in zip(batch, nodes) { rows[index] = MatchBox(node, width: bounds.width) }
        }
        range = next
    }

    public override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        prepare(visibleRect)
        for box in column where dirtyRect.intersects(box.frame) { box.draw(ctx, at: .zero) }
        for i in range {
            let y = top + CGFloat(i) * rowHeight
            if y < dirtyRect.maxY && y + rowHeight > dirtyRect.minY {
                rows[i]?.draw(ctx, at: CGPoint(x: 0, y: y))
            }
        }
    }
}
