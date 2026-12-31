# Match JSX

Screens are written in TypeScript/JSX and compiled to one ES2019 bundle per screen. A bundle takes
facts and returns the Match wire tree, which the iOS, Android and web engines draw natively. The
bundle ships inside the app and can be updated over the air.

## How it works

```
<screens>/<id>/index.tsx           (paths from match.config.json)
        │  match jsx                (esbuild, ES2019 IIFE)
        ▼
<bundlesOut>/<id>.js + manifest.json
        ├── compiled into the iOS and Android apps (offline cold start)
        └── served over the air by @matchui/server   (DEV_SERVER.md, OTA_TARGETING.md)
        ▼
iOS      MatchJSXRuntime (JavaScriptCore) → MatchUIKit
Android  MatchQuickJs (QuickJS)           → views engine (MVBundleView / MVAppHost)
```

The app resolves a screen's source in this order: live reload (DEBUG), a patch, a validated OTA
copy, the compiled-in bundle. A downloaded bundle is used only after its SHA-256 and a smoke render
pass, and a bundle that throws is quarantined. Phones refresh the manifest in the background
(\`refreshInterval\`, default 6 hours). Which build each app receives: [OTA_TARGETING.md](OTA_TARGETING.md).

## Writing a screen

- **Hooks belong to a component instance.** \`useState\`, \`useReducer\`, \`useMemo\`, \`useRef\` and
  \`useCallback\` are scoped by the component's path plus its \`key\` or occurrence. A component that
  stops rendering loses its state. Key components whose state must not carry over (\`key={topicId}\`).
- **Bare strings in text props are catalog keys**, type-checked against the generated
  \`catalog.d.ts\`. The person's own data uses \`lit()\`. \`t(key, ...args)\` builds text without a style.
  \`%@\` takes a string, \`num()\`, \`{k}\` or \`{text}\`, never a bare number (that crashes iOS
  \`String(format:)\`); \`%d\` takes a number. Numbers with units use \`num(value, decimals, unit)\` and
  the \`match-jsx/format\` helpers, never a literal "km".
- **Commands are typed.** `const emit: Emit<'<screen>'> = emitCommand` (type from the generated `facts.d.ts`), then `emit(...)`. `match prove` refuses a direct `emitCommand(`: [CONTRACTS.md](CONTRACTS.md).
- **Taps are closures.** \`onTap={() => emit('open_trail', { id })}\` becomes the wire action
  \`@<nodeId>\` (\`@<scope>#n\` without an id). The closure holds its data, so a host cannot forge the
  argument. \`useAction(name, fn)\` is for actions a host or fixture taps by name; return \`false\` to
  refuse a tap. A \`key\` becomes the node's wire \`id\` when it has none.
- **Config is decoded, not parsed by hand.** \`match-jsx/decode\` (\`rec\`, \`req\`, \`list\`, \`configs\`,
  \`str\`, \`num\`, \`count\`, \`bool\`, \`oneOf\`, \`listOf\`, \`.opt\`, \`.map()\`, \`Infer<>\`). A \`null\` list is
  \`[]\`, a non-array is refused, a row missing a required field is skipped, and any other bad row
  refuses the whole value.
- **Screen chrome is declared, hosts draw it:** \`<Screen title titleMode toolbar onBack search
  onRefresh tabs tab onTab pages head foot lead dialog sheet barOver>\`. See [NATIVE_UX.md](NATIVE_UX.md).
- **The header and the composer float.** They go in `title`/`toolbar`, `head` and `foot`, never in a stack beside the `<Scroll>` (`floating-chrome` fails the build). See [Header and composer float](NATIVE_UX.md#header-and-composer-float).
- **Routine success** updates the affected value in the current view. Keep the same `pages` and `sheet` and test both on success and Undo. See [Feedback after an action](NATIVE_UX.md#feedback-after-an-action).
- **Inspect a selection over its collection** with `<Screen sheet={selected ? <Sheet id="detail" detents={['large']} onDismiss={close}>…</Sheet> : null}>`. Connect the trailing Close button to the same handler. See [Full-height detail sheets](NATIVE_UX.md#full-height-detail-sheets).
- **More than one page: `usePages`**, never a `page` state that picks the body (`match jsx` refuses it, `page-swap`): `const nav = usePages<{ trail: { id: string } }>()`, `<Screen pages={nav.pages({ trail: (at, { id }) => <Page {...at} title={…}>…</Page> })}>`, `nav.push('trail', { id })`. See [NATIVE_UX.md](NATIVE_UX.md#navigation-tabs--transitions).
- **Stored records** come from \`useData\`, \`useDoc\`, \`dataReady\`, \`dataQuery\`, \`dataPut\`,
  \`dataPatch\`, \`dataDelete\` and \`canData\`: [DATA.md](DATA.md). Purchases: [PURCHASES.md](PURCHASES.md).
  Widgets: [WIDGETS.md](WIDGETS.md).
- **Feature checks:** \`canDraw(feature)\` and \`canHost(verb)\` let a newer bundle fall back on an
  older engine or host.

The primitives and their props are defined in \`packages/jsx/runtime/components.ts\`, the source of
truth. Glass is asked for by name (\`surface="glass" | "glass-tint" | "glass-dark"\`,
\`Button style="glass" | "glass-prominent"\`, \`GlassCard\`, \`GlassPill\`); where it may be used is in
[NATIVE_UX.md](NATIVE_UX.md). \`Tabs style\` takes \`scroll\`, \`glass\`, \`pills\` and \`segmented\`.

## Build and check

```sh
node match/bin/match.mjs jsx                 # all screens -> bundles, manifest, catalog.d.ts
node match/bin/match.mjs jsx --check         # fail if a bundle is out of date
node match/bin/match.mjs jsx --screen <id>   # one screen; also --out <dir>, --types (catalog.d.ts only)
npx tsc -p match-screens/tsconfig.json --noEmit
node match/bin/match.mjs dump --all --check  # vectors vs goldens; --write after a deliberate change
```

\`--pin\`, \`--unpin\` and \`--note\` manage pinned builds ([OTA_TARGETING.md](OTA_TARGETING.md)).
The compiler's own tests are \`node --test packages/jsx/test/*.test.mjs\` from the Match root.

## Strings travel with the bundle

Text on the wire stays a catalog key, and native `tr()` resolves it from the strings compiled into the app (an `.lproj` on iOS, string resources on Android). A bundle is newer than the app it runs in, so it may use a key that app never compiled in. It therefore carries those keys itself:

1. `match jsx` scans each screen's sources (and the runtime's) for catalog-key literals. A key-shaped literal in a catalog namespace that is not a catalog key fails the build.
2. A used key missing from the baseline (`i18n.baseline`, default `Shared/i18n/match-baseline.json`) (the keys compiled into the **oldest app that can load these bundles**) is packed into the bundle with every translation (`__MATCH_STRINGS__`, UTF-8). Most bundles pack nothing.
3. Hosts send the app language right after creating a JSX session (`setConfig("locale", "\"th\"")`; every bundle takes it, and `MatchSession` lets it through even for screens with a declared config list). A text whose key is packed carries its template for that language as `d`.
4. Native lookup order: the compiled string, else `d`, else the key. Compiled strings always win, so OTA never overrides wording the app ships.

To use new wording in a bundle: add the key to the catalog (`i18n.catalog`, default `Shared/i18n/catalog.json`) with its translations and build; it is packed automatically until a release compiles it in. Run `match jsx --rebaseline` only when the oldest app that can load bundles changes (it records the keys that app compiles in).

Limits: a key passed as an *argument* of another text (`{k: …}` in `args`) is not packed; a key built at runtime from pieces is neither linted nor packed.

---

## Type, time, layers, charts and commands

All fields are optional.

| Surface | API |
|---|---|
| `Text`, span | `font="sans\|serif\|rounded\|mono\|<family>"`, `italic`, `tracking` (pt), `casing="upper\|lower"`; `leading` (line-height multiplier) on `Text`; spans add `bg`, `radius`, `underline`, `strike`. A span without a `size`, `fontWeight` or `style` takes the `Text`'s. A span with `onTap` is a link inside the sentence; ask `canDraw("text.links")` when older engines must offer another way. Custom font files are copied from the app's fonts directory; use the font file basename / family name in `font`. |
| Time | `useEffect(fn, deps?)`, `useInterval(ms \| null, fn)`, `useTimeout(ms \| null, fn)`, `useNow()`, `useEvent(name, fn)`, `useViewport()`. Hosts drive the deterministic session clock with `advance(ms)` / `nextTimerMs()`; events enter through `session.event(json)`. |
| `Input multiline` | `rows={[fewest, most]}`: the field starts at the fewest lines, grows as text is typed, and scrolls past the most. |
| `Row` | `valign="stretch"`: every child is as tall as the row, for cards of one height or a bar beside a quote; `<Divider vertical fill />` spans such a row. |
| Layout | `opacity`, `rotate` (degrees), `scale`, `clip`, `z` on stack/card/box/row/text/image nodes. `layer="behind" \| "front"` removes a child from normal layout and draws it in the parent's bounds behind/in front of its siblings. |
| Image | `fill` (or `w="fill"`) takes the proposed width and derives height from `ratio`, `h`, or intrinsic aspect. |
| Screen | `bleed` drops the host body horizontal padding; `scheme="light" \| "dark" \| "system"`; `back` is a fixed full-bleed node behind all content; `fit` disables scrolling and fills the viewport so flex children can expand. `Sheet bleed` drops sheet padding. |
| Chart | `domain={[lo, hi]}` clamps an explicit y-domain; `domain="padded"` pads the data range by 10%; `axis="none"` hides grid/rules/labels; `area` adds a gradient fill. The kit's `Sparkline` is the compact axisless line. |
| Chart layers | On a single line (`kind="line" \| "area"`, no `series`, no `onSelect`): `segments={[{from, to, color, dash?}]}` colours stretches of points (indices, inclusive; the line at full strength, dashed with `dash`, an area's fill as given, so `#5AAE2ECC` fills at 80%; the plain line shows only where no stretch covers it); `bands={[{from, to, color?, label?}]}` fills y ranges behind the line (data units; an opaque colour is drawn faint) with the label at the trailing edge; `scrub={{labels}}` shows a guide, a dot and a dark callout with `labels[i]` ("\n" breaks a line) while a finger is down, yielding to the page's scroll on a vertical drag; `onScrub(index)` hears the point as it changes and `-1` when the finger lifts (only pass it when something listens: each change is a round trip). Wire: `seg: [{f,t,c,d}]`, `bnd: [{f,t,c,l}]`, `scl`, `ska`. Engines list them in `host.ui` (`chart.segments`, `chart.bands`, `chart.scrub`); gate with `canDraw(feature)` and keep the older drawing otherwise. An older engine skips the keys and draws the plain line. |
| Canvas | `<Canvas viewBox h fit animate a11yLabel>`: custom graphics from shapes, drawn natively. See [Canvas](#canvas). |
| Scrolling to a row | `<Scroll scrollTo="row-id" anchor="bottom">`: a scroll of its own inside the page, on both phones. A new `scrollTo` brings that row to the bottom edge; `anchor="bottom"` opens at the end and stays there as rows arrive. |
| Colours | `createMatchBundle({ theme: { light: { background, raised, line, ink, soft, dim, tint }, dark: {…} } })`: what the engine draws by itself (words without a colour, buttons, sheets). Android's `MVBundleView` wears it without native code; on iPhone give `MUTheme.bundle(MatchBundleMeta.read(code).theme)` to the host. |
| Purchases | `storeProducts`, `storeBuy`, `storeRestore`, `storeEntitlements`, `storeManage`, `canBuy`: see [PURCHASES.md](PURCHASES.md). |
| Audio | `useAudio`, `audio`, `canAudio`, `clock`, from `match-jsx/audio`: see [AUDIO.md](AUDIO.md). |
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

### Gestures that follow the finger

`gesture` on any element lets the app move the view with the finger by itself, frame by frame. The
bundle hears a begin, a throttled change (every 100 ms at most) and an end, never every frame. Gate it on
`canDraw('gesture.live')`; an older engine skips it and the element stays put.

```tsx
const [at, setAt] = useState<GestureState | undefined>(undefined);
<Stack gesture={{ drag: 'x', bounds: { left: 80, right: 0 }, snap: [-80, 0], at, onEnd: (g) => setAt(g.to) }}>…</Stack>
```

| Prop | Meaning |
|---|---|
| `drag` | `'x'`, `'y'` or `'both'`. With one axis, a swipe across it still scrolls the page. |
| `bounds`, `rubber` | How far it goes each way, in pt. Past that it stretches and comes back; `rubber: false` stops dead. Left is left in RTL too. |
| `snap`, `end` | Where it settles: the snap point it was thrown towards, else back to `at` (default) or, with `end: 'stay'`, where it was let go. |
| `pinch`, `rotate` | Two fingers scale (`min` 0.5, `max` 4) and turn it, around its centre. |
| `at` | Where it rests: `{x, y, scale, rotation}`. When the value changes the view springs there; the same value again moves nothing, so with `snap` or `'stay'` keep `g.to` and pass it back. |
| `onBegin`, `onChange`, `onEnd`, `every` | `onEnd` has the place and speed at release, the `snap` index and `to`, where it comes to rest. Pass `onChange` only when something listens: each one is a render. |

- A scroller inside the element scrolls first. A drag in one element, `onTap`, `onDoubleTap` and
  `onLongPress` work together; with `onDoubleTap` a single tap waits for the second one to not come.
  A `contextMenu` replaces `onLongPress`, and `gesture.drag` replaces `onDragEnd`.
- Android acts on `onDoubleTap`, `onLongPress` and `onDragEnd` from the same engine on, so
  `canDraw('gesture.live')` tells whether it does.
- VoiceOver and TalkBack users cannot drag or pinch: always offer the same thing as a button or menu.
- A view dragged outside its parent can't be grabbed there. Give it a parent as large as its bounds.

## Wide screens, bars at the side, the fold

`useEnv()` tells a screen where it is drawn. On iPhone Duo the system puts the bars at the side; the host keeps the
content clear of them (`back` and the background still fill the screen).

| Field | What it is |
|---|---|
| `sizeClass` | `"regular"` on an open iPhone Duo and on tablets: show a second pane, not a stretched one. |
| `left`, `right` | What bars and cameras take at the sides, 0 on an upright phone. The content is `w - left - right` wide. |
| `fold` | `{x, y, w, h}` of the crease while an iPhone Duo is half folded, else null (UIKit host, iOS 27.1). Keep words and buttons off it. |
| `keyboard` | How much of the height the keyboard covers, 0 while it is away. The host keeps the foot and the content above it; a screen can also put away what is not needed while typing. |

Hosts older than these fields leave them at 0 and null. Give a toolbar `Button` an `icon` and an `a11yLabel`: a text-only
button stays in the horizontal bar, and the label is its title in the overflow menu.

---

## Sizing, materials and scroll chrome

All fields are optional.

| Surface | API |
|---|---|
| layout nodes, `Image` | `aspect={width / height}` derives the missing dimension; with neither `w` nor `h`, the node fills the proposed width and derives height. Empty background-only stacks with `aspect` are real nodes, not spacers. |
| stack/row/box/card/text/button | `maxW={n}` shrink-wraps content up to `n` pt without expanding short content. Combined with `maxLines={1}`, long text truncates. |
| surfaces | `surface="glass-dark"` is the dark translucent glass treatment on supported containers and buttons. |
| stack/row/box/card | `backdropBlur={pt}` blurs content behind the node; a translucent `bg` remains visible over the material. |
| `Screen` | `head={<… />}` pins top chrome while scrolling content passes underneath; `onScrollY={(y) => …}` receives quantized scroll positions and `scrollStep` sets the bucket size (default 16). |
| `HScroll` | `snap="start" | "center"`, `peek={pt}`, `itemSize="page"`, `index`, and `onIndex` implement snapping carousels. |

## `match-jsx/kit`

The kit is pure JSX composition over primitives and hooks. Use core when behavior needs a wire field or renderer support; use kit for recurring product chrome and controls.

- `TabBar` — stacked, pill, or icon-only tab bars, with optional trailing round action.
- `Segmented` — equal-width text capsule segments.
- `Heatmap` — square contribution cells from numeric values; pass integer levels with `max={levels - 1}` for pre-bucketed data.
- `Carousel` — page-sized snapping `HScroll` with peeking neighbors.
- `Sparkline` — compact axisless line chart.
- `Toast` — timed centered pill; render conditionally and keyed (often in `Screen foot` or a front layer) so each show remounts.
- `Stepper` — clamped − value + control. For native [settings rows](NATIVE_UX.md#settings-rows-and-quantities), import the system `Stepper` from `match-jsx/components`.
- `IconButton` — circular icon button.
- `SectionHead` — section title with optional trailing action.

Every kit component exposes color overrides and defaults to `kitColors` (`ink`, `muted`, `surface`, `active`, `border`, `accent`).

## `match-jsx/markdown`

`packages/markdown` draws Markdown with native text, tables and code. `<Markdown source={text} streaming={busy} />` is
all a chat needs; [its README](../packages/markdown/README.md) lists the props and what it reads.

## Canvas

`<Canvas>` draws what no other primitive does: a comparison chart, a gauge, a small diagram. Use `Chart` when it
fits, and a compiled SVG (the `svg` prop) for artwork that never changes.

```tsx
const at = ([d, e]) => [d, 5 + (1 - (e - min) / (max - min)) * 122];
{canDraw('canvas') && (
  <Canvas viewBox={[miles, 132]} fit="stretch" h={132} animate a11yLabel="Your climb against the route">
    <Canvas.Path points={planned.map(at)} stroke="ink@0.42" strokeWidth={1.5} dash={[4, 3]} />
    <Canvas.Path id="me" points={walked.map(at)} stroke="green" strokeWidth={2.5} cap="round" drawIn />
    <Canvas.At x={miles} y={0} anchor="top-end"><Text n={high} style="caption" /></Canvas.At>
  </Canvas>
)}
```

- **Shapes:** `Canvas.Path` (`points`, or `d` with any SVG path data), `Line`, `Rect`, `Circle`, `Arc` (degrees,
  clockwise from 12 o'clock), and `Group` (`x`, `y`, `rotate`, `scale`, `origin`, `opacity`, `clip`). They may come
  from components, `map` and fragments. Later shapes cover earlier ones, and the canvas clips to its box.
- **Size:** coordinates are in `viewBox` units. `fit="contain"` scales everything like a picture; `fit="stretch"` fills the
  box both ways and keeps strokes, dashes, circle radii and corners in points. Without `h` the canvas takes the view box's shape.
- **Paint:** a hex or `rgba()` colour, a tone (`ink`, `green`, `accent`), either with an alpha (`green@0.4`),
  `{ light, dark }`, or a gradient: `{ linear: [x1, y1, x2, y2], stops: [[0, 'green@0.4'], [1, 'green@0']] }`, `{ radial: [cx, cy, r], stops }`.
- **Words and icons:** `Canvas.At` puts any node at a point, so text keeps its font, translation and text size. It sits
  above the drawing, and a group moves its point but doesn't turn, fade or clip it.
- **Motion:** with `animate` the phone moves from the last drawing to the new one. Shapes are matched by `id`, else by place;
  numbers move when the shape has as many points as before, otherwise it jumps. `trim={[0, 0.4]}` draws part of a stroke,
  `drawIn` draws it in the first time. Reduced motion shows the end at once.
- **Limits:** 2000 shapes, 40000 numbers, 64 gradients, 16 groups deep, 200 placed nodes. Over one, or with a path that doesn't
  parse, the phones draw nothing and `match lint-wire` says so. A shape with a number that isn't one is left out. A group's
  `opacity` fades each shape on its own, so shapes that overlap show through each other.
- **Older engines** draw nothing and take no space: gate on `canDraw('canvas')` or `requires.ui`. Home screen
  widgets don't draw it. `match ux-audit` warns about a canvas without `a11yLabel` or `a11yHidden`.

What a drawing means is defined by `packages/dev/web/canvas.js`; the web, `MUCanvasCore.swift` and `MatchCanvas.kt` must all
pass `packages/jsx/test/canvas.vectors.json`. Example: `packages/jsx/test/fixtures/elevation.tsx`.
