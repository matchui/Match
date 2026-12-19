import Foundation
#if canImport(JavaScriptCore)
import JavaScriptCore
#endif
#if canImport(WidgetKit)
import WidgetKit
#endif

/// Snapshot & timeline persistence shared between the host app and its WidgetKit extension
/// via an App Group container.
///
/// Recommended pattern (lowest memory, < 5 MB in the widget extension):
/// 1. In the host app, render the Match widget JSX bundle for each supported `MatchWidgetFamily`
///    whenever relevant data changes and call `store.save(json:widgetId:family:)`.
/// 2. Call `MatchWidgetStore.reloadTimelines(ofKind: widgetId)`.
/// 3. In the WidgetKit extension, `MatchWidgetTimelineProvider` reads the pre-rendered wire JSON
///    and renders `MatchWidgetView` directly in SwiftUI — no JS VM needed in the extension.
public final class MatchWidgetStore: @unchecked Sendable {
    public let appGroup: String
    private let fileManager: FileManager

    public init(appGroup: String, fileManager: FileManager = .default) {
        self.appGroup = appGroup
        self.fileManager = fileManager
    }

    private var snapshotsDirectory: URL? {
        guard let root = fileManager.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            return nil
        }
        return root.appendingPathComponent("match-widgets", isDirectory: true)
    }

    private func fileURL(widgetId: String, family: MatchWidgetFamily) -> URL? {
        snapshotsDirectory?.appendingPathComponent("\(sanitize(widgetId))__\(family.rawValue).json")
    }

    private func defaultsKey(widgetId: String, family: MatchWidgetFamily) -> String {
        "match.widget.\(sanitize(widgetId)).\(family.rawValue)"
    }

    private func sanitize(_ id: String) -> String {
        id.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
    }

    /// Save a pre-rendered Match Wire v1 JSON string for a widget family.
    @discardableResult
    public func save(json: String, widgetId: String, family: MatchWidgetFamily) -> Bool {
        guard let data = json.data(using: .utf8) else { return false }
        if let dir = snapshotsDirectory, let url = fileURL(widgetId: widgetId, family: family) {
            do {
                try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
                try data.write(to: url, options: .atomic)
                return true
            } catch {
                // Fall back to App Group UserDefaults below.
            }
        }
        if let defaults = UserDefaults(suiteName: appGroup) {
            defaults.set(json, forKey: defaultsKey(widgetId: widgetId, family: family))
            return true
        }
        return false
    }

    /// Load the latest pre-rendered `MatchWidgetDocument` for a widget family.
    public func load(widgetId: String, family: MatchWidgetFamily) -> MatchWidgetDocument? {
        if let url = fileURL(widgetId: widgetId, family: family),
           let data = try? Data(contentsOf: url),
           let doc = try? MatchWidgetDocument.decode(from: data) {
            return doc
        }
        if let defaults = UserDefaults(suiteName: appGroup),
           let json = defaults.string(forKey: defaultsKey(widgetId: widgetId, family: family)),
           let doc = try? MatchWidgetDocument.decode(from: json) {
            return doc
        }
        return nil
    }

    /// Remove all cached snapshots for a widget ID.
    public func clear(widgetId: String) {
        for family in MatchWidgetFamily.allCases {
            if let url = fileURL(widgetId: widgetId, family: family) {
                try? fileManager.removeItem(at: url)
            }
            UserDefaults(suiteName: appGroup)?.removeObject(forKey: defaultsKey(widgetId: widgetId, family: family))
        }
    }

    /// Trigger WidgetKit to reload timelines for a widget kind (or all widgets when `kind` is nil).
    public static func reloadTimelines(ofKind kind: String? = nil) {
        #if canImport(WidgetKit)
        if let kind {
            WidgetCenter.shared.reloadTimelines(ofKind: kind)
        } else {
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif
    }
}

// MARK: - Optional One-Shot JS Evaluator (for live bundle rendering in app or extension)

#if canImport(JavaScriptCore)
/// Evaluates a compiled Match widget JS bundle once and immediately releases its `JSContext`
/// so memory stays well within WidgetKit's ~30 MB extension limit.
public enum MatchWidgetJSEvaluator {
    public static func render(
        bundleSource: String,
        bundleId: String,
        family: MatchWidgetFamily,
        factsJson: String = "{}",
        scheme: String = "dark",
        locale: String = Locale.current.identifier
    ) -> String? {
        let vm = JSVirtualMachine()
        guard let ctx = JSContext(virtualMachine: vm) else { return nil }
        ctx.evaluateScript(bundleSource)

        let dims = family.defaultSize
        let envJson = """
        {"w":\(dims.w),"h":\(dims.h),"top":0,"bottom":0,"scheme":"\(scheme)","locale":"\(locale)","widgetFamily":"\(family.rawValue)"}
        """

        // Prefer MatchWidgetBundleExport.renderWidget(family, factsJson, envJson) when present.
        let driver = """
        (function(id, family, factsJson, envJson) {
          var reg = (typeof globalThis !== 'undefined' && globalThis.__MATCH_BUNDLES__) || {};
          var b = reg[id] || (typeof globalThis !== 'undefined' && (globalThis.__MATCH_BUNDLE__ || globalThis.__matchBundle)) || (Object.keys(reg).length ? reg[Object.keys(reg)[0]] : null);
          if (!b) return null;
          if (typeof b.renderWidget === 'function') {
            return b.renderWidget(family, factsJson, envJson);
          }
          if (typeof b.createSession === 'function') {
            var s = b.createSession();
            s.setConfig('env', envJson);
            if (factsJson) s.update(factsJson);
            return s.screenJson(family);
          }
          return null;
        })
        """
        guard let fn = ctx.evaluateScript(driver),
              let result = fn.call(withArguments: [bundleId, family.rawValue, factsJson, envJson]),
              result.isString else {
            return nil
        }
        return result.toString()
    }

    /// Convenience helper for the host app: renders every requested family from a Match widget
    /// bundle, writes them to `MatchWidgetStore`, and triggers `WidgetCenter` reload.
    @discardableResult
    public static func publishAll(
        bundleSource: String,
        bundleId: String,
        widgetKind: String? = nil,
        families: [MatchWidgetFamily] = [.small, .medium, .large],
        factsJson: String = "{}",
        scheme: String = "dark",
        store: MatchWidgetStore
    ) -> Int {
        var saved = 0
        for family in families {
            if let json = render(
                bundleSource: bundleSource,
                bundleId: bundleId,
                family: family,
                factsJson: factsJson,
                scheme: scheme
            ) {
                if store.save(json: json, widgetId: widgetKind ?? bundleId, family: family) {
                    saved += 1
                }
            }
        }
        if saved > 0 {
            MatchWidgetStore.reloadTimelines(ofKind: widgetKind ?? bundleId)
        }
        return saved
    }
}
#endif
