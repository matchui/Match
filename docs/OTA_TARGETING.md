# OTA targeting

A Match bundle is compiled into the app and also served over the air. Targeting decides which
build of a bundle each installed app receives. A bundle declares what it needs from the app; the
server offers each app the newest build that app can take; the app checks the rest itself.

Without `requires`, every app gets the build of HEAD.

## Declaring `requires`

```tsx
export default createMatchBundle({
  id: 'trail_detail',
  version: '1.4.0',
  minSchema: 2,
  requires: {
    app: { ios: '>=1.26', android: '>=1.26 <2.0' },
    caps: ['share.image'],
    ui: ['map'],
    data: { trails: 2 },
  },
  data: { trail: { from: 'trails', id: '$subject.id' } },
  // …
});
```

| Member | Meaning | Checked by |
| --- | --- | --- |
| `app` | An app-version range per platform. A platform that is not named is not restricted. | server and client |
| `caps` | Host verbs the bundle calls. | client |
| `ui` | UI features the bundle draws with. | client |
| `data` | Data collections and the lowest version of each the app must hold. | client |

`minSchema` still applies to every build, with or without `requires`.

### Version ranges

A range is comparators separated by whitespace; all of them must hold.

- A comparator is an optional operator directly followed by a version: `>=1.25`, `>1.25`,
  `<=1.27`, `<1.27`, `=1.25`. No operator means `=`. There is no space between the operator and
  the version.
- A version in a range is 1 to 4 dot-separated numbers (each 1 to 9 digits). Missing segments
  are 0: `1.25`, `1.25.0` and `1.25.0.0` are equal. Segments compare as numbers: `1.10 > 1.9`.
- An empty range and `*` match every version. `*` is only valid as the whole range.
- Anything else is malformed: `~1.2`, `^1.2`, `==1.2`, `>= 1.2`, `1.x`, `1.2-beta`, `>=1 || >=2`,
  five segments. A malformed range matches nothing, and the build fails on it.

The version being tested (the app's) is read leniently: a segment that is not 1 to 9 digits
counts as 0, a fifth segment is ignored, surrounding whitespace is ignored. So `1.25-beta` is
`1.0`.

The rules live in `packages/jsx/version-range.mjs`. The server copy, the Swift copy and the
Kotlin copy are all tested against `packages/jsx/test/version-range.vectors.json`.

## What the build writes

`node match/packages/jsx/build.mjs` runs each bundle once to read its `requires` and `data`.

- The bundle's first line is `/*match-built:<unix seconds>*/`.
- When the bundle declares a non-empty `requires`, `data`, `collections` or `theme`, its second line is
  `/*match-meta:<json>*/`, where the JSON is `{"requires":…,"data":…,"theme":…}` with absent
  members left out and every `*/` written as `*\/`. A bundle that declares none has no such line.
- `requires` is normalized before it is written: empty members are dropped (`app: {}`,
  `caps: []`), and the keys are in the order `app`, `caps`, `ui`, `data`. A `requires` with
  nothing left is the same as none.
- A bundle with `collections` (`HOT_FEATURES.md`) carries them in the same line, and `data.send` is
  added to its `requires.caps`.
- The bundle's entry in `manifest.json` gains `requires`, when there is one.

The build fails, naming the screen, when: a `requires.app` value is not a well-formed range;
`requires.caps` or `requires.ui` is not an array of strings; a `requires.data` value is not a
positive integer; `requires` has a key other than the four above; a `data` binding has no string
`from`.

## Pins: offering more than one build

A deploy builds the bundles from HEAD, so by itself the server only has the newest code. When
that build declares `requires.app: { ios: '>=1.26' }`, an iOS 1.25 app is offered nothing for
that screen and stays on the copy compiled into it. A pin keeps one built bundle in git so the
server can go on offering it.

Pin the build the older apps can take **before** you raise the range:

```sh
# 1. HEAD is still the build every app can take: keep it.
node match/bin/match.mjs jsx --pin trail_detail --note "last build for apps before 1.26"
git add Shared/match-bundle-pins && git commit

# 2. Now change the screen, add requires.app, commit, deploy.
```

`--pin <id> [<id>…] [--note "text"]` cannot be combined with `--unpin`, `--check` or `--screen`, and fails for an id
without `screens/<id>/index.tsx`. It builds those screens as a normal build does, copies each
built bundle to `<pins>/<id>/<built>-<first 12 hex of sha256>.js` and records it in
`<pins>/pins.json`:

```json
{ "pins": [ { "id": "trail_detail", "version": "1.3.0", "minSchema": 2, "built": 1796999971,
              "sha256": "…", "bytes": 61880, "file": "trail_detail/1796999971-f4adbc50de58.js",
              "note": "last build for apps before 1.26" } ] }
```

Entries are sorted by id, then `built`. An entry has `requires` when the pinned build has one.
Pinning the same build twice changes nothing (one entry per id + sha256). When the output
directory already holds a manifest, `--pin` also refreshes those screens in it, exactly as
`--screen` does; other bundles are never touched.

`--unpin <id> <sha-prefix>` removes one pin (its file and its entry). The prefix is at least 4
hex digits and must match exactly one pin of that id.

The pins directory is `bundlePins` in `match.config.json` (default `Shared/match-bundle-pins`).
It is committed; the bundles output directory is not.

A normal build warns when a screen's `requires.app` names a range and no other build of that
screen is pinned.

A pin is one more candidate, not a fallback of last resort: it is offered to whoever it is the
newest eligible build for. Remove pins nobody can need any more (every app that old is gone).

## Revoking a build

To stop offering a build and have apps delete their cached copy, list its sha256 in a revoked
file and pass its path to the server as `createBundleStore({ revokedPath })`:

```json
{ "revoked": [ { "sha256": "e23ba6e9f44a…", "note": "crashes on a trail with no photos" } ] }
```

A missing file revokes nothing. A revoked build is never in a manifest, cannot be downloaded,
and its sha256 is sent to every client in `revoked`. Revoking the build of HEAD leaves the next
eligible pin (or nothing) on offer until a fixed build is deployed.

## What the server serves

`createBundleStore({ bundlesDir, pinsDir?, revokedPath?, urlPrefix? })` from `@matchui/server`
returns `manifestFor({ schema, platform, app })`, `bundleFile(id, sha?)` and
`manifestForSchema(schema)` (the same as `manifestFor({ schema })`). `parseBundleName(name)`
splits the name in a bundle URL.

### `GET <prefix>/manifest?schema=N&platform=ios&app=1.25`

The client names itself in the query, because the response is publicly cacheable and has to
vary by URL. A client that sends only `schema` is **unidentified**.

A client is **identified** when it sends both a platform (a lowercase word; case is ignored)
and an app version of 1 to 4 dot-separated numbers. Anything else, such as one of the two
missing or a version like `1.26-beta`, is an unidentified client.

For each bundle id the candidates are the build of HEAD and every pin of that id, without the
revoked ones and without any whose file no longer hashes to its sha256. A candidate is eligible
when its `minSchema` is at most the client's schema and:

| Candidate | Unidentified client | Identified client |
| --- | --- | --- |
| no `requires` | eligible | eligible |
| has `requires`, no `app` range for the client's platform | not eligible | eligible |
| has `requires.app[platform]` | not eligible | eligible when the app version is in the range |

An unidentified client never receives a build with `requires`, because it cannot check it. The server does not check `caps`, `ui` or `data`; it passes
`requires` on and the client checks them.

The eligible candidate with the highest `built` is offered; on a tie the build of HEAD wins.
With no eligible candidate the id is absent from the response. A pinned screen that HEAD no
longer builds stays on offer until it is unpinned.

```json
{
  "schemaVersion": 3,
  "clientSchema": 3,
  "bundles": [
    { "id": "trail_detail", "version": "1.4.0", "minSchema": 2, "built": 1797100000,
      "sha256": "e23b…", "bytes": 61963, "requires": { "app": { "ios": ">=1.26" } },
      "url": "/api/match-bundles/trail_detail.e23b….js" }
  ],
  "revoked": []
}
```

`requires` is present only when the build has one. `revoked` is always present and sorted. The
`ETag` is a hash of the body.

### `GET <prefix>/<id>.<sha256>.js` and `GET <prefix>/<id>.js`

`url` in the manifest is `<prefix>/<id>.<sha256>.js`, with the full 64 hex digits. It has no
query string: apps already shipped build the request by appending the URL as a path component,
which would escape a `?`.

- `<id>.<sha256>.js` serves exactly that build, whether it is the build of HEAD or a pin.
- `<id>.js` serves the build of HEAD.
- An unknown id, an unknown sha, a revoked build, or a file whose content does not hash to its
  sha256 is a 404.

## What each client receives

| Client | Receives |
| --- | --- |
| An unidentified client (sends only `schema`) | The newest build without `requires`: HEAD's when it has none, otherwise the newest such pin, otherwise nothing for that screen. |
| An identified app inside the build's `app` range | The build, with its `requires`. It then checks `caps`, `ui` and `data` itself and does not use a build it cannot satisfy. |
| An identified app outside the range | The newest pin it is eligible for, otherwise nothing for that screen. |
| Any client, for a revoked build | Never the build; its sha256 in `revoked`, so a cached copy is deleted. |

"Nothing for that screen" means the app keeps what it has: a cached build if it holds one that
is not revoked, otherwise the bundle compiled into it. An app only ever uses a downloaded build
whose `built` stamp is newer than its compiled-in copy.

## What targeting does not cover

`requires` protects an older app from a newer bundle. The other direction, a newer app given an
older bundle, rests on the build stamp alone: an app uses a downloaded build only when it is newer
than the copy compiled into it. So when an app release removes something bundles used to rely on
(facts it no longer sends, commands it no longer performs), never deploy a server build of an
older commit after it: a build without git stamps its bundles with the time of the build, so the
older code would look newest to every app. Pull a bad build back by revoking it instead.

Each build can carry signatures (`sigs`), which the app checks against its own key; the manifest around them is not
signed. `bucket`, `waiting` and `sigs` in the request and answer are described in [PUSH_SAFETY.md](PUSH_SAFETY.md).

