import Foundation

// Match Data: the app's stored data behind one interface, the same on iOS and Android.
//
// A collection is a set of JSON records with an id. Most live in files that the shared store
// (the Rust `match-data` crate, reached through `engine`) reads, writes, validates and migrates,
// so those rules are written once. A `native` collection keeps its rows in the platform (the
// preferences, a database the OS owns): a small driver hands the rows over, and the same store
// runs the query, so a query means the same thing whatever holds the rows.
//
// A bundle names what it shows (`data: {saved: {from: "trails", where: {isSaved: true}}}`); the
// runtime hands it the rows as config `data` and again whenever a collection changes. Writes and
// one-off reads from a bundle are the `data.*` verbs (MUDataVerbs).

public struct MatchDataError: Error, LocalizedError {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// The rows of a `native` collection. Call `MatchData.shared.touch(collection)` when they change
/// by any other way than `put` / `delete` here.
public protocol MatchDataDriver: AnyObject {
    /// Every record, each with its `id`.
    func rows() -> [[String: Any]]
    /// Replaces record `id` with `doc`.
    func put(id: String, doc: [String: Any]) throws
    /// Merges `fields` into record `id` (an `NSNull` field is removed). The default reads the
    /// record, merges and `put`s it; a driver that can write single fields does only that.
    func patch(id: String, fields: [String: Any]) throws
    func delete(id: String) throws
}

public extension MatchDataDriver {
    func patch(id: String, fields: [String: Any]) throws {
        var doc = rows().first { ($0["id"] as? String) == id } ?? [:]
        for (k, v) in fields { doc[k] = v is NSNull ? nil : v }
        doc["id"] = id
        try put(id: id, doc: doc)
    }
}

public final class MatchData: @unchecked Sendable {
    public static let shared = MatchData()

    /// Posted on the main queue after a collection changed; `userInfo["collection"]` names it.
    public static let changedNotification = Notification.Name("MatchData.changed")

    public struct Collection {
        public let name: String
        public let version: Int
        /// `docs`, `log` or `native`.
        public let kind: String
        /// What a bundle may do with it: `none`, `read` or `write`. The app's own code is not limited.
        public let access: String
        /// Whether its records are sent to the server (`MatchOutbox`).
        public let sends: Bool
    }

    private let lock = NSRecursiveLock()
    private var engine: ((String) -> String)?
    private var held: [String: Collection] = [:]
    private var drivers: [String: MatchDataDriver] = [:]
    private var rev = 0
    private var account: (() -> String?)?

    /// Changes on every write to any collection: a cheap "is what I showed still current".
    public var revision: Int { lock.withLock { rev } }

    /// The collections this app holds; empty until `open`.
    public var collections: [String: Collection] { lock.withLock { held } }

    /// Collection name to version, as bundles see it (`host.data`).
    public var versions: [String: Int] { lock.withLock { held.mapValues(\.version) } }

    /// Opens the store. `engine` runs one request of the shared store (JSON in, JSON out);
    /// `roots` are the directories its collections live under (`documents`, `support`, `cache`);
    /// `schemaJSON` is the app's data schema.
    public func open(roots: [String: String], schemaJSON: String, engine: @escaping (String) -> String) throws {
        guard let schema = (try? JSONSerialization.jsonObject(with: Data(schemaJSON.utf8))) as? [String: Any] else {
            throw MatchDataError("the data schema is not JSON")
        }
        try lock.withLock {
            self.engine = engine
            let res = try call(["op": "open", "roots": roots, "schema": schema])
            hold(res)
            // What bundles declared in earlier runs is open again; one this app cannot use says why.
            for (name, why) in (res["skipped"] as? [String: Any]) ?? [:] { NSLog("[MatchData] %@ not opened: %@", name, "\(why)") }
        }
    }

    /// Opens the collections a bundle brings along (its `collections`), all of them or none.
    /// `stamp` is the bundle's build: an older build than the one that declared them changes nothing.
    public func declare(bundle: String, stamp: Int64, collections: [[String: Any]]) throws {
        guard !collections.isEmpty else { return }
        try lock.withLock {
            hold(try call(["op": "declare", "bundle": bundle, "stamp": stamp, "collections": collections]))
        }
    }

    private func hold(_ res: [String: Any]) {
        var next: [String: Collection] = [:]
        for (name, raw) in (res["collections"] as? [String: Any]) ?? [:] {
            guard let c = raw as? [String: Any] else { continue }
            next[name] = Collection(name: name, version: (c["version"] as? NSNumber)?.intValue ?? 1,
                                    kind: c["kind"] as? String ?? "docs", access: c["access"] as? String ?? "read",
                                    sends: c["sends"] as? Bool ?? false)
        }
        held = next
        rev &+= 1
    }

    /// The driver holding the rows of the `native` collection `collection`.
    public func register(driver: MatchDataDriver, for collection: String) {
        lock.withLock { drivers[collection] = driver; rev &+= 1 }
    }

    // MARK: reads

    /// Record `id` of `collection`; nil when there is none.
    public func get(_ collection: String, _ id: String) throws -> [String: Any]? {
        try query(["from": collection, "id": id]) as? [String: Any]
    }

    /// The rows of `q` (`{from, where, order, limit, offset, select}`), or one record (or nil) when
    /// `q` has an `id`.
    public func query(_ q: [String: Any]) throws -> Any? {
        guard let name = q["from"] as? String else { throw MatchDataError("a query names its collection (from)") }
        var body = q
        body["from"] = nil
        return try lock.withLock {
            let c = try collection(name)
            let res: [String: Any]
            if c.kind == "native" {
                guard let driver = drivers[name] else { throw MatchDataError("no driver for \(name)") }
                res = try call(["op": "eval", "rows": driver.rows(), "q": body])
            } else {
                res = try call(["op": "query", "c": name, "q": body])
            }
            if body["id"] != nil {
                let doc = res["doc"]
                return doc is NSNull ? nil : doc
            }
            return res["rows"] ?? []
        }
    }

    /// `query` decoded into the app's own type.
    public func rows<T: Decodable>(_ type: T.Type, _ q: [String: Any]) throws -> [T] {
        guard let rows = try query(q) else { return [] }
        return try JSONDecoder().decode([T].self, from: JSONSerialization.data(withJSONObject: rows))
    }

    // MARK: writes

    /// Stores `doc` as record `id`, replacing it.
    public func put(_ collection: String, _ id: String, _ doc: [String: Any]) throws {
        try write(collection) { c in
            if c.kind == "native" {
                try self.driver(collection).put(id: id, doc: doc)
            } else {
                _ = try self.call(self.signed(c, ["op": "put", "c": collection, "id": id, "doc": doc]))
            }
        }
    }

    /// Merges `fields` into record `id` (an `NSNull` field is removed); creates it when missing.
    public func patch(_ collection: String, _ id: String, _ fields: [String: Any]) throws {
        try write(collection) { c in
            if c.kind == "native" {
                try self.driver(collection).patch(id: id, fields: fields)
            } else {
                _ = try self.call(self.signed(c, ["op": "patch", "c": collection, "id": id, "doc": fields]))
            }
        }
    }

    public func delete(_ collection: String, _ id: String) throws {
        try write(collection) { c in
            if c.kind == "native" {
                try self.driver(collection).delete(id: id)
            } else {
                _ = try self.call(["op": "delete", "c": collection, "id": id])
            }
        }
    }

    /// Many records at once (a sync): `puts` replace their records (each has its `id`), `deletes`
    /// are ids. One change, one redraw; an invalid record writes nothing. `docs` collections only.
    public func apply(_ collection: String, puts: [[String: Any]], deletes: [String]) throws {
        do {
            try write(collection) { c in
                _ = try self.call(self.signed(c, ["op": "apply", "c": collection, "put": puts, "delete": deletes]))
            }
        } catch {
            touch(collection) // a disk error part way keeps what was written; show it
            throw error
        }
    }

    /// A `native` collection's rows changed outside this store (the platform wrote them).
    public func touch(_ collection: String) {
        lock.withLock {
            if held[collection]?.kind == "docs" {
                do { _ = try call(["op": "touch", "c": collection]) }
                catch { NSLog("[MatchData] touch failed: %@", error.localizedDescription) }
            }
            rev &+= 1
        }
        announce(collection)
    }

    // MARK: sending (MatchOutbox)

    /// Who is signed in (`MatchOutbox.install`): a record that is sent belongs to the account that wrote it.
    func sendAs(_ account: @escaping () -> String?) { lock.withLock { self.account = account } }

    private func signed(_ c: Collection, _ body: [String: Any]) -> [String: Any] {
        guard c.sends else { return body }
        return body.merging(["account": account?() ?? NSNull()]) { a, _ in a }
    }

    /// The requests to make now, and when to ask again. `facts` are those of this moment.
    func due(facts: [String: Any], now: Int64, kick: Bool) throws -> (sends: [[String: Any]], next: Int64?) {
        let res = try lock.withLock {
            _ = try call(["op": "context", "account": account?() ?? NSNull(), "facts": facts])
            return try call(["op": "due", "now": now, "kick": kick])
        }
        for why in (res["failed"] as? [Any]) ?? [] { NSLog("[MatchData] not sent: %@", "\(why)") }
        for name in (res["changed"] as? [String]) ?? [] { changed(name) }
        return ((res["sends"] as? [[String: Any]]) ?? [], (res["next"] as? NSNumber)?.int64Value)
    }

    /// How the request `send` ended: its status (0: the server was not reached) and its JSON answer.
    func sent(_ send: [String: Any], status: Int, answer: Any?, now: Int64) throws {
        let name = send["c"] as? String ?? ""
        _ = try lock.withLock {
            try call(["op": "sent", "c": name, "id": send["id"] ?? "", "gen": send["gen"] ?? 0,
                      "now": now, "status": status, "answer": answer ?? NSNull()])
        }
        changed(name)
    }

    private func changed(_ name: String) {
        lock.withLock { rev &+= 1 }
        announce(name)
    }

    // MARK: bundles

    /// The `data` config for a bundle's bindings: each name with its rows (or its record, for a
    /// binding with an `id`). A binding on a collection this app lacks, or may not read, is left
    /// out, so the bundle sees it as not ready and draws its fallback.
    public func bindingsJSON(_ bindings: [String: [String: Any]], subject: [String: String]) -> String {
        let encoder = JSONEncoder()
        let parts = bindings.keys.sorted().compactMap { name -> String? in
            guard var q = bindings[name], let from = q.removeValue(forKey: "from") as? String,
                  let c = collections[from], c.access != "none" else { return nil }
            q = Self.substitute(q, subject: subject)
            do {
                let key = String(decoding: try encoder.encode(name), as: UTF8.self)
                if c.kind == "docs", q["id"] == nil {
                    let raw = try lock.withLock { try request(["op": "binding", "c": from, "q": q]) }
                    if raw.first == "[" { return key + ":" + raw }
                    // Quarantined records must still be reported.
                    let result = try decode(raw)
                    return key + ":" + String(decoding: try JSONSerialization.data(withJSONObject: result["rows"] ?? []), as: UTF8.self)
                }
                q["from"] = from
                let value = try query(q) ?? NSNull()
                let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])
                return key + ":" + String(decoding: data, as: UTF8.self)
            } catch {
                NSLog("[MatchData] binding %@ on %@ failed: %@", name, from, error.localizedDescription)
                return nil
            }
        }
        return "{" + parts.joined(separator: ",") + "}"
    }

    /// Replaces every `$subject.<field>` string by the subject's field (a missing one by "").
    static func substitute(_ value: [String: Any], subject: [String: String]) -> [String: Any] {
        func walk(_ v: Any) -> Any {
            if let s = v as? String, s.hasPrefix("$subject.") { return subject[String(s.dropFirst(9))] ?? "" }
            if let d = v as? [String: Any] { return d.mapValues(walk) }
            if let a = v as? [Any] { return a.map(walk) }
            return v
        }
        return value.mapValues(walk)
    }

    // MARK: private

    private func collection(_ name: String) throws -> Collection {
        guard let c = held[name] else { throw MatchDataError("unknown collection \(name)") }
        return c
    }

    private func driver(_ name: String) throws -> MatchDataDriver {
        guard let d = drivers[name] else { throw MatchDataError("no driver for \(name)") }
        return d
    }

    private func write(_ name: String, _ body: (Collection) throws -> Void) throws {
        try lock.withLock {
            try body(try collection(name))
            rev &+= 1
        }
        announce(name)
    }

    private func announce(_ collection: String) {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: Self.changedNotification, object: nil, userInfo: ["collection": collection])
        }
    }

    /// One request to the shared store; throws its error.
    private func call(_ body: [String: Any]) throws -> [String: Any] {
        try decode(request(body))
    }

    private func request(_ request: [String: Any]) throws -> String {
        guard let engine else { throw MatchDataError("Match Data is not open") }
        guard JSONSerialization.isValidJSONObject(request),
              let body = try? JSONSerialization.data(withJSONObject: request) else {
            throw MatchDataError("the request is not JSON")
        }
        return engine(String(decoding: body, as: UTF8.self))
    }

    private func decode(_ answer: String) throws -> [String: Any] {
        guard let res = (try? JSONSerialization.jsonObject(with: Data(answer.utf8))) as? [String: Any] else {
            throw MatchDataError("the store gave no answer")
        }
        guard (res["ok"] as? Bool) == true else { throw MatchDataError(res["error"] as? String ?? "the store refused") }
        if let bad = res["quarantined"] as? [String], !bad.isEmpty {
            NSLog("[MatchData] unreadable records set aside: %@", bad.joined(separator: ", "))
        }
        return res
    }
}

/// A `native` collection of one record (`app`) whose fields are preferences in `UserDefaults`,
/// each under the key this platform has always used. Nothing moves: the app's own code keeps
/// reading the same keys, and a bundle reads and writes the same values by field name.
///
/// `fields` come from the app's data schema (`prefs`): `{field: {type, ios, default?, values?}}`,
/// where `ios` is the key, `type` is `bool` | `number` | `string`, and `values` maps the field's
/// value to what this platform stores (`{"c": "celsius"}`).
public final class MatchPrefsDriver: MatchDataDriver {
    public static let recordId = "app"

    struct Field {
        let name: String
        let key: String
        let type: String
        let fallback: Any?
        /// Field value to stored value.
        let stored: [String: String]
    }

    private let defaults: UserDefaults
    private let collection: String
    private let fields: [Field]
    private var last: String
    private var observer: NSObjectProtocol?

    public init(collection: String, fields spec: [String: Any], defaults: UserDefaults = .standard) {
        self.collection = collection
        self.defaults = defaults
        self.fields = spec.compactMap { name, raw in
            guard let f = raw as? [String: Any], let key = f["ios"] as? String else { return nil }
            let values = (f["values"] as? [String: Any])?["ios"] as? [String: String] ?? [:]
            return Field(name: name, key: key, type: f["type"] as? String ?? "string", fallback: f["default"], stored: values)
        }.sorted { $0.name < $1.name }
        self.last = ""
        self.last = Self.fingerprint(rows())
        // The app writes these keys itself too (a toggle elsewhere, a restore): say so when they move.
        observer = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: .main) { [weak self] _ in
            guard let self else { return }
            let now = Self.fingerprint(self.rows())
            if now != self.last {
                self.last = now
                MatchData.shared.touch(self.collection)
            }
        }
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    /// Registers a driver for every collection of the schema whose rows are preferences (it has
    /// `prefs`). Call once the store is open.
    public static func registerAll(schemaJSON: String, defaults: UserDefaults = .standard) {
        let schema = (try? JSONSerialization.jsonObject(with: Data(schemaJSON.utf8))) as? [String: Any]
        for c in (schema?["collections"] as? [[String: Any]]) ?? [] {
            guard let name = c["name"] as? String, let prefs = c["prefs"] as? [String: Any] else { continue }
            MatchData.shared.register(driver: MatchPrefsDriver(collection: name, fields: prefs, defaults: defaults), for: name)
        }
    }

    private static func fingerprint(_ rows: [[String: Any]]) -> String {
        (try? JSONSerialization.data(withJSONObject: rows, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    public func rows() -> [[String: Any]] {
        var doc: [String: Any] = ["id": Self.recordId]
        for f in fields {
            guard let raw = defaults.object(forKey: f.key) ?? f.fallback else { continue }
            switch f.type {
            case "bool": if let b = raw as? Bool { doc[f.name] = b }
            case "number": if let n = raw as? NSNumber { doc[f.name] = n }
            default:
                guard let s = raw as? String else { continue }
                doc[f.name] = f.stored.first { $0.value == s }?.key ?? s
            }
        }
        return [doc]
    }

    /// Only the fields named are written: a preference nobody set stays unset, so it keeps
    /// following the app's default instead of freezing at today's.
    public func patch(id: String, fields: [String: Any]) throws { try put(id: id, doc: fields) }

    /// Writes the fields `doc` names. One it leaves out (or gives as null) keeps what is stored:
    /// the record is the whole set of preferences, and a caller that knows only some of them must
    /// not reset the rest.
    public func put(id: String, doc: [String: Any]) throws {
        guard id == Self.recordId else { throw MatchDataError("\(collection) has one record, \(Self.recordId)") }
        // Check every field before writing any: a refused write changes nothing.
        var writes: [(String, Any)] = []
        for f in fields {
            guard let v = doc[f.name], !(v is NSNull) else { continue }
            switch f.type {
            case "bool":
                guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { throw MatchDataError("\(f.name) is a bool") }
                writes.append((f.key, n.boolValue))
            case "number":
                guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { throw MatchDataError("\(f.name) is a number") }
                writes.append((f.key, n))
            default:
                guard let s = v as? String else { throw MatchDataError("\(f.name) is a string") }
                if !f.stored.isEmpty, f.stored[s] == nil { throw MatchDataError("\(f.name) is one of \(f.stored.keys.sorted().joined(separator: ", "))") }
                writes.append((f.key, f.stored[s] ?? s))
            }
        }
        let known = Set(fields.map(\.name)).union(["id", "_v"])
        if let stray = doc.keys.first(where: { !known.contains($0) }) { throw MatchDataError("\(collection) has no field \(stray)") }
        for (key, value) in writes { defaults.set(value, forKey: key) }
        last = Self.fingerprint(rows())
    }

    public func delete(id: String) throws {
        throw MatchDataError("\(collection) cannot be deleted")
    }
}

#if canImport(UIKit)
/// The `data.*` verbs: what a bundle may do with the store beyond its bindings. Each answers its
/// `request()`. A collection's `access` is enforced here (the app's own code is not limited).
@MainActor
public enum MUDataVerbs {
    /// Adds the verbs (once the store is open), so bundles see them in `host.caps`.
    public static func install() {
        MUVerbs.registerRequest("data.query") { call in
            guard let q = json(call.str("q")), let from = q["from"] as? String else { throw MatchDataError("data.query takes q") }
            try allow(from, write: false)
            let subject = call.subject.map(\.wire) ?? [:]
            return try MatchData.shared.query(MatchData.substitute(q, subject: subject)) ?? NSNull()
        }
        MUVerbs.registerRequest("data.put") { call in
            guard let doc = json(call.str("doc")) else { throw MatchDataError("data.put takes doc") }
            try allow(call.str("col"), write: true)
            try MatchData.shared.put(call.str("col"), call.str("id"), doc)
            return true
        }
        MUVerbs.registerRequest("data.patch") { call in
            guard let doc = json(call.str("doc")) else { throw MatchDataError("data.patch takes doc") }
            try allow(call.str("col"), write: true)
            try MatchData.shared.patch(call.str("col"), call.str("id"), doc)
            return true
        }
        MUVerbs.registerRequest("data.delete") { call in
            try allow(call.str("col"), write: true)
            try MatchData.shared.delete(call.str("col"), call.str("id"))
            return true
        }
    }

    private static func json(_ s: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any]
    }

    private static func allow(_ collection: String, write: Bool) throws {
        guard let c = MatchData.shared.collections[collection] else { throw MatchDataError("unknown collection \(collection)") }
        if c.access == "write" || (!write && c.access == "read") { return }
        throw MatchDataError("\(collection) is not open to bundles for \(write ? "writing" : "reading")")
    }
}
#endif
