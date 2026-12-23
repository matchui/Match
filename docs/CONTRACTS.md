# Contracts: what a screen, a core and an app say to each other

A screen (JSX), a core (Rust) and two apps (Swift, Kotlin) talk in JSON. Each side is right on its own; the bugs live
between them: a field one side calls `mode` and the other reads as `to`, a word one app has never heard of and quietly
takes for another. Match closes that gap in four ways, and `match prove` checks all of them.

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
Show it on screen in a debug build, log it in a release:

```swift
MatchContract.onProblem = { problem in … }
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

A `default` there brings the silence back, so `contracts.exhaustive` lists the files where none is allowed.

## 4. Rules that hold whatever happens

Types say the two sides understand each other, not that what they do is right. An app writes down what must always be
true and tests it with random sequences of events (`proptest` in Rust): "the GPS runs while recording", "a restored
hike records again", "distance never goes backwards". Drive the core through a small simulated phone that does what the
effects say, so a promise is checked end to end. A failure comes back as the shortest sequence that breaks the rule.

These are the app's own; Match runs them.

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
| `rules` | the app's own rules |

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
  "rules": [
    { "name": "a session, under random events", "cwd": "rust", "run": ["cargo", "test", "--test", "session_rules"], "env": { "PROPTEST_CASES": "400" } }
  ]
}
```

- `unhandled`: `{ "<screen>": { "<command>": { "ios" | "android": "why nobody can send it there" } } }`. An entry for a
  command that is handled is an error, so the list only shrinks or is argued for.
- `exhaustive`: a whole file, or only its switches on the names in `on`.

## What this does not prove

That the reason in `unhandled` is still true, that a handler does the right thing, or how a screen looks. `hosts` looks
for the command's name in the files that host the screen: it finds a command nobody mentions, not one handled wrongly.
