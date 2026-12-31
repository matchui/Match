# Contracts: what a screen, a core and an app say to each other

A screen (JSX), a core (Rust) and two apps (Swift, Kotlin) talk in JSON. Each side is right on its own; the bugs live
between them: a field one side calls `mode` and the other reads as `to`, a word one app has never heard of and quietly
takes for another. Match closes that gap in the ways below, and `match prove` checks all of them.

## 1. A screen cannot send what is not declared

`facts.d.ts` has a type for each screen's commands, from the schema:

```tsx
import type { Emit } from '../../generated/facts';
const emit: Emit<'race'> = emitCommand;

emit('claim', { eventId });   // error: 'claim' needs event_id
```

A wrong name, a missing field and a field nobody declared do not compile. A field that may be left out is listed as
`optional` in the schema. In a component, take `emit: Emit<'race'>`; `emitCommand(` itself and an `emit` typed by hand
are refused, because nothing checks them.

## 2. An app says what it cannot read

The generated Swift and Kotlin readers never put a default in place of something missing in silence. An unknown
command, a missing field, a word that is not in the list: each goes to `MatchContract.onProblem`. Set it once at launch.
Hand it to the monitor, which sends it where crashes and screen errors go ([DEV_SERVER.md](DEV_SERVER.md)):

```swift
MatchContract.onProblem = { MatchMonitor.report("contract", $0) }
```

A command with a dot in its name is an app-wide verb and passes.

## 3. A core's messages are declared once

A core that sends its host messages (the effects of a session) declares them in Rust, with the words a field may hold:

```rust
pub const MESSAGES: Messages = Messages {
    enums: &[EnumDef { name: "AppGps", values: &["off", "high"], doc: "…" }],
    records: &[…],
    unions: &[Union { name: "AppEffect", tag: "e", doc: "…", cases: &[
        Case::new("gps", &[req("accuracy", "accuracy", "AppGps")], "how to run the GPS"),
    ] }],
};
```

Write them into the schema with the writer's `messages(&MESSAGES)`. Then:

- **The core** calls `MESSAGES.check("AppEffect", &effect)` where it queues one, in debug builds: its own tests fail on
  an effect, a field or a word that is not declared.
- **Each app** gets an enum with a case per message and `decode(_:)`. Switch over it and name every case. With no
  `default` and no `else`, a new effect does not build until somebody has decided what the app does with it.

**What the app sends the core** goes in the same table: a second list of unions for `messages_both_ways`. The app then
builds each event with a generated type and `encode()`, and the core calls `check` on what arrives in debug builds. A
misspelt event, or one without its field, no longer reaches a core that drops it without a word.

A `default` there brings the silence back, so `contracts.exhaustive` lists the files where none is allowed.

## 4. Rules that hold whatever happens

Types say the two sides understand each other, not that what they do is right. An app writes down what must always be
true and tests it with random sequences of events (`proptest` in Rust): "the GPS runs while recording", "a restored
hike records again", "distance never goes backwards". Drive the core through a small simulated phone that does what the
effects say, so a promise is checked end to end. A failure comes back as the shortest sequence that breaks the rule.

These are the app's own; Match runs them.

## 5. Proofs: every input, not a sample

Random events find what is likely. For a small rule where one wrong answer is expensive ("arrived", "the race has
started", "the GPS may rest"), prove it for every input there is, NaN and infinity included. Match runs
[Kani](https://model-checking.github.io/kani/) proofs kept next to the code:

```rust
// src/proofs/gate.rs, declared at the end of gate.rs:  #[cfg(kani)] #[path = "proofs/gate.rs"] mod proofs;
#[kani::proof]
fn a_session_never_starts_arrived() {
    let mut g = Gate::new(kani::any(), kani::any());
    assert!(!g.update(kani::any(), kani::any()));
}
```

- **State:** start from any state that meets a written condition (`sound`), and prove that a new value meets it and that
  every step keeps it. Then one step proves a session of any length.
- **Numbers in the promise, not the constant:** `since >= 180.0`, not `since >= STILL_S`. A rule that compares a
  constant with itself stays green when the constant is wrong.
- **Trigonometry, text and lists** are too big for it. Replace a distance with "any number from 0 up" (`kani::stub`), or
  use random events.
- A condition (`kani::assume`) hides inputs. Say why each is true in the app.

Install once: `cargo install --locked kani-verifier && cargo kani setup`. A result is kept until the code changes.

## 6. Break it on purpose: `match break`

A rule that cannot fail is green too. So every rule has at least one small wrong change it must catch, in a file next to
the app's rules, and `match break` tries them all in a copy of the code:

```json
{
  "copy": ["rust", "Shared"],
  "link": ["web/node_modules"],
  "checks": { "session": { "cwd": "rust", "run": ["cargo", "test", "--test", "session_rules"] } },
  "breaks": [
    { "caught": "session", "name": "a resume leaves the GPS off", "file": "rust/core/src/session.rs", "from": "self.gps(true);", "to": "" }
  ]
}
```

Run it when you add or change a rule, and before a release (`--only <text>` for one). It fails when a check stays green on
broken code, when the check fails on good code, and when the change does not even compile. `match prove` only looks that
each break still fits the code. The best breaks are the bugs that were really shipped.

## 7. The JSON between the server and the apps

A server change cannot break an app that is already in the stores, and nobody notices until its users do. Declare the
shapes the server sends and takes, once:

```json
{
  "types": { "Hike": { "fields": { "id": "string", "note?": "string|null", "points": "[Point]" } } },
  "endpoints": { "GET /api/hikes/:id": { "response": "Hike", "swift": { "reads": "HikeDTO" }, "kotlin": { "reads": "HikeDto" } } }
}
```

`contracts.api` names a config (its format is at the top of `packages/dev/api-contract.mjs`), and the check compares:

- **the clients:** what a Swift, Kotlin or TypeScript type needs is always sent, never null, and its words are known;
- **samples:** the apps' real types, compiled without a native build, read every answer the schema allows;
- **the shipped apps:** nothing that a released version relies on has changed. A break on purpose needs a reason;
- **the server:** the answers of its own tests fit the schema, and every covered endpoint gave one.

After a release, write the new baseline: `node match/packages/dev/api-contract.mjs --shipped "ios 1.2, android 0.4"`.

## 8. A protocol, in every state

An upload queue, a sync or a handshake breaks where nobody looks: the app is killed between two writes, the reply is
lost, somebody else signs in. Random events rarely hit that spot. Describe the protocol as a small model and let
`crates/match-check` (a dev-dependency) visit every state it can reach:

```rust
let graph = explore(&Upload::new(), 1_000_000).unwrap(); // the shortest steps to a broken rule, or none
graph.always_reaches().unwrap();                         // from every state it can still end well
let traces = graph.cover();                              // every kind of step, to replay on the real code
```

- Bound it: one or two items, two crashes, two lost replies. More states than the limit is a failure, never a pass.
- **Replay the traces on the real Swift and Kotlin code.** Without that, the model proves only itself.
- Turn each protection off in the model once and see `explore` find the hole.
- Write at the top of the model what it leaves out.

Run it as one of the `rules`.

## 9. What is stored is read back

A session that survives a restart is written by one piece of code and read by another. `match_contract::stored` declares
the record once: `Stored::check` holds the writer to it and `check_reader` the reader, both in debug builds. A field that
is written and never read, or read and never written, fails the core's tests.

- Destructure the session once in a function that names every field, with no `..`: a new field does not build until
  someone says whether it is stored.
- Test with two phones under the same random events, one killed and restored: they must end alike.
- `damaged` and `cuts` give every small way a file can be broken. Restoring must not panic, nor refuse the rest.
- Let the app store the core's text whole. A format of its own loses each new field.
- Keep a file of each older format, and restore it in the tests.

## `match prove`

```
match prove            everything
match prove --fast     what only reads files (a few seconds: for the commit hook)
match prove --only hosts,swift
```

| check | what it proves |
| --- | --- |
| `types` | every screen compiles, and none sends a command unchecked |
| `generated` | the generated types are the ones the schema gives |
| `recorded` | every command in the saved vectors is declared, with its fields |
| `hosts` | every command is handled in both apps, or listed with the reason it is not |
| `exhaustive` | the files that handle a core's messages name every case |
| `swift`, `kotlin` | a sample of every command and message, whole and with each field missing, through the real generated reader: read in full, or reported |
| `rules` | the app's own rules, on random events |
| `proofs` | the app's Kani proofs, on every input |
| `api` | the server's JSON is what the apps read, the ones in the stores included |
| `breaks` | the changes of `match break` still fit the code |

A check that cannot run here (no Swift compiler, no Kotlin compiler in the Gradle cache) prints `NOT RUN` and why.

In `match.config.json`:

```json
"contracts": {
  "hosts": { "swift": ["App"], "kotlin": ["android/app/src/main/java"] },
  "unhandled": "match-screens/unhandled-commands.json",
  "exhaustive": [
    { "file": "App/Effects.swift" },
    { "file": "App/Session.swift", "on": ["effect"] }
  ],
  "proofs": [
    { "name": "the core, for every input", "cwd": "rust/core", "args": ["--lib"], "inputs": ["rust/core/src", "rust/core/Cargo.toml"] }
  ],
  "api": "Shared/api-schema/check.json",
  "breaks": "contracts-breaks.json",
  "rules": [
    { "name": "a session, under random events", "cwd": "rust", "run": ["cargo", "test", "--test", "session_rules"], "env": { "PROPTEST_CASES": "400" } }
  ]
}
```

- `unhandled`: `{ "<screen>": { "<command>": { "ios" | "android": "why nobody can send it there" } } }`. An entry for a
  command that is handled is an error, so the list only shrinks or is argued for.
- `exhaustive`: a whole file, or only its switches on the names in `on`.
- `proofs`: what `cargo kani` runs. `inputs` are the files the proofs depend on: list all of them, or leave it out and
  they run every time.

## What this does not prove

That the reason in `unhandled` is still true, that a handler does the right thing, or how a screen looks. `hosts` looks
for the command's name in the files that host the screen: it finds a command nobody mentions, not one handled wrongly.
A proof covers the function it calls, under the conditions it assumes; not the code around it, nor what the phone's
sensors do.
