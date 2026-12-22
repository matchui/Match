import AppKit
import MatchAppKit

// Match glass gallery: every MatchAppKit glass primitive, and the native
// controls the docs recommend, in each state over hard backdrops.
// Build with Gallery/build.sh (it stamps the real SDK version; without it
// AppKit runs in compatibility mode and nothing here draws glass).

enum Backdrop: CaseIterable {
  case dark, light, colour, busy
  var name: String {
    switch self {
    case .dark: "Dark"
    case .light: "Light"
    case .colour: "Colour"
    case .busy: "Busy"
    }
  }
}

final class GalleryBackdrop: NSView {
  let kind: Backdrop
  let rounded: Bool
  init(_ kind: Backdrop, rounded: Bool = true) {
    self.kind = kind
    self.rounded = rounded
    super.init(frame: .zero)
  }
  required init?(coder: NSCoder) { nil }
  override var isFlipped: Bool { true }
  override func draw(_ dirtyRect: NSRect) {
    if rounded { NSBezierPath(roundedRect: bounds, xRadius: 10, yRadius: 10).addClip() }
    switch kind {
    case .dark:
      NSColor(srgbRed: 0.09, green: 0.09, blue: 0.10, alpha: 1).setFill()
      bounds.fill()
    case .light:
      NSColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1).setFill()
      bounds.fill()
    case .colour:
      NSGradient(colors: [
        NSColor(srgbRed: 1.0, green: 0.42, blue: 0.21, alpha: 1),
        NSColor(srgbRed: 0.93, green: 0.18, blue: 0.55, alpha: 1),
        NSColor(srgbRed: 0.35, green: 0.30, blue: 0.95, alpha: 1),
        NSColor(srgbRed: 0.10, green: 0.75, blue: 0.80, alpha: 1),
      ])!.draw(in: bounds, angle: 0)
    case .busy:
      // Black and white stripes with small text: the hardest case for legibility.
      NSColor.white.setFill()
      bounds.fill()
      NSColor.black.setFill()
      var x: CGFloat = -bounds.height
      while x < bounds.width {
        let p = NSBezierPath()
        p.move(to: NSPoint(x: x, y: 0))
        p.line(to: NSPoint(x: x + 10, y: 0))
        p.line(to: NSPoint(x: x + 10 + bounds.height, y: bounds.height))
        p.line(to: NSPoint(x: x + bounds.height, y: bounds.height))
        p.fill()
        x += 22
      }
      let attrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 9, weight: .bold),
        .foregroundColor: NSColor(srgbRed: 0.85, green: 0.1, blue: 0.1, alpha: 1),
      ]
      var y: CGFloat = 2
      while y < bounds.height {
        ("diff --git a/Sources/main.swift b/Sources/main.swift  @@ -12,7 +12,9 @@  func layout() " as NSString)
          .draw(at: NSPoint(x: 4, y: y), withAttributes: attrs)
        y += 13
      }
    }
  }
}

final class Flipped: NSView { override var isFlipped: Bool { true } }

func label(_ s: String, size: CGFloat = 11, weight: NSFont.Weight = .regular, color: NSColor = .secondaryLabelColor) -> NSTextField {
  let l = NSTextField(labelWithString: s)
  l.font = .systemFont(ofSize: size, weight: weight)
  l.textColor = color
  l.lineBreakMode = .byWordWrapping
  l.maximumNumberOfLines = 0
  return l
}

func icon(_ name: String) -> NSImage? { NSImage(systemSymbolName: name, accessibilityDescription: name) }

struct Specimen {
  let name: String
  let make: (NSControl.ControlSize) -> NSView
}

struct Section {
  let title: String
  let note: String
  let height: CGFloat
  let specimens: [Specimen]
}

@MainActor func glassButton(_ title: String, image: String? = nil, prominent: Bool = false, round: Bool = false, enabled: Bool = true) -> (NSControl.ControlSize) -> NSButton {
  { size in
    let b = NSButton(title: title, target: nil, action: nil)
    if let image { b.image = icon(image); b.imagePosition = title.isEmpty ? .imageOnly : .imageLeading }
    b.controlSize = size
    MatchGlassCluster.style(b, prominent: prominent, round: round)
    b.isEnabled = enabled
    b.sizeToFit()
    if round {
      // A circle as tall as a capsule of the same control size.
      let probe = NSButton(title: "Aa", target: nil, action: nil)
      probe.controlSize = size
      MatchGlassCluster.style(probe)
      probe.sizeToFit()
      b.frame.size = NSSize(width: probe.frame.height, height: probe.frame.height)
    }
    return b
  }
}

@MainActor func segmented(_ labels: [String], icons: [String]? = nil, iconOnly: Bool = false, enabled: Bool = true) -> (NSControl.ControlSize) -> NSView {
  { size in
    let s = NSSegmentedControl(labels: iconOnly ? labels.map { _ in "" } : labels, trackingMode: .selectOne, target: nil, action: nil)
    s.controlSize = size
    s.segmentStyle = .automatic
    if let icons { for (i, n) in icons.enumerated() { s.setImage(icon(n), forSegment: i) } }
    if iconOnly { for i in labels.indices { s.setToolTip(labels[i], forSegment: i) } }
    s.selectedSegment = 0
    s.isEnabled = enabled
    s.sizeToFit()
    return s
  }
}

@MainActor func glassPanel(_ text: String, radius: CGFloat, clear: Bool = false, tint: NSColor? = nil, interactive: Bool = false, size: NSSize = NSSize(width: 130, height: 44)) -> (NSControl.ControlSize) -> NSView {
  { _ in
    let content = Flipped(frame: NSRect(origin: .zero, size: size))
    let t = label(text, size: 12, weight: .medium, color: .labelColor)
    t.alignment = .center
    t.frame = NSRect(x: 4, y: (size.height - 16) / 2, width: size.width - 8, height: 16)
    content.addSubview(t)
    guard #available(macOS 26, *) else { return content }
    let g = NSGlassEffectView(frame: content.frame)
    g.cornerRadius = radius
    if clear { g.style = .clear }
    g.tintColor = tint
    if interactive, #available(macOS 27, *) { g.effectIsInteractive = true }
    g.contentView = content
    return g
  }
}

@MainActor func sections() -> [Section] {
  let accent = NSColor.controlAccentColor
  return [
    Section(title: "Glass buttons", note: "NSButton with bezelStyle .glass via MatchGlassCluster.style. Hover and press them: the highlight is live. Only the primary action is prominent.", height: 64, specimens: [
      Specimen(name: "Text", make: glassButton("Stage")),
      Specimen(name: "Icon + text", make: glassButton("Open", image: "folder")),
      Specimen(name: "Round icon", make: glassButton("", image: "info", round: true)),
      Specimen(name: "Prominent", make: glassButton("Commit…", prominent: true)),
      Specimen(name: "Prominent icon", make: glassButton("", image: "checkmark", prominent: true, round: true)),
      Specimen(name: "Disabled", make: glassButton("Stage", enabled: false)),
      Specimen(name: "Disabled prominent", make: glassButton("Commit…", prominent: true, enabled: false)),
    ]),
    Section(title: "MatchGlassCluster", note: "Related glass buttons on one NSGlassEffectContainerView: they render in one pass and merge when close. Spacing is the merge distance.", height: 64, specimens: [0, 8, 24].map { spacing in
      Specimen(name: "spacing \(spacing)") { size in
        let c = MatchGlassCluster(spacing: CGFloat(spacing))
        c.arrange([glassButton("", image: "arrow.up.and.down", round: true)(size), glassButton("Stage")(size), glassButton("Commit…", prominent: true)(size)])
        return c
      }
    } + [Specimen(name: "disabled") { size in
      let c = MatchGlassCluster()
      c.arrange([glassButton("Stage", enabled: false)(size), glassButton("Commit…", prominent: true, enabled: false)(size)])
      return c
    }]),
    Section(title: "Segmented controls in content", note: "NSSegmentedControl, segmentStyle .automatic, outside the toolbar. In a toolbar use NSToolbarItemGroup with selectionMode .selectOne (see this window's toolbar), never a custom view.", height: 64, specimens: [
      Specimen(name: "Text", make: segmented(["Day", "Week", "Month"])),
      Specimen(name: "Icon + text", make: segmented(["Commits", "Changes"], icons: ["point.3.connected.trianglepath.dotted", "arrow.triangle.branch"])),
      Specimen(name: "Icon only", make: segmented(["List", "Grid", "Columns"], icons: ["list.bullet", "square.grid.2x2", "rectangle.split.3x1"], iconOnly: true)),
      Specimen(name: "Disabled", make: segmented(["Day", "Week", "Month"], enabled: false)),
    ]),
    Section(title: "Fields and menus", note: "Search fields and pop-ups draw their own glass on macOS 26 and later. Never add another glass around them.", height: 64, specimens: [
      Specimen(name: "Search") { size in
        let f = NSSearchField(); f.controlSize = size; f.placeholderString = "Search commits"
        if #available(macOS 26, *) { f.borderShape = .capsule }
        f.frame.size = NSSize(width: 170, height: f.fittingSize.height); return f
      },
      Specimen(name: "Search, filled") { size in
        let f = NSSearchField(); f.controlSize = size; f.stringValue = "fix: glass"
        if #available(macOS 26, *) { f.borderShape = .capsule }
        f.frame.size = NSSize(width: 170, height: f.fittingSize.height); return f
      },
      Specimen(name: "Search, disabled") { size in
        let f = NSSearchField(); f.controlSize = size; f.placeholderString = "Search"; f.isEnabled = false
        if #available(macOS 26, *) { f.borderShape = .capsule }
        f.frame.size = NSSize(width: 170, height: f.fittingSize.height); return f
      },
      Specimen(name: "Pop-up") { size in
        let p = NSPopUpButton(); p.controlSize = size; p.addItems(withTitles: ["All branches", "main", "release"])
        p.sizeToFit(); return p
      },
      Specimen(name: "Pull-down") { size in
        let p = NSPopUpButton(frame: .zero, pullsDown: true); p.controlSize = size
        p.addItems(withTitles: ["Actions", "Fetch", "Pull", "Push"]); p.sizeToFit(); return p
      },
    ]),
    Section(title: "MatchGlassControl", note: "Adds one glass capsule around a control that has none (a borderless button, a custom view). Around a control that draws its own glass it adds nothing: compare the search field with the one above.", height: 64, specimens: [
      Specimen(name: "Borderless button") { size in
        let b = NSButton(title: "Copy", image: icon("doc.on.doc")!, target: nil, action: nil)
        b.isBordered = false; b.controlSize = size
        return MatchGlassControl(b, size: NSSize(width: 96, height: 32))
      },
      Specimen(name: "Tint accent") { size in
        let b = NSButton(title: "Copy", image: icon("doc.on.doc")!, target: nil, action: nil)
        b.isBordered = false; b.controlSize = size
        return MatchGlassControl(b, size: NSSize(width: 96, height: 32), tint: accent)
      },
      Specimen(name: "Interactive (27)") { size in
        let b = NSButton(title: "Copy", image: icon("doc.on.doc")!, target: nil, action: nil)
        b.isBordered = false; b.controlSize = size
        return MatchGlassControl(b, size: NSSize(width: 96, height: 32), interactive: true)
      },
      Specimen(name: "Search (passes through)") { size in
        let f = NSSearchField(); f.controlSize = size; f.placeholderString = "Search"
        return MatchGlassControl(f, size: NSSize(width: 150, height: 30))
      },
    ]),
    Section(title: "NSGlassEffectView", note: "The raw material. Regular for almost everything; Clear only over rich media that can take dimming. Tint marks a primary or selected state.", height: 72, specimens: [
      Specimen(name: "Regular r12", make: glassPanel("Regular", radius: 12)),
      Specimen(name: "Regular capsule", make: glassPanel("Capsule", radius: 22)),
      Specimen(name: "Clear", make: glassPanel("Clear", radius: 22, clear: true)),
      Specimen(name: "Tint accent", make: glassPanel("Tinted", radius: 22, tint: accent)),
      Specimen(name: "Tint 30%", make: glassPanel("Soft tint", radius: 22, tint: accent.withAlphaComponent(0.3))),
      Specimen(name: "Interactive (27)", make: glassPanel("Hover me", radius: 22, interactive: true)),
    ]),
    Section(title: "Merging", note: "Two glass shapes in one NSGlassEffectContainerView merge when closer than its spacing. Without a container each draws alone.", height: 72, specimens: [(0.0, 8.0), (30.0, 8.0), (30.0, 40.0)].map { spacing, gap in
      Specimen(name: "spacing \(Int(spacing)), gap \(Int(gap))") { _ in
        let root = Flipped(frame: NSRect(x: 0, y: 0, width: 44 * 2 + gap, height: 44))
        guard #available(macOS 26, *) else { return root }
        let container = NSGlassEffectContainerView(frame: root.bounds)
        container.spacing = spacing
        let inner = Flipped(frame: root.bounds)
        for i in 0..<2 {
          let g = NSGlassEffectView(frame: NSRect(x: CGFloat(i) * (44 + gap), y: 0, width: 44, height: 44))
          g.cornerRadius = 22
          let img = NSImageView(image: icon(i == 0 ? "minus" : "plus")!)
          img.frame = NSRect(x: 12, y: 12, width: 20, height: 20)
          let c = Flipped(frame: g.bounds); c.addSubview(img); g.contentView = c
          inner.addSubview(g)
        }
        container.contentView = inner
        return container
      }
    }),
    Section(title: "Text on glass", note: "Primary and secondary text on a glass panel. Check it stays readable on every backdrop, and with Reduce Transparency and Increase Contrast.", height: 84, specimens: [false, true].map { clear in
      Specimen(name: clear ? "Clear" : "Regular") { _ in
        let size = NSSize(width: 150, height: 60)
        let content = Flipped(frame: NSRect(origin: .zero, size: size))
        let a = label("Glass toolbar", size: 13, weight: .semibold, color: .labelColor)
        a.frame = NSRect(x: 12, y: 11, width: 130, height: 18)
        let b = label("a1b2c3d · 2 files", size: 11, color: .secondaryLabelColor)
        b.frame = NSRect(x: 12, y: 31, width: 130, height: 16)
        content.addSubview(a); content.addSubview(b)
        guard #available(macOS 26, *) else { return content }
        let g = NSGlassEffectView(frame: content.frame)
        g.cornerRadius = 14
        if clear { g.style = .clear }
        g.contentView = content
        return g
      }
    }),
    Section(title: "MatchGlassSidebar", note: "Flush is the default: the standard sidebar material with a hairline. Floating (an inset glass panel) only when a design asks for it.", height: 112, specimens: [false, true].map { floating in
      Specimen(name: floating ? "floating: true" : "flush (default)") { _ in
        let s = MatchGlassSidebar(floating: floating, cornerRadius: 14)
        s.frame = NSRect(x: 0, y: 0, width: 150, height: 96)
        for (i, t) in ["Branches", "Remotes", "Tags"].enumerated() {
          let l = label(t, size: 12, color: .labelColor)
          l.frame = NSRect(x: 12, y: 96 - 28 - CGFloat(i) * 22, width: 120, height: 16)
          s.contentView.addSubview(l)
        }
        s.layout()
        return s
      }
    }),
    Section(title: "MatchToolbarGroup (macOS 14 and 15)", note: "Fixed hit sizes for image-only actions on older systems. On macOS 26 use a native NSToolbarItemGroup instead.", height: 64, specimens: [
      Specimen(name: "Two actions") { size in
        let a = NSButton(image: icon("folder")!, target: nil, action: nil), b = NSButton(image: icon("arrow.clockwise")!, target: nil, action: nil)
        for x in [a, b] { x.bezelStyle = .texturedRounded; x.controlSize = size }
        return MatchToolbarGroup([(a, 36), (b, 36)], height: 28)
      },
    ]),
  ]
}

@MainActor final class Gallery: NSObject, NSApplicationDelegate, NSToolbarDelegate, NSWindowDelegate {
  let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 860),
    styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
  let scroll = NSScrollView()
  var size: NSControl.ControlSize = .regular
  var page = 0
  var keep: [AnyObject] = []
  let gutter: CGFloat = 92
  let modes = MatchModeSwitch([
    ("Primitives", icon("square.grid.2x2")), ("Settings", icon("gearshape")), ("Form", icon("list.bullet.rectangle")),
    ("Sidebar", icon("sidebar.left")), ("Commands", icon("command")),
    ("Tabs", icon("rectangle.topthird.inset.filled")),
  ])

  func applicationDidFinishLaunching(_ n: Notification) {
    window.title = "Match Glass Gallery"
    window.delegate = self
    window.setFrame(NSRect(origin: .zero, size: NSSize(width: 1480, height: 920)), display: false)
    window.subtitle = status()
    let toolbar = NSToolbar(identifier: "gallery")
    toolbar.delegate = self
    toolbar.displayMode = .iconOnly
    toolbar.centeredItemIdentifiers = [.init("Mode")]
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = true
    scroll.autohidesScrollers = true
    scroll.drawsBackground = true
    scroll.backgroundColor = .windowBackgroundColor
    window.contentView = scroll
    page = Int(ProcessInfo.processInfo.environment["GALLERY_PAGE"] ?? "0") ?? 0
    modes.selectedIndex = page
    modes.onPick = { [weak self] in self?.pickPage($0) }
    rebuild()
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(accessibilityChanged),
      name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
    if let path = ProcessInfo.processInfo.environment["GALLERY_CAPTURE"] {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [self] in
        let v = scroll.documentView!
        if ProcessInfo.processInfo.environment["GALLERY_DUMP"] != nil {
          func dump(_ x: NSView, _ d: Int) {
            guard d < 11 else { return }
            let name = String(describing: type(of: x))
            let text = (x as? NSTextField)?.stringValue ?? (x as? NSButton)?.title ?? ""
            print(String(repeating: "  ", count: d) + name, x.frame.integral, text.prefix(24), x.isHidden ? "HIDDEN" : "")
            x.subviews.forEach { dump($0, d + 1) }
          }
          dump(v, 0)
          fflush(stdout)
        }
        let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds)!
        v.cacheDisplay(in: v.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
        NSApp.terminate(nil)
      }
    }
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func status() -> String {
    let ws = NSWorkspace.shared
    let v = ProcessInfo.processInfo.operatingSystemVersion
    var parts = ["macOS \(v.majorVersion).\(v.minorVersion)"]
    if ws.accessibilityDisplayShouldReduceTransparency { parts.append("Reduce Transparency") }
    if ws.accessibilityDisplayShouldIncreaseContrast { parts.append("Increase Contrast") }
    if ws.accessibilityDisplayShouldReduceMotion { parts.append("Reduce Motion") }
    if #unavailable(macOS 26) { parts.append("no Liquid Glass before macOS 26") }
    return parts.joined(separator: " · ")
  }
  @objc func accessibilityChanged() { window.subtitle = status() }
  // Bands fill the window's width; rebuild once a resize settles.
  func windowDidResize(_ n: Notification) { if !window.inLiveResize { rebuild() } }
  func windowDidEndLiveResize(_ n: Notification) { rebuild() }

  func rebuild() {
    keep = []
    if page > 0 {
      let width = max(scroll.contentSize.width, 900)
      let doc = Flipped()
      let example: Example = [settingsExample, formExample, sidebarExample, commandExample, tabsExample][page - 1](size)
      keep = example.keep
      let t = label(example.title, size: 15, weight: .semibold, color: .labelColor)
      t.frame = NSRect(x: 24, y: 16, width: width - 48, height: 20)
      let n = label(example.note, size: 11)
      n.frame = NSRect(x: 24, y: 38, width: width - 48, height: 30)
      let frameView = WindowFrame(frame: NSRect(x: 24, y: 76, width: width - 48, height: example.height))
      example.view.frame = frameView.bounds
      example.view.autoresizingMask = [.width, .height]
      frameView.addSubview(example.view)
      for v in [t, n, frameView] as [NSView] { doc.addSubview(v) }
      doc.frame = NSRect(x: 0, y: 0, width: width, height: 76 + example.height + 32)
      scroll.documentView = doc
      return
    }
    let all = sections()
    let maxCols = all.map(\.specimens.count).max() ?? 1
    let width = max(scroll.contentSize.width, gutter + CGFloat(maxCols) * 150 + 24)
    let bandWidth = width - gutter - 24
    let doc = Flipped()
    var y: CGFloat = 0
    // A busy strip at the top so the toolbar glass has something hard to sit on when scrolled.
    let strip = GalleryBackdrop(.busy, rounded: false)
    strip.frame = NSRect(x: 0, y: 0, width: width, height: 56)
    doc.addSubview(strip)
    let intro = label("Scroll this strip under the toolbar to judge the toolbar glass. Hover and click everything. Toggle Reduce Transparency and Increase Contrast in System Settings → Accessibility → Display; the subtitle shows what is on.", size: 12, color: .labelColor)
    intro.frame = NSRect(x: 24, y: 70, width: width - 48, height: 34)
    doc.addSubview(intro)
    y = 116
    for s in all {
      let t = label(s.title, size: 15, weight: .semibold, color: .labelColor)
      t.frame = NSRect(x: 24, y: y, width: width - 48, height: 20)
      doc.addSubview(t)
      let note = label(s.note, size: 11)
      note.frame = NSRect(x: 24, y: y + 22, width: width - 48, height: 30)
      doc.addSubview(note)
      y += 56
      let column = floor(bandWidth / CGFloat(s.specimens.count))
      for (i, sp) in s.specimens.enumerated() {
        let h = label(sp.name, size: 10, weight: .medium)
        h.alignment = .center
        h.frame = NSRect(x: gutter + CGFloat(i) * column, y: y, width: column, height: 14)
        doc.addSubview(h)
      }
      y += 18
      for b in Backdrop.allCases {
        let name = label(b.name, size: 11, weight: .medium)
        name.frame = NSRect(x: 24, y: y + s.height / 2 - 8, width: gutter - 28, height: 16)
        doc.addSubview(name)
        let band = GalleryBackdrop(b)
        band.frame = NSRect(x: gutter, y: y, width: bandWidth, height: s.height)
        doc.addSubview(band)
        for (i, sp) in s.specimens.enumerated() {
          let v = sp.make(size)
          var f = v.frame
          if f.size == .zero { f.size = v.fittingSize }
          f.origin = NSPoint(x: floor(CGFloat(i) * column + (column - f.width) / 2), y: floor((s.height - f.height) / 2))
          v.frame = f
          band.addSubview(v)
        }
        y += s.height + 6
      }
      y += 22
    }
    doc.frame = NSRect(x: 0, y: 0, width: width, height: y)
    scroll.documentView = doc
  }

  // Toolbar: the native glass toolbar items the docs recommend, live.
  let ids: [NSToolbarItem.Identifier] = [.init("Sidebar"), .flexibleSpace, .init("Mode"), .flexibleSpace, .init("Size"), .init("Appearance"), .init("Actions"), .init("Search")]
  func toolbarDefaultItemIdentifiers(_ t: NSToolbar) -> [NSToolbarItem.Identifier] { ids }
  func toolbarAllowedItemIdentifiers(_ t: NSToolbar) -> [NSToolbarItem.Identifier] { ids }
  func toolbar(_ t: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
    switch id.rawValue {
    case "Sidebar":
      let i = NSToolbarItem(itemIdentifier: id)
      i.image = icon("sidebar.left"); i.label = "Sidebar"; i.isBordered = true; i.toolTip = "Bordered toolbar item"
      return i
    case "Mode":
      return modes.toolbarItem(id)
    case "Size":
      let g = NSToolbarItemGroup(itemIdentifier: id, titles: ["S", "M", "L"], selectionMode: .selectOne,
        labels: ["Small", "Regular", "Large"], target: self, action: #selector(pickSize(_:)))
      g.controlRepresentation = .expanded
      g.selectedIndex = 1
      g.label = "Control size"
      g.toolTip = "Control size"
      return g
    case "Appearance":
      let g = NSToolbarItemGroup(itemIdentifier: id, images: [icon("circle.lefthalf.filled")!, icon("sun.max")!, icon("moon")!],
        selectionMode: .selectOne, labels: ["System", "Light", "Dark"], target: self, action: #selector(pickAppearance(_:)))
      g.controlRepresentation = .expanded
      g.selectedIndex = 0
      g.label = "Appearance"
      return g
    case "Actions":
      let g = NSToolbarItemGroup(itemIdentifier: id)
      g.subitems = [("folder", "Open"), ("arrow.clockwise", "Refresh")].map { n, l in
        let s = NSToolbarItem(itemIdentifier: .init(l)); s.image = icon(n); s.label = l; s.isBordered = true; return s
      }
      g.label = "Actions"
      return g
    case "Search":
      let s = NSSearchToolbarItem(itemIdentifier: id)
      s.label = "Search"
      return s
    default: return nil
    }
  }
  func pickPage(_ index: Int) {
    page = index
    rebuild()
    scroll.documentView?.scroll(.zero)
  }
  @objc func pickSize(_ g: NSToolbarItemGroup) {
    size = [.small, .regular, .large][g.selectedIndex]
    rebuild()
  }
  @objc func pickAppearance(_ g: NSToolbarItemGroup) {
    window.appearance = [nil, NSAppearance(named: .aqua), NSAppearance(named: .darkAqua)][g.selectedIndex]
  }
}

let app = NSApplication.shared
let gallery = MainActor.assumeIsolated { Gallery() }
app.delegate = gallery
app.setActivationPolicy(.regular)
app.run()
