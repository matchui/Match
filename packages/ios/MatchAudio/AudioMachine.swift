import Foundation

// The rules of packages/jsx/audio/machine.mjs in Swift: the queue, where it is, and what each thing that happens changes.
// No player and no clock in here; AudioMachineTests.swift runs the shared vectors.json.

/// One recording. `url` is https, or `app:<path>` for a file of the app's own.
public struct MatchAudioItem: Equatable, Sendable {
    /// Names it for good, whatever its address.
    public var id: String
    public var url: String
    public var title: String
    public var artist: String
    public var album: String
    public var artwork: String
    /// Seconds; 0 while unknown.
    public var duration: Double

    public init(id: String, url: String, title: String = "", artist: String = "", album: String = "", artwork: String = "", duration: Double = 0) {
        self.id = id
        self.url = url
        self.title = title
        self.artist = artist
        self.album = album
        self.artwork = artwork
        self.duration = duration
    }
}

public enum MatchAudioPhase: String, Sendable { case idle, loading, ready, buffering, ended, error }

/// What the platform player must do.
enum AudioDo: Equatable {
    case open(MatchAudioItem, at: Double, play: Bool, rate: Double)
    case play(rate: Double)
    case pause
    case seek(Double)
    case rate(Double)
    case stop
}

/// `now` is milliseconds and only ever compared with itself.
struct AudioMachine {
    private(set) var queue: [MatchAudioItem] = []
    private(set) var index = 0
    /// Meant to be playing: also while it loads or buffers.
    private(set) var playing = false
    private(set) var phase = MatchAudioPhase.idle
    private(set) var duration = 0.0
    private(set) var rate = 1.0
    private(set) var error: String?
    private(set) var sleepAt: Double?
    private(set) var sleepAtEnd = false
    /// Stopped by a call or another app, and to go on when that is over.
    private(set) var held = false
    private var pos = 0.0
    private var at = 0.0

    /// Back to the start, not to the item before, when more seconds than this were heard.
    private static let restartAfter = 3.0

    var item: MatchAudioItem? { queue.indices.contains(index) ? queue[index] : nil }

    func position(_ now: Double) -> Double {
        let p = playing && phase == .ready ? pos + max(0, now - at) / 1000 * rate : pos
        return duration > 0 ? min(p, duration) : p
    }

    private mutating func anchor(_ to: Double, _ now: Double) {
        pos = duration > 0 ? min(max(0, to), duration) : max(0, to)
        at = now
    }

    private mutating func open(_ i: Int, _ from: Double, _ go: Bool, _ now: Double) -> [AudioDo] {
        index = i
        let it = queue[i]
        // The app's word for the length is not taken when it says the place asked for is past the end.
        duration = it.duration > max(0, from) ? it.duration : 0
        phase = .loading
        error = nil
        held = false
        playing = go
        anchor(from, now)
        return [.open(it, at: pos, play: go, rate: rate)]
    }

    // MARK: the person and the app

    mutating func load(_ items: [MatchAudioItem], index start: Int, from: Double?, play go: Bool, _ now: Double) -> [AudioDo] {
        guard !items.isEmpty, items.allSatisfy({ !$0.id.isEmpty && Self.playable($0.url) }) else { return [] }
        let i = min(max(0, start), items.count - 1)
        let next = items[i]
        let was = item
        let same = was?.id == next.id && phase != .idle && phase != .error
        let here = position(now)
        queue = items
        if same, was?.url == next.url {
            index = i
            let out = from.map { seek($0, now) } ?? []
            return go ? out + play(now) : out
        }
        // The same thing from another place (it was downloaded meanwhile) goes on where it is.
        if same, from == nil { return open(i, phase == .ended ? 0 : here, go || playing, now) }
        return open(i, from ?? 0, go, now)
    }

    mutating func play(_ now: Double) -> [AudioDo] {
        guard item != nil, phase != .idle else { return [] }
        held = false
        if phase == .error { return open(index, pos, true, now) }
        var out: [AudioDo] = []
        if phase == .ended {
            phase = .ready
            anchor(0, now)
            out.append(.seek(0))
        }
        if !playing { anchor(pos, now) }
        playing = true
        out.append(.play(rate: rate))
        return out
    }

    mutating func pause(_ now: Double) -> [AudioDo] {
        held = false
        guard playing else { return [] }
        anchor(position(now), now)
        playing = false
        return [.pause]
    }

    mutating func toggle(_ now: Double) -> [AudioDo] { playing ? pause(now) : play(now) }

    mutating func stop(_ now: Double) -> [AudioDo] {
        guard phase != .idle else { return [] }
        let kept = rate
        self = AudioMachine()
        rate = kept
        at = now
        return [.stop]
    }

    mutating func seek(_ to: Double, _ now: Double) -> [AudioDo] {
        guard item != nil, phase != .idle, to.isFinite else { return [] }
        anchor(to, now)
        if phase == .ended, pos < duration { phase = .ready }
        return phase == .error ? [] : [.seek(pos)]
    }

    mutating func skip(_ by: Double, _ now: Double) -> [AudioDo] { seek(position(now) + by, now) }

    mutating func next(_ now: Double) -> [AudioDo] {
        index + 1 < queue.count ? open(index + 1, 0, playing || phase == .ended, now) : []
    }

    mutating func previous(_ now: Double) -> [AudioDo] {
        guard item != nil else { return [] }
        if index == 0 || position(now) > Self.restartAfter { return seek(0, now) }
        return open(index - 1, 0, playing || phase == .ended, now)
    }

    mutating func setRate(_ to: Double, _ now: Double) -> [AudioDo] {
        guard to.isFinite else { return [] }
        anchor(position(now), now)
        rate = min(max(to, 0.5), 3)
        return playing ? [.rate(rate)] : []
    }

    /// Pauses after `minutes`, or when this item ends; neither turns it off.
    mutating func sleep(minutes: Double, atEnd: Bool, _ now: Double) {
        sleepAtEnd = atEnd
        sleepAt = !atEnd && minutes > 0 ? now + minutes * 60_000 : nil
    }

    // MARK: the platform

    mutating func ready(_ length: Double, _ now: Double) {
        if length > 0, length.isFinite { duration = length }
        if phase == .loading || phase == .buffering {
            phase = .ready
            anchor(pos, now)
        }
    }

    mutating func stalled(_ now: Double) {
        guard phase == .ready else { return }
        anchor(position(now), now)
        phase = .buffering
    }

    mutating func moving(_ from: Double?, _ now: Double) {
        guard phase == .buffering else { return }
        phase = .ready
        anchor(from ?? pos, now)
    }

    /// Where the platform player says it is.
    mutating func sync(_ to: Double, _ now: Double) {
        if phase == .ready, to.isFinite { anchor(to, now) }
    }

    mutating func ended(_ now: Double) -> [AudioDo] {
        guard phase != .idle, phase != .error else { return [] }
        if !sleepAtEnd, index + 1 < queue.count { return open(index + 1, 0, true, now) }
        sleepAtEnd = false
        anchor(duration > 0 ? duration : position(now), now)
        phase = .ended
        playing = false
        held = false
        return []
    }

    mutating func failed(_ message: String, _ now: Double) {
        guard phase != .idle else { return }
        anchor(position(now), now)
        phase = .error
        playing = false
        held = false
        error = message.isEmpty ? "failed" : message
    }

    mutating func interrupted(_ now: Double) -> [AudioDo] {
        guard playing else { return [] }
        let out = pause(now)
        held = true
        return out
    }

    mutating func uninterrupted(resume: Bool, _ now: Double) -> [AudioDo] {
        let go = held && resume
        held = false
        return go ? play(now) : []
    }

    /// The headphones are gone.
    mutating func unplugged(_ now: Double) -> [AudioDo] { pause(now) }

    mutating func tick(_ now: Double) -> [AudioDo] {
        guard let due = sleepAt, now >= due else { return [] }
        sleepAt = nil
        return pause(now)
    }

    /// What a screen is told.
    func wire(_ now: Double) -> [String: Any] {
        let shown: Any = item.map { ["id": $0.id, "title": $0.title, "artist": $0.artist] as Any } ?? NSNull()
        return [
            "phase": phase.rawValue, "playing": playing, "position": position(now), "duration": duration, "rate": rate,
            "item": shown, "index": index, "count": queue.count,
            "sleep": sleepAt.map { max(0, $0 - now) as Any } ?? NSNull(), "sleepAtEnd": sleepAtEnd, "error": error as Any? ?? NSNull(),
        ]
    }

    /// https, or a file of the app's own (`app:audio/intro.mp3`).
    static func playable(_ url: String) -> Bool {
        let u = Array(url.unicodeScalars)
        guard u.count <= 4096, !u.contains(where: { $0.value < 32 || $0.value == 127 || $0 == "\\" }) else { return false }
        if url.prefix(8).lowercased() == "https://" { return u.count > 8 && u[8] != "/" && !u.contains(" ") }
        guard url.hasPrefix("app:") else { return false }
        return url.dropFirst(4).split(separator: "/", omittingEmptySubsequences: false).allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }
}
