# Match UI Adoption Guide — Native Chrome vs Match JSX

Match is **not** a mini-browser or a replacement for OS navigation chrome. Its strength is rendering **OTA-updatable, cross-platform screen content** inside **100% genuine native OS shells**.

---

## 1. The Golden Division: Native Shell vs Match JSX

| Layer | Own This Here | Never Re-implement in JSX |
|---|---|---|
| **Native Shell (SwiftUI / Jetpack Compose)** | `TabView` / `NavigationBar`, `NavigationStack`, system toolbars, Liquid Glass chrome, OS sheets/alerts presentation, maps, camera/AR, sensors, haptics, auth/keychain. | **Never fake a bottom tab bar or navigation bar in JSX.** On iOS 26, native `TabView` automatically provides the real floating Liquid Glass capsule, lens refraction, rubber-banding, and system haptics. |
| **Match JSX (12 Orthogonal Primitives)** | Screen body content inside each tab/route, cards, forms, lists, charts (`bar`/`ring`/`line`/`area`), toggles, interactive state, confirmation `Sheet`/`Dialog` payloads, OTA copy & layout updates. | Keep screens decoupled from OS chrome; emit declarative commands (`open_detail`, `send_transfer`) for navigation or I/O. |
| **Confirmation of a destructive choice** | A system alert: declare `<Dialog>` in the screen's `dialog` prop and the host presents `UIAlertController` / `.alert` with the cancel and destructive roles. | Never an inline confirm card that appears in the layout, and never a second custom popup. |
| **Native Slots (`<Slot />`)** | Specialized embedded widgets inside a Match screen (mini-map, camera preview, live waveform) where Match still owns the surrounding layout. On iOS write them in UIKit (section 4). | Do not push 60–120 Hz gesture/render loops over JSON. |

---

## 2. Using Native Liquid Glass Correctly

Never fake glassmorphism with opaque dark-gray fills (`bg="#262C27"`) when you want iOS 26 Liquid Glass:
- Set **`surface="glass"`** (or **`surface="glass-tint"`** with `tone`/`bg` tint) on `Stack`, `Row`, or `Button`.
- On **iOS 26+**, the native renderer maps this directly to `.glassEffect(.regular.interactive(), in: shape)` (real optical refraction, specular rim, and touch lensing).
- On **iOS < 26**, it gracefully falls back to `.ultraThinMaterial`.
- On **Android / Web**, it maps to translucent frosted surface chrome.

```tsx
// Good: real iOS 26 Liquid Glass pill button
<Button surface="glass" radius={999} h={40} padX={14} onTap={onMore}>
  <Row gap={6} valign="center">
    <Text v="Do more" size={14} fontWeight="semibold" color="#FFFFFF" />
    <Icon icon="plus" size={15} color="#9FE870" />
  </Row>
</Button>
```

---

## 3. Framework (`match/`) vs App-Level Extensions

- **Framework (`match/`)**: Owns only the 12 orthogonal wire primitives (`stack`, `row`, `text`, `button`, `input`, `toggle`, `image`, `list`, `sheet`, `dialog`, `chart`, `slot`), hooks/taps runtime, synthesized `Codable` / `@Serializable` codegen, and generic renderers.
- **App Layer (`apps/<app>/`)**:
  - **Native Shell (`~15–25 LOC`)**: Declares the native `TabView` / `NavigationStack` and mounts `MatchAppHost(bundleName: ...)` inside each tab.
  - **App Design Kit (`src/kit.tsx`)**: Composes brand-specific components (`CurrencyRow`, `ActionTile`, `BrandCircle`) purely in TypeScript/JSX out of the 12 primitives — zero changes to the framework.
  - **Custom Brand Themes**: Dark-only or custom-palette apps opt out of adaptive-light-mode hex linting via `// @match-custom-theme`.

```swift
// Example: Native iOS 26 Liquid Glass TabView hosting Match JSX screens
TabView {
    Tab("Home", systemImage: "house") {
        MatchAppHost(bundleName: "wise")
    }
    Tab("Cards", systemImage: "creditcard") {
        MatchAppHost(bundleName: "wise_cards")
    }
}
```

---

## 4. Native extensions on iOS: write them in UIKit

On Android, `MVAppHost` (`packages/android/.../match/views/MVAppHost.kt`) is the app frame with the app's own routes: one back stack per tab, the app's tab bar, and pages that are either a Match screen fed by an `MVPageSource` (the app's core and facts; title bar, pinned head and foot, sheet and dialog drawn by the views engine) or any native view.

`MVBundleView` (`match/views/MVBundleView.kt`) runs one bundle: its session, timers, environment, app-wide verbs with their answers, and the colours the bundle declares. `MatchQuickJs` runs the JavaScript; it is a source folder of its own (`packages/android/src/quickjs/kotlin`) because it needs `app.cash.zipline:zipline-android:1.20.1`. An app with its own core implements `MatchSession` instead.

```kotlin
val view = MVBundleView(this, "home", MatchQuickJs.open(this, "home")!!) { name, fields -> handle(name, fields) }
view.give(factsJson)
setContentView(view)
```

Match has two iOS hosts. `MatchUIKit` (`packages/ios/MatchUIKit`, entry `MUAppHostController`) renders everything with UIKit and links no SwiftUI. `MatchUI` (`MatchAppHost`) is the older SwiftUI host and stays until every app has moved.

### Before writing native code: the order to try things

1. **Use what the engine has.** Most "missing" abilities already exist as props: `Input kind="email|number|password|multiline" live onChange`, `Chart area onSelect`, `Image ratio fit`, `Sheet detents`, `Screen lead`. Check `packages/jsx/runtime/components.ts` first.
2. **Compose it in the app's kit** (`src/kit.tsx`) when it is only a new arrangement of primitives.
3. **Add a `<Slot>`** when the thing is specific to this app (its map, its dial, its camera overlay). The app owns that view.
4. **Change the engine** (`packages/ios/MatchUIKit`, the Android renderer and the JSX runtime together) when the ability is generic: any app would want it, and it is a behaviour of an existing primitive. A text field that reports each keystroke, a chart that can be scrubbed, an image with an aspect ratio are engine work, not app work.

**Do not copy the renderer into the app and edit the copy.** The copy stops receiving engine fixes, the same feature gets written once per app and per platform, and the app's wire format drifts from the JSX runtime. If the engine lacks something generic, add it to the engine and vendor the engine again.

### Embedding Match inside your own screens

An app that keeps its own navigation and sessions builds the engine as a module, decodes each screen its session produces, and hands the nodes to an `MUFragmentView`: a plain `UIView` that lays them out at its width and reports its height (`height(forWidth:)`, `sizeThatFits`, `onHeightChange`). A SwiftUI shell uses `MUFragment` from `packages/ios/MatchUIKitSwiftUI` (a separate module, so the engine links no SwiftUI): the representable, SwiftUI slot views hosted in the UIKit tree with the surrounding environment, and a refresh when the language changes. How popups, confirmations and glass should look is in [NATIVE_UX.md](NATIVE_UX.md).

```swift
import MatchUIKit

let cockpit = MUTheme()                       // one per palette; several can be on screen at once
cockpit.tones = ["ink": .white, "dim": .lightGray]
cockpit.fills = ["": (fill: .systemGreen, ink: .black)]
cockpit.textStyles = ["title": MUTextStyle(size: 17, weight: .heavy)]
cockpit.icon = { AppIcons.sfSymbol($0) }
MatchText.resolver = { AppStrings.string($0) }   // catalog keys, args and numbers, once at launch

let view = MUFragmentView(theme: cockpit)
view.onTap = { action, arg in session.tap(action, arg) }
view.slot = { slot in slot.name == "map" ? MapSlotView() : nil }
view.set(screen.body, vectors: screen.vecs ?? [:])
```

Call `refresh()` after the app's language or units change. `node packages/dev/ios-uikit/module-check.mjs` builds the engine as a module and compiles a client like the one above against it.

For a long sequence with a known row height, use `MUFixedRowList`. It is a scroll view, so give it a viewport frame or constraints. It requests only missing rows in the visible range plus one row on each side. A jump to the end costs one batch regardless of the distance.

```swift
let list = MUFixedRowList(theme: cockpit)
list.header.set(summary.body)
list.onTap = { action, arg in session.tap(action, arg) }
list.setRows(count: orders.count, rowHeight: 52) { range in
    range.map { orderNode(orders[$0]) }
}
```

Return one fixed-height node per index and keep row state in your model. The list removes views outside its window. Call `setRows` again after data, order or row height changes. For a JS session, request the whole range as one named part and use a constant part name so the runtime can release the previous batch. See [the Mac benchmark](../packages/dev/gui-bench/main.swift) for an example. Use a regular fragment when row heights need to grow with their content.

Beyond colours and type, a theme can state how the app draws its controls, so a screen keeps the look it had under the app's previous renderer without any app-specific rule in the engine: `surfaces`, `surfaceBorders` and `surfaceFillsWidth` (card backgrounds by surface name), `buttonLooks` (padding, radius, type, fill and ink per button style, and per menu style under `menu.<style>`), `inputLook` (text fields, label above the field), `avatarColors`, `barHeight`, `glassTintAlpha`, `disabledButtonAlpha`, `dimsDisabledControls` and `flexSpacersShare`. Leave them unset in a new app: the engine's defaults are the Match look. onlyTrails' `MatchUIKitBridge.swift` shows a full theme (it still hosts SwiftUI slot views, which a new app should not copy).

Not themeable yet (the engine's own defaults apply): letter spacing on capitalised styles and card radii. The `n`, `args` and `d` text fields are read by the Swift JSON decoder only; the JS-bridge decoder, Android and the canvas ignore them. `packages/dev/ios-uikit-bench/run.mjs --vectors <dir>` renders recorded screens through this view and fails if an updated view differs from a fresh one or if two themes leak into each other.

The fixture app `apps/extend` in MatchApps is the smallest working example of 1 and 3, and its check (`node ../Match/packages/dev/ios-uikit/run.mjs --project . --app extend --renderer uikit`) fails if a keystroke, a chart scrub or a slot event stops reaching JSX.

**New native extensions should be UIKit**: a `UIView`, or a `UIViewController` whose view you return. This holds for apps still on the SwiftUI host too, because a UIKit view moves to the new host unchanged, while a SwiftUI one has to be rewritten or wrapped.

| Need | How |
|---|---|
| A native widget inside a Match screen (map layer, camera overlay, custom drawing, a game view) | `<Slot name="…" />` in JSX, and a `slot:` closure on the host that returns a `UIView` for that name. |
| A native capability with no UI (sensor, keychain, purchase) | A command from JSX; the app answers it and sends the result back with `host.model.event(json:)`. |
| A whole native screen | Present or push your own `UIViewController` from the app, usually in answer to a command. Match does not own that screen. |

```swift
import UIKit

final class WaveformView: UIView, MUSlotUpdating {
    var onScrub: (Double) -> Void = { _ in }
    func update(slot: MatchSlot) { level = slot.value ?? 0; setNeedsDisplay() }   // later values of the same slot
    private var level = 0.0
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: 96) }
}

@main enum MyApp {
    static func main() {
        MUApp.run {
            var host: MUAppHostController!
            host = MUAppHostController(bundleName: "myapp", slot: { slot in
                guard slot.name == "waveform" else { return nil }   // nil: Match shows a labelled placeholder
                let v = WaveformView()
                v.update(slot: slot)
                v.onScrub = { [weak host] t in host?.model.tap("scrub", String(t)) }   // back into JSX
                return v
            })
            return host
        }
    }
}
```

Rules for a slot view:

- **Size**: the JSX `box` (`[width, height]`) wins; otherwise the node's frame; otherwise the view's `intrinsicContentSize.height` (at least 44pt). Match sets the frame, so do not add constraints to the superview.
- **Identity**: the closure runs once per slot name at a place in the tree. Adopt `MUSlotUpdating` to receive later `state`, `value` and `props`; without it the view is kept as it is.
- **Data in**: `slot.props` (strings), `slot.value`, `slot.state`. **Data out**: `host.model.tap(action, arg)` or `host.model.event(json:)`.
- **Rate**: keep 60–120 Hz work (gestures, drawing, video) inside the view. Send JSX only the results.

**SwiftUI inside a slot** still works by returning a `UIHostingController`'s view, but it links SwiftUI back into the app and brings back the layout cost the UIKit host removed (see the benchmark in `packages/dev/ios-uikit-bench`). Use it only to keep an existing SwiftUI view running while it is ported.

On the SwiftUI host the same extension point is `MatchAppHost(bundleName:, slot: { slot in … })` returning a SwiftUI view; wrap a UIKit view there with `UIViewRepresentable`.

The UIKit host owns the tab bar, navigation stack, sheets and alerts itself (real `UITabBarController`, `UINavigationController`, `UISheetPresentationController`, `UIAlertController`) from what the JSX screen declares, so the shell in section 3 shrinks to the `MUApp.run` call above.

### An existing app on the UIKit host

An app with years of native screens moves its shell first and its pages later. onlyTrails is the worked example (`OnlyTrails/Shell/` in that repo, switched on with `ot_shell_uikit`):

- **The tabs are a JSX screen with no body** (`app_shell`): names, icons and which one is open. Each tab's page is the app's own controller, from `MUAppHostController(…, tabRoot: { key in … })`; that tab gets no navigation controller around it, so a page keeps its own navigation.
- **The app owns the selection.** A tap on a tab runs the screen's `onTab`, which emits a command (`emitCommand('tab', { tab })`); the app handles it in `host.model.onCommand` and answers with new facts (`host.model.update(factsJson:)`). Anything else in the app that opens a tab sets the same state.
- **What only the app knows goes on the real tab bar:** `host.tabs` is the `UITabBarController` (a bottom accessory for a player, `setTabBarHidden` under a full-screen page).
- **The app keeps its own application delegate** (push, analytics): `MUApp.run(delegate: MyDelegate.self) { … }`, the delegate answering `MUApp.sceneConfiguration(for:)`. Links and handed-over web pages arrive at `MUApp.openURL` and `MUApp.continueActivity`, at launch and while running. A scene restored from a launch under another host (SwiftUI's lifecycle included) is adopted by Match's scene delegate, so moving between hosts never shows a black window.
- **The host's theme** (`theme:`) decides the tab icons: map the screen's icon names to the symbols the app used before.
