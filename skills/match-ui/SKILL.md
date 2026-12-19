---
name: match-ui
description: Write, test and iterate on a Match screen (a Match JSX bundle drawn natively by the iOS UIKit engine and the Android views engine), check iOS/Android/web parity, and drive real devices with live reload and shake feedback. Use when adding or changing a Match screen, moving a twin iOS/Android feature to Match, previewing a screen on the real renderers, checking parity, or iterating on a phone without rebuilding.
---

# Match screens: write, test, iterate fast

A Match screen is a JSX bundle that turns facts into a screen tree (the wire). Each platform has one generic renderer that draws it:
- **iOS**: the MatchUIKit engine.
- **Android**: the stock views engine (`packages/android/.../match/views`), the counterpart of MatchUIKit.
- **Web**: `packages/dev/web/renderer.js`, used by the fast loop and Match Canvas.

The app only feeds facts in and performs the commands that come out (share, clipboard, network, OS pickers).

**Read the app's notes first:** `docs/MATCH_APP.md` in the adopting app. It lists where the screens, fixtures, core rules and hosts live, the app's build and lane rules, and its lints. Paths below come from `match.config.json`.

## The fastest path: no native builds, a human in the loop

A native app build takes minutes. A Match screen needs none of them while you build it. Work in this order:

1. **Write the view in JSX, against fixtures.**
   - A Match view is a JSX bundle plus fixture cases. Write the cases first, one per state a person can be in, then the screen.
   - `fast` renders every case in about 0.2 s per screen, and `dump --check` proves the vectors.
   - There is no app, simulator or emulator in this loop.
2. **Look at it in Match Canvas.** [`matchui/MatchCanvas`](https://github.com/matchui/MatchCanvas) is the workspace for the whole loop.
   - Start it once with `node src/server.mjs --project <app> --port 4190` in the sibling checkout. Open `http://localhost:4190` for yourself, and give the person the link.
   - It shows every screen and every fixture case on web, iOS and Android side by side, and in every variant: languages, dark, large text, narrow.
   - It redraws on save, and its error audit flags any case that fails to render.
   - The native panes come from resident render hosts that compile only the renderer (seconds), never the app.
   - A whole-app parity pass is one page, not 60 builds.
3. **Preview on the person's phone with live reload.**
   - Once one DEBUG build is installed, every save reaches the phone in about a second with no rebuild or reinstall (see "Live reload and feedback" below).
   - This is the best way to feel a screen with real data, real fonts and real gestures. Use it instead of reinstalling.
4. **Ask the person for feedback from the phone, and act on it directly.**
   - While they preview, say so explicitly: *"Shake the phone on anything that looks wrong: mark it on the screenshot, type or say what you want, and it comes straight to me."*
   - Shake reports reach you through the dev server, with the screen, the part, the facts on screen, their markup and their voice. No copying screenshots into chat.
   - Watch for them while you work, fix each one, and the fix reloads on their phone for the next look.
5. **Build natively once, at the end,** and only for what only a build checks: Swift or Kotlin, build config, a new screen id, the schema or generated types.

## The loop: seconds, with zero native compiles until the batch is done

| Stage | Command (from the app root) |
|---|---|
| Scaffold screens | `node match/packages/dev/match-dev.mjs batch-new <id…> [--spec f.json]` |
| Render and audit, no native build | `node match/packages/dev/match-dev.mjs fast <ids\|--all> [--matrix --platform both]` |
| Vectors now vs the golden | `node match/packages/dev/match-dev.mjs dump <screen> [--case x] [--check]` (exit 3 means they differ) |
| Bless goldens (deliberate) | `node match/packages/dev/jsx-dump.mjs <ids\|--all> --write` |
| Native PNGs, one screen | `node match/packages/dev/match-dev.mjs shot <screen> [--case a,b --locale th --dark --big --width 320 --ios\|--android]` |
| Native parity, whole batch | `node match/packages/dev/match-dev.mjs verify <ids\|--all>` (gated on `fast`) |
| Contact sheets before hand-back | `node match/packages/dev/match-dev.mjs review <screen>` |
| Icon tables in sync | `node match/packages/dev/match-dev.mjs check-icons` |

What each stage does:
- **`fast`** checks layout, i18n, icons and overflow:
  - text: `⟦missing⟧` keys, a raw `%@` or `%d`
  - missing icons
  - horizontal overflow

  It writes `.match-dev/out/fast/index.html`. Every new screen gets `--matrix`, which renders en, de (long), th (non-Latin), `--dark`, `--big` and `--width 320`.
  - With `--matrix` each PNG is named `<screen>-<case>-<variant>.png`. The bare `<screen>-<case>.png` is left over from an earlier plain run, so it can show the old design.
  - Before chasing a FAIL, render the committed screen the same way (copy the file aside, `git show HEAD:<file>` over it, `fast`, copy it back). A failure that is there too was not caused by your change.
  - Edit a screen file in its own style. Running a formatter over a file that never followed it turns a ten-line change into a whole-file diff.
- **`verify` / `shot`** use resident native hosts, not a simulator:
  - The iOS lane compiles the app's real MatchUIKit engine (`Packages/MatchUIKit`) and its SwiftUI bridge into a hidden Mac Catalyst app. It uses the iPad idiom, avatars draw their initials and slots draw their name.
  - The iOS lane's declarations lifted from app files are listed in `extracted()` in `match-dev.mjs`. If it stops compiling after an app refactor, fix that list.
  - The Android lane of an app without `android/app/src/matchDevLane` draws the views engine alone, in its standard look (`MVTheme.material`, `MVIcons`): `packages/dev/android-views`, Java 17, no Gradle, no app build.
  - The Android lane of an app with one draws the real views engine in layoutlib (Paparazzi) through the app's own bridge: a resident `:app` unit test (`android/app/src/matchDevLane`) built only under `-DmatchDevLane`, on JDK 21 (`brew install openjdk@21`). Its first start compiles `:app`; it reports accidental clipping (`MVClipAudit`).
- **`review`**: run it only when a screen's rendered output changed. A refactor whose vectors stay byte-identical needs no render; the vectors prove it. Read every sheet and fix what's wrong.
- **Match Canvas** ([`matchui/MatchCanvas`](https://github.com/matchui/MatchCanvas), sibling checkout):
  - `node src/server.mjs --project <app> --port 4190` shows every screen and case on web, iOS and Android side by side.
  - `npm run check` fails on render errors.
  - Use it for a whole-app parity pass.

**Builds: none until the whole batch is done.** In the loop use only `dump --check`, the core's unit tests, the lints and `fast`. At the end, do one native build per platform, and only when the batch changed something only that build checks: Swift or Kotlin, build config, a new screen id, the schema or generated types.

## Live reload and feedback on a real device (no rebuild)

Once a DEBUG build is on the phone, screen changes need no more builds:

- **Start the dev server.** Run the app's wrapper around `startDevServer` (`packages/dev/dev-server.mjs`; OnlyTrails: `node scripts/match-live-reload.mjs`) in the background and keep it running.
  - On every save it rebuilds, validates and pushes the change to the phone within about a second.
  - A bundle that fails validation is never pushed. The log says why, and the phone keeps the last good bundle.
- **Connect the phone.**
  - iOS: open the printed `<scheme>://dev-live-reload?url=…` deep link on the phone (`?off=1` turns it off).
  - Android: `adb shell am start -a android.intent.action.VIEW -d "<scheme>://dev-live-reload?url=http://<mac-ip>:4590"`. On an emulator, run `adb reverse tcp:4590 tcp:4590` first and use `url=http://127.0.0.1:4590`.
  - While live reload is on, shake reports go to the dev server on both platforms, with the screen on show attached.
- **Invite feedback.** Tell the person once the phone is live: shake to send feedback on what they see. It reaches you, not a ticket queue.
- **Monitor feedback.**
  - Shake reports from that phone land in `.match-dev/feedback/<id>/`: `annotation.md` (screen, part, facts, text), `screenshot.jpg` and `voice.m4a`.
  - The server prints `[feedback] NEW <id> (<screen>:<part>): <text>`, then, for a voice note, `[feedback] TRANSCRIPT <id>: <what they said>` once `packages/dev/stt.mjs` has transcribed it on the Mac. Watch for both with a Monitor (`grep -E --line-buffered "\[feedback\]|rror"` on the server log). The transcript is usually the whole request: the typed text is often empty.
  - For each report: read `annotation.md` and the screenshot, fix the screen (it live-reloads onto the phone that sent it), then `POST /feedback/api/<id>/resolve`.
  - The board at `http://<mac-ip>:4590/feedback` shows the same reports live.
- Setup, endpoints, OTA and the patch tier: `match/docs/DEV_SERVER.md`.

## Adding a screen

1. Run `batch-new <id>`. It writes the screen (`<screens>/<id>/index.tsx`), its schema stub and `<fixtures>/<id>.json`.
   - **Text** is catalog keys (`k=` / `keyText`). The person's own data is `lit`. Every key must ship on both platforms (`"platforms": ["android","ios"]`).
   - **Units** come from `match-jsx/format` (`Num` wires), never a literal "m" or "km".
   - **Fixtures**: one case `{name, part, facts, taps}` per state a person can be in: empty, normal, error, edge values.
   - **Guards**: a tap handler returns `false` to refuse a tap (fixtures mark it `"refused"`). Controls that share one action are told apart by `arg`.
2. Iterate with `fast` (then `shot`) until all three renderers look right.
3. Codegen and goldens, deliberately: `node match/packages/codegen/regen.mjs`, then `jsx-dump <id> --write`.
4. Host:
   - The host only feeds facts and performs commands. Delete the old twin views.
   - Give the host a scroll container whenever its content can outgrow the container, as in a medium-detent sheet.

## Layout rules all three renderers share

- **`<Row fit="stack">`** stacks its children vertically when their one-line widths plus the gaps exceed the row's width. A flexible child counts as at most a quarter of the width. Don't hand-tune a breakpoint.
- **`fill`** inside a row takes a share of the *leftover* width (Compose `weight(1f)`, web `flex-grow`), never all of it.
- **`<Row fit="wrap">` never takes a `<Spacer/>`**: the native flow layout wraps at the spacer.
- **A Box places its children by its own `align`.** A child's `align` only aligns that child's content, so a badge in a corner is `<Box align="top-end">` around it (nudge it with `offsetX`/`offsetY`). Likewise a column taller than its content centres it on iOS: fill the column (a transparent box for the rest) rather than relying on `align="top"`.
- Don't repeat a sentence in an adjacent sibling, such as a caption that restates the row above it. The vector lint flags it as `dup-text`.
- **Every page of a screen needs its own way back.** A host that draws a native title bar often hides the screen's first row (the title it replaces). On a subpage that row is the back button. Mark it so the host keeps it, or move it into the bar.
- **Icons come from the app's own set where it has one.** A glyph table entry may name `asset:<Name>` (iOS image asset, drawn as a template) and a hand-drawn Compose vector on Android, instead of an SF Symbol / Material icon. People notice a stock symbol where the app has its own drawing.
- **Glass only on what can be touched, and never glass inside glass.** A status row ("Available offline") is plain text and an icon. An icon box inside a glass card gets a soft fill, not glass. A rare destructive action (remove, delete) is a small quiet icon, not a labelled red button.
- **A bar inside a glass sheet is a plain row, its buttons soft.** A GlassCard around glass buttons in a glass sheet is triple glass. Dots or chips over artwork get a small dark capsule (`bg="#00000073"`), solid white dots, never glass dots on a picture. To make a capsule hug its content on Android, wrap the `Box` in a transparent `Row` (a root node is stretched to the frame).
- **A dark screen stays dark only inside itself.** On iOS a presented view's `.preferredColorScheme(.dark)` flips the whole window; use `.localDarkScheme()` (environment + trait override on the presented controller). Android uses the pinned dark tokens locally.
- **`a11yLabel` takes a plain string only.** `a11yLabel={keyText(...)}` serialises a text object and the iOS decoder drops the WHOLE screen (a blank 64 px shot). For a tappable icon use an icon `Button` with `label=`; its `w`/`h` also cap the glyph on both platforms.
- **Reveal-on-tap**: `useState` + `useTimeout(open ? ms : null, close)` + `<Screen animate>`; a new node fades in with its `transition` (e.g. `push-trailing`). Vary the ms (`3500 + n % 2`) to restart the timer on a repeat tap.
- **A choice list in a sheet is one solid grouped card** (`Card surface="elevated" pad={0}`, dividers inset to the label): bare rows in a glass sheet show the page through. Draw a radio as a 22 pt ring `Box` (`border`, `borderWidth={2}`) with a dot when picked; the `circle-check` glyph is filled on iOS and outlined on Android. `borderWidth` (and every size) must be a whole number: iOS decodes Int, `1.5` drops the screen.
- **Lay out a poster with `Stack dir="z"` layers**, each the poster's size with its own `align` (top-end for a corner action, bottom-start for the caption). A `Spacer` inside a fixed-height column does not push on every renderer. Text over a photo or dark art gets an explicit `color`, not a tone.
- **An image's `svg` (a vector) must render on every lane.** Check a new vector on both native lanes: a renderer that does not know the node draws a placeholder or nothing at all.
- **Text sizes come from `style`, not from a component.** A Button has no font size, so a link that should read at a heading's size is a tappable `Row` holding an `Icon` and a `Text` in that style.
- **Canvas renders a screen in its own frame, not in the app's container.** Bugs in the host are invisible to Canvas, so check them on the device:
  - padding the host ignores
  - a sheet that can't scroll
  - a detent too short for the content

## Native UX (navigation, tabs, transitions, sheets)

See `match/docs/NATIVE_UX.md` for the full rules and lint checks:
- Use `MUPushTransition` (`MUPageController.swift`) for full-screen pushed UIKit pages so header and content move together with interactive leading-edge swipe-back (disable any inner SwiftUI `.swipeBack` when hosting a `NavigationStack` inside it).
- Push tab facts synchronously in shell hosts so `MUAppHostController.tabBarController(_:shouldSelect:)` returns `true` for accepted tabs; keep `MUAppModel` and `MUScreenDriver` surgical on hot-patch notifications (reboot only when that screen's bundle source changed, preserving live `factsJson` + `env`).
- On Android, push full-screen pages on `MVAppHost` (its `MVPushMotion` push/pop + predictive back) instead of opening a full-screen window or overlay; forward the activity's back-gesture progress to `MVAppHost.backStarted/backProgressed/backCancelled`.
- Use `MUPageController.wrappedInSheet(...)` for standard UIKit Match sheets.
- Prefer host-wide verbs (`MUVerbs` / `MatchVerbs`) + `MUSubject` (`MatchSubject`) for features that should ship via OTA hot push without store releases.

## Stored data, and what a bundle needs from the app

- **A screen that shows or changes stored data binds it; the host feeds nothing.** Name the records on the bundle (`data: {prefs: {from: 'settings', id: 'app'}}`), read them with `useDoc` / `useData`, write with `dataPatch` / `dataPut` / `dataDelete`. Do not add a fact plus a `set_*` command that Swift and Kotlin each handle. Fixtures give a binding's rows as `config.data.<name>`. See `match/docs/DATA.md` and the app's notes for its schema.
- **A bundle that needs something an older app lacks says so in `requires`** (an app version range per platform, verbs, data collections and versions). Apps that satisfy it get it; the rest keep the newest build they do satisfy. Pin that older build before the first build with `requires` lands: `node match/packages/jsx/build.mjs --pin <id> --note "…"`. See `match/docs/OTA_TARGETING.md`.
- **A command field is never named `c`**: that is the command's own name on the wire, and the runtime throws.

## Changing Match itself

Match is the source of truth. An app that vendors Match files (iOS `Packages/MatchUIKit`, the feedback SDK, Android `match/*.kt`) keeps them byte-identical, and its lint compares them. Fix a renderer, the dev server or an SDK in `match/` first, copy it back, then commit and push Match (`git push origin HEAD:main` inside `match/`) before committing the app's pointer.

**After the app's Match pointer moves, rebuild the generated types before linting.** They are built, not committed, so a pulled submodule leaves `MatchSchema.swift` stale and `repo-rules` reports hundreds of `match-bundle-wire-schema` "is not a MatchIcon" errors that are not real. Run `node match/packages/codegen/build.mjs`, then lint again. Cloud builds generate fresh and are not affected.

**Check an engine fix on the Mac native lane before any device build.** It costs seconds; a device build and install costs minutes and a person's time.
- Run `shot <screen> --ios` (or `verify`) on the screen you fixed, and on the heaviest screens that use what you touched, such as slot-heavy detail pages for a slot change.
- Read the newest PNG in `.match-dev/out/ios/`: each run writes a new file name, so an old file looks like a failed fix.
- If a change seems not to take, run `match-dev stop` and render again.
- A render that hangs or takes seconds per screen is a layout loop. Stop and fix it before building.
- The lane draws slots as plain text, not the app's charts, maps or rails. A change in how slots are measured therefore can't be proved there. Keep such measurement out of layout passes: measure once per content change, with a bounded proposal (the screen's width, never unbounded), and only where the new rule is needed. Then check the slot-heavy pages on the device.
- Web is the reference renderer: after an engine fix, make `packages/dev/web` draw the same, so Canvas and `fast` keep matching the natives.

## Tests (few, essential)

- The golden vectors are the screen test. Don't add per-node asserts.
- Unit-test only hard logic that fails silently, such as formatting, money or privacy rules. Put it in the core.
- Before shipping, once: the core's tests, `node match/packages/codegen/build.mjs check`, the app's lints, and native compiles only for the platforms whose code changed.
