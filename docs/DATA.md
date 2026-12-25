# Match Data

The app's stored data behind one interface, the same on iOS and Android. A screen names the
records it shows and gets them; it writes a record by naming its collection. Nothing per screen
is written in Swift or Kotlin, so a screen that reads or writes stored data can ship as a bundle
alone.

## The pieces

| Piece | Where | What it does |
| --- | --- | --- |
| The store | `crates/match-data` (Rust, no dependencies) | Files, ids, validation, migrations and queries, once for both apps. One JSON request in, one JSON answer out. |
| `MatchData` | `packages/ios/MatchUIKit/MUData.swift`, `packages/android/.../match/MatchData.kt` | Opens the store, routes each collection to the store or to a native driver, says when a collection changed. |
| Bindings | `data:` on a bundle, `useData` / `useDoc` in `packages/jsx/runtime` | The rows a screen shows, handed in as config `data` before the first render and again on every change. |
| Sending | `send` on a collection, `MatchOutbox` (`MUOutbox.swift`, `MatchOutbox.kt`) | Records that go to the server: kept, retried and asked about by the store, with no screen open. A bundle can bring such collections along (`docs/HOT_FEATURES.md`). |
| Verbs | `data.query`, `data.put`, `data.patch`, `data.delete` | Writes and one-off reads from a bundle. Each answers its `request()`. |

## A schema

One JSON file for both apps (the adopting app compiles it into its core so the two cannot differ):

```json
{
  "collections": [
    { "name": "notes", "kind": "docs", "root": "support", "dir": "notes", "version": 2, "access": "write",
      "fields": { "title": "string", "done": "bool", "tags": "array?" },
      "migrations": [{ "to": 2, "rename": { "old": "title" }, "set": { "done": false } }] },
    { "name": "breadcrumbs", "kind": "log", "root": "documents", "access": "read" },
    { "name": "settings", "kind": "native", "version": 1, "access": "write",
      "prefs": { "metric": { "type": "bool", "default": true, "ios": "ot_metric", "android": "metric" } } }
  ]
}
```

- **`docs`**: one JSON file per record, `<root>/<dir>/<id>.json`, written atomically. An unreadable
  file is moved to `.quarantine/` and reported; it is never returned as an empty record.
- **`log`**: an append-only JSON-lines file per id.
- **`native`**: the rows stay where the platform keeps them, behind a `MatchDataDriver`. The store
  still runs the query, so a query means the same whatever holds the rows. A collection with
  `prefs` needs no driver code: `MatchPrefsDriver` reads and writes each field under the key that
  platform has always used, so nothing moves and the app's own code keeps reading those keys.
- **`version`** only goes up. A record written at an older version is migrated when read
  (`rename`, `set`, `drop`), and written back the next time it is stored.
- **`access`** is what a *bundle* may do: `none`, `read` or `write`. The app's own code is not
  limited. Keep credentials and anything a pushed bundle must never see at `none`. The default is
  `read`, and the host enforces it, not the store.
- `root` defaults to `support` and `dir` to the collection's name. Field types are `string`,
  `number`, `bool`, `array`, `object` and `any`, with `?` for optional.
- A field not named in `fields` is always kept: an older app does not strip what a newer one wrote.

`crates/match-data/README.md` has the request table, the query rules and the file layout.

## In a bundle

```tsx
export default createMatchBundle({
  id: 'settings',
  version: '1.0.0',
  requires: { data: { settings: 1 }, caps: ['data.patch'] },
  data: { prefs: { from: 'settings', id: 'app' } },
  render() {
    const prefs = useDoc<{ metric?: boolean }>('prefs');
    useAction('units', (arg) => { dataPatch('settings', 'app', { metric: arg === 'metric' }); });
    // …
  },
});
```

- A binding with an `id` is one record (`useDoc`, null when there is none); without, it is a list
  (`useData`). `where`, `order`, `limit`, `offset` and `select` are the store's query.
- A string value `$subject.<field>` in a query is replaced by the screen's subject, so a page
  about one trail binds `{ from: 'trails', id: '$subject.id' }`.
- `dataReady(name)` is false in an app without the collection, or one that may not read it. A
  bundle that cannot work without its data says so in `requires.data`, and an app that lacks it
  never loads that build (`docs/OTA_TARGETING.md`).
- `canData(collection, version)` tells whether the app holds a collection at a version.
- A write resolves once it is stored and rejects with the store's message. The binding is handed
  in again by itself; a screen that shows a new value before the answer keeps it in its own state
  until then.

In fixtures, a binding's rows are config: `"config": { "data": { "prefs": { "id": "app", "metric": true } } }`.
No store runs in `fast`, `dump` or Canvas.

## In the app

iOS:

```swift
try MatchData.shared.open(roots: ["documents": …, "support": …, "cache": …], schemaJSON: schema, engine: call)
MatchPrefsDriver.registerAll(schemaJSON: schema)   // every collection with `prefs`
MUDataVerbs.install()
```

Android:

```kotlin
MatchData.open(roots, schemaJson) { request -> /* the store's call */ }
MatchPrefsDriver.registerAll(schemaJson, prefsStore)   // prefsStore: the app's MatchPrefsStore
MatchDataVerbs.install()
```

`engine` is the app's bridge to `match_data::call`. Open the store before any bundle loads: a
bundle's `requires` is checked against what is open.

The app's own code uses the same store: `MatchData.shared.query(["from": "notes", "where": ["done": false]])`,
`put`, `patch`, `delete`. A change by anyone posts `MatchData.changedNotification` (iOS) or calls
the listeners of `MatchData.addListener` (Android) with the collection's name. That is where a
side effect of a changed record belongs, once, instead of in each screen's command handler.

A driver for rows the platform owns:

```swift
final class TrailsDriver: MatchDataDriver {
    func rows() -> [[String: Any]] { … }          // every record, each with its id
    func put(id: String, doc: [String: Any]) throws { … }
    func delete(id: String) throws { … }
}
MatchData.shared.register(driver: TrailsDriver(), for: "trails")
// Android: MatchData.register("trails", TrailsDriver())   (collection first)
// when the platform changes the rows itself:
MatchData.shared.touch("trails")
```

## How a screen gets its rows

1. `build.mjs` writes the bundle's `data` into its meta line (format in [OTA targeting](OTA_TARGETING.md)).
2. The runtime wrapper of a bundle reads that line (iOS `MatchJSXRuntime`, Android
   `MatchDataBinding`), runs the queries and sends config `data` before each update, but only
   when the store's revision or the screen's subject changed.
3. Hosts redraw on a change of the store: `MUAppHostController` and `MUScreenDriver` on iPhone, `MVBundleView` and every host
   of a core on Android (`MatchData.addListener`).

A host that drains no answers (one that calls `perform` without `answer`) still shows bindings;
only `request()`-based writes need the answer path.
