import AppKit

/// Draw a host-positioned batch of single-line rows in one AppKit view.
/// Coordinates are local and flipped. The host owns selection and commands.
/// Keep a measured box when a row moves or its siblings change.
@MainActor
public final class MatchRowSurface: NSView {
    /// A trailing caption or tinted badge. A row reserves at most half its text area.
    public struct Accessory: Equatable {
        let text: String
        let font: NSFont
        let color: NSColor
        let fill: NSColor?
        let accent: NSColor?

        public init(_ text: String, font: NSFont, color: NSColor, fill: NSColor? = nil, accent: NSColor? = nil) {
            self.text = text
            self.font = font
            self.color = color
            self.fill = fill
            self.accent = accent
        }
    }

    private struct Caption {
        let label: NSAttributedString
        let width: CGFloat
        let height: CGFloat
        let pad: CGFloat

        init?(_ accessory: Accessory?, available: CGFloat) {
            guard let accessory, !accessory.text.isEmpty, available >= 48 else { return nil }
            pad = accessory.accent != nil ? 7 : (accessory.fill != nil ? 5 : 0)
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = .byTruncatingTail
            label = NSAttributedString(string: accessory.text, attributes: [
                .font: accessory.font, .foregroundColor: accessory.color, .paragraphStyle: style
            ])
            let size = label.size()
            width = min(floor(available / 2), ceil(size.width) + 2 * pad)
            height = ceil(size.height)
        }
    }

    public struct Row: Equatable {
        public let id: UUID
        let y, height, size, iconSize: CGFloat
        let title, letter, color: String
        let image: NSImage?
        let dim: Bool
        let background: NSColor?
        let radius: CGFloat
        let accessory: Accessory?
        let truncateMiddle: Bool
        var inset: CGFloat { letter.isEmpty && image == nil ? 0 : iconSize + 8 }

        public init(id: UUID, y: CGFloat, height: CGFloat, title: String,
                    size: CGFloat, color: String, image: NSImage? = nil,
                    letter: String = "", iconSize: CGFloat = 15, dim: Bool = false,
                    background: NSColor? = nil, radius: CGFloat = 0, accessory: Accessory? = nil,
                    truncateMiddle: Bool = false) {
            self.id = id
            self.y = y
            self.height = height
            self.title = title
            self.size = size
            self.color = color
            self.image = image
            self.letter = letter
            self.iconSize = iconSize
            self.dim = dim
            self.background = background
            self.radius = radius
            self.accessory = accessory
            self.truncateMiddle = truncateMiddle
        }
    }

    func titleBox(for id: UUID) -> MatchBox? { entries[id]?.box }

    private struct Entry {
        let row: Row
        let box: MatchBox
        let mark: MatchBox?
        let caption: Caption?
    }

    private var entries: [UUID: Entry] = [:]
    private var rows: [Row] = []
    private var measuredWidth: CGFloat = -1
    public override var isFlipped: Bool { true }
    public override func hitTest(_ point: NSPoint) -> NSView? { nil }

    public func set(rows: [Row]) {
        let width = bounds.width
        guard width != measuredWidth || self.rows != rows else { return }
        let resized = width != measuredWidth
        self.rows = rows
        measuredWidth = width
        var next = [UUID: Entry](minimumCapacity: rows.count)
        for row in rows {
            if !resized, let old = entries[row.id], old.row == row {
                next[row.id] = old
                continue
            }
            // Selection fills, dimming, position and favicon pixels do not
            // affect text layout. Keep the measured line through those changes.
            let old = entries[row.id]
            let space = max(1, width - 20 - row.inset)
            let caption: Caption?
            if let old, !resized, old.row.inset == row.inset, old.row.accessory == row.accessory {
                caption = old.caption
            } else {
                caption = Caption(row.accessory, available: space)
            }
            let available = space - (caption.map { $0.width + 8 } ?? 0)
            let title: MatchBox
            if let old, !resized, old.row.inset == row.inset, old.row.height == row.height,
               old.row.truncateMiddle == row.truncateMiddle, old.caption?.width == caption?.width, old.row.size == row.size, old.row.title == row.title, old.row.color == row.color {
                title = old.box
            } else {
                let node = MatchNode(kind: .text(MatchText(literal: row.title, color: row.color, size: row.size)),
                                     modifiers: MatchNodeModifiers(h: row.height))
                title = MatchBox(node, width: available, truncateMiddle: row.truncateMiddle)
            }
            var mark: MatchBox?
            if !row.letter.isEmpty && row.image == nil {
                if let old, old.row.letter == row.letter, old.row.color == row.color,
                   old.row.iconSize == row.iconSize, let retained = old.mark {
                    mark = retained
                } else {
                    let letter = MatchNode(kind: .text(MatchText(literal: row.letter, color: row.color, align: "center", size: row.iconSize * 0.56)),
                                           modifiers: MatchNodeModifiers(w: row.iconSize, h: row.iconSize))
                    mark = MatchBox(letter, width: row.iconSize)
                }
            }
            next[row.id] = Entry(row: row, box: title, mark: mark, caption: caption)
            setNeedsDisplay(rect(row))
        }
        for old in entries.values where next[old.row.id]?.row != old.row { setNeedsDisplay(rect(old.row)) }
        entries = next
    }

    public override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        if measuredWidth != newSize.width { set(rows: rows) }
    }

    private func rect(_ row: Row) -> CGRect {
        CGRect(x: 0, y: row.y, width: bounds.width, height: row.height)
    }

    public override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        for row in rows where dirtyRect.intersects(rect(row)) {
            guard let item = entries[row.id] else { continue }
            ctx.saveGState()
            ctx.clip(to: rect(row))
            if let fill = row.background {
                fill.setFill()
                NSBezierPath(roundedRect: rect(row), xRadius: row.radius, yRadius: row.radius).fill()
            }
            if row.dim { ctx.setAlpha(0.45) }
            let mark = NSRect(x: 10, y: row.y + (row.height - row.iconSize) / 2,
                              width: row.iconSize, height: row.iconSize)
            var x: CGFloat = 10
            if let image = row.image {
                ctx.saveGState()
                let radius = row.iconSize * 0.22
                NSBezierPath(roundedRect: mark, xRadius: radius, yRadius: radius).addClip()
                image.draw(in: mark, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                ctx.restoreGState()
                x = mark.maxX + 8
            } else if !row.letter.isEmpty {
                item.mark?.draw(ctx, at: mark.origin)
                x = mark.maxX + 8
            }
            if let caption = item.caption, let accessory = row.accessory {
                let h = min(row.height, caption.height + 2)
                let box = CGRect(x: bounds.width - 10 - caption.width, y: row.y + floor((row.height - h) / 2),
                                 width: caption.width, height: h)
                if let fill = accessory.fill {
                    fill.setFill()
                    NSBezierPath(roundedRect: box, xRadius: 4, yRadius: 4).fill()
                }
                if let accent = accessory.accent {
                    accent.setFill()
                    NSBezierPath(roundedRect: CGRect(x: box.minX, y: box.minY, width: 3, height: h),
                                 xRadius: 1.5, yRadius: 1.5).fill()
                }
                caption.label.draw(in: box.insetBy(dx: caption.pad, dy: max(0, floor((h - caption.height) / 2))))
                ctx.clip(to: CGRect(x: 0, y: row.y, width: box.minX - 8, height: row.height))
            }
            item.box.draw(ctx, at: CGPoint(x: x, y: row.y))
            ctx.restoreGState()
        }
    }
}
