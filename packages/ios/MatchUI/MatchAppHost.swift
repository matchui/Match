import SwiftUI
import UIKit
import CoreText
@preconcurrency import UserNotifications

/// Generic host view: boots any compiled Match JSX bundle (`<bundleName>.js`) inside JavaScriptCore
/// and renders its orthogonal primitive screen tree + native SwiftUI containers (P0–P10).
@MainActor
public final class MatchAppModel: ObservableObject {
    @Published public private(set) var screen: MatchScreen?
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var debugErrors: [String] = []
    @Published public private(set) var liveReloadToast: String?
    public private(set) var vectorsVersion: Int = 0
    private let bundleName: String
    private let initialFactsJson: String
    private let liveReloadURL: URL?
    private var runtime: MatchJSXRuntime?
    private var clockTask: Task<Void, Never>?
    private var liveReloadTask: Task<Void, Never>?
    private var lastLiveVersion: String?
    private var clockAt = Date()
    private var isActive = true

    private var stateStorageKey: String { "match.state.\(bundleName)" }
    private var stateHashKey: String { "match.state.hash.\(bundleName)" }
    private var currentScriptHash: String = ""

    public init(bundleName: String, initialFactsJson: String = "{}", liveReloadURL: URL? = nil) {
        self.bundleName = bundleName
        self.initialFactsJson = initialFactsJson
        self.liveReloadURL = liveReloadURL
        Self.registerBundleFontsOnce()
        boot(restoreSaved: true)
        #if DEBUG
        startLiveReloadIfNeeded()
        #endif
    }

    public func recordError(_ message: String) {
        if debugErrors.first == message { return }
        debugErrors.insert(message, at: 0)
        if debugErrors.count > 20 { debugErrors.removeLast() }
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

    private func boot(restoreSaved: Bool, scriptOverride: String? = nil) {
        let script: String
        let fromCache: Bool
        if let scriptOverride {
            script = scriptOverride
            fromCache = false
        } else if let resolved = MatchBundleStore.shared.resolveSource(for: bundleName) {
            script = resolved.script
            fromCache = resolved.fromCache
        } else {
            let msg = "Missing bundle \(bundleName).js"
            errorMessage = msg
            recordError(msg)
            return
        }
        do {
            let rt = try MatchJSXRuntime(script: script, pushed: fromCache)
            var h: UInt64 = 14695981039346656037
            for b in script.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
            let scriptHash = String(h, radix: 16)
            self.currentScriptHash = scriptHash
            rt.onRuntimeError = { [weak self] msg in
                Task { @MainActor in self?.recordError(msg) }
            }
            let savedHash = UserDefaults.standard.string(forKey: stateHashKey)
            if restoreSaved, savedHash == scriptHash,
               let saved = UserDefaults.standard.string(forKey: stateStorageKey), !saved.isEmpty {
                _ = rt.restore(stateJson: saved)
            } else if savedHash != scriptHash {
                UserDefaults.standard.removeObject(forKey: stateStorageKey)
                UserDefaults.standard.set(scriptHash, forKey: stateHashKey)
            }
            if initialFactsJson != "{}" {
                rt.update(factsJson: initialFactsJson)
            }
            self.runtime = rt
            publishScreen()
        } catch {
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
            return
        }
        self.errorMessage = nil
        if next?.vecs != self.screen?.vecs {
            self.vectorsVersion &+= 1
        }
        // W5: Opt-in screen animation so timers/scroll ticks don't jank unrelated layout.
        if next != self.screen {
            if next?.anim == true {
                withAnimation(.snappy(duration: 0.22)) {
                    self.screen = next
                }
            } else {
                self.screen = next
            }
        }
        performCommands(runtime.drainCommandsJson())
        scheduleClock()
    }

    public func tap(_ action: String, _ arg: String) {
        syncClock()
        guard let runtime else { return }
        _ = runtime.tap(action: action, arg: arg)
        publishScreen()
    }

    public func event(json: String) {
        syncClock()
        guard let runtime else { return }
        _ = runtime.event(json: json)
        publishScreen()
    }

    public func saveState() {
        guard let runtime, let json = runtime.stateJson(), !json.isEmpty else { return }
        UserDefaults.standard.set(json, forKey: stateStorageKey)
        if !currentScriptHash.isEmpty {
            UserDefaults.standard.set(currentScriptHash, forKey: stateHashKey)
        }
    }

    public func setEnv(
        size: CGSize,
        safeArea: EdgeInsets,
        scheme: ColorScheme,
        dynamicType: DynamicTypeSize,
        reduceMotion: Bool,
        sizeClass: UserInterfaceSizeClass?
    ) {
        guard let runtime else { return }
        let obj: [String: Any] = [
            "w": Double(size.width),
            "h": Double(size.height),
            "top": Double(safeArea.top),
            "bottom": Double(safeArea.bottom),
            "left": Double(safeArea.leading),
            "right": Double(safeArea.trailing),
            "scheme": scheme == .light ? "light" : "dark",
            "dynamicType": String(describing: dynamicType),
            "reduceMotion": reduceMotion,
            "sizeClass": sizeClass == .regular ? "regular" : "compact",
            "locale": Locale.current.identifier,
            "rtl": Locale.Language(identifier: Locale.current.identifier).characterDirection == .rightToLeft,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let json = String(data: data, encoding: .utf8) else { return }
        if runtime.setConfig(key: "env", json: json) {
            publishScreen()
        }
    }

    public func setActive(_ active: Bool) {
        guard active != isActive else { return }
        if active {
            isActive = true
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

    private func syncClock() {
        guard isActive else { return }
        let now = Date()
        let elapsed = now.timeIntervalSince(clockAt) * 1000
        if elapsed > 0 { _ = runtime?.advance(ms: elapsed) }
        clockAt = now
    }

    private func scheduleClock() {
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
                if rid != nil { reply(id: rid, ok: false, error: "Unsupported command: \(name)") }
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

public struct MatchAppHost: View {
    @StateObject private var model: MatchAppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var envColorScheme
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Namespace private var matchNamespace
    @State private var scrollBucket = -1
    @State private var navPaths: [String: [String]] = [:]
    @State private var searchText = ""
    @State private var showDebugLogBox = false
    private let slot: (MatchSlot) -> AnyView
    private let background: (() -> AnyView)?
    private let backgroundScrollable: Bool
    private let sheetBg: String?

    public init(
        bundleName: String,
        initialFactsJson: String = "{}",
        sheetBg: String? = nil,
        liveReloadURL: URL? = nil,
        @ViewBuilder slot: @escaping (MatchSlot) -> some View = { _ in EmptyView() }
    ) {
        _model = StateObject(wrappedValue: MatchAppModel(bundleName: bundleName, initialFactsJson: initialFactsJson, liveReloadURL: liveReloadURL))
        self.slot = { AnyView(slot($0)) }
        self.background = nil
        self.backgroundScrollable = true
        self.sheetBg = sheetBg
    }

    public init<BG: View>(
        bundleName: String,
        initialFactsJson: String = "{}",
        sheetBg: String? = nil,
        scrollable: Bool = false,
        @ViewBuilder background: @escaping () -> BG,
        @ViewBuilder slot: @escaping (MatchSlot) -> some View = { _ in EmptyView() }
    ) {
        _model = StateObject(wrappedValue: MatchAppModel(bundleName: bundleName, initialFactsJson: initialFactsJson))
        self.slot = { AnyView(slot($0)) }
        self.background = { AnyView(background()) }
        self.backgroundScrollable = scrollable
        self.sheetBg = sheetBg
    }

    private var preferredScheme: ColorScheme? {
        switch model.screen?.scheme {
        case "light": return .light
        case "dark": return .dark
        case "system": return nil
        default: return .dark
        }
    }

    private func sheetDetents(_ list: [MatchSheetDetent]?) -> Set<PresentationDetent> {
        guard let list, !list.isEmpty else { return [.large, .medium] }
        return Set(list.map {
            switch $0 {
            case .medium: return .medium
            case .large: return .large
            case .fraction(let f): return .fraction(CGFloat(min(max(f, 0.15), 1.0)))
            }
        })
    }

    @ViewBuilder
    private func screenBodyView(_ screen: MatchScreen, ctx: MatchRenderContext) -> some View {
        let horizontalPad: CGFloat = screen.bleed == true ? 0 : 16
        ZStack(alignment: .bottom) {
            if let background {
                background().ignoresSafeArea()
            } else if let bg = screen.bg {
                MatchBackdrop(spec: bg).ignoresSafeArea()
            } else {
                Color(.systemBackground).ignoresSafeArea()
            }

            if let back = screen.back {
                MatchNodeView(node: back, ctx: ctx)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
            }

            if background != nil && !backgroundScrollable {
                VStack(alignment: .leading, spacing: 14) {
                    MatchChildren(screen.peek + screen.body, ctx: ctx)
                    Spacer(minLength: 0)
                    if !screen.foot.isEmpty {
                        VStack(spacing: 8) { MatchChildren(screen.foot, ctx: ctx) }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 8)
                .padding(.bottom, 8)
            } else if screen.layout == "form" || screen.layout == "list" {
                // W2: Native root Form / List (no nested ScrollView trap!)
                let rootNodes = screen.peek + screen.body
                let content = Group {
                    ForEach(Array(rootNodes.enumerated()), id: \.offset) { _, ch in
                        if case .stack(let st) = ch.kind, st.isSection == true {
                            let rows = Array((st.children ?? []).dropFirst())
                            Section {
                                MatchChildren(rows, ctx: ctx)
                            } header: {
                                if let hd = st.sectionHeader { Text(hd.renderedString) }
                            } footer: {
                                if let ft = st.sectionFooter { Text(ft.renderedString) }
                            }
                        } else {
                            MatchNodeView(node: ch, ctx: ctx)
                        }
                    }
                }
                let listContainer = Group {
                    if screen.layout == "form" {
                        Form { content }
                    } else {
                        List { content }.listStyle(.insetGrouped)
                    }
                }
                .scrollContentBackground(screen.bg != nil ? .hidden : .automatic)
                .scrollDismissesKeyboard(.interactively)

                if let rf = screen.refreshAction {
                    listContainer.refreshable { model.tap(rf, "") }
                } else {
                    listContainer
                }
            } else if screen.fit == true || screen.layout == "fit" {
                VStack(alignment: .leading, spacing: 14) {
                    MatchChildren(screen.peek + screen.body, ctx: ctx)
                }
                .padding(.horizontal, horizontalPad)
                .padding(.top, 8)
                .padding(.bottom, screen.foot.isEmpty ? 24 : 96)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

                if !screen.head.isEmpty {
                    VStack(alignment: .leading, spacing: 10) { MatchChildren(screen.head, ctx: ctx) }
                        .padding(.horizontal, horizontalPad)
                        .padding(.top, 8)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }

                if !screen.foot.isEmpty {
                    VStack(spacing: 8) { MatchChildren(screen.foot, ctx: ctx) }
                        .padding(.horizontal, horizontalPad)
                        .padding(.bottom, 8)
                }
            } else {
                let scroll = ScrollView(showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        MatchChildren(screen.peek + screen.body, ctx: ctx)
                    }
                    .padding(.horizontal, horizontalPad)
                    .padding(.top, 8)
                    .padding(.bottom, screen.foot.isEmpty ? 24 : 96)
                }
                .scrollDismissesKeyboard(.interactively)
                .safeAreaInset(edge: .top, spacing: 0) {
                    if !screen.head.isEmpty {
                        VStack(alignment: .leading, spacing: 10) { MatchChildren(screen.head, ctx: ctx) }
                            .padding(.horizontal, horizontalPad)
                    }
                }
                .onScrollGeometryChange(for: CGFloat.self, of: { geo in
                    geo.contentOffset.y + geo.contentInsets.top
                }) { _, y in
                    guard let action = screen.scrollYAction else { return }
                    let step = max(1, screen.scrollStep ?? 16)
                    let bucket = Int(floor(max(0, y) / step))
                    if bucket != scrollBucket {
                        scrollBucket = bucket
                        model.tap(action, String(Double(bucket) * step))
                    }
                }

                if let rf = screen.refreshAction {
                    scroll.refreshable { model.tap(rf, "") }
                } else {
                    scroll
                }

                if !screen.foot.isEmpty {
                    VStack(spacing: 8) { MatchChildren(screen.foot, ctx: ctx) }
                        .padding(.horizontal, horizontalPad)
                        .padding(.bottom, 8)
                }
            }
        }
    }

    @ViewBuilder
    private func decoratedNavContent(_ screen: MatchScreen, ctx: MatchRenderContext) -> some View {
        let base = screenBodyView(screen, ctx: ctx)
        let withTitle = Group {
            if let tt = screen.title {
                base
                    .navigationTitle(tt.renderedString)
                    .navigationBarTitleDisplayMode(screen.titleMode == "inline" ? .inline : .large)
            } else {
                base
            }
        }
        let withToolbar = withTitle.toolbar {
            if let lead = screen.toolbar?.lead, !lead.isEmpty {
                ToolbarItemGroup(placement: .topBarLeading) { MatchChildren(lead, ctx: ctx) }
            }
            if let trail = screen.toolbar?.trail, !trail.isEmpty {
                ToolbarItemGroup(placement: .topBarTrailing) { MatchChildren(trail, ctx: ctx) }
            }
            if let bottom = screen.toolbar?.bottom, !bottom.isEmpty {
                ToolbarItemGroup(placement: .bottomBar) { MatchChildren(bottom, ctx: ctx) }
            }
        }
        if let sr = screen.search {
            withToolbar
                .searchable(text: $searchText, prompt: sr.prompt?.renderedString ?? "Search")
                .onAppear { searchText = sr.value }
                .onChange(of: searchText) { _, new in
                    if new != sr.value { model.tap(sr.action, new) }
                }
        } else {
            withToolbar
        }
    }

    @ViewBuilder
    private func pageView(_ page: MatchPage, screen: MatchScreen, ctx: MatchRenderContext) -> some View {
        let pad: CGFloat = page.bleed == true ? 0 : 16
        ZStack(alignment: .bottom) {
            if let bg = page.bg ?? screen.bg {
                MatchBackdrop(spec: bg).ignoresSafeArea()
            } else {
                Color(.systemBackground).ignoresSafeArea()
            }
            if page.layout == "fit" {
                VStack(alignment: .leading, spacing: 14) { MatchChildren(page.body, ctx: ctx) }
                    .padding(.horizontal, pad)
                    .padding(.top, 8)
                    .padding(.bottom, (page.foot?.isEmpty ?? true) ? 0 : 96)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                ScrollView(showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 14) { MatchChildren(page.body, ctx: ctx) }
                        .padding(.horizontal, pad)
                        .padding(.top, 8)
                        .padding(.bottom, (page.foot?.isEmpty ?? true) ? 24 : 96)
                }
            }
            if let foot = page.foot, !foot.isEmpty {
                VStack(spacing: 8) { MatchChildren(foot, ctx: ctx) }
                    .padding(.horizontal, pad)
                    .padding(.bottom, 8)
            }
        }
        .navigationTitle(page.title?.renderedString ?? "")
        .navigationBarTitleDisplayMode(page.titleMode == "large" ? .large : .inline)
        .toolbar {
            if let lead = page.toolbar?.lead, !lead.isEmpty {
                ToolbarItemGroup(placement: .topBarLeading) { MatchChildren(lead, ctx: ctx) }
            }
            if let trail = page.toolbar?.trail, !trail.isEmpty {
                ToolbarItemGroup(placement: .topBarTrailing) { MatchChildren(trail, ctx: ctx) }
            }
        }
    }

    @ViewBuilder
    private func sheetContent(_ sh: MatchSheet, ctx: MatchRenderContext) -> some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                if let title = sh.title, !title.renderedString.isEmpty {
                    Text(title.renderedString).font(.title3.bold())
                }
                MatchChildren(sh.body, ctx: ctx)
                if !sh.foot.isEmpty { MatchChildren(sh.foot, ctx: ctx) }
            }
            .padding(sh.bleed == true ? 0 : 18)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background {
            if let bg = sh.bg ?? sheetBg {
                MatchBackdrop(spec: bg).ignoresSafeArea()
            } else {
                Color(.secondarySystemBackground).ignoresSafeArea()
            }
        }
        .preferredColorScheme(preferredScheme)
    }

    @ViewBuilder
    private func tabNavContent(tabKey: String, screen: MatchScreen, ctx: MatchRenderContext) -> some View {
        let needsNav = screen.title != nil || screen.toolbar != nil || screen.search != nil || !(screen.pages?.isEmpty ?? true)
        if needsNav {
            let pathBinding = Binding<[String]>(
                get: { navPaths[tabKey] ?? [] },
                set: { navPaths[tabKey] = $0 }
            )
            NavigationStack(path: pathBinding) {
                decoratedNavContent(screen, ctx: ctx)
                    .navigationDestination(for: String.self) { pid in
                        if let page = screen.pages?.first(where: { $0.id == pid }) {
                            if #available(iOS 18.0, *), let zm = page.zoomId {
                                pageView(page, screen: screen, ctx: ctx)
                                    .navigationTransition(.zoom(sourceID: zm, in: matchNamespace))
                            } else {
                                pageView(page, screen: screen, ctx: ctx)
                            }
                        }
                    }
            }
            .onChange(of: screen.pages?.map(\.id) ?? []) { _, ids in
                if (navPaths[tabKey] ?? []) != ids { navPaths[tabKey] = ids }
            }
            .onChange(of: navPaths[tabKey] ?? []) { old, new in
                if new.count < old.count, let poppedId = old.last,
                   let page = screen.pages?.first(where: { $0.id == poppedId }),
                   let back = page.backAction {
                    model.tap(back, poppedId)
                }
            }
        } else {
            screenBodyView(screen, ctx: ctx)
        }
    }

    public var body: some View {
        let ctx = MatchRenderContext(
            onTap: model.tap,
            slot: slot,
            vectors: model.screen?.vecs ?? [:],
            vectorsVersion: model.vectorsVersion,
            namespace: matchNamespace
        )
        let root = Group {
            if let err = model.errorMessage {
                Text(err).foregroundStyle(.red).padding()
            } else if let screen = model.screen {
                if let tabs = screen.tabs, !tabs.isEmpty {
                    let activeTab = screen.tab ?? tabs.first?.x ?? ""
                    let sel = Binding<String>(
                        get: { activeTab },
                        set: { if let ta = screen.tabAction { model.tap(ta, $0) } }
                    )
                    // W5: Each tab gets its own independent NavigationStack & scroll state;
                    // avoid mounting duplicate copies of the active screen into inactive tabs.
                    TabView(selection: sel) {
                        ForEach(tabs, id: \.x) { tb in
                            Tab(tb.label.renderedString, systemImage: MatchStyle.sfSymbol(tb.icon) ?? tb.icon, value: tb.x) {
                                if tb.x == activeTab {
                                    tabNavContent(tabKey: tb.x, screen: screen, ctx: ctx)
                                } else {
                                    Color.clear
                                }
                            }
                            .badge(tb.badge.map(Text.init))
                        }
                    }
                } else {
                    tabNavContent(tabKey: "_root", screen: screen, ctx: ctx)
                }
            } else {
                Color.black.ignoresSafeArea()
            }
        }

        let withTint = Group {
            if let tint = MatchStyle.color(model.screen?.tint) {
                root.tint(tint)
            } else {
                root
            }
        }

        withTint
            .background {
                GeometryReader { geo in
                    Color.clear
                        .onAppear {
                            model.setEnv(size: geo.size, safeArea: geo.safeAreaInsets, scheme: envColorScheme, dynamicType: dynamicTypeSize, reduceMotion: reduceMotion, sizeClass: sizeClass)
                        }
                        .onChange(of: geo.size) { _, size in
                            model.setEnv(size: size, safeArea: geo.safeAreaInsets, scheme: envColorScheme, dynamicType: dynamicTypeSize, reduceMotion: reduceMotion, sizeClass: sizeClass)
                        }
                        .onChange(of: envColorScheme) { _, sch in
                            model.setEnv(size: geo.size, safeArea: geo.safeAreaInsets, scheme: sch, dynamicType: dynamicTypeSize, reduceMotion: reduceMotion, sizeClass: sizeClass)
                        }
                }
            }
            .preferredColorScheme(preferredScheme)
            .onAppear { model.setActive(true) }
            .onDisappear { model.setActive(false) }
            .onChange(of: scenePhase) { _, phase in model.setActive(phase == .active) }
            // P0 + P4: Alert dialog
            .alert(
                model.screen?.dialog?.title.renderedString ?? "",
                isPresented: Binding(
                    get: { model.screen?.dialog != nil && model.screen?.dialog?.style != "sheet" },
                    set: { if !$0, let dlg = model.screen?.dialog { model.tap(dlg.dismiss, "") } }
                ),
                presenting: model.screen?.dialog
            ) { dlg in
                ForEach(Array(dlg.actions.enumerated()), id: \.offset) { _, act in
                    Button(
                        act.label?.renderedString ?? "OK",
                        role: act.tone == "red" ? .destructive : (act.style == "cancel" ? .cancel : nil)
                    ) {
                        if let t = act.tap { model.tap(t.action, t.arg) }
                    }
                }
            } message: { dlg in
                if let body = dlg.body { Text(body.renderedString) }
            }
            // P4: Confirmation dialog (action sheet)
            .confirmationDialog(
                model.screen?.dialog?.title.renderedString ?? "",
                isPresented: Binding(
                    get: { model.screen?.dialog != nil && model.screen?.dialog?.style == "sheet" },
                    set: { if !$0, let dlg = model.screen?.dialog { model.tap(dlg.dismiss, "") } }
                ),
                titleVisibility: .visible,
                presenting: model.screen?.dialog
            ) { dlg in
                ForEach(Array(dlg.actions.enumerated()), id: \.offset) { _, act in
                    Button(
                        act.label?.renderedString ?? "OK",
                        role: act.tone == "red" ? .destructive : (act.style == "cancel" ? .cancel : nil)
                    ) {
                        if let t = act.tap { model.tap(t.action, t.arg) }
                    }
                }
            } message: { dlg in
                if let body = dlg.body { Text(body.renderedString) }
            }
            // P4: Sheet with detents
            .sheet(isPresented: Binding(
                get: { model.screen?.sheet != nil && model.screen?.sheet?.cover != true },
                set: { if !$0, let sh = model.screen?.sheet { model.tap(sh.dismiss, "") } }
            )) {
                if let sh = model.screen?.sheet {
                    sheetContent(sh, ctx: ctx)
                        .presentationDetents(sheetDetents(sh.detents))
                        .presentationDragIndicator(.visible)
                        .interactiveDismissDisabled(sh.dismissDisabled == true)
                        .presentationCornerRadius(sh.cornerRadius.map { CGFloat($0) })
                }
            }
            // P4: Full-screen cover
            .fullScreenCover(isPresented: Binding(
                get: { model.screen?.sheet != nil && model.screen?.sheet?.cover == true },
                set: { if !$0, let sh = model.screen?.sheet { model.tap(sh.dismiss, "") } }
            )) {
                if let sh = model.screen?.sheet {
                    sheetContent(sh, ctx: ctx)
                }
            }
            .overlay(alignment: .top) {
                #if DEBUG
                VStack(spacing: 6) {
                    if let toast = model.liveReloadToast {
                        HStack(spacing: 6) {
                            Circle().fill(Color.green).frame(width: 7, height: 7)
                            Text(toast).font(.caption.bold()).foregroundStyle(.white)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.black.opacity(0.78), in: Capsule())
                    }
                    if let latest = model.debugErrors.first {
                        MatchDebugErrorBanner(
                            count: model.debugErrors.count,
                            latest: latest,
                            onOpen: { showDebugLogBox = true },
                            onDismiss: { model.clearDebugErrors() }
                        )
                    }
                }
                #endif
            }
            .sheet(isPresented: $showDebugLogBox) {
                #if DEBUG
                MatchDebugLogBoxSheet(
                    errors: model.debugErrors,
                    onClear: { model.clearDebugErrors(); showDebugLogBox = false },
                    onReset: { model.resetAndReboot(); showDebugLogBox = false }
                )
                #endif
            }
    }
}

#if DEBUG
private struct MatchDebugErrorBanner: View {
    let count: Int
    let latest: String
    let onOpen: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.yellow)
            VStack(alignment: .leading, spacing: 2) {
                Text("Runtime Error (\(count))")
                    .font(.caption.bold())
                    .foregroundStyle(.white)
                Text(latest.split(separator: "\n").first.map(String.init) ?? latest)
                    .font(.caption2.monospaced())
                    .foregroundStyle(.white.opacity(0.92))
                    .lineLimit(2)
            }
            Spacer(minLength: 4)
            Button { onDismiss() } label: {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(.white.opacity(0.8))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color(red: 0.82, green: 0.12, blue: 0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.45), radius: 12, y: 6)
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .onTapGesture { onOpen() }
    }
}

private struct MatchDebugLogBoxSheet: View {
    let errors: [String]
    let onClear: () -> Void
    let onReset: () -> Void

    var body: some View {
        NavigationStack {
            List {
                ForEach(Array(errors.enumerated()), id: \.offset) { idx, err in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("#\(errors.count - idx)")
                                .font(.caption.bold().monospaced())
                                .foregroundStyle(.red)
                            Spacer()
                            Button("Copy") { UIPasteboard.general.string = err }
                                .font(.caption.bold())
                        }
                        Text(err)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                    }
                    .padding(.vertical, 4)
                }
            }
            .navigationTitle("Match Runtime Errors")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Reset State", role: .destructive) { onReset() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Clear") { onClear() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
#endif
