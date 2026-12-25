import AVFoundation
import MatchUIKit
import MediaPlayer
import UIKit

// One audio player for the whole app behind the audio.* verbs (docs/AUDIO.md). A target of its own, because it takes the
// app's audio session and the lock screen. The counterpart of MatchAudio.kt.

public struct MatchAudioError: LocalizedError {
    public let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

@MainActor
public final class MatchAudio {
    public static let shared = MatchAudio()

    /// After every change, and every ten seconds while it plays: where an app keeps the place and counts listening.
    public var onChange: () -> Void = {}
    /// The file an item was downloaded to, if it was: played instead of its address.
    public var localFile: (MatchAudioItem) -> URL? = { _ in nil }

    public var item: MatchAudioItem? { m.item }
    public var phase: MatchAudioPhase { m.phase }
    public var playing: Bool { m.playing }
    public var duration: Double { m.duration }
    public var rate: Double { m.rate }
    public var position: Double { m.position(now) }

    private var m = AudioMachine()
    private var installed = false
    private var back = 15.0
    private var forward = 30.0
    private var speech = true

    /// Another one after the system's media services restart: the old one never plays again.
    private var player = AVPlayer()
    /// What is open; whatever an earlier one still reports is not heard.
    private var current: AVPlayerItem?
    /// AVPlayer seeks and starts reliably only once its item is ready: until then what is wanted is kept.
    private var prepared = false
    private var wantPlay = false
    private var wantAt = 0.0
    private var observers: [NSKeyValueObservation] = []
    private var playerObserver: NSKeyValueObservation?
    private var timer: Timer?
    /// Loading the next one behind a closed screen makes no sound, and iOS suspends an app that makes none.
    private var background = UIBackgroundTaskIdentifier.invalid

    /// Which state a screen has seen; starts at the time, so one from an earlier run is never taken for the present.
    private var rev = Int(Date().timeIntervalSince1970 * 1000)
    private var watching: [UUID: CheckedContinuation<Void, Never>] = [:]
    private var toldAt = 0.0
    private var artwork: (url: String, picture: MPMediaItemArtwork?) = ("", nil)

    private static let tellEvery = 10_000.0
    /// A watcher of a closed screen is let go after this.
    private static let watchFor = Duration.seconds(120)

    private var now: Double { ProcessInfo.processInfo.systemUptime * 1000 }

    private init() {}

    /// Once, at launch. `back` and `forward`: the lock screen's skips, in seconds. `speech`: spoken word: the lock screen
    /// skips inside the recording, and other apps' spoken prompts pause it; false: music, with next and previous.
    /// The app's Info.plist needs `UIBackgroundModes: audio`.
    public func install(back: Int = 15, forward: Int = 30, speech: Bool = true) {
        guard !installed else { return }
        installed = true
        self.back = Double(back)
        self.forward = Double(forward)
        self.speech = speech
        #if DEBUG
        if (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("audio") != true {
            print("Match: audio stops with the screen: Info.plist has no UIBackgroundModes audio")
        }
        #endif
        listen()
        remote()

        MUVerbs.registerRequest("audio.load") { [unowned self] c in
            let items = try Self.items(c.str("items"))
            guard !items.isEmpty, items.allSatisfy({ !$0.id.isEmpty && AudioMachine.playable($0.url) }) else {
                throw MatchAudioError("audio: https or app: addresses only")
            }
            self.load(items, index: Int(c.str("index")) ?? 0, from: Double(c.str("pos")), play: c.str("play") == "true")
            return true
        }
        MUVerbs.registerRequest("audio.watch") { [unowned self] c in
            if Double(c.str("after")) == Double(self.rev) { await self.change() }
            var d = self.m.wire(self.now)
            d["rev"] = self.rev
            return d
        }
        MUVerbs.register("audio.play") { [unowned self] _ in self.play() }
        MUVerbs.register("audio.pause") { [unowned self] _ in self.pause() }
        MUVerbs.register("audio.toggle") { [unowned self] _ in self.toggle() }
        MUVerbs.register("audio.stop") { [unowned self] _ in self.stop() }
        MUVerbs.register("audio.seek") { [unowned self] c in if let to = Double(c.str("to")) { self.seek(to) } }
        MUVerbs.register("audio.skip") { [unowned self] c in if let by = Double(c.str("by")) { self.skip(by) } }
        MUVerbs.register("audio.next") { [unowned self] _ in self.next() }
        MUVerbs.register("audio.prev") { [unowned self] _ in self.previous() }
        MUVerbs.register("audio.rate") { [unowned self] c in if let to = Double(c.str("rate")) { self.setRate(to) } }
        MUVerbs.register("audio.sleep") { [unowned self] c in self.sleep(minutes: Double(c.str("minutes")) ?? 0, atEnd: c.str("atEnd") == "true") }
    }

    // MARK: for the app's own code, as the verbs do it

    public func load(_ items: [MatchAudioItem], index: Int = 0, from: Double? = nil, play: Bool = true) {
        did(m.load(items, index: index, from: from, play: play, now))
    }
    public func play() { did(m.play(now)) }
    public func pause() { did(m.pause(now)) }
    public func toggle() { did(m.toggle(now)) }
    public func stop() { did(m.stop(now)) }
    public func seek(_ to: Double) { did(m.seek(to, now)) }
    public func skip(_ by: Double) { did(m.skip(by, now)) }
    public func next() { did(m.next(now)) }
    public func previous() { did(m.previous(now)) }
    public func setRate(_ to: Double) { did(m.setRate(to, now)) }
    public func sleep(minutes: Double, atEnd: Bool = false) {
        m.sleep(minutes: minutes, atEnd: atEnd, now)
        did([])
    }
    /// Quiet while the app says something itself (a word read aloud), then `release()`.
    public func hold() { did(m.interrupted(now)) }
    public func release() { did(m.uninterrupted(resume: true, now)) }

    // MARK: what the machine asks of the platform

    private func did(_ does: [AudioDo]) {
        let starts = does.contains {
            switch $0 {
            case .play: true
            case .open(_, _, let play, _): play
            default: false
            }
        }
        let may = !starts || activate()
        for d in does {
            switch d {
            case .open(let item, let at, let play, let rate): open(item, at: at, play: play && may, rate: rate)
            case .play(let rate):
                guard may else { break }
                wantPlay = true
                player.defaultRate = Float(rate)
                if prepared { player.play() }
            case .pause:
                wantPlay = false
                player.pause()
            case .seek(let at): seekPlayer(at)
            case .rate(let rate):
                player.defaultRate = Float(rate)
                if prepared, wantPlay { player.rate = Float(rate) }
            case .stop: close()
            }
        }
        if !may { _ = m.pause(now) } // a phone call has the sound
        if m.phase == .idle || m.phase == .ended || m.phase == .error { deactivate() }
        if m.phase == .ready || !m.playing { endBackground() }
        tell()
        clock()
    }

    private func open(_ item: MatchAudioItem, at: Double, play: Bool, rate: Double) {
        close()
        guard let url = source(item) else { return m.failed("no such file: \(item.url)", now) }
        if play, background == .invalid {
            background = UIApplication.shared.beginBackgroundTask(withName: "match.audio") { [weak self] in self?.endBackground() }
        }
        wantPlay = play
        wantAt = at
        player.defaultRate = Float(rate)
        let next = AVPlayerItem(url: url)
        next.audioTimePitchAlgorithm = speech ? .timeDomain : .spectral
        current = next
        observers = [next.observe(\.status) { [weak self] i, _ in
            Task { @MainActor in self?.status(of: i) }
        }]
        player.replaceCurrentItem(with: next)
    }

    private func close() {
        observers = []
        current = nil
        prepared = false
        wantPlay = false
        player.pause()
        player.replaceCurrentItem(with: nil)
    }

    private func status(of i: AVPlayerItem) {
        guard i === current else { return }
        switch i.status {
        case .readyToPlay:
            guard !prepared else { return }
            prepared = true
            if wantAt > 0 { seekPlayer(wantAt) }
            if wantPlay { player.play() }
            m.ready(i.duration.isNumeric ? i.duration.seconds : 0, now)
            if wantPlay, player.timeControlStatus != .playing { m.stalled(now) }
            did([])
        case .failed: fail(i.error)
        default: break
        }
    }

    private func fail(_ error: Error?) {
        let words = error?.localizedDescription ?? "failed"
        print("Match: audio: \(words)")
        close()
        m.failed(words, now)
        did([])
    }

    private func seekPlayer(_ to: Double) {
        wantAt = to
        guard prepared, let i = current else { return }
        player.seek(to: CMTime(seconds: to, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] done in
            Task { @MainActor in
                guard done, let self, i === self.current else { return } // not done: another seek took over
                self.m.sync(self.player.currentTime().seconds, self.now)
                self.did([])
            }
        }
    }

    /// `app:` is a file in Application Support, else one that came with the app.
    private func source(_ item: MatchAudioItem) -> URL? {
        if let file = localFile(item), file.isFileURL, FileManager.default.fileExists(atPath: file.path) { return file }
        guard item.url.hasPrefix("app:") else { return URL(string: item.url) }
        let path = String(item.url.dropFirst(4))
        let roots = [FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first, Bundle.main.resourceURL]
        for root in roots.compactMap({ $0?.resolvingSymlinksInPath() }) {
            let file = root.appendingPathComponent(path).resolvingSymlinksInPath()
            if file.path.hasPrefix(root.path + "/"), FileManager.default.fileExists(atPath: file.path) { return file }
        }
        return nil
    }

    private func clock() {
        guard m.playing || m.sleepAt != nil else {
            timer?.invalidate()
            timer = nil
            return
        }
        guard timer == nil else { return }
        let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { if let self { self.tick() } } }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private func tick() {
        let t = now
        let does = m.tick(t)
        if !does.isEmpty { return did(does) }
        if m.playing, m.phase == .ready, prepared {
            let real = player.currentTime().seconds
            let off = abs(real - m.position(t))
            m.sync(real, t)
            if off > 0.5 || t - toldAt >= Self.tellEvery { tell() }
        }
        clock()
    }

    private func change() async {
        let id = UUID()
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            watching[id] = c
            Task {
                try? await Task.sleep(for: Self.watchFor)
                watching.removeValue(forKey: id)?.resume()
            }
        }
    }

    private func tell() {
        rev += 1
        toldAt = now
        let waiting = watching.values
        watching = [:]
        waiting.forEach { $0.resume() }
        lockScreen()
        onChange()
    }

    private static func items(_ json: String) throws -> [MatchAudioItem] {
        guard let all = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [[String: Any]] else { throw MatchAudioError("audio: items is not a list") }
        return all.map { o in
            func s(_ k: String) -> String { o[k] as? String ?? "" }
            return MatchAudioItem(id: s("id"), url: s("url"), title: s("title"), artist: s("artist"), album: s("album"), artwork: s("artwork"),
                                  duration: (o["duration"] as? NSNumber)?.doubleValue ?? 0)
        }
    }

    // MARK: sharing the phone's sound

    private func activate() -> Bool {
        let s = AVAudioSession.sharedInstance()
        do {
            try s.setCategory(.playback, mode: speech ? .spokenAudio : .default)
            try s.setActive(true)
            active = true
            return true
        } catch {
            print("Match: audio: no session: \(error.localizedDescription)")
            return false
        }
    }

    /// The session is ours: only then is it ours to give back.
    private var active = false

    private func deactivate() {
        guard active else { return }
        active = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func endBackground() {
        guard background != .invalid else { return }
        UIApplication.shared.endBackgroundTask(background)
        background = .invalid
    }

    private func listen() {
        watchPlayer()
        on(.AVPlayerItemDidPlayToEndTime) { me, n in
            if n.object as? AVPlayerItem === me.current, me.current != nil { me.wantPlay = false; me.did(me.m.ended(me.now)) }
        }
        on(.AVPlayerItemFailedToPlayToEndTime) { me, n in
            if n.object as? AVPlayerItem === me.current, me.current != nil { me.fail(n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error) }
        }
        on(AVAudioSession.interruptionNotification) { me, n in
            guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            if type == .began { return me.did(me.m.interrupted(me.now)) }
            let options = AVAudioSession.InterruptionOptions(rawValue: n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            me.did(me.m.uninterrupted(resume: options.contains(.shouldResume), me.now))
        }
        // A screen's clock stands still behind the home screen, and with it the position it works out: it is told at once.
        on(UIApplication.didBecomeActiveNotification) { me, _ in if me.m.phase != .idle { me.tell() } }
        on(AVAudioSession.routeChangeNotification) { me, n in
            guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
            me.did(me.m.unplugged(me.now))
        }
        // Everything AVFoundation held is gone: play opens it again where it was.
        on(AVAudioSession.mediaServicesWereResetNotification) { me, _ in
            let held = me.current != nil
            me.close()
            me.player = AVPlayer()
            me.watchPlayer()
            if held { me.fail(MatchAudioError("media services were reset")) }
        }
    }

    private func watchPlayer() {
        playerObserver = player.observe(\.timeControlStatus) { [weak self] _, _ in
            Task { @MainActor in self?.flow() }
        }
    }

    private func on(_ name: Notification.Name, _ then: @escaping @MainActor (MatchAudio, Notification) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] n in
            MainActor.assumeIsolated { if let self { then(self, n) } }
        }
    }

    /// The player waits for the network, or goes on after it did.
    private func flow() {
        guard prepared, m.playing else { return }
        switch (player.timeControlStatus, m.phase) {
        case (.waitingToPlayAtSpecifiedRate, .ready): m.stalled(now)
        case (.playing, .buffering): m.moving(player.currentTime().seconds, now)
        default: return
        }
        did([])
    }

    // MARK: the lock screen, headsets, a car

    private func remote() {
        let c = MPRemoteCommandCenter.shared()
        func add(_ command: MPRemoteCommand, _ then: @escaping @MainActor (MatchAudio, MPRemoteCommandEvent) -> Void) {
            command.addTarget { [weak self] e in
                MainActor.assumeIsolated {
                    guard let self, self.m.item != nil else { return .noActionableNowPlayingItem }
                    then(self, e)
                    return .success
                }
            }
        }
        add(c.playCommand) { me, _ in me.play() }
        add(c.pauseCommand) { me, _ in me.pause() }
        add(c.togglePlayPauseCommand) { me, _ in me.toggle() }
        add(c.stopCommand) { me, _ in me.stop() }
        add(c.changePlaybackPositionCommand) { me, e in if let e = e as? MPChangePlaybackPositionCommandEvent { me.seek(e.positionTime) } }
        if speech {
            c.skipBackwardCommand.preferredIntervals = [NSNumber(value: back)]
            c.skipForwardCommand.preferredIntervals = [NSNumber(value: forward)]
            add(c.skipBackwardCommand) { me, _ in me.skip(-me.back) }
            add(c.skipForwardCommand) { me, _ in me.skip(me.forward) }
        } else {
            add(c.previousTrackCommand) { me, _ in me.previous() }
            add(c.nextTrackCommand) { me, _ in me.next() }
        }
    }

    private func lockScreen() {
        guard let item = m.item else {
            artwork = ("", nil)
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        picture(item.artwork)
        var d: [String: Any] = [
            MPMediaItemPropertyTitle: item.title,
            MPMediaItemPropertyArtist: item.artist,
            MPMediaItemPropertyAlbumTitle: item.album,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: m.playing && m.phase == .ready ? m.rate : 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: m.rate,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        if m.duration > 0 { d[MPMediaItemPropertyPlaybackDuration] = m.duration }
        if let p = artwork.picture { d[MPMediaItemPropertyArtwork] = p }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = d
    }

    private func picture(_ url: String) {
        guard url != artwork.url else { return }
        artwork = (url, nil)
        guard url.hasPrefix("https://"), let from = URL(string: url) else { return }
        Task { [weak self] in
            guard let (data, _) = try? await URLSession.shared.data(from: from), let image = UIImage(data: data) else { return }
            guard let self, self.artwork.url == url else { return }
            self.artwork.picture = Self.art(image)
            self.lockScreen()
        }
    }

    /// The system asks for the picture on a thread of its own, so the closure must not belong to the main actor.
    private nonisolated static func art(_ image: UIImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }
}
