# Match UI Architecture — Why, When, What, and How

Match is OnlyTrails' cross-platform logic + UI architecture: **one `#![no_std]` / `#![forbid(unsafe_code)]` Rust core (`rust/nav-core`)** owns the state machine, invariants, and screen tree, while iOS (SwiftUI) and Android (Jetpack Compose) each keep one generic renderer (`MatchViews.swift`, `MatchRenderer.kt`), a thin facts adapter, a command dispatcher, and native I/O.

---

## 1. Why We Designed Match This Way

1. **One place for business rules and safety invariants.**
   Duplicated Swift + Kotlin state machines drift silently. Trail Radio had platform-specific bugs (Android dismiss cascade, iOS expired login treated as "Not sent"); Help had divergent emergency-number lookup priority and dropped `call_first` flags; Event Onboarding had divergent Skip behavior; Settings had duplicate voice toggles. Moving the state machine + screen projection into Rust makes those bugs structurally impossible to reintroduce on one platform alone.
2. **Zero prose, zero pixels in the wire contract.**
   The Rust core emits catalog keys (`help.call_local`), rounded `Num` values (`[kind, value, decimals, unit]`), semantic icon names (`"phone"`), and semantic tones (`"amber"`). It never emits translated prose or hardcoded pixel coordinates. Each native renderer applies platform typography, Dynamic Type / font scaling, RTL, VoiceOver / TalkBack, and adaptive wrapping (`row fit:"stack"`, `row fit:"wrap"`, `grid cols`).
3. **One schema, compile-time checked on both platforms.**
   `rust/nav-core/src/schema.rs` -> `Shared/match-ui-schema.json` -> `tools/match-ui/build.mjs` generates `MatchSchema.swift` and `MatchSchema.kt`. Adding an icon, action, fact, or command in Rust causes an exhaustive compile error in Swift and Kotlin until both platforms handle it.
4. **Pure state machines (`events in -> commands out`).**
   The core performs **zero I/O** and owns **no clock**. Network calls, GPS, audio, torch, notifications, file persistence, and OS pickers are emitted as declarative commands (`dial`, `send_sms`, `http_create`, `schedule_reminder`, `start_download`). That makes every flow 100% deterministic and unit-testable in milliseconds in `cargo test`.
5. **Native slots where native shines.**
   Rather than bloating Match with custom canvas/map/camera primitives, a screen embeds `Node::Native` (`"t":"slot"`) for specialized native views (`race_dial`, `trail_map_card`, `invite_poster`, `compass_dial`, `cell_bars`, `offline_storage_bar`, `elevation`, `speed`, `photos`, `talk`, `waveform:<id>`).

---

## 2. Benchmarks (Release, Single-Thread, Apple Silicon)

Measured via `cargo test --manifest-path rust/Cargo.toml --package nav-core --release --test match_bench -- --nocapture --ignored`:

| Operation | p50 (µs) | p95 (µs) | p99 (µs) | Wire JSON (bytes) |
|---|---:|---:|---:|---:|
| `cockpit: update + screen` | **8.1 µs** | 18.9 µs | 36.4 µs | 3,434 B |
| `cockpit: trip_screen` | **4.2 µs** | 4.9 µs | 18.6 µs | 2,151 B |
| `help: emergency lookup (TH poly)` | **0.7 µs** | 1.6 µs | 1.7 µs | — |
| `help: plus_code(10)` | **<0.1 µs** | 0.1 µs | 0.1 µs | 11 B |
| `help: update + hub screen` | **9.5 µs** | 23.0 µs | 47.5 µs | 3,772 B |
| `help: first_aid_topic screen` | **3.0 µs** | 3.1 µs | 3.2 µs | 1,196 B |
| `settings: update + main screen` | **15.5 µs** | 37.9 µs | 113.6 µs | 6,979 B |
| `settings: offline screen` | **8.4 µs** | 20.0 µs | 45.5 µs | 3,325 B |
| `backby: fix event + state_json` | **0.8 µs** | 0.9 µs | 1.0 µs | 148 B |
| `backby: setup screen` | **1.2 µs** | 1.5 µs | 2.1 µs | 720 B |
| `race: update + countdown screen` | **2.8 µs** | 3.5 µs | 3.7 µs | 712 B |
| `race: share_off screen` | **1.5 µs** | 1.8 µs | 2.0 µs | 892 B |
| `event_onboarding: update + screen` | **2.2 µs** | 2.9 µs | 9.2 µs | 650 B |

### What These Numbers Mean for the Budget
- **Rust core cost is negligible (< 16 µs p50)** — under **0.1%** of a 16.6 ms (60 Hz) frame budget.
- **The real cost is on the host side** (JSON encode/decode + SwiftUI/Compose diffing). Therefore:
  - **1 Hz / event-driven screens** (Cockpit, Radio, Help, Settings, Back-By, Race Countdown, Event Onboarding) are **well within budget** over JSON FFI/JNI, as long as hosts avoid defeating their `lastFacts` / `remember(factsJson)` caches on 60 Hz animations or raw sensor ticks.
  - **60 Hz / 120 Hz render loops** (AR skyline projection, camera HUD, map gestures, waveform drawing) **must NOT go over JSON Match UI**. They belong in zero-alloc binary Rust FFI (`peak-core` at ~12 µs / 0 allocs per frame) or native GPU/canvas views.

---

## 3. Drawing the Border: What Goes Where

| Layer | Use When | Examples in OnlyTrails |
|---|---|---|
| **Match UI (`nav-core` JSON tree)** | Stateful sheets, hubs, lists, cards, toggles, multi-step flows, safety/privacy invariants, or copy-heavy UIs shared by iOS & Android at **event-driven to 1 Hz** cadence. | Nav Cockpit & Trip Status, Trail Radio, Help / Safety Hub, Settings / Privacy / Offline Summary, Back-By Check-In, Race Countdown & Share-Off, Event Onboarding. |
| **Binary Rust Core (`nav-core` / `peak-core` C ABI)** | High-frequency math, geometry, or zero-alloc per-frame compute (**10–120 Hz**) where JSON allocation is unacceptable. | `RouteProgressEngine`, `Checkpoints`, `Duty`, `Stitch`, `peak-core` skyline caster / auto-match / DEM projection. |
| **Native Slot inside Match UI (`Node::Native`)** | A Match screen needs 1–2 specialized visual widgets (map preview, custom ring, chart, text-input form, poster image) while Match still owns the flow and surrounding layout. | `elevation`, `speed`, `photos`, `talk`, `waveform:<id>`, `race_dial`, `invite_poster`, `trail_map_card`, `compass_dial`, `cell_bars`, `offline_storage_bar`, `backby_time`, `backby_contacts`. |
| **Pure Native (SwiftUI / Compose / Web)** | Interactive canvases, camera/AR, rich gesture physics, OS-specific hardware tools, circular Watch/Wear UIs, or desktop-density Web pages. | MapLibre map view, In-App Camera, Flash SOS strobe + torch PWM, Whistle audio synth, Route Planner canvas, Stamp/Share image compositor, Watch/Wear UI, Web planner & WebGL recaps. |

### Quick "Should This Be Match UI?" Checklist
Migrate a feature to Match UI when **at least 3** are true:
1. It exists on **both iOS and Android** with > ~300 LOC of duplicated UI/state logic.
2. It enforces a **product or safety invariant** (privacy defaults, emergency call-first rules, offline queue/retry, countdown geofence, non-removable pending data).
3. Its update rate is **event-driven or ≤ 1 Hz** (not 60 Hz animation/gesture tracking).
4. ≥ 75% of its surface fits existing Match primitives (`col`, `row`, `grid`, `card`, `stat`, `button`, `switch`, `choice`, `menu`, `bar`, `avatar`) plus at most 1–2 native `slot`s.

Do **not** migrate if it's a tiny pure-math helper (<100 LOC, where FFI shims double LOC) or a custom interactive canvas.

---

## 4. How to Add or Extend a Match UI Feature

1. **Core module (`rust/nav-core/src/<feature>.rs`)**:
   - Define `FACTS`, `TAPS`, `COMMANDS` (and `EVENTS`/`PARTS`/`SLOTS` if needed) using `schema.rs` tables.
   - Keep all logic `#![no_std]` and zero-I/O; return `Screen` using catalog keys verified against `Shared/i18n/catalog.json`.
   - Register actions in `ui.rs::known_action()` and export tables in `schema.rs::json()`.
2. **Generic session registration (`rust/nav-core/src/match_session.rs`)**:
   - Add the screen id to `SCREEN_IDS`, construct the core in `MatchSession::new`, and implement `MatchScreenCore` for the feature session. No per-feature FFI or JNI bindings are needed.
3. **Codegen & Prebuilts**:
   - `NAV_MATCH_SCHEMA_WRITE=1 cargo test --manifest-path rust/Cargo.toml --package nav-core --test match_schema` (the schema now also emits the typed `<Feature>Spec` types)
   - `node tools/match-ui/build.mjs`
   - `scripts/build-navcore.sh`
4. **Thin Native Hosts (iOS & Android)**:
   - Host the screen with `MatchHostView(<Feature>Spec.self, …)` or `MatchView(<Feature>Spec, …)`; the host owns the generic `MatchCore`.
   - Feed facts (memoized / quantized so 60 Hz animations don't re-serialize), map `slot`s to native views, and execute drained typed commands.
5. **Verification Gates**:
   - `cargo test --manifest-path rust/Cargo.toml --workspace`
   - `node tools/match-ui/build.mjs check`
   - `node scripts/lint/repo-rules.mjs`
   - `scripts/build-ios-bazel.sh` and `cd android && ./gradlew :app:compileDebugKotlin :app:testDebugUnitTest`

---

## 5. Fast loop & batch native verification

Create, iterate, and audit Match screens in batch with **zero native compiles** using the calibrated shared web render engine, then verify native SwiftUI + Compose in one batch pass only after the dev UI passes:

```sh
node tools/match-dev/match-dev.mjs batch-new <id1> <id2>              # scaffold self-registering cores + fixtures in batch
node tools/match-dev/match-dev.mjs fast <ids|--all|--json p> --matrix # headless batch render + i18n/icon/overflow audit (~0.2s/screen)
node tools/match-dev/match-dev.mjs verify <ids|--all>                 # gate on fast, then batch-render SwiftUI + Compose + parity diff
node tools/match-dev/match-dev.mjs web                                # live studio: real core (wasm) + web + optional native lanes
node tools/match-dev/match-dev.mjs shot help --locale th --dark       # PNGs from SwiftUI + Compose, ~1–2 s
```

Each lane compiles only what it draws: `rust/match-dev` (nav-core alone, own
workspace and target dir), the iOS renderer files alone as a hidden Mac
Catalyst app, the Compose renderer files alone on Compose Desktop. The
how-to, including what each lane cannot show, is the `match-ui` skill
(`.claude/skills/match-ui/SKILL.md`).
