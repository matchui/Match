# Match on macOS

From a local Match checkout, add `.package(path: "../Match/packages/macos")` to your app and choose the `MatchAppKit` product. Add `MatchAppKitSwiftUI` for SwiftUI hosts. The Shared symlinks use the same wire, vector and fixed-row definitions as iOS. The native target has no SwiftUI dependency.

Use `MatchCanvas.set` for a document view. It owns the document size and mounts only the visible fixed-height rows plus one row on either side. A replacement provider invalidates the old rows. Use `updateColumn` when another view controls the frame. Static columns support single-line text, rows and stacks. Keep unsupported primitives in host controls.

```swift
import SwiftUI
import MatchAppKit
import MatchAppKitSwiftUI

struct SectionLabel: View {
    let title: String
    var body: some View {
        MatchColumn(nodes: [
            MatchNode(kind: .text(MatchText(literal: title, size: 13)),
                      modifiers: MatchNodeModifiers(h: 30))
        ], width: 160)
        .frame(width: 160, height: 30)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
    }
}
```

For positioned rows use `MatchRows(rows)` or `MatchRowSurface.set(rows:)`. Supply stable unique UUIDs, viewport-local coordinates and an explicit frame. Reordering or changing the selection fill reuses measured lines. The host owns actions, focus and accessibility. Avoid a document-height backing layer for scrolling content.

Run `swift test --package-path packages/macos` from the Match root.

For a settings window use `MatchForm`, plain AppKit with no SwiftUI. Describe the sections and rows and call `set` again after every change: rows and controls with the same ids and kinds are updated in place, so focus, a half-typed field and the scroll position survive. Rows take an SF Symbol (one colour, on a soft tile), a wrapping detail line and system controls: `toggle`, `check`, `button`, `link`, `popup`, `field`, `text`, `progress`, `menu`, or your own view through `view` and `fill`. Controls move below the words when the pane is narrow, and wrap whole. A row with `open` is one button with a chevron, for a list whose items have pages of their own; `symbols` shows small grey symbols with tooltips. Keep one form per page so going back to a page is instant.

```swift
form.set([.init("general", footer: "Appy has no Dock icon.", rows: [
    .init("login", symbol: "power", title: "Open at login", detail: "Start when you log in.",
          controls: [.toggle(isOn) { save($0) }]),
])])
```

For a command bar use `MatchCommandBar`. `present(in:mode:)` puts it over the window's content view, and the mode's closure answers each query with sections of items. Call `refresh()` when slower results arrive: the selected row is kept. An item with `staysOpen: true` can `push` a second mode for a command that needs words, such as a commit message. Escape goes back one mode and then closes, and focus returns to where it was. `MatchCommandBar.filter(items, query)` matches every word against titles, details and keywords. Make the bar on first use, since its glass costs launch time.

```swift
bar.present(in: window.contentView!, mode: .init(placeholder: "Search or run a command") { query in
    [.init("Commands", items: MatchCommandBar.filter(commands, query))]
})
```

For document tabs use `MatchTabStrip`. The system tab bar takes its colour from the wallpaper and can't be styled, so it clashes with a window that has its own background. The strip draws the tabs and tracks the mouse; the host owns them. Set `onSelect`, `onClose`, `onAdd` and `onMove`, and for windows `onTearOff`, `onDrag` and `onDrop`. Tree's `TabWindow.swift` is a complete host: tabs move between windows, and a tab dropped on another strip joins it. Turn the system's tabs off with `NSWindow.allowsAutomaticWindowTabbing = false`.

`MatchChrome.swift` holds the parts a document window repeats: `MatchModeSwitch` (the toolbar's mode selector), `MatchScrollEdge` (the band under floating headers), `MatchSelectionRow` (a rounded selection with hover), `MatchOverlayScrollView` (thin scrollers that never narrow a list) and `MatchIconSet` (one outline icon family from SVG shapes).

Use `MatchControlLayout(minimumLabelWidth: 180, indent: 38) { label; control }` to keep a label readable while resizing a pane. The layout measures the control’s ideal width, places it below the label when necessary and drops the indent if space is tight. Supply two children. Use a stack around a group of controls and provide an alternative such as a menu for controls that cannot shrink to the pane width. The layout keeps both child views mounted when it changes placement.

`MatchRowSurface.Row` accepts an optional `accessory` for a trailing caption, count or badge. Pass `MatchRowSurface.Accessory("12", font: .monospacedDigitSystemFont(ofSize: 11, weight: .medium), color: .secondaryLabelColor, fill: .quaternaryLabelColor)` and optionally supply an accent stripe. The surface reserves up to half the available text width, hides accessories below 48 points of usable space, and reuses the measured title when only the badge color changes.

## Liquid Glass on macOS: what to know first

**Record the real SDK version, or there is no glass at all.** A SwiftPM build records the deployment target as the SDK version. A `macOS(.v14)` app built with the macOS 27 SDK reports `sdk 14.0` in `vtool -show-build`. AppKit then runs it in compatibility mode on macOS 26 and later. Toolbar buttons, segmented controls and search fields keep the old look, and only explicit `NSGlassEffectView`s draw glass. No code change fixes this, so check it before you debug a control's appearance. After copying the executable into the bundle and before signing, run:

```sh
sdk=$(xcrun --sdk macosx --show-sdk-version)
vtool -set-build-version macos 14.0 "$sdk" -replace -output "$app/Contents/MacOS/App" "$app/Contents/MacOS/App"
codesign --force --sign - "$app"
```

Use your deployment target in place of `14.0`. Confirm with `vtool -show-build`, which should print the SDK you built with.

**Let system controls draw their own glass, and give the rest one background.** From macOS 26, search fields, pop-ups and bordered buttons draw glass themselves; a second glass around one stacks two capsules. A mode switcher in the toolbar is not a custom view at all: use `MatchModeSwitch`, whose `toolbarItem(_:)` builds `NSToolbarItemGroup(itemIdentifier:titles:selectionMode: .selectOne, labels:target:action:)` (or the `images:` form) with `controlRepresentation = .expanded`, so the toolbar builds the system's own segmented control on the shared glass. An `NSSegmentedControl` set as an item's `view` gets no toolbar glass, and wrapping it in `MatchGlassControl` gives a dark slab with a flat grey pill, which is not the system look. Read and set `selectedIndex` on the switch; `onPick` fires only when a person picks. (A doubled capsule with a visible track and dividers means the app is running in compatibility mode: check the SDK version first.) `MatchGlassControl(control, size:, tint:, interactive:)` keeps a toolbar item at its requested size. On macOS 26 and later it adds glass only around controls that have none of their own (`MatchGlassControl.drawsOwnGlass`); `tint` and `interactive` (macOS 27) apply only to glass it adds. Never set `selectedSegmentBezelColor` on macOS 26 or later: the system draws the selection.

**Look before you ship.** `Gallery/build.sh` builds `Gallery/MatchGlassGallery.app`: every primitive here, plus the native toolbar items, in each state (normal, prominent, disabled, small to large) over dark, light, colour and striped backdrops, with live hover, a light/dark switch and the active accessibility settings in the subtitle. Open it after any glass change; screenshots from `cacheDisplay` can't show glass.

**Icons.** One family per app, on one grid: Tree's set is 16-point SVG outlines with a 1.3 stroke, round caps and joins, drawn inside a 2.25-point margin, so every glyph has the same optical size and weight. Don't mix SF Symbols into a custom set, or one set's glyphs into another: a symbol beside a hand-drawn outline reads as a different size and weight even at the same point size (Tree's book symbol next to its commit and branch outlines). Draw a missing glyph on the same grid, then render the whole set side by side and compare before shipping. Use SF Symbols alone only where the app has no set of its own, at one symbol weight and scale. In a segmented control or toolbar group, every segment has an icon or none does.

**Group toolbar actions natively.** Use an `NSToolbarItemGroup` of bordered `NSToolbarItem`s for related actions such as Open and Refresh. They share one glass capsule. A custom view of buttons opts out of that grouping: `MatchToolbarGroup` (fixed hit sizes and gaps) is for macOS 14 and 15 only.

**One glass layer.** Put no glass inside glass, and keep glass out of scrolling content such as list rows, cards and diffs. For a cluster of pane actions, use `MatchGlassCluster` and `MatchGlassCluster.style(button, prominent:round:)`. These are glass bezel buttons in one `NSGlassEffectContainerView`. Tint only the primary action.

**Sidebars are flush by default.** `MatchGlassSidebar()` fills the window's leading edge with the standard sidebar material and a hairline. Pass `floating: true` for an inset glass panel only when the design calls for one.

**Content under the toolbar.** With `.fullSizeContentView`, lay out from the top of `window.contentLayoutRect` and observe it. Give scroll views `automaticallyAdjustsContentInsets = false` and a top `contentInsets` that clears the toolbar and any floating header. Add a scroll edge under a floating header only while content is actually scrolled beneath it. At rest, nothing should dim the first row.

**Checking it.** `cacheDisplay(in:to:)` captures layout but never glass, and it leaves out the toolbar. `screencapture -l <window>` shows the real glass but needs Screen Recording permission for the terminal running it. An app may capture its own windows without that permission: Tree's `Capture.swift` calls `CGWindowListCreateImage` through `dlsym`.

**Tint a glass panel with a resolved colour.** `NSColor.windowBackgroundColor.withAlphaComponent(…)` is fixed to the appearance current at that moment, which gives a light panel in a dark window. Resolve it inside `effectiveAppearance.performAsCurrentDrawingAppearance`, and again when the appearance changes. Before judging a look, check Reduce Transparency, Increase Contrast and the macOS 14 fallback.
