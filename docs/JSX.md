# Match JSX — Declarative, OTA-Updatable Native UI

Match JSX extends OnlyTrails' [Match UI Architecture](MATCH_UI_ARCHITECTURE.md) with a React-like TypeScript/JSX authoring layer and a PWA-style **prebuilt + server-cached OTA** delivery pipeline — while rendering **100% natively** through the existing `MatchViews.swift` (SwiftUI) and `MatchRenderer.kt` (Jetpack Compose) renderers.

---

## 1. How It Works

```
match-jsx/screens/<id>/*.tsx   (6 JSX-only screens: help, settings, events_list, explore_list, trail_detail, community_section)
        │  node match-jsx/build.mjs  (esbuild -> ES2019 IIFE, ~20–42 KB)
        ▼
Shared/match-bundles/<id>.js + manifest.json
        ├──► Baked into iOS (.ipa) & Android (.apk) for instant offline cold start
        └──► Served by cloudhost:
               GET /api/match-bundles/manifest?schema=1   (ETag / 304, no login)
               GET /api/match-bundles/<id>.js             (ETag / 304, SHA-256)
        ▼
Native Host (MatchHostView.swift / MatchScreenHost.kt)
        ├── iOS:     MatchJSXCore (built-in JavaScriptCore, 0 KB binary overhead)
        ├── Android: quickjs-ng 0.18 embedded in libnavcore.so (rust/match-js; 32 MB / 256 KB stack / 250 ms per-call guards)
        └── Emits standard Match UI v1 JSON -> existing SwiftUI / Compose renderers
```

### Shared Primitives & Native Liquid Glass
Because SwiftUI and Compose already diff the `MatchScreen` tree natively, the JS runtime does not need a React Native-style imperative host bridge. Intrinsic primitives (`Col`, `Row`, `Grid`, `Card`, `Box`, `Image`, `Text`, `Num`, `Button`, `Switch`, `Choice`, `Tabs`, `Input`, `Avatar`, `Menu`, `Lead`, `List`, `HScroll`, `Section`, `Chip`, `Stat`, `Icon`, `Tile`, `Slot`, `Bar`, `Stars`, `Dot`, `Spacer`, `Divider`, plus `Screen` `dialog`/`sheet`, `Dialog`, `ErrorDialog`, `Sheet`, and composable kit helpers `GlassCard`, `GlassPill`, `AvatarStack`, `SplitMetrics`, `Badge`) lower directly to Match UI v1 wire JSON in a single pass (~0.14–0.26 ms) — sharing the exact same wire format and native Liquid Glass (`surface="glass"` / `"glass-tint"` / `"inset"` / `"solid"`, `Button style="glass"` / `"glass-prominent"`, `Tabs style="scroll"` / `"glass"`) as `rust/nav-core`.

### 2-Tier JSX-Only Delivery (Zero Rust Fallback)
Every screen implemented in Match JSX uses `match_jsx_screen!` in `rust/nav-core` (keeping only its wire schema tables for Swift/Kotlin codegen — no duplicated Rust UI or session fallback). Both iOS and Android (`MatchJSXCore.makeWithFallback`) cascade:
1. **Validated OTA cache** (`Application Support/match-bundles/<id>.js` or `filesDir/match-bundles/<id>.js`). Before any downloaded bundle is written to disk, its SHA-256 is verified against the manifest and it is smoke-rendered & decoded. If a cached copy ever faults at runtime, it is quarantined immediately.
2. **Compiled-in prebuilt bundle** (`Shared/match-bundles/<id>.js` in the app bundle / APK assets). Instant cold start, 100% offline, no login.

---

## 2. End-to-End Benchmarks (Release, Apple Silicon, QuickJS-ng vs Rust)

Measured via:
```sh
cargo test --manifest-path rust/Cargo.toml --package match-js --release --test match_jsx_bench -- --nocapture --ignored
```

| Operation | p50 (µs) | p95 (µs) | p99 (µs) | Wire / Bundle (bytes) |
|---|---:|---:|---:|---:|
| `help [JSX] cold boot` | **1,976.2 µs** | 2,002.9 µs | 2,040.3 µs | 30,062 B |
| `settings [JSX] cold boot` | **1,940.1 µs** | 1,972.6 µs | 1,995.7 µs | 30,670 B |
| `help [Rust] update(changed) + hub` | **8.0 µs** | 8.5 µs | 9.3 µs | 3,774 B |
| `help [JSX] update(changed) + hub` | **220.4 µs** | 230.6 µs | 237.0 µs | 3,621 B |
| `help [JSX] update(same) + hub` | **1.5 µs** | 1.5 µs | 1.5 µs | 3,621 B |
| `help [JSX] tap(dial cmd) + screen` | **2.8 µs** | 2.8 µs | 3.0 µs | 3,621 B |
| `help [JSX] tap(page switch) + screen` | **142.0 µs** | 147.1 µs | 151.2 µs | 3,621 B |
| `settings [Rust] update(changed) + main` | **16.3 µs** | 16.9 µs | 18.2 µs | 8,007 B |
| `settings [JSX] update(changed) + main` | **253.8 µs** | 265.0 µs | 275.0 µs | 8,007 B |
| `settings [JSX] update(same) + main` | **3.0 µs** | 3.0 µs | 3.5 µs | 8,007 B |
| `settings [Rust] offline screen` | **10.0 µs** | 10.2 µs | 11.6 µs | 3,581 B |
| `settings [JSX] offline screen` | **137.6 µs** | 143.7 µs | 149.1 µs | 3,581 B |
| `settings [JSX] dialog open+cancel` | **279.7 µs** | 289.2 µs | 304.4 µs | 4,077 B |

---

## 3. Authoring & Updating a Screen

Hooks are per component instance, bare strings in text props are typed catalog keys (`lit()` for data), taps are closures on nodes with ids (`@<id>`), and config is parsed with `match-jsx/decode`: see [MATCH_JSX_LOOM_CHANGES.md](MATCH_JSX_LOOM_CHANGES.md).

1. Edit TSX in `match-jsx/screens/<id>/`:
   - **Component-scoped hooks**: `useState`, `useReducer`, `useMemo`, `useRef` (scoped per component instance path + `key`).
   - **Typed catalog strings**: `build.mjs` generates `match-jsx/generated/catalog.d.ts` from `Shared/i18n/catalog.json`; bare string text props are compile-time-checked catalog keys with typed placeholder args (`<Text k="explore.rating_star" args={[num(rating, 1)]} />`).
   - **Closure taps**: `onTap={() => emitCommand('open_trail', { id: r.id })}` compiles to stable `@<nodeId>` wire actions; `useAction` is reserved for host-addressable actions.
   - **Typed config decoders**: `match-jsx/decode` (`rec`, `list`, `configs`, `str`, `num`, `count`, `bool`, `oneOf`, `.opt`, `.map()`).
   - **Expressive & Liquid Glass kit**: `GlassCard`, `GlassPill`, `AvatarStack`, `SplitMetrics`, `Badge`, plus `surface` (`glass`, `glass-tint`, `elevated`, `inset`, `solid`, `soft`), `Button style="glass" | "glass-prominent"` + `trailingIcon`, `Tabs style="scroll" | "glass"`, `Row valign` / negative `gap`, and vertical `Divider`.
2. Typecheck, build, and test:
   ```sh
   web/node_modules/.bin/tsc -p match-jsx/tsconfig.json --noEmit
   node match-jsx/build.mjs
   node --test match-jsx/test/*.test.mjs
   node match/dev/jsx-dump.mjs --all --write   # bless JSX golden vectors after a deliberate screen change
   cargo test --manifest-path rust/Cargo.toml --package nav-core --package match-js
   ```
3. Deploy OTA update to all phones without an App Store / Play Store release:
   ```sh
   git push cloudhost main:main
   ```
   Phones check `/api/match-bundles/manifest?schema=1` in the background (throttled to 6 hours, `If-None-Match` ETag) and swap in the new bundle on the next open.

---

## 4. Strings Travel With the Bundle

Text on the wire stays a catalog key, and native `tr()` resolves it from the strings compiled into the app (an `.lproj` on iOS, string resources on Android). A bundle is newer than the app it runs in, so it may use a key that app never compiled in. It therefore carries those keys itself:

1. `node match-jsx/build.mjs` scans each screen's sources (and the runtime's) for catalog-key literals. A key-shaped literal in a catalog namespace that is not a catalog key fails the build.
2. A used key missing from `Shared/i18n/match-baseline.json` (the keys compiled into the **oldest app that can load these bundles**) is packed into the bundle with every translation (`__MATCH_STRINGS__`, UTF-8). Most bundles pack nothing.
3. Hosts send the app language right after creating a JSX session (`setConfig("locale", "\"th\"")`; every bundle takes it, and `MatchSession` lets it through even for screens with a declared config list). A text whose key is packed carries its template for that language as `d`.
4. Native lookup order: the compiled string, else `d`, else the key. Compiled strings always win, so OTA never overrides wording the app ships.

To use new wording in a bundle: add the key to `Shared/i18n/catalog.json` with its translations and build; it is packed automatically until a release compiles it in. Run `node match-jsx/build.mjs --rebaseline` only when the oldest app that can load bundles changes (it records the keys that app compiles in).

Limits: a key passed as an *argument* of another text (`{k: …}` in `args`) is not packed; a key built at runtime from pieces is neither linted nor packed. Apps older than the one that reads `d` show a packed key raw, as they did before.
