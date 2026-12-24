import CryptoKit
import Foundation

/// Whose pushed bundles this app runs. The app decides, once, at launch and before any bundle loads:
///
///     try MatchTrust.keys(["MFkw…"])     // only builds signed with your key (`match sign`)
///     MatchTrust.acceptUnsigned()        // whatever the server sends
///
/// Until it does, nothing pushed is fetched or run, and the app shows the bundles compiled into it, which are never
/// checked: they came with the app. Its Kotlin twin is MatchTrust.kt. docs/PUSH_SAFETY.md
@MainActor
public enum MatchTrust {
    private enum Policy {
        case undecided, anyone
        case keys([P256.Signing.PublicKey])
    }

    private static var policy = Policy.undecided
    /// Builds that passed, so that a screen that opens often is checked once.
    private static var passed: Set<String> = []

    /// Only builds signed by one of these: public keys as `match sign --new-key` prints them. Give two while moving to
    /// a new key. Throws on a key it cannot read, so that a typing mistake shows at launch and not as updates that
    /// quietly never come.
    public static func keys(_ publicKeys: [String]) throws {
        guard !publicKeys.isEmpty else { throw CocoaError(.formatting) }
        let read = try publicKeys.map { text in
            guard let der = Data(base64Encoded: text.trimmingCharacters(in: .whitespacesAndNewlines)) else {
                throw CocoaError(.formatting)
            }
            return try P256.Signing.PublicKey(derRepresentation: der)
        }
        policy = .keys(read)
        passed = []
    }

    /// Runs whatever the server sends, checked only for having arrived whole.
    public static func acceptUnsigned() { policy = .anyone }

    static var decided: Bool { if case .undecided = policy { false } else { true } }

    /// Whether the build of screen `id` whose bytes hash to `sha256` may run here. The caller has hashed the bytes.
    static func accepts(id: String, sha256: String, signatures: [String]) -> Bool {
        switch policy {
        case .undecided: return false
        case .anyone: return true
        case .keys(let keys):
            let name = "\(id).\(sha256)"
            if passed.contains(name) { return true }
            // The text is `signedText` in packages/server/signing.mjs.
            let text = Data("match-bundle-v1\n\(id)\n\(sha256)".utf8)
            let ok = signatures.prefix(4).contains { s in
                guard let der = Data(base64Encoded: s),
                      let sig = try? P256.Signing.ECDSASignature(derRepresentation: der) else { return false }
                return keys.contains { $0.isValidSignature(sig, for: text) }
            }
            if ok { passed.insert(name) }
            return ok
        }
    }
}

/// Generic PWA-style prebuilt + OTA cache store for Match JSX bundles.
///
/// Offline-first: every screen ships a compiled-in bundle in `Bundle.main` so
/// cold start is instant and works with zero signal or login. In the background,
/// `refreshIfStale()` fetches `<baseURL>/<manifestPath>?schema=1` with
/// `If-None-Match`, verifies SHA-256 + smoke-boots each updated bundle via
/// `MatchJSXRuntime`, and atomically writes it to Application Support.
///
/// The app says who it is (`platform`, `app` version) and the server offers the newest build of
/// each bundle that this app satisfies (`requires`, see `MatchHost`). The app checks again itself:
/// before it stores a download, and before it loads a cached one, since an app update changes
/// what it satisfies. A build the server revoked, or no longer offers, is dropped.
///
/// Whose builds it takes at all is the app's to say, once at launch: `MatchTrust`.
@MainActor
public final class MatchBundleStore: ObservableObject {
    public static let shared = MatchBundleStore()

    /// Match UI wire schema version this binary's renderer supports.
    public static let supportedSchemaVersion = 2

    public var baseURL: URL?
    /// Set to false in DEBUG builds so remote production OTA bundles never shadow local dev builds.
    public var otaEnabled: Bool = true
    public var manifestPath: String = "api/match-bundles/manifest"
    public var refreshInterval: TimeInterval = 6 * 3600
    /// Optional custom bundle validator; defaults to smoke-booting `MatchJSXRuntime`.
    public var validator: ((_ code: String, _ expectedId: String) -> Bool)?
    /// Optional hook called after a bundle is verified & stored (e.g. to clear stale patches).
    public var onBundleUpdated: ((_ screenId: String, _ sha256: String) -> Void)?

    private static let manifestAttemptKey = "matchBundles.manifest.lastRefreshAttempt"
    private static let manifestETagKey = "matchBundles.manifest.etag"
    private static let bucketKey = "matchBundles.rollout.bucket"
    private static func sigsKey(_ id: String) -> String { "matchBundles.\(id).sigs" }
    private static func shaKey(_ id: String) -> String { "matchBundles.\(id).sha256" }

    private var refreshing = false

    private struct ManifestResponse: Decodable {
        let schemaVersion: Int
        let bundles: [BundleEntry]
        /// SHA-256 of builds pulled back; absent from servers older than targeting.
        let revoked: [String]?
        /// Screens with a newer build that is still rolling out and not for this phone yet: what it holds stays.
        let waiting: [String]?
    }

    private struct RequiresWire: Decodable {
        let app: [String: String]?
        let caps: [String]?
        let ui: [String]?
        let data: [String: Int]?

        var requires: MatchRequires {
            var r = MatchRequires()
            r.app = app ?? [:]
            r.caps = caps ?? []
            r.ui = ui ?? []
            r.data = data ?? [:]
            return r
        }
    }

    private struct BundleEntry: Decodable {
        let id: String
        let version: String
        let minSchema: Int
        /// The build stamp (unix seconds); absent from servers older than the stamp.
        let built: Int64?
        let sha256: String
        let url: String
        /// One signature per key the build was signed with; see `MatchTrust`.
        let sigs: [String]?
        let requires: RequiresWire?
    }

    public init(baseURL: URL? = nil) {
        self.baseURL = baseURL
    }

    public func configure(
        baseURL: URL,
        manifestPath: String = "api/match-bundles/manifest",
        refreshInterval: TimeInterval = 6 * 3600,
        validator: ((_ code: String, _ expectedId: String) -> Bool)? = nil,
        onBundleUpdated: ((_ screenId: String, _ sha256: String) -> Void)? = nil
    ) {
        self.baseURL = baseURL
        self.manifestPath = manifestPath
        self.refreshInterval = refreshInterval
        self.validator = validator
        self.onBundleUpdated = onBundleUpdated
    }

    private static var directory: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("match-bundles", isDirectory: true)
    }

    private static func cachedURL(for id: String) -> URL? {
        let safe = id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        guard !safe.isEmpty else { return nil }
        return directory?.appendingPathComponent("\(safe).js")
    }

/// The stamp a bundle carries in its first line (`/*match-built:<unix s>*/`); 0 when it has none.
    public static func builtStamp(_ code: String) -> Int64 {
        let prefix = "/*match-built:"
        guard code.hasPrefix(prefix), let end = code.range(of: "*/") else { return 0 }
        return Int64(code[code.index(code.startIndex, offsetBy: prefix.count)..<end.lowerBound]) ?? 0
    }

    private var bundledStamps: [String: Int64] = [:]

    /// The stamp of the copy compiled into this app; read once per id.
    private func bundledStamp(for id: String) -> Int64 {
        if let s = bundledStamps[id] { return s }
        let s = bundledSource(for: id).map(Self.builtStamp) ?? 0
        bundledStamps[id] = s
        return s
    }

    /// Returns the validated OTA-cached JS bundle for `id` when it is newer than the compiled-in
    /// copy. An older or same-age cache is deleted: it was fetched before this app was built (or
    /// from a server behind it) and would hide the screens this build ships.
    public func cachedSource(for id: String) -> String? {
        // Until the app says whom it trusts, nothing pushed runs, and nothing is thrown away either.
        guard otaEnabled, MatchTrust.decided else { return nil }
        guard let url = Self.cachedURL(for: id),
              let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .utf8),
              !text.isEmpty else {
            return nil
        }
        guard Self.builtStamp(text) > bundledStamp(for: id) else {
            dropCached(id: id)
            return nil
        }
        // Fetched before the app asked for signatures, signed by a key it gave up, or changed on disk; or it never came
        // back from a call the last time it ran. The ETag goes too, or an unchanged manifest would never bring the build
        // back with its signature.
        let sha = Self.sha256Hex(data)
        guard MatchTrust.accepts(id: id, sha256: sha, signatures: UserDefaults.standard.stringArray(forKey: Self.sigsKey(id)) ?? []) else {
            NSLog("[Match] cached %@ dropped: not signed by a key this app trusts", id)
            quarantineCached(id: id)
            return nil
        }
        if MatchHangGuard.hung(sha) {
            NSLog("[Match] cached %@ dropped: the app was stopped while it hung", id)
            quarantineCached(id: id)
            return nil
        }
        // Fetched by an app that satisfied it; this one (after an update, or with a verb gone) may not.
        if let lack = MatchHost.unmet(MatchBundleMeta.read(text).requires) {
            NSLog("[Match] cached %@ dropped: needs %@", id, lack)
            dropCached(id: id)
            return nil
        }
        return text
    }

    /// The ids with a cached copy.
    private func cachedIds() -> [String] {
        guard let dir = Self.directory,
              let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return [] }
        return names.filter { $0.hasSuffix(".js") }.map { String($0.dropLast(3)) }
    }

    /// Removes a cached bundle without forgetting the manifest's ETag (unlike `quarantineCached`),
    /// so an unchanged manifest is not fetched again just to skip the same old bundle.
    private func dropCached(id: String) {
        if let url = Self.cachedURL(for: id) { try? FileManager.default.removeItem(at: url) }
        UserDefaults.standard.removeObject(forKey: Self.shaKey(id))
        UserDefaults.standard.removeObject(forKey: Self.sigsKey(id))
    }

    /// Which hundredth of the phones this one is, for staged rollouts: drawn once per install, and says nothing else.
    private static var bucket: Int {
        if let held = UserDefaults.standard.object(forKey: bucketKey) as? Int, (0..<100).contains(held) { return held }
        let drawn = Int.random(in: 0..<100)
        UserDefaults.standard.set(drawn, forKey: bucketKey)
        return drawn
    }

    /// Returns the compiled-in prebuilt JS bundle shipped inside the app binary.
    public func bundledSource(for id: String) -> String? {
        let url = Bundle.main.url(forResource: id, withExtension: "js")
            ?? Bundle.main.url(forResource: id, withExtension: "js", subdirectory: "match-bundles")
        guard let url, let text = try? String(contentsOf: url, encoding: .utf8), !text.isEmpty else {
            return nil
        }
        return text
    }

    /// Resolves `(script, fromCache)` preferring the validated OTA cache and falling back to `Bundle.main`.
    public func resolveSource(for id: String) -> (script: String, fromCache: Bool)? {
        if let cached = cachedSource(for: id) { return (cached, true) }
        if let bundled = bundledSource(for: id) { return (bundled, false) }
        return nil
    }

    /// Deletes a bad cached bundle so the next load falls back cleanly to the compiled-in prebuilt bundle.
    public func quarantineCached(id: String) {
        if let url = Self.cachedURL(for: id) {
            try? FileManager.default.removeItem(at: url)
        }
        UserDefaults.standard.removeObject(forKey: Self.shaKey(id))
        UserDefaults.standard.removeObject(forKey: Self.sigsKey(id))
        UserDefaults.standard.removeObject(forKey: Self.manifestETagKey)
    }

    /// Checks the server manifest in the background when due, downloading and verifying any compatible updated bundles.
    public func refreshIfStale(force: Bool = false) async {
        guard otaEnabled, let baseURL, !refreshing else { return }
        guard MatchTrust.decided else {
            NSLog("[Match] no pushed bundles: call MatchTrust.keys(…) at launch, or MatchTrust.acceptUnsigned()")
            return
        }
        let defaults = UserDefaults.standard
        let now = Date().timeIntervalSince1970
        if !force && now - defaults.double(forKey: Self.manifestAttemptKey) < refreshInterval { return }
        defaults.set(now, forKey: Self.manifestAttemptKey)

        refreshing = true
        defer { refreshing = false }

        let etag = force ? nil : defaults.string(forKey: Self.manifestETagKey)
        guard let (manifestData, newTag) = await fetch(
            baseURL: baseURL,
            path: manifestPath,
            query: [
                URLQueryItem(name: "schema", value: String(Self.supportedSchemaVersion)),
                URLQueryItem(name: "platform", value: MatchHost.platform),
                URLQueryItem(name: "app", value: MatchHost.appVersion),
                URLQueryItem(name: "bucket", value: String(Self.bucket)),
            ],
            etag: etag
        ), let manifest = try? JSONDecoder().decode(ManifestResponse.self, from: manifestData) else {
            return
        }

        // A build pulled back, or one the server no longer offers this app, goes: the next load
        // falls back to the copy compiled into the app.
        let revoked = Set(manifest.revoked ?? [])
        let waiting = Set(manifest.waiting ?? [])
        let offered = Set(manifest.bundles.map(\.id)).union(waiting)
        for id in cachedIds() {
            let held = defaults.string(forKey: Self.shaKey(id))
            if !offered.contains(id) || (held.map(revoked.contains) ?? false) { dropCached(id: id) }
        }

        // The ETag is kept only when nothing went wrong: a build that did not arrive, or that carries no signature this
        // app takes yet, is asked for again next time.
        var complete = true
        for entry in manifest.bundles where entry.minSchema <= Self.supportedSchemaVersion {
            if revoked.contains(entry.sha256) || MatchHangGuard.hung(entry.sha256) { continue }
            if let requires = entry.requires?.requires, let lack = MatchHost.unmet(requires) {
                NSLog("[Match] %@ %@ not taken: needs %@", entry.id, String(entry.sha256.prefix(12)), lack)
                continue
            }
            let bundledBuilt = bundledStamp(for: entry.id)
            if let built = entry.built, built <= bundledBuilt {
                dropCached(id: entry.id)
                continue
            }
            let heldSha = defaults.string(forKey: Self.shaKey(entry.id))
            let hasFile = Self.cachedURL(for: entry.id).map { FileManager.default.fileExists(atPath: $0.path) } ?? false
            if hasFile && heldSha == entry.sha256 {
                // signed again, with another key
                if let sigs = entry.sigs, !sigs.isEmpty { defaults.set(sigs, forKey: Self.sigsKey(entry.id)) }
                onBundleUpdated?(entry.id, entry.sha256)
                continue
            }

            // While a newer build rolls out, the one before it may be off the server: an older one still on offer does
            // not replace it.
            if hasFile, waiting.contains(entry.id),
               let held = Self.cachedURL(for: entry.id).flatMap({ try? String(contentsOf: $0, encoding: .utf8) }),
               Self.builtStamp(held) >= (entry.built ?? 0) { continue }
            guard MatchTrust.accepts(id: entry.id, sha256: entry.sha256, signatures: entry.sigs ?? []) else {
                NSLog("[Match] %@ %@ not taken: not signed by a key this app trusts", entry.id, String(entry.sha256.prefix(12)))
                complete = false
                continue
            }

            let trimmedPath = entry.url.hasPrefix("/") ? String(entry.url.dropFirst()) : entry.url
            guard let (bundleData, _) = await fetch(baseURL: baseURL, path: trimmedPath, query: [], etag: nil),
                  Self.sha256Hex(bundleData) == entry.sha256 else {
                complete = false
                continue
            }
            guard let code = String(data: bundleData, encoding: .utf8),
                  Self.builtStamp(code) > bundledBuilt,
                  MatchHost.satisfies(MatchBundleMeta.read(code).requires),
                  validate(code: code, expectedId: entry.id),
                  let dest = Self.cachedURL(for: entry.id),
                  Self.writeAtomically(bundleData, to: dest) else {
                continue
            }
            defaults.set(entry.sha256, forKey: Self.shaKey(entry.id))
            defaults.set(entry.sigs ?? [], forKey: Self.sigsKey(entry.id))
            onBundleUpdated?(entry.id, entry.sha256)
        }

        if complete, let newTag {
            defaults.set(newTag, forKey: Self.manifestETagKey)
        } else {
            defaults.removeObject(forKey: Self.manifestETagKey)
        }
    }

    private func validate(code: String, expectedId: String) -> Bool {
        if let validator { return MatchHangGuard.watch(Self.sha256Hex(Data(code.utf8))) { validator(code, expectedId) } }
        guard let rt = try? MatchJSXRuntime(script: code, pushed: true) else { return false }
        return rt.screen() != nil
    }

    private func fetch(baseURL: URL, path: String, query: [URLQueryItem], etag: String?) async -> (Data, String?)? {
        var components = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { components?.queryItems = query }
        guard let url = components?.url else { return nil }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 20
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
        return (data, http.value(forHTTPHeaderField: "ETag"))
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func writeAtomically(_ data: Data, to url: URL) -> Bool {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }
}
