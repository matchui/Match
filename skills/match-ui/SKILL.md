---
name: match-ui
description: Write, test and iterate on a Match screen (a Match JSX bundle drawn natively by the iOS UIKit engine and the Android views engine), check iOS/Android/web parity, and drive real devices with live reload and shake feedback. Use when adding or changing a Match screen, moving a twin iOS/Android feature to Match, previewing a screen on the real renderers, checking parity, adding or changing a command or a core's message to the apps, fixing a `match prove` failure, or iterating on a phone without rebuilding.
---

# Match screens: write, test, iterate fast

A Match screen is a JSX bundle that turns facts into a screen tree (the wire). Each platform has one generic renderer that draws it:
- **iOS**: the MatchUIKit engine.
- **Android**: the stock views engine (`packages/android/.../match/views`), the counterpart of MatchUIKit.
- **Web**: `packages/dev/web/renderer.js`, used by the fast loop and Match Canvas.

The app only feeds facts in and performs the commands that come out (share, clipboard, network, OS pickers).

**Read the app's notes first:** `docs/MATCH_APP.md` in the adopting app. It lists where the screens, fixtures, core rules and hosts live, the app's build and lane rules, and its lints. Paths below come from `match.config.json`.

**Before designing the first screen, read `match/docs/FIRST_SCREEN.md`** (one page, ten points) **and `match/docs/NATIVE_UX.md`.**

## More than one page: push it, never swap it

Decide this before writing the first screen, because it shapes the state. First decide whether the action needs navigation.

- **Routine success** (saved, copied, found). [Show feedback in place](../../docs/NATIVE_UX.md#feedback-after-an-action). Keep the existing page and sheet, update the control and value, and offer Undo where useful. Reserve a new destination for a meaningful next task. Verify unchanged `expectPages` and `expectSheet` in fixtures.

- **Inspect a selection and resume browsing** (Maps place card, inventory item). Present a [full-height detail sheet](../../docs/NATIVE_UX.md#full-height-detail-sheets) with `Screen.sheet` and `<Sheet detents={['large']}>`. Use the native grabber, a trailing Close button and swipe-down dismissal. Keep the underlying page stack, filters and scroll position. Avoid a second push, a painted sheet or a full-screen cover.
- **Navigate deeper** (room, settings, chat). Push a `<Page>` with `usePages` and use native Back. The page-swap guard applies in both flows.

For a hierarchical destination:

```tsx
const nav = usePages<{ settings: void; trail: { id: string } }>();
return (
  <Screen title={lit('Trails')} pages={nav.pages({
    settings: (at) => <Page {...at} title={lit('Settings')}>…</Page>,
    trail: (at, { id }) => <Page {...at} title={lit(nameOf(id))}>…</Page>,
  })}>
    <Row onTap={() => nav.push('trail', { id })}>…</Row>
  </Screen>
);
```

- Never keep a `page` state that picks the screen's title, body and `onBack`. Every still picture of it looks right, so no render shows the fault; on a phone it blinks, with no transition and no swipe back.
- `match jsx` fails on it (`page-swap`). Move the screen to `usePages`. Do not add it to `pageSwap` in `match.config.json` to get past the error: that is only for a screen whose native host draws one page, with the reason written there.
- Peers a person switches between are `tabs`; a task that finishes and returns is a `Sheet`.
- After a change to navigation, open and leave each page once on a simulator or phone, also with the back swipe.

Details: `match/docs/NATIVE_UX.md`, "Navigation, tabs & transitions".

## Native feel the first time

**Read [Native feel the first time](../../docs/NATIVE_UX.md#native-feel-the-first-time) before the first line of JSX.**
A new screen that skips it looks like a web page and is sent back. In short:

- No title that repeats the selected tab: open with the big number or the content itself.
- `<Screen scheme="system" bg="background">`, a light and a dark theme, colours by tone. Never pick a colour from `env.scheme`.
- Tab bar: `Screen.tabs`, always. Icons only is `label: lit('')` with an `a11yLabel`, not a bar of your own.
- The common action is big and in view at every height (beside the total, not after the list). The rare or
  destructive one is a small icon beside what it affects. A mini bar opens details, it never records or pays.
- Lists are inset groups with a coloured leading tile; a detail page shows the thing first and the form after.
- One name per field, no heading for a group that explains itself.
- Look at every fixture in light **and** dark before showing it. `match jsx` warns about what it can see
  (`scheme-unset`, `scheme-contrast`, `title-repeats-tab`, `label-repeats-placeholder`, `sheet-wide-destructive`,
  `handmade-tab-bar`, `tab-unnamed`): treat each warning as a fault in the design.

## Start with the task

Use the native inline title on screens that are not a tab's root, and put useful content or controls first. Keep the
app logo out of the header. Use Button, Toggle, Choice and Tabs for standard
interactions. Use Screen.tabs for peer destinations. Avoid inventing tabs just to silence a warning. Keep custom drawing for the task itself. Run `match ux-audit`
on the compiled fixtures, address native-control warnings and check the first
viewport. See [the lint rules and local exceptions](../../docs/NATIVE_UX.md#start-with-the-task).

## Design settings rows

Choose the native control before sketching the board. For a bounded quantity
use `Stepper` from `match-jsx/components`, with the count next to the grouped
buttons. Reuse one row layout for peer fields. Measure their heights on the
rendered boards and compare them with the Match fixture before approval.
See [settings rows and quantities](../../docs/NATIVE_UX.md#settings-rows-and-quantities).

## Say what a hidden gesture did

A double tap, a hold or a drag on content has no control that shows its result.
Show a one-second toast with the result and the new value after a jump, and a
live readout while a finger drags. Keep a visible control for the same action.
See [gestures without a visible control](../../docs/NATIVE_UX.md#gestures-without-a-visible-control).

## Check control overlap

For layered layouts, include fixtures for each media or control variant. Run
`match ux-audit` and inspect MatchCanvas layout warnings. Add
`"auditWidths": [320, 420]` to width-sensitive fixtures. Check the
[overlap audit](../../docs/NATIVE_UX.md#overlap-audit) before approving the design.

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
   - Watch for them while you work (see "Monitor feedback" below), fix each one, and the fix reloads on their phone for the next look.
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
| Screens, core and apps agree | `node match/bin/match.mjs prove` (`--fast` in the commit hook; `match/docs/CONTRACTS.md`) |
| Each rule notices the bug it is for | `node match/bin/match.mjs break` (`--only <text>` for one) |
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
  - The iOS lane compiles Match's `MatchUIKit` and `MatchUIKitSwiftUI` (from `packages/ios`) into a hidden Mac Catalyst app. It uses the iPad idiom, avatars draw their initials and slots draw their name.
  - **No lane shows real glass.** The iOS lane captures with `layer.render`/`drawHierarchy`, the Android views engine draws glass as a flat translucent fill, and web glass is CSS. Judge glass on a simulator screenshot (`xcrun simctl io booted screenshot`) or a device. Per-platform status: `match/docs/NATIVE_UX.md`, "Glass".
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

- **A new app has it all from the start.** `MatchAppServices.start` at launch, on both platforms, turns on live reload (debug builds), shake feedback and monitoring (crashes, screen errors). Leave the call there. An app without it gets it first (`match/docs/ADOPTION.md`, "Start the default services").
- **Start the dev server.** Run `node match/bin/match.mjs live`, or the app's own wrapper where it has one (OnlyTrails: `node scripts/match-live-reload.mjs`), in the background and keep it running.
  - On every save it rebuilds, validates and pushes the change to the phone within about a second.
  - A bundle that fails validation is never pushed. The log says why, and the phone keeps the last good bundle.
- **Connect the phone** with the deep link the server prints (iOS) or the `adb` command in `match/docs/DEV_SERVER.md` (Android). While live reload is on, shake reports go to the dev server with the screen on show attached.
- **Invite feedback.** Tell the person once the phone is live: shake to send feedback on what they see. It reaches you, not a ticket queue.
- **Monitor feedback.** Start this together with the dev server, before you say the app is ready. A Monitor expires: start it again, and check `GET /feedback/api/list` for what came in between. No feedback key is needed; only release builds use one.
  - Shake reports from that phone land in `.match-dev/feedback/<id>/`: `annotation.md` (screen, part, facts, text), `screenshot.jpg` and `voice.m4a`.
  - The server prints `[feedback] NEW <id> (<screen>:<part>): <text>`, then, for a voice note, `[feedback] TRANSCRIPT <id>: <what they said>` once `packages/dev/stt.mjs` has transcribed it on the Mac. Watch for both, and for `[runtime-error]`, with a Monitor (`grep -E --line-buffered "\[feedback\]|\[runtime-error\]|rror"` on the server log). The transcript is usually the whole request: the typed text is often empty.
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
3. Commands: declare each one with its fields in the schema, and send it through a typed `emit` (see "Commands and messages" below).
4. Codegen and goldens, deliberately: `node match/packages/codegen/regen.mjs`, then `jsx-dump <id> --write`.
5. Host:
   - The host only feeds facts and performs commands. Delete the old twin views.
   - Give the host a scroll container whenever its content can outgrow the container, as in a medium-detent sheet.

## Commands and messages: screens, core and apps must agree

Most silent bugs live between the sides: a core sends `mode`, an app reads `to`, and nothing happens. Everything one side sends another is declared once, and `match prove` checks every side against it. Full reference: `match/docs/CONTRACTS.md`.

**To add or change a command (screen to app):**
1. Declare it in the schema under the screen's `<prefix>Commands`: `{"name": "claim", "fields": ["event_id"], "doc": "…"}`. A field that may be left out goes in `optional` too.
2. Run `node match/bin/match.mjs facts` and `node match/packages/codegen/build.mjs`.
3. Send it with `const emit: Emit<'race'> = emitCommand`, then `emit('claim', { event_id })`. Pass `emit: Emit<'race'>` to components. Never call `emitCommand(` directly or type `emit` by hand.
4. Handle it on **both** platforms. If one can never receive it, add it to the app's unhandled list with the reason. "Not done yet" is not a reason: handle it.
5. A bundle that sends a new command to apps already in the stores needs `requires` (`match/docs/OTA_TARGETING.md`): an older app reports the command and does nothing.

**To add or change a message (core to app):**
1. Declare it in the core's `Messages` table in Rust, with the words each field may hold as an enum. Regenerate the schema from the core, then the types.
2. Handle the new case in both apps' exhaustive switches. The build fails until you do; that is the point.
3. Changed what the core promises? Add or change a rule in the app's random-event tests.

**To add or change an event (app to core):** declare it in the same Rust table, in the list of what the app sends. Build it in Swift and Kotlin with the generated type and `encode()`, never as a JSON string or dictionary by hand.

**To add or change a server answer:** change the API schema (`contracts.api`) with the server and the apps' types. A field that a shipped app needs can be added, but not removed, renamed or made null.

**Every new rule needs a break:** one small wrong change it must notice, in the file of `contracts.breaks`. Prefer the bug you just fixed. Then `match break --only <its name>`.

**Never bring the silence back:**
- No `default:` or `else ->` in a switch over a core's messages.
- No fallback for a missing or unknown value (`?? 0`, `?: "balanced"`) where a message or command is read. Let the reader report it.
- When something cannot be read, keep the safe behaviour (GPS stays on, the recording goes on) **and** report it.
- A debug build shows contract problems on screen. Treat one as a bug, not as noise.

**When `match prove` fails:**

| Check | What to do |
|---|---|
| `types` | A command is misspelled, lacks a field or sends an undeclared one, or an `emit` is untyped. Fix the screen, or the schema if the declaration is wrong. |
| `generated` | Run the two generators from step 2 above. |
| `recorded` | A golden holds a command the schema does not declare that way. Fix the wrong side; never bless the golden to get past it. |
| `hosts` | An app does not handle a command. Handle it, or list it with a true reason. "Is handled now": remove it from the list. |
| `exhaustive` | Replace the catch-all with the named cases. |
| `swift`, `kotlin` | The generated reader accepted something incomplete without a word. This is a bug in Match's codegen: fix it in Match. |
| `rules` | The core broke a promise. See below. |
| `proofs` | A Kani proof found an input that breaks the rule. Fix the core; an assumption that hides the input needs a reason that is true in the app. |
| `api` | The server and an app disagree. `shipped`: an app in the stores relies on the old shape, so keep sending it. |
| `breaks` | The code moved on: update the `from` text. Never delete a break to get past it. |
| `NOT RUN` | A tool is missing. The check did **not** pass: say so when you report. |

**A failing rule prints the shortest sequence of events that breaks it.** Follow that sequence through the core by hand to the cause, and fix the core. Loosen a rule only when the rule itself is wrong, and write the reason next to it. Then run many more cases than the default (`PROPTEST_CASES=2000`): one fix often uncovers the next failure.

**`prove` does not cover** how a screen looks, whether a handler does the right thing, or whether a reason in the unhandled list is still true. Look at the screen and try it on a device for those.

## Layout rules all three renderers share

- **`<Row fit="stack">`** stacks its children vertically when their one-line widths plus the gaps exceed the row's width. A flexible child counts as at most a quarter of the width. Don't hand-tune a breakpoint.
- **`fill`** inside a row takes a share of the *leftover* width (Android `weight`, web `flex-grow`), never all of it.
- **`<Row fit="wrap">` never takes a `<Spacer/>`**: the native flow layout wraps at the spacer.
- **A Box places its children by its own `align`.** A child's `align` only aligns that child's content, so a badge in a corner is `<Box align="top-end">` around it (nudge it with `offsetX`/`offsetY`). Likewise a column taller than its content centres it on iOS: fill the column (a transparent box for the rest) rather than relying on `align="top"`.
- Don't repeat a sentence in an adjacent sibling, such as a caption that restates the row above it. The vector lint flags it as `dup-text`.
- **Icons come from the app's own set where it has one.** A glyph table entry may name `asset:<Name>` (iOS image asset, drawn as a template) and the app's own vector drawable on Android, instead of an SF Symbol / Material icon. People notice a stock symbol where the app has its own drawing.
- **Match the material to the page.** Set `theme` and `data-theme` to the same light or dark value on `<match-glass>`. Match CSS `color-scheme` and JSX `Screen scheme` to it. Reserve system appearance for adaptive fills. Inspect inactive tabs, focused search and cancel in both device appearances. Resolve `glass-theme` findings at the root before adjusting individual controls.
- **Glass only on what can be touched, and never glass inside glass.** A status row ("Available offline") is plain text and an icon. An icon box inside a glass card gets a soft fill, not glass. A rare destructive action (remove, delete) is a small quiet icon, not a labelled red button.
- **A bar inside a glass sheet is a plain row, its buttons soft.** A GlassCard around glass buttons in a glass sheet is triple glass. Dots or chips over artwork get a small dark capsule (`bg="#00000073"`), solid white dots, never glass dots on a picture. To make a capsule hug its content on Android, wrap the `Box` in a transparent `Row` (a root node is stretched to the frame).
- **A dark screen stays dark only inside itself.** On iOS a presented view's `.preferredColorScheme(.dark)` flips the whole window; override the trait on the presented controller only. Android uses the pinned dark tokens locally.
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

The rules and their lint checks are in `match/docs/NATIVE_UX.md`. Two helpers it doesn't cover:
- Use `MUPageController.wrappedInSheet(...)` for standard UIKit Match sheets.
- Prefer host-wide verbs (`MUVerbs` / `MatchVerbs`) + `MUSubject` (`MatchSubject`) for features that should ship via OTA hot push without store releases.

## Stored data, and what a bundle needs from the app

- **A screen that shows or changes stored data binds it; the host feeds nothing.** Name the records on the bundle (`data: {prefs: {from: 'settings', id: 'app'}}`), read them with `useDoc` / `useData`, write with `dataPatch` / `dataPut` / `dataDelete`. Do not add a fact plus a `set_*` command that Swift and Kotlin each handle. Fixtures give a binding's rows as `config.data.<name>`. See `match/docs/DATA.md` and the app's notes for its schema.
- **A bundle that needs something an older app lacks says so in `requires`** (an app version range per platform, verbs, data collections and versions). Apps that satisfy it get it; the rest keep the newest build they do satisfy. Pin that older build before the first build with `requires` lands: `node match/bin/match.mjs jsx --pin <id> --note "…"`. See `match/docs/OTA_TARGETING.md`.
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
- What a screen sends, and what each app reads, is checked by `match prove`: see "Commands and messages" above.
- Unit-test only hard logic that fails silently, such as formatting, money or privacy rules. Put it in the core.
- Before shipping, once: the core's tests, `node match/bin/match.mjs prove`, `node match/packages/codegen/build.mjs check`, the app's lints, and native compiles only for the platforms whose code changed.
