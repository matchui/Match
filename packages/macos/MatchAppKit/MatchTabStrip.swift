import AppKit

/// Document tabs on the window's own background. Use it when the system tab bar doesn't fit the design: that bar
/// takes its colour from whatever is behind the window and can't be styled.
///
/// The strip only draws and tracks the mouse. The host owns the tabs and answers the callbacks. A drag along the
/// strip reorders. A drag away from it calls onTearOff once; then onDrag and onDrop follow the pointer in screen
/// coordinates, so the host can move the new window and let it join another strip.
@MainActor
public final class MatchTabStrip: NSView {
    public struct Tab: Equatable {
        let id: AnyHashable, title: String, help: String
        public init(_ id: AnyHashable, title: String, help: String = "") { self.id = id; self.title = title; self.help = help }
    }
    public static let height: CGFloat = 38
    public var onSelect: (AnyHashable) -> Void = { _ in }
    public var onClose: (AnyHashable) -> Void = { _ in }
    public var onAdd: () -> Void = {}
    public var onMove: (AnyHashable, Int) -> Void = { _, _ in }
    public var onTearOff: (AnyHashable, NSPoint) -> Void = { _, _ in }
    public var onDrag: (NSPoint) -> Void = { _ in }
    public var onDrop: (NSPoint) -> Void = { _ in }
    /// Shows where a tab from another window would land.
    public var isTarget = false { didSet { if oldValue != isTarget { needsDisplay = true } } }

    private let color: NSColor
    private var tabs: [Tab] = [], selected: AnyHashable?
    private var hover: Int?, hoverClose = false, hoverAdd = false
    private enum Press { case tab(AnyHashable, start: NSPoint, offset: CGFloat), close(Int), add }
    private var press: Press?, dragX: CGFloat?, torn = false
    private var tracking: NSTrackingArea?
    private static let edge: CGFloat = 10, gap: CGFloat = 4, addWidth: CGFloat = 28, tabHeight: CGFloat = 28

    public init(color: NSColor) {
        self.color = color
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.tabGroup)
        setAccessibilityLabel("Tabs")
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchTabStrip in code") }
    public override var isFlipped: Bool { true }
    public override var mouseDownCanMoveWindow: Bool { false }
    public override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    public func set(_ tabs: [Tab], selected: AnyHashable?) {
        guard tabs != self.tabs || selected != self.selected else { return }
        self.tabs = tabs
        self.selected = selected
        hover = nil
        needsDisplay = true
        var children = tabs.enumerated().map { index, tab in
            let item = TabElement()
            item.frame = { [weak self] in self.map { NSAccessibility.screenRect(fromView: $0, rect: $0.rect(index)) } ?? .zero }
            item.setAccessibilityRole(.radioButton)
            item.setAccessibilityLabel(tab.title)
            item.setAccessibilityValue(NSNumber(value: tab.id == selected))
            item.setAccessibilityParent(self)
            item.press = { [weak self] in self?.onSelect(tab.id) }
            return item
        }
        let add = TabElement()
        add.frame = { [weak self] in self.map { NSAccessibility.screenRect(fromView: $0, rect: $0.addRect) } ?? .zero }
        add.setAccessibilityRole(.button)
        add.setAccessibilityLabel("New tab")
        add.setAccessibilityParent(self)
        add.press = { [weak self] in self?.onAdd() }
        children.append(add)
        setAccessibilityChildren(children)
    }
    private final class TabElement: NSAccessibilityElement {
        var press: () -> Void = {}
        /// Read when asked, so it follows the window and its size.
        var frame: () -> NSRect = { .zero }
        override func accessibilityFrame() -> NSRect { frame() }
        override func accessibilityPerformPress() -> Bool { press(); return true }
    }

    private var tabWidth: CGFloat {
        let room = bounds.width - 2 * Self.edge - Self.addWidth - Self.gap * CGFloat(tabs.count)
        return max(44, min(210, floor(room / CGFloat(max(1, tabs.count)))))
    }
    private func rect(_ index: Int) -> NSRect {
        NSRect(x: Self.edge + CGFloat(index) * (tabWidth + Self.gap), y: 4, width: tabWidth, height: Self.tabHeight)
    }
    private var addRect: NSRect {
        NSRect(x: Self.edge + CGFloat(tabs.count) * (tabWidth + Self.gap), y: 4, width: Self.addWidth, height: Self.tabHeight)
    }
    private func closeRect(_ tab: NSRect) -> NSRect { NSRect(x: tab.minX + 6, y: tab.midY - 9, width: 18, height: 18) }
    private func index(at point: NSPoint) -> Int? { tabs.indices.first { rect($0).contains(point) } }
    /// Where a tab dropped at this point in the window belongs.
    public func insertionIndex(at windowPoint: NSPoint) -> Int {
        let x = convert(windowPoint, from: nil).x
        return tabs.indices.filter { rect($0).midX < x }.count
    }

    public override func draw(_ dirtyRect: NSRect) {
        color.setFill()
        bounds.fill()
        let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        NSColor.labelColor.withAlphaComponent(contrast ? 0.4 : 0.1).setFill()
        let pixel = 1 / max(1, window?.backingScaleFactor ?? 2)
        NSRect(x: 0, y: bounds.maxY - pixel, width: bounds.width, height: pixel).fill()
        if isTarget {
            NSColor.controlAccentColor.withAlphaComponent(0.22).setFill()
            bounds.fill()
        }
        var dragged: Int?
        if let dragX, case .tab(let id, _, _) = press { dragged = tabs.firstIndex { $0.id == id }; _ = dragX }
        for i in tabs.indices where i != dragged { draw(i, in: rect(i), contrast: contrast) }
        if let dragged, let dragX {
            var frame = rect(dragged)
            frame.origin.x = min(max(Self.edge, dragX), addRect.minX - tabWidth - Self.gap)
            draw(dragged, in: frame, contrast: contrast)
        }
        if hoverAdd {
            NSColor.labelColor.withAlphaComponent(0.08).setFill()
            NSBezierPath(roundedRect: addRect, xRadius: 8, yRadius: 8).fill()
        }
        let c = NSPoint(x: addRect.midX, y: addRect.midY)
        stroke([(NSPoint(x: c.x - 5, y: c.y), NSPoint(x: c.x + 5, y: c.y)), (NSPoint(x: c.x, y: c.y - 5), NSPoint(x: c.x, y: c.y + 5))],
               .secondaryLabelColor)
    }
    private func stroke(_ lines: [(NSPoint, NSPoint)], _ color: NSColor) {
        let path = NSBezierPath()
        for (a, b) in lines { path.move(to: a); path.line(to: b) }
        path.lineWidth = 1.3
        path.lineCapStyle = .round
        color.setStroke()
        path.stroke()
    }
    private func draw(_ index: Int, in frame: NSRect, contrast: Bool) {
        let tab = tabs[index], active = tab.id == selected, over = hover == index
        let shape = NSBezierPath(roundedRect: frame, xRadius: 8, yRadius: 8)
        if active || over {
            NSColor.labelColor.withAlphaComponent(active ? (contrast ? 0.25 : 0.14) : 0.06).setFill()
            shape.fill()
        }
        if active && contrast {
            NSColor.labelColor.setStroke()
            shape.stroke()
        }
        if active || over, frame.width > 70 || over {
            let box = closeRect(frame)
            if over && hoverClose {
                NSColor.labelColor.withAlphaComponent(0.14).setFill()
                NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5).fill()
            }
            let r: CGFloat = 3.25
            stroke([(NSPoint(x: box.midX - r, y: box.midY - r), NSPoint(x: box.midX + r, y: box.midY + r)),
                    (NSPoint(x: box.midX + r, y: box.midY - r), NSPoint(x: box.midX - r, y: box.midY + r))], .secondaryLabelColor)
        }
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byTruncatingMiddle
        style.alignment = .center
        let text = NSAttributedString(string: tab.title, attributes: [
            .font: NSFont.systemFont(ofSize: 12.5, weight: active ? .semibold : .medium),
            .foregroundColor: active ? NSColor.labelColor : NSColor.labelColor.withAlphaComponent(contrast ? 0.9 : 0.68),
            .paragraphStyle: style
        ])
        // The same space on both sides keeps the title centred when the close button appears.
        let side: CGFloat = frame.width > 70 ? 28 : (over ? 26 : 6)
        text.draw(in: NSRect(x: frame.minX + side, y: frame.midY - 8, width: max(0, frame.width - 2 * side), height: 17))
    }

    public override func updateTrackingAreas() {
        super.updateTrackingAreas()
        guard tracking == nil else { return }
        let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow], owner: self)
        tracking = area
        addTrackingArea(area)
    }
    public override func mouseMoved(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        hover = index(at: p)
        hoverClose = hover.map { closeRect(rect($0)).contains(p) } ?? false
        hoverAdd = addRect.contains(p)
        toolTip = hoverAdd ? "New tab" : hover.map { hoverClose ? "Close tab" : tabs[$0].help }
        needsDisplay = true
    }
    public override func mouseExited(with event: NSEvent) {
        hover = nil
        hoverAdd = false
        needsDisplay = true
    }

    public override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        torn = false
        dragX = nil
        if addRect.contains(p) { press = .add } else if let i = index(at: p) {
            if (tabs[i].id == selected || hover == i), closeRect(rect(i)).contains(p) { press = .close(i) } else {
                press = .tab(tabs[i].id, start: p, offset: p.x - rect(i).minX)
                onSelect(tabs[i].id)
            }
        } else {
            press = nil
            // Empty space behaves like the title bar.
            if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
        }
    }
    public override func otherMouseUp(with event: NSEvent) {
        if event.buttonNumber == 2, let i = index(at: convert(event.locationInWindow, from: nil)) { onClose(tabs[i].id) }
    }
    public override func mouseDragged(with event: NSEvent) {
        guard case .tab(let id, let start, let offset) = press else { return }
        if torn { return onDrag(NSEvent.mouseLocation) }
        let p = convert(event.locationInWindow, from: nil)
        guard dragX != nil || abs(p.x - start.x) > 4 || abs(p.y - start.y) > 4 else { return }
        if p.y < -24 || p.y > bounds.height + 24 {
            torn = true
            dragX = nil
            needsDisplay = true
            return onTearOff(id, NSEvent.mouseLocation)
        }
        dragX = p.x - offset
        if let from = tabs.firstIndex(where: { $0.id == id }) {
            let middle = p.x - offset + tabWidth / 2
            let to = min(tabs.count - 1, max(0, Int((middle - Self.edge) / (tabWidth + Self.gap))))
            if to != from { onMove(id, to) }
        }
        needsDisplay = true
    }
    public override func mouseUp(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil), was = press
        press = nil
        dragX = nil
        needsDisplay = true
        if torn {
            torn = false
            return onDrop(NSEvent.mouseLocation)
        }
        switch was {
        case .add where addRect.contains(p): onAdd()
        case .close(let i) where tabs.indices.contains(i) && closeRect(rect(i)).contains(p): onClose(tabs[i].id)
        default: break
        }
    }
}
