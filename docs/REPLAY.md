# Replays in feedback reports

A report says what a person saw. A replay says how they got there: the facts the screen had, what they tapped, what came
back, in order. Whoever fixes it runs the same thing again, sees it fail, fixes the screen, sees it pass, and keeps it as a
test.

## Turning it on

The app decides. Without these lines nothing is recorded.

```swift
MatchReplay.start()
AppDevFeedback.replay = { MatchReplay.take() }
```

```kotlin
MatchReplay.start(engine = MatchQuickJs::boot)
AppDevFeedback.replay = MatchReplay::take
```

`MVBundleView`, `MVCoreSource` (for a core that gives its `source`) and every `MatchJSXRuntime` then record by themselves.
The recording is kept in memory only, for open screens, at most 200,000 characters or 400 steps of each. Older steps fall
off, but the facts and config they left behind stay.

The person sees "Your steps on this screen" under "What's sent", can read exactly what goes, and can leave it out.

## Masking

The recording holds personal details, so they are masked **on the phone, before anything is sent**. One file does it for both
phones, `packages/jsx/replay/redact.js`. If it cannot run, there is no replay.

It works the other way round from a list of sensitive fields: everything is masked unless it is known to be harmless. A field
nobody thought of is covered too.

| Kept | Because |
| --- | --- |
| Words the screen's own code has in quotes (`"recording"`) | They are the app's, and the screen compares with them |
| Field names the code reads, true, false, null, whole numbers up to 20 | They decide what is drawn |
| The size, colour scheme and language of the phone, what the app can do | They are in the report anyway |

| Masked | As |
| --- | --- |
| Text | As long, in the same script: `Anna Lind` is `Xxxx Xxxx`, `สมชาย` is `กกกก` |
| Numbers | As many digits before and after the point |
| Links | `https://example.com/…` |
| Recent times | All moved by the same number of weeks, so the time between them stays |
| Older dates, such as a birthday | A day in 1970 or so |
| Fields named like a password, token or PIN | `********`, whatever its length |

The same value gets the same mask everywhere in one replay, so a tap on a row still finds its row. The masks are counted out,
not computed from the value, and start anew each time: they cannot be worked back.

`start(keep: ["km", "status"])` lets fields through by name when a bug needs the real value. Only name what says nothing about
a person.

**What masking does not hide:** how long a text was, how many things there were, and the time between two moments. If the facts
hold the present time, moved dates can be moved back. A value that happens to be a word in the screen's code stays. **The
screenshot in the report is not masked:** the person sees it and draws on it before it goes.

## Running one

```sh
node match/bin/match.mjs replay .match-dev/feedback/<id>/replay.json
node match/bin/match.mjs replay replay.json --write no_owner     # once it is fixed: keep it as a fixture case
```

It says what each step did and which one fails, on the bundle built here. `--write` refuses when a fixture case would end on
another screen: a case has one set of facts, and all its taps before its events. Keep the replay file then.

A masked replay cannot show a bug that needs the real value, such as one name that breaks a line. It then runs to the end, and
the command says so.

## Not covered

- **Crash reports** (`autoReportCrashes`) carry no replay: the recording is gone with the app. A screen that throws and is
  replaced is covered: its replay is the one that goes for the next five minutes.
- Slots and native screens. Only what goes through the bundle is recorded.
- Reports go as `matchReplay`, a JSON string. The dev server keeps it; any other server has to store the field.
