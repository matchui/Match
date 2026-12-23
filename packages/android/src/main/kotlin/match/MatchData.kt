package match

import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

// Match Data: the app's stored data behind one interface, the same on iOS and Android.
//
// A collection is a set of JSON records with an id. Most live in files that the shared store
// (the Rust `match-data` crate, reached through `engine`) reads, writes, validates and migrates,
// so those rules are written once. A `native` collection keeps its rows in the platform (the
// preferences, a database the OS owns): a small driver hands the rows over, and the same store
// runs the query, so a query means the same thing whatever holds the rows.
//
// A bundle names what it shows (`data: {saved: {from: "trails", where: {isSaved: true}}}`); its
// core is handed the rows as config `data` and again whenever a collection changes
// ([MatchDataBinding]). Writes and one-off reads from a bundle are the `data.*` verbs
// ([MatchDataVerbs]). The Kotlin twin of MatchUIKit's MUData.swift.

class MatchDataException(message: String) : Exception(message)

/** The rows of a `native` collection. Call [MatchData.touch] when they change by any other way
 *  than [put] / [delete] here. */
interface MatchDataDriver {
    /** Every record, each with its `id`. */
    fun rows(): JSONArray

    /** Replaces record [id] with [doc]. */
    fun put(id: String, doc: JSONObject)

    /** Merges [fields] into record [id] (a null field is removed). The default reads the record,
     *  merges and [put]s it; a driver that can write single fields does only that. */
    fun patch(id: String, fields: JSONObject) {
        val rows = rows()
        var doc = JSONObject()
        for (i in 0 until rows.length()) {
            val r = rows.optJSONObject(i) ?: continue
            if (r.optString("id") == id) doc = JSONObject(r.toString())
        }
        for (k in fields.keys()) if (fields.isNull(k)) doc.remove(k) else doc.put(k, fields.get(k))
        doc.put("id", id)
        put(id, doc)
    }

    fun delete(id: String)
}

object MatchData {
    class Collection(
        val name: String,
        val version: Int,
        /** `docs`, `log` or `native`. */
        val kind: String,
        /** What a bundle may do with it: `none`, `read` or `write`. The app's own code is not limited. */
        val access: String,
        /** Whether its records are sent to the server ([MatchOutbox]). */
        val sends: Boolean,
    )

    private val lock = Any()
    private var engine: ((String) -> String)? = null
    private var held: Map<String, Collection> = emptyMap()
    private val drivers = HashMap<String, MatchDataDriver>()
    private var rev = 0L
    private var account: (() -> String?)? = null
    private val listeners = CopyOnWriteArrayList<(String) -> Unit>()
    private val main by lazy { Handler(Looper.getMainLooper()) }

    /** Changes on every write to any collection: a cheap "is what I showed still current". */
    val revision: Long get() = synchronized(lock) { rev }

    /** The collections this app holds; empty until [open]. */
    val collections: Map<String, Collection> get() = synchronized(lock) { held }

    /** Collection name to version, as bundles see it (`host.data`). */
    val versions: Map<String, Int> get() = synchronized(lock) { held.mapValues { it.value.version } }

    /**
     * Opens the store. [engine] runs one request of the shared store (JSON in, JSON out); [roots]
     * are the directories its collections live under (`documents`, `support`, `cache`);
     * [schemaJson] is the app's data schema.
     */
    fun open(roots: Map<String, String>, schemaJson: String, engine: (String) -> String) {
        val schema = runCatching { JSONObject(schemaJson) }.getOrNull() ?: throw MatchDataException("the data schema is not JSON")
        synchronized(lock) {
            this.engine = engine
            val res = call(JSONObject().put("op", "open").put("roots", JSONObject(roots as Map<*, *>)).put("schema", schema))
            hold(res)
            // What bundles declared in earlier runs is open again; one this app cannot use says why.
            res.optJSONObject("skipped")?.let { Log.w("MatchData", "not opened: $it") }
        }
    }

    /**
     * Opens the collections the bundle [id] brings along (its `collections`), all of them or none.
     * Call it when a bundle is loaded, before its core gets its `host` config. An older build than the
     * one that declared them changes nothing. Returns false, and says why in the log, when the store
     * refuses: the bundle then sees it lacks the collection (`canData`) and draws without it.
     */
    fun declare(id: String, code: String): Boolean {
        val collections = MatchBundleMeta.read(code).collections ?: return true
        return runCatching {
            val req = JSONObject().put("op", "declare").put("bundle", id)
                .put("stamp", MatchBundleStore.builtStamp(code)).put("collections", JSONArray(collections))
            synchronized(lock) { hold(call(req)) }
        }.onFailure { Log.w("MatchData", "$id: its collections were not opened: ${it.message}") }.isSuccess
    }

    private fun hold(res: JSONObject) {
        val next = HashMap<String, Collection>()
        val all = res.optJSONObject("collections") ?: JSONObject()
        for (name in all.keys()) {
            val c = all.optJSONObject(name) ?: continue
            next[name] = Collection(name, c.optInt("version", 1), c.optString("kind", "docs"), c.optString("access", "read"), c.optBoolean("sends"))
        }
        held = next
        rev++
    }

    /** The driver holding the rows of the `native` collection [collection]. */
    fun register(collection: String, driver: MatchDataDriver) {
        synchronized(lock) { drivers[collection] = driver; rev++ }
    }

    /** Called on the main thread after a collection changed, with its name. Returns the way to stop. */
    fun addListener(listener: (String) -> Unit): () -> Unit {
        listeners += listener
        return { listeners -= listener }
    }

    // reads

    /** Record [id] of [collection]; null when there is none. */
    fun get(collection: String, id: String): JSONObject? =
        query(JSONObject().put("from", collection).put("id", id)) as? JSONObject

    /** The rows of [q] (`{from, where, order, limit, offset, select}`) as a [JSONArray], or one record
     *  ([JSONObject], or null) when [q] has an `id`. */
    fun query(q: JSONObject): Any? {
        val name = q.optString("from").ifEmpty { throw MatchDataException("a query names its collection (from)") }
        val body = JSONObject(q.toString()).apply { remove("from") }
        synchronized(lock) {
            val c = collection(name)
            val res = if (c.kind == "native") {
                call(JSONObject().put("op", "eval").put("rows", driver(name).rows()).put("q", body))
            } else {
                call(JSONObject().put("op", "query").put("c", name).put("q", body))
            }
            if (body.has("id")) return res.optJSONObject("doc")
            return res.optJSONArray("rows") ?: JSONArray()
        }
    }

    // writes

    /** Stores [doc] as record [id], replacing it. */
    fun put(collection: String, id: String, doc: JSONObject) = write(collection) { c ->
        if (c.kind == "native") driver(collection).put(id, doc)
        else call(signed(c, JSONObject().put("op", "put").put("c", collection).put("id", id).put("doc", doc)))
    }

    /** Merges [fields] into record [id] (a null field is removed); creates it when missing. */
    fun patch(collection: String, id: String, fields: JSONObject) = write(collection) { c ->
        if (c.kind == "native") {
            driver(collection).patch(id, fields)
        } else {
            call(signed(c, JSONObject().put("op", "patch").put("c", collection).put("id", id).put("doc", fields)))
        }
    }

    fun delete(collection: String, id: String) = write(collection) { c ->
        if (c.kind == "native") driver(collection).delete(id)
        else call(JSONObject().put("op", "delete").put("c", collection).put("id", id))
    }

    /**
     * Many records at once (a sync): [puts] replace their records (each has its `id`), [deletes]
     * are ids. One change, one redraw; an invalid record writes nothing. `docs` collections only.
     */
    fun apply(collection: String, puts: JSONArray, deletes: JSONArray) {
        try {
            write(collection) { c -> call(signed(c, JSONObject().put("op", "apply").put("c", collection).put("put", puts).put("delete", deletes))) }
        } catch (e: MatchDataException) {
            touch(collection) // a disk error part way keeps what was written; show it
            throw e
        }
    }

    /** A `native` collection's rows changed outside this store (the platform wrote them). */
    fun touch(collection: String) {
        synchronized(lock) {
            if (held[collection]?.kind == "docs") call(JSONObject().put("op", "touch").put("c", collection))
            rev++
        }
        announce(collection)
    }

    // sending (MatchOutbox)

    /** Who is signed in ([MatchOutbox.install]): a record that is sent belongs to the account that wrote it. */
    internal fun sendAs(account: () -> String?) = synchronized(lock) { this.account = account }

    private fun signed(c: Collection, body: JSONObject): JSONObject =
        if (c.sends) body.put("account", account?.invoke() ?: JSONObject.NULL) else body

    /** The requests to make now (`sends`), and when to ask again (`next`, ms). [facts] are those of
     *  this moment. */
    internal fun due(facts: JSONObject, now: Long, kick: Boolean): JSONObject {
        val res = synchronized(lock) {
            call(JSONObject().put("op", "context").put("account", account?.invoke() ?: JSONObject.NULL).put("facts", facts))
            call(JSONObject().put("op", "due").put("now", now).put("kick", kick))
        }
        res.optJSONArray("failed")?.let { Log.w("MatchData", "not sent: $it") }
        res.optJSONArray("changed")?.let { names -> for (i in 0 until names.length()) changed(names.getString(i)) }
        return res
    }

    /** How the request [send] ended: its [status] (0: the server was not reached) and its JSON [answer]. */
    internal fun sent(send: JSONObject, status: Int, answer: JSONObject?, now: Long) {
        val name = send.getString("c")
        val req = JSONObject().put("op", "sent").put("c", name).put("id", send.getString("id")).put("gen", send.getLong("gen"))
            .put("now", now).put("status", status).put("answer", answer ?: JSONObject.NULL)
        synchronized(lock) { call(req) }
        changed(name)
    }

    private fun changed(name: String) {
        synchronized(lock) { rev++ }
        announce(name)
    }

    // bundles

    /**
     * The `data` config for a bundle's bindings: each name with its rows (or its record, for a
     * binding with an `id`). A binding on a collection this app lacks, or may not read, is left
     * out, so the bundle sees it as not ready and draws its fallback.
     */
    fun bindingsJson(bindings: Map<String, String>, subject: Map<String, String>): String {
        return bindings.toSortedMap().mapNotNull { (name, json) ->
            val q = runCatching { substitute(JSONObject(json), subject) as JSONObject }.getOrNull() ?: return@mapNotNull null
            val c = collections[q.optString("from")] ?: return@mapNotNull null
            if (c.access == "none") return@mapNotNull null
            runCatching {
                val value = if (c.kind == "docs" && !q.has("id")) {
                    q.remove("from")
                    val req = JSONObject().put("op", "binding").put("c", c.name).put("q", q)
                    val raw = synchronized(lock) { request(req) }
                    if (raw.startsWith("[")) raw else decode(raw).getJSONArray("rows").toString()
                } else (query(q) ?: JSONObject.NULL).toString()
                JSONObject.quote(name) + ":" + value
            }.onFailure { Log.w("MatchData", "binding $name on ${c.name} failed: ${it.message}") }.getOrNull()
        }.joinToString(",", "{", "}")
    }

    /** Replaces every `$subject.<field>` string by the subject's field (a missing one by ""). */
    internal fun substitute(value: Any?, subject: Map<String, String>): Any? = when (value) {
        is String -> if (value.startsWith("\$subject.")) subject[value.substring(9)].orEmpty() else value
        is JSONObject -> JSONObject().also { o -> for (k in value.keys()) o.put(k, substitute(value.get(k), subject)) }
        is JSONArray -> JSONArray().also { a -> for (i in 0 until value.length()) a.put(substitute(value.get(i), subject)) }
        else -> value
    }

    // private

    private fun collection(name: String): Collection = held[name] ?: throw MatchDataException("unknown collection $name")

    private fun driver(name: String): MatchDataDriver = drivers[name] ?: throw MatchDataException("no driver for $name")

    private fun write(name: String, body: (Collection) -> Unit) {
        synchronized(lock) {
            body(collection(name))
            rev++
        }
        announce(name)
    }

    private fun announce(collection: String) {
        main.post { for (l in listeners) l(collection) }
    }

    /** One request to the shared store; throws its error. */
    private fun call(body: JSONObject): JSONObject = decode(request(body))

    private fun request(body: JSONObject): String =
        engine?.invoke(body.toString()) ?: throw MatchDataException("Match Data is not open")

    private fun decode(raw: String): JSONObject {
        val res = runCatching { JSONObject(raw) }.getOrNull()
            ?: throw MatchDataException("the store gave no answer")
        if (!res.optBoolean("ok")) throw MatchDataException(res.optString("error").ifEmpty { "the store refused" })
        res.optJSONArray("quarantined")?.takeIf { it.length() > 0 }?.let { Log.w("MatchData", "unreadable records set aside: $it") }
        return res
    }
}

/**
 * What one bundle's core is handed as config `data`: its bindings' rows, sent again when the store
 * or the screen's subject changed. The owner of the core calls [noteHost] with every `host` config
 * it sends and [pending] before every update.
 */
class MatchDataBinding(private val bindings: Map<String, String>) {
    private var subject: Map<String, String> = emptyMap()
    private var sentKey = ""
    private var sent = ""

    val isEmpty: Boolean get() = bindings.isEmpty()

    /** The screen's subject, for bindings that name it (`$subject.id`). */
    fun noteHost(hostJson: String) {
        if (bindings.isEmpty()) return
        val s = runCatching { JSONObject(hostJson).optJSONObject("subject") }.getOrNull()
        val next = HashMap<String, String>()
        if (s != null) for (k in s.keys()) next[k] = s.optString(k)
        if (next != subject) {
            subject = next
            sentKey = ""
        }
    }

    /** The `data` config to send now, or null when the core already has the current rows. The
     *  queries run only when the store changed, not on every update. */
    fun pending(): String? {
        if (bindings.isEmpty()) return null
        val key = MatchData.revision.toString()
        if (key == sentKey) return null
        sentKey = key
        val json = MatchData.bindingsJson(bindings, subject)
        return if (json == sent) null else json
    }

    /** The core took [json]. */
    fun sent(json: String) { sent = json }
}

/**
 * The `data.*` verbs: what a bundle may do with the store beyond its bindings. Each answers its
 * `request()`. A collection's `access` is enforced here (the app's own code is not limited).
 */
object MatchDataVerbs {
    /** Adds the verbs (once the store is open), so bundles see them in `host.caps`. */
    fun install() {
        MatchVerbs.registerRequest("data.query") { call ->
            val q = json(call.str("q")) ?: throw MatchDataException("data.query takes q")
            allow(q.optString("from"), write = false)
            val subject = call.subject?.wire()?.let { w -> w.keys().asSequence().associateWith { w.optString(it) } } ?: emptyMap()
            MatchData.query(MatchData.substitute(q, subject) as JSONObject) ?: JSONObject.NULL
        }
        MatchVerbs.registerRequest("data.put") { call ->
            val doc = json(call.str("doc")) ?: throw MatchDataException("data.put takes doc")
            allow(call.str("col"), write = true)
            MatchData.put(call.str("col"), call.str("id"), doc)
            true
        }
        MatchVerbs.registerRequest("data.patch") { call ->
            val doc = json(call.str("doc")) ?: throw MatchDataException("data.patch takes doc")
            allow(call.str("col"), write = true)
            MatchData.patch(call.str("col"), call.str("id"), doc)
            true
        }
        MatchVerbs.registerRequest("data.delete") { call ->
            allow(call.str("col"), write = true)
            MatchData.delete(call.str("col"), call.str("id"))
            true
        }
    }

    private fun json(s: String): JSONObject? = runCatching { JSONObject(s) }.getOrNull()

    private fun allow(collection: String, write: Boolean) {
        val c = MatchData.collections[collection] ?: throw MatchDataException("unknown collection $collection")
        if (c.access == "write" || (!write && c.access == "read")) return
        throw MatchDataException("$collection is not open to bundles for ${if (write) "writing" else "reading"}")
    }
}

/** One preference's value, as its field's type says. */
sealed interface MatchPrefValue {
    data class Bool(val value: Boolean) : MatchPrefValue
    data class Num(val value: Double) : MatchPrefValue
    data class Text(val value: String) : MatchPrefValue
}

/** Where a platform keeps its preferences, as [MatchPrefsDriver] needs it. */
interface MatchPrefsStore {
    /** The stored value under [key] (a Boolean, a Number or a String), or null when nothing is stored. */
    fun read(key: String): Any?

    /** Stores every entry of [values] under its key. */
    fun write(values: Map<String, MatchPrefValue>)

    /** Calls [onChange] whenever a stored value changed, by whoever wrote it. */
    fun observe(onChange: () -> Unit)
}

/**
 * A `native` collection of one record (`app`) whose fields are preferences, each under the key
 * this platform has always used. Nothing moves: the app's own code keeps reading the same keys,
 * and a bundle reads and writes the same values by field name.
 *
 * [fields] come from the app's data schema (`prefs`): `{field: {type, android, default?, values?}}`,
 * where `android` is the key, `type` is `bool` | `number` | `string`, and `values.android` maps the
 * field's value to what this platform stores (`{"c": "Celsius"}`). The Kotlin twin of MUData.swift's
 * MatchPrefsDriver.
 */
class MatchPrefsDriver(
    private val collection: String,
    fields: JSONObject,
    private val store: MatchPrefsStore,
) : MatchDataDriver {
    private class Field(val name: String, val key: String, val type: String, val fallback: Any?, val stored: Map<String, String>)

    private val fields: List<Field> = fields.keys().asSequence().mapNotNull { name ->
        val f = fields.optJSONObject(name) ?: return@mapNotNull null
        val key = f.optString("android").ifEmpty { return@mapNotNull null }
        val values = f.optJSONObject("values")?.optJSONObject("android")
        val stored = values?.keys()?.asSequence()?.associateWith { values.optString(it) } ?: emptyMap()
        Field(name, key, f.optString("type", "string"), f.opt("default")?.takeIf { it != JSONObject.NULL }, stored)
    }.sortedBy { it.name }.toList()

    private var last = rows().toString()

    init {
        // The app writes these keys itself too (a toggle elsewhere, a restore): say so when they move.
        store.observe {
            val now = rows().toString()
            if (now != last) {
                last = now
                MatchData.touch(collection)
            }
        }
    }

    override fun rows(): JSONArray {
        val doc = JSONObject().put("id", RECORD_ID)
        for (f in fields) {
            val raw = store.read(f.key) ?: f.fallback ?: continue
            when (f.type) {
                "bool" -> if (raw is Boolean) doc.put(f.name, raw)
                "number" -> if (raw is Number) doc.put(f.name, raw)
                else -> if (raw is String) doc.put(f.name, f.stored.entries.firstOrNull { it.value == raw }?.key ?: raw)
            }
        }
        return JSONArray().put(doc)
    }

    /** Only the fields named are written: a preference nobody set stays unset, so it keeps
     *  following the app's default instead of freezing at today's. */
    override fun patch(id: String, fields: JSONObject) = put(id, fields)

    /** Writes the fields [doc] names. One it leaves out (or gives as null) keeps what is stored. */
    override fun put(id: String, doc: JSONObject) {
        if (id != RECORD_ID) throw MatchDataException("$collection has one record, $RECORD_ID")
        // Check every field before writing any: a refused write changes nothing.
        val writes = HashMap<String, MatchPrefValue>()
        for (f in fields) {
            // A field left out keeps what is stored: the record is the whole set of preferences,
            // and a caller that knows only some of them must not reset the rest.
            if (!doc.has(f.name) || doc.isNull(f.name)) continue
            val v = doc.get(f.name)
            writes[f.key] = when (f.type) {
                "bool" -> MatchPrefValue.Bool(v as? Boolean ?: throw MatchDataException("${f.name} is a bool"))
                "number" -> MatchPrefValue.Num((v as? Number ?: throw MatchDataException("${f.name} is a number")).toDouble())
                else -> {
                    val s = v as? String ?: throw MatchDataException("${f.name} is a string")
                    if (f.stored.isNotEmpty() && s !in f.stored) {
                        throw MatchDataException("${f.name} is one of ${f.stored.keys.sorted().joinToString(", ")}")
                    }
                    MatchPrefValue.Text(f.stored[s] ?: s)
                }
            }
        }
        val known = fields.map { it.name }.toSet() + setOf("id", "_v")
        doc.keys().asSequence().firstOrNull { it !in known }?.let { throw MatchDataException("$collection has no field $it") }
        store.write(writes)
    }

    override fun delete(id: String) {
        throw MatchDataException("$collection cannot be deleted")
    }

    companion object {
        const val RECORD_ID = "app"

        /** Registers a driver for every collection of the schema whose rows are preferences (it has
         *  `prefs`), kept in [store]. Call once the store is open. */
        fun registerAll(schemaJson: String, store: MatchPrefsStore) {
            val collections = runCatching { JSONObject(schemaJson).optJSONArray("collections") }.getOrNull() ?: return
            for (i in 0 until collections.length()) {
                val c = collections.optJSONObject(i) ?: continue
                val fields = c.optJSONObject("prefs") ?: continue
                MatchData.register(c.optString("name"), MatchPrefsDriver(c.optString("name"), fields, store))
            }
        }
    }
}
