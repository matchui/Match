import AppKit
import MatchAppKit

/// Tabs that select, close, add and reorder. Tearing one off needs a host with windows; Tree has one.
@MainActor final class TabsHost: NSView {
  private let strip = MatchTabStrip(color: .windowBackgroundColor)
  private let result = label("", size: 12)
  private var names = ["Match", "Tree", "A repository with a long name"], selected = "Match", made = 0
  override var isFlipped: Bool { true }
  init() {
    super.init(frame: .zero)
    addSubview(strip)
    addSubview(result)
    strip.onSelect = { [weak self] id in self?.selected = id as! String; self?.show() }
    strip.onClose = { [weak self] id in
      guard let self, names.count > 1 else { return }
      names.removeAll { $0 == id as! String }
      if !names.contains(selected) { selected = names[0] }
      show()
    }
    strip.onAdd = { [weak self] in
      guard let self else { return }
      made += 1
      selected = "New \(made)"
      names.append(selected)
      show()
    }
    strip.onMove = { [weak self] id, index in
      guard let self, let from = names.firstIndex(of: id as! String) else { return }
      names.insert(names.remove(at: from), at: index)
      show()
    }
    strip.onTearOff = { [weak self] id, _ in self?.result.stringValue = "Torn off: \(id)" }
    show()
  }
  required init?(coder: NSCoder) { nil }
  private func show() {
    strip.set(names.map { .init($0, title: $0) }, selected: selected)
    result.stringValue = "Selected: " + selected
  }
  override func layout() {
    super.layout()
    strip.frame = NSRect(x: 0, y: 0, width: bounds.width, height: MatchTabStrip.height)
    result.frame = NSRect(x: 20, y: 60, width: 500, height: 18)
  }
}

@MainActor func tabsExample(_ size: NSControl.ControlSize) -> Example {
  Example(title: "MatchTabStrip", note: "Click, close, add, or drag along the strip to reorder. Drag away from it to tear a tab off.", height: 120, view: TabsHost())
}
