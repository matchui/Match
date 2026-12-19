# Match JSX — Declarative, OTA-Updatable Native UI

Match JSX extends OnlyTrails' [Match UI Architecture](MATCH_UI_ARCHITECTURE.md) with a React-like TypeScript/JSX authoring layer and a PWA-style **prebuilt + server-cached OTA** delivery pipeline — while rendering **100% natively** through the existing `MatchViews.swift` (SwiftUI/UIKit) and Android Views (`match.views`, in progress) renderers.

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
        └── Emits standard Match UI v1 JSON -> existing iOS / Android renderers
```

### Shared Primitives & Native Liquid Glass
Because the native renderers already diff the `MatchScreen` tree, the JS runtime does not need a React Native-style imperative host bridge. Intrinsic primitives (`Col`, `Row`, `Grid`, `Card`, `Box`, `Image`, `Text`, `Num`, `Button`, `Switch`, `Choice`, `Tabs`, `Input`, `Avatar`, `Menu`, `Lead`, `List`, `HScroll`, `Section`, `Chip`, `Stat`, `Icon`, `Tile`, `Slot`, `Bar`, `Stars`, `Dot`, `Spacer`, `Divider`, plus `Screen` `dialog`/`sheet`, `Dialog`, `ErrorDialog`, `Sheet`, and composable kit helpers `GlassCard`, `GlassPill`, `AvatarStack`, `SplitMetrics`, `Badge`) lower directly to Match UI v1 wire JSON in a single pass (~0.14–0.26 ms) — sharing the exact same wire format and native Liquid Glass (`surface="glass"` / `"glass-tint"` / `"inset"` / `"solid"`, `Button style="glass"` / `"glass-prominent"`, `Tabs style="scroll"` / `"glass"`) as `rust/nav-core`.

### 2-Tier JSX-Only Delivery (Zero Rust Fallback)
The shared schema registers JSX screens and their config keys with the native runtime.
Swift, Kotlin and the Rust session registry read the same declarations. Both iOS and Android (`MatchJSXCore.makeWithFallback`) cascade:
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

---

## 5. Engine Tranche 1: Type, Time, Layers, Charts, Commands

All fields are optional wire additions; older screens render unchanged when they do not use them.

| Surface | API |
|---|---|
| `Text`, span | `font="sans\|serif\|rounded\|mono\|<family>"`, `italic`, `tracking` (pt), `casing="upper\|lower"`; `leading` (line-height multiplier) on `Text`; spans add `bg`, `radius`, `underline`, `strike`. Custom font files are copied from the app's fonts directory; use the font file basename / family name in `font`. |
| Time | `useEffect(fn, deps?)`, `useInterval(ms \| null, fn)`, `useTimeout(ms \| null, fn)`, `useNow()`, `useEvent(name, fn)`, `useViewport()`. Hosts drive the deterministic session clock with `advance(ms)` / `nextTimerMs()`; events enter through `session.event(json)`. |
| Layout | `opacity`, `rotate` (degrees), `scale`, `clip`, `z` on stack/card/box/row/text/image nodes. `layer="behind" \| "front"` removes a child from normal layout and draws it in the parent's bounds behind/in front of its siblings. |
| Image | `fill` (or `w="fill"`) takes the proposed width and derives height from `ratio`, `h`, or intrinsic aspect. |
| Screen | `bleed` drops the host body horizontal padding; `scheme="light" \| "dark"`; `back` is a fixed full-bleed node behind all content; `fit` disables scrolling and fills the viewport so flex children can expand. `Sheet bleed` drops sheet padding. |
| Chart | `domain={[lo, hi]}` clamps an explicit y-domain; `domain="padded"` pads the data range by 10%; `axis="none"` hides grid/rules/labels; `area` adds a gradient fill. `Sparkline` is the compact axisless line-chart helper. |
| Chart layers | On a single line (`kind="line" \| "area"`, no `series`, no `onSelect`): `segments={[{from, to, color, dash?}]}` colours stretches of points (indices, inclusive; the line at full strength, dashed with `dash`, an area's fill as given, so `#5AAE2ECC` fills at 80%; the plain line shows only where no stretch covers it); `bands={[{from, to, color?, label?}]}` fills y ranges behind the line (data units; an opaque colour is drawn faint) with the label at the trailing edge; `scrub={{labels}}` shows a guide, a dot and a dark callout with `labels[i]` ("\n" breaks a line) while a finger is down, yielding to the page's scroll on a vertical drag; `onScrub(index)` hears the point as it changes and `-1` when the finger lifts (only pass it when something listens: each change is a round trip). Wire: `seg: [{f,t,c,d}]`, `bnd: [{f,t,c,l}]`, `scl`, `ska`. Engines list them in `host.ui` (`chart.segments`, `chart.bands`, `chart.scrub`); gate with `canDraw(feature)` and keep the older drawing otherwise. An older engine skips the keys and draws the plain line. |
| Scrolling to a row | `<Scroll scrollTo="row-id" anchor="bottom">`: a scroll of its own inside the page, on both phones. A new `scrollTo` brings that row to the bottom edge; `anchor="bottom"` opens at the end and stays there as rows arrive. |
| Colours | `createMatchBundle({ theme: { light: { background, raised, line, ink, soft, dim, tint }, dark: {…} } })`: what the engine draws by itself (words without a colour, buttons, sheets). Android's `MVBundleView` wears it without native code; on iPhone give `MUTheme.bundle(MatchBundleMeta.read(code).theme)` to the host. |
| Purchases | `storeProducts`, `storeBuy`, `storeRestore`, `storeEntitlements`, `storeManage`, `canBuy`: see [PURCHASES.md](PURCHASES.md). |
| Commands | `copyText(text)`, `haptic(style)`, `openLink(url)`, `share({ text?, url? })` emit host commands. |

```tsx
function LiveCard() {
  const [ticks, setTicks] = useState(0);
  useInterval(1000, () => setTicks((n) => n + 1));
  useEvent('market.tick', (p) => copyText(String(p.price)));
  return (
    <Screen scheme="light" bleed back={<Box bg="#F8E8D4,#D7ECE7" fill />}>
      <Card clip radius={20}>
        <Image layer="behind" url={poster} fill fit="cover" />
        <Text font="serif" italic leading={1.15} spans={[{ v: 'highlight', bg: '#F7E463' }]} />
        <Sparkline points={prices} domain="padded" area />
      </Card>
    </Screen>
  );
}
```

---

## 6. Engine Tranche 2: Sizing, Materials, Scroll Chrome

Core stays limited to behavior that needs wire/rendering support. All fields are optional.

| Surface | API |
|---|---|
| layout nodes, `Image` | `aspect={width / height}` derives the missing dimension; with neither `w` nor `h`, the node fills the proposed width and derives height. Empty background-only stacks with `aspect` are real nodes, not spacers. |
| stack/row/box/card/text/button | `maxW={n}` shrink-wraps content up to `n` pt without expanding short content. Combined with `maxLines={1}`, long text truncates. |
| surfaces | `surface="glass-dark"` is the dark translucent glass treatment on supported containers and buttons. |
| stack/row/box/card | `backdropBlur={pt}` blurs content behind the node; a translucent `bg` remains visible over the material. |
| `Screen` | `head={<… />}` pins top chrome while scrolling content passes underneath; `onScrollY={(y) => …}` receives quantized scroll positions and `scrollStep` sets the bucket size (default 16). |
| `HScroll` | `snap="start" | "center"`, `peek={pt}`, `itemSize="page"`, `index`, and `onIndex` implement snapping carousels. |

## 7. `match-jsx/kit`

The kit is pure JSX composition over primitives and hooks. Use core when behavior needs a wire field or renderer support; use kit for recurring product chrome and controls.

- `TabBar` — stacked, pill, or icon-only tab bars, with optional trailing round action.
- `Segmented` — equal-width text capsule segments.
- `Heatmap` — square contribution cells from numeric values; pass integer levels with `max={levels - 1}` for pre-bucketed data.
- `Carousel` — page-sized snapping `HScroll` with peeking neighbors.
- `Sparkline` — compact axisless line chart (moved here from core).
- `Toast` — timed centered pill; render conditionally and keyed (often in `Screen foot` or a front layer) so each show remounts.
- `Stepper` — clamped − value + control.
- `IconButton` — circular icon button.
- `SectionHead` — section title with optional trailing action.

Every kit component exposes color overrides and defaults to `kitColors` (`ink`, `muted`, `surface`, `active`, `border`, `accent`).
