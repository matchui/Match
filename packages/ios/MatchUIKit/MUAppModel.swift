import UIKit
#if canImport(MatchCore)
import MatchCore
#endif
import CoreText
@preconcurrency import UserNotifications

/// Boots a compiled Match JSX bundle (`<bundleName>.js`) inside JavaScriptCore and publishes its screen tree.
/// Observers set `onChange`.
@MainActor
public final class MUAppModel {
    /// Called after any published value changed.
    public var onChange: (() -> Void)?
    /// The app's own commands (`emitCommand` names the engine does not know). Return true when handled;
    /// a request (`_rid`) is then answered ok, otherwise it is refused as unsupported.
    public var onCommand: ((_ name: String, _ command: [String: Any]) -> Bool)?
    public private(set) var screen: MatchScreen?
    public private(set) var errorMessage: String? { didSet { if oldValue != errorMessage { onChange?() } } }
    public private(set) var debugErrors: [String] = [] { didSet { onChange?() } }
    public private(set) var liveReloadToast: String? { didSet { onChange?() } }
    public private(set) var vectorsVersion: Int = 0
    private let bundleName: String
    private var currentFactsJson: String
    private var currentEnvJson: String?
    private let liveReloadURL: URL?
    private var runtime: MatchJSXRuntime?
    /// The screen started again from new code (live reload, a patch) with nothing but its facts: say again what it was told
    /// in events, such as who is signed in and what was open.
    public var onRestart: (() -> Void)?
    private var clockTask: Task<Void, Never>?
    private var liveReloadTask: Task<Void, Never>?
    private var lastLiveVersion: String?
    private var clockAt = Date()
    private var isActive = true
    private var patchObserver: NSObjectProtocol?
    private var dataObserver: NSObjectProtocol?

    /// Disable the automatic hook snapshot when the host persists its own document.
    public let persistsSession: Bool
    private var stateStorageKey: String { "match.state.\(bundleName)" }
    private var stateHashKey: String { "match.state.hash.\(bundleName)" }
    private var currentScriptHash: String = ""

    public init(bundleName: String, initialFactsJson: String = "{}", liveReloadURL: URL? = nil, persistsSession: Bool = true) {
        self.persistsSession = persistsSession
        self.bundleName = bundleName
        self.currentFactsJson = initialFactsJson
        self.liveReloadURL = liveReloadURL
        Self.registerBundleFontsOnce()
        boot(restoreSaved: true)
        // a fix sent in a feedback reply or a push (MatchPatchStore) goes in, or goes away, at once
        patchObserver = NotificationCenter.default.addObserver(forName: MatchPatchStore.changedNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.boot(restoreSaved: false, onlyIfChanged: true) }
        }
        // Posted on the main queue, after every write to the store: also this screen's own.
        dataObserver = NotificationCenter.default.addObserver(forName: MatchData.changedNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let runtime = self.runtime, runtime.showsData else { return }
                self.syncClock()
                runtime.sendDataIfChanged()
                self.publishScreen()
            }
        }
        #if DEBUG
        startLiveReloadIfNeeded()
        #endif
    }

    public func recordError(_ message: String) {
        if debugErrors.first == message { return }
        debugErrors.insert(message, at: 0)
        if debugErrors.count > 20 { debugErrors.removeLast() }
        MatchMonitor.report("screen", message, screen: bundleName)
        #if DEBUG
        NSLog("[MatchRuntimeError] %@: %@", bundleName, message)
        let saved = MatchDevLiveReload.shared.serverURL
        let base = liveReloadURL ?? (!saved.isEmpty ? URL(string: saved) : nil)
        if let endpoint = base?.appendingPathComponent("api/runtime-error") {
            var req = URLRequest(url: endpoint)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(Bundle.main.bundleIdentifier, forHTTPHeaderField: "X-Match-App")
            req.httpBody = try? JSONSerialization.data(withJSONObject: ["bundle": bundleName, "message": message])
            URLSession.shared.dataTask(with: req).resume()
        }
        #endif
    }

    public func clearDebugErrors() {
        debugErrors.removeAll()
        errorMessage = nil
    }

    public func resetAndReboot() {
        UserDefaults.standard.removeObject(forKey: stateStorageKey)
        debugErrors.removeAll()
        errorMessage = nil
        boot(restoreSaved: false)
    }

    private func boot(restoreSaved: Bool, scriptOverride: String? = nil, onlyIfChanged: Bool = false) {
        let script: String
        let fromCache: Bool
        var fromPatch = false
        if let scriptOverride {
            script = scriptOverride
            fromCache = false
        } else if let patched = MatchPatchStore.shared.source(for: bundleName) {
            script = patched
            fromCache = false
            fromPatch = true
        } else if let resolved = MatchBundleStore.shared.resolveSource(for: bundleName) {
            script = resolved.script
            fromCache = resolved.fromCache
        } else {
            let msg = "Missing bundle \(bundleName).js"
            errorMessage = msg
            recordError(msg)
            return
        }
        var h: UInt64 = 14695981039346656037
        for b in script.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
        let scriptHash = String(h, radix: 16)
        if onlyIfChanged, runtime != nil, scriptHash == currentScriptHash { return }
        do {
            let rt = try MatchJSXRuntime(script: script, pushed: fromCache || fromPatch)
            self.currentScriptHash = scriptHash
            rt.onRuntimeError = { [weak self] msg in
                Task { @MainActor in self?.recordError(msg) }
            }
            if persistsSession {
                let savedHash = UserDefaults.standard.string(forKey: stateHashKey)
                if restoreSaved, savedHash == scriptHash,
                   let saved = UserDefaults.standard.string(forKey: stateStorageKey), !saved.isEmpty {
                    _ = rt.restore(stateJson: saved)
                } else if savedHash != scriptHash {
                    UserDefaults.standard.removeObject(forKey: stateStorageKey)
                    UserDefaults.standard.set(scriptHash, forKey: stateHashKey)
                }
            }
            _ = rt.setConfig(key: "host", json: MUVerbs.hostConfigJSON(subject: nil))
            if let env = currentEnvJson {
                _ = rt.setConfig(key: "env", json: env)
            }
            if currentFactsJson != "{}" {
                rt.update(factsJson: currentFactsJson)
            } else {
                rt.sendDataIfChanged() // an app without facts still has stored rows to show
            }
            let again = runtime != nil
            self.runtime = rt
            publishScreen()
            if again { DispatchQueue.main.async { [weak self] in self?.onRestart?() } }
        } catch {
            if fromPatch {
                MatchPatchStore.shared.clear()   // a patch that does not boot is dropped; the app's own screen comes back
                boot(restoreSaved: restoreSaved, scriptOverride: nil)
                return
            }
            if fromCache {
                MatchBundleStore.shared.quarantineCached(id: bundleName)
                boot(restoreSaved: restoreSaved, scriptOverride: nil)
                return
            }
            let msg = error.localizedDescription
            errorMessage = msg
            recordError(msg)
        }
    }

    #if DEBUG
    private func startLiveReloadIfNeeded() {
        guard let baseURL = liveReloadURL else { return }
        liveReloadTask?.cancel()
        let name = bundleName
        liveReloadTask = Task.detached(priority: .utility) { [weak self] in
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 1.5
            cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
            let session = URLSession(configuration: cfg)
            let verURL = baseURL.appendingPathComponent("version")
            let jsURL = baseURL.appendingPathComponent("\(name).js")
            while !Task.isCancelled {
                if let (data, resp) = try? await session.data(from: verURL),
                   (resp as? HTTPURLResponse)?.statusCode == 200,
                   let ver = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !ver.isEmpty {
                    let shouldReload = await MainActor.run { () -> Bool in
                        guard let self else { return false }
                        if self.lastLiveVersion == nil {
                            self.lastLiveVersion = ver
                            return true
                        }
                        if self.lastLiveVersion != ver {
                            self.lastLiveVersion = ver
                            return true
                        }
                        return false
                    }
                    if shouldReload,
                       let (jsData, jsResp) = try? await session.data(from: jsURL),
                       (jsResp as? HTTPURLResponse)?.statusCode == 200,
                       let script = String(data: jsData, encoding: .utf8), !script.isEmpty {
                        await MainActor.run {
                            guard let self else { return }
                            self.boot(restoreSaved: false, scriptOverride: script)
                            self.liveReloadToast = "Live Reloaded"
                            Task { @MainActor [weak self] in
                                try? await Task.sleep(nanoseconds: 1_400_000_000)
                                self?.liveReloadToast = nil
                            }
                        }
                    }
                }
                try? await Task.sleep(nanoseconds: 700_000_000)
            }
        }
    }
    #endif

    private static var didRegisterFonts = false
    private static func registerBundleFontsOnce() {
        guard !didRegisterFonts else { return }
        didRegisterFonts = true
        for ext in ["ttf", "otf"] {
            for url in Bundle.main.urls(forResourcesWithExtension: ext, subdirectory: nil) ?? [] {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
    }

    private func publishScreen() {
        guard let runtime else { return }
        let next = runtime.screen()
        if let err = runtime.lastDecodeError {
            UserDefaults.standard.removeObject(forKey: stateStorageKey)
            self.errorMessage = err
            recordError(err)
            return
        }
        self.errorMessage = nil
        if next?.vecs != self.screen?.vecs {
            self.vectorsVersion &+= 1
        }
        // W5: Opt-in screen animation so timers/scroll ticks don't jank unrelated layout.
        if next != self.screen {
            self.screen = next
            onChange?()
            if isActive { MatchMonitor.screen = bundleName }
            #if DEBUG
            if isActive { recordForFeedback() }
            #endif
        }
        performCommands(runtime.drainCommandsJson())
        scheduleClock()
    }

    public func tap(_ action: String, _ arg: String) {
        _ = dispatchTap(action, arg)
    }

    // Keep tap's Void signature for callbacks while exposing the runtime receipt to the fixture harness.
    func dispatchTap(_ action: String, _ arg: String) -> Bool {
        syncClock()
        guard let runtime else { return false }
        let handled = runtime.tap(action: action, arg: arg)
        publishScreen()
        return handled
    }

    /// New facts from the app (its own state: what is selected, what is recording), rendered at once.
    public func update(factsJson: String) {
        currentFactsJson = factsJson
        syncClock()
        guard let runtime else { return }
        runtime.update(factsJson: factsJson)
        publishScreen()
    }

    public func event(json: String) {
        syncClock()
        guard let runtime else { return }
        _ = runtime.event(json: json)
        publishScreen()
    }

    public func saveState() {
        guard persistsSession, let runtime, let json = runtime.stateJson(), !json.isEmpty else { return }
        UserDefaults.standard.set(json, forKey: stateStorageKey)
        if !currentScriptHash.isEmpty {
            UserDefaults.standard.set(currentScriptHash, forKey: stateHashKey)
        }
    }

    public func setEnv(
        size: CGSize,
        safeArea: UIEdgeInsets,
        keyboard: CGFloat = 0,
        fold: CGRect? = nil,
        dark: Bool,
        dynamicType: String,
        reduceMotion: Bool,
        regular: Bool
    ) {
        var obj: [String: Any] = [
            "w": Double(size.width),
            "h": Double(size.height),
            "top": Double(safeArea.top),
            "bottom": Double(safeArea.bottom),
            "left": Double(safeArea.left),
            "right": Double(safeArea.right),
            "keyboard": Double(keyboard),
            "scheme": dark ? "dark" : "light",
            "dynamicType": dynamicType,
            "reduceMotion": reduceMotion,
            "sizeClass": regular ? "regular" : "compact",
            "locale": Locale.current.identifier,
            "rtl": Locale.Language(identifier: Locale.current.identifier).characterDirection == .rightToLeft,
        ]
        if let fold { obj["fold"] = ["x": Double(fold.minX), "y": Double(fold.minY), "w": Double(fold.width), "h": Double(fold.height)] }
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let json = String(data: data, encoding: .utf8) else { return }
        currentEnvJson = json
        guard let runtime else { return }
        if runtime.setConfig(key: "env", json: json) {
            publishScreen()
        }
    }

    #if DEBUG
    /// A feedback report names the screen it is about, as it does for screens inside another app (MUScreenDriver).
    private func recordForFeedback() {
        MatchDevLiveReload.shared.recordActiveScreen(id: bundleName, part: "", factsJSON: currentFactsJson, screenJSON: "")
    }
    #endif

    public func setActive(_ active: Bool) {
        guard active != isActive else { return }
        #if DEBUG
        if active { recordForFeedback() } else { MatchDevLiveReload.shared.forgetActiveScreen(id: bundleName, part: "") }
        #endif
        if active {
            isActive = true
            MatchMonitor.screen = bundleName
            clockAt = Date()
            publishScreen()
        } else {
            syncClock()
            saveState()
            isActive = false
            clockTask?.cancel()
            clockTask = nil
        }
    }

    #if DEBUG
    private var fixtureClock = false

    /// Opt in before driving controls to exclude wall time from fixture playback.
    public func advanceFixtureClock(by milliseconds: Double = 0) {
        fixtureClock = true
        clockTask?.cancel()
        clockTask = nil
        if milliseconds > 0 {
            _ = runtime?.advance(ms: milliseconds)
            publishScreen()
        }
    }
    #endif

    private func syncClock() {
        #if DEBUG
        guard !fixtureClock else { return }
        #endif
        guard isActive else { return }
        let now = Date()
        let elapsed = now.timeIntervalSince(clockAt) * 1000
        if elapsed > 0 { _ = runtime?.advance(ms: elapsed) }
        clockAt = now
    }

    private func scheduleClock() {
        #if DEBUG
        guard !fixtureClock else { return }
        #endif
        clockTask?.cancel()
        clockTask = nil
        guard isActive, let runtime else { return }
        let delay = runtime.nextTimerMs()
        guard delay >= 0 else { return }
        clockTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(max(1, delay)) * 1_000_000)
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self else { return }
                self.syncClock()
                self.publishScreen()
            }
        }
    }

    private func reply(id: String?, ok: Bool, data: Any? = nil, error: String? = nil) {
        guard let id else { return }
        var payload: [String: Any] = ["e": "@reply", "id": id, "ok": ok]
        if let data { payload["data"] = data }
        if let error { payload["error"] = error }
        if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
           let json = String(data: jsonData, encoding: .utf8) {
            event(json: json)
        }
    }

    private func performCommands(_ json: String) {
        guard let data = json.data(using: .utf8),
              let commands = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
        for cmd in commands {
            guard let name = cmd["c"] as? String else { continue }
            let rid = cmd["_rid"] as? String
            switch name {
            case "clipboard.write":
                if let text = cmd["text"] as? String { UIPasteboard.general.string = text }
                reply(id: rid, ok: true, data: true)
            case "clipboard.read":
                reply(id: rid, ok: true, data: UIPasteboard.general.string ?? "")
            case "haptic":
                performHaptic(style: cmd["style"] as? String ?? "medium")
                reply(id: rid, ok: true, data: true)
            case "link.open":
                if let raw = cmd["url"] as? String, let url = URL(string: raw) {
                    UIApplication.shared.open(url)
                }
                reply(id: rid, ok: true, data: true)
            case "settings.open":
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
                reply(id: rid, ok: true, data: true)
            case "share":
                share(items: [cmd["url"] as? String, cmd["text"] as? String].compactMap { $0 })
                reply(id: rid, ok: true, data: true)
            case "store.get":
                let key = cmd["key"] as? String ?? ""
                let val = UserDefaults.standard.string(forKey: "match.kv.\(bundleName).\(key)")
                reply(id: rid, ok: true, data: val as Any)
            case "store.set":
                let key = cmd["key"] as? String ?? ""
                let val = cmd["value"] as? String ?? ""
                UserDefaults.standard.set(val, forKey: "match.kv.\(bundleName).\(key)")
                reply(id: rid, ok: true, data: true)
            case "store.remove":
                let key = cmd["key"] as? String ?? ""
                UserDefaults.standard.removeObject(forKey: "match.kv.\(bundleName).\(key)")
                reply(id: rid, ok: true, data: true)
            case "notify.schedule":
                let title = cmd["title"] as? String ?? ""
                let body = cmd["body"] as? String ?? ""
                let seconds = Double(cmd["seconds"] as? String ?? "5") ?? 5
                scheduleNotification(title: title, body: body, seconds: max(1, seconds), rid: rid)
            default:
                if onCommand?(name, cmd) == true {
                    reply(id: rid, ok: true, data: true)
                } else if MUVerbs.handlers[name] != nil, let one = try? JSONSerialization.data(withJSONObject: [cmd]) {
                    MUVerbs.perform(one, screenId: bundleName, subject: nil, presenter: nil) { [weak self] in self?.event(json: $0) }
                } else if rid != nil {
                    reply(id: rid, ok: false, error: "Unsupported command: \(name)")
                }
            }
        }
    }

    private func scheduleNotification(title: String, body: String, seconds: Double, rid: String?) {
        Task { @MainActor [weak self] in
            let center = UNUserNotificationCenter.current()
            do {
                let granted = try await center.requestAuthorization(options: [.alert, .sound])
                guard granted else {
                    self?.reply(id: rid, ok: false, error: "Permission denied")
                    return
                }
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body
                content.sound = .default
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
                let req = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: trigger)
                try await center.add(req)
                self?.reply(id: rid, ok: true, data: true)
            } catch {
                self?.reply(id: rid, ok: false, error: error.localizedDescription)
            }
        }
    }

    private func performHaptic(style: String) {
        switch style {
        case "light": UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case "heavy": UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
        case "soft": UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        case "rigid": UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
        case "selection": UISelectionFeedbackGenerator().selectionChanged()
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
        default: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
    }

    private func share(items: [Any]) {
        guard !items.isEmpty, let presenter = topViewController() else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = presenter.view
        vc.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
        presenter.present(vc, animated: true)
    }

    private func topViewController(base: UIViewController? = nil) -> UIViewController? {
        let root = base ?? UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }
            .first
        if let nav = root as? UINavigationController { return topViewController(base: nav.visibleViewController) }
        if let tab = root as? UITabBarController { return topViewController(base: tab.selectedViewController) }
        if let presented = root?.presentedViewController { return topViewController(base: presented) }
        return root
    }
}

