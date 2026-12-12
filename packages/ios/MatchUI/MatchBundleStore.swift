import CryptoKit
import Foundation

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
    private static func shaKey(_ id: String) -> String { "matchBundles.\(id).sha256" }

    private var refreshing = false

    private struct ManifestResponse: Decodable {
        let schemaVersion: Int
        let bundles: [BundleEntry]
        /// SHA-256 of builds pulled back; absent from servers older than targeting.
        let revoked: [String]?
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
        guard otaEnabled else { return nil }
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
        UserDefaults.standard.removeObject(forKey: Self.manifestETagKey)
    }

    /// Checks the server manifest in the background when due, downloading and verifying any compatible updated bundles.
    public func refreshIfStale(force: Bool = false) async {
        guard otaEnabled, let baseURL, !refreshing else { return }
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
            ],
            etag: etag
        ), let manifest = try? JSONDecoder().decode(ManifestResponse.self, from: manifestData) else {
            return
        }

        // A build pulled back, or one the server no longer offers this app, goes: the next load
        // falls back to the copy compiled into the app.
        let revoked = Set(manifest.revoked ?? [])
        let offered = Set(manifest.bundles.map(\.id))
        for id in cachedIds() {
            let held = defaults.string(forKey: Self.shaKey(id))
            if !offered.contains(id) || (held.map(revoked.contains) ?? false) { dropCached(id: id) }
        }

        for entry in manifest.bundles where entry.minSchema <= Self.supportedSchemaVersion {
            if revoked.contains(entry.sha256) { continue }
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
                onBundleUpdated?(entry.id, entry.sha256)
                continue
            }

            let trimmedPath = entry.url.hasPrefix("/") ? String(entry.url.dropFirst()) : entry.url
            guard let (bundleData, _) = await fetch(baseURL: baseURL, path: trimmedPath, query: [], etag: nil),
                  Self.sha256Hex(bundleData) == entry.sha256,
                  let code = String(data: bundleData, encoding: .utf8),
                  Self.builtStamp(code) > bundledBuilt,
                  MatchHost.satisfies(MatchBundleMeta.read(code).requires),
                  validate(code: code, expectedId: entry.id),
                  let dest = Self.cachedURL(for: entry.id),
                  Self.writeAtomically(bundleData, to: dest) else {
                continue
            }
            defaults.set(entry.sha256, forKey: Self.shaKey(entry.id))
            onBundleUpdated?(entry.id, entry.sha256)
        }

        if let newTag {
            defaults.set(newTag, forKey: Self.manifestETagKey)
        }
    }

    private func validate(code: String, expectedId: String) -> Bool {
        if let validator { return validator(code, expectedId) }
        guard let rt = try? MatchJSXRuntime(script: code) else { return false }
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

    private static func sha256Hex(_ data: Data) -> String {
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
