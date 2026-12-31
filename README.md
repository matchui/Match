# Match

**Match** is a cross-platform declarative UI framework that renders **100% natively** on iOS (UIKit), Android (Views), and macOS (AppKit) from a shared, typed, OTA-updatable screen definition.

- **One wire contract (`MatchScreen` v1 JSON):** zero prose, zero hardcoded pixels — semantic nodes, tones, icons, catalog keys, and rounded `Num` tuples.
- **Declarative JSX (`@matchui/jsx`):** author screens in TypeScript/JSX (`useState`, `useMemo`, `useRef`, closure `onTap`, typed catalog keys, typed config decoders) and compile to ~20–40 KB ES2019 bundles.
- **OTA delivery (`@matchui/server`):** apps ship compiled-in bundles for instant offline cold start and refresh over the air with ETag / SHA-256 verification, signatures checked against the app's own key, staged rollout, per-app targeting and runtime fault quarantine. iOS runs bundles in JavaScriptCore; Android runs them in QuickJS (the vendored quickjs-ng).
- **Shared persistent state (`crates/match-data`):** Match Data provides a single typed document store across iOS and Android so screens read and update stored records identically on both platforms.
- **Compile-time schema codegen (`@matchui/codegen`):** generates exhaustive Swift and Kotlin types from your app's `match-ui-schema.json`.
- **Fast dev loop (`@matchui/dev`):** headless web renderer, native iOS (Mac Catalyst) and Android (layoutlib) pictures and parity diffs without building the apps.
- **Match Canvas ([`matchui/MatchCanvas`](https://github.com/matchui/MatchCanvas)):** multi-screen web design canvas with large-text preview, contextual UI state auditor, and an MCP feedback server for AI agents.
- **Match Lab ([`matchui/MatchLab`](https://github.com/matchui/MatchLab)):** standalone iPad visual studio & AI design agent for authoring and inspecting Match screens on device.

## Monorepo Layout

```
Match/
├── bin/match.mjs              # CLI: jsx, live, codegen, regen, facts, prove, break, dev, dump, lint-vectors, ux-audit, render-service, export-icons, setup
├── packages/
│   ├── config/                # @matchui/config — match.config.json discovery
│   ├── jsx/                   # @matchui/jsx — JSX runtime, components, decoders, compiler
│   ├── codegen/               # @matchui/codegen — schema.json -> Swift & Kotlin types
│   ├── dev/                   # @matchui/dev — fast loop, studio, web/native render harnesses
│   ├── server/                # @matchui/server — zero-dep OTA manifest + ETag bundle store
│   ├── ios/                   # MatchUIKit engine, MatchUI runtime, MatchUIKitSwiftUI, MatchStore, MatchAudio, MatchCamera, MatchWidgetKit, AppDevFeedback
│   ├── android/               # Android Views engine, MatchQuickJs, widgets & AppDevFeedback
│   └── macos/                 # MatchAppKit: rows, canvases, Liquid Glass helpers
├── crates/
│   ├── match-contract/        # no_std wire schema, typed commands & session registry
│   ├── match-check/           # every state of a small protocol model (tests only)
│   ├── match-data/            # Shared document store for both apps
│   ├── match-js/              # QuickJS engine for the dev tools (32 MB / 256 KB / 250 ms guards)
│   └── match-macros/          # Derive macros for Match hosts
├── templates/
│   └── app/                   # Starter match.config.json, and the debug-only files live reload needs
├── docs/
│   ├── ARCHITECTURE.md        # The pieces, the design rules, what belongs in Match
│   ├── ADOPTION.md            # App layout, linking, commands, hosting screens on iOS and Android
│   ├── JSX.md                 # Writing screens: hooks, keys, taps, decoders, strings, props, kit
│   ├── CONTRACTS.md           # Typed commands and messages, `match prove`, `match break`
│   ├── NATIVE_UX.md           # Chrome ownership, alerts, popups, glass per platform, navigation
│   ├── DEV_SERVER.md          # Live reload, feedback inbox, OTA + patch tier, render service
│   ├── REPLAY.md              # What was done on a screen, in a feedback report: masked, or with values if the person says so
│   ├── PUSH_SAFETY.md         # Signing, staged rollout, limits on pushed code
│   ├── OTA_TARGETING.md       # requires, pinned builds, revoking a build
│   ├── DATA.md                # Match Data: one store for both apps
│   ├── EXPERIMENTS.md         # Variants, who saw which, and what came of it
│   ├── PURCHASES.md           # In-app purchases on both stores
│   ├── AUDIO.md               # One audio player for the app: queue, lock screen, sleep timer
│   └── WIDGETS.md             # Home-screen widgets from JSX
├── packages/macos/README.md   # Match on macOS, including Liquid Glass know-how
└── skills/match-ui/           # Agent skill: the screen loop, parity, live reload + feedback
```

## Quick Start (Adopting App)

Every new app has live reload, shake feedback and crash reports from its first build
([one call at launch](docs/ADOPTION.md#start-the-default-services)). See [docs/FIRST_SCREEN.md](docs/FIRST_SCREEN.md) before designing a screen, and [docs/ADOPTION.md](docs/ADOPTION.md) for the app layout, linking Match (symlink or submodule) and the full command list.

```sh
# From your app root (containing match.config.json):
node match/bin/match.mjs jsx             # compile JSX screens -> bundles + manifest + catalog.d.ts
node match/bin/match.mjs codegen         # emit Swift/Kotlin schema types
node match/bin/match.mjs facts           # emit TypeScript screen facts, --check verifies drift
node match/bin/match.mjs prove           # screens, core, server and both apps agree (docs/CONTRACTS.md)
node match/bin/match.mjs break           # break the code on purpose: every rule must notice
node match/bin/match.mjs lint-vectors    # check saved screen trees and localized text
node match/bin/match.mjs dev fast --all  # headless render + layout/i18n/icon audit
node match/bin/match.mjs live            # live reload on real devices, with their feedback and errors (docs/DEV_SERVER.md)
```

## Shared screen contracts

`match facts` reads `screens` and their fact tables from the configured schema. Set
`codegen.factsTypes` to the declaration file to keep current during `match regen`.
The default path for `match facts` and `dev batch-new` is `match-screens/generated/facts.d.ts`.
For a separate fact table, add an entry such as `{"id":"feed","prefix":"feed"}`
to `codegen.extraFacts`. The generated `ScreenFacts<'feed'>` has optional fields.
Use `Nullable<ScreenFacts<'feed'>, 'distance'>` for a field that also accepts null.

`match lint-vectors [screen ...]` reads the configured vectors and i18n catalog.
Set `vectorBaseline` to a reviewed list of known findings. Run with
`--write-baseline` on all screens to replace it after reviewing the findings.

Rust hosts can depend on `crates/match-contract` for the no_std JSON reader,
wire schema, typed commands and session fallback. Implement `session::Registry`
with the app's screen IDs, allowed config keys and native factories, then alias
`session::MatchSession<AppRegistry>` in the host. The optional `crates/match-macros`
derives use the host's `crate::schema` and `crate::ui` modules. Re-export the
corresponding Match modules there to share the same types.

## Testing Match Standalone

```sh
cargo test --manifest-path crates/match-js/Cargo.toml
cargo test --manifest-path crates/match-data/Cargo.toml
node --test packages/jsx/test/*.test.mjs
node --test packages/server/test/index.test.js
```

## Agent Skill

`skills/match-ui/SKILL.md` teaches a coding agent the Match loop: scaffold, `fast` audit, native parity, goldens, typed commands and `match prove`,
and live reload with shake feedback on a real device. Link it into the app and keep app specifics in the app's
`docs/MATCH_APP.md`:

```sh
ln -s ../../match/skills/match-ui .claude/skills/match-ui
```
