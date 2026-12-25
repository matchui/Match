# Audio

One player for the whole app, shared by every screen: a podcast, an audio lesson, a guided walk, music. It plays on when
the phone is locked and when the screen that started it is closed or replaced by a newer bundle. On iPhone it is an
`AVPlayer`, on Android the platform's `MediaPlayer` and `MediaSession`; neither needs a library.

The phone owns the player and the queue. A bundle steers it and draws it.

## In a bundle

```tsx
import { audio, canAudio, clock, useAudio } from 'match-jsx/audio';

function Player({ episode }) {
  const a = useAudio();
  useAction('play', () => (a.item?.id === episode.id ? audio.toggle() : audio.play(episode, { from: episode.heardTo })));
  useAction('back', () => audio.skip(-15));
  return (
    <Col>
      <Text v={`${clock(a.position)} / ${clock(a.duration)}`} />
      <Button action="back">{lit('15')}</Button>
      <Button action="play">{lit(a.playing ? 'Pause' : 'Play')}</Button>
    </Col>
  );
}
```

`canAudio()` is false in an app that was built without the player: show something else there. To never send the bundle to
such an app at all, put `requires: { caps: ['audio.load'] }` in it.

| Call | Does |
| --- | --- |
| `audio.play(item \| items, { index, from, paused })` | Plays one thing or a queue. What is already loaded goes on where it is, unless `from` (seconds) says otherwise. Rejects when an address is not allowed |
| `resume`, `pause`, `toggle`, `stop` | `stop` empties the queue and leaves the lock screen |
| `seek(to)`, `skip(by)` | Seconds of the recording, kept inside it |
| `next`, `previous` | `previous` goes to the start first when more than 3 s were heard |
| `rate(1.5)` | 0.5 to 3, the pitch stays, and it lasts until changed or the app ends |
| `sleep(20)`, `sleep('end')`, `sleep(0)` | Pauses after so many minutes, or when this item ends; 0 turns it off |

An item is `{ id, url, title, artist?, album?, artwork?, duration? }`. The `id` names the recording whatever its address:
ask for the same `id` with another `url` (it was downloaded meanwhile) and it goes on where it was. Two kinds of address
are allowed: `https://…`, and `app:<path>` for a file of the app's own (Application Support, then the app's resources on
iPhone; the files folder, then the assets on Android). `duration` is a hint, used until the recording is loaded.

`useAudio()` gives `phase` (`idle`, `loading`, `ready`, `buffering`, `ended`, `error`), `playing` (what a play button
shows, also while it loads), `position`, `duration`, `progress`, `rate`, `item`, `index`, `count`, `sleep`, `sleepAtEnd`
and `error`.

**It is quiet.** The phone answers when something changes, and every ten seconds while it plays. In between, the position
is worked out from the time and the speed. The component that calls `useAudio()` draws again every 500 ms while it plays, so
call it in the small component that shows the time; a play button takes `useAudio({ every: null })`.

**Where someone was is yours to keep.** The player forgets when the app ends. The app can keep it in `onChange` (below), or
the bundle in its own data; give it back as `from`.

## In the app

iPhone: add the `MatchAudio` target (`packages/ios`) and, in Info.plist, `UIBackgroundModes` with `audio`.

```swift
MatchAudio.shared.onChange = { keepPlace(MatchAudio.shared.item?.id, MatchAudio.shared.position) }
MatchAudio.shared.localFile = { downloads.file(for: $0.id) }
MatchAudio.shared.install(back: 15, forward: 30)      // at launch
```

Android: add the source folder `packages/android/src/audio/kotlin`, and to the manifest:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />
<application>
    <service android:name="match.MatchAudioService" android:exported="false" android:foregroundServiceType="mediaPlayback" />
</application>
```

```kotlin
MatchAudio.onChange = { keepPlace(MatchAudio.item?.id, MatchAudio.position) }
MatchAudio.localFile = { downloads.file(it.id) }
MatchAudio.install(this, look = MatchAudioLook(icon = R.drawable.ic_note, channel = getString(R.string.playback)))   // Application.onCreate
```

Google Play asks for a declaration of the `mediaPlayback` service type when the app is submitted.

- `speech` (true by default) is for spoken word: the lock screen skips 15 s back and 30 s on, and another app's spoken prompt
  pauses it. `speech: false` is for music: next and previous, and it plays on more quietly under a short sound.
- `hold()` and `release()`: quiet while the app says something itself (a word read aloud), then on again.
- `load`, `play`, `pause`, `seek`, … are there for native code too. All of it runs on the main thread.
- An app that already ships ExoPlayer can keep it: implement `MatchAudioEngine` and pass it to `install(engine = …)`.

**Which hosts can draw it.** `useAudio()` waits for answers from the phone, so the screen must run where its answers arrive:
`MUAppHostController` (iPhone) and `MVAppHost` and `MVBundleView` (Android) do this. In a screen that a native core draws (`MUScreenDriver`, `MVCoreSource`) the buttons
work, but `useAudio()` does not follow the player.

**An `onCommand` of your own** must return true for what it performed. If it performs `audio.skip` and returns false, Match performs
it too, and it skips twice.

## What it does by itself

| When | It |
| --- | --- |
| A phone call, or another app plays for a moment | Pauses, and goes on after if the system says it may; not if the person paused meanwhile |
| Another app takes the sound for good (Android) | Pauses |
| Headphones pulled out, Bluetooth gone | Pauses |
| The end of an item | Plays the next one; after the last, `ended`, and `play` starts it again |
| An error | Keeps the place; `play` opens it again there. It does not try again by itself, and does not skip to the next |
| Paused for ten minutes (Android) | Lets the service go. The notification stays, and plays on as long as the system keeps the app; once it has ended the app, the place is only where the app kept it |

## Against Fang's own players

Fang (`readthai`) has two: `PodcastPlayer.swift` on AVPlayer and `Playback.kt` on Media3.

| Fang does | Here |
| --- | --- |
| Play, pause, seek, skip 15/30, speed, sleep timer in minutes | Yes |
| Lock screen, headset buttons, artwork | Yes |
| Calls, headphones pulled out | Yes |
| Swap the stream for the downloaded file at the same place | Yes: the same `id`, or `localFile` at the next opening |
| Quiet while a word is spoken | Yes: `hold` and `release` (Fang lowers the volume; this pauses) |
| Keep the place, count listening time | Through `onChange`, in the app; at a change and every 10 s, not every 5 s |
| Bring the last episode back, paused, at launch | `load(…, from:, play: false)` with the place the app kept |
| Download episodes | No, still the app's |
| A queue, sleep at the end of an item | More than Fang has |
| A native scrubber that follows the finger | Not part of this; `seek` when it is let go |
| Media3's cache, its Wi-Fi lock, HLS and DASH handling, retries | No: `MediaPlayer` buffers less and gives up sooner. Bring ExoPlayer as the engine where that matters |
| Android Auto, Wear, a browsable library | Neither |

## How it is made

`packages/jsx/audio/machine.mjs` holds the rules: what each thing that happens changes, and what the player must then do.
`AudioMachine.swift` and `MatchAudioMachine.kt` are the same rules, because playback goes on with no JavaScript running.
All three run `packages/jsx/audio/vectors.json`. To change a rule: change `machine.mjs`, run
`node packages/jsx/audio/vectors.mjs`, then change the other two until their tests pass.

The verbs are `audio.load`, `play`, `pause`, `toggle`, `stop`, `seek`, `skip`, `next`, `prev`, `rate`, `sleep` and
`audio.watch`. `watch` carries the number of the state the bundle has; the phone keeps the question until it has another, then
answers with all of it. A question from a closed screen is let go after two minutes.

`packages/jsx/audio/phone.mjs` is a phone with a simulated player, for the tests of a bundle that plays: see
`packages/jsx/test/audio.test.mjs`.
