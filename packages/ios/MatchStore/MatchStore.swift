import MatchUIKit
import StoreKit
import UIKit

// In-app purchases on the App Store (StoreKit 2) behind the store.* verbs (docs/PURCHASES.md). A target of its own, so
// an app that sells nothing does not link StoreKit. The counterpart of MatchStore.kt.

/// What a person has of one product.
public struct MatchEntitlement: Codable, Equatable, Sendable {
    public var id: String
    public var kind: String
    public var active: Bool
    /// When access ends unless it renews, ms since 1970; nil: no end.
    public var expires: Double?
    public var renews: Bool?
    /// "server": the purchase server said so; "device": the phone's store alone.
    public var verified: String

    var json: [String: Any] {
        ["id": id, "kind": kind, "active": active, "expires": expires as Any? ?? NSNull(), "renews": renews as Any? ?? NSNull(), "verified": verified]
    }
}

public struct MatchStoreError: LocalizedError {
    public let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

@MainActor
public final class MatchStore {
    public static let shared = MatchStore()

    /// Called whenever what the person has changes: at launch, after a purchase, a renewal, a refund.
    public var onChange: ([MatchEntitlement]) -> Void = { _ in }
    /// A consumable was paid for: give it, keep the transaction id, then return; it is finished after. May come at launch
    /// for a purchase the last run did not finish, so giving the same transaction twice must do nothing.
    public var onConsumable: (_ id: String, _ quantity: Int, _ transaction: String) -> Void = { _, _, _ in }

    public private(set) var entitlements: [MatchEntitlement] = []

    private var server: URL?
    private var account: UUID?
    private var products: [String: Product] = [:]
    private var updates: Task<Void, Never>?
    private static let kept = "match.store.known"
    private static let grace: Double = 3 * 86_400_000

    /// Whether any of `ids` (none: anything at all) is the person's now. Right from launch: the last answer is kept.
    public func has(_ ids: String...) -> Bool {
        let now = Date().timeIntervalSince1970 * 1000
        return entitlements.contains { (ids.isEmpty || ids.contains($0.id)) && $0.active && ($0.expires.map { $0 + Self.grace > now } ?? true) }
    }

    /// Once, at launch. `server`: the app's purchase server (AppDev's `https://…/iap/v1/<key>`); without one the phone's
    /// own check of Apple's signature is taken. `account`: a random UUID of the person's own account in your app, the same
    /// on every phone they use, so a purchase on an Android phone counts here too.
    public func install(server: URL? = nil, account: UUID? = nil) {
        guard updates == nil else { return }
        self.server = server
        self.account = account
        if let data = UserDefaults.standard.data(forKey: Self.kept), let last = try? JSONDecoder().decode([MatchEntitlement].self, from: data) { entitlements = last }
        // renewals, refunds, purchases approved by a parent or made in the App Store, for as long as the app runs
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                if case .verified(let t) = result { await self.settle(t, result.jwsRepresentation) }
            }
        }
        MUVerbs.registerRequest("store.products") { [unowned self] call in
            try await self.list(call.str("ids").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) })
        }
        MUVerbs.registerRequest("store.buy") { [unowned self] call in
            let status = try await self.buy(call.str("id"), from: call.presentingController)
            return ["status": status, "entitlements": self.entitlements.map(\.json)] as [String: Any]
        }
        MUVerbs.registerRequest("store.entitlements") { [unowned self] _ in await self.refresh().map(\.json) }
        MUVerbs.registerRequest("store.restore") { [unowned self] _ in
            do { try await AppStore.sync() } catch StoreKitError.userCancelled {}
            return await self.refresh().map(\.json)
        }
        MUVerbs.register("store.manage") { call in
            guard let scene = call.presentingController?.view.window?.windowScene else { return }
            Task { try? await AppStore.showManageSubscriptions(in: scene) }
        }
        Task {
            for await result in Transaction.unfinished { if case .verified(let t) = result { await settle(t, result.jwsRepresentation) } }
            await refresh()
        }
    }

    /// The person signed in or out of your app.
    public func signIn(_ account: UUID?) { self.account = account; Task { await refresh() } }

    private func load(_ ids: [String]) async throws {
        let missing = ids.filter { products[$0] == nil }
        guard !missing.isEmpty else { return }
        for p in try await Product.products(for: missing) { products[p.id] = p }
    }

    private func list(_ ids: [String]) async throws -> [[String: Any]] {
        try await load(ids)
        var out: [[String: Any]] = []
        for p in ids.compactMap({ products[$0] }) {
            var trial: String?
            if let offer = p.subscription?.introductoryOffer, offer.paymentMode == .freeTrial, await p.subscription?.isEligibleForIntroOffer == true {
                trial = Self.iso(offer.period, times: offer.periodCount)
            }
            out.append([
                "id": p.id, "kind": p.subscription == nil ? "one-time" : "subscription", "title": p.displayName, "description": p.description,
                "price": p.displayPrice, "amount": NSDecimalNumber(decimal: p.price).doubleValue, "currency": p.priceFormatStyle.currencyCode,
                "period": p.subscription.map { Self.iso($0.subscriptionPeriod) } as Any? ?? NSNull(), "trial": trial as Any? ?? NSNull(),
            ])
        }
        return out
    }

    private static func iso(_ p: Product.SubscriptionPeriod, times: Int = 1) -> String {
        let n = p.value * times
        switch p.unit {
        case .day: return n % 7 == 0 ? "P\(n / 7)W" : "P\(n)D"
        case .week: return "P\(n)W"
        case .month: return "P\(n)M"
        case .year: return "P\(n)Y"
        @unknown default: return "P\(n)D"
        }
    }

    /// "purchased", "pending" or "cancelled"; throws with words for the person when it fails.
    public func buy(_ id: String, from presenter: UIViewController? = nil) async throws -> String {
        try await load([id])
        guard let product = products[id] else { throw MatchStoreError("This is not for sale right now.") }
        var options: Set<Product.PurchaseOption> = []
        if let account { options.insert(.appAccountToken(account)) }
        let result: Product.PurchaseResult
        if #available(iOS 18.2, *), let presenter { result = try await product.purchase(confirmIn: presenter, options: options) } else { result = try await product.purchase(options: options) }
        switch result {
        case .success(let signed):
            guard case .verified(let t) = signed else { throw MatchStoreError("Apple's signature on this purchase does not check out.") }
            await settle(t, signed.jwsRepresentation)
            return "purchased"
        case .pending: return "pending"
        case .userCancelled: return "cancelled"
        @unknown default: throw MatchStoreError("The purchase did not go through.")
        }
    }

    /// One transaction: handed over, finished (Apple delivers it again until it is), and what the person has asked again.
    private func settle(_ t: Transaction, _ signed: String) async {
        // a StoreKit configuration file's purchases are signed by Xcode, which no server believes
        let server = t.environment == .xcode ? nil : server
        if t.productType == .consumable {
            if t.revocationDate == nil {
                if server != nil {
                    // without the server's word a consumable waits: Apple brings it back at the next launch
                    guard let said = await ask([signed]), !said.refused.contains(String(t.id)) else { return }
                }
                onConsumable(t.productID, t.purchasedQuantity, String(t.id))
            }
            await t.finish()
            return
        }
        // the server hears of refunds and ends too, which the list of what is current no longer holds
        if server != nil { _ = await ask([signed]) }
        await t.finish()
        await refresh()
    }

    /// Asks the App Store, and the purchase server, what the person has now.
    @discardableResult
    public func refresh() async -> [MatchEntitlement] {
        var next: [String: MatchEntitlement] = [:]
        var signed: [String] = []
        var products: [String: String] = [:]
        for await result in Transaction.currentEntitlements {
            guard case .verified(let t) = result, t.revocationDate == nil, t.productType != .consumable else { continue }
            if t.environment != .xcode { signed.append(result.jwsRepresentation) }
            products[String(t.id)] = t.productID
            let sub = t.productType == .autoRenewable || t.productType == .nonRenewable
            var renews: Bool?
            if t.productType == .autoRenewable, let status = await t.subscriptionStatus, case .verified(let info) = status.renewalInfo { renews = info.willAutoRenew }
            next[t.productID] = MatchEntitlement(id: t.productID, kind: sub ? "subscription" : "one-time", active: true,
                                                 expires: t.expirationDate.map { $0.timeIntervalSince1970 * 1000 }, renews: renews, verified: "device")
        }
        if server != nil {
            if let said = await ask(signed) {
                let refunded = Set(said.refused.compactMap { products[$0] })
                for var e in said.entitlements {
                    // the App Store keeps a subscription through a failed payment's grace period, which the server may not have heard of
                    if !e.active, next[e.id] != nil, !refunded.contains(e.id) { continue }
                    if e.renews == nil { e.renews = next[e.id]?.renews }
                    next[e.id] = e
                }
            } else {
                // unreachable: what it last said of the person's other phone holds (has() ends it when it runs out)
                for e in entitlements where e.verified == "server" && next[e.id] == nil { next[e.id] = e }
            }
        }
        let now = next.values.sorted { $0.id < $1.id }
        if now != entitlements {
            entitlements = now
            UserDefaults.standard.set(try? JSONEncoder().encode(now), forKey: Self.kept)
            onChange(now)
        }
        return now
    }

    private struct Said: Decodable { var entitlements: [MatchEntitlement]; var refused: [String] }

    /// What the purchase server says; nil when there is none or it did not answer: the phone's word then holds.
    private func ask(_ signed: [String]) async -> Said? {
        guard let server else { return nil }
        if signed.isEmpty, account == nil { return Said(entitlements: [], refused: []) }
        var request = URLRequest(url: server.appendingPathComponent("verify"), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body: [String: Any] = ["store": "appstore", "purchases": signed.map { ["signed": $0] }]
        if let account { body["account"] = account.uuidString.lowercased() }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(Said.self, from: data)
    }
}
