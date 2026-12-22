import AppKit

/// A command bar over a window: type to find a command, a place or a record, and press Return.
///
/// The host answers each query with sections of items and calls refresh() when slower results arrive.
/// A command that needs words, such as a commit message, pushes a second mode. Escape, or Delete in an
/// empty field, goes back one mode and then closes the bar. Focus returns to where it was.
///
///     let bar = MatchCommandBar()
///     bar.present(in: window.contentView!, mode: .init(placeholder: "Search or run a command") { query in
///         [.init("Commands", items: MatchCommandBar.filter(commands, query))]
///     })
@MainActor
public final class MatchCommandBar: NSView, NSTextFieldDelegate, NSTableViewDataSource, NSTableViewDelegate {
    public struct Item {
        let id: String, title: String, detail: String, image: NSImage?, shortcut: String, keywords: String
        let enabled: Bool, staysOpen: Bool
        let run: () -> Void
        /// staysOpen keeps the bar up after the item runs, for an item that pushes another mode.
        public init(_ id: String, title: String, detail: String = "", image: NSImage? = nil, shortcut: String = "",
                    keywords: String = "", enabled: Bool = true, staysOpen: Bool = false, run: @escaping () -> Void) {
            self.id = id; self.title = title; self.detail = detail; self.image = image; self.shortcut = shortcut
            self.keywords = keywords; self.enabled = enabled; self.staysOpen = staysOpen; self.run = run
        }
    }

    public struct Section {
        let title: String, items: [Item]
        public init(_ title: String, items: [Item]) { self.title = title; self.items = items }
    }

    public struct Mode {
        let placeholder: String, label: String, initial: String
        let sections: (String) -> [Section]
        /// label is a short chip before the field that says which step this is.
        public init(placeholder: String, label: String = "", initial: String = "", sections: @escaping (String) -> [Section]) {
            self.placeholder = placeholder; self.label = label; self.initial = initial; self.sections = sections
        }
    }

    /// Every word of the query must appear in the title, detail or keywords. Titles that start with the query come first.
    public static func filter(_ items: [Item], _ query: String, limit: Int = .max) -> [Item] {
        let words = query.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return Array(items.prefix(limit)) }
        let found = items.enumerated().compactMap { index, item -> (rank: Int, index: Int, item: Item)? in
            let text = [item.title, item.detail, item.keywords].joined(separator: " ")
            guard words.allSatisfy({ text.localizedCaseInsensitiveContains($0) }) else { return nil }
            let start = item.title.range(of: query, options: [.caseInsensitive, .anchored]) != nil
            let inTitle = words.allSatisfy { item.title.localizedCaseInsensitiveContains($0) }
            return (start ? 0 : inTitle ? 1 : 2, index, item)
        }
        return found.sorted { ($0.rank, $0.index) < ($1.rank, $1.index) }.prefix(limit).map(\.item)
    }

    public var onDismiss: () -> Void = {}
    /// The tint under the text. Rows of code can sit behind the bar, so it is nearly opaque.
    public var panelColor: NSColor = .windowBackgroundColor { didSet { tint() } }
    public var selectionColor: NSColor = .controlAccentColor.withAlphaComponent(0.5)
    public var query: String { field.stringValue }
    public override var isFlipped: Bool { true }

    private enum Line { case heading(String), item(Item) }
    private var modes: [(mode: Mode, query: String)] = []
    private var lines: [Line] = []
    private var chosen: String?
    private weak var previous: NSResponder?
    private let panel = NSView(), content = Flipped()
    private let field = NSTextField(), chip = NSTextField(labelWithString: ""), rule = NSBox()
    private let scroll = MatchOverlayScrollView(), table = NSTableView()
    private static let fieldHeight: CGFloat = 54, rowHeight: CGFloat = 36, headingHeight: CGFloat = 28

    public init() {
        super.init(frame: .zero)
        panel.wantsLayer = true
        panel.shadow = NSShadow()
        panel.layer?.shadowColor = NSColor.black.cgColor
        panel.layer?.shadowOpacity = 0.38
        panel.layer?.shadowRadius = 30
        panel.layer?.shadowOffset = CGSize(width: 0, height: -12)
        let material: NSView
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = 20
            glass.contentView = content
            material = glass
        } else {
            let effect = NSVisualEffectView()
            effect.material = .popover
            effect.state = .active
            effect.wantsLayer = true
            effect.layer?.cornerRadius = 20
            effect.layer?.cornerCurve = .continuous
            effect.layer?.masksToBounds = true
            effect.addSubview(content)
            material = effect
        }
        for view in [material, content] { view.autoresizingMask = [.width, .height] }
        panel.addSubview(material)
        addSubview(panel)

        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 18)
        field.cell?.isScrollable = true
        field.cell?.usesSingleLineMode = true
        field.delegate = self
        chip.font = .systemFont(ofSize: 12, weight: .semibold)
        chip.alignment = .center
        chip.wantsLayer = true
        chip.layer?.cornerRadius = 6
        chip.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.12).cgColor
        rule.boxType = .separator
        let column = NSTableColumn(identifier: .init("command"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.headerView = nil
        table.style = .plain
        table.intercellSpacing = .zero
        table.backgroundColor = .clear
        table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
        table.refusesFirstResponder = true
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(clicked)
        table.setAccessibilityLabel("Results")
        scroll.documentView = table
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets(top: 4, left: 0, bottom: 8, right: 0)
        for view: NSView in [field, chip, rule, scroll] { content.addSubview(view) }
    }
    public required init?(coder: NSCoder) { fatalError("Create MatchCommandBar in code") }

    // A dynamic colour loses its light and dark sides once it has an alpha, so resolve it for this window first.
    private func tint() {
        guard #available(macOS 26, *), let glass = panel.subviews.first as? NSGlassEffectView else { return }
        effectiveAppearance.performAsCurrentDrawingAppearance {
            glass.tintColor = panelColor.usingColorSpace(.sRGB)?.withAlphaComponent(0.86)
        }
    }
    public override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        tint()
    }
    public override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        tint()
    }

    public var isPresented: Bool { superview != nil }

    public func present(in host: NSView, mode: Mode) {
        if superview == nil {
            // A focused text field hands focus to the window's shared editor; go back to the field itself.
            let responder = host.window?.firstResponder
            previous = (responder as? NSTextView)?.isFieldEditor == true ? (responder as? NSTextView)?.delegate as? NSResponder : responder
            frame = host.bounds
            autoresizingMask = [.width, .height]
            host.addSubview(self)
        }
        modes = []
        push(mode)
    }

    public func push(_ mode: Mode) {
        if let last = modes.indices.last { modes[last].query = field.stringValue }
        modes.append((mode, mode.initial))
        show()
    }

    /// Ask the current mode for its sections again, keeping the selected item when it is still there.
    public func refresh() {
        guard let mode = modes.last?.mode else { return }
        lines = mode.sections(field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { section in
            section.items.isEmpty ? [] : (section.title.isEmpty ? [] : [Line.heading(section.title)]) + section.items.map(Line.item)
        }
        table.reloadData()
        let kept = lines.firstIndex { if case .item(let item) = $0 { return item.enabled && item.id == chosen } else { return false } }
        if let row = kept ?? lines.indices.first(where: selectable) { select(row) }
        needsLayout = true
    }

    public func dismiss() {
        guard let window, superview != nil else { return }
        let target = previous
        removeFromSuperview()
        modes = []
        lines = []
        table.reloadData()
        if let target { window.makeFirstResponder(target) }
        onDismiss()
    }

    private func back() {
        guard modes.count > 1 else { return dismiss() }
        modes.removeLast()
        show()
    }

    private func show() {
        guard let (mode, query) = modes.last else { return }
        chip.stringValue = mode.label
        chip.isHidden = mode.label.isEmpty
        field.placeholderString = mode.placeholder
        field.setAccessibilityLabel(mode.placeholder)
        field.stringValue = query
        chosen = nil
        refresh()
        layoutSubtreeIfNeeded()
        window?.makeFirstResponder(field)
        field.currentEditor()?.selectedRange = NSRange(location: (query as NSString).length, length: 0)
    }

    public override func layout() {
        super.layout()
        let width = min(640, bounds.width - 48)
        let rows = lines.reduce(CGFloat.zero) { if case .heading = $1 { return $0 + Self.headingHeight } else { return $0 + Self.rowHeight } }
        let bars = window.map { bounds.height - $0.contentLayoutRect.maxY } ?? safeAreaInsets.top
        let top = max(bars + 12, floor(bounds.height * 0.16))
        let list = lines.isEmpty ? 0 : min(rows + 12, 9.5 * Self.rowHeight, bounds.height - top - Self.fieldHeight - 24)
        let height = Self.fieldHeight + max(0, list)
        panel.frame = NSRect(x: floor((bounds.width - width) / 2), y: top, width: width, height: height)
        panel.subviews.first?.frame = panel.bounds
        content.frame = panel.bounds
        var x: CGFloat = 20
        if !chip.isHidden {
            let w = ceil(chip.intrinsicContentSize.width) + 14
            chip.frame = NSRect(x: 16, y: 17, width: w, height: 20)
            x = 16 + w + 10
        }
        field.frame = NSRect(x: x, y: 15, width: width - x - 18, height: 24)
        rule.isHidden = lines.isEmpty
        rule.frame = NSRect(x: 0, y: Self.fieldHeight - 1, width: width, height: 1)
        scroll.frame = NSRect(x: 0, y: Self.fieldHeight, width: width, height: max(0, list))
        scroll.tile()
        table.tableColumns.first?.width = scroll.contentSize.width
    }

    // A click outside closes the bar; the views below never see it.
    public override func mouseDown(with event: NSEvent) {
        if !panel.frame.contains(convert(event.locationInWindow, from: nil)) { dismiss() }
    }

    public func controlTextDidChange(_ note: Notification) {
        chosen = nil
        refresh()
        if !lines.isEmpty { scroll.contentView.scroll(to: NSPoint(x: 0, y: -scroll.contentInsets.top)) }
    }

    public func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        switch selector {
        case #selector(moveDown(_:)): step(1)
        case #selector(moveUp(_:)): step(-1)
        case #selector(insertNewline(_:)): run(table.selectedRow)
        case #selector(cancelOperation(_:)): back()
        case #selector(insertTab(_:)), #selector(insertBacktab(_:)): break
        case #selector(deleteBackward(_:)) where field.stringValue.isEmpty && modes.count > 1: back()
        default: return false
        }
        return true
    }

    private func selectable(_ row: Int) -> Bool {
        if lines.indices.contains(row), case .item(let item) = lines[row] { return item.enabled }
        return false
    }
    private func step(_ direction: Int) {
        var row = table.selectedRow
        for _ in lines.indices {
            row = (row + direction + lines.count) % lines.count
            if selectable(row) { break }
        }
        guard selectable(row), case .item(let item) = lines[row] else { return }
        chosen = item.id
        select(row)
        // Focus stays in the field, so say the row that Return would run.
        NSAccessibility.post(element: field, notification: .announcementRequested, userInfo: [
            .announcement: [item.title, item.detail].filter { !$0.isEmpty }.joined(separator: ", "),
            .priority: NSAccessibilityPriorityLevel.high.rawValue
        ])
    }
    private func select(_ row: Int) {
        table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
        table.scrollRowToVisible(row)
    }
    @objc private func clicked() { run(table.clickedRow) }
    private func run(_ row: Int) {
        guard selectable(row), case .item(let item) = lines[row] else { return }
        if !item.staysOpen { dismiss() }
        item.run()
    }

    public func numberOfRows(in tableView: NSTableView) -> Int { lines.count }
    public func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
        if case .heading = lines[row] { return Self.headingHeight }
        return Self.rowHeight
    }
    public func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool { selectable(row) }
    public func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? {
        let view = MatchSelectionRow.reusable(in: tableView)
        view.selectionColor = selectionColor
        view.inset = NSSize(width: 8, height: 1)
        return view
    }
    public func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let id = NSUserInterfaceItemIdentifier("command")
        let cell = table.makeView(withIdentifier: id, owner: self) as? Cell ?? Cell()
        cell.identifier = id
        switch lines[row] {
        case .heading(let title): cell.set(title: title, item: nil)
        case .item(let item): cell.set(title: item.title, item: item)
        }
        return cell
    }

    private final class Flipped: NSView { override var isFlipped: Bool { true } }

    private final class Cell: NSTableCellView {
        private var title = "", item: Item?
        override var isFlipped: Bool { true }
        func set(title: String, item: Item?) {
            self.title = title
            self.item = item
            setAccessibilityElement(true)
            setAccessibilityRole(.staticText)
            setAccessibilityLabel([title, item?.detail ?? "", item?.shortcut ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
            needsDisplay = true
        }
        override func draw(_ dirtyRect: NSRect) {
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = .byTruncatingTail
            func text(_ string: String, _ font: NSFont, _ color: NSColor) -> NSAttributedString {
                NSAttributedString(string: string, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style])
            }
            func put(_ label: NSAttributedString, x: CGFloat, width: CGFloat) {
                let h = ceil(label.size().height)
                label.draw(with: NSRect(x: x, y: floor((bounds.height - h) / 2), width: max(0, width), height: h),
                           options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
            }
            guard let item else {
                let label = text(title, .systemFont(ofSize: 11, weight: .semibold), .secondaryLabelColor)
                label.draw(at: NSPoint(x: 20, y: bounds.height - 20))
                return
            }
            let alpha: CGFloat = item.enabled ? 1 : 0.4
            var right = bounds.width - 20
            if !item.shortcut.isEmpty {
                let label = text(item.shortcut, .systemFont(ofSize: 12, weight: .medium), .secondaryLabelColor.withAlphaComponent(alpha * 0.8))
                let w = ceil(label.size().width)
                put(label, x: right - w, width: w + 1)
                right -= w + 14
            }
            var x: CGFloat = 20
            if let image = item.image {
                let box = NSRect(x: x, y: floor((bounds.height - 16) / 2), width: 16, height: 16)
                if image.isTemplate {
                    let tinted = NSImage(size: box.size, flipped: false) { rect in
                        image.draw(in: rect)
                        NSColor.labelColor.withAlphaComponent(0.75).setFill()
                        rect.fill(using: .sourceIn)
                        return true
                    }
                    tinted.draw(in: box, from: .zero, operation: .sourceOver, fraction: alpha, respectFlipped: true, hints: nil)
                } else {
                    image.draw(in: box, from: .zero, operation: .sourceOver, fraction: alpha, respectFlipped: true, hints: nil)
                }
                x += 28
            }
            let label = text(title, .systemFont(ofSize: 13.5, weight: .medium), .labelColor.withAlphaComponent(alpha))
            let detail = text(item.detail, .systemFont(ofSize: 12), .secondaryLabelColor.withAlphaComponent(alpha))
            let room = right - x
            // The title keeps at least two thirds of the row; the detail takes what is left.
            let wanted = item.detail.isEmpty ? 0 : ceil(detail.size().width) + 1
            let width = min(ceil(label.size().width) + 1, max(room * 0.66, room - wanted - 12))
            put(label, x: x, width: width)
            if wanted > 0 { put(detail, x: x + width + 10, width: min(wanted, room - width - 10)) }
        }
    }
}
