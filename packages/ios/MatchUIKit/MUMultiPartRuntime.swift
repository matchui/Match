import Foundation

/// A Match JSX bundle drawing multiple named parts of one screen from a view JSON
/// (`{"parts":[…], …}`), with bounded reload on fault.
@MainActor
public final class MUMultiPartRuntime {
    private let loadCore: () -> MatchJSXRuntime?
    private var core: MatchJSXRuntime?
    private var reloads = 0
    private var lastView = Data()
    private var lastJSON: [String: Data] = [:]
    public private(set) var screens: [String: MatchScreen] = [:]

    private struct View: Decodable { let parts: [String]? }

    public init(loadCore: @escaping () -> MatchJSXRuntime?) {
        self.loadCore = loadCore
    }

    /// Returns the raw JSON for each part whose screen changed (`nil` once hidden).
    public func redraw(view: Data, parts: [String]) -> [String: Data?] {
        guard view != lastView || core?.hasFaulted == true else { return [:] }
        if core == nil || core?.hasFaulted == true {
            guard reloads < 3 else { return [:] }
            reloads += 1
            core = loadCore()
        }
        guard let jsx = core, jsx.update(factsJSON: String(decoding: view, as: UTF8.self)), !jsx.hasFaulted else {
            return [:]
        }
        let shown = Set((try? JSONDecoder().decode(View.self, from: view))?.parts ?? [])
        var changes: [String: Data?] = [:]
        for part in parts {
            guard shown.contains(part) else {
                if lastJSON.removeValue(forKey: part) != nil {
                    changes.updateValue(nil, forKey: part)
                    screens[part] = nil
                }
                continue
            }
            let data = jsx.screenJSON(part)
            if jsx.hasFaulted { lastView = Data(); return changes }
            guard data != lastJSON[part] else { continue }
            lastJSON[part] = data
            // Read from the JS objects, not the JSON (several times faster, reuses unchanged nodes);
            // the JSON is still handed on for hosts that keep their own model of the screen.
            if let s = jsx.screen(part: part), !jsx.hasFaulted { screens[part] = s }
            changes.updateValue(data, forKey: part)
        }
        lastView = view
        return changes
    }
}
