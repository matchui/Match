import AppKit

/// A settings form in plain AppKit: cards of rows, each with an icon, a title, a line under it and system controls.
///
/// Describe what the form shows and call `set` again after every change. Rows and controls with the same ids and kinds
/// are updated in place, so focus, a half-typed field and the scroll position survive. A row's controls sit at the
/// trailing edge, move below the words when those would lose their reading room, and wrap when even that is too narrow.
///
///     form.set([.init("start", rows: [
///         .init("login", symbol: "power", title: "Open at login", controls: [.toggle(isOn) { save($0) }]),
///     ])])
@MainActor
public final class MatchForm: NSScrollView {
    public struct Section {
        let id: String, title: String?, footer: String?, rows: [Row]
        /// Row ids must be unique within the section.
        public init(_ id: String, title: String? = nil, footer: String? = nil, rows: [Row] = []) {
            self.id = id; self.title = title; self.footer = footer; self.rows = rows
        }
    }

    public struct Row {
        let id: String, symbol: String?, image: NSImage?, title: String, detail: String, controls: [Control], below: [Control], stacked: Bool, open: (() -> Void)?
        /// `symbol` is an SF Symbol drawn in one colour on a soft tile; `image` a full-colour icon used instead.
        /// `below` controls always get their own line, such as an app's checkboxes under its buttons.
        /// `open` makes the whole row a button with a chevron, for a page of its own.
        public init(_ id: String, symbol: String? = nil, image: NSImage? = nil, title: String = "", detail: String = "",
                    controls: [Control] = [], below: [Control] = [], stacked: Bool = false, open: (() -> Void)? = nil) {
            self.id = id; self.symbol = symbol; self.image = image; self.title = title; self.detail = detail
            self.controls = controls; self.below = below; self.stacked = stacked; self.open = open
        }
    }

    public enum Control {
        case toggle(Bool, (Bool) -> Void)
        case check(String, Bool, (Bool) -> Void)
        case button(String, enabled: Bool = true, help: String = "", () -> Void)
        case link(String, () -> Void)
        /// Titles with their values; the closure gets the value picked.
        case popup([(title: String, value: String)], selected: String, (String) -> Void)
        /// Calls back on Return or when focus leaves, only if the text changed.
        case field(String, placeholder: String = "", width: CGFloat = 200, secure: Bool = false, (String) -> Void)
        case text(String)
        /// Small grey symbols, each with its meaning, such as what an app may do.
        case symbols([(symbol: String, meaning: String)])
        case progress(Double)
        case spinner
        case menu(String, symbol: String? = nil, help: String = "", () -> NSMenu)
        /// The host's own view at its fitting size. Pass the same instance each time.
        case view(NSView)
        /// The host's own view across the whole row at this height.
        case fill(NSView, height: CGFloat)

        fileprivate var kind: String {
            switch self {
            case .toggle: "toggle"
            case .check: "check"
            case .button: "button"
            case .link: "link"
            case .popup: "popup"
            case .field(_, _, _, let secure, _): secure ? "secure" : "field"
            case .text: "text"
            case .symbols(let all): "symbols " + all.map(\.symbol).joined(separator: " ")
            case .progress: "progress"
            case .spinner: "spinner"
            case .menu: "menu"
            case .view(let v), .fill(let v, _): "view\(ObjectIdentifier(v).hashValue)"
            }
        }
    }

    /// The widest the cards grow; past it they stay centred.
    public var maximumWidth: CGFloat = 720 { didSet { needsLayout = true } }
    private let page = FlippedView()
    private var sections: [SectionView] = []
    private var laidOut: CGFloat = -1

    public init() {
        super.init(frame: .zero)
        drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        documentView = page
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchForm in code") }

    public func set(_ next: [Section]) {
        var old = Dictionary(sections.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        sections = next.map { section in
            let view = old.removeValue(forKey: section.id) ?? SectionView(id: section.id)
            view.update(section)
            if view.superview == nil { page.addSubview(view) }
            return view
        }
        for view in old.values { view.removeFromSuperview() }
        // Tab goes through the controls in the order they are shown.
        if page.subviews != sections { page.subviews = sections }
        laidOut = -1
        needsLayout = true
    }

    public func scrollToTop() {
        layoutSubtreeIfNeeded()
        contentView.scroll(to: NSPoint(x: 0, y: -contentInsets.top))
        reflectScrolledClipView(contentView)
    }

    public override func layout() {
        super.layout()
        let width = contentView.bounds.width
        guard width > 0, width != laidOut else { return }
        laidOut = width
        page.setFrameSize(NSSize(width: width, height: arrange(width)))
    }

    /// Places every section for this width and returns the height they need.
    private func arrange(_ width: CGFloat) -> CGFloat {
        let inner = min(maximumWidth, max(1, width - 40)), x = floor((width - inner) / 2)
        var y: CGFloat = 20
        for section in sections {
            let height = section.arrange(inner)
            section.frame = NSRect(x: x, y: y, width: inner, height: height)
            y += height + 18
        }
        return y
    }

    /// The height the whole form needs at a width, for a sheet that fits its form.
    public func fittingHeight(width: CGFloat) -> CGFloat { laidOut = -1; needsLayout = true; return arrange(width) }

    /// The row with this id, for drawing attention to it or testing where it went.
    func row(_ id: String) -> RowView? { sections.lazy.compactMap { $0.rows.first { $0.id == id } }.first }

    class FlippedView: NSView { override var isFlipped: Bool { true } }

    /// Words that wrap. Words that fit on one line are measured once, not again at every width of a resize.
    final class Label: NSTextField {
        private var natural: NSSize?
        convenience init(_ font: NSFont, _ color: NSColor) {
            self.init(wrappingLabelWithString: "")
            isSelectable = false
            self.font = font
            textColor = color
        }
        func show(_ words: String) {
            isHidden = words.isEmpty
            guard stringValue != words else { return }
            stringValue = words
            natural = nil
        }
        /// The size on one line, or on the lines the words already have.
        private func measure(_ cell: NSCell) -> NSSize {
            let size = natural ?? cell.cellSize(forBounds: NSRect(x: 0, y: 0, width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
            natural = size
            return size
        }
        var naturalWidth: CGFloat { isHidden ? 0 : cell.map { ceil(measure($0).width) } ?? 0 }
        func height(_ width: CGFloat) -> CGFloat {
            guard !isHidden, let cell else { return 0 }
            let natural = measure(cell)
            return ceil(natural.width <= width ? natural.height : cell.cellSize(forBounds: NSRect(x: 0, y: 0, width: width, height: .greatestFiniteMagnitude)).height)
        }
    }

    // MARK: Sections

    final class SectionView: FlippedView {
        let id: String
        private(set) var rows: [RowView] = []
        private let title = Label(.systemFont(ofSize: 13, weight: .semibold), .labelColor)
        private let footer = Label(.systemFont(ofSize: 12), .secondaryLabelColor)
        private var card = NSRect.zero

        init(id: String) {
            self.id = id
            super.init(frame: .zero)
            addSubview(title)
            addSubview(footer)
        }
        required init?(coder: NSCoder) { fatalError() }

        func update(_ section: Section) {
            title.show(section.title ?? "")
            footer.show(section.footer ?? "")
            var old = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            rows = section.rows.map { row in
                let view = old.removeValue(forKey: row.id) ?? RowView(id: row.id)
                view.update(row)
                return view
            }
            for view in old.values { view.removeFromSuperview() }
            let order = [title] + rows + [footer]
            if subviews != order { subviews = order }
        }

        func arrange(_ width: CGFloat) -> CGFloat {
            var y: CGFloat = 0
            if !title.isHidden {
                let height = title.height(width - 20)
                title.frame = NSRect(x: 10, y: 0, width: width - 20, height: height)
                y = height + 8
            }
            let top = y
            for row in rows {
                let height = row.arrange(width)
                row.frame = NSRect(x: 0, y: y, width: width, height: height)
                y += height
            }
            card = NSRect(x: 0, y: top, width: width, height: y - top)
            if !footer.isHidden {
                if !rows.isEmpty { y += 8 }
                let height = footer.height(width - 20)
                footer.frame = NSRect(x: 10, y: y, width: width - 20, height: height)
                y += height
            }
            needsDisplay = true
            return y
        }

        override func draw(_ dirtyRect: NSRect) {
            guard !rows.isEmpty else { return }
            NSColor.labelColor.withAlphaComponent(0.035).setFill()
            NSBezierPath(roundedRect: card, xRadius: 10, yRadius: 10).fill()
            NSColor.separatorColor.setFill()
            for row in rows.dropFirst() {
                NSRect(x: 14, y: row.frame.minY, width: card.width - 28, height: 1 / (window?.backingScaleFactor ?? 2)).fill()
            }
        }
    }

    // MARK: Rows

    final class RowView: FlippedView {
        let id: String
        private let icon = IconView()
        private let title = Label(.systemFont(ofSize: 13), .labelColor)
        private let detail = Label(.systemFont(ofSize: 11), .secondaryLabelColor)
        let controls = ControlsView(), below = ControlsView()
        private var stacked = false
        private var open: (() -> Void)?
        private let chevron = NSImageView()
        private var hovered = false { didSet { if hovered != oldValue { needsDisplay = true } } }
        private var pressed = false { didSet { if pressed != oldValue { needsDisplay = true } } }
        /// The least room long words keep beside the controls. Shorter ones only need their own width.
        static let reading: CGFloat = 198

        init(id: String) {
            self.id = id
            super.init(frame: .zero)
            chevron.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 11, weight: .semibold))
            chevron.contentTintColor = .tertiaryLabelColor
            chevron.setAccessibilityElement(false)
            for view in [icon, title, detail, controls, below, chevron] { addSubview(view) }
            setAccessibilityElement(true)
            setAccessibilityRole(.group)
        }
        required init?(coder: NSCoder) { fatalError() }

        func update(_ row: Row) {
            icon.set(symbol: row.symbol, image: row.image)
            title.show(row.title)
            detail.show(row.detail)
            stacked = row.stacked
            controls.set(row.controls, title: row.title, detail: row.detail)
            below.set(row.below, title: row.title, detail: "")
            setAccessibilityLabel(row.title)
            open = row.open
            chevron.isHidden = open == nil
            setAccessibilityRole(open == nil ? .group : .button)
            setAccessibilityHelp(open == nil ? nil : row.detail)
        }

        // A row that opens a page acts as one button; its own controls still work.
        override func hitTest(_ point: NSPoint) -> NSView? {
            let hit = super.hitTest(point)
            guard open != nil, hit != nil else { return hit }
            return hit is NSButton || hit is NSSwitch || (hit as? NSTextField)?.isEditable == true ? hit : self
        }
        override func updateTrackingAreas() {
            super.updateTrackingAreas()
            trackingAreas.forEach(removeTrackingArea)
            if open != nil { addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)) }
        }
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); hovered = false; pressed = false }
        override func mouseEntered(with event: NSEvent) { hovered = true }
        override func mouseExited(with event: NSEvent) { hovered = false }
        override func mouseDown(with event: NSEvent) { if open == nil { super.mouseDown(with: event) } else { pressed = true } }
        override func mouseDragged(with event: NSEvent) { if open != nil { pressed = bounds.contains(convert(event.locationInWindow, from: nil)) } }
        override func mouseUp(with event: NSEvent) {
            guard pressed else { return }
            pressed = false
            open?()
        }
        override func accessibilityPerformPress() -> Bool { open?(); return open != nil }
        override var acceptsFirstResponder: Bool { open != nil && NSApp.isFullKeyboardAccessEnabled }
        override var canBecomeKeyView: Bool { acceptsFirstResponder && super.canBecomeKeyView }
        override func keyDown(with event: NSEvent) {
            if let open, [36, 49, 76].contains(event.keyCode) { open() } else { super.keyDown(with: event) }
        }
        private var highlight: NSBezierPath { NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 3), xRadius: 7, yRadius: 7) }
        override var focusRingMaskBounds: NSRect { bounds }
        override func drawFocusRingMask() { highlight.fill() }
        override func draw(_ dirtyRect: NSRect) {
            guard open != nil, hovered || pressed else { return }
            NSColor.labelColor.withAlphaComponent(pressed ? 0.09 : 0.045).setFill()
            highlight.fill()
        }

        func arrange(_ width: CGFloat) -> CGFloat {
            let pad: CGFloat = 14, top: CGFloat = 10
            let end = pad + (open == nil ? 0 : 18)   // the chevron's room
            let x = pad + (icon.isHidden ? 0 : icon.side + 12), room = max(1, width - x - end)
            let words = !title.isHidden || !detail.isHidden, ideal = controls.idealWidth
            let drop = !words || controls.fills || (ideal > 0 && (stacked || room < min(Self.reading, max(title.naturalWidth, detail.naturalWidth)) + 16 + ideal))
            let wordsWidth = drop || ideal == 0 ? room : room - ideal - 16
            let titleHeight = title.height(wordsWidth), detailHeight = detail.height(wordsWidth)
            let wordsHeight = titleHeight + detailHeight + (titleHeight > 0 && detailHeight > 0 ? 2 : 0)
            let controlsHeight = controls.arrange(drop ? room : ideal, trailing: !drop)
            let line = max(wordsHeight, icon.isHidden || !words ? 0 : icon.side, drop ? 0 : controlsHeight)
            let wordsY = top + floor((line - wordsHeight) / 2)
            title.frame = NSRect(x: x, y: wordsY, width: wordsWidth, height: titleHeight)
            detail.frame = NSRect(x: x, y: wordsY + wordsHeight - detailHeight, width: wordsWidth, height: detailHeight)
            icon.frame = NSRect(x: pad, y: top + floor((line - icon.side) / 2), width: icon.side, height: icon.side)
            var y = top + line
            if drop {
                if words, controlsHeight > 0 { y += 8 }
                controls.frame = NSRect(x: x, y: y, width: room, height: controlsHeight)
                y += controlsHeight
            } else {
                controls.frame = NSRect(x: width - end - ideal, y: top + floor((line - controlsHeight) / 2), width: ideal, height: controlsHeight)
            }
            let belowHeight = below.arrange(room, trailing: false)
            if belowHeight > 0 {
                y += 8
                below.frame = NSRect(x: x, y: y, width: room, height: belowHeight)
                y += belowHeight
            }
            chevron.frame = NSRect(x: width - pad - 9, y: floor((y + top - 14) / 2), width: 10, height: 14)
            return y + top
        }
    }

    /// An outline symbol in one colour on a soft tile, or a full-colour picture.
    final class IconView: FlippedView {
        private let picture = NSImageView()
        private var symbol: String?
        let side: CGFloat = 26
        override init(frame: NSRect) {
            super.init(frame: frame)
            picture.imageScaling = .scaleProportionallyUpOrDown
            picture.setAccessibilityElement(false)
            addSubview(picture)
        }
        required init?(coder: NSCoder) { fatalError() }
        func set(symbol: String?, image: NSImage?) {
            isHidden = symbol == nil && image == nil
            if let image {
                self.symbol = nil
                picture.imageScaling = .scaleProportionallyUpOrDown
                picture.alphaValue = 1
                if picture.image !== image { picture.image = image }
            } else if symbol != self.symbol {
                self.symbol = symbol
                picture.imageScaling = .scaleNone
                picture.contentTintColor = .labelColor
                picture.alphaValue = 0.78
                picture.image = symbol.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }?
                    .withSymbolConfiguration(.init(pointSize: 12, weight: .medium))
            }
            needsDisplay = true
        }
        override func setFrameSize(_ size: NSSize) { super.setFrameSize(size); picture.frame = bounds }
        override func draw(_ dirtyRect: NSRect) {
            guard symbol != nil else { return }
            NSColor.labelColor.withAlphaComponent(0.07).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 7, yRadius: 7).fill()
        }
    }

    // MARK: Controls

    /// A line of controls that wraps when it runs out of room.
    final class ControlsView: FlippedView {
        private var kinds: [String] = []
        private var fillHeight: CGFloat?
        private(set) var views: [NSView] = []
        private static let gap: CGFloat = 8
        var fills: Bool { fillHeight != nil }
        /// Measured again after each update, not for each width.
        private lazy var sizes: [NSSize] = measured
        private var measured: [NSSize] {
            views.map { view in
                if let field = view as? Field { return NSSize(width: field.width, height: field.intrinsicContentSize.height) }
                let size = view.fittingSize
                return NSSize(width: ceil(size.width), height: ceil(size.height))
            }
        }
        var idealWidth: CGFloat { views.isEmpty ? 0 : sizes.reduce(0) { $0 + $1.width } + CGFloat(views.count - 1) * Self.gap }

        func set(_ controls: [Control], title: String, detail: String) {
            let next = controls.map(\.kind)
            if next != kinds {
                for view in views { view.removeFromSuperview() }
                views = controls.map(Self.make)
                for view in views { addSubview(view) }
                kinds = next
            }
            fillHeight = nil
            for (view, control) in zip(views, controls) {
                if case .fill(_, let height) = control { fillHeight = height }
                Self.update(view, control, title: title, detail: detail)
            }
            sizes = measured
        }

        func arrange(_ width: CGFloat, trailing: Bool) -> CGFloat {
            if let fillHeight, let view = views.first {
                view.frame = NSRect(x: 0, y: 0, width: width, height: fillHeight)
                return fillHeight
            }
            var lines: [[(NSView, NSSize)]] = [], used: CGFloat = 0
            for (view, ideal) in zip(views, sizes) {
                let size = NSSize(width: min(ideal.width, width), height: ideal.height)
                if lines.isEmpty || used + Self.gap + size.width > width + 0.5 {
                    lines.append([(view, size)])
                    used = size.width
                } else {
                    lines[lines.count - 1].append((view, size))
                    used += Self.gap + size.width
                }
            }
            var y: CGFloat = 0
            for (index, line) in lines.enumerated() {
                if index > 0 { y += 6 }
                let height = line.map(\.1.height).max() ?? 0
                var x = trailing ? width - line.reduce(0) { $0 + $1.1.width } - CGFloat(line.count - 1) * Self.gap : 0
                for (view, size) in line {
                    view.frame = NSRect(x: x, y: y + floor((height - size.height) / 2), width: size.width, height: size.height)
                    x += size.width + Self.gap
                }
                y += height
            }
            return y
        }

        private static func make(_ control: Control) -> NSView {
            switch control {
            case .toggle:
                let view = Switch()
                view.controlSize = .small
                return view
            case .check: return Button(checkboxWithTitle: "", target: nil, action: nil)
            case .button: return Button(title: "", target: nil, action: nil)
            case .link:
                let view = Button(title: "", target: nil, action: nil)
                view.isBordered = false
                view.contentTintColor = .linkColor
                return view
            case .popup: return Popup(frame: .zero, pullsDown: false)
            case .field(_, _, _, let secure, _):
                let view = Field()
                if secure { view.cell = NSSecureTextFieldCell(textCell: "") }
                view.isEditable = true
                view.isBezeled = true
                view.bezelStyle = .roundedBezel
                view.cell?.isScrollable = true
                view.cell?.wraps = false
                return view
            case .text:
                let view = NSTextField(labelWithString: "")
                view.textColor = .secondaryLabelColor
                view.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
                return view
            case .symbols(let all):
                let view = NSStackView(views: all.map { item in
                    let image = NSImageView(image: NSImage(systemSymbolName: item.symbol, accessibilityDescription: item.meaning)?
                        .withSymbolConfiguration(.init(pointSize: 12, weight: .regular)) ?? NSImage())
                    image.contentTintColor = .secondaryLabelColor
                    image.toolTip = item.meaning
                    return image
                })
                view.spacing = 9
                return view
            case .progress:
                let view = NSProgressIndicator()
                view.isIndeterminate = false
                view.controlSize = .small
                view.widthAnchor.constraint(equalToConstant: 80).isActive = true
                return view
            case .spinner:
                let view = NSProgressIndicator()
                view.style = .spinning
                view.controlSize = .small
                view.startAnimation(nil)
                return view
            case .menu: return MenuButton(title: "", target: nil, action: nil)
            case .view(let view), .fill(let view, _): return view
            }
        }

        private static func update(_ view: NSView, _ control: Control, title: String, detail: String) {
            switch (control, view) {
            case (.toggle(let on, let act), let view as Switch):
                if view.state != (on ? .on : .off) { view.state = on ? .on : .off }
                view.act = act
                view.setAccessibilityLabel(title)
                view.setAccessibilityHelp(detail)
            case (.check(let name, let on, let act), let view as Button):
                if view.title != name { view.title = name }
                view.state = on ? .on : .off
                view.act = { [weak view] in act(view?.state == .on) }
            case (.button(let name, let enabled, let help, let act), let view as Button):
                if view.title != name { view.title = name }
                view.isEnabled = enabled
                view.toolTip = help.isEmpty ? nil : help
                view.act = act
            case (.link(let name, let act), let view as Button):
                if view.title != name { view.title = name }
                view.act = act
            case (.popup(let options, let selected, let act), let view as Popup):
                view.set(options, selected: selected)
                view.act = act
                view.setAccessibilityLabel(title)
                view.setAccessibilityHelp(detail)
            case (.field(let value, let placeholder, let width, _, let commit), let view as Field):
                view.width = width
                view.placeholderString = placeholder
                view.commit = commit
                view.show(value)
                view.setAccessibilityLabel(title)
            case (.text(let value), let view as NSTextField): view.stringValue = value
            case (.progress(let value), let view as NSProgressIndicator): view.doubleValue = value
            case (.menu(let name, let symbol, let help, let menu), let view as MenuButton):
                view.title = name
                view.image = symbol.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
                view.imagePosition = view.image == nil ? .noImage : .imageLeading
                view.toolTip = help.isEmpty ? nil : help
                view.build = menu
            default: break
            }
        }
    }

    final class Switch: NSSwitch {
        var act: (Bool) -> Void = { _ in }
        override init(frame: NSRect) { super.init(frame: frame); target = self; action = #selector(changed) }
        required init?(coder: NSCoder) { fatalError() }
        @objc private func changed() { act(state == .on) }
    }

    final class Button: NSButton {
        var act: () -> Void = {}
        override func sendAction(_ action: Selector?, to target: Any?) -> Bool { act(); return true }
    }

    final class MenuButton: NSButton {
        var build: () -> NSMenu = { NSMenu() }
        override func sendAction(_ action: Selector?, to target: Any?) -> Bool {
            build().popUp(positioning: nil, at: NSPoint(x: 0, y: isFlipped ? bounds.maxY + 4 : -4), in: self)
            return true
        }
    }

    final class Popup: NSPopUpButton {
        var act: (String) -> Void = { _ in }
        private var titles: [String] = []
        private var values: [String] = []
        override func sendAction(_ action: Selector?, to target: Any?) -> Bool {
            if values.indices.contains(indexOfSelectedItem) { act(values[indexOfSelectedItem]) }
            return true
        }
        func set(_ options: [(title: String, value: String)], selected: String) {
            if titles != options.map(\.title) || values != options.map(\.value) {
                titles = options.map(\.title)
                values = options.map(\.value)
                removeAllItems()
                // Through the menu: addItem(withTitle:) drops an earlier item of the same name.
                for title in titles { menu?.addItem(NSMenuItem(title: title, action: nil, keyEquivalent: "")) }
            }
            selectItem(at: values.firstIndex(of: selected) ?? -1)
        }
    }

    final class Field: NSTextField {
        var width: CGFloat = 200
        var commit: (String) -> Void = { _ in }
        private var shown = ""
        /// Shows a value from the host, unless the person is typing.
        func show(_ value: String) {
            guard currentEditor() == nil else { return }
            shown = value
            if stringValue != value { stringValue = value }
        }
        override func textDidEndEditing(_ notification: Notification) {
            super.textDidEndEditing(notification)
            guard stringValue != shown else { return }
            shown = stringValue
            commit(stringValue)
        }
    }
}
