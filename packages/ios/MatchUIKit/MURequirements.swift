import Foundation

// What a bundle needs from the app it lands in, and whether this app has it.
//
// A bundle may carry `requires` (an app version range per platform, app-wide verbs, engine
// features, data collections) and `data` (the stored data it shows). build.mjs writes both into
// the bundle's second line, `/*match-meta:{…}*/`, so they are read without running the bundle:
// the server offers each app the newest build it satisfies, and the app checks again before it
// stores a download and before it loads a cached one (an app update can change the answer).

/// A bundle's `requires`.
public struct MatchRequires: Equatable {
    /// App version range per platform (`ios`, `android`); a platform left out takes any version.
    public var app: [String: String] = [:]
    public var caps: [String] = []
    public var ui: [String] = []
    /// Data collections and the lowest version of each.
    public var data: [String: Int] = [:]

    public var isEmpty: Bool { app.isEmpty && caps.isEmpty && ui.isEmpty && data.isEmpty }

    public init() {}

    init(json: [String: Any]) {
        if let a = json["app"] as? [String: Any] { app = a.compactMapValues { $0 as? String } }
        caps = (json["caps"] as? [Any])?.compactMap { $0 as? String } ?? []
        ui = (json["ui"] as? [Any])?.compactMap { $0 as? String } ?? []
        if let d = json["data"] as? [String: Any] { data = d.compactMapValues { ($0 as? NSNumber)?.intValue } }
    }
}

/// What a bundle says about itself in its second line.
public struct MatchBundleMeta {
    public var requires = MatchRequires()
    /// The stored data the screen shows: binding name to query (`{from, where, order, …}`).
    public var data: [String: [String: Any]] = [:]
    /// The collections the bundle brings along (`MatchData.declare`).
    public var collections: [[String: Any]] = []
    /// The bundle's colours by scheme (`light`, `dark`) and tone name: what `MUTheme.bundle(_:)` takes.
    public var theme: [String: [String: String]] = [:]

    static let prefix = "/*match-meta:"

    /// Reads the meta line of `code`; a bundle without one needs nothing and shows no stored data.
    public static func read(_ code: String) -> MatchBundleMeta {
        var meta = MatchBundleMeta()
        // The header is one of the first two lines (after `/*match-built:…*/`).
        // Check the prefix before looking for a newline. The next line is usually
        // the entire minified program, and even String.count scans it end to end.
        var rest = code[...]
        if rest.hasPrefix("/*"), !rest.hasPrefix(prefix), let newline = rest.firstIndex(of: "\n") {
            rest = rest[rest.index(after: newline)...]
        }
        guard rest.hasPrefix(prefix) else { return meta }
        let line = rest.prefix { $0 != "\n" }
        guard line.hasSuffix("*/") else { return meta }
        let json = line.dropFirst(prefix.count).dropLast(2)
        if let obj = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] {
            if let r = obj["requires"] as? [String: Any] { meta.requires = MatchRequires(json: r) }
            if let d = obj["data"] as? [String: Any] { meta.data = d.compactMapValues { $0 as? [String: Any] } }
            if let c = obj["collections"] as? [[String: Any]] { meta.collections = c }
            if let t = obj["theme"] as? [String: Any] { meta.theme = t.compactMapValues { $0 as? [String: String] } }
        }
        return meta
    }
}

#if canImport(UIKit)
/// This app, as bundles' requirements see it.
@MainActor
public enum MatchHost {
    public static let platform = "ios"

    /// The app's version (`CFBundleShortVersionString`); set it to test another one.
    public static var appVersion: String =
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"

    /// Whether this app has everything `requires` names.
    public static func satisfies(_ requires: MatchRequires) -> Bool {
        unmet(requires) == nil
    }

    /// The first requirement this app lacks, for the log; nil when it has them all.
    public static func unmet(_ requires: MatchRequires) -> String? {
        if let range = requires.app[platform], !MatchVersion.satisfies(appVersion, range: range) {
            return "app \(appVersion) is outside \(range)"
        }
        for verb in requires.caps where MUVerbs.handlers[verb] == nil { return "verb \(verb)" }
        for feature in requires.ui where !MUVerbs.engineFeatures.contains(feature) { return "engine feature \(feature)" }
        let held = MatchData.shared.versions
        for (collection, version) in requires.data.sorted(by: { $0.key < $1.key }) where (held[collection] ?? 0) < version {
            return "data \(collection) v\(version)"
        }
        return nil
    }
}
#endif
