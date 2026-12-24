# Push safety

What stands between a bundle sent over the air and the people who run it. Three questions, each with its own answer:

| Question | Answer | Where |
| --- | --- | --- |
| Is it ours? | A signature, checked on the phone against a key the app holds | `match sign`, `MatchTrust` |
| Is it good? | A few phones first, then more | `match rollout`, `rolloutPath` |
| What if it is not? | Limits on what it can take, and the copy in the app to fall back to | the engines |

The bundles compiled into an app are not checked: they came with it, through the store.

## 1. Signing

The app decides whom it trusts. Match does the checking, so no app writes its own.

```sh
match sign --new-key ~/keys/myapp.pem    # once: prints the public key for the apps
```

Say it once at launch, before any bundle loads:

```swift
try MatchTrust.keys(["MFkw…"])
```

```kotlin
MatchTrust.keys("MFkw…")
```

Then sign after every build, where the bundles are built:

```sh
match jsx && MATCH_SIGNING_KEY=~/keys/myapp.pem match sign
match sign --check                       # in CI: fails when a build on offer is not signed
```

`match sign` writes `signatures.json` beside the bundles, for the pinned builds too. `createBundleStore` reads it there
(or at `signaturesPath`) and passes the signatures on.

- **Until the app calls `MatchTrust`, nothing pushed is fetched or run**, and the log says so. An app that wants to take
  whatever its server sends says that: `MatchTrust.acceptUnsigned()`. **An app that updates Match has to add one of the two
  lines, or its updates stop.**
- **Keep the private key off the server that serves the bundles.** Signing protects people from that server being broken
  into, and only as long as the key is elsewhere, such as in the secrets of your CI.
- **Use a key per app.** A signature names the screen and the build, not the app.
- **A lost key** cannot sign for the apps that trust it. They keep working on what they have, and take pushed builds again
  after a store release with a new key. Keep a copy somewhere safe.
- **To move to a new key:** release the apps with both (`keys(old, new)`), sign with both (`--key old.pem --key new.pem`)
  while apps that know only the old one are around, then drop the old one from each.
- **Patches** (`MatchPatchStore`) follow the same rule. Whatever sends them puts the signatures in the patch's manifest:
  `match sign --manifest <manifest.json>`.
- Live reload in debug builds is not signed.

What is signed is `match-bundle-v1`, the screen's id and the SHA-256 of the file, on three lines, with ECDSA P-256. The
file holds its own build time, `requires` and collections, so those are covered.

**What it does not cover:** the manifest around the builds. Somebody who controls the server can hold updates back, or offer
an older build of yours that is still newer than the copy in the app. They cannot make a phone run code you did not sign.

## 2. Staged rollout

```sh
match jsx
match rollout trail_detail 5      # then sign, commit, deploy
match rollout trail_detail 50     # later, when nothing is wrong
match rollout trail_detail 100
```

This writes `Shared/match-bundle-rollouts.json` (`bundleRollouts` in `match.config.json`). Give its path to the server, and
hand it the `bucket` from the query:

```js
const store = createBundleStore({ bundlesDir, pinsDir, revokedPath, rolloutPath });
store.manifestFor({ schema, platform, app, bucket });   // all four from the query string
```

- Set the share **before** the deploy: a build that is not listed goes to everyone.
- Each install draws a number from 0 to 99 and sends that. It is no identifier: one phone in a hundred has the same.
- Raising the share only adds phones. Which ones go first differs from build to build.
- The other phones keep the build they hold. The server says so in `waiting`.
- **Pin the build before it** (`match jsx --pin`, [OTA_TARGETING.md](OTA_TARGETING.md)). New installs, and apps released
  before rollouts, get the pinned one until the new one reaches 100. Without a pin they show the copy in the app.
- `0` stops new phones from getting a build. To take it off the phones that have it, revoke it.

Nothing raises or stops a rollout by itself yet: Match does not collect what goes wrong on phones.

## 3. Limits

| | Android (QuickJS) | iPhone (JavaScriptCore) |
| --- | --- | --- |
| A call that does not end | Stopped after 2 s of processor time, promise callbacks included; the bundle cannot catch it | Freezes the app that once. The next launch does not run that build again |
| Memory | 64 MB | The system's limit for the app |
| Stack | 512 KB | The system's |

**Android.** A call that is stopped throws, and so does every later call to that session. Set `onFault`, or the error stops
the app:

```kotlin
view.onFault = { store.quarantineCached("trail_detail"); show() }   // show() makes a new view, from the copy in the app
```

**iPhone.** Apple gives apps no public way to stop JavaScript that is running, and refuses apps that use the private one. So
`MatchHangGuard` watches each call into a pushed bundle. After 3 s it leaves a note on disk, and takes it back if the call
ends after all. When the app was closed in between, the next launch finds the note, drops that build and shows the copy in
the app. An app that makes a `MatchJSXRuntime` itself passes `pushed: true` for a script that came over the air.
