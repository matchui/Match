# Native UX with Match

How an app stays native while its screens are Match JSX. `packages/dev/native-ux.mjs` checks the
rules marked **(lint)**; run it from the app's own lint gate with the app's host names.

## Who owns what

| Thing | Owner | How |
|---|---|---|
| Tab bar, navigation bar, toolbars, search field, pull to refresh | The OS, through the shell | `<Screen title toolbar tabs search onRefresh>`; never a JSX row that looks like one **(lint: fake-chrome)** |
| A page's title and its way back | The host's one bar (the navigation bar, or a native header row where there is none) | `<Screen title onBack>`; a back arrow beside a title in JSX is a hand-made bar **(lint: fake-chrome)**. A screen its host opens on a page leaves on back. Bundles that use it set `minSchema: 2`. |
| A toolbar item | The bar's own glass | A plain `Image`/`Label`; a glass view inside a `ToolbarItem` is a button in a button **(lint: toolbar-glass)** |
| Confirming a destructive or irreversible choice | System alert | `<Screen dialog={<Dialog …>}>`; the host presents a native alert **(lint: inline-confirm)** |
| A short choice or prompt that interrupts | The app's one popup shell | JSX content (`PopupHeader`, rows, capsule buttons) inside it **(lint: custom-popup-shell)** |
| A longer task or a list to browse | System sheet with detents | `<Sheet>` in JSX, or the shell's own sheet |
| Screen content: cards, forms, lists, stats, charts | Match JSX | One screen per folder |
| A live native widget inside a screen (map, camera, waveform) | A slot | `<Slot name>`; new slot views are `UIView`s. Per-frame work (60 to 120 Hz) stays inside the view, never over the wire. |
| Sensors, files, purchases, navigation between screens | The app | A command from JSX; the app answers with facts |

## Confirmation

- A destructive action (delete, discard, remove, sign out, leave) is confirmed by a **system alert**:
  a title that names the action as a question, one line saying what is lost, Cancel plus the
  destructive button. Never an inline card that appears in the layout, never a second custom popup.
- In JSX: keep a boolean in state and render `<Dialog>` from it in the screen's `dialog` prop. Cancel
  has `style="cancel"`, the destructive button `tone="red"`; hosts map these to the alert's roles.
  `dismiss` names the action for a tap outside.
- In host code: the system alert or confirmation dialog, with the destructive role on the button
  **(lint: destructive-role)**.
- An action that can be undone needs no confirmation: do it and offer Undo.

## Popup card

One shell per app, anchored to the bottom edge, drawn by the host; the content is JSX.

- Top to bottom: `PopupHeader` (icon tile, 22 pt title, one or two lines of context, all centred);
  facts or fields in rounded rows (`surface="soft"`, radius 22); at most two full-width capsule
  buttons, the main one first (`style="glass-prominent"`).
- The close button is always the top-right round glass button (`PopupHeader close`). When closing
  loses something it is red (`danger`) and opens the confirming alert; otherwise it just closes.
- No third text button under the capsules and no scrolling: content that does not fit is a sheet.

## Glass

What each engine draws today for `surface="glass" | "glass-tint" | "glass-dark"` and the glass
button styles. Check this before judging a screen's glass:

| Engine | Glass |
|---|---|
| iOS (MatchUIKit) | iOS 26+: `UIGlassEffect`, tinted for `glass-tint` and `glass-prominent`, interactive when tappable. Earlier: `UIBlurEffect` ultra-thin material. |
| Android (views engine) | No blur or refraction yet: `glass` and `glass-dark` are the theme's `raised` surface at 72%, `glass-tint` the tone at `glassTintAlpha` (`MVNodeView.kt`, marked `TODO(port)`). |
| Web (fast loop, Canvas) | A CSS imitation (`theme.css`, SVG refraction where the browser supports it). Not evidence of the native look. |
| macOS (MatchAppKit) | `NSGlassEffectView` and the system's own control glass. Read "Liquid Glass on macOS" in `packages/macos/README.md` first: a SwiftPM build that records the wrong SDK version gets no system glass at all. |

The Catalyst render lane (`match-dev shot`, `verify`, `render-service`) captures with
`layer.render` / `drawHierarchy` and never shows real glass. Judge glass on a simulator
(`xcrun simctl io booted screenshot`) or a device.

Rules:
- Ask for glass by name: `surface="glass"` or `"glass-tint"`. Never imitate it with a translucent
  fill and a blur **(lint: fake-glass)**.
- One layer. A Match screen draws its own surfaces, so host code adds no glass, material or card
  background around the view that hosts it **(lint: host-glass-wrapper)**. A UIKit controller
  holding a Match page adds no shadow or corner radius to the views around it either: the screen's
  Card or GlassCard is the frame **(lint: host-card-wrapper)**.
- Glass is for things that float over content (map controls, bars, popups), not for cards in a list.
  A glass surface with nothing to tap inside it is a read-out: use `surface="inset"` or plain
  **(design audit: glass-untouchable)**.
- Never wrap a control that already draws its own glass (system tab bars, toolbar items, and on
  macOS 26+ search fields, pop-ups and bordered buttons) in another glass. Two layers show as a
  capsule inside a capsule. A macOS toolbar mode switcher is an `NSToolbarItemGroup` with
  `selectionMode: .selectOne`, which the system draws on its own glass; a custom segmented view is not.
- Sidebars are flush with the window edge unless the design explicitly asks for a floating one.

## Controls

- Menus, pickers, toggles, date pickers and text fields are the system's: use the JSX primitive, not
  a drawn imitation. Options that fit on screen are `Tabs`/`Choice`; options that do not are a `Menu`.
- Touch targets are at least 44 pt. Icon-only buttons carry a label for the screen reader.
- Icons come from one family per app: the app's own set on its grid, or system symbols at one
  weight, never both side by side. A glyph from another set reads as a different size even at the
  same point size. Draw a missing glyph on the app's grid and compare the whole set rendered side
  by side. Within one control (segments, a toolbar group, a tab bar) every item has an icon or none does.
- A delete or remove on a list row goes in the row's `contextMenu` (long-press) or on the item's own
  page, never as a button on every row.
- Every node key the JSX runtime emits is decoded by Swift Codable, the iOS JSC walk and Kotlin, and
  used by both renderers **(lint: packages/dev/wire-keys.mjs)**.
- Feedback for a finished action is a toast or the changed screen, not an alert.

## Navigation, tabs & transitions

- **Pages are pushed, never swapped (`match jsx` refuses it, rule `page-swap`)**: Everything a person opens and comes back from is a `<Page>` in the root screen's `pages`, bottom first. The platform then slides it in and out, gives it its swipe or predictive back, and keeps the scroll place of the page below. Changing a `<Screen>`'s own title, body and `onBack` by a `page` state draws the same still picture and blinks on a phone.
  ```tsx
  // wrong: page === 'list' ? <List/> : <Detail/> inside one <Screen onBack={page === 'list' ? undefined : back}>
  <Screen title={lit('Trails')} pages={[
    trail && <Page id="trail" title={lit(trail.name)} onBack={() => open(null)}>{detail(trail)}</Page>,
    trail && photo && <Page id="photo" title={lit('Photo')} onBack={() => show(null)}>{picture(photo)}</Page>,
  ]}>{list}</Screen>
  ```
  - The root screen stays rendered under its pages and has no `onBack` of its own, unless a native host pushed the whole bundle.
  - A page's `onBack` must take that page (and those above it) out of `pages`, whatever else is open: after a swipe the host has already popped it. `match ux-audit` checks it (`page-unexitable`).
  - A mode with its own bar and way out (mark up, a picture viewer) is a page too. What finishes in one step and returns is a `Sheet`.
  - `Page` takes `layout="fit"` for a body with its own `Scroll` (a chat) and `onRefresh`, like `Screen`. Give one native view (`Slot`) to one page at a time.
  - Signing in or out replaces the root and is not a push. Tabs switch with `tab`.
  - The check replays every fixture case and every tap in it, so give each page a fixture. An app that cannot move yet names the screen in `match.config.json`, `"pageSwap": ["<screen id>"]`: it builds, with a warning each time.
- **Pushed full-screen pages (`MUPushTransition`)**: A full-screen page reached from a list, card or link (such as a detail or profile page) slides right-to-left (mirrored in RTL) and dismisses left-to-right via an interactive leading-edge swipe that moves the **entire controller** (bar and content together). Never present a pushed page bottom-to-top as `.fullScreen`, and never use a content-only swipe that leaves the bar in place. Attach it with `MUPushTransition.attach(to:)`.
- **Pushed pages on Android (`MVPushMotion`, `MVAppHost`)**: Push and pop use the platform's own activity motion (the new page comes in from 10% on the end side with a quick fade, the page below drifts 10% the other way; RTL mirrored). The system back gesture is predictive: the app forwards `handleOnBackStarted/Progressed/Cancelled` to `MVAppHost.backStarted/backProgressed/backCancelled`, the top page shrinks to 90% with rounded corners over the page below, and letting go finishes the pop from there. A page whose screen has its own `onBack` is still dragged: on release the host runs that back, and a pop it asks for synchronously finishes the gesture (anything else springs back); only an open sheet (`backStaysOnPage`) opts out. A full-screen page with a way back is pushed on the host, never a full-screen window or overlay with a content-only swipe.
- **Tabs**: a tab switch is the system's own transition. A live reload or patch keeps the current tab and facts.
- **Pull-to-reveal scroll views**: set a scroll view's frame and inset behaviour only when they change (setting them during every layout resets the overscroll), and place transformed sheets with `bounds`/`center`, not `frame`.

## Running the lint

```sh
node packages/dev/native-ux.mjs --root <app> --swift <ios source dir> \
  --screens <screens dir> --hosts <your host view types> --glass glassEffect \
  --baseline <file> [--update]
```

`--screens` defaults to `match-screens/screens`, and the default `--hosts` names onlyTrails' types, so
pass your own. From code: `checkNativeUX({ root, swift, hosts, glass, popupShell: { name, allow }, baseline })`.
