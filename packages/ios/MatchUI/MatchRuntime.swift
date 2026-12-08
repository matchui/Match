import Foundation
import JavaScriptCore

/// Minimal JavaScriptCore runner for any compiled Match JSX bundle (`globalThis.__MATCH_BUNDLE__`).
public final class MatchJSXRuntime {
    private let ctx: JSContext
    private let session: JSValue
    public var onRuntimeError: ((String) -> Void)?
    public private(set) var lastJsError: String?
    public private(set) var lastDecodeError: String?

    public init(script: String) throws {
        guard let vm = JSVirtualMachine(), let ctx = JSContext(virtualMachine: vm) else {
            throw NSError(domain: "MatchKit", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create JSContext"])
        }
        self.ctx = ctx
        var bootErr: String?
        ctx.exceptionHandler = { _, ex in bootErr = Self.formatException(ex) }
        ctx.evaluateScript(script)
        if let bootErr {
            throw NSError(domain: "MatchKit", code: 2, userInfo: [NSLocalizedDescriptionKey: bootErr])
        }
        guard let bundle = ctx.objectForKeyedSubscript("__MATCH_BUNDLE__"), !bundle.isUndefined,
              let sess = bundle.invokeMethod("createSession", withArguments: []), !sess.isUndefined else {
            throw NSError(domain: "MatchKit", code: 3, userInfo: [NSLocalizedDescriptionKey: "Missing __MATCH_BUNDLE__.createSession"])
        }
        self.session = sess
        ctx.exceptionHandler = { [weak self] _, ex in
            let msg = Self.formatException(ex)
            self?.lastJsError = msg
            NSLog("[MatchJS] %@", msg)
            self?.onRuntimeError?(msg)
        }
        _ = session.invokeMethod("update", withArguments: ["{}"])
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
        _ = session.invokeMethod("update", withArguments: [factsJson])
    }

    @discardableResult
    public func setConfig(key: String, json: String) -> Bool {
        session.invokeMethod("setConfig", withArguments: [key, json])?.toBool() ?? false
    }

    @discardableResult
    public func event(json: String) -> Bool {
        let ok = session.invokeMethod("event", withArguments: [json])?.toBool() ?? false
        // W6: Drain JSC Promise microtasks so `request().then(setState)` updates immediately.
        _ = ctx.evaluateScript("void 0")
        return ok
    }

    @discardableResult
    public func advance(ms: Double) -> Bool {
        let ok = session.invokeMethod("advance", withArguments: [ms])?.toBool() ?? false
        _ = ctx.evaluateScript("void 0")
        return ok
    }

    public func nextTimerMs() -> Double {
        session.invokeMethod("nextTimerMs", withArguments: [])?.toDouble() ?? -1
    }

    @discardableResult
    public func tap(action: String, arg: String = "") -> Bool {
        let ok = session.invokeMethod("tap", withArguments: [action, arg])?.toBool() ?? false
        _ = ctx.evaluateScript("void 0")
        return ok
    }

    public func screen(part: String = "") -> MatchScreen? {
        guard let json = session.invokeMethod("screenJson", withArguments: [part])?.toString(),
              let data = json.data(using: .utf8) else {
            let msg = "Empty screenJson"
            lastDecodeError = msg
            onRuntimeError?(msg)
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
        let out = session.invokeMethod("commandsJson", withArguments: [])?.toString() ?? "[]"
        _ = session.invokeMethod("clearCommands", withArguments: [])
        return out
    }

    public func stateJson() -> String? {
        session.invokeMethod("stateJson", withArguments: [])?.toString()
    }

    @discardableResult
    public func restore(stateJson: String) -> Bool {
        session.invokeMethod("restore", withArguments: [stateJson])?.toBool() ?? false
    }
}
