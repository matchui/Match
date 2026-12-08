import CryptoKit
import Foundation

/// Generic PWA-style prebuilt + OTA cache store for Match JSX bundles.
///
/// Offline-first: every screen ships a compiled-in bundle in `Bundle.main` so
/// cold start is instant and works with zero signal or login. In the background,
/// `refreshIfStale()` fetches `<baseURL>/<manifestPath>?schema=1` with
/// `If-None-Match`, verifies SHA-256 + smoke-boots each updated bundle via
/// `MatchJSXRuntime`, and atomically writes it to Application Support.
@MainActor
public final class MatchBundleStore: ObservableObject {
    public static let shared = MatchBundleStore()

    /// Match UI wire schema version this binary's renderer supports.
    public static let supportedSchemaVersion = 1

    public var baseURL: URL?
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
    }

    private struct BundleEntry: Decodable {
        let id: String
        let version: String
        let minSchema: Int
        let sha256: String
        let url: String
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

    /// Returns the validated OTA-cached JS bundle for `id`, if one exists.
    public func cachedSource(for id: String) -> String? {
        guard let url = Self.cachedURL(for: id),
              let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .utf8),
              !text.isEmpty else {
            return nil
        }
        return text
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
        guard let baseURL, !refreshing else { return }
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
            query: [URLQueryItem(name: "schema", value: String(Self.supportedSchemaVersion))],
            etag: etag
        ), let manifest = try? JSONDecoder().decode(ManifestResponse.self, from: manifestData) else {
            return
        }

        for entry in manifest.bundles where entry.minSchema <= Self.supportedSchemaVersion {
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
