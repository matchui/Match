# Match UI Adoption Guide — Native Chrome vs Match JSX

Match is **not** a mini-browser or a replacement for OS navigation chrome. Its strength is rendering **OTA-updatable, cross-platform screen content** inside **100% genuine native OS shells**.

---

## 1. The Golden Division: Native Shell vs Match JSX

| Layer | Own This Here | Never Re-implement in JSX |
|---|---|---|
| **Native Shell (SwiftUI / Jetpack Compose)** | `TabView` / `NavigationBar`, `NavigationStack`, system toolbars, Liquid Glass chrome, OS sheets/alerts presentation, maps, camera/AR, sensors, haptics, auth/keychain. | **Never fake a bottom tab bar or navigation bar in JSX.** On iOS 26, native `TabView` automatically provides the real floating Liquid Glass capsule, lens refraction, rubber-banding, and system haptics. |
| **Match JSX (12 Orthogonal Primitives)** | Screen body content inside each tab/route, cards, forms, lists, charts (`bar`/`ring`/`line`/`area`), toggles, interactive state, confirmation `Sheet`/`Dialog` payloads, OTA copy & layout updates. | Keep screens decoupled from OS chrome; emit declarative commands (`open_detail`, `send_transfer`) for navigation or I/O. |
| **Native Slots (`<Slot />`)** | Specialized embedded widgets inside a Match screen (mini-map, camera preview, live waveform) where Match still owns the surrounding layout. | Do not push 60–120 Hz gesture/render loops over JSON. |

---

## 2. Using Native Liquid Glass Correctly

Never fake glassmorphism with opaque dark-gray fills (`bg="#262C27"`) when you want iOS 26 Liquid Glass:
- Set **`surface="glass"`** (or **`surface="glass-tint"`** with `tone`/`bg` tint) on `Stack`, `Row`, or `Button`.
- On **iOS 26+**, the native renderer maps this directly to `.glassEffect(.regular.interactive(), in: shape)` (real optical refraction, specular rim, and touch lensing).
- On **iOS < 26**, it gracefully falls back to `.ultraThinMaterial`.
- On **Android / Web**, it maps to translucent frosted surface chrome.

```tsx
// Good: real iOS 26 Liquid Glass pill button
<Button surface="glass" radius={999} h={40} padX={14} onTap={onMore}>
  <Row gap={6} valign="center">
    <Text v="Do more" size={14} fontWeight="semibold" color="#FFFFFF" />
    <Icon icon="plus" size={15} color="#9FE870" />
  </Row>
</Button>
```

---

## 3. Framework (`match/`) vs App-Level Extensions

- **Framework (`match/`)**: Owns only the 12 orthogonal wire primitives (`stack`, `row`, `text`, `button`, `input`, `toggle`, `image`, `list`, `sheet`, `dialog`, `chart`, `slot`), hooks/taps runtime, synthesized `Codable` / `@Serializable` codegen, and generic renderers.
- **App Layer (`apps/<app>/`)**:
  - **Native Shell (`~15–25 LOC`)**: Declares the native `TabView` / `NavigationStack` and mounts `MatchAppHost(bundleName: ...)` inside each tab.
  - **App Design Kit (`src/kit.tsx`)**: Composes brand-specific components (`CurrencyRow`, `ActionTile`, `BrandCircle`) purely in TypeScript/JSX out of the 12 primitives — zero changes to the framework.
  - **Custom Brand Themes**: Dark-only or custom-palette apps opt out of adaptive-light-mode hex linting via `// @match-custom-theme`.

```swift
// Example: Native iOS 26 Liquid Glass TabView hosting Match JSX screens
TabView {
    Tab("Home", systemImage: "house") {
        MatchAppHost(bundleName: "wise")
    }
    Tab("Cards", systemImage: "creditcard") {
        MatchAppHost(bundleName: "wise_cards")
    }
}
```
