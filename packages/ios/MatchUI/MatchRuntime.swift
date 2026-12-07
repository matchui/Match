import Foundation
import JavaScriptCore

/// Minimal JavaScriptCore runner for any compiled Match JSX bundle (`globalThis.__MATCH_BUNDLE__`).
public final class MatchJSXRuntime {
    private let ctx: JSContext
    private let session: JSValue

    public init(script: String) throws {
        guard let vm = JSVirtualMachine(), let ctx = JSContext(virtualMachine: vm) else {
            throw NSError(domain: "MatchKit", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create JSContext"])
        }
        self.ctx = ctx
        var jsErr: String?
        ctx.exceptionHandler = { _, ex in jsErr = ex?.toString() }
        ctx.evaluateScript(script)
        if let jsErr {
            throw NSError(domain: "MatchKit", code: 2, userInfo: [NSLocalizedDescriptionKey: jsErr])
        }
        guard let bundle = ctx.objectForKeyedSubscript("__MATCH_BUNDLE__"), !bundle.isUndefined,
              let sess = bundle.invokeMethod("createSession", withArguments: []), !sess.isUndefined else {
            throw NSError(domain: "MatchKit", code: 3, userInfo: [NSLocalizedDescriptionKey: "Missing __MATCH_BUNDLE__.createSession"])
        }
        self.session = sess
        _ = session.invokeMethod("update", withArguments: ["{}"])
    }

    public func update(factsJson: String) {
        _ = session.invokeMethod("update", withArguments: [factsJson])
    }

    @discardableResult
    public func tap(action: String, arg: String = "") -> Bool {
        session.invokeMethod("tap", withArguments: [action, arg])?.toBool() ?? false
    }

    public func screen(part: String = "") -> MatchScreen? {
        guard let json = session.invokeMethod("screenJson", withArguments: [part])?.toString(),
              let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(MatchScreen.self, from: data)
    }

    public func drainCommandsJson() -> String {
        let out = session.invokeMethod("commandsJson", withArguments: [])?.toString() ?? "[]"
        _ = session.invokeMethod("clearCommands", withArguments: [])
        return out
    }
}
