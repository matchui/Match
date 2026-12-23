import Foundation

// Sending the records of collections that say where they go (`send`, docs/DATA.md). What is due,
// when, and what an answer changes is worked out once, in the shared store; this makes the
// requests. It needs no screen and no bundle: what waits is on disk. The Swift twin of MatchOutbox.kt.

/// One request the store wants made.
public struct MatchSendRequest: Sendable {
    public let method: String
    /// The path on the app's own server, already encoded.
    public let path: String
    /// Whether it is sent as the signed-in account.
    public let auth: Bool
    /// The JSON body.
    public let body: Data
}

public actor MatchOutbox {
    public static let shared = MatchOutbox()

    /// Makes a request: its HTTP status (0 when the server was not reached) and the answer's body.
    /// It must end within 50 seconds; a minute after it was handed out a request counts as lost.
    public typealias Transport = @Sendable (MatchSendRequest) async -> (status: Int, answer: Data?)

    /// What may be sent about this moment (`$fact.<name>`). Leave a fact out when it is not known, or
    /// when the person has not agreed to its being sent.
    public typealias Facts = @MainActor @Sendable () -> [String: Any]

    private var transport: Transport?
    private var facts: Facts?
    private var running = false
    /// Asked for while running: run once more.
    private var again = false
    private var kicked = false
    private var wake: Task<Void, Never>?
    private var observer: NSObjectProtocol?

    /// Looks for what is due and sends it. Call it when the app opens and when signal comes back
    /// (`kick`: what failed is tried now, not after its delay), and on anything else that keeps the
    /// app awake in the background, such as a position: a sleeping app's timers do not run.
    public nonisolated func pump(kick: Bool = false) { Task { await run(kick: kick) } }

    func start(facts: @escaping Facts, transport: @escaping Transport) {
        self.facts = facts
        self.transport = transport
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: MatchData.changedNotification, object: nil, queue: nil) { [weak self] note in
            guard let name = note.userInfo?["collection"] as? String, MatchData.shared.collections[name]?.sends == true else { return }
            self?.pump()
        }
    }

    private static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    private func run(kick: Bool) async {
        guard let transport, let facts else { return }
        if running { again = true; kicked = kicked || kick; return }
        running = true
        defer { running = false }
        var kick = kick
        while true {
            again = false
            let moment = await MainActor.run { Held(json: facts()) }
            let due: (sends: [[String: Any]], next: Int64?)
            do {
                due = try MatchData.shared.due(facts: moment.json, now: Self.now, kick: kick)
            } catch {
                NSLog("[MatchOutbox] %@", error.localizedDescription)
                sleep(until: Self.now + 60_000)
                return
            }
            await withTaskGroup(of: Void.self) { group in
                for send in due.sends { Self.make(send, transport, in: &group) }
            }
            if due.sends.isEmpty, !again {
                sleep(until: due.next)
                return
            }
            kick = kicked
            kicked = false
        }
    }

    private static func make(_ send: [String: Any], _ transport: @escaping Transport, in group: inout TaskGroup<Void>) {
        guard let body = try? JSONSerialization.data(withJSONObject: send["body"] ?? [:]) else { return }
        let request = MatchSendRequest(method: send["method"] as? String ?? "POST", path: send["path"] as? String ?? "",
                                       auth: send["auth"] as? Bool ?? true, body: body)
        let held = Held(json: send)
        group.addTask {
            let (status, answer) = await transport(request)
            do {
                try MatchData.shared.sent(held.json, status: status, answer: answer.flatMap { try? JSONSerialization.jsonObject(with: $0) }, now: now)
            } catch {
                NSLog("[MatchOutbox] the answer was not kept: %@", error.localizedDescription)
            }
        }
    }

    private struct Held: @unchecked Sendable { let json: [String: Any] }

    private func sleep(until at: Int64?) {
        wake?.cancel()
        wake = nil
        guard let at else { return }
        let ms = max(1000, at - Self.now)
        wake = Task { [weak self] in
            guard (try? await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000)) != nil else { return }
            self?.pump()
        }
    }
}

#if canImport(UIKit)
public extension MatchOutbox {
    /// Starts sending, and adds the `data.send` verb that bundles with their own collections need: call
    /// it once the store is open and before bundles are looked for. `account` is who is signed in (nil:
    /// nobody); it is asked on any thread, at every write of a record that is sent.
    @MainActor
    static func install(account: @escaping @Sendable () -> String?, facts: @escaping Facts, transport: @escaping Transport) {
        MatchData.shared.sendAs(account)
        MUVerbs.register("data.send") { _ in shared.pump(kick: true) }
        Task {
            await shared.start(facts: facts, transport: transport)
            shared.pump(kick: true)
        }
    }
}
#endif
