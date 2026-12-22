import AppKit
import MatchAppKit

/// The command bar over rows of text, with a second mode and results that arrive late.
@MainActor final class CommandHost: NSView {
  private let bar = MatchCommandBar()
  private let icons = MatchIconSet([
    "commit": #"<circle cx="8" cy="8" r="2.5"/><line x1="1.75" y1="8" x2="5.5" y2="8"/><line x1="10.5" y1="8" x2="14.25" y2="8"/>"#,
    "check": #"<polyline points="3,8.5 6.5,12 13,4.5"/>"#,
    "pull": #"<line x1="8" y1="2.25" x2="8" y2="10.5"/><polyline points="4.5,7 8,10.5 11.5,7"/><line x1="3" y1="13.75" x2="13" y2="13.75"/>"#,
  ])
  private let open = NSButton(title: "Open command bar", target: nil, action: nil)
  private let result = label("Nothing run yet", size: 12)
  private var late = ""
  override var isFlipped: Bool { true }
  init() {
    super.init(frame: .zero)
    open.target = self
    open.action = #selector(present)
    open.keyEquivalent = "k"
    open.keyEquivalentModifierMask = .command
    MatchGlassCluster.style(open)
    addSubview(open)
    addSubview(result)
  }
  required init?(coder: NSCoder) { nil }
  override func viewDidMoveToWindow() { if window != nil { DispatchQueue.main.async { self.present() } } }
  override func layout() {
    super.layout()
    let size = open.fittingSize
    open.frame = NSRect(x: 20, y: 16, width: size.width, height: size.height)
    result.frame = NSRect(x: 32 + size.width, y: 24, width: 400, height: 18)
  }
  override func draw(_ dirtyRect: NSRect) {
    let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedSystemFont(ofSize: 12, weight: .regular), .foregroundColor: NSColor.labelColor]
    for y in stride(from: CGFloat(60), to: bounds.height, by: 20) {
      ("+  func layout() { let width = min(640, bounds.width - 48)  // text behind the bar" as NSString).draw(at: NSPoint(x: 24, y: y), withAttributes: attributes)
    }
  }
  private func done(_ text: String) { result.stringValue = "Ran: " + text }
  @objc private func present() {
    bar.present(in: self, mode: .init(placeholder: "Search or run a command") { [weak self] query in
      guard let self else { return [] }
      if query != late {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.late = query; self.bar.refresh() }
      }
      let commands: [MatchCommandBar.Item] = [
        .init("commit", title: "Commit…", detail: "3 staged", image: icons.image("check"), shortcut: "⇧⌘C", staysOpen: true) {
          self.bar.push(.init(placeholder: "Commit message", label: "Commit") { text in
            [.init("", items: [.init("go", title: "Commit 3 staged files", detail: text, image: self.icons.image("check"), enabled: !text.isEmpty) { self.done("commit “\(text)”") }])]
          })
        },
        .init("pull", title: "Pull", detail: "Fast-forward only", image: icons.image("pull"), shortcut: "⇧⌘L") { self.done("pull") },
        .init("push", title: "Push", detail: "No remote", image: icons.image("pull"), enabled: false) {},
      ]
      let found: [MatchCommandBar.Item] = query.isEmpty || late != query ? [] : [
        .init("late", title: "A result for “\(query)” that arrived later", detail: "a1b2c3d", image: icons.image("commit")) { self.done(query) }
      ]
      return [.init("Commands", items: MatchCommandBar.filter(commands, query)), .init("Commits", items: found)]
    })
  }
}

@MainActor func commandExample(_ size: NSControl.ControlSize) -> Example {
  Example(title: "MatchCommandBar", note: "⌘K opens it. Type, move with the arrow keys, Return runs, Escape goes back a step and then closes. Commit… pushes a second mode; typed text also finds a late result.",
    height: 520, view: CommandHost())
}
