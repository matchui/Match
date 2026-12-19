package match

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.util.Log
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.coroutines.resume

// In-app purchases on Google Play behind the store.* verbs (docs/PURCHASES.md). A source folder of its own, because it
// needs a library the rest of Match does not:
//   implementation("com.android.billingclient:billing:9.2.1")
// The counterpart of MatchStore.swift. Main thread only.

/** What a person has of one product. */
data class MatchEntitlement(
    val id: String,
    val subscription: Boolean,
    val active: Boolean,
    /** When access ends unless it renews; null: no end, or only the phone was asked. */
    val expires: Long? = null,
    val renews: Boolean? = null,
    /** The purchase server said so; false: the phone's store alone. */
    val verified: Boolean = false,
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("kind", if (subscription) "subscription" else "one-time").put("active", active)
        .put("expires", expires ?: JSONObject.NULL).put("renews", renews ?: JSONObject.NULL).put("verified", if (verified) "server" else "device")

    companion object {
        fun of(o: JSONObject) = MatchEntitlement(
            o.getString("id"), o.optString("kind") == "subscription", o.optBoolean("active"),
            if (o.isNull("expires")) null else o.optLong("expires"), if (o.isNull("renews")) null else o.optBoolean("renews"), o.optString("verified") == "server",
        )
    }
}

/** Something for sale, as the store describes it to this person. */
data class MatchProduct(
    val id: String, val subscription: Boolean, val title: String, val description: String,
    /** As the store writes it, and the same as a number to compare plans. */
    val price: String, val amount: Double, val currency: String,
    /** ISO 8601 (P1M, P1Y); null for a one-time product. */
    val period: String? = null,
    /** The free trial this person can still take (P1W), or null. */
    val trial: String? = null,
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("kind", if (subscription) "subscription" else "one-time").put("title", title).put("description", description)
        .put("price", price).put("amount", amount).put("currency", currency).put("period", period ?: JSONObject.NULL).put("trial", trial ?: JSONObject.NULL)
}

class MatchStoreException(message: String) : Exception(message)

object MatchStore {
    private const val TAG = "MatchStore"
    private lateinit var app: Context
    private lateinit var client: BillingClient
    private var server: String? = null
    private var account: String? = null
    private var consumables: Set<String> = emptySet()
    private val scope = MainScope()
    private val details = HashMap<String, ProductDetails>()
    private val connecting = Mutex()
    private val settling = Mutex()
    private var buying: CompletableDeferred<Pair<BillingResult, List<Purchase>>>? = null
    private var known: Map<String, MatchEntitlement> = emptyMap()

    /** Called whenever what the person has changes: at launch, after a purchase, a renewal, a refund. */
    var onChange: (List<MatchEntitlement>) -> Unit = {}
    /** A consumable was paid for: give it, keep the order id, then return; the product can be bought again after. May come
     *  at launch for a purchase the last run did not finish, so giving the same [orderId] twice must do nothing. */
    var onConsumable: (id: String, quantity: Int, orderId: String) -> Unit = { _, _, _ -> }

    val entitlements: List<MatchEntitlement> get() = known.values.toList()

    /** Whether any of [ids] (none: anything at all) is the person's now. Right from launch: the last answer is kept. */
    fun has(vararg ids: String): Boolean = known.values.any { (ids.isEmpty() || it.id in ids) && it.active && (it.expires == null || it.expires + GRACE > System.currentTimeMillis()) }
    private const val GRACE = 3 * 86_400_000L

    /**
     * Once, in Application.onCreate. [server]: the app's purchase server (AppDev's `https://…/iap/v1/<key>`), which checks
     * every purchase with Google; without one the phone's word is taken. [account]: a random UUID of the person's own account
     * in your app, the same on every phone they use, so a purchase on an iPhone counts here too.
     */
    fun install(context: Context, server: String? = null, account: String? = null, consumables: Set<String> = emptySet()) {
        if (::client.isInitialized) return
        app = context.applicationContext
        this.server = server?.trimEnd('/')
        this.account = account
        this.consumables = consumables
        known = runCatching { JSONArray(prefs().getString("known", "[]")).let { a -> (0 until a.length()).map { MatchEntitlement.of(a.getJSONObject(it)) } } }.getOrDefault(emptyList()).associateBy { it.id }
        client = BillingClient.newBuilder(app)
            .setListener { result, purchases ->
                val waiting = buying
                buying = null
                if (waiting != null) waiting.complete(result to purchases.orEmpty())
                // a pending payment that went through, a code redeemed in the Play Store
                else if (result.responseCode == BillingResponseCode.OK) scope.launch { runCatching { refresh() } }
            }
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build()
        verbs()
        scope.launch { runCatching { refresh() }.onFailure { Log.i(TAG, "not asked yet: ${it.message}") } }
    }

    /** The person signed in or out of your app. */
    fun signIn(account: String?) { this.account = account; scope.launch { runCatching { refresh() } } }

    private fun prefs() = app.getSharedPreferences("match.store", Context.MODE_PRIVATE)

    private fun verbs() {
        MatchVerbs.registerRequest("store.products") { call -> JSONArray(products(call.str("ids").split(',').map { it.trim() }.filter { it.isNotEmpty() }).map { it.json() }) }
        MatchVerbs.registerRequest("store.buy") { call ->
            val status = buy(activityOf(call.context) ?: throw MatchStoreException("no screen to buy from"), call.str("id"), call.str("alongside") == "true")
            JSONObject().put("status", status).put("entitlements", list())
        }
        MatchVerbs.registerRequest("store.entitlements") { refresh(); list() }
        MatchVerbs.registerRequest("store.restore") { refresh(); list() }
        MatchVerbs.register("store.manage") { call ->
            val id = call.str("id").ifEmpty { known.values.firstOrNull { it.subscription && it.active }?.id.orEmpty() }
            val url = "https://play.google.com/store/account/subscriptions?package=${app.packageName}" + if (id.isEmpty()) "" else "&sku=${Uri.encode(id)}"
            runCatching { call.context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }

    private fun list() = JSONArray(known.values.map { it.json() })
    private fun activityOf(c: Context): Activity? { var at: Context? = c; while (at is ContextWrapper) { if (at is Activity) return at; at = at.baseContext }; return null }

    private fun check(r: BillingResult, what: String) {
        if (r.responseCode == BillingResponseCode.OK) return
        throw MatchStoreException(when (r.responseCode) {
            BillingResponseCode.BILLING_UNAVAILABLE -> "Google Play purchases are not available on this phone."
            BillingResponseCode.NETWORK_ERROR, BillingResponseCode.SERVICE_UNAVAILABLE, BillingResponseCode.SERVICE_DISCONNECTED -> "Google Play did not answer. Check the connection and try again."
            BillingResponseCode.ITEM_UNAVAILABLE -> "This is not for sale right now."
            else -> r.debugMessage.ifEmpty { "$what failed (${r.responseCode})" }
        })
    }

    private suspend fun connect() = connecting.withLock {
        if (client.isReady) return@withLock
        check(suspendCancellableCoroutine { c ->
            client.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(r: BillingResult) { if (c.isActive) c.resume(r) }
                override fun onBillingServiceDisconnected() {}
            })
        }, "connecting to Google Play")
    }

    private suspend fun load(ids: List<String>) {
        val missing = ids.filter { it !in details }
        if (missing.isEmpty()) return
        connect()
        // one kind a question: each id is asked for as both, and answers as what it is
        for (type in listOf(ProductType.SUBS, ProductType.INAPP)) {
            val ask = QueryProductDetailsParams.newBuilder().setProductList(missing.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(type).build() }).build()
            val (r, found) = suspendCancellableCoroutine { c -> client.queryProductDetailsAsync(ask) { r, got -> if (c.isActive) c.resume(r to got.productDetailsList) } }
            check(r, "asking for products")
            for (d in found) details[d.productId] = d
        }
    }

    /** The products in the order asked for; one Google Play does not know is left out. */
    suspend fun products(ids: List<String>): List<MatchProduct> {
        load(ids)
        return ids.mapNotNull(details::get).map { d ->
            val phases = offer(d)?.pricingPhases?.pricingPhaseList
            if (phases != null) {
                val full = phases.last()
                MatchProduct(d.productId, true, d.name, d.description, full.formattedPrice, full.priceAmountMicros / 1e6, full.priceCurrencyCode, full.billingPeriod,
                    phases.firstOrNull { it.priceAmountMicros == 0L }?.billingPeriod)
            } else {
                val p = d.oneTimePurchaseOfferDetails
                MatchProduct(d.productId, false, d.name, d.description, p?.formattedPrice.orEmpty(), (p?.priceAmountMicros ?: 0) / 1e6, p?.priceCurrencyCode.orEmpty())
            }
        }
    }

    /** Play lists only the offers this person can take: the one with a free trial, else the plan itself. */
    private fun offer(d: ProductDetails): ProductDetails.SubscriptionOfferDetails? {
        val all = d.subscriptionOfferDetails ?: return null
        return all.firstOrNull { o -> o.pricingPhases.pricingPhaseList.any { it.priceAmountMicros == 0L } } ?: all.firstOrNull { it.offerId == null } ?: all.firstOrNull()
    }

    /** "purchased", "pending" or "cancelled"; throws with words for the person when it fails. */
    suspend fun buy(activity: Activity, id: String, alongside: Boolean = false): String {
        load(listOf(id))
        val d = details[id] ?: throw MatchStoreException("This is not for sale right now.")
        val one = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d)
        (offer(d)?.offerToken ?: d.oneTimePurchaseOfferDetails?.offerToken)?.let(one::setOfferToken)
        val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(one.build()))
        account?.let { flow.setObfuscatedAccountId(it.take(64)) }
        if (d.productType == ProductType.SUBS && !alongside) {
            // a second subscription bought plainly is billed beside the first: this one takes its place
            owned(ProductType.SUBS).firstOrNull { it.purchaseState == Purchase.PurchaseState.PURCHASED && id !in it.products }?.let {
                flow.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder().setOldPurchaseToken(it.purchaseToken)
                    .setSubscriptionReplacementMode(BillingFlowParams.SubscriptionUpdateParams.ReplacementMode.WITH_TIME_PRORATION).build())
            }
        }
        if (buying != null) throw MatchStoreException("A purchase is already open.")
        val done = CompletableDeferred<Pair<BillingResult, List<Purchase>>>()
        buying = done
        val started = client.launchBillingFlow(activity, flow.build())
        if (started.responseCode != BillingResponseCode.OK) {
            buying = null
            if (started.responseCode == BillingResponseCode.ITEM_ALREADY_OWNED) { refresh(); return "purchased" }
            check(started, "the purchase")
        }
        val (r, purchases) = done.await()
        return when (r.responseCode) {
            BillingResponseCode.USER_CANCELED -> "cancelled"
            BillingResponseCode.ITEM_ALREADY_OWNED -> { refresh(); "purchased" }
            else -> {
                check(r, "the purchase")
                if (purchases.isNotEmpty() && purchases.all { it.purchaseState == Purchase.PurchaseState.PENDING }) "pending"
                else { settle(purchases, whole = false); "purchased" }
            }
        }
    }

    private suspend fun owned(type: String): List<Purchase> {
        connect()
        val (r, found) = suspendCancellableCoroutine { c ->
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type).build()) { r, l -> if (c.isActive) c.resume(r to l) }
        }
        check(r, "asking for purchases")
        for (p in found) if (type == ProductType.SUBS) subscriptions += p.products
        return found
    }
    private val subscriptions = HashSet<String>()

    /** Asks Google Play, and the purchase server, what the person has now. */
    suspend fun refresh(): List<MatchEntitlement> {
        settle(owned(ProductType.SUBS) + owned(ProductType.INAPP), whole = true)
        return entitlements
    }

    /** Checks purchases, hands consumables over, acknowledges the rest (Google refunds what nobody acknowledges in three
     *  days), and keeps what the person has. [whole]: these are all of them, so what is not among them is gone. */
    private suspend fun settle(all: List<Purchase>, whole: Boolean) = settling.withLock {
        val paid = all.filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
        val said = ask(paid)
        val next = if (whole) HashMap() else HashMap(known)
        for (p in paid) for (id in p.products) {
            if (id in consumables) continue
            val sub = id in subscriptions || details[id]?.productType == ProductType.SUBS
            next[id] = MatchEntitlement(id, sub, active = !p.isSuspended, renews = if (sub) p.isAutoRenewing else null)
        }
        // unreachable server: what it last said of the person's other phone holds (has() ends it when it runs out)
        if (whole && server != null && said == null) for (e in known.values) if (e.verified) next.putIfAbsent(e.id, e)
        // the server knows more: ends, refunds, what was bought on the person's other phone
        val refused = HashSet<String>()
        if (said != null) {
            for (e in said.first) if (e.id !in consumables) next[e.id] = e
            refused += said.second
            for (p in paid) if (p.purchaseToken in refused) for (id in p.products) if (said.first.none { it.id == id }) next.remove(id)
        }
        for (p in paid) {
            if (p.purchaseToken in refused) continue
            val used = p.products.filter { it in consumables }
            if (used.isNotEmpty()) {
                // without the server's word a consumable waits: it is asked about again at the next launch
                if (server != null && said == null) continue
                for (id in used) onConsumable(id, p.quantity, p.orderId ?: p.purchaseToken)
                client.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) { r, _ -> if (r.responseCode != BillingResponseCode.OK) Log.w(TAG, "consume: ${r.debugMessage}") }
            } else if (!p.isAcknowledged && (server == null || said == null || p.purchaseToken !in said.third)) {
                client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) { r -> if (r.responseCode != BillingResponseCode.OK) Log.w(TAG, "acknowledge: ${r.debugMessage}") }
            }
        }
        if (next != known) {
            known = next
            prefs().edit().putString("known", list().toString()).apply()
            onChange(entitlements)
        }
    }

    /** What the purchase server says: the entitlements, the tokens Google does not stand behind, the ones it acknowledged.
     *  Null when there is no server or it did not answer: the phone's word then holds. */
    private suspend fun ask(paid: List<Purchase>): Triple<List<MatchEntitlement>, Set<String>, Set<String>>? {
        val to = server ?: return null
        if (paid.isEmpty() && account == null) return Triple(emptyList(), emptySet(), emptySet())
        return withContext(Dispatchers.IO) {
            runCatching {
                val c = URL("$to/verify").openConnection() as HttpURLConnection
                try {
                    c.connectTimeout = 10_000; c.readTimeout = 20_000
                    c.requestMethod = "POST"; c.doOutput = true
                    c.setRequestProperty("Content-Type", "application/json")
                    val body = JSONObject().put("store", "play").put("purchases", JSONArray(paid.map { JSONObject().put("token", it.purchaseToken).put("kind", if (it.products.any(subscriptions::contains)) "subscription" else if (it.products.any(consumables::contains)) "consumable" else "one-time") }))
                    account?.let { body.put("account", it) }
                    c.outputStream.use { it.write(body.toString().toByteArray()) }
                    if (c.responseCode != 200) throw MatchStoreException("the purchase server said ${c.responseCode}")
                    val o = JSONObject(c.inputStream.use { it.readBytes().decodeToString() })
                    fun strings(k: String) = o.optJSONArray(k)?.let { a -> (0 until a.length()).map(a::getString).toSet() }.orEmpty()
                    Triple(o.getJSONArray("entitlements").let { a -> (0 until a.length()).map { MatchEntitlement.of(a.getJSONObject(it)) } }, strings("refused"), strings("acknowledged"))
                } finally { c.disconnect() }
            }.onFailure { Log.w(TAG, "purchase server: ${it.message}") }.getOrNull()
        }
    }
}
