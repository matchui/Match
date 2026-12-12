import Foundation

// Prepare the independent JS session while the window system initializes. No UI work
// runs on this queue. The main thread takes sole ownership after the group completes.
final class Preparation: @unchecked Sendable {
    let list: Bool
    let rows: Int
    private let group = DispatchGroup()
    private var session: MatchJSXRuntime?

    init() {
        let args = CommandLine.arguments
        list = args[args.firstIndex(of: "--scenario")! + 1] == "list"
        rows = Int(args[args.firstIndex(of: "--rows")! + 1])!
        DispatchQueue.global(qos: .userInitiated).async(group: group) { [self] in
            let executable = URL(fileURLWithPath: args[0]).resolvingSymlinksInPath()
            let url = executable.deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Resources/dashboard.js")
            let script = try! String(contentsOf: url, encoding: .utf8)
            let runtime = try! MatchJSXRuntime(script: script, expectedId: "dashboard", initialUpdate: false)
            runtime.update(factsJson: "{\"rows\":\(rows),\"list\":\(list)}")
            precondition(!runtime.hasFaulted)
            session = runtime
        }
    }

    @MainActor func take() -> MatchJSXRuntime {
        group.wait()
        defer { session = nil }
        return session!
    }
}
