import AppKit
import MatchAppKit

// Composed examples: whole screens built from native controls and the Match
// primitives, following the rules in ../README.md.

struct Example {
  let title: String
  let note: String
  let height: CGFloat
  let view: NSView
  var keep: [AnyObject] = []
}

/// A rounded outline standing in for a window's content area.
final class WindowFrame: NSView {
  override var isFlipped: Bool { true }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.cornerRadius = 14
    layer?.cornerCurve = .continuous
    layer?.masksToBounds = true
    layer?.borderWidth = 1
  }
  required init?(coder: NSCoder) { nil }
  override func updateLayer() {
    layer?.borderColor = NSColor.separatorColor.cgColor
    layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
  }
  override var wantsUpdateLayer: Bool { true }
}

/// A grouped section: one rounded fill, rows separated by inset hairlines.
final class GroupBox: NSView {
  override var isFlipped: Bool { true }
  var separators: [CGFloat] = []
  override func draw(_ dirtyRect: NSRect) {
    let path = NSBezierPath(roundedRect: bounds, xRadius: 10, yRadius: 10)
    NSColor.quinaryLabelColor.setFill()
    path.fill()
    NSColor.separatorColor.setFill()
    for y in separators { NSRect(x: 12, y: y, width: bounds.width - 24, height: 1 / (window?.backingScaleFactor ?? 2)).fill() }
  }
}

/// Lays out views in a flipped container from the top, with a fixed width.
@MainActor final class Column {
  let view = Flipped()
  var y: CGFloat = 0
  let width: CGFloat
  init(width: CGFloat) { self.width = width }
  func add(_ v: NSView, height: CGFloat, x: CGFloat = 0, gapAfter: CGFloat = 0) {
    v.frame = NSRect(x: x, y: y, width: width - x, height: height)
    view.addSubview(v)
    y += height + gapAfter
  }
  func header(_ s: String) { add(label(s.uppercased(), size: 10, weight: .semibold), height: 14, x: 12, gapAfter: 6) }
  func footer(_ s: String) {
    let l = label(s, size: 11)
    add(l, height: 30, x: 12, gapAfter: 14)
  }
  /// A settings group: label (and optional detail) on the left, control on the right.
  func group(_ rows: [(String, String?, NSView)]) {
    let box = GroupBox()
    var ry: CGFloat = 0
    for (i, (title, detail, control)) in rows.enumerated() {
      let h: CGFloat = detail == nil ? 40 : 52
      let t = label(title, size: 13, color: .labelColor)
      t.frame = NSRect(x: 14, y: ry + (detail == nil ? 12 : 9), width: width * 0.55, height: 17)
      box.addSubview(t)
      if let detail {
        let d = label(detail, size: 11)
        d.frame = NSRect(x: 14, y: ry + 27, width: width * 0.6, height: 15)
        box.addSubview(d)
      }
      var f = control.frame
      if f.size == .zero { f.size = control.fittingSize }
      f.origin = NSPoint(x: width - 14 - f.width, y: ry + floor((h - f.height) / 2))
      control.frame = f
      box.addSubview(control)
      ry += h
      if i < rows.count - 1 { box.separators.append(ry) }
    }
    add(box, height: ry, gapAfter: 8)
  }
}

@MainActor func sized<T: NSControl>(_ c: T, _ size: NSControl.ControlSize, width: CGFloat? = nil) -> T {
  c.controlSize = size
  c.sizeToFit()
  if let width { c.frame.size.width = width }
  return c
}

@MainActor func popup(_ items: [String], _ size: NSControl.ControlSize) -> NSPopUpButton {
  let p = NSPopUpButton()
  p.addItems(withTitles: items)
  return sized(p, size)
}

@MainActor func toggle(_ on: Bool, _ size: NSControl.ControlSize) -> NSSwitch {
  let s = NSSwitch()
  s.state = on ? .on : .off
  return sized(s, size)
}

// MARK: - Source list

struct ListItem {
  let title: String
  var icon: String? = nil
  var badge: String? = nil
  var header = false
}

/// A view-based source list. The table keeps a weak delegate, so the example keeps this alive.
@MainActor final class SourceList: NSObject, NSTableViewDataSource, NSTableViewDelegate {
  let items: [ListItem]
  let table = NSTableView()
  let scroll = NSScrollView()
  init(_ items: [ListItem], select: Int) {
    self.items = items
    super.init()
    let col = NSTableColumn(identifier: .init("c"))
    table.addTableColumn(col)
    table.headerView = nil
    table.style = .sourceList
    table.backgroundColor = .clear
    table.rowSizeStyle = .default
    table.dataSource = self
    table.delegate = self
    table.reloadData()
    table.selectRowIndexes([select], byExtendingSelection: false)
    scroll.documentView = table
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    col.resizingMask = .autoresizingMask
    table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
  }
  func numberOfRows(in tableView: NSTableView) -> Int { items.count }
  func tableView(_ tableView: NSTableView, isGroupRow row: Int) -> Bool { items[row].header }
  func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool { !items[row].header }
  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
    let item = items[row]
    let cell = NSTableCellView()
    let text = NSTextField(labelWithString: item.title)
    text.lineBreakMode = .byTruncatingTail
    cell.textField = text
    cell.addSubview(text)
    text.translatesAutoresizingMaskIntoConstraints = false
    var leading = cell.leadingAnchor
    if let name = item.icon, !item.header {
      let img = NSImageView(image: icon(name)!)
      img.contentTintColor = .controlAccentColor
      img.translatesAutoresizingMaskIntoConstraints = false
      cell.imageView = img
      cell.addSubview(img)
      NSLayoutConstraint.activate([
        img.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 2),
        img.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        img.widthAnchor.constraint(equalToConstant: 18),
      ])
      leading = img.trailingAnchor
    }
    NSLayoutConstraint.activate([
      text.leadingAnchor.constraint(equalTo: leading, constant: 6),
      text.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
    ])
    if let badge = item.badge {
      let b = NSTextField(labelWithString: badge)
      b.font = .systemFont(ofSize: 11, weight: .medium)
      b.textColor = .secondaryLabelColor
      b.translatesAutoresizingMaskIntoConstraints = false
      cell.addSubview(b)
      NSLayoutConstraint.activate([
        b.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -6),
        b.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        text.trailingAnchor.constraint(lessThanOrEqualTo: b.leadingAnchor, constant: -6),
      ])
    }
    return cell
  }
}

// MARK: - Settings

@MainActor func settingsExample(_ size: NSControl.ControlSize) -> Example {
  let root = Flipped()
  let sidebar = MatchGlassSidebar()
  let list = SourceList([
    ListItem(title: "Account", header: true),
    ListItem(title: "Profile", icon: "person.crop.circle"),
    ListItem(title: "Notifications", icon: "bell.badge", badge: "3"),
    ListItem(title: "App", header: true),
    ListItem(title: "General", icon: "gearshape"),
    ListItem(title: "Appearance", icon: "paintpalette"),
    ListItem(title: "Privacy", icon: "hand.raised"),
    ListItem(title: "Storage", icon: "internaldrive"),
  ], select: 5)
  let search = NSSearchField()
  search.placeholderString = "Search settings"
  search.controlSize = size
  if #available(macOS 26, *) { search.borderShape = .capsule }
  sidebar.contentView.addSubview(search)
  sidebar.contentView.addSubview(list.scroll)

  let content = NSScrollView()
  content.drawsBackground = false
  content.hasVerticalScroller = true
  content.autohidesScrollers = true
  let col = Column(width: 620)
  let title = label("Appearance", size: 20, weight: .bold, color: .labelColor)
  col.add(title, height: 26, x: 2, gapAfter: 16)
  col.header("Theme")
  let theme = NSSegmentedControl(labels: ["Auto", "Light", "Dark"], trackingMode: .selectOne, target: nil, action: nil)
  theme.segmentStyle = .automatic
  theme.selectedSegment = 0
  let well = NSColorWell(style: .minimal)
  well.color = .controlAccentColor
  well.frame.size = NSSize(width: 44, height: 24)
  col.group([
    ("Appearance", nil, sized(theme, size)),
    ("Accent colour", "Used for selection and the primary action", well),
    ("Sidebar icon size", nil, popup(["Small", "Medium", "Large"], size)),
  ])
  col.footer("Auto follows the system appearance and switches at sunset.")
  col.header("Text")
  let slider = sized(NSSlider(value: 13, minValue: 10, maxValue: 20, target: nil, action: nil), size, width: 180)
  slider.numberOfTickMarks = 6
  let stepperField = NSTextField(string: "1.2")
  stepperField.alignment = .right
  stepperField.frame.size = NSSize(width: 48, height: 22)
  let stepper = NSStepper()
  stepper.frame.size = NSSize(width: 19, height: 24)
  let stepRow = Flipped(frame: NSRect(x: 0, y: 0, width: 74, height: 24))
  stepperField.frame.origin = NSPoint(x: 0, y: 1); stepper.frame.origin = NSPoint(x: 54, y: 0)
  stepRow.addSubview(stepperField); stepRow.addSubview(stepper)
  col.group([
    ("Font size", nil, slider),
    ("Line spacing", nil, stepRow),
    ("Use monospaced digits", nil, toggle(true, size)),
  ])
  col.header("Motion")
  col.group([
    ("Reduce motion", "Replace sliding transitions with fades", toggle(false, size)),
    ("Play sound effects", nil, toggle(true, size)),
    ("Reset all appearance settings", nil, {
      let b = NSButton(title: "Reset…", target: nil, action: nil)
      b.controlSize = size
      MatchGlassCluster.style(b)
      b.sizeToFit()
      return b
    }()),
  ])
  col.view.frame = NSRect(x: 0, y: 0, width: col.width, height: col.y + 24)
  let doc = Flipped()
  doc.addSubview(col.view)
  content.documentView = doc
  root.addSubview(sidebar)
  root.addSubview(content)

  let layout = Layout { b in
    sidebar.frame = NSRect(x: 0, y: 0, width: 230, height: b.height)
    search.frame = NSRect(x: 12, y: b.height - 44, width: 206, height: search.fittingSize.height)
    list.scroll.frame = NSRect(x: 0, y: 0, width: 230, height: b.height - 54)
    content.frame = NSRect(x: 230, y: 0, width: b.width - 230, height: b.height)
    col.view.frame.origin = NSPoint(x: max(24, floor((b.width - 230 - col.width) / 2)), y: 24)
    doc.frame = NSRect(x: 0, y: 0, width: max(b.width - 230, col.view.frame.maxX + 24), height: col.view.frame.maxY + 24)
  }
  root.postsFrameChangedNotifications = true
  layout.watch(root)
  return Example(title: "Settings", note: "A flush sidebar with a source list and a capsule search field; grouped sections with the label on the left and the control on the right. Only the reset action is a glass button: switches, pop-ups and segments draw themselves.", height: 640, view: root, keep: [list, layout])
}

/// Runs a layout block whenever the watched view changes size.
@MainActor final class Layout: NSObject {
  let block: (NSRect) -> Void
  weak var view: NSView?
  init(_ block: @escaping (NSRect) -> Void) { self.block = block }
  func watch(_ v: NSView) {
    view = v
    NotificationCenter.default.addObserver(self, selector: #selector(changed), name: NSView.frameDidChangeNotification, object: v)
  }
  @objc func changed() { if let v = view { block(v.bounds) } }
}

// MARK: - Form

@MainActor func formExample(_ size: NSControl.ControlSize) -> Example {
  let root = Flipped()
  let labelWidth: CGFloat = 150, fieldWidth: CGFloat = 360
  var y: CGFloat = 28
  var x0: CGFloat = 0
  var rows: [(NSView, NSView, CGFloat)] = []
  func row(_ title: String, _ field: NSView, height: CGFloat? = nil, gap: CGFloat = 12) {
    let l = label(title, size: 13, color: .labelColor)
    l.alignment = .right
    let h = height ?? max(22, field.frame.height == 0 ? field.fittingSize.height : field.frame.height)
    rows.append((l, field, y))
    if field.frame.size == .zero || height != nil { field.frame.size = NSSize(width: field.frame.width == 0 ? fieldWidth : field.frame.width, height: h) }
    root.addSubview(l); root.addSubview(field)
    y += h + gap
  }
  func text(_ placeholder: String, _ value: String = "") -> NSTextField {
    let f = NSTextField(string: value)
    f.placeholderString = placeholder
    f.bezelStyle = .roundedBezel
    f.controlSize = size
    f.frame.size = NSSize(width: fieldWidth, height: f.fittingSize.height)
    return f
  }
  let heading = label("New project", size: 20, weight: .bold, color: .labelColor)
  root.addSubview(heading)
  y += 40
  row("Name", text("My project", "Harbor"))
  let email = text("name@example.com", "harbor@")
  row("Owner email", email, gap: 2)
  let error = label("Enter a full address, such as name@example.com.", size: 11, color: .systemRed)
  root.addSubview(error)
  let errorY = y
  y += 22
  let secure = NSSecureTextField(string: "hunter22")
  secure.bezelStyle = .roundedBezel
  secure.controlSize = size
  secure.frame.size = NSSize(width: fieldWidth, height: secure.fittingSize.height)
  row("Deploy key", secure)
  let role = popup(["Owner", "Maintainer", "Reader"], size)
  row("Your role", role)
  let date = NSDatePicker()
  date.datePickerStyle = .textFieldAndStepper
  date.datePickerElements = .yearMonthDay
  date.dateValue = Date()
  date.controlSize = size
  date.sizeToFit()
  row("Start date", date)
  let tokens = NSTokenField()
  tokens.objectValue = ["design", "glass", "macOS"]
  tokens.controlSize = size
  tokens.frame.size = NSSize(width: fieldWidth, height: 24)
  row("Tags", tokens)
  let notesScroll = NSScrollView()
  notesScroll.borderType = .bezelBorder
  notesScroll.hasVerticalScroller = true
  notesScroll.autohidesScrollers = true
  let notes = NSTextView(frame: NSRect(x: 0, y: 0, width: fieldWidth, height: 80))
  notes.string = "A notes field grows with its text and scrolls past four lines."
  notes.font = .systemFont(ofSize: 13)
  notes.textContainerInset = NSSize(width: 4, height: 6)
  notes.autoresizingMask = [.width]
  notesScroll.documentView = notes
  notesScroll.frame.size = NSSize(width: fieldWidth, height: 84)
  row("Notes", notesScroll, height: 84)
  let visibility = Flipped(frame: NSRect(x: 0, y: 0, width: fieldWidth, height: 44))
  for (i, t) in ["Private: only invited people", "Public: anyone with the link"].enumerated() {
    let r = NSButton(radioButtonWithTitle: t, target: nil, action: nil)
    r.controlSize = size
    r.state = i == 0 ? .on : .off
    r.sizeToFit()
    r.frame.origin = NSPoint(x: 0, y: CGFloat(i) * 22)
    visibility.addSubview(r)
  }
  row("Visibility", visibility, height: 44)
  let checks = Flipped(frame: NSRect(x: 0, y: 0, width: fieldWidth, height: 44))
  for (i, (t, on)) in [("Email me about reviews", true), ("Allow forks", false)].enumerated() {
    let c = NSButton(checkboxWithTitle: t, target: nil, action: nil)
    c.controlSize = size
    c.state = on ? .on : .off
    c.sizeToFit()
    c.frame.origin = NSPoint(x: 0, y: CGFloat(i) * 22)
    checks.addSubview(c)
  }
  row("Options", checks, height: 44)
  let disabled = text("Generated after saving")
  disabled.isEnabled = false
  row("Project ID", disabled)
  let actions = MatchGlassCluster()
  let cancel = NSButton(title: "Cancel", target: nil, action: nil), save = NSButton(title: "Create Project", target: nil, action: nil)
  for b in [cancel, save] { b.controlSize = size }
  MatchGlassCluster.style(cancel)
  MatchGlassCluster.style(save, prominent: true)
  save.keyEquivalent = "\r"
  actions.arrange([cancel, save], gap: 10)
  root.addSubview(actions)
  let total = y + 8 + actions.frame.height + 28

  let layout = Layout { b in
    x0 = max(24, floor((b.width - labelWidth - 16 - fieldWidth) / 2))
    heading.frame = NSRect(x: x0 + labelWidth + 16, y: 28, width: fieldWidth, height: 26)
    for (l, f, ry) in rows {
      l.frame = NSRect(x: x0, y: ry + floor((min(f.frame.height, 24) - 17) / 2), width: labelWidth, height: 17)
      f.frame.origin = NSPoint(x: x0 + labelWidth + 16, y: ry)
    }
    error.frame = NSRect(x: x0 + labelWidth + 18, y: errorY, width: fieldWidth, height: 16)
    actions.frame.origin = NSPoint(x: x0 + labelWidth + 16 + fieldWidth - actions.frame.width, y: total - 28 - actions.frame.height)
  }
  root.postsFrameChangedNotifications = true
  layout.watch(root)
  return Example(title: "Form", note: "Right-aligned labels, fields on one edge, an inline error under the field it belongs to, a disabled field, and one prominent action (Return) beside a plain Cancel, on one glass cluster. Fields keep their standard bezels: no glass on inputs.", height: total, view: root, keep: [layout])
}

// MARK: - Sidebar app

/// Rows drawn on a plain background so glass over them has detail to refract.
final class MessageList: NSView {
  override var isFlipped: Bool { true }
  let rows = (0..<24).map { i in
    (["Release notes for 2.4", "Glass review", "Icon set update", "Weekly sync", "Crash in toolbar", "Settings polish"][i % 6],
     ["Ships Thursday after the final pass.", "Two tiles need another look.", "Journal glyph redrawn on the grid.", "Agenda attached.", "Only when the window is narrow.", "Grouped sections now match."][i % 6])
  }
  var selected = 1
  override func draw(_ dirtyRect: NSRect) {
    for (i, (t, d)) in rows.enumerated() {
      let r = NSRect(x: 8, y: CGFloat(i) * 62 + 4, width: bounds.width - 16, height: 58)
      if i == selected {
        NSColor.selectedContentBackgroundColor.setFill()
        NSBezierPath(roundedRect: r, xRadius: 8, yRadius: 8).fill()
      }
      let primary: NSColor = i == selected ? .alternateSelectedControlTextColor : .labelColor
      let secondary: NSColor = i == selected ? .alternateSelectedControlTextColor.withAlphaComponent(0.8) : .secondaryLabelColor
      (t as NSString).draw(at: NSPoint(x: r.minX + 12, y: r.minY + 9), withAttributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: primary])
      (d as NSString).draw(at: NSPoint(x: r.minX + 12, y: r.minY + 30), withAttributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: secondary])
      if i != selected && i + 1 != selected {
        NSColor.separatorColor.setFill()
        NSRect(x: r.minX + 12, y: r.maxY + 2, width: r.width - 24, height: 0.5).fill()
      }
    }
  }
}

@MainActor func sidebarExample(_ size: NSControl.ControlSize) -> Example {
  let root = Flipped()
  let sidebar = MatchGlassSidebar()
  let list = SourceList([
    ListItem(title: "Library", header: true),
    ListItem(title: "Inbox", icon: "tray", badge: "12"),
    ListItem(title: "Starred", icon: "star"),
    ListItem(title: "Drafts", icon: "doc", badge: "2"),
    ListItem(title: "Sent", icon: "paperplane"),
    ListItem(title: "Projects", header: true),
    ListItem(title: "Atlas", icon: "folder"),
    ListItem(title: "Harbor", icon: "folder"),
    ListItem(title: "Juniper", icon: "folder"),
  ], select: 1)
  let add = NSButton(title: "New Project", image: icon("plus")!, target: nil, action: nil)
  add.isBordered = false
  add.imagePosition = .imageLeading
  add.controlSize = size
  add.contentTintColor = .secondaryLabelColor
  add.sizeToFit()
  sidebar.contentView.addSubview(list.scroll)
  sidebar.contentView.addSubview(add)

  let listScroll = NSScrollView()
  listScroll.hasVerticalScroller = true
  listScroll.autohidesScrollers = true
  listScroll.drawsBackground = false
  let messages = MessageList()
  listScroll.documentView = messages
  let divider = NSBox(); divider.boxType = .separator

  let detail = NSScrollView()
  detail.drawsBackground = false
  detail.hasVerticalScroller = true
  detail.autohidesScrollers = true
  let body = NSTextView()
  body.isEditable = false
  body.drawsBackground = false
  body.textContainerInset = NSSize(width: 28, height: 24)
  let para = String(repeating: "The detail pane scrolls under the floating action bar at the bottom. Glass there has real text to bend, so check it stays readable and the buttons stay distinct while you scroll. ", count: 3)
  body.textStorage?.setAttributedString({
    let s = NSMutableAttributedString(string: "Glass review\n", attributes: [.font: NSFont.systemFont(ofSize: 22, weight: .bold), .foregroundColor: NSColor.labelColor])
    s.append(NSAttributedString(string: "From Juniper · Today 10:58\n\n", attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor.secondaryLabelColor]))
    for _ in 0..<16 { s.append(NSAttributedString(string: para + "\n\n", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.labelColor])) }
    return s
  }())
  body.isVerticallyResizable = true
  body.isHorizontallyResizable = false
  body.textContainer?.widthTracksTextView = true
  body.autoresizingMask = [.width]
  detail.documentView = body

  // A floating action bar over content: one glass cluster, round icons, one prominent action.
  let bar = MatchGlassCluster(spacing: 8)
  var barButtons: [NSButton] = []
  for (n, tip) in [("arrowshape.turn.up.left", "Reply"), ("archivebox", "Archive"), ("trash", "Delete")] {
    let b = NSButton(image: icon(n)!, target: nil, action: nil)
    b.toolTip = tip
    b.controlSize = size
    MatchGlassCluster.style(b, round: true)
    barButtons.append(b)
  }
  let done = NSButton(title: "Mark Done", target: nil, action: nil)
  done.controlSize = size
  MatchGlassCluster.style(done, prominent: true)
  barButtons.append(done)
  bar.arrange(barButtons, gap: 8)

  for v in [sidebar, listScroll, divider, detail, bar] as [NSView] { root.addSubview(v) }
  let layout = Layout { b in
    let sw: CGFloat = 220, lw: CGFloat = min(320, (b.width - sw) * 0.4)
    sidebar.frame = NSRect(x: 0, y: 0, width: sw, height: b.height)
    list.scroll.frame = NSRect(x: 0, y: 36, width: sw, height: b.height - 36)
    add.frame.origin = NSPoint(x: 14, y: 10)
    listScroll.frame = NSRect(x: sw, y: 0, width: lw, height: b.height)
    messages.frame = NSRect(x: 0, y: 0, width: lw, height: CGFloat(messages.rows.count) * 62 + 8)
    divider.frame = NSRect(x: sw + lw, y: 0, width: 1, height: b.height)
    detail.frame = NSRect(x: sw + lw + 1, y: 0, width: b.width - sw - lw - 1, height: b.height)
    let w = detail.contentSize.width
    body.textContainer?.containerSize = NSSize(width: w - 56, height: .greatestFiniteMagnitude)
    body.layoutManager?.ensureLayout(for: body.textContainer!)
    let used = body.layoutManager?.usedRect(for: body.textContainer!).height ?? 0
    body.frame = NSRect(x: 0, y: 0, width: w, height: ceil(used) + 48)
    // Leave room to scroll the last paragraph above the floating bar.
    detail.contentInsets.bottom = bar.frame.height + 36
    detail.automaticallyAdjustsContentInsets = false
    bar.frame.origin = NSPoint(x: detail.frame.midX - bar.frame.width / 2, y: b.height - bar.frame.height - 18)
  }
  root.postsFrameChangedNotifications = true
  layout.watch(root)
  return Example(title: "Sidebar app", note: "A flush sidebar (the default) with a source list, badges and a quiet add action; a message list; a detail pane that scrolls under a floating glass action bar. Floating sidebars only when a design asks for them.", height: 640, view: root, keep: [list, layout])
}
