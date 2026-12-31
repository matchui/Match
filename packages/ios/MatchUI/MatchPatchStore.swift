import Foundation
import Observation

/// The patch tier for Match JSX hotfixes (delivered, for example, in an AppDevFeedback reply).
///
/// Sits in front of `MatchBundleStore`'s OTA cache and compiled-in bundles and keeps patches out
/// of its directory, so OTA SHA bookkeeping stays intact. A patch is all-or-nothing, one at a
/// time, and expires on an app update, when OTA ships the same bundle (matching SHA-256), on a
/// runtime fault, or after `maxAge`.
///
/// The app sets `validator` (smoke-boot a bundle in its runtime) once at launch, and says whose bundles it takes:
/// `MatchTrust`. With keys, each entry of a patch's manifest carries `sigs` (`match sign --manifest`).
@MainActor
public final class MatchPatchStore {
    public static let shared = MatchPatchStore()
    public static let changedNotification = Notification.Name("matchPatchChanged")

    /// Checks a bundle before it is used: `(code, expectedScreenId) -> ok`.
    public var validator: ((_ code: String, _ expectedId: String) -> Bool)?
    public var maxAge: TimeInterval = 14 * 86_400

    private static let idKey = "matchPatch.id"
    private static let screensKey = "matchPatch.screens"
    private static let shasKey = "matchPatch.shas"
    private static let buildKey = "matchPatch.build"
    private static let atKey = "matchPatch.at"

    private let defaults = UserDefaults.standard

    private var dir: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("match-patch", isDirectory: true)
    }

    private init() {}

    /// The patched source for a screen: the dev live-reload copy first (when it is on),
    /// then a live patch that covers it.
    public func source(for id: String) -> String? {
        if let dev = MatchDevLiveReload.shared.source(for: id) {
            return dev
        }
        guard isLive,
              (defaults.stringArray(forKey: Self.screensKey) ?? []).contains(id),
              let safe = Self.safeId(id),
              let url = dir?.appendingPathComponent("\(safe).js"),
              let text = try? String(contentsOf: url, encoding: .utf8),
              !text.isEmpty else {
            return nil
        }
        if MatchHangGuard.hung(MatchBundleStore.sha256Hex(Data(text.utf8))) {
            NSLog("[Match] patch of %@ dropped: the app was stopped while it hung", id)
            clear()
            return nil
        }
        // The app now ships (or OTA brought) a build of this screen made after the patch was: the patch is behind it.
        // Patches are built from the same code with the same stamp, so an equal stamp keeps the patch.
        let shipped = MatchBundleStore.shared.resolveSource(for: id).map { MatchBundleStore.builtStamp($0.script) } ?? 0
        if shipped > MatchBundleStore.builtStamp(text) {
            clear()
            return nil
        }
        return text
    }

    private var isLive: Bool {
        guard defaults.string(forKey: Self.idKey) != nil else { return false }
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String
        let fresh = Date().timeIntervalSince1970 - defaults.double(forKey: Self.atKey) < maxAge
        if defaults.string(forKey: Self.buildKey) != build || !fresh {
            clear()
            return false
        }
        return true
    }

    /// Installs a patch: `manifest` is a match-bundles manifest (JSON), `bundles` the screens'
    /// code by id. Every bundle must validate, or nothing is installed.
    public func apply(id patchId: String, manifest: Data, bundles: [String: Data]) -> Bool {
        struct Manifest: Decodable {
            struct BundleEntry: Decodable {
                let id: String
                let minSchema: Int
                let sha256: String?
                let sigs: [String]?
            }
            let bundles: [BundleEntry]
        }

        guard let parsed = try? JSONDecoder().decode(Manifest.self, from: manifest),
              parsed.bundles.allSatisfy({ $0.minSchema <= MatchBundleStore.supportedSchemaVersion }),
              !bundles.isEmpty else {
            return false
        }

        var sources: [String: Data] = [:]
        for (id, data) in bundles {
            let sha = MatchBundleStore.sha256Hex(data)
            guard MatchTrust.accepts(id: id, sha256: sha, signatures: parsed.bundles.first { $0.id == id }?.sigs ?? []) else {
                NSLog("[Match] patch %@ refused: %@ is not signed by a key this app trusts", patchId, id)
                return false
            }
            guard !MatchHangGuard.hung(sha),
                  let safe = Self.safeId(id),
                  safe == id,
                  let code = String(data: data, encoding: .utf8),
                  validate(code, id) else {
                return false
            }
            sources[id] = data
        }

        guard let dir else { return false }
        let fm = FileManager.default
        let tmp = dir.deletingLastPathComponent().appendingPathComponent("match-patch.tmp", isDirectory: true)
        try? fm.removeItem(at: tmp)
        do {
            try fm.createDirectory(at: tmp, withIntermediateDirectories: true)
            for (id, data) in sources {
                try data.write(to: tmp.appendingPathComponent("\(id).js"), options: .atomic)
            }
            if fm.fileExists(atPath: dir.path) {
                try fm.removeItem(at: dir)
            }
            try fm.moveItem(at: tmp, to: dir)
        } catch {
            try? fm.removeItem(at: tmp)
            return false
        }

        var shas: [String: String] = [:]
        for entry in parsed.bundles {
            if let sha = entry.sha256, sources[entry.id] != nil {
                shas[entry.id] = sha
            }
        }

        defaults.set(patchId, forKey: Self.idKey)
        defaults.set(Array(sources.keys), forKey: Self.screensKey)
        defaults.set(shas, forKey: Self.shasKey)
        defaults.set(Bundle.main.infoDictionary?["CFBundleVersion"] as? String, forKey: Self.buildKey)
        defaults.set(Date().timeIntervalSince1970, forKey: Self.atKey)
        NotificationCenter.default.post(name: Self.changedNotification, object: nil)
        return true
    }

    /// Drops the active patch once the normal OTA channel ships the same bundle
    /// (wire it to `MatchBundleStore.onBundleUpdated`).
    public func clearIfSuperseded(screenId: String, sha256: String) {
        guard isLive,
              let shas = defaults.dictionary(forKey: Self.shasKey) as? [String: String],
              shas[screenId] == sha256 else {
            return
        }
        clear()
    }

    /// Safe to call more than once (e.g. if the patch already auto-expired before revert).
    public func clear() {
        let hadPatch = defaults.string(forKey: Self.idKey) != nil
        if let dir {
            try? FileManager.default.removeItem(at: dir)
        }
        for key in [Self.idKey, Self.screensKey, Self.shasKey, Self.buildKey, Self.atKey] {
            defaults.removeObject(forKey: key)
        }
        if hadPatch {
            NotificationCenter.default.post(name: Self.changedNotification, object: nil)
        }
    }

    func validate(_ code: String, _ id: String) -> Bool {
        if let validator { return MatchHangGuard.watch(MatchBundleStore.sha256Hex(Data(code.utf8))) { validator(code, id) } }
        guard let rt = try? MatchJSXRuntime(script: code, pushed: true) else { return false }
        return rt.screen() != nil
    }

    static func safeId(_ id: String) -> String? {
        let safe = id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        return safe.isEmpty ? nil : safe
    }
}

/// The dev live-reload client for `packages/dev/dev-server.mjs`.
///
/// Inert until the app sets `allowed = true`, which it does in DEBUG builds only; a release
/// build never connects or serves a dev bundle. Turned on from a dev settings card or with
/// `<scheme>://dev-live-reload?url=http://<mac>:4590` (`?off=1` turns it off).
@MainActor
@Observable
public final class MatchDevLiveReload {
    public static let shared = MatchDevLiveReload()

    /// Set to true in DEBUG builds only.
    public var allowed = false
    /// The app's URL scheme for the deep link (`onlytrails` -> onlytrails://dev-live-reload).
    public var scheme = ""
    /// Where a screen's source lives, for feedback context.
    public var sourceFile: (_ screenId: String) -> String = { "match-screens/screens/\($0)/index.tsx" }
    /// Called with the dev server while live reload is on (nil when off), e.g. to send
    /// AppDevFeedback reports to its inbox.
    public var onServerChange: ((URL?) -> Void)?

    private static let enabledKey = "matchDevLiveReload.enabled"
    private static let urlKey = "matchDevLiveReload.url"

    public var enabled: Bool {
        didSet {
            UserDefaults.standard.set(enabled, forKey: Self.enabledKey)
            enabled ? restart() : stop()
        }
    }
    public var serverURL: String {
        didSet {
            UserDefaults.standard.set(Self.trimmed(serverURL), forKey: Self.urlKey)
            if enabled { restart() }
        }
    }
    public private(set) var connected = false
    public private(set) var rev = 0
    public private(set) var lastError: String?
    public private(set) var loadedCount = 0

    private var bundles: [String: String] = [:]
    private var shas: [String: String] = [:]
    private var loopTask: Task<Void, Never>?

    public struct ScreenContext: Encodable {
        public let screenId: String
        public let part: String
        public let sourceFile: String
        public let factsJSON: String
        public let screenJSONLength: Int
        public let liveReloadRev: Int
        public let recordedAt: Int
    }

    /// The screen a report is about: the most recently shown of the screens still on display.
    public var activeScreenContext: ScreenContext? { shown.last }
    /// The context taken as a feedback sheet opened: the sheet covers the app, so the screens
    /// under it report themselves gone before the report is sent.
    @ObservationIgnored private var frozen: ScreenContext?
    public func freezeContext() { frozen = shown.last }
    /// Screens on display, oldest first. A host kept alive off screen (another tab, a covered sheet)
    /// forgets itself when it disappears, so it can't claim reports about the screen in front.
    @ObservationIgnored private var shown: [ScreenContext] = []

    private init() {
        self.enabled = UserDefaults.standard.bool(forKey: Self.enabledKey)
        self.serverURL = UserDefaults.standard.string(forKey: Self.urlKey) ?? "http://127.0.0.1:4590"
    }

    private var on: Bool { allowed && enabled }

    /// The screen on display, attached to a feedback report.
    /// A host calls this each time it renders while on screen (and again when it reappears).
    public func recordActiveScreen(id: String, part: String, factsJSON: String, screenJSON: String) {
        guard allowed else { return }
        shown.removeAll { $0.screenId == id && $0.part == part }
        shown.append(ScreenContext(
            screenId: id, part: part, sourceFile: sourceFile(id),
            factsJSON: String(factsJSON.prefix(4000)), screenJSONLength: screenJSON.utf8.count,
            liveReloadRev: rev, recordedAt: Int(Date().timeIntervalSince1970 * 1000)
        ))
        if shown.count > 16 { shown.removeFirst(shown.count - 16) }
    }

    /// A host calls this when it leaves the screen; the context falls back to what is still shown.
    public func forgetActiveScreen(id: String, part: String) {
        shown.removeAll { $0.screenId == id && $0.part == part }
    }

    /// Adds `"matchContext": {…}` to a feedback report's JSON (AppDevFeedback.reportTransform).
    public func attachContext(to reportJSON: Data) -> Data {
        defer { frozen = nil }
        guard allowed,
              let ctx = frozen ?? activeScreenContext,
              let ctxData = try? JSONEncoder().encode(ctx),
              let ctxStr = String(data: ctxData, encoding: .utf8),
              var raw = String(data: reportJSON, encoding: .utf8),
              raw.hasSuffix("}") else { return reportJSON }
        raw.removeLast()
        return Data("\(raw),\"matchContext\":\(ctxStr)}".utf8)
    }

    public var activeDevServerURL: URL? {
        on ? URL(string: Self.trimmed(serverURL)) : nil
    }

    public func source(for id: String) -> String? {
        on ? bundles[id] : nil
    }

    public func startIfEnabled() {
        if on { restart() }
    }

    @discardableResult
    public func handleDeepLink(_ url: URL) -> Bool {
        guard allowed, !scheme.isEmpty, url.scheme?.lowercased() == scheme.lowercased(), url.host == "dev-live-reload" else { return false }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if items.first(where: { $0.name == "off" })?.value == "1" {
            enabled = false
            return true
        }
        if let raw = items.first(where: { $0.name == "url" })?.value, !raw.isEmpty {
            serverURL = raw
            enabled = true
            return true
        }
        return false
    }

    public func stop() {
        loopTask?.cancel()
        loopTask = nil
        connected = false
        lastError = nil
        onServerChange?(activeDevServerURL)
        let hadBundles = !bundles.isEmpty
        bundles.removeAll()
        shas.removeAll()
        loadedCount = 0
        if hadBundles {
            NotificationCenter.default.post(name: MatchPatchStore.changedNotification, object: nil)
        }
    }

    public func restart() {
        loopTask?.cancel()
        connected = false
        lastError = nil
        guard allowed else { return }
        onServerChange?(activeDevServerURL)
        let base = Self.trimmed(serverURL)
        guard let eventsURL = URL(string: "\(base)/events") else {
            lastError = "Invalid server URL"
            return
        }
        loopTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.streamOnce(base: base, eventsURL: eventsURL)
                self?.connected = false
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    /// Names the app, so that another project's dev server refuses it.
    private static func request(_ url: URL) -> URLRequest {
        var req = URLRequest(url: url)
        req.setValue(Bundle.main.bundleIdentifier, forHTTPHeaderField: "X-Match-App")
        return req
    }

    private static func trimmed(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    private func streamOnce(base: String, eventsURL: URL) async {
        struct EventPayload: Decodable {
            let type: String
            let rev: Int?
            let screens: [String: String]?
            let changed: [String]?
            let error: String?
        }
        do {
            var req = Self.request(eventsURL)
            req.timeoutInterval = 3600
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            let status = (resp as? HTTPURLResponse)?.statusCode
            if status == 421 { lastError = "This dev server is for another app. Open the link your own project's server prints." }
            guard status == 200 else { return }
            connected = true
            lastError = nil
            for try await line in bytes.lines {
                if Task.isCancelled { break }
                guard line.hasPrefix("data: ") else { continue }
                let jsonStr = String(line.dropFirst(6))
                guard let data = jsonStr.data(using: .utf8),
                      let ev = try? JSONDecoder().decode(EventPayload.self, from: data) else { continue }
                if let r = ev.rev { rev = r }
                lastError = ev.error?.isEmpty == false ? ev.error : nil
                if let map = ev.screens {
                    await fetchChanged(base: base, ids: ev.changed ?? Array(map.keys), remoteShas: map)
                }
            }
        } catch {
            if !Task.isCancelled { lastError = error.localizedDescription }
        }
    }

    private func fetchChanged(base: String, ids: [String], remoteShas: [String: String]) async {
        var anyUpdated = false
        for id in ids {
            let sha = remoteShas[id] ?? ""
            if shas[id] == sha, bundles[id] != nil { continue }
            guard let url = URL(string: "\(base)/bundle/\(id)") else { continue }
            do {
                let (data, resp) = try await URLSession.shared.data(for: Self.request(url))
                guard (resp as? HTTPURLResponse)?.statusCode == 200,
                      let code = String(data: data, encoding: .utf8),
                      MatchPatchStore.shared.validate(code, id) else { continue }
                bundles[id] = code
                shas[id] = sha
                anyUpdated = true
            } catch {
                continue
            }
        }
        loadedCount = bundles.count
        if anyUpdated {
            NotificationCenter.default.post(name: MatchPatchStore.changedNotification, object: nil)
        }
    }
}
