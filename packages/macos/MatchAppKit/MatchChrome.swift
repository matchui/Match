import AppKit

/// Content scrolls under the toolbar, tab bar and pane headers. This band keeps the text above it readable,
/// then ends in a short soft edge. Draw it only while something is scrolled beneath: set active from the
/// scroll view's position. With Increase Contrast or Reduce Transparency it is solid with a hairline.
@MainActor
public final class MatchScrollEdge: NSView {
    public static let fade: CGFloat = 14
    /// The height of the window's own bars above the pane header.
    public var toolbar: CGFloat = 0 { didSet { if oldValue != toolbar { needsDisplay = true } } }
    public var header: CGFloat = 40 { didSet { if oldValue != header { needsDisplay = true } } }
    public var active = false { didSet { if oldValue != active { needsDisplay = true } } }
    private let color: NSColor, line: () -> NSColor
    public override var isFlipped: Bool { true }

    public init(color: NSColor, line: @escaping () -> NSColor = { .separatorColor }) {
        self.color = color
        self.line = line
        super.init(frame: .zero)
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchScrollEdge in code") }

    // The header band belongs to the window, not to rows scrolling beneath it. Only the fade lets clicks through.
    public override func hitTest(_ point: NSPoint) -> NSView? {
        guard let parent = superview else { return nil }
        let local = convert(point, from: parent)
        return bounds.contains(local) && local.y < toolbar + header ? self : nil
    }
    public override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    public override func draw(_ dirtyRect: NSRect) {
        guard active else { return }
        let workspace = NSWorkspace.shared
        let solid = workspace.accessibilityDisplayShouldIncreaseContrast || workspace.accessibilityDisplayShouldReduceTransparency
        let band = toolbar + header, total = max(1, bounds.height)
        var top: CGFloat = 1
        // Leave a little for the toolbar's glass to pick up. The header's own text sits on the full colour.
        if #available(macOS 26, *), !solid { top = 0.93 }
        NSGradient(colors: [color.withAlphaComponent(top), color, color, color.withAlphaComponent(0)],
                   atLocations: [0, max(0.001, toolbar / total), (band - 1) / total, 1], colorSpace: .sRGB)?.draw(in: bounds, angle: 90)
        if solid {
            line().setFill()
            NSRect(x: 0, y: band - 1, width: bounds.width, height: 1).fill()
        }
    }
}

/// Thin scrollers over the content. AppKit puts the wide ones back when a mouse is attached, and those
/// narrow the viewport after rows are laid out. Use it where rows run to the trailing edge.
@MainActor
open class MatchOverlayScrollView: NSScrollView {
    public override var scrollerStyle: NSScroller.Style {
        get { .overlay }
        set { super.scrollerStyle = .overlay }
    }
}

/// A list row with a rounded selection and a quiet hover, for a table that keeps its text colours when selected.
@MainActor
public final class MatchSelectionRow: NSTableRowView {
    public var selectionColor: NSColor = .controlAccentColor.withAlphaComponent(0.46) { didSet { needsDisplay = true } }
    public var hoverColor: NSColor = .labelColor.withAlphaComponent(0.05)
    public var inset = NSSize(width: 4, height: 1.5) { didSet { needsDisplay = true } }
    public var radius: CGFloat = 8
    private var hover = false { didSet { if oldValue != hover { needsDisplay = true } } }
    private var tracking: NSTrackingArea?

    public static func reusable(in table: NSTableView) -> MatchSelectionRow {
        let id = NSUserInterfaceItemIdentifier("matchSelectionRow")
        let row = table.makeView(withIdentifier: id, owner: nil) as? MatchSelectionRow ?? MatchSelectionRow(frame: .zero)
        row.identifier = id
        row.hover = false
        return row
    }
    public override func updateTrackingAreas() {
        super.updateTrackingAreas()
        guard tracking == nil else { return }
        let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeInKeyWindow], owner: self)
        tracking = area
        addTrackingArea(area)
    }
    public override func mouseEntered(with event: NSEvent) { hover = true }
    public override func mouseExited(with event: NSEvent) { hover = false }
    private var pill: NSRect {
        var frame = bounds
        // A document wider than its viewport must not push the pill's trailing corner out of sight.
        if let clip = enclosingScrollView?.contentView { frame.size.width = min(frame.width, clip.bounds.width) }
        return frame.insetBy(dx: inset.width, dy: inset.height)
    }
    public override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
    public override func drawBackground(in dirtyRect: NSRect) {
        super.drawBackground(in: dirtyRect)
        var hoverable = !isSelected && hover
        if hoverable, let table = superview as? NSTableView {
            hoverable = table.delegate?.tableView?(table, shouldSelectRow: table.row(for: self)) ?? true
        }
        guard hoverable else { return }
        hoverColor.setFill()
        NSBezierPath(roundedRect: pill, xRadius: radius, yRadius: radius).fill()
    }
    public override func drawSelection(in dirtyRect: NSRect) {
        selectionColor.setFill()
        NSBezierPath(roundedRect: pill, xRadius: radius, yRadius: radius).fill()
    }
}

/// The app's modes as one toolbar selector. On macOS 26 and later the toolbar builds the system's own glass
/// segmented control; before that it is an NSSegmentedControl. Code reads and sets selectedIndex on either.
@MainActor
public final class MatchModeSwitch: NSObject {
    public let labels: [String]
    private let images: [NSImage?]
    /// Called when the person picks another mode, not when code sets selectedIndex.
    public var onPick: (Int) -> Void = { _ in }
    public var selectedIndex = 0 { didSet { sync() } }
    public var isEnabled = true { didSet { sync() } }
    private weak var group: NSToolbarItemGroup?
    private weak var control: NSSegmentedControl?

    public init(_ modes: [(label: String, image: NSImage?)]) {
        labels = modes.map(\.label)
        images = modes.map(\.image)
    }

    public func toolbarItem(_ id: NSToolbarItem.Identifier, segmentWidth: CGFloat = 101) -> NSToolbarItem {
        if #available(macOS 26, *) {
            let item = NSToolbarItemGroup(itemIdentifier: id, titles: labels, selectionMode: .selectOne,
                                          labels: labels, target: self, action: #selector(pickGroup(_:)))
            item.controlRepresentation = .expanded
            for (i, sub) in item.subitems.enumerated() {
                sub.image = images[i]
                sub.toolTip = labels[i]
                sub.autovalidates = false
            }
            group = item
            item.label = "View"
            sync()
            return item
        }
        let segments = NSSegmentedControl(labels: labels, trackingMode: .selectOne, target: self, action: #selector(pickControl(_:)))
        for i in labels.indices {
            segments.setImage(images[i], forSegment: i)
            segments.setWidth(segmentWidth, forSegment: i)
        }
        control = segments
        let item = NSToolbarItem(itemIdentifier: id)
        item.view = segments
        item.label = "View"
        sync()
        return item
    }
    private func sync() {
        if let group {
            if group.selectedIndex != selectedIndex { group.selectedIndex = selectedIndex }
            group.subitems.forEach { $0.isEnabled = isEnabled }
        }
        control?.selectedSegment = selectedIndex
        control?.isEnabled = isEnabled
    }
    @objc private func pickGroup(_ sender: NSToolbarItemGroup) { pick(sender.selectedIndex) }
    @objc private func pickControl(_ sender: NSSegmentedControl) { pick(sender.selectedSegment) }
    private func pick(_ index: Int) {
        guard isEnabled, index != selectedIndex, labels.indices.contains(index) else { return sync() }
        selectedIndex = index
        onPick(index)
    }
}

/// One family of outline icons from SVG shapes on a shared grid, stroke and cap, so every glyph has the same weight.
@MainActor
public final class MatchIconSet {
    private let shapes: [String: String], size: CGFloat, stroke: CGFloat
    private var cache = [String: NSImage]()
    /// Each shape is the inside of an SVG with a size × size view box. Don't set a stroke or a fill in it.
    public init(_ shapes: [String: String], size: CGFloat = 16, stroke: CGFloat = 1.3) {
        self.shapes = shapes
        self.size = size
        self.stroke = stroke
    }
    public var names: [String] { shapes.keys.sorted() }
    /// A template image: controls tint it.
    public func image(_ name: String) -> NSImage? {
        if let image = cache[name] { return image }
        guard let shape = shapes[name] else { return nil }
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"\(size)\" height=\"\(size)\" viewBox=\"0 0 \(size) \(size)\" fill=\"none\" stroke=\"#000\" stroke-width=\"\(stroke)\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\(shape)</svg>"
        let image = NSImage(data: Data(svg.utf8))
        image?.isTemplate = true
        cache[name] = image
        return image
    }
    /// The same icon in one fixed colour, for drawing outside a control.
    public func image(_ name: String, color: NSColor) -> NSImage? {
        guard let base = image(name) else { return nil }
        return NSImage(size: base.size, flipped: false) { rect in
            base.draw(in: rect)
            color.setFill()
            rect.fill(using: .sourceIn)
            return true
        }
    }
}
