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
/// A call made with `request()` in the bundle waits for its answer: `resolve` or `reject` it.
@MainActor
public struct MUVerbCall {
    public let verb: String
    public let fields: [String: String]
    public let subject: MUSubject?
    public let screenId: String
    public weak var presenter: UIViewController?
    /// The request's id (`_rid`) and where its answer goes (the screen's core); nil for a plain call.
    let rid: String?
    let answer: ((String) -> Void)?

    public init(verb: String, fields: [String: String], subject: MUSubject?, screenId: String,
                presenter: UIViewController?, rid: String? = nil, answer: ((String) -> Void)? = nil) {
        self.verb = verb
        self.fields = fields
        self.subject = subject
        self.screenId = screenId
        self.presenter = presenter
        self.rid = rid
        self.answer = answer
    }

    public func str(_ key: String) -> String { fields[key] ?? "" }

    /// Whether the bundle waits for an answer (`request(verb)`).
    public var wantsAnswer: Bool { rid != nil && answer != nil }

    /// Answers the bundle's `request()`: its promise resolves with `data` (JSON-serializable).
    public func resolve(_ data: Any? = true) { send(ok: true, data: data, error: nil) }

    /// Answers the bundle's `request()` with a failure: its promise rejects with `message`.
    public func reject(_ message: String) { send(ok: false, data: nil, error: message) }

    private func send(ok: Bool, data: Any?, error: String?) {
        guard let rid, let answer else { return }
        var d: [String: Any] = ["e": "@reply", "id": rid, "ok": ok]
        if let data, JSONSerialization.isValidJSONObject([data]) { d["data"] = data }
        if let error { d["error"] = error }
        guard let json = try? JSONSerialization.data(withJSONObject: d),
              let s = String(data: json, encoding: .utf8) else { return }
        answer(s)
    }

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
    /// Verbs that answer a `request()` themselves; any other verb is answered `true` once it ran.
    private static var answering: Set<String> = []

    /// Adds or replaces a verb. Its name must have a dot.
    public static func register(_ verb: String, _ handler: @escaping (MUVerbCall) -> Void) {
        precondition(verb.contains("."), "a verb's name has a dot: \(verb)")
        handlers[verb] = handler
        answering.remove(verb)
    }

    /// Adds a verb whose result goes back to the bundle: what `handler` returns resolves the
    /// bundle's `request(verb)`, what it throws rejects it (a plain `hostCall` ignores both).
    public static func registerRequest(_ verb: String, _ handler: @escaping (MUVerbCall) async throws -> Any?) {
        register(verb) { call in
            Task { @MainActor in
                do { call.resolve(try await handler(call) ?? NSNull()) } catch { call.reject(error.localizedDescription) }
            }
        }
        answering.insert(verb)
    }

    /// What this engine draws beyond the first wire, sent as `host.ui`: bundles gate newer props on it
    /// (`canDraw`) and keep an older path for engines that lack them.
    public static let engineFeatures = ["canvas", "chart.bands", "chart.scrub", "chart.segments", "gesture.live", "text.links"]

    /// The `host` config for a screen showing `subject`.
    public static func hostConfigJSON(subject: MUSubject?) -> String {
        var d: [String: Any] = ["v": version, "caps": handlers.keys.sorted(), "ui": engineFeatures]
        let data = MatchData.shared.versions
        if !data.isEmpty { d["data"] = data }
        if let subject { d["subject"] = subject.wire }
        guard let data = try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]),
              let s = String(data: data, encoding: .utf8) else { return "null" }
        return s
    }

    /// Performs the verbs among a screen's queued commands; the rest are the screen's own.
    /// `answer` takes a request's reply (an `@reply` event for the screen's core).
    public static func perform(_ json: Data, screenId: String, subject: MUSubject?, presenter: UIViewController?,
                               answer: ((String) -> Void)? = nil) {
        guard let arr = (try? JSONSerialization.jsonObject(with: json)) as? [[String: Any]] else { return }
        for d in arr {
            guard let verb = d["c"] as? String, verb.contains(".") else { continue }
            var fields: [String: String] = [:]
            for (k, v) in d where k != "c" && k != "_rid" {
                if let s = v as? String { fields[k] = s } else if let n = v as? NSNumber { fields[k] = n.stringValue }
            }
            let call = MUVerbCall(verb: verb, fields: fields, subject: subject, screenId: screenId,
                                  presenter: presenter, rid: d["_rid"] as? String, answer: answer)
            guard let handler = handlers[verb] else {
                #if DEBUG
                print("Match: \(screenId) queued verb \(verb), which this app does not perform")
                #endif
                call.reject("unsupported: \(verb)")
                continue
            }
            handler(call)
            if !answering.contains(verb) { call.resolve(true) }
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

    private static weak var activeToast: UILabel?

    /// Shows a transient bottom toast on `host` (auto-fades after 2.5 s).
    public static func presentToast(_ message: String, on host: UIView) {
        activeToast?.removeFromSuperview()
        let label = MUVerbToastLabel()
        label.text = message
        label.font = .systemFont(ofSize: 14, weight: .semibold)
        label.textColor = MUHost.toastTextColor
        label.backgroundColor = MUHost.toastBackground
        label.numberOfLines = 0
        label.textAlignment = .center
        label.layer.cornerRadius = 20
        label.layer.masksToBounds = true
        label.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: host.centerXAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: host.leadingAnchor, constant: 16),
            label.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.bottomAnchor, constant: -40),
        ])
        activeToast = label
        UIAccessibility.post(notification: .announcement, argument: message)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak label] in
            guard let label, activeToast === label else { return }
            UIView.animate(withDuration: 0.2, animations: { label.alpha = 0 }) { _ in label.removeFromSuperview() }
        }
    }

    static let builtIn: [String: (MUVerbCall) -> Void] = [
        "link.open": { call in
            if let url = URL(string: call.str("url")) { openExternal(url) }
        },
        // The dialler with the number in it; the system asks before it calls.
        "phone.dial": { call in
            let raw = call.str("number")
            let number = (raw.hasPrefix("+") ? "+" : "") + raw.filter { $0.isASCII && $0.isNumber }
            guard number.contains(where: \.isNumber), let url = URL(string: "tel:\(number)") else { return }
            UIApplication.shared.open(url) { ok in
                // A device that cannot call still shows whom to call.
                if !ok, let host = call.presentingController?.view { presentToast(raw, on: host) }
            }
        },
        "share.sheet": { call in
            let url = URL(string: call.str("url")).flatMap { $0.scheme == nil ? nil : $0 }
            let items: [Any] = [url as Any?, call.str("text").isEmpty ? nil : call.str("text")].compactMap { $0 }
            if !items.isEmpty { presentShare(items, for: call) }
        },
        "clipboard.write": { call in
            UIPasteboard.general.string = call.str("text")
        },
        "toast.show": { call in
            let msg = MUHost.toastText(call.str("key"), call.str("text"))
            guard !msg.isEmpty, let host = call.presentingController?.view else { return }
            presentToast(msg, on: host)
        },
        "settings.open": { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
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

private final class MUVerbToastLabel: UILabel {
    private let insets = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)

    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: insets)) }

    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + insets.left + insets.right, height: s.height + insets.top + insets.bottom)
    }
}
