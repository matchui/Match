# Match JSX: what we took from Loom (2026-12-06)

[TelegramMessenger/Loom](https://github.com/TelegramMessenger/Loom) is a SwiftUI-like declarative UI
language. Several of its rules map directly onto Match JSX. This change applies them to the runtime
(`match-jsx/runtime/`) and the screens. Status: uncommitted in the main checkout.

## Two bugs fixed

| Bug | Loom rule | Fix |
|---|---|---|
| Hook state lived in **one positional array per session**, so pages shared slots. Help: First Aid filter "urgent" → back → Escape made `choice = 'call_first'`, and **Escape guide** sent `start_escape {choice: "call_first"}`. | State is named, never positional. | Hooks belong to one **component instance**: path = parent path + component + `key`/occurrence. A component that isn't rendered loses its state (React semantics). `stateJson()` is `{"scopes": {path: [...]}}`. |
| Inline `onTap` ids came from a global counter (`__jsx_tap_N`). `tap()` re-renders after a facts change, so a new node earlier in the tree would route a tap to another button. | Everything a tap touches has an `.id`. | Inline taps are `@<nodeId>` (or `@<scope>#n` without an id; duplicates get `#2`). An explicit `action=` still wins and stays host-addressable. |

Proof (`match-jsx/test/help.test.mjs`, "First Aid filter state never leaks into Escape…"):
the old bundle emits `{"c":"start_escape","choice":"call_first"}`, the new one `"choice":"retrace"`.

## More expressive JSX

**Strings are catalog keys, typed.** `build.mjs` (or `--types` on its own) generates the gitignored
`match-jsx/generated/catalog.d.ts` from `Shared/i18n/catalog.json`. It records every key and its
placeholder types: `%@` takes a string, a `num()`, `{k}` or `{text}`, and **never a bare number**
(that crashes iOS `String(format:)`). `%d` takes a number.
- A bare string in a text prop (`label`, `title`, `body`, …) is now a key; the hiker's own data uses `lit()`.
  Before, `<Stat label>` treated strings as keys but `<Button label>` treated them as literals.
- `t(key, ...args)` returns typed text with no style; the receiving prop sets the style.

```tsx
// before
<Text text={keyText('explore.rating_star', 'detail', [{ n: [NUM_KIND.num, rating, 1, UNIT.none] }], { tone: 'amber' })} />
// after
<Text k="explore.rating_star" args={[num(rating, 1)]} style="detail" tone="amber" />
```

**Taps are closures.** Before: `action="explore_open_trail" arg={r.id}` plus a 90-line `onAction` switch
that checked the argument again. After:

```tsx
<Card id={r.id} onTap={() => emitCommand('open_trail', { id: r.id })}>
```

The closure already holds the id, so the host cannot send a forged argument and the second check is gone.
`explore_list` no longer has an `onAction`. Help keeps `help_open`, `help_back` and `help_dial`
as `useAction`, because hosts and the bench tap them by name.

**Typed decoders** (`match-jsx/decode`, the counterpart of Loom's `type` + `jsonDecode`). They replace the
hand-written `parseRows`, `parsePlaces`, `parseEvents`, `parseRecents` and `parseFeaturedCards` functions:

```ts
const TrailRowWire = rec({ id: req(str), name: str, distanceMi: num, ratingCount: count, private: bool, … });
parseConfig: configs({ rows: list(TrailRowWire), recents: list(…), … }),
```

They behave like the old parsers: a list of `null` gives `[]`, anything that isn't an array is refused,
a row whose required field is missing is skipped, and any other bad row refuses the whole value.
Also available: `str.opt`, `num.opt`, `oneOf`, `listOf`, `.map()`, `Infer<>`.

**Smaller changes**
- A `key` becomes the wire `id` when a node has none (Loom: "key every loop").
- `num(value, decimals, unit)` replaces raw `[NUM_KIND.num, v, d, UNIT.x]` tuples.
- `cond && <X/>` replaces `cond ? <X/> : null` where `cond` is a boolean.
- `key={topicId}` on `FirstAidTopicPage`, so checked steps don't carry over between topics.

Size: `explore_list/index.tsx` went from 1043 to 817 lines. The help files stay about the same length
(1299 → 1296) but now use the new forms.

## Behaviour changes to know
- Leaving a Help page and coming back resets that page's local state (for example the First Aid filter).
- Wire tap ids changed format (`__jsx_tap_N` → `@id`). Hosts pass them through unchanged; no native change.

## Verification
- Passed: `tsc --noEmit`, `node match-jsx/build.mjs` and `--check` (6 bundles),
  `node --test match-jsx/test/*.test.mjs` (21/21), and
  `cargo test -p match-js --test events_and_explore_bundles` (2/2).
- Wire before/after for every bundle and fixture case (`/tmp/jsx-wire/{snap,compare}.mjs`, `before/`, `after/`,
  `compare-report.txt`), with tap ids normalised: no other differences in community_section,
  events_list, explore_list, settings or trail_detail apart from added ids taken from `key`.
  Help differs in two places:
  1. The correct Escape option now shows selected (`tone: "green"`). This is the leak fix.
  2. The `escape_options` fixture taps `help_start_escape`. That name no longer exists, so the tap is refused.

## Follow-up completed (2026-12-06)
- **Zero Rust fallbacks for JSX screens**: Converted `events_list`, `explore_list`, `trail_detail`, and `community_section` to `match_jsx_screen!` (schema-only contracts, matching `help` and `settings`), deleting ~2.3k lines of duplicated Rust fallback UI/session code.
- **Closed all open Loom items**:
  - Updated `Tests/match-fixtures/help.json` from `help_select_escape` / `help_start_escape` to `@escape_shortcut` / `@escape_guide`.
  - Migrated `events_list/index.tsx` from hand-written `parseEvents` to `match-jsx/decode`.
  - Updated `docs/MATCH_JSX_ARCHITECTURE.md` to reflect the Loom runtime, 2-tier JSX-only delivery, and expressive Liquid Glass primitives.
  - Verified full `cargo test -p nav-core -p match-js`, `node --test match-jsx/test/*.test.mjs`, `node tools/match-ui/build.mjs check`, `node scripts/lint/repo-rules.mjs`, iOS Bazel build, and Android Kotlin compile.
- **Shared Expressive & Native Liquid Glass Primitives** (Rust Match UI + Match JSX + SwiftUI + Compose):
  - Added `surface` (`default`, `glass`, `glass-tint`, `elevated`, `inset`, `solid`, `soft`), `valign` (`top`, `center`, `bottom`), `ButtonStyle` (`glass`, `glass-prominent`) + `trailingIcon`, `Tabs` (`scroll`, `glass`), `Row` `valign` / `pad` / negative `gap`, `Card` `pad` / `gap`, `Box` `fill`, and vertical `Divider`.
  - Wired native iOS 26 `.otGlassEffect` / `OTGlassEffectContainer` (iOS 18 `.ultraThinMaterial` fallback) in `MatchViews.swift` and Compose parity in `MatchRenderer.kt`.
  - Added ergonomic kit helpers in both `rust/nav-core/src/ui.rs` (`glass_card`, `inset_box`, `vdivider`, `aligned_row`, `solid_chip`, `glass_chip`, `scroll_tabs`, `glass_tabs`) and `match-jsx/runtime/components.ts` (`GlassCard`, `GlassPill`, `AvatarStack`, `SplitMetrics`, `Badge`).

## Remaining optional cleanups
- Migrate `settings/types.ts` and `trail_detail/index.tsx` hand-written `JSON.parse` config decoders to `match-jsx/decode` (same pattern as `explore_list` and `events_list`).
- Convert additional suitable Rust Match UI screens (`create_hub`, `profile`, `hike_rewards`, `trail_preview`, `event_participants`, `event_onboarding`) to JSX-only bundles when ready.
