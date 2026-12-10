# Adopting Match in an App

This guide explains how an app should structure its codebase to adopt **Match**, and how to link against the `Match` monorepo during active co-development vs. pinned releases.

---

## 1. Clear Ownership Boundary

Keep **framework code** in `Match` and **app code** in your app repository:

| Lives in `Match` (framework) | Lives in your App repo (app-owned) |
|---|---|
| JSX runtime, primitives, decoders (`packages/jsx/runtime`) | `match.config.json` (single config declaring all app paths) |
| JSX compiler (`packages/jsx/build.mjs`) | App screens & tests (`match-screens/screens/<id>/`, `match-screens/test/`) |
| Schema-to-Swift/Kotlin codegen (`packages/codegen`) | App wire schema (`Shared/match-ui-schema.json`) |
| Dev loop, studio, parity diff (`packages/dev`) | Prebuilt bundles (`Shared/match-bundles/*.js` + `manifest.json`) |
| QuickJS-ng Rust engine (`crates/match-js`) | Fixtures & golden vectors (`Tests/match-fixtures/`, `Tests/match-ui-vectors/`) |
| OTA bundle server helper (`packages/server`) | i18n catalog & baseline (`Shared/i18n/catalog.json`, `match-baseline.json`) |
| — | Native renderers, theme tokens, host views, native slots (the UIKit engine on iOS, the Views engine on Android; see ADOPTION_GUIDE.md section 4) |

---

## 2. Recommended App Directory Layout

```
MyApp/
├── match -> ../Match                  # Active dev symlink (or submodule / vendor/match)
├── match.config.json                  # App paths for all Match tools
├── match-screens/                     # App-owned Match JSX screens
│   ├── tsconfig.json                  # Extends ../match/packages/jsx/tsconfig.base.json
│   ├── generated/catalog.d.ts         # Auto-generated from Shared/i18n/catalog.json
│   ├── screens/
│   │   ├── help/index.tsx
│   │   └── settings/index.tsx
│   └── test/
│       └── *.test.mjs
├── Shared/
│   ├── match-ui-schema.json           # App's wire schema (nodes, enums, screens)
│   ├── match-bundles/                 # Compiled ES2019 bundles + manifest.json (bundled + OTA)
│   └── i18n/
│       ├── catalog.json
│       ├── locales.json
│       └── match-baseline.json
├── Tests/
│   ├── match-fixtures/                # Host input fixtures per screen
│   └── match-ui-vectors/              # Blessed wire JSON vectors per screen
├── ios/ (or App/)
│   └── MatchUI/                       # SwiftUI renderer, MatchHostView, MatchJSXCore, MatchBundleStore
├── android/
│   ├── match-schema/                  # Generated MatchSchema.kt module
│   └── app/.../ui/match/              # MatchViewsBridge (the stock views engine's theme), MatchScreenHost, MatchJSXCore
└── server/                            # Serves Shared/match-bundles/ via @matchui/server
```

---

## 3. `match.config.json`

Every Match tool discovers `match.config.json` by checking `MATCH_APP_ROOT` or walking upward from `process.cwd()`. Because discovery uses `cwd` rather than `import.meta.url`, every tool works identically whether `match/` is a symlink to a sibling checkout, a git submodule, or an installed package.

See [templates/app/match.config.json](../templates/app/match.config.json) for a starter file.

---

## 4. Linking Strategies (Active Dev → Production)

### Option A: Sibling Symlink (Recommended during active co-development)

When you are actively developing Match alongside a primary app (such as OnlyTrails):

```sh
# Sibling layout:
#   ~/GitHub/Match
#   ~/GitHub/onlyTrails
cd ~/GitHub/onlyTrails
ln -s ../Match match
```

**Why this works well:**
- Zero publish/install friction — edits in `../Match` take effect immediately in the app.
- Node ESM scripts resolve `match.config.json` from the app's `cwd`.
- TypeScript resolves `match-jsx/*` via `match-screens/tsconfig.json` path mappings (`../match/packages/jsx/runtime/*`).
- Bazel follows `//match/packages/codegen:...` cleanly when `Match` has no conflicting root `MODULE.bazel`.
- Gradle reads `repo.file("match/packages/codegen/build.mjs")` cleanly.

**CI / Cloud deploys note:**
- If your server deploys standalone (e.g. `git push cloudhost`), keep server runtime code self-contained or vendor `@matchui/server` rather than requiring `../Match` at deploy time.
- In CI environments (Xcode Cloud, GitHub Actions, remote builders), either check out `matchui/Match` as a sibling directory (`git clone https://github.com/matchui/Match.git ../Match`) in your clone hook, or switch to Option B.

### Option B: Git Submodule (Pinned commits for CI & teams)

```sh
git submodule add https://github.com/matchui/Match.git match
```

Every path (`match/packages/...`, `match/bin/match.mjs`, `//match/packages/codegen:...`) stays 100% identical to Option A! Switching from symlink to submodule requires zero config changes.

### Option C: Published Packages (Future external adopters)

Once APIs stabilize:
- JS/TS tooling: `@matchui/jsx`, `@matchui/codegen`, `@matchui/dev`, `@matchui/server` on npm.
- Rust QuickJS engine: `match-js` crate on crates.io or git dependency.
- Native renderers: decoupled `MatchUI` SwiftPM package + `com.matchui:match-compose` Maven artifact accepting a host theme & i18n adapter.

---

## 5. TypeScript Setup in an Adopting App

`match-screens/tsconfig.json`:

```json
{
  "extends": "../match/packages/jsx/tsconfig.base.json",
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "match-jsx": ["../match/packages/jsx/runtime/index.ts"],
      "match-jsx/jsx-runtime": ["../match/packages/jsx/runtime/jsx-runtime.ts"],
      "match-jsx/components": ["../match/packages/jsx/runtime/components.ts"],
      "match-jsx/format": ["../match/packages/jsx/runtime/format.ts"],
      "match-jsx/types": ["../match/packages/jsx/runtime/types.ts"],
      "match-jsx/decode": ["../match/packages/jsx/runtime/decode.ts"],
      "match-jsx/catalog": ["./generated/catalog.d.ts"]
    }
  },
  "include": [
    "../match/packages/jsx/runtime/**/*.ts",
    "generated/**/*.d.ts",
    "screens/**/*.ts",
    "screens/**/*.tsx"
  ]
}
```

---

## 6. Daily Commands (Run from App Root)

```sh
# Compile all JSX screens -> Shared/match-bundles/*.js + manifest.json + catalog.d.ts
node match/bin/match.mjs jsx
node match/bin/match.mjs jsx --check

# Typecheck screens
npx tsc -p match-screens/tsconfig.json --noEmit

# Regenerate Swift/Kotlin types from Shared/match-ui-schema.json
node match/bin/match.mjs codegen
node match/bin/match.mjs codegen check

# Fast visual/layout/i18n/icon audit (zero native builds)
node match/bin/match.mjs dev fast --all --matrix

# Dump / verify JSX golden vectors
node match/bin/match.mjs dump --all --check
node match/bin/match.mjs dump --all --write
```

---

## 7. Live Reload, Feedback and OTA on Real Devices

Run the dev server (`startDevServer` from `packages/dev/dev-server.mjs`, wrapped by a small app script) in the
background while you work. DEBUG builds reload each saved screen within a second, and shake-to-feedback reports
land in `.match-dev/feedback/` and print `[feedback] NEW …` in its output, which is the signal to watch. Release
builds get the same screens over the air through `MatchBundleStore`, with `MatchPatchStore` as a hotfix tier.
Setup, the endpoints and the feedback loop: [DEV_SERVER.md](DEV_SERVER.md).
