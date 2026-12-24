import Foundation

/// What was done on a screen, to go with a feedback report: the facts it was given, the taps, the answers. Whoever reads
/// the report can then run the same thing again (`match replay`). docs/REPLAY.md
///
/// It holds personal details, so it stays in memory, only for the screens that are open, and leaves this type only through
/// `take`, with those details masked (packages/jsx/replay/redact.js). If they cannot be masked, there is no replay.
///
///     MatchReplay.start()
///     AppDevFeedback.replay = { MatchReplay.take() }
///
/// The Swift twin of MatchReplay.kt.
@MainActor
public enum MatchReplay {
    private static var keep: [String] = []

    /// Records from now on. `keep` names fields that go as they are because they say nothing about a person ("km",
    /// "status"); a password is masked whatever it says.
    public static func start(keep: [String] = []) {
        self.keep = keep
        MatchTape.recording = true
    }

    /// Stops, and forgets what was recorded.
    public static func stop() {
        MatchTape.recording = false
        MatchTape.forget()
    }

    /// The replay of the screen in front, masked, as JSON; of one that failed in the last five minutes, before that.
    public static func take() -> String? {
        guard let tape = MatchTape.current()?.json(keep: keep),
              let redactor = try? MatchJSXRuntime(script: MURedactor.code, expectedId: MatchTape.redactor, initialUpdate: false) else { return nil }
        let out = redactor.screenJSON(tape)
        guard !redactor.hasFaulted, (5...MatchTape.limit * 2).contains(out.count) else { return nil }
        return String(data: out, encoding: .utf8)
    }
}
