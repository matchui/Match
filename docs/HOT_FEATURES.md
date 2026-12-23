# Whole features over the air

A pushed bundle has always been able to change what a screen looks like and to use the verbs the
app has. This is about the step after that: a feature the app was not built with, which keeps its
own records, sends them, and waits for an answer, in one bundle.

The test case is a call for help: a button, a system alert to confirm it, a record that survives
the phone dying, a request with the position of the moment that is repeated until it arrives, then
asked about until someone closes it, and a way to call it off. `packages/jsx/test/fixtures/sos.tsx`
is that feature. `packages/jsx/test/outbox.test.mjs` runs it against the real store.

## What it takes

| Need | How | State |
| --- | --- | --- |
| Confirm with a system alert | `<Screen dialog={<Dialog …/>}>`, drawn as the native alert | exists |
| New words in every language | `build.mjs` packs the keys the oldest app lacks | exists |
| New icons | the platform's symbol names; own art as an SVG in the bundle | exists |
| Open a link, share, copy, haptics, a toast, settings | app-wide verbs | exists |
| New sheets and pages | `sheet.open` / `page.open` on a part of a screen the app knows | exists |
| Read what the app knows (who, which session, whom to call) | a `native` collection of the app's | exists; each app writes its driver |
| Keep its own records | `collections` on the bundle | **new** |
| Send them until they arrive, ask until they are closed | a collection's `send` | **new** |
| Call a number | `phone.dial` | **new** |
| Load data from the server | a declared GET kept in a collection | not built |
| A local notification | a verb over the permission the app has | not built |
| A screen id the app does not know | open the registry of `match-contract` to bundles | not built; use a part of a known screen |
| Bundle code with no screen open | a headless session run on events | not built, on purpose (below) |

## A bundle's own collections

```tsx
export default createMatchBundle({
  id: 'help',
  collections: [{
    name: 'help.alerts',                       // <bundle id>.<a-z0-9_>
    version: 1,                                // fields and migrations as in the app's schema
    fields: { target: 'string', atMs: 'number', seenAtMs: 'number?', closedAtMs: 'number?' },
    send: {
      to: 'POST /api/alerts/{target}',         // {field}: from the record
      body: { id: '$doc.id', atMs: '$doc.atMs', fix: '$fact.fix' },
      take: ['seenAtMs', 'closedAtMs'],        // kept from the JSON answer
      retrySec: 15, retryMaxSec: 15,           // not there yet: again after this, doubling to the most
      againSec: 30,                            // there: ask again this often…
      until: { closedAtMs: { exists: true } }, // …until the record says this
      forSec: 172800,                          // give up after this
    },
  }],
  data: { alerts: { from: 'help.alerts', order: '-atMs' } },
```

Write with `dataPut` / `dataPatch`, read with `useData`, and ask `sendState(record)` how far it is:
`waiting`, `sent`, `done`, `refused`, `signin` or `expired`. The bundle never sends anything itself.

How it behaves:

- **Written first, sent second.** The record and its sending state (`_send`) are one atomic write,
  so there is no moment when the phone says "sent" and has nothing.
- **It needs no bundle to go on.** Declarations are kept beside the records
  (`bundle-data/declared.json`), so after a restart the store sends what waits before any screen
  opens, and also when the bundle was revoked.
- **One request per record at a time.** A change made while one is out is sent right after it. A
  request nobody reported back is repeated after a minute, so the server must take the same record
  twice: put an id in the body and treat it as the same one.
- **No answer** (0, 401, 408, 425, 429, 5xx) is tried again. **Refused** (other 4xx) is shown and
  tried again every five minutes or slower, so a server that was briefly wrong loses nothing.
  **410** ends it. That is also how a server stops a rule that turned out badly.
- **Only the account that wrote a record sends it.** One written signed out waits as `signin` until
  it is written again signed in. Storing never needs an account.
- **An answer only sets the fields in `take`**, and only when they fit `fields`.
- **The newest build decides.** A declaration from an older build (the copy in the app, after a
  pushed one was pulled) changes nothing, and versions only go up.

The build adds `data.send` to such a bundle's `requires.caps`, so an app without the outbox is never
given it (`OTA_TARGETING.md`): it keeps the build it has. Pin that build.

## What the app sets up, once

In the schema, where anything may be sent, and which facts may go there:

```json
{ "endpoints": [
    { "to": "POST /api/alerts/{id}", "facts": ["fix", "battery"] },
    { "to": "POST /api/features/*" } ],
  "collections": [ … ] }
```

`{id}` stands for one segment and a last `*` for one or more. `auth` is true unless it says
otherwise. A rule for any other endpoint, or with any other fact, is refused when it is declared.
A bundle cannot name a host.

```swift
MatchOutbox.install(account: { … }, facts: { ["fix": …, "battery": …] }, transport: { request in … })
MatchOutbox.shared.pump(kick: true)   // the app opened, or signal came back
MatchOutbox.shared.pump()             // anything else that wakes the app, such as a position
```

```kotlin
MatchOutbox.install(account = { … }, facts = { JSONObject() }, transport = { request -> … })
MatchOutbox.pump(kick = true)
MatchData.declare(screenId, code)     // where the app loads a bundle (iOS: MatchJSXRuntime.load does it)
```

Install it after the store is open and before bundles are looked for. The app's own code can use
`send` on a collection of its schema in the same way.

## What stays in the app

- **Permissions, background modes, entitlements, extensions.** They are in the signed binary.
- **Being awake.** The outbox's timers run while the app runs. In the background that is as long as
  something the app was built with keeps it alive, such as a recording. Waking a closed app to send
  (background tasks, WorkManager) is the app's to add around `pump`.
- **Sensors.** The app reads them and hands over facts.
- **Consent.** A fact goes to an endpoint only when the app's schema allows the pair, and the app
  leaves it out while the person has not agreed. A new kind of data leaving the phone is therefore a
  release, not a push.

This guards against mistakes, not against a hostile bundle: a bundle can put anything it can read
into a record's own fields. Keep what it must never see at `access: none`.

## Why there is no headless bundle code

Running bundle code on every position or change of signal would unlock more, and it would put pushed
code in the path of whatever the app does in the background, where a fault shows on no screen and
an endless loop costs battery. The declared rule covers "keep it, send it, ask about it" with code
that is in the binary and tested. Add headless code when a feature needs a decision a rule cannot
state.

## A bad push

- A bundle that does not boot or draw is refused before it is stored; one that faults later is
  dropped and the copy in the app runs. Its records stay and are still sent.
- A collection the store refuses leaves the bundle without it: gate on `canData`, and draw a way to
  do without (a number to call).
- Revoke a bad build. A phone sees that at its next manifest check, not at once.
- What is missing for features people depend on: **a signature** on the manifest (integrity today is
  a SHA-256 from the same server, over HTTPS) and **staged rollout** (a build is offered to everyone
  who satisfies it). Both belong in `packages/server` and the two bundle stores.
- Keep a safety feature's first version in the app, so that the copy to fall back to has it.

## The stores' rules

Read on 2026-12-23. This is a reading, not legal advice.

- Apple, [Developer Program License Agreement][dpla] 3.3.1(B): interpreted code may be downloaded if
  it "does not change the primary purpose of the Application by providing features or functionality
  that are inconsistent with the intended and advertised purpose of the Application", does not
  bypass the system's security, and does not create a store.
- The same agreement, 3.3.1(C): without Apple's approval an app "may not provide, unlock or enable
  additional features or functionality through distribution mechanisms other than the App Store,
  Custom App Distribution or TestFlight".
- Apple, [App Review Guidelines][guide] 2.5.2: apps may not "download, install, or execute code which
  introduces or changes features or functionality of the app". 2.3.1(a): new features must be
  described in the notes for review and be there to be reviewed.
- Google, [Device and Network Abuse][play]: no executable code from elsewhere, but "this restriction
  does not apply to code that runs in a virtual machine or an interpreter where either provides
  indirect access to Android APIs"; what is loaded must not allow violations of the policies.

So on Android a pushed feature is allowed if the feature itself is. On iOS, pushed fixes, words and
layout are ordinary practice, and a **whole new feature that no review has seen is against the plain
words** of 2.5.2 and 3.3.1(C). The way to use this on iOS: put a feature through review in a release
first, then change it over the air. The outbox is what makes that second part wide enough.

[dpla]: https://developer.apple.com/support/downloads/terms/apple-developer-program/Apple-Developer-Program-License-Agreement-English.pdf
[guide]: https://developer.apple.com/app-store/review/guidelines/
[play]: https://support.google.com/googleplay/android-developer/answer/9888379
