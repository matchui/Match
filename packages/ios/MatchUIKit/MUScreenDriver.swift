import Combine
import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

/// Drives a Match screen from UIKit, drawing into whichever `MUFragmentView`s the host lays out:
/// facts, part and config memoization, taps, host commands (`toast`, `clear_error`), `dialog`
/// alerts, and re-rendering on trait/language/patch changes.
@MainActor
public final class MUScreenDriver {
    public let screenId: String
    public var factsJSON: String { didSet { if factsJSON != oldValue { render() } } }
    public var part: String { didSet { if part != oldValue { render() } } }
    public var configEntries: [(String, String)] {
        didSet {
            let changed = configEntries.count != oldValue.count
                || zip(configEntries, oldValue).contains { $0.0 != $1.0 || $0.1 != $1.1 }
            if changed { render() }
        }
    }
    public var onCommandsJSON: (Data) -> Void
    public var onClearError: (() -> Void)?
    public var interceptTap: ((String, String) -> Bool)?
    /// The app's UIKit view for a slot; nil draws the engine's placeholder.
    public var slot: (MatchSlot) -> UIView? = { _ in nil }
    /// After every new screen (the host updates its chrome, its layout).
    public var onScreen: (() -> Void)?
    /// Presents the dialog and the toast.
    public weak var presenter: UIViewController?
    /// What the screen shows: sent to the bundle (config `host`) and handed to every verb it queues.
    public var subject: MUSubject? { didSet { render() } }

    public private(set) var screen: MatchScreen?
    private var partScreens: [String: MatchScreen] = [:]
    private var slotBuilders: [String: (MatchSlot) -> UIView?] = [:]

    private let makeCore: () -> any MatchCoreSession
    private let initCore: (any MatchCoreSession) -> Void
    private var _core: (any MatchCoreSession)?
    private var configKey: AnyHashable?
    private var configure: ((any MatchCoreSession) -> Void)?
    private var lastConfigKey: AnyHashable?
    private var sentConfig: [String: String] = [:]
    private var lastFactsJSON: String?
    private var lastPart: String?
    private var lastRev: Int = -1
    private var rev = 0
    private var handlingTap = false
    private var fragments: [(view: MUFragmentView, screenPart: String?, parts: () -> [MUScreenPart])] = []
    private var alertShownFor: String?
    private var toastLabel: UILabel?
    private var bag = Set<AnyCancellable>()
    private var started = false
    private var lastPatchSource: String?

    #if DEBUG
    private var visible = false
    private var lastShown: (part: String, facts: String, screen: String)?
    #endif

    public init(
        screenId: String,
        factsJSON: String = "{}",
        part: String = "",
        configEntries: [(String, String)] = [],
        makeCore: @escaping () -> any MatchCoreSession,
        initCore: @escaping (any MatchCoreSession) -> Void = { _ in },
        onCommandsJSON: @escaping (Data) -> Void = { _ in }
    ) {
        self.screenId = screenId
        self.factsJSON = factsJSON
        self.part = part
        self.configEntries = configEntries
        self.makeCore = makeCore
        self.initCore = initCore
        self.onCommandsJSON = onCommandsJSON
    }

    public var core: any MatchCoreSession {
        if let _core { return _core }
        let c = MUHost.span("match.core \(screenId)") {
            let c = makeCore()
            initCore(c)
            return c
        }
        _core = c
        return c
    }

    /// Registers a named slot builder (checked before the fallback `slot` closure).
    public func registerSlot(_ name: String, _ make: @escaping (MatchSlot) -> UIView?) {
        slotBuilders[name] = make
    }

    /// Registers a named slot whose `UIView` is created once and updated automatically on later renders.
    public func registerSlot<V: UIView>(
        _ name: String,
        make: @escaping (MatchSlot) -> V,
        update: @escaping (V, MatchSlot) -> Void
    ) {
        slotBuilders[name] = { slot in
            let box = MUSlotBox(make(slot), update: update)
            update(box.content, slot)
            return box
        }
    }

    private func resolveSlot(_ s: MatchSlot) -> UIView? {
        if let build = slotBuilders[s.name] { return build(s) }
        return slot(s)
    }

    /// The decoded screen for a named `screenPart` attached to this driver (nil = default `part`).
    public func screen(forPart screenPart: String?) -> MatchScreen? {
        guard let sp = screenPart else { return screen }
        return partScreens[sp]
    }

    /// Draws `parts` of every screen (or a named `screenPart` of the same bundle) into `view`,
    /// routing its taps and slots through this driver.
    public func attach(_ view: MUFragmentView, screenPart: String? = nil, parts: @escaping () -> [MUScreenPart]) {
        view.onTap = { [weak self] a, b in self?.tap(a, b) }
        view.slot = { [weak self] s in self?.resolveSlot(s) }
        fragments.append((view, screenPart, parts))
        if started {
            if let sp = screenPart, partScreens[sp] == nil {
                partScreens[sp] = core.screen(part: sp)
            }
            view.show(screen(forPart: screenPart), parts())
        }
    }

    /// Begins drawing: call once the host's views exist (the first screen is asked for here).
    public func start(traits: UITraitCollection) {
        guard !started else { return }
        started = true
        lastPatchSource = MatchPatchStore.shared.source(for: screenId)
        MatchEnv.shared.update(traits: traits)
        NotificationCenter.default.publisher(for: MUHost.environmentChangedNotification)
            .sink { [weak self] _ in DispatchQueue.main.async { self?.environmentChanged(nil) } }
            .store(in: &bag)
        NotificationCenter.default.publisher(for: MatchPatchStore.changedNotification)
            .sink { [weak self] _ in self?.patchChanged() }
            .store(in: &bag)
        // Stored data changed: the core takes its bindings again on the next update.
        NotificationCenter.default.publisher(for: MatchData.changedNotification)
            .sink { [weak self] _ in self?.dataChanged() }
            .store(in: &bag)
        render()
    }

    /// The host's traits changed (text size, colour scheme).
    public func environmentChanged(_ traits: UITraitCollection?) {
        if let traits { MatchEnv.shared.update(traits: traits) }
        for f in fragments { f.view.refresh() }
        rev &+= 1
        render()
    }

    /// Asks for the screen again (when the facts, part or config changed, or a tap was handled) and draws it.
    public func render() {
        guard started, !handlingTap else { return }
        var configChanged = false
        let host = ("host", MUVerbs.hostConfigJSON(subject: subject))
        for (key, json) in configEntries + [host] where sentConfig[key, default: "null"] != json {
            if core.setConfig(key: key, json: json) {
                sentConfig[key] = json
            } else if key == host.0 {
                sentConfig[key] = json // a bundle older than the host contract: it never will take it
            } else {
                print("Match: \(screenId) refused config \(key)")
            }
            configChanged = true
        }
        if configChanged { lastFactsJSON = nil }
        if let configure, configKey != lastConfigKey {
            configure(core)
            lastConfigKey = configKey
            lastFactsJSON = nil
        }
        let envRev = rev ^ MatchEnv.shared.json.hashValue
        if factsJSON != lastFactsJSON || part != lastPart || envRev != lastRev || screen == nil {
            let c = core
            let f = factsJSON
            let p = part
            let extraParts = Set(fragments.compactMap(\.screenPart))
            screen = MUHost.span("match.render \(screenId)") {
                c.update(factsJSON: f)
                var nextParts: [String: MatchScreen] = [:]
                for sp in extraParts {
                    if let s = c.screen(part: sp) { nextParts[sp] = s }
                }
                partScreens = nextParts
                return c.screen(part: p)
            }
            #if DEBUG
            if let old = lastShown, old.part != p {
                MatchDevLiveReload.shared.forgetActiveScreen(id: screenId, part: old.part)
            }
            let json = String(data: c.screenJSON(p), encoding: .utf8) ?? ""
            lastShown = (p, f, json)
            recordIfVisible()
            #endif
            lastFactsJSON = f
            lastPart = p
            lastRev = envRev
        }
        for f in fragments {
            let s = screen(forPart: f.screenPart)
            let animated = s?.animates == true && !UIAccessibility.isReduceMotionEnabled
            f.view.show(s, f.parts(), animated: animated && f.view.window != nil)
        }
        onScreen?()
        presentDialogIfNeeded()
    }

    /// Raw JSON config (`core.setConfig`) for a screen not on typed config yet, sent when `key` changes.
    public func setConfigure(key: AnyHashable, _ apply: @escaping (any MatchCoreSession) -> Void) {
        guard key != configKey else { return }
        configKey = key
        configure = apply
        render()
    }

    public func tap(_ action: String, _ arg: String) {
        if interceptTap?(action, arg) == true { return }
        let handled = core.tap(action, arg)
        // A command can change both subject and facts synchronously. Render
        // the final pair once instead of rebuilding the outgoing tab too.
        let nested = handlingTap
        handlingTap = nested || handled
        drainCommands()
        handlingTap = nested
        if handled {
            rev &+= 1
            render()
        }
    }

    /// Hands the bundle an event (`useEvent`, a request's answer), then performs what it queued and redraws.
    public func event(_ json: String) {
        guard started, core.event(json: json) else { return }
        drainCommands()
        rev &+= 1
        render()
    }

    /// Performs the commands the core queued: app-wide verbs (a request's answer comes back
    /// through `event`), host commands, then the screen's own.
    private func drainCommands() {
        let json = core.commandsJSON()
        MUVerbs.perform(json, screenId: screenId, subject: subject, presenter: presenter,
                        answer: { [weak self] reply in DispatchQueue.main.async { self?.event(reply) } })
        for cmd in MUHostCommand.parseAll(json) {
            switch cmd {
            case .toast(let k, let v): showToast(MUHost.toastText(k, v))
            case .clearError:
                if let onClearError { onClearError() } else { assertionFailure("\(screenId): clear_error without onClearError") }
            }
        }
        onCommandsJSON(json)
    }

    private func dataChanged() {
        rev &+= 1
        render()
    }

    private func patchChanged() {
        let current = MatchPatchStore.shared.source(for: screenId)
        guard current != lastPatchSource else { return }
        lastPatchSource = current
        _core = nil
        sentConfig.removeAll()
        lastConfigKey = nil
        lastFactsJSON = nil
        screen = nil
        partScreens.removeAll()
        rev &+= 1
        render()
    }

    #if DEBUG
    public func appeared() { visible = true; recordIfVisible() }
    public func disappeared() {
        visible = false
        if let s = lastShown { MatchDevLiveReload.shared.forgetActiveScreen(id: screenId, part: s.part) }
    }

    private func recordIfVisible() {
        guard visible, let s = lastShown else { return }
        MatchDevLiveReload.shared.recordActiveScreen(id: screenId, part: s.part, factsJSON: s.facts, screenJSON: s.screen)
    }
    #endif

    // MARK: dialog, toast

    public func presentDialogIfNeeded() {
        guard let presenter, presenter.view.window != nil else { return }
        guard let d = screen?.dialog else {
            if alertShownFor != nil, let alert = presenter.presentedViewController as? UIAlertController {
                alert.dismiss(animated: true)
            }
            alertShownFor = nil
            return
        }
        guard alertShownFor != d.id, presenter.presentedViewController == nil else { return }
        alertShownFor = d.id
        let alert = MU.alert(d, sheet: d.style == "sheet", source: presenter.view, onTap: { [weak self] a, b in
            self?.tap(a, b)
        }, done: { [weak self] in
            self?.alertShownFor = nil
        })
        presenter.present(alert, animated: true)
    }

    /// One toast at a time, ~2.5 s, read out by VoiceOver.
    public func showToast(_ message: String) {
        guard let host = presenter?.view else { return }
        toastLabel?.removeFromSuperview()
        let label = ToastLabel()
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
        toastLabel = label
        UIAccessibility.post(notification: .announcement, argument: message)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self, weak label] in
            guard let label, self?.toastLabel === label else { return }
            UIView.animate(withDuration: 0.2, animations: { label.alpha = 0 }) { _ in label.removeFromSuperview() }
        }
    }
}

private final class ToastLabel: UILabel {
    private let insets = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)

    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: insets)) }

    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + insets.left + insets.right, height: s.height + insets.top + insets.bottom)
    }
}
