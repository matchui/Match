import CryptoKit
import Foundation
import JavaScriptCore

/// Common session surface implemented by both a compiled core and `MatchJSXRuntime`.
public protocol MatchCoreSession: AnyObject {
    @discardableResult func setConfig(key: String, json: String) -> Bool
    @discardableResult func update(factsJSON: String) -> Bool
    func tap(_ action: String, _ arg: String) -> Bool
    func screenJSON(_ part: String) -> Data
    func commandsJSON() -> Data
    func screen(part: String) -> MatchScreen?
    /// An event for the bundle (`useEvent`, a request's `@reply`); true when something took it.
    @discardableResult func event(json: String) -> Bool
}

public extension MatchCoreSession {
    /// A core with no events (a compiled Rust core) takes none.
    @discardableResult func event(json: String) -> Bool { false }
    func tap(_ action: String) -> Bool { tap(action, "") }
    func screenJSON() -> Data { screenJSON("") }

    func screen(part: String) -> MatchScreen? {
        let data = screenJSON(part)
        guard !data.isEmpty else { return nil }
        return try? JSONDecoder().decode(MatchScreen.self, from: data)
    }
}

/// Notices a pushed bundle that never comes back from a call.
///
/// iOS gives an app no public way to stop JavaScript that is running (the one JavaScriptCore has is private, and Apple
/// refuses apps that use it). So a bundle that loops forever still freezes the app that once. But a note of it is on disk
/// by then: when the person, or the system, has ended the app, the next launch finds the note and does not run that build
/// again. A call that is only slow takes its note back when it ends.
final class MatchHangGuard: @unchecked Sendable {
    /// How long a call may take before it is noted. Long for any screen, short of the moment the system steps in.
    static let limit: TimeInterval = 3
    private static let queue = DispatchQueue(label: "match.hang-guard", qos: .userInitiated)
    private static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
        .appendingPathComponent("match-hung", isDirectory: true)

    private let lock = NSLock()
    private let note: URL
    private var ended = false
    private var noted = false

    private init(_ note: URL) { self.note = note }

    private static func file(_ sha256: String) -> URL? { folder?.appendingPathComponent(sha256) }

    /// Whether an earlier run ended inside a call to this build.
    static func hung(_ sha256: String) -> Bool {
        file(sha256).map { FileManager.default.fileExists(atPath: $0.path) } ?? false
    }

    /// Runs `body`, a call into the build with this SHA-256; nil (the copy compiled into the app) is not watched.
    @inline(__always)
    static func watch<T>(_ sha256: String?, _ body: () throws -> T) rethrows -> T {
        guard let sha256, let note = file(sha256) else { return try body() }
        let call = MatchHangGuard(note)
        queue.asyncAfter(deadline: .now() + limit) { [weak call] in call?.write() }
        defer { call.end() }
        return try body()
    }

    private func write() {
        lock.lock()
        defer { lock.unlock() }
        guard !ended, let folder = Self.folder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        noted = FileManager.default.createFile(atPath: note.path, contents: nil)
    }

    private func end() {
        lock.lock()
        defer { lock.unlock() }
        ended = true
        if noted { try? FileManager.default.removeItem(at: note) }
    }
}

/// One screen's session as it was driven: the last `limit` characters of it, on top of the facts and config it had by
/// then. `MatchReplay` (MatchUIKit) turns recording on and is the only way out, masked unless the person chose otherwise.
final class MatchTape: @unchecked Sendable {
    static let limit = 200_000
    static let redactor = "match_redactor"
    private static let maxSteps = 400

    // Bundles are also tried out off the main thread, so everything here is behind one lock.
    private static let lock = NSRecursiveLock()
    nonisolated(unsafe) private static var on = false
    private struct Open { weak var tape: MatchTape? }
    /// The screens that are open; the one used last at the end.
    nonisolated(unsafe) private static var open: [Open] = []
    nonisolated(unsafe) private static var failed: (tape: MatchTape, at: Date)?

    /// Goes up when recording stops: a screen that was open then never records again.
    nonisolated(unsafe) private static var run = 0

    static var recording: Bool {
        get { lock.withLock { on } }
        set {
            lock.withLock {
                on = newValue
                if !newValue { run += 1; open = []; failed = nil }
            }
        }
    }

    static func start(id: String, code: String) -> MatchTape? {
        lock.withLock {
            guard on, id != redactor else { return nil }
            let tape = MatchTape(id: id, code: code)
            open.removeAll { $0.tape == nil }
            open.append(Open(tape: tape))
            return tape
        }
    }

    static func current() -> MatchTape? {
        lock.withLock {
            guard on else { return nil }
            if let failed, Date().timeIntervalSince(failed.at) < 300 { return failed.tape }
            failed = nil
            return open.last { $0.tape?.used == true }?.tape
        }
    }

    private let id: String
    private let code: String
    private let run = MatchTape.run
    private var steps: [[String]] = []
    private var size = 0
    private var before: [(key: String, step: [String])] = []
    private var cut = false
    private var part = ""
    private var error: String?
    /// A screen on a phone is told about the phone (config) before anything else; a bundle that is only tried out is not.
    private var used = false

    private init(id: String, code: String) {
        self.id = id
        self.code = code
    }

    func add(_ step: String...) {
        Self.lock.withLock {
            guard run == Self.run else { return steps = [] }
            if step[0] == "config" || step[0] == "tap" { used = true }
            // One that is too large by itself is not kept, and the replay says that something is missing.
            guard Self.count(step) <= Self.limit else { return cut = true }
            if step[0] == "facts", steps.last == step { return }
            if step[0] == "advance", let last = steps.last, last[0] == "advance" {
                steps[steps.count - 1][1] = String((Double(last[1]) ?? 0) + (Double(step[1]) ?? 0))
                return
            }
            if step[0] == "tap", Self.open.last?.tape !== self {
                Self.open.removeAll { $0.tape === self || $0.tape == nil }
                Self.open.append(Open(tape: self))
            }
            steps.append(step)
            size += Self.count(step)
            while steps.count > 1, steps.count > Self.maxSteps || size > Self.limit {
                let old = steps.removeFirst()
                size -= Self.count(old)
                if old[0] == "config" || old[0] == "facts" {
                    let key = old[0] == "config" ? "config." + old[1] : "facts"
                    before.removeAll { $0.key == key }
                    before.append((key, old))
                }
                cut = true
            }
        }
    }

    func draw(_ part: String) { Self.lock.withLock { self.part = part } }

    func fail(_ message: String) {
        Self.lock.withLock {
            guard run == Self.run, error == nil else { return }
            error = message
            if used { Self.failed = (self, Date()) }
        }
    }

    private static func count(_ step: [String]) -> Int { step.reduce(0) { $0 + $1.utf16.count } }

    func json(state: Bool) -> String? {
        Self.lock.withLock {
            guard before.reduce(size, { $0 + Self.count($1.step) }) <= Self.limit * 2 else { return nil }
            let all: [[Any]] = (before.map(\.step) + steps).map { s in s[0] == "advance" ? [s[0], Double(s[1]) ?? 0] : s }
            let tape: [String: Any] = ["id": id, "part": part, "code": code, "cut": cut, "error": error ?? NSNull(), "state": state, "steps": all]
            return (try? JSONSerialization.data(withJSONObject: tape)).flatMap { String(data: $0, encoding: .utf8) }
        }
    }
}

/// High-performance JavaScriptCore runner for any compiled Match JSX bundle (`globalThis.__MATCH_BUNDLE__`).
/// Uses direct JSC C-API (`JSObjectRef`) decoding to bypass `JSON.stringify` + UTF-8 copy + `JSONDecoder`
/// whenever the bundle exposes `session.screenObject()`, falling back to `screenJson()` for older bundles.
public final class MatchJSXRuntime: MatchCoreSession {
    /// Supplies the host's current `env` JSON (size, safe area, scheme, dynamic type, locale, rtl).
    /// Wired by `MatchEnv` in `MatchUIKit` so `MatchCore` stays UIKit-free.
    public nonisolated(unsafe) static var envProvider: () -> String = { "" }

    private let ctx: JSContext
    /// The SHA-256 of a pushed bundle, whose calls are watched (`MatchHangGuard`); nil for the app's own copy.
    private let pushedSha: String?
    private let tape: MatchTape?
    private let session: JSValue
    private let ctxRef: JSContextRef
    private let sessionObj: JSObjectRef
    private let screenObjectFn: JSObjectRef?
    private let tapFn: JSObjectRef?
    private let updateFn: JSObjectRef?
    private let advanceFn: JSObjectRef?
    private let eventFn: JSObjectRef?
    private let nextTimerMsFn: JSObjectRef?
    private let commandsJsonFn: JSObjectRef?
    private let noopFn: JSObjectRef?
    private let emptyStringVal: JSValueRef
    /// Each part's last screen object (protected, so the node pointers below stay valid) and its
    /// decoded nodes by JS object: a part that redraws reuses its unchanged nodes even when the
    /// host draws other parts of the same session in between.
    private var prevScreenVals: [String: JSValueRef] = [:]
    private var prevNodesByPart: [String: [UnsafeRawPointer: MatchNode]] = [:]
    // As with prevNodesByPart, the previous protected screen keeps these JS
    // identities alive. Replace the entry when replacing the protected screen.
    private var previousArt: [String: (JSValueRef, [String: MatchVector])] = [:]
    private var sentEnv = ""
    /// The stored data this bundle shows (its `data` bindings), and what it was last handed.
    private let dataBindings: [String: [String: Any]]
    var showsData: Bool { !dataBindings.isEmpty }
    private var dataSubject: [String: String] = [:]
    private var sentDataKey = ""
    private var sentData = ""

    public var onRuntimeError: ((String) -> Void)?
    public var onFault: (() -> Void)?
    public private(set) var hasFaulted = false
    public private(set) var lastJsError: String?
    public private(set) var lastDecodeError: String?

    // UI sessions already run serially. Share the VM's startup cost and code cache,
    // but give every session fresh globals. Standalone callers (including bundle
    // validation) keep independent VMs so they don't contend with UI work.
    @MainActor private static let screenVM = JSVirtualMachine()

    /// `pushed`: the script came over the air, so its calls are watched (`MatchHangGuard`).
    public convenience init(script: String, expectedId: String? = nil, locale: String? = nil, initialUpdate: Bool = true, pushed: Bool = false) throws {
        try self.init(script: script, expectedId: expectedId, locale: locale, initialUpdate: initialUpdate, pushed: pushed, vm: JSVirtualMachine())
    }

    private init(script: String, expectedId: String?, locale: String?, initialUpdate: Bool, pushed: Bool, vm: JSVirtualMachine?) throws {
        guard let vm, let ctx = JSContext(virtualMachine: vm) else {
            throw NSError(domain: "MatchKit", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create JSContext"])
        }
        self.ctx = ctx
        let sha = pushed ? SHA256.hash(data: Data(script.utf8)).map { String(format: "%02x", $0) }.joined() : nil
        self.pushedSha = sha
        self.dataBindings = MatchBundleMeta.read(script).data
        var bootErr: String?
        ctx.exceptionHandler = { _, ex in bootErr = Self.formatException(ex) }
        MatchHangGuard.watch(sha) { _ = ctx.evaluateScript(script) }
        if let bootErr {
            throw NSError(domain: "MatchKit", code: 2, userInfo: [NSLocalizedDescriptionKey: bootErr])
        }
        // build.mjs sets globalThis.__matchBundle; older hosts' bundles set __MATCH_BUNDLE__
        let named = ctx.objectForKeyedSubscript("__MATCH_BUNDLE__")
        guard let bundle = (named == nil || named!.isUndefined) ? ctx.objectForKeyedSubscript("__matchBundle") : named, !bundle.isUndefined else {
            throw NSError(domain: "MatchKit", code: 3, userInfo: [NSLocalizedDescriptionKey: "Missing __MATCH_BUNDLE__.createSession"])
        }
        if let expectedId, let actualId = bundle.objectForKeyedSubscript("id")?.toString(), actualId != expectedId {
            throw NSError(domain: "MatchKit", code: 4, userInfo: [NSLocalizedDescriptionKey: "Bundle id mismatch: expected \(expectedId), got \(actualId)"])
        }
        guard let sess = MatchHangGuard.watch(sha, { bundle.invokeMethod("createSession", withArguments: []) }), !sess.isUndefined, !sess.isNull, bootErr == nil,
              let ctxRef = ctx.jsGlobalContextRef,
              let sessObj = JSValueToObject(ctxRef, sess.jsValueRef, nil) else {
            throw NSError(domain: "MatchKit", code: 3, userInfo: [NSLocalizedDescriptionKey: bootErr ?? "Missing __MATCH_BUNDLE__.createSession"])
        }
        self.tape = !MatchTape.recording ? nil : MatchTape.start(id: bundle.objectForKeyedSubscript("id")?.toString() ?? "", code: script)
        self.session = sess
        self.ctxRef = ctxRef
        self.sessionObj = sessObj

        func method(_ name: String) -> JSObjectRef? {
            let jsKey = JSStringCreateWithUTF8CString(name)
            defer { JSStringRelease(jsKey) }
            guard let v = JSObjectGetProperty(ctxRef, sessObj, jsKey, nil),
                  JSValueIsObject(ctxRef, v),
                  let fn = JSValueToObject(ctxRef, v, nil),
                  JSObjectIsFunction(ctxRef, fn) else { return nil }
            JSValueProtect(ctxRef, fn)
            return fn
        }

        self.screenObjectFn = method("screenObject")
        self.tapFn = method("tap")
        self.updateFn = method("update")
        self.advanceFn = method("advance")
        self.eventFn = method("event")
        self.nextTimerMsFn = method("nextTimerMs")
        self.commandsJsonFn = method("commandsJson")

        if let noopVal = ctx.evaluateScript("(function(){})")?.jsValueRef,
           let noopObj = JSValueToObject(ctxRef, noopVal, nil) {
            JSValueProtect(ctxRef, noopObj)
            self.noopFn = noopObj
        } else {
            self.noopFn = nil
        }

        let emptyStr = JSStringCreateWithUTF8CString("")
        let emptyVal = JSValueMakeString(ctxRef, emptyStr)!
        JSStringRelease(emptyStr)
        JSValueProtect(ctxRef, emptyVal)
        self.emptyStringVal = emptyVal

        if let locale, !locale.isEmpty {
            _ = sess.invokeMethod("setConfig", withArguments: ["locale", "\"\(locale)\""])
        }

        ctx.exceptionHandler = { [weak self] _, ex in
            guard let self else { return }
            let msg = Self.formatException(ex)
            self.markFault(msg)
        }
        if initialUpdate {
            update(factsJson: "{}")
        }
    }

    /// Smoke-validates that a freshly downloaded bundle evaluates, creates a session, and renders a decodable `MatchScreen`.
    public static func validateBundle(code: String, expectedId: String) -> Bool {
        guard let rt = try? MatchJSXRuntime(script: code, expectedId: expectedId, initialUpdate: false, pushed: true) else { return false }
        let ok = rt.screen(part: "") != nil
        return ok && !rt.hasFaulted
    }

    #if !MATCH_EMBEDDED_ONLY
    /// 3-tier JSX cascade: live patch -> OTA cache -> compiled-in bundle.
    /// A tier that fails to boot, render, or faults later (`onFault`) clears/quarantines itself.
    @MainActor
    public static func load(screenId: String, locale: String? = nil) -> MatchJSXRuntime? {
        let store = MatchBundleStore.shared
        let candidates: [(source: () -> String?, onBad: () -> Void, pushed: Bool)] = [
            ({ MatchPatchStore.shared.source(for: screenId) }, { MatchPatchStore.shared.clear() }, true),
            ({ store.cachedSource(for: screenId) }, { store.quarantineCached(id: screenId) }, true),
            ({ store.bundledSource(for: screenId) }, {}, false),
        ]
        for (source, onBad, pushed) in candidates {
            guard let code = source() else { continue }
            if let rt = try? MatchJSXRuntime(script: code, expectedId: screenId, locale: locale, initialUpdate: false, pushed: pushed, vm: screenVM),
               rt.screen(part: "") != nil, !rt.hasFaulted {
                rt.onFault = { Task { @MainActor in onBad() } }
                do {
                    try MatchData.shared.declare(bundle: screenId, stamp: MatchBundleStore.builtStamp(code),
                                                 collections: MatchBundleMeta.read(code).collections)
                } catch {
                    // The bundle sees it lacks the collection (`canData`) and draws without it.
                    NSLog("[Match] %@: its collections were not opened: %@", screenId, error.localizedDescription)
                }
                return rt
            }
            onBad()
        }
        return nil
    }

    #endif

    deinit {
        if let f = screenObjectFn { JSValueUnprotect(ctxRef, f) }
        if let f = tapFn { JSValueUnprotect(ctxRef, f) }
        if let f = updateFn { JSValueUnprotect(ctxRef, f) }
        if let f = advanceFn { JSValueUnprotect(ctxRef, f) }
        if let f = eventFn { JSValueUnprotect(ctxRef, f) }
        if let f = nextTimerMsFn { JSValueUnprotect(ctxRef, f) }
        if let f = commandsJsonFn { JSValueUnprotect(ctxRef, f) }
        if let f = noopFn { JSValueUnprotect(ctxRef, f) }
        for prev in prevScreenVals.values { JSValueUnprotect(ctxRef, prev) }
        JSValueUnprotect(ctxRef, emptyStringVal)
    }

    @inline(__always)
    private func drainMicrotasks() {
        if let noopFn {
            _ = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, noopFn, nil, 0, nil, nil) })
        } else {
            _ = ctx.evaluateScript("void 0")
        }
    }

    @inline(__always)
    private func makeJSString(_ s: String) -> JSValueRef {
        if s.isEmpty { return emptyStringVal }
        let js = s.withCString { JSStringCreateWithUTF8CString($0) }
        defer { JSStringRelease(js) }
        return JSValueMakeString(ctxRef, js)
    }

    private func markFault(_ msg: String) {
        let first = !hasFaulted
        hasFaulted = true
        lastJsError = msg
        tape?.fail(msg)
        NSLog("[MatchJS] %@", msg)
        onRuntimeError?(msg)
        if first { onFault?() }
    }

    private func reportException(_ ex: JSValueRef?) {
        guard let ex, let val = JSValue(jsValueRef: ex, in: ctx) else { return }
        markFault(Self.formatException(val))
    }

    private static func formatException(_ ex: JSValue?) -> String {
        guard let ex else { return "Unknown JS exception" }
        let msg = ex.toString() ?? "JS exception"
        let line = ex.objectForKeyedSubscript("line")?.toString()
        let stack = ex.objectForKeyedSubscript("stack")?.toString()
        var parts = [msg]
        if let line, line != "undefined" { parts.append("line \(line)") }
        if let stack, stack != "undefined", !stack.isEmpty {
            let trimmed = stack.split(separator: "\n").prefix(4).joined(separator: "\n")
            parts.append(trimmed)
        }
        return parts.joined(separator: "\n")
    }

    public func update(factsJson: String) {
        guard !hasFaulted else { return }
        tape?.add("facts", factsJson)
        if let updateFn {
            var arg: JSValueRef? = makeJSString(factsJson)
            var ex: JSValueRef?
            _ = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, updateFn, sessionObj, 1, &arg, &ex) })
            if ex != nil { reportException(ex) }
        } else {
            _ = MatchHangGuard.watch(pushedSha, { session.invokeMethod("update", withArguments: [factsJson]) })
        }
    }

    @discardableResult
    public func update(factsJSON: String) -> Bool {
        guard !hasFaulted else { return false }
        let env = Self.envProvider()
        if !env.isEmpty, env != sentEnv {
            sentEnv = env
            _ = setConfig(key: "env", json: env)
        }
        sendDataIfChanged()
        tape?.add("facts", factsJSON)
        if let updateFn {
            var arg: JSValueRef? = makeJSString(factsJSON)
            var ex: JSValueRef?
            let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, updateFn, sessionObj, 1, &arg, &ex) })
            if ex != nil { reportException(ex); return false }
            return !hasFaulted && (res.map { JSValueToBoolean(ctxRef, $0) } ?? true)
        }
        let ok = MatchHangGuard.watch(pushedSha, { session.invokeMethod("update", withArguments: [factsJSON]) })?.toBool() ?? false
        return !hasFaulted && ok
    }

    @discardableResult
    public func setConfig(key: String, json: String) -> Bool {
        guard !hasFaulted else { return false }
        tape?.add("config", key, json)
        if key == "host", !dataBindings.isEmpty { noteSubject(json) }
        return MatchHangGuard.watch(pushedSha, { session.invokeMethod("setConfig", withArguments: [key, json]) })?.toBool() ?? false
    }

    /// The screen's subject, for bindings that name it (`$subject.id`).
    private func noteSubject(_ hostJSON: String) {
        let host = (try? JSONSerialization.jsonObject(with: Data(hostJSON.utf8))) as? [String: Any]
        let subject = (host?["subject"] as? [String: Any])?.compactMapValues { $0 as? String } ?? [:]
        if subject != dataSubject {
            dataSubject = subject
            sentDataKey = ""
        }
    }

    /// Hands the bundle the rows of its bindings (config `data`) when the store or the subject
    /// changed since they were last sent. The queries run only then, not on every update.
    func sendDataIfChanged() {
        guard !dataBindings.isEmpty else { return }
        let key = "\(MatchData.shared.revision)"
        guard key != sentDataKey else { return }
        sentDataKey = key
        let json = MatchData.shared.bindingsJSON(dataBindings, subject: dataSubject)
        guard json != sentData else { return }
        tape?.add("config", "data", json)
        if MatchHangGuard.watch(pushedSha, { session.invokeMethod("setConfig", withArguments: ["data", json]) })?.toBool() == true { sentData = json }
    }

    @discardableResult
    public func event(json: String) -> Bool {
        tape?.add("event", json)
        let ok: Bool
        if let eventFn {
            var arg: JSValueRef? = makeJSString(json)
            var ex: JSValueRef?
            let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, eventFn, sessionObj, 1, &arg, &ex) })
            if ex != nil { reportException(ex) }
            ok = res.map { JSValueToBoolean(ctxRef, $0) } ?? false
        } else {
            ok = MatchHangGuard.watch(pushedSha, { session.invokeMethod("event", withArguments: [json]) })?.toBool() ?? false
        }
        drainMicrotasks()
        return ok
    }

    @discardableResult
    public func advance(ms: Double) -> Bool {
        tape?.add("advance", String(ms))
        let ok: Bool
        if let advanceFn {
            var arg: JSValueRef? = JSValueMakeNumber(ctxRef, ms)
            var ex: JSValueRef?
            let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, advanceFn, sessionObj, 1, &arg, &ex) })
            if ex != nil { reportException(ex) }
            ok = res.map { JSValueToBoolean(ctxRef, $0) } ?? false
        } else {
            ok = MatchHangGuard.watch(pushedSha, { session.invokeMethod("advance", withArguments: [ms]) })?.toBool() ?? false
        }
        drainMicrotasks()
        return ok
    }

    public func nextTimerMs() -> Double {
        if let nextTimerMsFn {
            var ex: JSValueRef?
            let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, nextTimerMsFn, sessionObj, 0, nil, &ex) })
            if ex != nil { reportException(ex) }
            return res.map { JSValueToNumber(ctxRef, $0, nil) } ?? -1
        }
        return MatchHangGuard.watch(pushedSha, { session.invokeMethod("nextTimerMs", withArguments: []) })?.toDouble() ?? -1
    }

    @discardableResult
    public func tap(action: String, arg: String = "") -> Bool {
        guard !hasFaulted else { return false }
        tape?.add("tap", action, arg)
        let ok: Bool
        if let tapFn {
            var args: [JSValueRef?] = [makeJSString(action), makeJSString(arg)]
            var ex: JSValueRef?
            let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, tapFn, sessionObj, 2, &args, &ex) })
            if ex != nil { reportException(ex) }
            ok = res.map { JSValueToBoolean(ctxRef, $0) } ?? false
        } else {
            ok = MatchHangGuard.watch(pushedSha, { session.invokeMethod("tap", withArguments: [action, arg]) })?.toBool() ?? false
        }
        drainMicrotasks()
        return ok
    }

    public func tap(_ action: String, _ arg: String) -> Bool {
        tap(action: action, arg: arg)
    }

    public func screenJSON(_ part: String) -> Data {
        guard !hasFaulted,
              let str = MatchHangGuard.watch(pushedSha, { session.invokeMethod("screenJson", withArguments: [part]) })?.toString(),
              !hasFaulted else {
            return Data()
        }
        return Data(str.utf8)
    }

    public func commandsJSON() -> Data {
        guard !hasFaulted else { return Data("[]".utf8) }
        return Data(drainCommandsJson().utf8)
    }

    public func screen(part: String = "") -> MatchScreen? {
        guard !hasFaulted else { return nil }
        tape?.draw(part)
        // Fast path: direct JSC C-API decode (zero JSON.stringify, zero UTF-8 copy, zero JSONDecoder)
        if let screenObjectFn {
            var arg: JSValueRef? = makeJSString(part)
            var ex: JSValueRef?
            guard let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, screenObjectFn, sessionObj, 1, &arg, &ex) }) else {
                if ex != nil { reportException(ex) }
                let msg = "Empty screenObject"
                lastDecodeError = msg
                onRuntimeError?(msg)
                return nil
            }
            if ex != nil {
                reportException(ex)
                return nil
            }
            if JSValueIsNull(ctxRef, res) || JSValueIsUndefined(ctxRef, res) {
                lastDecodeError = nil
                return nil
            }
            let prevNodes = prevNodesByPart[part] ?? [:]
            var nextNodes: [UnsafeRawPointer: MatchNode] = [:]
            nextNodes.reserveCapacity(prevNodes.count)
            var art = previousArt[part]
            let decoded = MatchJSCDecoder.decodeScreen(ctxRef, res, prevNodes: prevNodes, nextNodes: &nextNodes, art: &art)
            if let decoded {
                JSValueProtect(ctxRef, res)
                if let prev = prevScreenVals[part] { JSValueUnprotect(ctxRef, prev) }
                prevScreenVals[part] = res
                previousArt[part] = art
                prevNodesByPart[part] = nextNodes
                lastDecodeError = nil
                return decoded
            }
            let msg = "Direct JSC decode error"
            lastDecodeError = msg
            onRuntimeError?(msg)
            return nil
        }

        // Fallback path for bundles without screenObject()
        guard let json = MatchHangGuard.watch(pushedSha, { session.invokeMethod("screenJson", withArguments: [part]) })?.toString(),
              let data = json.data(using: .utf8) else {
            let msg = "Empty screenJson"
            lastDecodeError = msg
            onRuntimeError?(msg)
            return nil
        }
        if json.trimmingCharacters(in: .whitespacesAndNewlines) == "null" {
            lastDecodeError = nil
            return nil
        }
        do {
            let decoded = try JSONDecoder().decode(MatchScreen.self, from: data)
            lastDecodeError = nil
            return decoded
        } catch {
            let msg = "Decode error: \(error)"
            lastDecodeError = msg
            NSLog("[MatchWire] %@", msg)
            onRuntimeError?(msg)
            return nil
        }
    }

    public func drainCommandsJson() -> String {
        if let commandsJsonFn {
            var ex: JSValueRef?
            if let res = MatchHangGuard.watch(pushedSha, { JSObjectCallAsFunction(ctxRef, commandsJsonFn, sessionObj, 0, nil, &ex) }),
               let s = MatchJSCDecoder.jsString(ctxRef, res) {
                return s
            }
            if ex != nil { reportException(ex) }
            return "[]"
        }
        return MatchHangGuard.watch(pushedSha, { session.invokeMethod("commandsJson", withArguments: []) })?.toString() ?? "[]"
    }

    public func stateJson() -> String? {
        MatchHangGuard.watch(pushedSha, { session.invokeMethod("stateJson", withArguments: []) })?.toString()
    }

    @discardableResult
    public func restore(stateJson: String) -> Bool {
        MatchHangGuard.watch(pushedSha, { session.invokeMethod("restore", withArguments: [stateJson]) })?.toBool() ?? false
    }
}

// MARK: - Direct JSC C-API Decoder (Zero-JSON, Zero-Key-Allocation)

private enum MatchJSCDecoder {
    // Pre-interned hot key for reading node tag `t` and array `length`
    private static let kT = JSStringCreateWithUTF8CString("t")!
    private static let kStaticArt = JSStringCreateWithUTF8CString("__matchStatic")!
    private static let kLength = JSStringCreateWithUTF8CString("length")!

    /// Packs a <= 8-byte ASCII JSStringRef into a UInt64 with zero heap allocation.
    @inline(__always)
    static func packKey(_ str: JSStringRef) -> UInt64 {
        let len = JSStringGetLength(str)
        if len == 0 || len > 8 { return 0 }
        guard let ptr = JSStringGetCharactersPtr(str) else { return 0 }
        var acc: UInt64 = 0
        for i in 0..<len {
            let ch = ptr[i]
            if ch > 127 { return 0 }
            acc = (acc << 8) | UInt64(ch)
        }
        return acc
    }

    /// Compile-time/constant ASCII packer helper for switch labels.
    @inline(__always)
    static func k(_ s: StaticString) -> UInt64 {
        var acc: UInt64 = 0
        let ptr = s.utf8Start
        for i in 0..<s.utf8CodeUnitCount {
            acc = (acc << 8) | UInt64(ptr[i])
        }
        return acc
    }

    @inline(__always)
    static func jsString(_ ctx: JSContextRef, _ val: JSValueRef) -> String? {
        guard JSValueIsString(ctx, val) else { return nil }
        guard let s = JSValueToStringCopy(ctx, val, nil) else { return nil }
        defer { JSStringRelease(s) }
        let len = JSStringGetLength(s)
        if len == 0 { return "" }
        guard let ptr = JSStringGetCharactersPtr(s) else { return "" }
        return String(utf16CodeUnits: ptr, count: len)
    }

    @inline(__always)
    static func jsStringFromKey(_ key: JSStringRef) -> String {
        let len = JSStringGetLength(key)
        if len == 0 { return "" }
        guard let ptr = JSStringGetCharactersPtr(key) else { return "" }
        return String(utf16CodeUnits: ptr, count: len)
    }

    @inline(__always)
    static func jsDouble(_ ctx: JSContextRef, _ val: JSValueRef) -> Double? {
        guard JSValueIsNumber(ctx, val) else { return nil }
        let d = JSValueToNumber(ctx, val, nil)
        return d.isNaN ? nil : d
    }

    @inline(__always)
    static func jsInt(_ ctx: JSContextRef, _ val: JSValueRef) -> Int? {
        guard JSValueIsNumber(ctx, val) else { return nil }
        let d = JSValueToNumber(ctx, val, nil)
        return d.isFinite ? Int(d) : nil
    }

    @inline(__always)
    static func jsBool(_ ctx: JSContextRef, _ val: JSValueRef) -> Bool? {
        guard JSValueIsBoolean(ctx, val) else { return nil }
        return JSValueToBoolean(ctx, val)
    }

    @inline(__always)
    static func arrayLength(_ ctx: JSContextRef, _ obj: JSObjectRef) -> Int {
        guard let lv = JSObjectGetProperty(ctx, obj, kLength, nil),
              JSValueIsNumber(ctx, lv) else { return 0 }
        let d = JSValueToNumber(ctx, lv, nil)
        return d > 0 ? Int(d) : 0
    }

    static func decodeStringArray(_ ctx: JSContextRef, _ val: JSValueRef) -> [String]? {
        guard JSValueIsArray(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, obj)
        var out: [String] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            if let el = JSObjectGetPropertyAtIndex(ctx, obj, UInt32(i), nil),
               let s = jsString(ctx, el) {
                out.append(s)
            }
        }
        return out
    }

    static func decodeDoubleArray(_ ctx: JSContextRef, _ val: JSValueRef) -> [Double]? {
        guard JSValueIsArray(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, obj)
        var out: [Double] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            if let el = JSObjectGetPropertyAtIndex(ctx, obj, UInt32(i), nil),
               let d = jsDouble(ctx, el) {
                out.append(d)
            }
        }
        return out
    }

    static func decodeIntArray(_ ctx: JSContextRef, _ val: JSValueRef) -> [Int]? {
        guard JSValueIsArray(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, obj)
        var out: [Int] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            if let el = JSObjectGetPropertyAtIndex(ctx, obj, UInt32(i), nil),
               let v = jsInt(ctx, el) {
                out.append(v)
            }
        }
        return out
    }

    static func decodeStringDict(_ ctx: JSContextRef, _ val: JSValueRef) -> [String: String]? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)
        var dict: [String: String] = [:]
        dict.reserveCapacity(count)
        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            if let pv = JSObjectGetProperty(ctx, obj, keyRef, nil),
               let s = jsString(ctx, pv) {
                dict[jsStringFromKey(keyRef)] = s
            }
        }
        return dict
    }

    static func decodeNodeArray(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> [MatchNode] {
        guard JSValueIsArray(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return [] }
        let n = arrayLength(ctx, obj)
        if n == 0 { return [] }
        var out: [MatchNode] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            if let el = JSObjectGetPropertyAtIndex(ctx, obj, UInt32(i), nil),
               let node = decodeNode(ctx, el, prevNodes: prevNodes, nextNodes: &nextNodes) {
                out.append(node)
            }
        }
        return out
    }

    static func decodeButtonArray(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> [MatchButton]? {
        guard JSValueIsArray(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, obj)
        var out: [MatchButton] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            if let el = JSObjectGetPropertyAtIndex(ctx, obj, UInt32(i), nil),
               let b = decodeButton(ctx, el, prevNodes: prevNodes, nextNodes: &nextNodes) {
                out.append(b)
            }
        }
        return out
    }

    // MARK: - Sub-object decoders

    static func decodeTextArgs(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchTextArg]? {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, arr)
        var out: [MatchTextArg] = []
        out.reserveCapacity(n)
        for i in 0..<n {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            defer { JSPropertyNameArrayRelease(names) }
            var decoded: MatchTextArg?
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
                switch packKey(keyRef) {
                case k("n"): if let d = decodeDoubleArray(ctx, pv) { decoded = .num(d) }
                case k("v"): if let s = jsString(ctx, pv) { decoded = .literal(s) }
                case k("k"): if let s = jsString(ctx, pv) { decoded = .key(s) }
                case k("i"): if let v = jsInt(ctx, pv) { decoded = .int(v) }
                case k("text"): if let t = decodeText(ctx, pv) { decoded = .text(t) }
                default: break
                }
                if decoded != nil { break }
            }
            if let decoded { out.append(decoded) }
        }
        return out
    }

    static func decodeText(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchText? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)

        var key: String?; var literal: String?; var spans: [MatchText]?
        var style: String?; var tone: String?; var color: String?; var align: String?
        var maxLines: Int?; var size: Double?; var weight: String?; var mono: Bool?
        var fontFamily: String?; var italic: Bool?; var tracking: Double?; var leading: Double?
        var casing: String?; var background: String?; var radius: Double?
        var underline: Bool?; var strike: Bool?; var contentTransition: String?
        var minScale: Double?; var selectable: Bool?; var markdown: Bool?
        var timer: Double?; var timerStyle: String?; var gradient: String?; var marquee: Bool?
        var num: [Double]?; var args: [MatchTextArg]?; var fallback: String?; var action: String?

        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("k"): key = jsString(ctx, pv)
            case k("v"): literal = jsString(ctx, pv)
            case k("s"): style = jsString(ctx, pv)
            case k("tone"): tone = jsString(ctx, pv)
            case k("color"): color = jsString(ctx, pv)
            case k("align"): align = jsString(ctx, pv)
            case k("ml"): maxLines = jsInt(ctx, pv)
            case k("sz"): size = jsDouble(ctx, pv)
            case k("wt"): weight = jsString(ctx, pv)
            case k("mono"): mono = jsBool(ctx, pv)
            case k("ff"): fontFamily = jsString(ctx, pv)
            case k("it"): italic = jsBool(ctx, pv)
            case k("tk"): tracking = jsDouble(ctx, pv)
            case k("ld"): leading = jsDouble(ctx, pv)
            case k("cs"): casing = jsString(ctx, pv)
            case k("bg"): background = jsString(ctx, pv)
            case k("r"): radius = jsDouble(ctx, pv)
            case k("ul"): underline = jsBool(ctx, pv)
            case k("st"): strike = jsBool(ctx, pv)
            case k("ct"): contentTransition = jsString(ctx, pv)
            case k("ms"): minScale = jsDouble(ctx, pv)
            case k("sel"): selectable = jsBool(ctx, pv)
            case k("md"): markdown = jsBool(ctx, pv)
            case k("tm"): timer = jsDouble(ctx, pv)
            case k("ts"): timerStyle = jsString(ctx, pv)
            case k("gr"): gradient = jsString(ctx, pv)
            case k("mq"): marquee = jsBool(ctx, pv)
            case k("n"): num = decodeDoubleArray(ctx, pv)
            case k("args"): args = decodeTextArgs(ctx, pv)
            case k("d"): fallback = jsString(ctx, pv)
            case k("a"): action = jsString(ctx, pv)
            case k("spans"):
                if JSValueIsArray(ctx, pv), let arr = JSValueToObject(ctx, pv, nil) {
                    let n = arrayLength(ctx, arr)
                    var sp: [MatchText] = []; sp.reserveCapacity(n)
                    for j in 0..<n {
                        if let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(j), nil),
                           let t = decodeText(ctx, el) { sp.append(t) }
                    }
                    spans = sp
                }
            default: break
            }
        }
        return MatchText(
            key: key, literal: literal, spans: spans, style: style, tone: tone, color: color,
            align: align, maxLines: maxLines, size: size, weight: weight, mono: mono,
            fontFamily: fontFamily, italic: italic, tracking: tracking, leading: leading,
            casing: casing, background: background, radius: radius, underline: underline,
            strike: strike, contentTransition: contentTransition,
            minScale: minScale, selectable: selectable, markdown: markdown,
            timer: timer, timerStyle: timerStyle, gradient: gradient, marquee: marquee,
            num: num, args: args, fallback: fallback, action: action
        )
    }

    static func decodeShareSpec(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchShareSpec? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var text: String?; var url: String?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("text"): text = jsString(ctx, pv)
            case k("url"): url = jsString(ctx, pv)
            default: break
            }
        }
        return MatchShareSpec(text: text, url: url)
    }

    static func decodeButton(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchButton? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)

        var action: String?; var arg: String?; var label: MatchText?
        var icon: String?; var trailingIcon: String?; var style: String?
        var lit: Bool?; var off: Bool?; var busy: Bool?; var fill: Bool?
        var surface: String?; var tone: String?; var bg: String?; var color: String?
        var border: String?; var radius: Double?; var w: Double?; var h: Double?
        var pad: Double?; var padX: Double?; var padY: Double?
        var items: [MatchButton]?; var compact: Bool?; var menuStyle: String?; var href: String?
        var share: MatchShareSpec?; var holdMs: Double?; var holdColor: String?
        var holdLabel: MatchText?; var children: [MatchNode]?

        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("a"): action = jsString(ctx, pv)
            case k("x"): arg = jsString(ctx, pv)
            case k("label"): label = decodeText(ctx, pv)
            case k("i"): icon = jsString(ctx, pv)
            case k("ti"): trailingIcon = jsString(ctx, pv)
            case k("s"): style = jsString(ctx, pv)
            case k("lit"): lit = jsBool(ctx, pv)
            case k("off"): off = jsBool(ctx, pv)
            case k("busy"): busy = jsBool(ctx, pv)
            case k("fill"): fill = jsBool(ctx, pv)
            case k("sf"): surface = jsString(ctx, pv)
            case k("tone"): tone = jsString(ctx, pv)
            case k("bg"): bg = jsString(ctx, pv)
            case k("color"): color = jsString(ctx, pv)
            case k("bd"): border = jsString(ctx, pv)
            case k("r"): radius = jsDouble(ctx, pv)
            case k("w"): w = jsDouble(ctx, pv)
            case k("h"): h = jsDouble(ctx, pv)
            case k("pad"): pad = jsDouble(ctx, pv)
            case k("px"): padX = jsDouble(ctx, pv)
            case k("py"): padY = jsDouble(ctx, pv)
            case k("items"): items = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("compact"): compact = jsBool(ctx, pv)
            case k("ms"): menuStyle = jsString(ctx, pv)
            case k("href"): href = jsString(ctx, pv)
            case k("shr"): share = decodeShareSpec(ctx, pv)
            case k("hm"): holdMs = jsDouble(ctx, pv)
            case k("hc"): holdColor = jsString(ctx, pv)
            case k("hl"): holdLabel = decodeText(ctx, pv)
            case k("c"): children = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            default: break
            }
        }
        return MatchButton(
            action: action, arg: arg, label: label, icon: icon, trailingIcon: trailingIcon,
            style: style, lit: lit, off: off, busy: busy, fill: fill, surface: surface,
            tone: tone, bg: bg, color: color, border: border, radius: radius, w: w, h: h,
            pad: pad, padX: padX, padY: padY, items: items, compact: compact, href: href,
            share: share, holdMs: holdMs, holdColor: holdColor, holdLabel: holdLabel, children: children,
            menuStyle: menuStyle
        )
    }

    static func decodeChoiceItems(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchChoiceItem]? {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, arr)
        var out: [MatchChoiceItem] = []; out.reserveCapacity(n)
        for i in 0..<n {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            defer { JSPropertyNameArrayRelease(names) }
            var x = ""; var label: MatchText?; var on: Bool?
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
                switch packKey(keyRef) {
                case k("x"): x = jsString(ctx, pv) ?? ""
                case k("label"): label = decodeText(ctx, pv)
                case k("on"): on = jsBool(ctx, pv)
                default: break
                }
            }
            if let label { out.append(MatchChoiceItem(x: x, label: label, on: on)) }
        }
        return out
    }

    static func decodeShadow(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchShadow? {
        if let preset = jsString(ctx, val) {
            if preset == "lifted" { return MatchShadow(y: 10, blur: 24, color: "rgba(0,0,0,0.38)") }
            return MatchShadow(y: 4, blur: 12, color: "rgba(0,0,0,0.22)")
        }
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var y: Double = 4; var blur: Double = 12; var color: String?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("y"): y = jsDouble(ctx, pv) ?? 4
            case k("b"): blur = jsDouble(ctx, pv) ?? 12
            case k("c"): color = jsString(ctx, pv)
            default: break
            }
        }
        return MatchShadow(y: y, blur: blur, color: color)
    }

    static func decodeEvents(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchEvents? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var lp: String?; var dt: String?; var ap: String?; var dis: String?; var dg: String?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("lp"): lp = jsString(ctx, pv)
            case k("dt"): dt = jsString(ctx, pv)
            case k("ap"): ap = jsString(ctx, pv)
            case k("dis"): dis = jsString(ctx, pv)
            case k("dg"): dg = jsString(ctx, pv)
            default: break
            }
        }
        return MatchEvents(longPress: lp, doubleTap: dt, appear: ap, disappear: dis, dragEnd: dg)
    }

    static func decodeGesture(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchGesture? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var axis: String?; var bounds: [Double]?; var noRubber: Bool?; var snap: [Double]?; var end: String?
        var pinch: [Double]?; var rotate: Bool?; var at: [Double]?; var every: Double?; var events: String?; var action: String?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("d"): axis = jsString(ctx, pv)
            case k("b"): bounds = decodeDoubleArray(ctx, pv)
            case k("nr"): noRubber = jsBool(ctx, pv)
            case k("sn"): snap = decodeDoubleArray(ctx, pv)
            case k("e"): end = jsString(ctx, pv)
            case k("p"): pinch = decodeDoubleArray(ctx, pv)
            case k("r"): rotate = jsBool(ctx, pv)
            case k("at"): at = decodeDoubleArray(ctx, pv)
            case k("ms"): every = jsDouble(ctx, pv)
            case k("on"): events = jsString(ctx, pv)
            case k("a"): action = jsString(ctx, pv)
            default: break
            }
        }
        return MatchGesture(axis: axis, bounds: bounds, noRubber: noRubber, snap: snap, end: end, pinch: pinch, rotate: rotate,
                            at: at, every: every, events: events, action: action)
    }

    static func decodeSwipeActions(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchSwipeActions? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var leading: [MatchButton]?; var trailing: [MatchButton]?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("l"): leading = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("t"): trailing = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            default: break
            }
        }
        return MatchSwipeActions(leading: leading, trailing: trailing)
    }

    static func decodeFixedSize(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchFixedSize? {
        if let b = jsBool(ctx, val), b { return .both }
        if let s = jsString(ctx, val) {
            if s == "h" { return .horizontal }
            if s == "v" { return .vertical }
        }
        return .both
    }

    static func decodeChartDomain(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchChartDomain? {
        if let arr = decodeDoubleArray(ctx, val), arr.count >= 2 { return .range(arr[0], arr[1]) }
        if let s = jsString(ctx, val), s == "p" { return .padded }
        return .padded
    }

    static func decodeChartSeries(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchChartSeries]? {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, arr)
        var out: [MatchChartSeries] = []; out.reserveCapacity(n)
        for i in 0..<n {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            defer { JSPropertyNameArrayRelease(names) }
            var name: String?; var pts: [Double] = []; var color: String?
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
                switch packKey(keyRef) {
                case k("name"): name = jsString(ctx, pv)
                case k("points"): pts = decodeDoubleArray(ctx, pv) ?? []
                case k("color"): color = jsString(ctx, pv)
                default: break
                }
            }
            out.append(MatchChartSeries(name: name, points: pts, color: color))
        }
        return out
    }

    /// The objects of a JS array, each as its property map (non-objects skipped).
    private static func objectEntries(_ ctx: JSContextRef, _ val: JSValueRef, _ each: ([UInt64: JSValueRef]) -> Void) {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return }
        for i in 0..<arrayLength(ctx, arr) {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            var props: [UInt64: JSValueRef] = [:]
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                if let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) { props[packKey(keyRef)] = pv }
            }
            JSPropertyNameArrayRelease(names)
            each(props)
        }
    }

    static func decodeChartSegments(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchChartSegment]? {
        var out: [MatchChartSegment] = []
        objectEntries(ctx, val) { p in
            guard let f = p[k("f")].flatMap({ jsInt(ctx, $0) }), let t = p[k("t")].flatMap({ jsInt(ctx, $0) }),
                  let c = p[k("c")].flatMap({ jsString(ctx, $0) }) else { return }
            out.append(MatchChartSegment(from: f, to: t, color: c, dash: p[k("d")].flatMap { jsBool(ctx, $0) }))
        }
        return out
    }

    static func decodeChartBands(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchChartBand]? {
        var out: [MatchChartBand] = []
        objectEntries(ctx, val) { p in
            guard let f = p[k("f")].flatMap({ jsDouble(ctx, $0) }), let t = p[k("t")].flatMap({ jsDouble(ctx, $0) }) else { return }
            out.append(MatchChartBand(from: f, to: t, color: p[k("c")].flatMap { jsString(ctx, $0) },
                                      label: p[k("l")].flatMap { jsString(ctx, $0) }))
        }
        return out
    }

    static func decodeToolbar(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchToolbar? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var lead: [MatchNode]?; var trail: [MatchNode]?; var bottom: [MatchNode]?
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("l"): lead = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("t"): trail = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("b"): bottom = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            default: break
            }
        }
        return MatchToolbar(lead: lead, trail: trail, bottom: bottom)
    }

    static func decodeSearch(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchSearch? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var value = ""; var prompt: MatchText?; var action = ""
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("v"): value = jsString(ctx, pv) ?? ""
            case k("ph"): prompt = decodeText(ctx, pv)
            case k("a"): action = jsString(ctx, pv) ?? ""
            default: break
            }
        }
        return MatchSearch(value: value, prompt: prompt, action: action)
    }

    static func decodeDialog(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchDialog? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var id = ""; var title: MatchText?; var body: MatchText?; var style: String?
        var actions: [MatchButton] = []; var dismiss = ""
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("id"): id = jsString(ctx, pv) ?? ""
            case k("title"): title = decodeText(ctx, pv)
            case k("body"): body = decodeText(ctx, pv)
            case k("s"): style = jsString(ctx, pv)
            case k("actions"): actions = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes) ?? []
            case k("dismiss"): dismiss = jsString(ctx, pv) ?? ""
            default: break
            }
        }
        guard let title else { return nil }
        return MatchDialog(id: id, title: title, body: body, style: style, actions: actions, dismiss: dismiss)
    }

    static func decodeSheet(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchSheet? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        var id = ""; var title: MatchText?; var bg: String?; var bleed: Bool?
        var detents: [MatchSheetDetent]?; var cover: Bool?
        var dismissDisabled: Bool?; var cornerRadius: Double?; var zoomId: String?
        var body: [MatchNode] = []; var foot: [MatchNode] = []; var dismiss = ""
        for i in 0..<JSPropertyNameArrayGetCount(names) {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            switch packKey(keyRef) {
            case k("id"): id = jsString(ctx, pv) ?? ""
            case k("title"): title = decodeText(ctx, pv)
            case k("bg"): bg = jsString(ctx, pv)
            case k("bleed"): bleed = jsBool(ctx, pv)
            case k("cv"): cover = jsBool(ctx, pv)
            case k("dd"): dismissDisabled = jsBool(ctx, pv)
            case k("cr"): cornerRadius = jsDouble(ctx, pv)
            case k("zm"): zoomId = jsString(ctx, pv)
            case k("body"): body = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("foot"): foot = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("dismiss"): dismiss = jsString(ctx, pv) ?? ""
            case k("dt"):
                if JSValueIsArray(ctx, pv), let arr = JSValueToObject(ctx, pv, nil) {
                    let n = arrayLength(ctx, arr)
                    var dts: [MatchSheetDetent] = []; dts.reserveCapacity(n)
                    for j in 0..<n {
                        if let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(j), nil) {
                            if let s = jsString(ctx, el) { dts.append(s == "medium" ? .medium : .large) }
                            else if let f = jsDouble(ctx, el) { dts.append(.fraction(f)) }
                            else { dts.append(.large) }
                        }
                    }
                    detents = dts
                }
            default: break
            }
        }
        return MatchSheet(id: id, title: title, bg: bg, bleed: bleed, detents: detents, cover: cover, dismissDisabled: dismissDisabled, cornerRadius: cornerRadius, zoomId: zoomId, body: body, foot: foot, dismiss: dismiss)
    }

    static func decodeTabs(_ ctx: JSContextRef, _ val: JSValueRef) -> [MatchTabItem]? {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, arr)
        var out: [MatchTabItem] = []; out.reserveCapacity(n)
        for i in 0..<n {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            defer { JSPropertyNameArrayRelease(names) }
            var x = ""; var label: MatchText?; var icon = ""; var badge: String?; var a11yLabel: String?
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
                switch packKey(keyRef) {
                case k("x"): x = jsString(ctx, pv) ?? ""
                case k("label"): label = decodeText(ctx, pv)
                case k("i"): icon = jsString(ctx, pv) ?? ""
                case k("badge"): badge = jsString(ctx, pv)
                case k("al"): a11yLabel = jsString(ctx, pv)
                default: break
                }
            }
            if let label { out.append(MatchTabItem(x: x, label: label, icon: icon, badge: badge, a11yLabel: a11yLabel)) }
        }
        return out
    }

    static func decodePages(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> [MatchPage]? {
        guard JSValueIsArray(ctx, val), let arr = JSValueToObject(ctx, val, nil) else { return nil }
        let n = arrayLength(ctx, arr)
        var out: [MatchPage] = []; out.reserveCapacity(n)
        for i in 0..<n {
            guard let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(i), nil),
                  JSValueIsObject(ctx, el), let obj = JSValueToObject(ctx, el, nil) else { continue }
            let names = JSObjectCopyPropertyNames(ctx, obj)
            defer { JSPropertyNameArrayRelease(names) }
            var id = ""; var title: MatchText?; var titleMode: String?; var toolbar: MatchToolbar?
            var bg: String?; var bleed: Bool?; var backAction: String?; var zoomId: String?
            var refreshAction: String?; var layout: String?
            var body: [MatchNode] = []; var foot: [MatchNode]?
            for j in 0..<JSPropertyNameArrayGetCount(names) {
                let keyRef = JSPropertyNameArrayGetNameAtIndex(names, j)!
                guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
                switch packKey(keyRef) {
                case k("id"): id = jsString(ctx, pv) ?? ""
                case k("tt"): title = decodeText(ctx, pv)
                case k("tm"): titleMode = jsString(ctx, pv)
                case k("tb"): toolbar = decodeToolbar(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
                case k("bg"): bg = jsString(ctx, pv)
                case k("bleed"): bleed = jsBool(ctx, pv)
                case k("back"): backAction = jsString(ctx, pv)
                case k("zm"): zoomId = jsString(ctx, pv)
                case k("rf"): refreshAction = jsString(ctx, pv)
                case k("lay"): layout = jsString(ctx, pv)
                case k("body"): body = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
                case k("foot"): foot = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
                default: break
                }
            }
            out.append(MatchPage(id: id, title: title, titleMode: titleMode, toolbar: toolbar, bg: bg, bleed: bleed, backAction: backAction, zoomId: zoomId, refreshAction: refreshAction, layout: layout, body: body, foot: foot))
        }
        return out
    }

    static func decodeVectors(_ ctx: JSContextRef, _ val: JSValueRef) -> [String: MatchVector]? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)
        if count == 0 { return nil }
        var out: [String: MatchVector] = [:]; out.reserveCapacity(count)
        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let vv = JSObjectGetProperty(ctx, obj, keyRef, nil),
                  JSValueIsObject(ctx, vv), let vObj = JSValueToObject(ctx, vv, nil) else { continue }
            let vNames = JSObjectCopyPropertyNames(ctx, vObj)
            defer { JSPropertyNameArrayRelease(vNames) }
            var vb: [Double] = []; var paths: [MatchVecPath] = []; var grads: [MatchVecGradient]?
            for j in 0..<JSPropertyNameArrayGetCount(vNames) {
                let vk = JSPropertyNameArrayGetNameAtIndex(vNames, j)!
                guard let pv = JSObjectGetProperty(ctx, vObj, vk, nil) else { continue }
                switch packKey(vk) {
                case k("vb"): vb = decodeDoubleArray(ctx, pv) ?? []
                case k("p"):
                    if JSValueIsArray(ctx, pv), let pArr = JSValueToObject(ctx, pv, nil) {
                        let pn = arrayLength(ctx, pArr)
                        paths.reserveCapacity(pn)
                        for pi in 0..<pn {
                            guard let pel = JSObjectGetPropertyAtIndex(ctx, pArr, UInt32(pi), nil),
                                  JSValueIsObject(ctx, pel), let po = JSValueToObject(ctx, pel, nil) else { continue }
                            let pNames = JSObjectCopyPropertyNames(ctx, po)
                            defer { JSPropertyNameArrayRelease(pNames) }
                            var d = ""; var fill: MatchVecPaint?; var stroke: MatchVecPaint?
                            var sw: Double?; var lc: String?; var lj: String?; var ml: Double?
                            var da: [Double]?; var fr: String?; var o: Double?
                            for pk in 0..<JSPropertyNameArrayGetCount(pNames) {
                                let pkr = JSPropertyNameArrayGetNameAtIndex(pNames, pk)!
                                guard let ppv = JSObjectGetProperty(ctx, po, pkr, nil) else { continue }
                                switch packKey(pkr) {
                                case k("d"): d = jsString(ctx, ppv) ?? ""
                                case k("f"): fill = decodeVecPaint(ctx, ppv)
                                case k("s"): stroke = decodeVecPaint(ctx, ppv)
                                case k("sw"): sw = jsDouble(ctx, ppv)
                                case k("lc"): lc = jsString(ctx, ppv)
                                case k("lj"): lj = jsString(ctx, ppv)
                                case k("ml"): ml = jsDouble(ctx, ppv)
                                case k("da"): da = decodeDoubleArray(ctx, ppv)
                                case k("fr"): fr = jsString(ctx, ppv)
                                case k("o"): o = jsDouble(ctx, ppv)
                                default: break
                                }
                            }
                            paths.append(MatchVecPath(d: d, fill: fill, stroke: stroke, strokeWidth: sw, lineCap: lc, lineJoin: lj, miterLimit: ml, dash: da, fillRule: fr, opacity: o))
                        }
                    }
                case k("g"):
                    if JSValueIsArray(ctx, pv), let gArr = JSValueToObject(ctx, pv, nil) {
                        let gn = arrayLength(ctx, gArr)
                        var gs: [MatchVecGradient] = []; gs.reserveCapacity(gn)
                        for gi in 0..<gn {
                            guard let gel = JSObjectGetPropertyAtIndex(ctx, gArr, UInt32(gi), nil),
                                  JSValueIsObject(ctx, gel), let go = JSValueToObject(ctx, gel, nil) else { continue }
                            let gNames = JSObjectCopyPropertyNames(ctx, go)
                            defer { JSPropertyNameArrayRelease(gNames) }
                            var kind = "l"; var x1: Double?; var y1: Double?; var x2: Double?; var y2: Double?
                            var cx: Double?; var cy: Double?; var r: Double?; var fx: Double?; var fy: Double?
                            var stops: [MatchVecStop] = []; var matrix: [Double]?
                            for gk in 0..<JSPropertyNameArrayGetCount(gNames) {
                                let gkr = JSPropertyNameArrayGetNameAtIndex(gNames, gk)!
                                guard let gpv = JSObjectGetProperty(ctx, go, gkr, nil) else { continue }
                                switch packKey(gkr) {
                                case k("k"): kind = jsString(ctx, gpv) ?? "l"
                                case k("x1"): x1 = jsDouble(ctx, gpv)
                                case k("y1"): y1 = jsDouble(ctx, gpv)
                                case k("x2"): x2 = jsDouble(ctx, gpv)
                                case k("y2"): y2 = jsDouble(ctx, gpv)
                                case k("cx"): cx = jsDouble(ctx, gpv)
                                case k("cy"): cy = jsDouble(ctx, gpv)
                                case k("r"): r = jsDouble(ctx, gpv)
                                case k("fx"): fx = jsDouble(ctx, gpv)
                                case k("fy"): fy = jsDouble(ctx, gpv)
                                case k("m"): matrix = decodeDoubleArray(ctx, gpv)
                                case k("st"):
                                    if JSValueIsArray(ctx, gpv), let sArr = JSValueToObject(ctx, gpv, nil) {
                                        let sn = arrayLength(ctx, sArr)
                                        for si in 0..<sn {
                                            if let sel = JSObjectGetPropertyAtIndex(ctx, sArr, UInt32(si), nil),
                                               JSValueIsArray(ctx, sel), let so = JSValueToObject(ctx, sel, nil),
                                               let oVal = JSObjectGetPropertyAtIndex(ctx, so, 0, nil),
                                               let cVal = JSObjectGetPropertyAtIndex(ctx, so, 1, nil),
                                               let off = jsDouble(ctx, oVal), let col = jsString(ctx, cVal) {
                                                stops.append(MatchVecStop(offset: off, color: col))
                                            }
                                        }
                                    }
                                default: break
                                }
                            }
                            gs.append(MatchVecGradient(kind: kind, x1: x1, y1: y1, x2: x2, y2: y2, cx: cx, cy: cy, r: r, fx: fx, fy: fy, stops: stops, matrix: matrix))
                        }
                        grads = gs
                    }
                default: break
                }
            }
            out[jsStringFromKey(keyRef)] = MatchVector(vb: vb, p: paths, g: grads)
        }
        return out.isEmpty ? nil : out
    }

    @inline(__always)
    static func decodeVecPaint(_ ctx: JSContextRef, _ val: JSValueRef) -> MatchVecPaint? {
        if let i = jsInt(ctx, val) { return .gradient(i) }
        if let s = jsString(ctx, val) { return s == "c" ? .current : .color(s) }
        return nil
    }

    // MARK: - Single-Pass Node Decoder (with O(1) JSObjectRef Subtree Reuse)

    static func decodeNode(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode]
    ) -> MatchNode? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let ptr = UnsafeRawPointer(obj)
        if let cached = prevNodes[ptr] {
            nextNodes[ptr] = cached
            return cached
        }
        guard let tVal = JSObjectGetProperty(ctx, obj, kT, nil),
              let t = jsString(ctx, tVal) else { return nil }

        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)

        // Common node header + universal modifiers
        var id: String?; var tone: String?
        var tapAction: String?; var tapArg: String?
        var flex: Int?; var opacity: Double?; var rotate: Double?; var scale: Double?; var clip: Bool?
        var z: Double?; var layer: String?; var aspect: Double?; var maxW: Double?; var backdropBlur: Double?
        var pad: Double?; var padEdges: [Double]?; var padX: Double?; var padY: Double?
        var w: Double?; var h: Double?; var minW: Double?; var minH: Double?; var maxH: Double?
        var fill: Bool?; var offsetX: Double?; var offsetY: Double?
        var surface: String?; var bg: String?; var radius: Double?; var radiusCorners: [Double]?
        var border: String?; var borderWidth: Double?; var dashed: Bool?
        var shadow: MatchShadow?; var blur: Double?; var hidden: Bool?; var disabled: Bool?
        var a11yLabel: String?; var a11yHint: String?; var a11yHeading: Bool?; var a11yHidden: Bool?
        var transition: String?; var anim: String?; var matchId: String?
        var on: MatchEvents?; var contextMenu: [MatchButton]?; var swipeActions: MatchSwipeActions?
        var priority: Double?; var fixedSize: MatchFixedSize?; var ignoresSafeArea: String?; var place: String?
        var scrollEffect: String?; var popover: [MatchNode]?; var actionSheet: MatchDialog?; var redacted: Bool?
        var sensory: String?; var badge: String?; var tint: String?
        var hitTest: Bool?; var blend: String?; var mask: String?; var loop: String?; var zoomId: String?
        var gesture: MatchGesture?
        var hasAnyMod = false

        // Kind-specific fields (shared local slots, zero heap allocation)
        var children: [MatchNode]?
        var dir: String?; var gap: Double?; var align: String?; var bleed: Bool?
        var isSection: Bool?; var disclosure: Bool?; var sectionHeader: MatchText?; var sectionFooter: MatchText?
        var fit: String?; var valign: String?; var justify: String?
        // text
        var textKey: String?; var strVal: String?; var spans: [MatchText]?; var style: String?
        var color: String?; var maxLines: Int?; var size: Double?; var weight: String?; var mono: Bool?
        var fontFamily: String?; var italic: Bool?; var tracking: Double?; var leading: Double?
        var casing: String?; var underline: Bool?; var strikeOrSticky: Bool?; var contentTransition: String?
        var minScale: Double?; var selectable: Bool?; var markdown: Bool?
        var timer: Double?; var timerStyle: String?; var gradient: String?; var marquee: Bool?
        var textNum: [Double]?; var textArgs: [MatchTextArg]?; var textFallback: String?
        // button / input / toggle / image / list / chart / slot
        var label: MatchText?; var icon: String?; var trailingIcon: String?
        var lit: Bool?; var busy: Bool?; var compact: Bool?; var menuStyle: String?; var href: String?
        var share: MatchShareSpec?; var holdMs: Double?; var holdColor: String?; var holdLabel: MatchText?
        var btnItems: [MatchButton]?; var choiceItems: [MatchChoiceItem]?
        var placeholder: MatchText?; var kindStr: String?; var live: Bool?; var focus: Bool?
        var minVal: Double?; var maxVal: Double?; var stepVal: Double?; var pickStyle: String?; var submitLabel: String?
        var autoCorrect: Bool?; var autoCap: String?; var keyboardDone: Bool?
        var toggleOn: Bool?
        var url: String?; var initials: String?; var hue: Int?; var ratio: Double?; var rot: Double?
        var colors: [String]?; var mode: String?; var effect: String?; var variableValue: Double?; var ring: Bool?; var dot: Bool?
        var imgBlur: Int?; var vec: String?
        var cols: [Int]?; var minItemW: Double?; var snap: String?; var peek: Double?; var itemWidth: String?
        var index: Int?; var indexAction: String?; var anchor: String?; var scrollTo: String?
        var deleteAction: String?; var moveAction: String?; var hideSeparator: Bool?
        var numVal: Double?; var points: [Double]?; var series: [MatchChartSeries]?
        var xLabels: [String]?; var yLabels: [String]?; var sweep: Double?; var grid: Int?
        var domain: MatchChartDomain?; var axis: String?; var area: Bool?; var selectAction: String?
        var segments: [MatchChartSegment]?; var bands: [MatchChartBand]?; var scrubLabels: [String]?; var scrubAction: String?
        var program: String?
        var slotName: String?; var slotState: String?; var slotBox: [Double]?; var slotProps: [String: String]?

        let isImage = (t == "image")
        let isText = (t == "text")
        let isButton = (t == "button")
        let isInput = (t == "input")
        let isChart = (t == "chart")

        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            let pk = packKey(keyRef)
            if pk == k("t") { continue }
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }

            switch pk {
            case k("id"): id = jsString(ctx, pv)
            case k("tone"): tone = jsString(ctx, pv)
            case k("c"): children = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            // Universal modifiers (some also consumed by stack/row/button/etc.)
            case k("a"): tapAction = jsString(ctx, pv); hasAnyMod = true
            case k("x"): tapArg = jsString(ctx, pv)
            case k("flex"): if let f = jsInt(ctx, pv) { flex = f; hasAnyMod = true }
            case k("op"): opacity = jsDouble(ctx, pv); hasAnyMod = true
            case k("rt"): rotate = jsDouble(ctx, pv); hasAnyMod = true
            case k("sc"): scale = jsDouble(ctx, pv); hasAnyMod = true
            case k("clip"): clip = jsBool(ctx, pv); hasAnyMod = true
            case k("z"): z = jsDouble(ctx, pv); hasAnyMod = true
            case k("ly"): layer = jsString(ctx, pv); hasAnyMod = true
            case k("ar"): aspect = jsDouble(ctx, pv); hasAnyMod = true
            case k("mw"): maxW = jsDouble(ctx, pv); hasAnyMod = true
            case k("bb"): backdropBlur = jsDouble(ctx, pv); hasAnyMod = true
            case k("pad"):
                if let arr = decodeDoubleArray(ctx, pv), arr.count == 4 { padEdges = arr; hasAnyMod = true }
                else { pad = jsDouble(ctx, pv); hasAnyMod = true }
            case k("px"): padX = jsDouble(ctx, pv); hasAnyMod = true
            case k("py"): padY = jsDouble(ctx, pv); hasAnyMod = true
            case k("w"): w = jsDouble(ctx, pv); hasAnyMod = true
            case k("h"): h = jsDouble(ctx, pv); hasAnyMod = true
            case k("nw"): minW = jsDouble(ctx, pv); hasAnyMod = true
            case k("nh"): minH = jsDouble(ctx, pv); hasAnyMod = true
            case k("mh"): maxH = jsDouble(ctx, pv); hasAnyMod = true
            case k("fill"): fill = jsBool(ctx, pv); hasAnyMod = true
            case k("ox"): offsetX = jsDouble(ctx, pv); hasAnyMod = true
            case k("oy"): offsetY = jsDouble(ctx, pv); hasAnyMod = true
            case k("sf"):
                let s = jsString(ctx, pv)
                surface = s
                if !isImage { hasAnyMod = true }
            case k("bg"): bg = jsString(ctx, pv); hasAnyMod = true
            case k("r"):
                if let arr = decodeDoubleArray(ctx, pv), arr.count == 4 { radiusCorners = arr; hasAnyMod = true }
                else { radius = jsDouble(ctx, pv); hasAnyMod = true }
            case k("bd"): border = jsString(ctx, pv); hasAnyMod = true
            case k("bw"): borderWidth = jsDouble(ctx, pv); hasAnyMod = true
            case k("dash"): dashed = jsBool(ctx, pv); hasAnyMod = true
            case k("sh"): shadow = decodeShadow(ctx, pv); hasAnyMod = true
            case k("bl"): blur = jsDouble(ctx, pv); hasAnyMod = true
            case k("hid"): hidden = jsBool(ctx, pv); hasAnyMod = true
            case k("off"): disabled = jsBool(ctx, pv); hasAnyMod = true
            case k("al"): a11yLabel = jsString(ctx, pv); hasAnyMod = true
            case k("ah"): a11yHint = jsString(ctx, pv); hasAnyMod = true
            case k("ahd"): a11yHeading = jsBool(ctx, pv); hasAnyMod = true
            case k("ahl"): a11yHidden = jsBool(ctx, pv); hasAnyMod = true
            case k("tr"): transition = jsString(ctx, pv); hasAnyMod = true
            case k("an"): anim = jsString(ctx, pv); hasAnyMod = true
            case k("mg"): matchId = jsString(ctx, pv); hasAnyMod = true
            case k("ev"): if let e = decodeEvents(ctx, pv) { on = e; hasAnyMod = true }
            case k("cm"): contextMenu = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes); hasAnyMod = true
            case k("sw"): swipeActions = decodeSwipeActions(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes); hasAnyMod = true
            case k("pri"): priority = jsDouble(ctx, pv); hasAnyMod = true
            case k("fix"): fixedSize = decodeFixedSize(ctx, pv); hasAnyMod = true
            case k("ed"): ignoresSafeArea = jsString(ctx, pv); hasAnyMod = true
            case k("pl"): place = jsString(ctx, pv); hasAnyMod = true
            case k("se"): scrollEffect = jsString(ctx, pv); hasAnyMod = true
            case k("pop"): popover = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes); hasAnyMod = true
            case k("as"): actionSheet = decodeDialog(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes); hasAnyMod = true
            case k("red"): redacted = jsBool(ctx, pv); hasAnyMod = true
            case k("sen"): sensory = jsString(ctx, pv); hasAnyMod = true
            case k("bdg"): badge = jsString(ctx, pv); hasAnyMod = true
            case k("tnt"): tint = jsString(ctx, pv); hasAnyMod = true
            case k("ht"): hitTest = jsBool(ctx, pv); hasAnyMod = true
            case k("bm"): blend = jsString(ctx, pv); hasAnyMod = true
            case k("mk"): mask = jsString(ctx, pv); hasAnyMod = true
            case k("lp"): loop = jsString(ctx, pv); hasAnyMod = true
            case k("zm"): zoomId = jsString(ctx, pv); hasAnyMod = true
            case k("gs"): if let g = decodeGesture(ctx, pv) { gesture = g; hasAnyMod = true }
            // Kind-specific keys
            case k("dir"): dir = jsString(ctx, pv)
            case k("gap"): gap = jsDouble(ctx, pv)
            case k("align"): align = jsString(ctx, pv)
            case k("bleed"): bleed = jsBool(ctx, pv)
            case k("sec"): isSection = jsBool(ctx, pv)
            case k("disc"): disclosure = jsBool(ctx, pv)
            case k("hd"): sectionHeader = decodeText(ctx, pv)
            case k("ft"): sectionFooter = decodeText(ctx, pv)
            case k("fit"): fit = jsString(ctx, pv)
            case k("va"): valign = jsString(ctx, pv)
            case k("justify"): justify = jsString(ctx, pv)
            case k("k"): textKey = jsString(ctx, pv)
            case k("v"):
                if isChart { numVal = jsDouble(ctx, pv) }
                else { strVal = jsString(ctx, pv) }
            case k("s"): style = jsString(ctx, pv)
            case k("color"): color = jsString(ctx, pv)
            case k("ml"): maxLines = jsInt(ctx, pv)
            case k("sz"): size = jsDouble(ctx, pv)
            case k("wt"): weight = jsString(ctx, pv)
            case k("mono"): mono = jsBool(ctx, pv)
            case k("ff"): fontFamily = jsString(ctx, pv)
            case k("it"): italic = jsBool(ctx, pv)
            case k("tk"): tracking = jsDouble(ctx, pv)
            case k("ld"): leading = jsDouble(ctx, pv)
            case k("cs"): casing = jsString(ctx, pv)
            case k("ul"): underline = jsBool(ctx, pv)
            case k("st"): strikeOrSticky = jsBool(ctx, pv)
            case k("ct"): contentTransition = jsString(ctx, pv)
            case k("ms"):
                if isText { minScale = jsDouble(ctx, pv) }
                else { menuStyle = jsString(ctx, pv) }
            case k("sel"): selectable = jsBool(ctx, pv)
            case k("tm"): timer = jsDouble(ctx, pv)
            case k("ts"): timerStyle = jsString(ctx, pv)
            case k("gr"): gradient = jsString(ctx, pv)
            case k("mq"): marquee = jsBool(ctx, pv)
            case k("ac"): autoCorrect = jsBool(ctx, pv)
            case k("cap"): autoCap = jsString(ctx, pv)
            case k("kd"): keyboardDone = jsBool(ctx, pv)
            case k("vv"): variableValue = jsDouble(ctx, pv)
            case k("hsep"): hideSeparator = jsBool(ctx, pv)
            case k("spans"):
                if isText, JSValueIsArray(ctx, pv), let arr = JSValueToObject(ctx, pv, nil) {
                    let n = arrayLength(ctx, arr)
                    var sp: [MatchText] = []; sp.reserveCapacity(n)
                    for j in 0..<n {
                        if let el = JSObjectGetPropertyAtIndex(ctx, arr, UInt32(j), nil),
                           let mt = decodeText(ctx, el) { sp.append(mt) }
                    }
                    spans = sp
                }
            case k("label"): label = decodeText(ctx, pv)
            case k("i"): icon = jsString(ctx, pv)
            case k("ti"): trailingIcon = jsString(ctx, pv)
            case k("lit"): lit = jsBool(ctx, pv)
            case k("busy"): busy = jsBool(ctx, pv)
            case k("compact"): compact = jsBool(ctx, pv)
            case k("href"): href = jsString(ctx, pv)
            case k("shr"): share = decodeShareSpec(ctx, pv)
            case k("hm"): holdMs = jsDouble(ctx, pv)
            case k("hc"): holdColor = jsString(ctx, pv)
            case k("hl"): holdLabel = decodeText(ctx, pv)
            case k("items"):
                if isButton { btnItems = decodeButtonArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes) }
                else if isInput { choiceItems = decodeChoiceItems(ctx, pv) }
            case k("ph"): placeholder = decodeText(ctx, pv)
            case k("kind"): kindStr = jsString(ctx, pv)
            case k("live"): live = jsBool(ctx, pv)
            case k("foc"): focus = jsBool(ctx, pv)
            case k("min"): minVal = jsDouble(ctx, pv)
            case k("max"): maxVal = jsDouble(ctx, pv)
            case k("step"): stepVal = jsDouble(ctx, pv)
            case k("ps"): pickStyle = jsString(ctx, pv)
            case k("sl"): submitLabel = jsString(ctx, pv)
            case k("on"): toggleOn = jsBool(ctx, pv)
            case k("url"): url = jsString(ctx, pv)
            case k("ini"): initials = jsString(ctx, pv)
            case k("hue"): hue = jsInt(ctx, pv)
            case k("rat"): ratio = jsDouble(ctx, pv)
            case k("rot"): rot = jsDouble(ctx, pv)
            case k("cls"): colors = decodeStringArray(ctx, pv)
            case k("md"):
                if isText { markdown = jsBool(ctx, pv) }
                else { mode = jsString(ctx, pv) }
            case k("fx"): effect = jsString(ctx, pv)
            case k("ring"): ring = jsBool(ctx, pv)
            case k("dot"): dot = jsBool(ctx, pv)
            case k("blur"): imgBlur = jsInt(ctx, pv)
            case k("vec"): vec = jsString(ctx, pv)
            case k("cols"): cols = decodeIntArray(ctx, pv)
            case k("miw"): minItemW = jsDouble(ctx, pv)
            case k("snap"): snap = jsString(ctx, pv)
            case k("pk"): peek = jsDouble(ctx, pv)
            case k("iw"): itemWidth = jsString(ctx, pv)
            case k("ix"): index = jsInt(ctx, pv)
            case k("ia"): indexAction = jsString(ctx, pv)
            case k("anc"): anchor = jsString(ctx, pv)
            case k("sct"): scrollTo = jsString(ctx, pv)
            case k("da"): deleteAction = jsString(ctx, pv)
            case k("ma"): moveAction = jsString(ctx, pv)
            case k("pts"): points = decodeDoubleArray(ctx, pv)
            case k("ser"): series = decodeChartSeries(ctx, pv)
            case k("xl"): xLabels = decodeStringArray(ctx, pv)
            case k("yl"): yLabels = decodeStringArray(ctx, pv)
            case k("swp"): sweep = jsDouble(ctx, pv)
            case k("grid"): grid = jsInt(ctx, pv)
            case k("dom"): domain = decodeChartDomain(ctx, pv)
            case k("ax"): axis = jsString(ctx, pv)
            case k("area"): area = jsBool(ctx, pv)
            case k("sa"): selectAction = jsString(ctx, pv)
            case k("seg"): segments = decodeChartSegments(ctx, pv)
            case k("bnd"): bands = decodeChartBands(ctx, pv)
            case k("scl"): scrubLabels = decodeStringArray(ctx, pv)
            case k("ska"): scrubAction = jsString(ctx, pv)
            case k("slot"): slotName = jsString(ctx, pv)
            case k("cv"): program = jsString(ctx, pv)
            case k("state"): slotState = jsString(ctx, pv)
            case k("n"):
                if isText { textNum = decodeDoubleArray(ctx, pv) }
                else { numVal = jsDouble(ctx, pv) }
            case k("args"): textArgs = decodeTextArgs(ctx, pv)
            case k("d"): textFallback = jsString(ctx, pv)
            case k("box"): slotBox = decodeDoubleArray(ctx, pv)
            case k("p"): slotProps = decodeStringDict(ctx, pv)
            default: break
            }
        }

        let mods: MatchNodeModifiers? = hasAnyMod ? MatchNodeModifiers(
            tap: tapAction.map { MatchTap(action: $0, arg: tapArg ?? "") },
            flex: flex, opacity: opacity, rotate: rotate, scale: scale, clip: clip,
            z: z, layer: layer, aspect: aspect, maxW: maxW, backdropBlur: backdropBlur,
            pad: pad, padEdges: padEdges, padX: padX, padY: padY, w: w, h: h, minW: minW, minH: minH, maxH: maxH,
            fill: fill, offsetX: offsetX, offsetY: offsetY,
            surface: isImage ? nil : surface, bg: bg, radius: radius, radiusCorners: radiusCorners,
            border: border, borderWidth: borderWidth, dashed: dashed, shadow: shadow, blur: blur,
            hidden: hidden, disabled: disabled, a11yLabel: a11yLabel, a11yHint: a11yHint,
            a11yHeading: a11yHeading, a11yHidden: a11yHidden, transition: transition, anim: anim,
            matchId: matchId, on: on, contextMenu: contextMenu, swipeActions: swipeActions,
            priority: priority, fixedSize: fixedSize, ignoresSafeArea: ignoresSafeArea, place: place,
            scrollEffect: scrollEffect, popover: popover, actionSheet: actionSheet, redacted: redacted, sensory: sensory,
            badge: badge, tint: tint, hitTest: hitTest, blend: blend, mask: mask, loop: loop, zoomId: zoomId, gesture: gesture
        ) : nil

        let kind: MatchNode.Kind
        switch t {
        case "text":
            kind = .text(MatchText(
                key: textKey, literal: strVal, spans: spans, style: style, tone: tone, color: color,
                align: align, maxLines: maxLines, size: size, weight: weight, mono: mono,
                fontFamily: fontFamily, italic: italic, tracking: tracking, leading: leading,
                casing: casing, background: bg, radius: radius, underline: underline,
                strike: strikeOrSticky, contentTransition: contentTransition,
                minScale: minScale, selectable: selectable, markdown: markdown,
                timer: timer, timerStyle: timerStyle, gradient: gradient, marquee: marquee,
                num: textNum, args: textArgs, fallback: textFallback
            ))
        case "stack":
            kind = .stack(MatchStack(
                dir: dir, gap: gap, align: align, pad: pad, padX: padX, padY: padY,
                surface: surface, bg: bg, radius: radius, w: w, h: h, border: border,
                borderWidth: borderWidth, dashed: dashed, bleed: bleed, fill: fill,
                offsetX: offsetX, offsetY: offsetY, isSection: isSection, disclosure: disclosure,
                sectionHeader: sectionHeader, sectionFooter: sectionFooter, children: children
            ))
        case "row":
            kind = .row(MatchRow(
                gap: gap, fit: fit, valign: valign, justify: justify, pad: pad, padX: padX, padY: padY,
                surface: surface, bg: bg, radius: radius, border: border, borderWidth: borderWidth,
                w: w, h: h, fill: fill, offsetX: offsetX, offsetY: offsetY, children: children
            ))
        case "button":
            kind = .button(MatchButton(
                action: tapAction, arg: tapArg, label: label, icon: icon, trailingIcon: trailingIcon,
                style: style, lit: lit, off: disabled, busy: busy, fill: fill, surface: surface,
                tone: tone, bg: bg, color: color, border: border, radius: radius, w: w, h: h,
                pad: pad, padX: padX, padY: padY, items: btnItems, compact: compact, href: href,
                share: share, holdMs: holdMs, holdColor: holdColor, holdLabel: holdLabel, children: children,
                menuStyle: menuStyle
            ))
        case "image":
            kind = .image(MatchImage(
                url: url, icon: icon, sfSymbol: surface, initials: initials, hue: hue, fit: fit,
                fill: fill, ratio: ratio, w: w, h: h, size: size, radius: radius, rot: rot,
                color: color, colors: colors, mode: mode, effect: effect, variableValue: variableValue, ring: ring, dot: dot,
                blur: imgBlur, weight: weight, vec: vec
            ))
        case "list":
            kind = .list(MatchList(
                dir: dir, cols: cols, minItemW: minItemW, gap: gap, snap: snap, peek: peek,
                itemWidth: itemWidth, index: index, indexAction: indexAction, style: style,
                sticky: strikeOrSticky, hideSeparator: hideSeparator, effect: effect, anchor: anchor, scrollTo: scrollTo,
                deleteAction: deleteAction, moveAction: moveAction, children: children
            ))
        case "input":
            kind = .input(MatchInput(
                label: label, placeholder: placeholder, value: strVal, kind: kindStr,
                off: disabled, live: live, focus: focus, min: minVal, max: maxVal, step: stepVal,
                items: choiceItems, pickStyle: pickStyle, submitLabel: submitLabel,
                contentType: contentTransition, autoCorrect: autoCorrect, autoCap: autoCap, keyboardDone: keyboardDone,
                bg: bg, color: color, radius: radius.map { Int($0) }, size: size.map { Int($0) }
            ))
        case "toggle":
            kind = .toggle(MatchToggle(
                on: toggleOn ?? false,
                label: label ?? MatchText(literal: ""),
                off: disabled
            ))
        case "chart":
            kind = .chart(MatchChart(
                kind: kindStr, value: numVal, points: points, series: series,
                xLabels: xLabels, yLabels: yLabels, h: h, size: size, strokeWidth: borderWidth,
                sweep: sweep, color: color, bg: bg, grid: grid, dot: dot, domain: domain,
                axis: axis, area: area, selectAction: selectAction, children: children,
                segments: segments, bands: bands, scrubLabels: scrubLabels, scrubAction: scrubAction
            ))
        case "slot":
            kind = .slot(MatchSlot(
                name: slotName ?? "", label: label, state: slotState, form: tapArg,
                value: numVal, box: slotBox, props: slotProps
            ))
        case "canvas":
            kind = .canvas(MatchCanvas(program: program ?? "", children: children))
        default:
            kind = .unknown(t)
        }
        let node = MatchNode(kind: kind, id: id, tone: tone, modifiers: mods)
        nextNodes[ptr] = node
        return node
    }

    // MARK: - Screen Decoder

    static func decodeScreen(
        _ ctx: JSContextRef,
        _ val: JSValueRef,
        prevNodes: [UnsafeRawPointer: MatchNode],
        nextNodes: inout [UnsafeRawPointer: MatchNode],
        art: inout (JSValueRef, [String: MatchVector])?
    ) -> MatchScreen? {
        guard JSValueIsObject(ctx, val), let obj = JSValueToObject(ctx, val, nil) else { return nil }
        let names = JSObjectCopyPropertyNames(ctx, obj)
        defer { JSPropertyNameArrayRelease(names) }
        let count = JSPropertyNameArrayGetCount(names)

        let previousArt = art
        art = nil
        var v = 1; var lead: MatchNode?; var peek: [MatchNode] = []; var body: [MatchNode] = []
        var foot: [MatchNode] = []; var vecs: [String: MatchVector]?; var dialog: MatchDialog?
        var sheet: MatchSheet?; var bg: String?; var footFloat: Bool?; var anim: Bool?
        var bleed: Bool?; var scheme: String?; var tint: String?; var back: MatchNode?
        var fit: Bool?; var layout: String?; var head: [MatchNode] = []; var scrollYAction: String?
        var scrollStep: Double?; var barOver: Double?; var title: MatchText?; var titleMode: String?
        var backAction: String?; var toolbar: MatchToolbar?; var search: MatchSearch?; var refreshAction: String?
        var pages: [MatchPage]?; var tabs: [MatchTabItem]?; var tab: String?; var tabAction: String?

        for i in 0..<count {
            let keyRef = JSPropertyNameArrayGetNameAtIndex(names, i)!
            guard let pv = JSObjectGetProperty(ctx, obj, keyRef, nil) else { continue }
            let pk = packKey(keyRef)
            switch pk {
            case k("v"): v = jsInt(ctx, pv) ?? 1
            case k("lead"): lead = decodeNode(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("peek"): peek = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("body"): body = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("foot"): foot = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("vecs"):
                if let previousArt, previousArt.0 == pv {
                    vecs = previousArt.1
                } else {
                    vecs = decodeVectors(ctx, pv)
                }
                // Only the opt-in frozen table promises stable identity. Older
                // hand-written bundles may update the same vector object in place.
                if let vecs, let table = JSValueToObject(ctx, pv, nil),
                   let flag = JSObjectGetProperty(ctx, table, kStaticArt, nil),
                   JSValueIsBoolean(ctx, flag), JSValueToBoolean(ctx, flag) {
                    art = (pv, vecs)
                }
            case k("dialog"): dialog = decodeDialog(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("sheet"): sheet = decodeSheet(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("bg"): bg = jsString(ctx, pv)
            case k("anim"): anim = jsBool(ctx, pv)
            case k("bleed"): bleed = jsBool(ctx, pv)
            case k("scheme"): scheme = jsString(ctx, pv)
            case k("tint"): tint = jsString(ctx, pv)
            case k("back"): back = decodeNode(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("fit"): fit = jsBool(ctx, pv)
            case k("lay"): layout = jsString(ctx, pv)
            case k("head"): head = decodeNodeArray(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("sy"): scrollYAction = jsString(ctx, pv)
            case k("ss"): scrollStep = jsDouble(ctx, pv)
            case k("bo"): barOver = jsDouble(ctx, pv)
            case k("tt"): title = decodeText(ctx, pv)
            case k("tm"): titleMode = jsString(ctx, pv)
            case k("ba"): backAction = jsString(ctx, pv)
            case k("tb"): toolbar = decodeToolbar(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("sr"): search = decodeSearch(ctx, pv)
            case k("rf"): refreshAction = jsString(ctx, pv)
            case k("pg"): pages = decodePages(ctx, pv, prevNodes: prevNodes, nextNodes: &nextNodes)
            case k("tabs"): tabs = decodeTabs(ctx, pv)
            case k("tab"): tab = jsString(ctx, pv)
            case k("ta"): tabAction = jsString(ctx, pv)
            case 0:
                if jsStringFromKey(keyRef) == "footFloat" { footFloat = jsBool(ctx, pv) }
            default: break
            }
        }

        return MatchScreen(
            v: v, lead: lead, peek: peek, body: body, foot: foot, vecs: vecs, dialog: dialog,
            sheet: sheet, bg: bg, footFloat: footFloat, anim: anim, bleed: bleed, scheme: scheme,
            tint: tint, back: back, fit: fit, layout: layout, head: head, scrollYAction: scrollYAction,
            scrollStep: scrollStep, barOver: barOver, title: title, titleMode: titleMode, backAction: backAction,
            toolbar: toolbar, search: search, refreshAction: refreshAction, pages: pages, tabs: tabs,
            tab: tab, tabAction: tabAction
        )
    }
}

/// What goes wrong in the app's screens, on people's phones too: a bundle that threw, a screen that could not be read, a
/// command the app does not know. The hosts report here in every build; `MatchAppServices` sends it to the app's makers.
@MainActor
public enum MatchMonitor {
    /// `kind` is `screen`, `contract`, or a word of the app's own.
    public static var onProblem: ((_ kind: String, _ screen: String, _ message: String) -> Void)?
    /// The Match screen on show, by its id.
    public static var screen = ""

    public static func report(_ kind: String, _ message: String, screen: String? = nil) {
        onProblem?(kind, screen ?? Self.screen, message)
    }
}
