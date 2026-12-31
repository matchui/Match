# Adopting Match in an App

How an app lays out its repo, links Match, and hosts Match screens natively.

Before designing the first screen, read [Native feel the first time](NATIVE_UX.md#native-feel-the-first-time):
it is the difference between an app and a web page in a shell, and `match jsx` checks part of it.

---

## 1. Clear Ownership Boundary

Keep **framework code** in `Match` and **app code** in your app repository:

| Lives in `Match` (framework) | Lives in your App repo (app-owned) |
|---|---|
| JSX runtime, primitives, decoders (`packages/jsx/runtime`) | `match.config.json` (single config declaring all app paths) |
| JSX compiler (`packages/jsx/build.mjs`) | App screens & tests (`match-screens/screens/<id>/`, `match-screens/test/`) |
| Schema-to-Swift/Kotlin codegen (`packages/codegen`) | App wire schema (`Shared/match-ui-schema.json`) |
| Dev loop, render lanes, parity diff (`packages/dev`) | Prebuilt bundles (`Shared/match-bundles/*.js` + `manifest.json`) |
| Native engines: `packages/ios` (MatchUIKit), `packages/android` (views engine), `packages/macos` | Fixtures & golden vectors (`Tests/match-fixtures/`, `Tests/match-ui-vectors/`) |
| OTA bundle server helper (`packages/server`), dev QuickJS engine (`crates/match-js`) | i18n catalog & baseline (`Shared/i18n/catalog.json`, `match-baseline.json`) |
| — | Theme, host shell, native slots and commands ([Hosting Match screens](#7-hosting-match-screens)) |

---

## 2. Recommended App Directory Layout

```
MyApp/
├── match -> ../Match                  # Active dev symlink (or submodule / vendor/match)
├── match.config.json                  # App paths for all Match tools
├── match-screens/                     # App-owned Match JSX screens
│   ├── tsconfig.json                  # Extends ../match/packages/jsx/tsconfig.base.json
│   ├── generated/catalog.d.ts         # Auto-generated from Shared/i18n/catalog.json
│   ├── screens/
│   │   ├── help/index.tsx
│   │   └── settings/index.tsx
│   └── test/
│       └── *.test.mjs
├── Shared/
│   ├── match-ui-schema.json           # App's wire schema (nodes, enums, screens)
│   ├── match-bundles/                 # Compiled ES2019 bundles + manifest.json (bundled + OTA)
│   └── i18n/
│       ├── catalog.json
│       ├── locales.json
│       └── match-baseline.json
├── Tests/
│   ├── match-fixtures/                # Host input fixtures per screen
│   └── match-ui-vectors/              # Blessed wire JSON vectors per screen
├── ios/ (or App/)                     # Shell: MUAppHostController or MUFragmentView, MUTheme, slot views
├── android/
│   ├── match-schema/                  # Generated MatchSchema.kt module
│   └── app/                           # Shell: MVAppHost or MVBundleView, MVTheme, slot views
└── server/                            # Serves Shared/match-bundles/ via @matchui/server
```

---

## 3. `match.config.json`

Every Match tool discovers `match.config.json` by checking `MATCH_APP_ROOT` or walking upward from `process.cwd()`. Because discovery uses `cwd` rather than `import.meta.url`, every tool works identically whether `match/` is a symlink to a sibling checkout, a git submodule, or an installed package.

See [templates/app/match.config.json](../templates/app/match.config.json) for a starter file. Unset keys take the
defaults in `packages/config/index.mjs`: `screens` `match-screens/screens`, `bundlesOut` `Shared/match-bundles`,
`fixtures` `Tests/match-fixtures`, `vectorBaseline` `match-vectors.baseline.json`, `i18n.catalog`
`Shared/i18n/catalog.json`, `i18n.baseline` `Shared/i18n/match-baseline.json`.

---

## 4. Linking Match

### Sibling symlink (while you change Match and the app together)

```sh
# ~/GitHub/Match and ~/GitHub/MyApp side by side
cd ~/GitHub/MyApp
ln -s ../Match match
```

- Edits in `../Match` take effect in the app at once.
- Node tools find `match.config.json` from the app's working directory.
- TypeScript resolves `match-jsx/*` through the path mappings below.
- Bazel follows `//match/packages/codegen:...` when Match has no conflicting root `MODULE.bazel`;
  Gradle reads `repo.file("match/packages/codegen/build.mjs")`.
- A server that deploys on its own (for example `git push` to a host) must not need `../Match` at
  deploy time: vendor `@matchui/server`. In CI, clone Match as a sibling in the checkout hook, or use
  a submodule.

### Git submodule (pinned commits for CI and teams)

```sh
git submodule add https://github.com/matchui/Match.git match
```

Every path (`match/packages/...`, `match/bin/match.mjs`) stays the same, so switching between the two
needs no config change.

### Vendored copies

An app that copies Match files instead of linking must keep the copies byte-identical. Add a lint
that compares them (`cmp`), so a fix lands in Match first and is copied back.

## 5. TypeScript Setup in an Adopting App

`match-screens/tsconfig.json`:

```json
{
  "extends": "../match/packages/jsx/tsconfig.base.json",
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "match-jsx": ["../match/packages/jsx/runtime/index.ts"],
      "match-jsx/jsx-runtime": ["../match/packages/jsx/runtime/jsx-runtime.ts"],
      "match-jsx/components": ["../match/packages/jsx/runtime/components.ts"],
      "match-jsx/format": ["../match/packages/jsx/runtime/format.ts"],
      "match-jsx/experiments": ["../match/packages/jsx/runtime/experiments.ts"],
      "match-jsx/types": ["../match/packages/jsx/runtime/types.ts"],
      "match-jsx/audio": ["../match/packages/jsx/runtime/audio.ts"],
      "match-jsx/decode": ["../match/packages/jsx/runtime/decode.ts"],
      "match-jsx/markdown": ["../match/packages/markdown/index.tsx"],
      "match-jsx/catalog": ["./generated/catalog.d.ts"]
    }
  },
  "include": [
    "../match/packages/jsx/runtime/**/*.ts",
    "generated/**/*.d.ts",
    "screens/**/*.ts",
    "screens/**/*.tsx",
    "shared/**/*.ts",
    "shared/**/*.tsx"
  ]
}
```

---

## 6. Daily Commands (Run from App Root)

```sh
# Compile all JSX screens -> Shared/match-bundles/*.js + manifest.json + catalog.d.ts
node match/bin/match.mjs jsx
node match/bin/match.mjs jsx --check

# Typecheck screens
npx tsc -p match-screens/tsconfig.json --noEmit

# Regenerate Swift/Kotlin types from Shared/match-ui-schema.json
node match/bin/match.mjs codegen
node match/bin/match.mjs codegen check      # also runs cargo; add --no-cargo without a Rust host

# Fast visual/layout/i18n/icon audit (zero native builds)
node match/bin/match.mjs dev fast --all --matrix

# Dump / verify JSX golden vectors
node match/bin/match.mjs dump --all --check
node match/bin/match.mjs dump --all --write

# Screens, core and both apps agree (CONTRACTS.md); --fast for the commit hook
node match/bin/match.mjs prove

# Live reload on phones, with their feedback and errors (DEV_SERVER.md)
node match/bin/match.mjs live

# Other commands
node match/bin/match.mjs facts --check       # TypeScript screen facts in sync with the schema
node match/bin/match.mjs lint-vectors        # saved trees and localized text
node match/bin/match.mjs ux-audit            # design rules over the vectors
node match/bin/match.mjs setup               # first-time setup of the dev tools
node match/bin/match.mjs render-service      # native pictures for other machines (DEV_SERVER.md)
```

## 7. Hosting Match screens

### Start the default services

Every Match app has live reload, feedback and monitoring from its first build. It is one call at launch in each app. An
app started from AppDev's Match starter already makes it; any other new app adds:

**iPhone**: compile `packages/ios/AppDevFeedback` into the app next to `MatchUIKit`.

```swift
MUApp.run {
    MatchAppServices.start(feedbackKey: "fb_…")          // "" until there is a key
    MUApp.openURL = { MatchAppServices.open($0) }        // then the app's own links
    return MUAppHostController(bundleName: "home")
}
```

**Android**: set `buildFeatures { buildConfig = true }`. `packages/android/src/main/kotlin` already holds the rest.

```kotlin
// Application.onCreate
MatchAppServices.start(this, feedbackKey = "fb_…", debug = BuildConfig.DEBUG, engine = MatchQuickJs::boot)
// the activity: onCreate, and onNewIntent before the app's own links
MatchAppServices.open(this, intent.data)
// a screen's code: live reload's first, then what the app has
MatchPatchStore.source(context, id) ?: bundled(id)
// new code arrived: make the MVBundleView again
lifecycleScope.launch { MatchPatchStore.changed.drop(1).collect { restart() } }
```

**Debug builds only**: the live reload link and plain http to the Mac. On iPhone they sit in a `Debug-Info.plist` that only the
Debug configuration names (`INFOPLIST_FILE`), on Android in `src/debug/AndroidManifest.xml`. Copy both from
[templates/app](../templates/app). A release build must have neither.

What each service does, and what to tell people about it: [DEV_SERVER.md](DEV_SERVER.md).

The host feeds facts, draws the OS chrome the screen declares, fills slots and performs commands.
Who owns which piece of UI, and the rules for alerts, popups and glass: [NATIVE_UX.md](NATIVE_UX.md).

### Turn on contract checks

Do this when the first screen is hosted; [CONTRACTS.md](CONTRACTS.md) has the details.

1. Set `MatchContract.onProblem` once at launch in each app: `{ MatchMonitor.report("contract", $0) }` on iPhone, `{ MatchMonitor.report("contract", it) }` on Android. The problem then goes where crashes and screen errors go.
2. Add a `contracts` section to `match.config.json` with the folders that hold the hosts.
3. Run `match prove --fast` in the commit hook and `match prove` before shipping.
4. Add more as the app grows, in this order: random-event `rules` for each session in the core, `api` once an app is in
   the stores, `proofs` for the few small rules where one wrong answer is expensive. Give each rule a wrong change it
   must notice (`breaks`), and run `match break` before shipping.

### Before writing native code

1. **Use what the engine has.** Most "missing" abilities already exist as props: `Input kind="email|number|password|multiline" live onChange`, `Chart area onSelect`, `Image ratio fit`, `Sheet detents`, `Screen lead`. Check `packages/jsx/runtime/components.ts` first.
2. **Compose it in the app's kit** (`src/kit.tsx`) when it is only a new arrangement of primitives.
3. **Add a `<Slot>`** when the thing is specific to this app (its map, its dial, its camera overlay). The app owns that view.
4. **Change the engine** (`packages/ios/MatchUIKit`, the Android renderer and the JSX runtime together) when the ability is generic: any app would want it, and it is a behaviour of an existing primitive. A text field that reports each keystroke, a chart that can be scrubbed, an image with an aspect ratio are engine work, not app work.

**Do not copy the renderer into the app and edit the copy.** The copy stops receiving engine fixes, the same feature gets written once per app and per platform, and the app's wire format drifts from the JSX runtime. If the engine lacks something generic, add it to the engine and vendor the engine again.

### Android

`MVAppHost` (`packages/android/.../match/views/MVAppHost.kt`) is the app frame with the app's own routes: one back stack per tab, the app's tab bar, and pages that are either a Match screen fed by an `MVPageSource` (the app's core and facts; title bar, pinned head and foot, sheet and dialog drawn by the views engine) or any native view.

`MVBundleView` (`match/views/MVBundleView.kt`) runs one bundle: its session, timers, environment, app-wide verbs with their answers, and the colours the bundle declares. `MatchQuickJs` runs the JavaScript in quickjs-ng; it is a source folder of its own (`packages/android/src/quickjs-ng/kotlin`) because the app builds the engine with it (below). An app with its own core implements `MatchSession` instead.

The engine is the quickjs-ng vendored in `crates/match-js/quickjs`. It takes no library, but the app builds it from source, so it needs an NDK and CMake:

```kotlin
android {
    defaultConfig { ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86", "x86_64") } }
    externalNativeBuild { cmake { path = file("<match>/packages/android/src/quickjs-ng/cpp/CMakeLists.txt") } }
    sourceSets["main"].kotlin.directories += listOf("<match>/packages/android/src/main/kotlin", "<match>/packages/android/src/quickjs-ng/kotlin")
}
```

R8 must keep the names of native methods, as Android's default `proguard-android-optimize.txt` does.

`await` continues after each call, but the callbacks of `request` still belong in `.then`. `packages/dev/android-quickjs/run.mjs` tests the engine on an app's bundles and fixtures, on this computer or on a device, and times it.

Moving from the zipline engine Match had before (`src/quickjs`): name the folder above instead, add the native build, and drop `app.cash.zipline:zipline-android`. The class and its API are the same.

```kotlin
val view = MVBundleView(this, "home", MatchQuickJs.open(this, "home")!!) { name, fields -> handle(name, fields) }
view.give(factsJson)
setContentView(view)
```


### iOS

`MatchUIKit` (`packages/ios/MatchUIKit`, entry `MUAppHostController`) draws everything with UIKit and
links no SwiftUI. The host owns the real `UITabBarController`, `UINavigationController`,
`UISheetPresentationController` and `UIAlertController` from what the screen declares. An app
with a SwiftUI shell embeds it with `MUFragment` (`MatchUIKitSwiftUI`).

**Native extensions are UIKit**: a `UIView`, or a `UIViewController` whose view you return.

| Need | How |
|---|---|
| A native widget inside a Match screen (map layer, camera overlay, custom drawing, a game view) | `<Slot name="…" />` in JSX, and a `slot:` closure on the host that returns a `UIView` for that name. |
| A live camera (`<Camera>`) | Add the `MatchCamera` target (`packages/ios`), set `MUCamera.view = MatchCamera.view` at launch and say why in `NSCameraUsageDescription`. It is not part of the engine: Apple asks every app whose code names the camera to explain it, used or not. Without it the element is a black box. |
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

**SwiftUI inside a slot** works through a `UIHostingController`'s view, but it links SwiftUI back in and brings back the layout cost the UIKit host removed. Use it only while porting an existing SwiftUI view.

#### Embedding Match inside your own screens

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

Beyond colours and type, a theme can state how the app draws its controls, so a screen keeps the look it had under the app's previous renderer without any app-specific rule in the engine: `surfaces`, `surfaceBorders` and `surfaceFillsWidth` (card backgrounds by surface name), `buttonLooks` (padding, radius, type, fill and ink per button style, and per menu style under `menu.<style>`), `inputLook` (text fields, label above the field), `avatarColors`, `barHeight`, `glassTintAlpha`, `disabledButtonAlpha`, `dimsDisabledControls` and `flexSpacersShare`. Leave them unset in a new app: the engine's defaults are the Match look. onlyTrails' `MatchUIKitBridge.swift` shows a full theme.

Not themeable yet (the engine's own defaults apply): letter spacing on capitalised styles and card radii. The `n`, `args` and `d` text fields are read by the Swift JSON decoder only; the JS-bridge decoder, Android and the canvas ignore them. `packages/dev/ios-uikit-bench/run.mjs --vectors <dir>` renders recorded screens through this view and fails if an updated view differs from a fresh one or if two themes leak into each other.

`node ../Match/packages/dev/ios-uikit/run.mjs --project . --app <app>` fails if a keystroke, a chart scrub or a slot event in your fixtures (`drive: true`) stops reaching JSX.

#### An existing app on the UIKit host

An app with years of native screens moves its shell first and its pages later. onlyTrails is the worked example (`OnlyTrails/Shell/` in that repo, switched on with `ot_shell_uikit`):

- **The tabs are a JSX screen with no body** (`app_shell`): names, icons and which one is open. Each tab's page is the app's own controller, from `MUAppHostController(…, tabRoot: { key in … })`; that tab gets no navigation controller around it, so a page keeps its own navigation.
- **The app owns the selection.** A tap on a tab runs the screen's `onTab`, which emits a command (`emit('tab', { tab })`, typed `Emit<'<screen>'>`); the app handles it in `host.model.onCommand` and answers with new facts (`host.model.update(factsJson:)`). Anything else in the app that opens a tab sets the same state.
- **What only the app knows goes on the real tab bar:** `host.tabs` is the `UITabBarController` (a bottom accessory for a player, `setTabBarHidden` under a full-screen page).
- **The app keeps its own application delegate** (push, analytics): `MUApp.run(delegate: MyDelegate.self) { … }`, the delegate answering `MUApp.sceneConfiguration(for:)`. Links and handed-over web pages arrive at `MUApp.openURL` and `MUApp.continueActivity`, at launch and while running. A scene restored from a launch under another host (SwiftUI's lifecycle included) is adopted by Match's scene delegate, so moving between hosts never shows a black window.
- **The host's theme** (`theme:`) decides the tab icons: map the screen's icon names to the symbols the app used before.

## 8. Live reload, feedback and OTA

Run `match live` while you work: DEBUG builds reload each saved screen within a second, and shake
reports land in `.match-dev/feedback/`. Release builds get screens over the air through
`MatchBundleStore`, with `MatchPatchStore` as a hotfix tier. See [DEV_SERVER.md](DEV_SERVER.md).
