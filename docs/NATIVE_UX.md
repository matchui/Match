# Native UX with Match

How an app stays native while its screens are Match JSX. `packages/dev/native-ux.mjs` checks the
rules marked **(lint)**; run it from the app's own lint gate with the app's host names.

## Maximize the content viewport

Give the primary content all usable space. This is the default for Match viewers,
simulators, maps and design canvases. On entry fit the entire asset without cropping.
Preserve its aspect ratio. Let people zoom, pan and return to Fit without leaving the view.

- Use a full-bleed cover and a `dir="z"` stack. Float compact controls above the
  surface, outside its transform. Keep them clear of system insets. Make tools
  collapsible or movable so every part of the content can be inspected.
- Keep an accessible exit and button alternatives to gestures. Open long threads
  and editors separately, with keyboard-safe inputs.
- Recalculate the fit when a window resizes. Keep the primary surface in one
  usable region of a folded display. A second region can hold tools and discussion.
- **Build and UX audit — `viewport-tools`** checks fullscreen fixtures for a
  single large or pinchable media surface with action controls stacked beside it
  or in a footer. The JSX build also checks the results of fixture taps.
  Include a viewer fixture. Check fit, occlusion, safe areas and fold positions
  in device previews as well.

## Who owns what

| Thing | Owner | How |
|---|---|---|
| Tab bar, navigation bar, toolbars, search field, pull to refresh | The OS, through the shell | `<Screen title toolbar tabs search onRefresh>`; never a JSX row that looks like one **(lint: fake-chrome)** |
| A page's title and its way back | The host's one bar (the navigation bar, or a native header row where there is none) | `<Page>` from `usePages`, opened over the screen; see [Navigation](#navigation-tabs--transitions) **(build: page-swap)**. Only a screen that a native host opened has `<Screen onBack>`, to leave it (`minSchema: 2`). A back arrow beside a title in JSX is a hand-made bar **(lint: fake-chrome)**. |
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

- **Pages are pushed, never swapped (`match jsx` refuses it, rule `page-swap`)**: everything a person opens and comes back from is a `<Page>` over the screen, opened with `usePages`. The platform slides it in and out, gives it its swipe or predictive back, and keeps the scroll place of the page below.
  ```tsx
  const nav = usePages<{ settings: void; trail: { id: string } }>();
  <Screen title={lit('Trails')} pages={nav.pages({
    settings: (at) => <Page {...at} title={lit('Settings')}>…</Page>,
    trail: (at, { id }) => <Page {...at} title={lit(nameOf(id))}>…</Page>,
  })}>
    <Row onTap={() => nav.push('trail', { id })}>…</Row>
  </Screen>
  ```
  `at` holds the page's id and its way back. `nav.pop()` and `nav.popTo()` go back from code; `nav.top` names the page on top.
  - **What it replaces:** a `page` state that picks the screen's title, body and `onBack`. It looks right in every still picture (fixtures, `fast`, Canvas, a screenshot) and blinks on a phone. AppDev Mobile was built that way from its first commit and nobody saw it until it was held in a hand.
  - **`<Screen onBack>` is not navigation.** It leaves a screen that a native host opened (`onBack={() => emit('close')}`). A back button that comes and goes by page is the swap above.
  - A mode with its own bar and way out (mark up, a picture viewer) is a page. What finishes in one step and returns is a `Sheet`. Signing in or out replaces the root; tabs switch with `tab`.
  - `Page` takes `layout="fit"` for a body with its own `Scroll` (a chat) and `onRefresh`, like `Screen`. Give one native view (`Slot`) to one page at a time.
  - A page built by hand, without `usePages`: its `onBack` must take it and those above it out of `pages`, whatever else is open, because after a swipe the host has already popped it (`match ux-audit`: `page-unexitable`).
  - **Which hosts draw `pages`:** `MUAppHostController` (iPhone) and `MVBundleView` / `MVScreenHost` (Android), which the Starter uses. `MUPageController` and `MVMatchPage` draw one page and log an error when a screen has `pages`: there the app pushes the next page itself, on a command.
  - **How the check works:** it reads the source for a back button tied to a page state, then replays every fixture and every tap in it. Give each page a fixture. A screen that cannot move yet is named with its reason in `match.config.json`, `"pageSwap": { "help": "its host draws one page" }`, and warns on every build.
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

### Keep content and editors stable during updates

Both `match jsx` and `match ux-audit` replay interactions from fixture cases.

- **status-layout-shift** flags a progress indicator or loading message inserted or removed above retained content in a vertical flow. Use the toolbar, a reserved slot or a trailing notice. Include a populated fixture with a refresh or tap action so the audit can compare the pending state with the original list.
- **live-input-replaced** types a long value into a live text field and checks whether the same ID switches between single-line and multiline controls. Use one editor throughout a draft. A delayed send response should clear only the submitted draft and attachments.

These checks compare rendered nodes. They cannot measure pixel movement or reproduce a native keyboard session.

### Keyboard clearance

On Apple silicon with Xcode, `match ux-audit` also runs the native **keyboard-overlap** check. Include fixtures with the root or pushed page's footer editor visible. Match lays out that footer in the UIKit page controller, sends keyboard frame changes for 320 and 390 pt keyboards and dismissal, and fails if an editor extends below the visible area. The test runs without a keystroke or model update. A field needs to move as soon as the keyboard appears.

This probe covers fixed footer fields. Check scroll-to-focus in the body, sheet presentations, floating keyboards and Android IME behavior on device.
