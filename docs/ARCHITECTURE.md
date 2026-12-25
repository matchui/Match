# Architecture

Match draws an app's screens natively on iOS, Android and macOS from one screen definition. A
screen is a JSX bundle: it takes facts from the app and returns a screen tree (the wire). Each
platform has one generic engine that draws any tree. The app feeds facts in and performs the
commands that come out.

For a worked case, an app that also keeps a Rust core for some screens, see onlyTrails'
`docs/MATCH_UI_ARCHITECTURE.md`.

## The pieces

| Piece | Where | Role |
|---|---|---|
| JSX runtime and compiler | `packages/jsx` (`match jsx`) | Hooks, primitives, decoders; compiles each screen to one ES2019 bundle |
| iOS | `packages/ios`: `MatchUI` (`MatchJSXRuntime`, JavaScriptCore), `MatchUIKit` (the engine, entry `MUAppHostController`), `MatchUIKitSwiftUI` (`MUFragment` for SwiftUI shells), `MatchStore`, `MatchAudio`, `MatchWidgetKit`, `AppDevFeedback` | Runs bundles, draws trees with UIKit |
| Android | `packages/android`: the views engine (`match/views`, entry `MVAppHost` / `MVBundleView`), `MatchQuickJs` (quickjs-ng from `src/quickjs-ng`) | Runs bundles, draws trees with Android Views |
| macOS | `packages/macos`: `MatchAppKit` | Native AppKit rows, canvases and glass helpers; see its README |
| Web | `packages/dev/web/renderer.js` | The fast loop and Match Canvas draw with it |
| Delivery | `packages/server`, `MatchBundleStore`, `MatchPatchStore` | Bundles ship in the app and update over the air: [DEV_SERVER.md](DEV_SERVER.md), [OTA_TARGETING.md](OTA_TARGETING.md) |
| Data | `crates/match-data`, `MatchData` | One document store on both phones: [DATA.md](DATA.md) |
| Rust hosts | `crates/match-contract`, `crates/match-macros` | no_std wire reader, typed commands, session registry |
| Dev engine | `crates/match-js` | QuickJS with 32 MB heap, 256 KB stack and 250 ms per call; the dev tools run bundles in it |

## Rules the design rests on

1. **No prose and no pixels on the wire.** A tree carries catalog keys, rounded numbers
   (`Num` tuples), semantic icons and tones. Each engine applies the platform's type, Dynamic
   Type or font scale, RTL, screen readers and wrapping (`row fit="stack"`, `fit="wrap"`,
   `grid cols`).
2. **One schema, checked at compile time.** The app's `match-ui-schema.json` generates Swift and
   Kotlin types (`match codegen`). A new icon, action, fact or command fails both builds until both
   platforms handle it.
3. **Events in, commands out.** A screen does no I/O and owns no clock. Network, location, audio,
   files and OS pickers are commands the app performs, and the answers come back as facts or
   events. Every flow replays from fixtures.
4. **Native slots for what Match should not draw.** A map, camera, custom dial or 60 Hz drawing is
   a `<Slot>` the app fills with a native view, while Match owns the layout around it.

## What belongs in Match

A Match screen suits event-driven content updated at most about once a second: sheets, hubs,
lists, cards, forms, multi-step flows, and copy-heavy screens shared by both phones.

Keep these out of the JSON tree:
- Per-frame work at 10 to 120 Hz: gestures, AR, camera HUDs, map interaction, waveforms. Use a
  slot, or binary FFI for the math. A drag, pinch or turn of one element needs no slot: the
  [`gesture`](JSX.md#gestures-that-follow-the-finger) prop runs it natively and reports the result.
- OS chrome: tab bars, navigation bars, toolbars, alerts. Screens declare them and hosts draw the
  real ones ([NATIVE_UX.md](NATIVE_UX.md)).

Move a feature to Match when most of these hold:
1. It exists on both iOS and Android with a few hundred lines of duplicated UI or state logic.
2. It enforces a product or safety rule that must not drift between platforms.
3. It updates on events, not per frame.
4. Most of it fits existing primitives, with at most one or two slots.

The loop for writing and checking screens is the `match-ui` skill (`skills/match-ui/SKILL.md`).
