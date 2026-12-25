# Replays in feedback reports

A report says what a person saw. A replay says how they got there: the facts the screen had, what they tapped, what came
back, in order. Whoever fixes it runs the same thing again, sees it fail, fixes the screen, sees it pass, and keeps it as a
test.

## Turning it on

The app decides. Without these lines nothing is recorded.

```swift
MatchReplay.start()
AppDevFeedback.replay = { MatchReplay.take(state: $0) }
```

```kotlin
MatchReplay.start(engine = MatchQuickJs::boot)
AppDevFeedback.replay = MatchReplay::take
```

`MVBundleView`, `MVCoreSource` (for a core that gives its `source`) and every `MatchJSXRuntime` then record by themselves.
The recording is kept in memory only, for open screens, at most 200,000 characters or 400 steps of each. Older steps fall
off, but the facts and config they left behind stay. One that is larger than that by itself is left out.

Screens that open after `start` are recorded. `stop()` ends it for every screen, also the open ones, and forgets what was there.

## What the person chooses

Under "What's sent" in the report:

| | At first | |
| --- | --- | --- |
| Send my steps | on | What was tapped and in which order. **Every value is masked.** |
| Include what the screen showed | **off** | The values too, as they were. |

They can read exactly what goes before it goes. The second one is off again for every new report.

## Masking

It happens **on the phone, before anything is sent**. One file does it for both phones, `packages/jsx/replay/redact.js`. If
it cannot run, there is no replay.

It does not try to tell which values are harmless: that is a guess, and a wrong one sends somebody's name. Everything goes:

| Masked | As |
| --- | --- |
| Text | As long, in the same script: `Anna Lind` is `Xxxx Xxxx`, `สมชาย` is `กกกก` |
| Numbers | 0 |
| Yes and no | no |
| Dates | 2000-01-01 |
| Links | `https://example.com/…` |

What stays: field names the screen's code reads, how long lists and texts are, the same text in two places (so a tap on a row
still finds its row), what is empty, words of the screen's own code in action names and errors, the phone's size, colour scheme
and language, and what the app can do. The masks are counted out, not computed from the value.

**With the values included, only what is named like a password, PIN or token is masked.** Treat such a report as personal data: it
says `"masked": false`, and the dev inbox says so too.

**The screenshot in the report is not masked** in either case: the person sees it and draws on it before it goes.

## Running one

```sh
node match/bin/match.mjs replay .match-dev/feedback/<id>/replay.json
node match/bin/match.mjs replay replay.json --write no_owner     # once it is fixed: keep it as a fixture case
#                                                  --with-state if it holds real values: fixtures go into git
```

It says what each step did and which one fails, on the bundle built here. `--write` refuses when a fixture case would end on
another screen: a case has one set of facts, and all its taps before its events. Keep the replay file then.

A masked replay shows the steps, and repeats what does not depend on the values, such as a tap nobody handles. A screen that
branches on a value (`status === "done"`) takes another way, and the command says so. When that is not enough, ask the person
to send the report again with what the screen showed.

## Not covered

- **Crash reports** (`autoReportCrashes`) carry no replay: the recording is gone with the app. A screen that throws and is
  replaced is covered: its replay is the one that goes for the next five minutes.
- Slots and native screens. Only what goes through the bundle is recorded.
- Reports go as `matchReplay`, a JSON string. The dev server keeps it; any other server has to store the field.
