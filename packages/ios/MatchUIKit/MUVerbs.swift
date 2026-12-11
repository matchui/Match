import UIKit

// App-wide verbs: commands any screen may queue that the app performs itself, for every
// screen, with no per-screen native code. A verb's name always has a dot (`link.open`,
// `gpx.share`), so it never collides with a screen's own commands. The host tells each
// bundle which verbs it performs and what the screen shows (config `host`), so a bundle
// pushed over the air shows a control only when the app it lands in can act on it.

/// What a screen is showing (`{kind: "trail", id: "…"}`), sent to its bundle and handed to
/// every verb the screen queues. `object` is the app's own model, never serialized.
public struct MUSubject {
    public let kind: String
    public let id: String
    public let fields: [String: String]
    public let object: Any?

    public init(kind: String, id: String, fields: [String: String] = [:], object: Any? = nil) {
        self.kind = kind
        self.id = id
        self.fields = fields
        self.object = object
    }

    var wire: [String: String] {
        var d = fields
        d["kind"] = kind
        d["id"] = id
        return d
    }
}

/// One verb call: its fields (every value a string), the screen's subject and who presents.
@MainActor
public struct MUVerbCall {
    public let verb: String
    public let fields: [String: String]
    public let subject: MUSubject?
    public let screenId: String
    public weak var presenter: UIViewController?

    public func str(_ key: String) -> String { fields[key] ?? "" }

    /// The controller to present a sheet from: the screen's presenter, else the top one.
    public var presentingController: UIViewController? {
        presenter?.mu_top ?? UIApplication.shared.muTopViewController
    }
}

@MainActor
public enum MUVerbs {
    /// The host contract's version, sent as `host.v` (1: verbs + subject).
    public static let version = 1

    /// Every verb this app performs. The app adds its own at launch (`MUVerbs.register`);
    /// the keys are what bundles see as `caps`, so the list is always the truth.
    public private(set) static var handlers: [String: (MUVerbCall) -> Void] = builtIn

    /// Adds or replaces a verb. Its name must have a dot.
    public static func register(_ verb: String, _ handler: @escaping (MUVerbCall) -> Void) {
        precondition(verb.contains("."), "a verb's name has a dot: \(verb)")
        handlers[verb] = handler
    }

    /// The `host` config for a screen showing `subject`.
    public static func hostConfigJSON(subject: MUSubject?) -> String {
        var d: [String: Any] = ["v": version, "caps": handlers.keys.sorted()]
        if let subject { d["subject"] = subject.wire }
        guard let data = try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]),
              let s = String(data: data, encoding: .utf8) else { return "null" }
        return s
    }

    /// Performs the verbs among a screen's queued commands; the rest are the screen's own.
    public static func perform(_ json: Data, screenId: String, subject: MUSubject?, presenter: UIViewController?) {
        guard let arr = (try? JSONSerialization.jsonObject(with: json)) as? [[String: Any]] else { return }
        for d in arr {
            guard let verb = d["c"] as? String, verb.contains(".") else { continue }
            guard let handler = handlers[verb] else {
                #if DEBUG
                print("Match: \(screenId) queued verb \(verb), which this app does not perform")
                #endif
                continue
            }
            var fields: [String: String] = [:]
            for (k, v) in d where k != "c" {
                if let s = v as? String { fields[k] = s } else if let n = v as? NSNumber { fields[k] = n.stringValue }
            }
            handler(MUVerbCall(verb: verb, fields: fields, subject: subject, screenId: screenId, presenter: presenter))
        }
    }

    /// Performs one verb (a button's `href` / `share` comes here too). False: this app lacks it.
    @discardableResult
    public static func call(_ verb: String, _ fields: [String: String], presenter: UIViewController?) -> Bool {
        guard let handler = handlers[verb] else { return false }
        handler(MUVerbCall(verb: verb, fields: fields, subject: nil, screenId: "", presenter: presenter))
        return true
    }

    /// Presents the system share sheet with `items` from the call's presenter.
    public static func presentShare(_ items: [Any], for call: MUVerbCall, sourceView: UIView? = nil) {
        guard let vc = call.presentingController else { return }
        let share = UIActivityViewController(activityItems: items, applicationActivities: nil)
        share.popoverPresentationController?.sourceView = sourceView ?? vc.view
        if sourceView == nil, let v = vc.view {
            share.popoverPresentationController?.sourceRect = CGRect(x: v.bounds.midX, y: v.bounds.midY, width: 0, height: 0)
        }
        vc.present(share, animated: true)
    }

    /// Opens `url` with the system (http, https and mail only).
    public static func openExternal(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) else { return }
        UIApplication.shared.open(url)
    }

    static let builtIn: [String: (MUVerbCall) -> Void] = [
        "link.open": { call in
            if let url = URL(string: call.str("url")) { openExternal(url) }
        },
        "share.sheet": { call in
            let url = URL(string: call.str("url")).flatMap { $0.scheme == nil ? nil : $0 }
            let items: [Any] = [url as Any?, call.str("text").isEmpty ? nil : call.str("text")].compactMap { $0 }
            if !items.isEmpty { presentShare(items, for: call) }
        },
        "clipboard.write": { call in
            UIPasteboard.general.string = call.str("text")
        },
        "haptic.play": { call in
            switch call.str("style") {
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
            case "selection": UISelectionFeedbackGenerator().selectionChanged()
            case "light": UIImpactFeedbackGenerator(style: .light).impactOccurred()
            case "heavy": UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            }
        },
    ]
}
