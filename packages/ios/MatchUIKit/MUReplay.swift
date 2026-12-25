import Foundation

/// What was done on a screen, to go with a feedback report: the facts it was given, the taps, the answers. Whoever reads
/// the report can then run the same thing again (`match replay`). docs/REPLAY.md
///
/// It holds personal details, so it stays in memory, only for the screens that are open, and leaves this type only through
/// `take`: every value masked (packages/jsx/replay/redact.js), or with the values when the person chose to send them. If the
/// masking cannot run, there is no replay.
///
///     MatchReplay.start()
///     AppDevFeedback.replay = { MatchReplay.take(state: $0) }
///
/// The Swift twin of MatchReplay.kt.
@MainActor
public enum MatchReplay {
    /// Records the screens that open from now on.
    public static func start() { MatchTape.recording = true }

    /// Stops, also for the screens that are open, and forgets what was recorded.
    public static func stop() { MatchTape.recording = false }

    /// The replay of the screen in front as JSON; of one that failed in the last five minutes, before that. `state`: with the
    /// values in it, only when the person asked for that. What is named like a password is masked either way.
    public static func take(state: Bool = false) -> String? {
        guard let tape = MatchTape.current()?.json(state: state),
              let redactor = try? MatchJSXRuntime(script: MURedactor.code, expectedId: MatchTape.redactor, initialUpdate: false) else { return nil }
        let out = redactor.screenJSON(tape)
        guard !redactor.hasFaulted, (5...MatchTape.limit * 2).contains(out.count) else { return nil }
        return String(data: out, encoding: .utf8)
    }
}
