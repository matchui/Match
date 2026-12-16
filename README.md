# Match

**Match** is a cross-platform declarative UI framework that renders **100% natively** on iOS (UIKit), Android (Views), and macOS (AppKit) from a shared, typed, OTA-updatable screen definition.

- **One wire contract (`MatchScreen` v1 JSON):** zero prose, zero hardcoded pixels — semantic nodes, tones, icons, catalog keys, and rounded `Num` tuples.
- **Declarative JSX + Loom hooks (`@matchui/jsx`):** author screens in TypeScript/JSX (`useState`, `useMemo`, `useRef`, closure `onTap`, typed catalog keys, typed config decoders) and compile to ~20–40 KB ES2019 bundles.
- **Zero-fallback OTA delivery (`@matchui/server` + `crates/match-js`):** apps ship compiled-in bundles for instant offline cold start and refresh over the air with ETag / SHA-256 verification and runtime fault quarantine. iOS executes bundles in built-in JavaScriptCore; Android embeds QuickJS-ng via `crates/match-js`.
- **Shared persistent state (`crates/match-data`):** Match Data provides a single typed document store across iOS and Android so screens read and update stored records identically on both platforms.
- **Compile-time schema codegen (`@matchui/codegen`):** generates exhaustive Swift and Kotlin types from your app's `match-ui-schema.json`.
- **Fast dev loop (`@matchui/dev`):** calibrated headless web renderer + live studio + native iOS/Android screenshot & parity diffing without rebuilding full apps.
- **Match Canvas ([`matchui/MatchCanvas`](https://github.com/matchui/MatchCanvas)):** multi-screen web design canvas with large-text preview, contextual UI state auditor, and an MCP feedback server for AI agents.
- **Match Lab ([`matchui/MatchLab`](https://github.com/matchui/MatchLab)):** standalone iPad visual studio & AI design agent for authoring and inspecting Match screens on device.

## Monorepo Layout

```
Match/
├── bin/match.mjs              # Unified CLI: jsx, codegen, regen, dev, dump
├── packages/
│   ├── config/                # @matchui/config — match.config.json discovery
│   ├── jsx/                   # @matchui/jsx — JSX runtime, components, decoders, compiler
│   ├── codegen/               # @matchui/codegen — schema.json -> Swift & Kotlin types
│   ├── dev/                   # @matchui/dev — fast loop, studio, web/native render harnesses
│   ├── server/                # @matchui/server — zero-dep OTA manifest + ETag bundle store
│   ├── ios/                   # MatchUIKit native UIKit renderer, MatchUI runtime & AppDevFeedback
│   ├── android/               # Native Android Views renderer & AppDevFeedback
│   └── macos/                 # Native AppKit renderer
├── crates/
│   ├── match-contract/        # no_std wire schema, typed commands & session registry
│   ├── match-data/            # Shared document store for both apps
│   ├── match-js/              # QuickJS-ng C + Rust FFI engine (32 MB / 256 KB / 250 ms guards)
│   └── match-macros/          # Derive macros for Match hosts
├── templates/
│   └── app/                   # Starter match.config.json for adopting apps
├── docs/
│   ├── ADOPTION.md            # How apps structure their codebase and adopt Match
│   ├── ARCHITECTURE.md        # Wire contract, benchmarks, native slots
│   ├── JSX.md                 # Authoring screens, OTA pipeline, packed i18n strings
│   ├── DEV_SERVER.md          # Live reload on devices, feedback inbox, OTA + patch tier
│   ├── DATA.md                # Match Data: one store for both apps, bindings, the data.* verbs
│   ├── NATIVE_UX.md           # Platform UX rules (alerts, popups, glass, chrome ownership)
│   ├── OTA_TARGETING.md       # requires, pinned builds, revoking a build
│   └── LOOM.md                # Hooks, typed catalog keys, closure taps, decoders
└── skills/match-ui/           # Agent skill: the screen loop, parity, live reload + feedback
```

## Quick Start (Adopting App)

See [docs/ADOPTION.md](docs/ADOPTION.md) for the full guide on structuring an app repo and linking Match during active development (symlink, git submodule, or workspace package).

```sh
# From your app root (containing match.config.json):
node match/bin/match.mjs jsx             # compile JSX screens -> bundles + manifest + catalog.d.ts
node match/bin/match.mjs codegen         # emit Swift/Kotlin schema types
node match/bin/match.mjs facts           # emit TypeScript screen facts, --check verifies drift
node match/bin/match.mjs lint-vectors    # check saved screen trees and localized text
node match/bin/match.mjs dev fast --all  # headless render + layout/i18n/icon audit
node match/bin/match.mjs dev web         # live preview studio
node scripts/match-live-reload.mjs       # live reload on real devices + feedback inbox (docs/DEV_SERVER.md)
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

`skills/match-ui/SKILL.md` teaches a coding agent the Match loop: scaffold, `fast` audit, native parity, goldens,
and live reload with shake feedback on a real device. Link it into the app and keep app specifics in the app's
`docs/MATCH_APP.md`:

```sh
ln -s ../../match/skills/match-ui .claude/skills/match-ui
```
