# match-data

Match Data is one document store that the iOS app and the Android app both link, so the
storage rules (file layout, atomic writes, schema checks, migrations, queries) are written
once in Rust instead of twice in Swift and Kotlin.

No dependencies, no `unsafe`, portable `std` only. The whole surface is one function:

```rust
pub fn call(request_json: &str) -> String;
```

A request is a JSON object with an `op`. A response is `{"ok":true, …}` or
`{"ok":false,"error":"<message>"}`. Nothing panics on bad input. `Store` (`Store::open`,
`Store::handle`) is the same thing without the process-wide instance, for tests.

## Opening

```json
{"op":"open",
 "roots":{"documents":"/abs/path","support":"/abs/path","cache":"/abs/path"},
 "schema":{"collections":[
   {"name":"notes","kind":"docs","root":"support","dir":"notes","version":2,"access":"write",
    "fields":{"title":"string","count":"number?","done":"bool","tags":"array?","meta":"object?","x":"any?"},
    "migrations":[{"to":2,"rename":{"old":"new"},"set":{"done":false},"drop":["legacy"]}]},
   {"name":"breadcrumbs","kind":"log","root":"documents","ext":"jsonl"},
   {"name":"settings","kind":"native"}
 ]}}
```

| Key | Meaning | Default |
| --- | --- | --- |
| `name` | Collection name, unique | required |
| `kind` | `docs` (one JSON file per record), `log` (one JSON-lines file per id), `native` (rows live in the app; the store only knows the name, version and fields and keeps a revision) | required |
| `root` | A key of `roots`; root paths must be absolute | `support` |
| `dir` | Relative directory under the root, no `..` | the name |
| `ext` | File extension | `json`, `jsonl` for a log |
| `version` | Schema version of the records, 1 or more | `1` |
| `access` | `none`, `read` or `write`. Not enforced here; `open` returns it so the caller can | `read` |
| `fields` | `name: type`, type one of `string number bool array object any`, `?` = may be absent or null | none |
| `migrations` | `{to, rename, set, drop}` steps, `to` in `2..=version` | none |

`open` answers `{"ok":true,"collections":{"notes":{"version":2,"kind":"docs","access":"write"}, …}}`
and touches no file. Opening again replaces the store and restarts the revisions; a schema
that is refused leaves the store as it was.

## Requests

| Request | Response |
| --- | --- |
| `{"op":"get","c":C,"id":ID}` | `{"ok":true,"doc":{…}}` or `"doc":null` |
| `{"op":"put","c":C,"id":ID,"doc":{…}}` | `{"ok":true,"rev":N}`. Replaces the record |
| `{"op":"patch","c":C,"id":ID,"doc":{…}}` | `{"ok":true,"rev":N}`. Shallow merge, `null` removes a key, creates a missing record. `id` and `_v` in the patch are ignored |
| `{"op":"delete","c":C,"id":ID}` | `{"ok":true,"rev":N,"existed":true\|false}` |
| `{"op":"ids","c":C}` | `{"ok":true,"ids":[…sorted…]}` |
| `{"op":"apply","c":C,"put":[{"id":…,…}],"delete":[ids]}` | `{"ok":true,"rev":N,"put":P,"deleted":D}`. A batch as one change: every put is checked first (an invalid one is named and nothing is written; a disk error part way keeps what was written), then all are written and deleted, and the revision goes up once. A put replaces its record |
| `{"op":"query","c":C,"q":{…}}` | `{"ok":true,"rows":[…]}`, or `{"ok":true,"doc":{…}\|null}` when `q.id` is set |
| `{"op":"eval","rows":[…],"q":{…}}` | The same as `query`, over the caller's rows. Works before `open` |
| `{"op":"append","c":C,"id":ID,"line":V}` | `{"ok":true,"rev":N}`. Log only |
| `{"op":"lines","c":C,"id":ID,"from":0,"limit":500}` | `{"ok":true,"lines":[…],"next":I,"bad":K}`. Log only |
| `{"op":"touch","c":C}` | `{"ok":true,"rev":N}`. Any kind |
| `{"op":"revs"}` | `{"ok":true,"revs":{"notes":3, …}}` |

| `{"op":"declare","bundle":B,"stamp":N,"collections":[…]}` | `{"ok":true,"collections":{…}}`. Opens a bundle's own collections, `<bundle>.<a-z0-9_>`, all or none (see Sending) |
| `{"op":"context","account":A\|null,"facts":{…}}` | `{"ok":true}`. Who is signed in and the `$fact.` values, in memory only |
| `{"op":"due","now":MS,"kick":false}` | `{"ok":true,"sends":[{"c","id","gen","method","path","auth","body"}],"next":MS\|null,"changed":[C…]}`. The requests to make now, at most 8 |
| `{"op":"sent","c":C,"id":ID,"gen":G,"now":MS,"status":S,"answer":{…}\|null}` | `{"ok":true,"rev":N,"state":"sent"}`. How one ended; status 0 is no connection |

- Before `open`, everything but `open` and `eval` answers `not open`.
- `get put patch delete ids query` need a `docs` collection and `append lines` a `log` one,
  otherwise `<op> is not supported on a <kind> collection`. An unknown collection answers
  `unknown collection <name>`.
- Revisions are in-memory counters from 0, bumped by every successful
  `put patch delete append touch` (a `delete` of a record that was not there included).
- `put` and `patch` check the resulting record against `fields`: a missing required field
  or a wrong type is an error naming the field, and nothing is written. Fields that are not
  declared are always allowed and kept.
- A response to `get`, `query` or a failed `patch` carries `"quarantined":["<id>", …]` when
  files were quarantined during that request (see below). The key is absent otherwise.
- `lines`: indexes count every complete line of the file, unparsable ones included. `bad`
  counts the unparsable lines met from `from` on. A last line with no newline yet is neither
  returned nor counted. `next` is the index after the last line returned when `limit` stopped
  the read, otherwise the number of complete lines in the file.

## Sending

A `docs` collection may have a `send`: `{to, body, take, retrySec, retryMaxSec, againSec, until, forSec}`
(the meaning of each is in `docs/HOT_FEATURES.md`). `to` must fit one of the schema's `endpoints`
(`{"to":"POST /api/x/{id}","auth":true,"facts":["fix"]}`), and `body` may only use that endpoint's facts.

Every `put`, `patch` and `apply` on it gives the record a new `_send`: `state`, `gen` (one up per
change), `at` (when it is due, ms), `account`, `sentAt`, `since`, `tries`, `status`, `error`. The
caller's own `_send` is ignored. Those requests take an `account`, whose record it then is. The store
never uses the network or a clock: the host calls `due` and `sent`.

A bundle's collection is kept in `<support>/bundle-data/<name>/` and its declaration in
`<support>/bundle-data/declared.json`, which `open` reads. One that no longer fits the schema is left
on disk and named in the `skipped` of the `open` answer.

## Query

```json
{"where":{"isSaved":true,"stats.km":{"gte":5,"lt":20},"name":{"contains":"ridge"},
          "kind":{"in":["a","b"]},"photo":{"exists":true},"owner":{"ne":"me"}},
 "order":["-dateAdded","name"], "offset":0, "limit":50, "select":["name","stats.km"]}
```

- `where`: every entry must hold. A dotted key walks nested objects (a key that literally
  contains the dots wins). A value that is not an object is equality; an object is a set of
  operators that must all hold (so equality with an object is `{"eq":{…}}`).
  - `eq`, `ne`: deep equality, object key order ignored, `1` equals `1.0`, a missing field
    equals `null`.
  - `gt`, `gte`, `lt`, `lte`: number with number, string with string (by code point). A
    missing field or another type never satisfies them.
  - `in`: equal to any element. `contains`: a string containing the operand, case-insensitive,
    or an array with an element equal to the operand. `exists`: `true` = present and not
    null.
  - An unknown operator, an empty operator object or an unknown key of `q` is an error.
- `order`: a string or an array; `-` = descending. Numbers numerically, strings by code
  point, `false` before `true`, different types by rank (number, string, bool, other).
  Missing and null values come last in both directions. Ties, and no `order`, fall back to
  ascending `id`.
- `offset`, then `limit`.
- `select`: only those fields plus `id`; `stats.km` gives `{"stats":{"km":…}}`.
- `id`: answer with that one record as `doc`; `where`, `order`, `offset`, `limit` are
  ignored, `select` applies.

## Files

- A record of a `docs` collection is `<root>/<dir>/<file id>.<ext>`: one compact JSON
  object. A log is `<root>/<dir>/<file id>.<ext>`: one compact JSON value per line.
- An id is any non-empty string of at most 200 bytes. The file id is the id with every byte
  outside `[A-Za-z0-9._-]` written as `%XX` (uppercase hex), and a leading `.` written as
  `%2E`: `local:abc` is `local%3Aabc.json`, `..` is `%2E..json`. Listing reads names back;
  files that are not `*.<ext>`, start with `.`, or are not exactly what an id encodes to
  (`%3a`, `%41`) are ignored.
- A stored record carries `"id"` (always the one its file name says) and `"_v"`, the
  collection version it was written at.
- Writes are atomic: `<file>.tmp-<pid>-<counter>` in the same directory, flushed and
  synced, then renamed over the target. Directories are created on the first write.
- Migrations run on read: a record whose `_v` (absent = 1) is below the collection version
  gets every migration with `to` above its `_v`, in order of `to`; within one, `rename`
  (only when the old key is there and the new one is not), then `set` (only absent keys),
  then `drop`. Reads return the migrated form and never write it; the next `put` or `patch`
  of that record stores it. A record with a higher `_v` (a newer app wrote it) is returned
  as is and keeps its `_v` when written.
- A file that cannot be parsed (not UTF-8, not JSON, not an object, `_v` not a positive
  integer) is moved to `<dir>/.quarantine/<file name>` (then `<file name>.1`, `.2`, … so
  nothing is ever overwritten or deleted) and the response reports its id. It is never
  returned as an empty record. If it cannot be moved, the request fails.
- By default other code may write the same files. The directory is listed on every query, and a parsed
  record is reused only while its file's modification time and length are unchanged and the
  file had been still for two seconds when it was read.

- A docs collection with `"cacheQueries": true` relies on every writer using this store or
  issuing `touch` after external changes. Cached records skip file metadata checks. The JSON
  API caches two successful list responses per collection (up to 2 MiB each, query key up to
  4 KiB). A revision change clears those responses. A `touch` clears parsed records too.
  Errors and quarantine reports always bypass the response cache.

  Native screen bindings use the internal `binding` operation for readable document lists.
  A clean read returns the encoded row array directly. It shares the cached rows with
  `query`, which wraps them in the usual response object. Errors and quarantine reports
  keep their normal response object so the host can report them.

## Tests

`cargo test` (and `cargo clippy --all-targets`). Tests work in unique directories under the
system temporary directory and remove them.
