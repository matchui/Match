# Dev server: live reload, feedback, OTA and patches

Match ships the pieces that let a real app change its screens without
being rebuilt:

| Piece | Where | What it does |
|---|---|---|
| **Dev server** | `packages/dev/dev-server.mjs` | Watches your screen sources, rebuilds and validates the bundles, and pushes each change to DEBUG builds. It is also a feedback inbox. |
| **MatchDevLiveReload** | iOS `packages/ios/MatchUI/MatchPatchStore.swift`, Android `packages/android/.../match/MatchPatchStore.kt` | The DEBUG-only client. It runs the dev server's bundles in place of the installed ones. |
| **MatchBundleStore** | iOS `packages/ios/MatchUI/MatchBundleStore.swift`, Android `.../match/MatchBundleStore.kt` | OTA: compiled-in bundles for a cold start, refreshed from your server's manifest. Each refresh is checked by its SHA-256 and a validator before it is used. |
| **MatchPatchStore** | same files as MatchDevLiveReload | A hotfix tier on top of OTA. It applies patches delivered by the feedback SDK, is validated the same way, expires after 14 days, and is dropped once OTA ships the same bytes. |
| **MatchAppServices** | iOS `packages/ios/AppDevFeedback/MatchAppServices.swift`, Android `.../app/appdev/feedback/MatchAppServices.kt` | Starts live reload, feedback and monitoring with one call. |
| **AppDevFeedback** | iOS `packages/ios/AppDevFeedback/`, Android `.../app/appdev/feedback/` | Shake-to-feedback. A screenshot you can mark up, text or a voice note, replies, and patch delivery. |

The app resolves a screen's source in this order: live reload (DEBUG only), then a patch, then OTA, then the compiled-in bundle.

## The default setup

One call at launch gives an app live reload, feedback and monitoring: `MatchAppServices.start`. [ADOPTION.md](ADOPTION.md#start-the-default-services) shows
what an app adds.

| | Debug build | Release build |
|---|---|---|
| Live reload | On once its link was opened | Not in the build |
| Shake to send feedback | To the Mac while live reload is on, else to AppDev | To AppDev |
| Crashes and screen errors | Same | Same |
| Without a feedback key | Only while live reload is on | Off |

The feedback key (`fb_…`) names the app on [AppDev](https://appdev.agent4.xyz). It is not a secret and is meant to be in the app.

## 1. Start the dev server

```sh
node match/bin/match.mjs live            # --port 4590, --scheme <link scheme>
```

It takes the folders from `match.config.json` and the link's scheme from the app's ids in `studio.json`. For an app without
`studio.json`, name the scheme of the debug build as `"scheme"` in `match.config.json`: the bundle id, unless the app passes another one to
`MatchAppServices.start`.

**One server for one project.** It takes live reload requests and feedback only from the project's own apps: the ids in `studio.json`,
or `"apps": ["com.example.app"]` in `match.config.json` (which wins; list a debug build's own id there too). Any other app is
refused with 421, the log says which, and the app keeps the report for its own server. A server that knows no ids warns at start and takes
every app. Two projects at once need a port each: `--port 4591` for the second, and its own link opened on the phone.

An app that needs more, such as a check of its own before each push, calls the server from a script:

```js
// scripts/match-live-reload.mjs
import { startDevServer } from '../match/packages/dev/dev-server.mjs';
startDevServer({
  root,                                       // app repo
  bundlesDir: 'Shared/match-bundles',
  buildCmd: ['node', 'match/packages/jsx/build.mjs'],
  watch: ['match-screens/screens', 'match-screens/shared', 'match/packages/jsx/runtime'],
  validate: () => checkBundles(root),         // any finding = not pushed
  port: 4590, canvasPort: 4580,
  apps: ['com.example.myapp'],                // other apps are refused; default: the ids in studio.json
  scheme: 'com.example.myapp',                // or a list, when the two apps differ
  title: 'MyApp',
});
```

Both print the LAN URL, the feedback board URL, and the `<scheme>://dev-live-reload?url=…` / `?off=1` links. Endpoints:

- `/events` (SSE, used by iOS)
- `/manifest` (polled by Android)
- `/bundle/:id` and its alias `/<id>.js`
- `/version`
- `POST /feedback/v1/:key`, where shake reports arrive
- `POST /api/runtime-error`, which prints `[runtime-error] <bundle>: <message>`. Watch for it beside `[feedback]`.

Keep it running for the whole session. It rebuilds within about a second of each save.
Voice notes are transcribed on the Mac by `stt.mjs` (`transcribe: false` turns it off), and the
transcript is written into `annotation.md`. `feedbackDir` overrides `.match-dev/feedback`.

## 2. Live reload on a device

The phone and the Mac must be on the same network. Debug builds only. Open the printed link once on the phone; the app remembers it.

- **iPhone**, from the Mac: `xcrun devicectl device process launch --terminate-existing --device <id> --payload-url "<link>" <bundle id>`
- **iPhone simulator**: `xcrun simctl openurl booted "<link>"`
- **Android**: `adb shell am start -a android.intent.action.VIEW -d "<link>"`
- **Android emulator**: `adb reverse tcp:4590 tcp:4590`, and `url=http://127.0.0.1:4590` in the link.

A screen starts again with its new code and its facts, but without the events the app sent it before. On iPhone, set
`host.model.onRestart` to send those again (who is signed in, what was open). On Android do it where the host makes the view again.

Each save then shows on the phone within about a second, with no rebuild or reinstall.
A bundle that fails `validate` is never pushed. The server log says why, and the phone keeps the last good bundle.

## 3. Monitor feedback while you iterate

While live reload is on, the app sends its shake reports to your Mac, with the screen on show attached. Nothing needs setting up.

Each report lands in `.match-dev/feedback/<id>/`:

- `report.json`
- `annotation.md`: a hand-off written for an agent, with the screen, the part, the facts, the text and paths
- `screenshot.jpg`
- `replay.json`, when the app records: [REPLAY.md](REPLAY.md)
- `voice.m4a`

To watch for reports:

- **In the terminal**: every report prints a block starting with
  `[feedback] NEW <id> (<screen>:<part>): <text>`, followed by its Markdown, screenshot and voice paths. An
  agent running the server in the background watches its output for `[feedback] NEW`. For example, wait on it with
  a Monitor or an until-loop over `grep -c "\[feedback\] NEW"` of the output file. Then it reads
  `annotation.md` and the screenshot, edits the screen, and the fix live-reloads onto the phone that sent the report.
- **In a browser**: `http://<mac-ip>:4590/feedback` is the board. It updates live and shows each shot,
  voice note and Markdown, with a link to the screen in Match Canvas.
- **From a script**:
  - `GET /feedback/api/list` lists every report, newest first, as JSON.
  - `POST /feedback/api/<id>/resolve` toggles a report resolved once it is fixed.

The loop: shake, describe or mark up, let the agent edit the screen, the phone reloads, check it, resolve.

## 4. Monitoring

`MatchMonitor` hears of what goes wrong without a person telling it, and `MatchAppServices` sends it on:

- **Crashes**, at the next launch: uncaught exceptions and signals with their stack, and on Android also ANRs and native crashes. On iPhone
  a launch after the app vanished without a trace (memory, a watchdog) is reported too, in release builds.
- **Screen errors**: an exception in a bundle, a screen that does not decode, a bundle that does not start.
- **Whatever the app adds**: `MatchMonitor.report("sync", "The upload queue is stuck")`, and `MatchContract.onProblem` (section 7 of
  [ADOPTION.md](ADOPTION.md)).

Each problem is sent once per launch, and at most five per launch. On live reload, screen errors also print as
`[runtime-error] <bundle>: <message>` in the dev server.

Two rules:

- Never put what a person wrote, their name or a token into an error's text: it leaves the phone.
- Declare it: crash data and, for feedback, the picture, words and voice a person chooses to send, in the App Store privacy
  answers and Play's data safety form.

## 5. OTA and patches in release builds

- iOS: `MatchBundleStore.shared.configure(baseURL:validator:onBundleUpdated:)`. Android: construct
  `MatchBundleStore(cacheDir, manifestPath, refreshIntervalMs, supportedSchemaVersion, bundledSource)`, then call
  `refreshIfStale(baseUrl, force, validate, onBundleUpdated)`. Pass `validate` on Android: without it a bundle is
  only checked for being non-empty.
  Both refresh from `<baseURL>/<manifestPath>` (default `api/match-bundles/manifest`, served by `@matchui/server`).
  - First say whose bundles the app takes, at launch: `MatchTrust.keys(…)`. Until then nothing pushed is fetched or run
    ([PUSH_SAFETY.md](PUSH_SAFETY.md)).
  - A bundle whose SHA-256, signature or validator check fails is never used.
  - A bundle that throws at runtime is quarantined, and the screen falls back to the compiled-in copy. On Android the
    app does this in `MVBundleView.onFault`.
- Set `MatchPatchStore.validator` (usually the same smoke-boot as OTA).
  - Wire `AppDevFeedback.onPatch` to `MatchPatchStore.apply` and `onPatchRevert` to `clear`.
  - Pass `onBundleUpdated` to `MatchPatchStore.clearIfSuperseded` so a patch goes away once OTA ships it.

## 6. Native pictures from another machine

`match render-service` on a Mac draws screens with MatchUIKit (in a hidden Mac Catalyst app, no simulator) for
machines that cannot: `POST /render/ios` with `items` (wire JSON), or `bundleJs` and `cases` as
`Tests/match-fixtures` holds them. Also `width`, `height`, `dark`, `big`, `locale` and `strings` (catalog key to
words; without them a key shows as the key). Slots show their name.

`POST /render/android` takes the same and draws with the Android Views engine (`packages/android`) in layoutlib, Android's
own view code for the desktop (`packages/dev/android-views`). It needs Java 17 and no Android SDK, and works on Linux
x64 too. The first one fetches its library (about 250 MB, pinned in `jars.txt`, kept in `~/.cache/match-android` or
`MATCH_ANDROID_DIR`) and compiles the engine. `match-dev shot` and `verify` use it for an app without a bridge of its own.
Both answer `issues` beside the pictures: words without a translation, icons that do not exist, content that is cut off.

- It listens on 127.0.0.1:4599. For other machines pass `--host` and a `--token` (or `MATCH_RENDER_HOST` /
  `MATCH_RENDER_TOKEN`); the token is then required.
- The iOS pictures come from `layer.render` / `drawHierarchy` in Catalyst, which never shows real Liquid Glass.
  Judge glass on a simulator screenshot (`xcrun simctl io booted screenshot`) or a device.
- A bundle runs in QuickJS (`crates/match-js`, built with cargo on first use) in a process of its own.
- A case that does not replay (a tap nothing handles, config a screen refuses) answers 422 with the reason.
- Pictures named by a screen are fetched by the Mac that draws it: keep the service off networks whose addresses
  its callers should not reach.
