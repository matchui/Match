package match

// Hand-written, interning decoder for the Match wire format.
//
// One instance lives per host (per screen stream) and remembers the previous decode.
// Algorithm, O(n) overall:
//  1. Pre-pass: one linear string-aware scan. Every JSON object gets a pre-order index k,
//     recording start[k], end[k] (offset after '}'), desc[k] (nested object count) and
//     hash[k], a 64-bit hash of the object's exact source text. Each char is mixed into
//     the innermost open frame only (FNV-1a-64); when a child object closes, its finished
//     hash + length are folded into the parent frame (splitmix64 finalizer), so the parent
//     hash covers the child without rehashing its chars.
//  2. Parse: recursive descent over the same string. When the parser is about to parse a
//     *node* object it looks up (hash[k], end[k]-start[k]) in the previous decode's table —
//     the object index k is found by binary search over start[] so reuse never depends on
//     parse order. On a hit the previous MatchNode instance is returned and the whole
//     subtree is skipped without parsing. On a miss the node is parsed; its children go
//     through the same lookup. Every produced node (reused or new) is recorded in the new
//     table and the tables swap at the end, so memory stays bounded to the last screen.
//
// Matching is on the 64-bit hash plus source length only, with no region compare: the odds
// of a false reuse are ~2^-64 per lookup (birthday-bound across a career of decodes), far
// below the odds of memory corruption — and a collision would still decode to a valid tree.
//
// Consequence the engine relies on: an unchanged subtree comes back as the identical
// instance (===). A changed node is a new instance, and its unchanged children are still
// the old instances. Note the hash covers the exact source text, so semantically equal but
// textually different JSON (whitespace, key order) parses fresh — correct, just not reused.
class MatchWireDecoder {
    private var s: String = ""
    private var n: Int = 0
    private var pos: Int = 0

    // Pre-pass tables, grown geometrically and reused across decodes.
    private var start = IntArray(256)
    private var end = IntArray(256)
    private var desc = IntArray(256)
    private var hash = LongArray(256)
    private var objCount = 0

    // A table entry is the node plus the lookup keys of every node in its subtree.
    // On a reuse hit the whole key set is copied into the next table, so deep reuse
    // still works when an ancestor changes in a later decode; swapping the tables at
    // the end of each decode keeps memory bounded to the last screen's nodes.
    // Entries sit in per-key FIFO queues: identical subtrees share one content key,
    // and nodes are produced and consumed in the same pre-order, so each position
    // gets back its own previous instance even when duplicates exist.
    private class Entry(val node: MatchNode, val keys: LongArray)

    private var prevTable: HashMap<Long, ArrayDeque<Entry>> = HashMap()
    private var nextTable: HashMap<Long, ArrayDeque<Entry>> = HashMap()
    private val insertLog = ArrayList<Long>()

    companion object {
        fun decodeScreen(json: String): MatchScreen = MatchWireDecoder().decode(json)

        /// Stateless generic JSON value parse (Map/List/String/Double/Boolean/null), for tests.
        fun parseValue(json: String): Any? {
            val d = MatchWireDecoder()
            d.s = json
            d.n = json.length
            d.pos = 0
            d.ws()
            return d.parseAnyValue()
        }

        private fun setOf(vararg keys: String): Set<String> = keys.toSet()

        private val modifierKeys = setOf(
            "a", "x", "flex", "op", "rt", "sc", "clip", "z", "ly", "ar", "mw", "bb",
            "pad", "px", "py", "w", "h", "nw", "nh", "mh", "fill", "ox", "oy",
            "sf", "bg", "r", "bd", "bw", "dash", "sh", "bl", "hid", "off",
            "al", "ah", "ahd", "ahl", "tr", "an", "mg", "ev", "cm", "sw",
            "pri", "fix", "ed", "pl", "se", "pop", "red", "sen", "bdg", "tnt",
            "as", "ht", "bm", "mk", "lp", "zm", "gs",
        )
        private val nodeBaseKeys = modifierKeys + setOf("t", "id", "tone")

        private val stackKeys = setOf(
            "dir", "gap", "align", "pad", "px", "py", "sf", "bg", "r", "w", "h", "bd", "bw",
            "dash", "bleed", "fill", "ox", "oy", "sec", "disc", "hd", "ft", "c",
        )
        private val rowKeys = setOf(
            "gap", "fit", "va", "justify", "pad", "px", "py", "sf", "bg", "r", "bd", "bw",
            "w", "h", "fill", "ox", "oy", "c",
        )
        private val textKeys = setOf(
            "t", "k", "v", "spans", "s", "tone", "color", "align", "ml", "sz", "wt", "mono",
            "ff", "it", "tk", "ld", "cs", "bg", "r", "ul", "st", "ct", "ms", "sel", "md",
            "tm", "ts", "gr", "n", "args", "d",
        )
        private val buttonKeys = setOf(
            "a", "x", "label", "i", "ti", "s", "lit", "off", "busy", "fill", "sf", "tone",
            "bg", "color", "bd", "r", "w", "h", "pad", "px", "py", "items", "compact",
            "ms", "href", "shr", "hm", "hc", "hl", "c",
        )
        private val inputKeys = setOf(
            "label", "ph", "v", "kind", "off", "live", "foc", "min", "max", "step", "items",
            "ps", "sl", "ct", "ac", "cap", "kd", "bg", "color", "r", "sz",
        )
        private val toggleKeys = setOf("on", "label", "off")
        private val imageKeys = setOf(
            "url", "i", "sf", "ini", "hue", "fit", "fill", "rat", "w", "h", "sz", "r", "rot",
            "color", "cls", "md", "fx", "vv", "ring", "dot", "blur", "wt", "vec",
        )
        private val listKeys = setOf(
            "dir", "cols", "miw", "gap", "snap", "pk", "iw", "ix", "ia", "s", "st", "hsep",
            "fx", "anc", "sct", "da", "ma", "c",
        )
        private val chartKeys = setOf(
            "kind", "v", "pts", "ser", "xl", "yl", "h", "sz", "bw", "swp", "color", "bg",
            "grid", "dot", "dom", "ax", "area", "sa", "c", "seg", "bnd", "scl", "ska",
        )
        private val slotKeys = setOf("slot", "label", "state", "x", "n", "box", "p")

        /// Keys the decoder reads, per object shape. Node types carry their full set
        /// (universal base + modifiers + kind keys); "textObject"/"buttonObject" are the
        /// standalone shapes; the rest are the sub-object shapes.
        val knownKeys: Map<String, Set<String>> = mapOf(
            "screen" to setOf(
                "v", "lead", "peek", "body", "foot", "vecs", "dialog", "sheet", "bg",
                "footFloat", "anim", "bleed", "scheme", "tint", "back", "fit", "lay",
                "head", "sy", "ss", "tt", "tm", "ba", "tb", "sr", "rf", "pg", "tabs",
                "tab", "ta", "bo",
            ),
            "node" to nodeBaseKeys,
            "stack" to (nodeBaseKeys + stackKeys),
            "row" to (nodeBaseKeys + rowKeys),
            "text" to (nodeBaseKeys + textKeys),
            "button" to (nodeBaseKeys + buttonKeys),
            "input" to (nodeBaseKeys + inputKeys),
            "toggle" to (nodeBaseKeys + toggleKeys),
            "image" to (nodeBaseKeys + imageKeys),
            "list" to (nodeBaseKeys + listKeys),
            "chart" to (nodeBaseKeys + chartKeys),
            "slot" to (nodeBaseKeys + slotKeys),
            "canvas" to (nodeBaseKeys + setOf("cv", "c")),
            "textObject" to textKeys,
            "buttonObject" to buttonKeys,
            "events" to setOf("lp", "dt", "ap", "dis", "dg"),
            "gesture" to setOf("d", "b", "nr", "sn", "e", "p", "r", "at", "ms", "on", "a"),
            "shadow" to setOf("y", "b", "c"),
            "swipeActions" to setOf("l", "t"),
            "share" to setOf("text", "url"),
            "choiceItem" to setOf("x", "label", "on"),
            "chartSeries" to setOf("name", "points", "color"),
            "chartSegment" to setOf("f", "t", "c", "d"),
            "chartBand" to setOf("f", "t", "c", "l"),
            "dialog" to setOf("id", "title", "body", "s", "actions", "dismiss"),
            "sheet" to setOf("id", "title", "bg", "bleed", "dt", "cv", "dd", "cr", "body", "foot", "dismiss"),
            "toolbar" to setOf("l", "t", "b"),
            "search" to setOf("v", "ph", "a"),
            "page" to setOf("id", "tt", "tm", "tb", "bg", "bleed", "back", "zm", "body", "foot"),
            "tabItem" to setOf("x", "label", "i", "badge", "al"),
            "vector" to setOf("vb", "p", "g"),
            "vecPath" to setOf("d", "f", "s", "sw", "lc", "lj", "ml", "da", "fr", "o"),
            "gradient" to setOf("k", "x1", "y1", "x2", "y2", "cx", "cy", "r", "fx", "fy", "st", "m"),
            "textArg" to setOf("n", "v", "k", "i", "text"),
        )
    }

    // MARK: - Entry points

    fun decode(json: String): MatchScreen {
        s = json
        n = json.length
        pos = 0
        prePass()
        insertLog.clear()
        nextTable = HashMap(maxOf(16, prevTable.size * 2))
        ws()
        val screen = parseScreen()
        prevTable = nextTable
        nextTable = HashMap()
        return screen
    }

    // MARK: - Pre-pass

    private fun ensureObjCapacity() {
        if (objCount >= start.size) {
            val cap = start.size * 2
            start = start.copyOf(cap)
            end = end.copyOf(cap)
            desc = desc.copyOf(cap)
            hash = hash.copyOf(cap)
        }
    }

    private fun prePass() {
        objCount = 0
        val str = s
        val len = n
        // Frame stack, indexed by depth (1-based), grown geometrically if needed.
        var hStack = LongArray(64)
        var dStack = IntArray(64)
        var kStack = IntArray(64)
        var depth = 0
        var inStr = false
        var esc = false
        var i = 0
        while (i < len) {
            val c = str[i]
            if (inStr) {
                if (depth > 0) hStack[depth] = (hStack[depth] xor c.code.toLong()) * FNV_PRIME
                when {
                    esc -> esc = false
                    c == '\\' -> esc = true
                    c == '"' -> inStr = false
                }
                i++
                continue
            }
            when (c) {
                '"' -> {
                    inStr = true
                    if (depth > 0) hStack[depth] = (hStack[depth] xor c.code.toLong()) * FNV_PRIME
                }
                '{' -> {
                    ensureObjCapacity()
                    val k = objCount++
                    start[k] = i
                    depth++
                    if (depth >= hStack.size) {
                        val cap = hStack.size * 2
                        hStack = hStack.copyOf(cap)
                        dStack = dStack.copyOf(cap)
                        kStack = kStack.copyOf(cap)
                    }
                    hStack[depth] = (FNV_BASIS xor c.code.toLong()) * FNV_PRIME
                    dStack[depth] = 0
                    kStack[depth] = k
                }
                '}' -> {
                    if (depth > 0) {
                        hStack[depth] = (hStack[depth] xor c.code.toLong()) * FNV_PRIME
                        val k = kStack[depth]
                        val length = i + 1 - start[k]
                        val childHash = sm64(hStack[depth] + length)
                        val childDesc = dStack[depth]
                        hash[k] = childHash
                        end[k] = i + 1
                        desc[k] = childDesc
                        depth--
                        if (depth > 0) {
                            dStack[depth] += 1 + childDesc
                            hStack[depth] = (hStack[depth] xor sm64(childHash + length.toLong() * PHI)) * FNV_PRIME
                        }
                    }
                }
                else -> {
                    if (depth > 0) hStack[depth] = (hStack[depth] xor c.code.toLong()) * FNV_PRIME
                }
            }
            i++
        }
    }

    // MARK: - Lexer primitives

    private fun ws() {
        while (pos < n) {
            val c = s[pos]
            if (c == ' ' || c == '\n' || c == '\t' || c == '\r') pos++ else return
        }
    }

    private fun peek(): Char = if (pos < n) s[pos] else ' '

    private fun err(msg: String): Nothing = throw IllegalArgumentException("$msg at offset $pos")

    /// Assumes '"' at pos. Unescaped strings return a substring with no StringBuilder.
    private fun parseString(): String {
        pos++
        val from = pos
        var i = pos
        while (i < n) {
            val c = s[i]
            if (c == '"') {
                pos = i + 1
                return s.substring(from, i)
            }
            if (c == '\\') return parseStringEscaped(from, i)
            i++
        }
        err("unterminated string")
    }

    private fun parseStringEscaped(from: Int, firstEsc: Int): String {
        val sb = StringBuilder()
        sb.append(s, from, firstEsc)
        var i = firstEsc
        while (i < n) {
            val c = s[i]
            if (c == '"') {
                pos = i + 1
                return sb.toString()
            }
            if (c == '\\' && i + 1 < n) {
                when (val e = s[i + 1]) {
                    '"' -> sb.append('"')
                    '\\' -> sb.append('\\')
                    '/' -> sb.append('/')
                    'b' -> sb.append('\b')
                    'f' -> sb.append('')
                    'n' -> sb.append('\n')
                    'r' -> sb.append('\r')
                    't' -> sb.append('\t')
                    'u' -> {
                        if (i + 5 < n) {
                            sb.append(s.substring(i + 2, i + 6).toInt(16).toChar())
                            i += 4
                        }
                    }
                    else -> sb.append(e)
                }
                i += 2
            } else {
                sb.append(c)
                i++
            }
        }
        err("unterminated string")
    }

    /// Manual number parse with an integer fast path; fractions/exponents fall back to toDouble().
    private fun num(): Double {
        val from = pos
        var i = pos
        if (i < n && (s[i] == '-' || s[i] == '+')) i++
        var isInt = true
        while (i < n) {
            val c = s[i]
            if (c in '0'..'9') {
                i++
            } else if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') {
                isInt = false
                i++
            } else break
        }
        pos = i
        if (isInt && i - from in 1..17) {
            var v = 0L
            var j = from
            var neg = false
            if (j < i && s[j] == '-') {
                neg = true
                j++
            } else if (j < i && s[j] == '+') {
                j++
            }
            while (j < i) {
                v = v * 10 + (s[j] - '0')
                j++
            }
            return (if (neg) -v else v).toDouble()
        }
        return s.substring(from, i).toDouble()
    }

    private fun lit() {
        while (pos < n && s[pos] in 'a'..'z') pos++
    }

    private fun boolVal(): Boolean {
        val v = peek() == 't'
        lit()
        return v
    }

    // Typed scalars that tolerate an explicit JSON null (decode as absent).
    private fun strOrNull(): String? {
        ws()
        return if (peek() == '"') parseString() else {
            skipValue()
            null
        }
    }

    private fun numOrNull(): Double? {
        ws()
        val c = peek()
        return if (c == '-' || c in '0'..'9') num() else {
            skipValue()
            null
        }
    }

    private fun boolOrNull(): Boolean? {
        ws()
        val c = peek()
        return if (c == 't' || c == 'f') boolVal() else {
            skipValue()
            null
        }
    }

    /// Skips any JSON value. Objects jump straight to end[k] via the pre-pass tables;
    /// unknown keys are skipped with no allocation.
    private fun skipValue() {
        ws()
        if (pos >= n) return
        when (s[pos]) {
            '"' -> parseString()
            '{' -> {
                val k = objIndexAt(pos)
                pos = end[k]
            }
            '[' -> {
                pos++
                ws()
                if (pos < n && s[pos] == ']') {
                    pos++
                    return
                }
                while (pos < n) {
                    skipValue()
                    ws()
                    if (pos < n && s[pos] == ',') {
                        pos++
                        continue
                    }
                    if (pos < n && s[pos] == ']') pos++
                    return
                }
            }
            't', 'f', 'n' -> lit()
            else -> num()
        }
    }

    private fun objIndexAt(p: Int): Int {
        var lo = 0
        var hi = objCount - 1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (start[mid] < p) lo = mid + 1
            else if (start[mid] > p) hi = mid - 1
            else return mid
        }
        err("no object at $p")
    }

    private inline fun objEntries(handle: (String) -> Unit) {
        // at '{'
        pos++
        ws()
        if (pos < n && s[pos] == '}') {
            pos++
            return
        }
        while (pos < n) {
            ws()
            if (pos >= n || s[pos] != '"') {
                skipValue()
                return
            }
            val key = parseString()
            ws()
            if (pos < n && s[pos] == ':') pos++
            handle(key)
            ws()
            if (pos < n && s[pos] == ',') {
                pos++
                continue
            }
            if (pos < n && s[pos] == '}') {
                pos++
                return
            }
            return
        }
    }

    private inline fun <T> arr(item: () -> T): List<T> {
        // at '['
        pos++
        val out = ArrayList<T>()
        ws()
        if (pos < n && s[pos] == ']') {
            pos++
            return out
        }
        while (pos < n) {
            ws()
            out.add(item())
            ws()
            if (pos < n && s[pos] == ',') {
                pos++
                continue
            }
            if (pos < n && s[pos] == ']') {
                pos++
                return out
            }
            return out
        }
        return out
    }

    private fun doubleArr(): List<Double> = arr {
        ws()
        num()
    }

    private fun intArr(): List<Int> = arr {
        ws()
        num().toInt()
    }

    private fun stringArr(): List<String> = arr {
        ws()
        if (peek() == '"') parseString() else {
            skipValue()
            ""
        }
    }

    private fun doubleArrOrNull(): List<Double>? {
        ws()
        return if (peek() == '[') doubleArr() else {
            skipValue()
            null
        }
    }

    // MARK: - Node parsing with reuse

    private fun parseNode(): MatchNode? {
        ws()
        if (pos >= n || s[pos] != '{') {
            skipValue()
            return null
        }
        val k = objIndexAt(pos)
        val key = hash[k] xor ((end[k] - start[k]).toLong() * PHI)
        val queue = prevTable[key]
        val prev = queue?.firstOrNull()
        if (prev != null) {
            queue.removeFirst()
            pos = end[k]
            // Re-record the whole subtree's entries so they survive the table swap,
            // consuming queue heads in the same pre-order they were produced in.
            for (subkey in prev.keys) {
                if (subkey == key) {
                    nextTable.getOrPut(subkey) { ArrayDeque() }.addLast(prev)
                    continue
                }
                val sq = prevTable[subkey] ?: continue
                val e = sq.firstOrNull() ?: continue
                sq.removeFirst()
                nextTable.getOrPut(subkey) { ArrayDeque() }.addLast(e)
            }
            // A changed ancestor must list the reused subtree too, or its next hit drops it.
            for (subkey in prev.keys) insertLog.add(subkey)
            return prev.node
        }
        val mark = insertLog.size
        val node = parseNodeObject()
        val cnt = insertLog.size - mark
        val keys = LongArray(cnt + 1)
        keys[0] = key
        for (i in 0 until cnt) keys[i + 1] = insertLog[mark + i]
        insertLog.add(key)
        nextTable.getOrPut(key) { ArrayDeque() }.addLast(Entry(node, keys))
        return node
    }

    private fun parseNodeList(): List<MatchNode> {
        // at '['
        pos++
        val out = ArrayList<MatchNode>()
        ws()
        if (pos < n && s[pos] == ']') {
            pos++
            return out
        }
        while (pos < n) {
            ws()
            parseNode()?.let { out.add(it) }
            ws()
            if (pos < n && s[pos] == ',') {
                pos++
                continue
            }
            if (pos < n && s[pos] == ']') {
                pos++
                return out
            }
            return out
        }
        return out
    }

    private fun parseNodeListOrNull(): List<MatchNode>? {
        ws()
        return if (peek() == '[') parseNodeList() else {
            skipValue()
            null
        }
    }

    // MARK: - Text / Button / small objects

    private fun parseText(): MatchText? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var key: String? = null
        var literal: String? = null
        var spans: List<MatchText>? = null
        var style: String? = null
        var tone: String? = null
        var color: String? = null
        var align: String? = null
        var maxLines: Int? = null
        var size: Double? = null
        var weight: String? = null
        var mono: Boolean? = null
        var fontFamily: String? = null
        var italic: Boolean? = null
        var tracking: Double? = null
        var leading: Double? = null
        var casing: String? = null
        var background: String? = null
        var radius: Double? = null
        var underline: Boolean? = null
        var strike: Boolean? = null
        var contentTransition: String? = null
        var minScale: Double? = null
        var selectable: Boolean? = null
        var markdown: Boolean? = null
        var timer: Double? = null
        var timerStyle: String? = null
        var gradient: String? = null
        var numv: List<Double>? = null
        var args: List<MatchTextArg>? = null
        var fallback: String? = null
        var action: String? = null
        objEntries { k ->
            when (k) {
                "k" -> key = strOrNull()
                "v" -> literal = strOrNull()
                "spans" -> {
                    ws()
                    spans = if (peek() == '[') arr { parseText() ?: MatchText() } else {
                        skipValue()
                        null
                    }
                }
                "s" -> style = strOrNull()
                "tone" -> tone = strOrNull()
                "color" -> color = strOrNull()
                "align" -> align = strOrNull()
                "ml" -> maxLines = numOrNull()?.toInt()
                "sz" -> size = numOrNull()
                "wt" -> weight = strOrNull()
                "mono" -> mono = boolOrNull()
                "ff" -> fontFamily = strOrNull()
                "it" -> italic = boolOrNull()
                "tk" -> tracking = numOrNull()
                "ld" -> leading = numOrNull()
                "cs" -> casing = strOrNull()
                "bg" -> background = strOrNull()
                "r" -> {
                    ws()
                    if (peek() == '[') skipValue() else radius = numOrNull()
                }
                "ul" -> underline = boolOrNull()
                "st" -> strike = boolOrNull()
                "ct" -> contentTransition = strOrNull()
                "ms" -> minScale = numOrNull()
                "sel" -> selectable = boolOrNull()
                "md" -> markdown = boolOrNull()
                "tm" -> timer = numOrNull()
                "ts" -> timerStyle = strOrNull()
                "gr" -> gradient = strOrNull()
                "n" -> numv = doubleArrOrNull()
                "args" -> {
                    ws()
                    args = if (peek() == '[') arr { parseTextArg() } else {
                        skipValue()
                        null
                    }
                }
                "d" -> fallback = strOrNull()
                "a" -> action = strOrNull()
                else -> skipValue()
            }
        }
        return MatchText(
            key = key, literal = literal, spans = spans, style = style, tone = tone,
            color = color, align = align, maxLines = maxLines, size = size, weight = weight,
            mono = mono, fontFamily = fontFamily, italic = italic, tracking = tracking,
            leading = leading, casing = casing, background = background, radius = radius,
            underline = underline, strike = strike, contentTransition = contentTransition,
            minScale = minScale, selectable = selectable, markdown = markdown, timer = timer,
            timerStyle = timerStyle, gradient = gradient, num = numv, args = args, fallback = fallback,
            action = action,
        )
    }

    private fun parseTextArg(): MatchTextArg {
        // Swift decodes in order: n ([Double]), v, k, i (as Double then Int), text.
        var numv: List<Double>? = null
        var lit: String? = null
        var key: String? = null
        var intv: Int? = null
        var text: MatchText? = null
        objEntries { k ->
            when (k) {
                "n" -> numv = doubleArrOrNull()
                "v" -> lit = strOrNull()
                "k" -> key = strOrNull()
                "i" -> intv = numOrNull()?.toInt()
                "text" -> text = parseText()
                else -> skipValue()
            }
        }
        val nv = numv
        val lv = lit
        val kv = key
        val iv = intv
        val tv = text
        return when {
            nv != null -> MatchTextArg.Num(nv)
            lv != null -> MatchTextArg.Literal(lv)
            kv != null -> MatchTextArg.Key(kv)
            iv != null -> MatchTextArg.IntArg(iv)
            tv != null -> MatchTextArg.TextArg(tv)
            else -> MatchTextArg.Literal("")
        }
    }

    private fun parseButton(): MatchButton {
        var action: String? = null
        var arg: String? = null
        var label: MatchText? = null
        var icon: String? = null
        var trailingIcon: String? = null
        var style: String? = null
        var lit: Boolean? = null
        var off: Boolean? = null
        var busy: Boolean? = null
        var fill: Boolean? = null
        var surface: String? = null
        var tone: String? = null
        var bg: String? = null
        var color: String? = null
        var border: String? = null
        var radius: Double? = null
        var w: Double? = null
        var h: Double? = null
        var pad: Double? = null
        var padX: Double? = null
        var padY: Double? = null
        var items: List<MatchButton>? = null
        var compact: Boolean? = null
        var menuStyle: String? = null
        var href: String? = null
        var share: MatchShareSpec? = null
        var holdMs: Double? = null
        var holdColor: String? = null
        var holdLabel: MatchText? = null
        var children: List<MatchNode>? = null
        objEntries { k ->
            when (k) {
                "a" -> action = strOrNull()
                "x" -> arg = strOrNull()
                "label" -> label = parseText()
                "i" -> icon = strOrNull()
                "ti" -> trailingIcon = strOrNull()
                "s" -> style = strOrNull()
                "lit" -> lit = boolOrNull()
                "off" -> off = boolOrNull()
                "busy" -> busy = boolOrNull()
                "fill" -> fill = boolOrNull()
                "sf" -> surface = strOrNull()
                "tone" -> tone = strOrNull()
                "bg" -> bg = strOrNull()
                "color" -> color = strOrNull()
                "bd" -> border = strOrNull()
                "r" -> {
                    ws()
                    if (peek() == '[') skipValue() else radius = numOrNull()
                }
                "w" -> w = numOrNull()
                "h" -> h = numOrNull()
                "pad" -> {
                    ws()
                    if (peek() == '[') skipValue() else pad = numOrNull()
                }
                "px" -> padX = numOrNull()
                "py" -> padY = numOrNull()
                "items" -> {
                    ws()
                    items = if (peek() == '[') arr { parseButton() } else {
                        skipValue()
                        null
                    }
                }
                "compact" -> compact = boolOrNull()
                "ms" -> menuStyle = strOrNull()
                "href" -> href = strOrNull()
                "shr" -> share = parseShare()
                "hm" -> holdMs = numOrNull()
                "hc" -> holdColor = strOrNull()
                "hl" -> holdLabel = parseText()
                "c" -> children = parseNodeListOrNull()
                else -> skipValue()
            }
        }
        return MatchButton(
            action = action, arg = arg, label = label, icon = icon, trailingIcon = trailingIcon,
            style = style, lit = lit, off = off, busy = busy, fill = fill, surface = surface,
            tone = tone, bg = bg, color = color, border = border, radius = radius, w = w, h = h,
            pad = pad, padX = padX, padY = padY, items = items, compact = compact,
            menuStyle = menuStyle, href = href, share = share, holdMs = holdMs,
            holdColor = holdColor, holdLabel = holdLabel, children = children,
        )
    }

    private fun parseButtonListOrNull(): List<MatchButton>? {
        ws()
        return if (peek() == '[') arr { parseButton() } else {
            skipValue()
            null
        }
    }

    private fun parseShare(): MatchShareSpec? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var text: String? = null
        var url: String? = null
        objEntries { k ->
            when (k) {
                "text" -> text = strOrNull()
                "url" -> url = strOrNull()
                else -> skipValue()
            }
        }
        return MatchShareSpec(text, url)
    }

    private fun parseEvents(): MatchEvents? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var lp: String? = null
        var dt: String? = null
        var ap: String? = null
        var dis: String? = null
        var dg: String? = null
        objEntries { k ->
            when (k) {
                "lp" -> lp = strOrNull()
                "dt" -> dt = strOrNull()
                "ap" -> ap = strOrNull()
                "dis" -> dis = strOrNull()
                "dg" -> dg = strOrNull()
                else -> skipValue()
            }
        }
        return MatchEvents(lp, dt, ap, dis, dg)
    }

    private fun parseSwipeActions(): MatchSwipeActions? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var l: List<MatchButton>? = null
        var t: List<MatchButton>? = null
        objEntries { k ->
            when (k) {
                "l" -> l = parseButtonListOrNull()
                "t" -> t = parseButtonListOrNull()
                else -> skipValue()
            }
        }
        return MatchSwipeActions(l, t)
    }

    private fun parseShadow(): MatchShadow? {
        ws()
        return when (peek()) {
            '"' -> {
                val preset = parseString()
                if (preset == "lifted") MatchShadow(10.0, 24.0, "rgba(0,0,0,0.38)")
                else MatchShadow(4.0, 12.0, "rgba(0,0,0,0.22)")
            }
            '{' -> {
                var y = 4.0
                var b = 12.0
                var c: String? = null
                objEntries { k ->
                    when (k) {
                        "y" -> y = numOrNull() ?: 4.0
                        "b" -> b = numOrNull() ?: 12.0
                        "c" -> c = strOrNull()
                        else -> skipValue()
                    }
                }
                MatchShadow(y, b, c)
            }
            else -> {
                skipValue()
                null
            }
        }
    }

    private fun parseFixedSize(): MatchFixedSize? {
        ws()
        return when (peek()) {
            't', 'f' -> {
                boolVal()
                MatchFixedSize.Both
            }
            '"' -> when (parseString()) {
                "h" -> MatchFixedSize.Horizontal
                "v" -> MatchFixedSize.Vertical
                else -> MatchFixedSize.Both
            }
            else -> {
                skipValue()
                null
            }
        }
    }

    private fun parseDialog(): MatchDialog? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var id = ""
        var title: MatchText? = null
        var body: MatchText? = null
        var style: String? = null
        var actions: List<MatchButton> = emptyList()
        var dismiss = ""
        objEntries { k ->
            when (k) {
                "id" -> id = strOrNull() ?: ""
                "title" -> title = parseText()
                "body" -> body = parseText()
                "s" -> style = strOrNull()
                "actions" -> actions = parseButtonListOrNull() ?: emptyList()
                "dismiss" -> dismiss = strOrNull() ?: ""
                else -> skipValue()
            }
        }
        return MatchDialog(id, title ?: MatchText(), body, style, actions, dismiss)
    }

    // MARK: - Node object

    private fun parseNodeObject(): MatchNode {
        // Universal
        var t = ""
        var id: String? = null
        var tone: String? = null

        // Modifier locals
        var hasMod = false
        var tapAction: String? = null
        var xStr: String? = null
        var flex: Int? = null
        var opacity: Double? = null
        var rotate: Double? = null
        var scale: Double? = null
        var clip: Boolean? = null
        var z: Double? = null
        var layer: String? = null
        var aspect: Double? = null
        var maxW: Double? = null
        var backdropBlur: Double? = null
        var padNum: Double? = null
        var padEdges: List<Double>? = null
        var padX: Double? = null
        var padY: Double? = null
        var w: Double? = null
        var h: Double? = null
        var minW: Double? = null
        var minH: Double? = null
        var maxH: Double? = null
        var fill: Boolean? = null
        var offsetX: Double? = null
        var offsetY: Double? = null
        var sfStr: String? = null
        var bg: String? = null
        var rNum: Double? = null
        var radiusCorners: List<Double>? = null
        var border: String? = null
        var bwNum: Double? = null
        var dashed: Boolean? = null
        var shadow: MatchShadow? = null
        var blurMod: Double? = null
        var hidden: Boolean? = null
        var offBool: Boolean? = null
        var a11yLabel: String? = null
        var a11yHint: String? = null
        var a11yHeading: Boolean? = null
        var a11yHidden: Boolean? = null
        var transition: String? = null
        var anim: String? = null
        var matchId: String? = null
        var on: MatchEvents? = null
        var contextMenu: List<MatchButton>? = null
        var swipeActions: MatchSwipeActions? = null
        var priority: Double? = null
        var fixedSize: MatchFixedSize? = null
        var ignoresSafeArea: String? = null
        var place: String? = null
        var scrollEffect: String? = null
        var popover: List<MatchNode>? = null
        var actionSheet: MatchDialog? = null
        var redacted: Boolean? = null
        var sensory: String? = null
        var badge: String? = null
        var tintMod: String? = null
        var hitTest: Boolean? = null
        var blend: String? = null
        var mask: String? = null
        var loop: String? = null
        var zoomIdMod: String? = null
        var linkUrlMod: String? = null
        var gesture: MatchGesture? = null

        // Kind locals (shared wire keys are captured once and fanned out by type,
        // matching Swift where node modifiers and the kind both decode the same key).
        var children: List<MatchNode>? = null
        var vStr: String? = null
        var vNum: Double? = null
        var msStr: String? = null
        var msNum: Double? = null
        var nNum: Double? = null
        var numArr: List<Double>? = null
        var itemsPos = -1

        var dir: String? = null
        var gap: Double? = null
        var align: String? = null
        var bleed: Boolean? = null
        var sec: Boolean? = null
        var disc: Boolean? = null
        var hd: MatchText? = null
        var ft: MatchText? = null
        var fit: String? = null
        var valign: String? = null
        var justify: String? = null

        var key: String? = null
        var spans: List<MatchText>? = null
        var style: String? = null
        var color: String? = null
        var mlInt: Int? = null
        var szNum: Double? = null
        var wt: String? = null
        var mono: Boolean? = null
        var ff: String? = null
        var italic: Boolean? = null
        var tk: Double? = null
        var ld: Double? = null
        var cs: String? = null
        var ul: Boolean? = null
        var stBool: Boolean? = null
        var ctStr: String? = null
        var sel: Boolean? = null
        var mdStr: String? = null
        var mdBool: Boolean? = null
        var tmNum: Double? = null
        var tsStr: String? = null
        var gr: String? = null
        var args: List<MatchTextArg>? = null
        var fallback: String? = null

        var label: MatchText? = null
        var icon: String? = null
        var ti: String? = null
        var lit: Boolean? = null
        var busy: Boolean? = null
        var compact: Boolean? = null
        var href: String? = null
        var share: MatchShareSpec? = null
        var hm: Double? = null
        var hc: String? = null
        var hl: MatchText? = null

        var ph: MatchText? = null
        var kindStr: String? = null
        var live: Boolean? = null
        var foc: Boolean? = null
        var minNum: Double? = null
        var maxNum: Double? = null
        var stepNum: Double? = null
        var ps: String? = null
        var sl: String? = null
        var ac: Boolean? = null
        var cap: String? = null
        var kd: Boolean? = null

        var onBool: Boolean? = null

        var url: String? = null
        var ini: String? = null
        var hue: Int? = null
        var rat: Double? = null
        var rot: Double? = null
        var cls: List<String>? = null
        var vv: Double? = null
        var ring: Boolean? = null
        var dot: Boolean? = null
        var blurInt: Int? = null
        var vec: String? = null

        var cols: List<Int>? = null
        var miw: Double? = null
        var snap: String? = null
        var pk: Double? = null
        var iw: String? = null
        var ix: Int? = null
        var ia: String? = null
        var hsep: Boolean? = null
        var fx: String? = null
        var anc: String? = null
        var sct: String? = null
        var da: String? = null
        var ma: String? = null

        var pts: List<Double>? = null
        var ser: List<MatchChartSeries>? = null
        var xl: List<String>? = null
        var yl: List<String>? = null
        var swp: Double? = null
        var grid: Int? = null
        var domArr: List<Double>? = null
        var domSeen = false
        var seg: List<MatchChartSegment>? = null
        var bnd: List<MatchChartBand>? = null
        var scl: List<String>? = null
        var ska: String? = null
        var ax: String? = null
        var area: Boolean? = null
        var sa: String? = null

        var slotName: String? = null
        var program: String? = null
        var state: String? = null
        var box: List<Double>? = null
        var props: Map<String, String>? = null

        objEntries { k ->
            when (k) {
                "t" -> t = strOrNull() ?: ""
                "id" -> id = strOrNull()
                "tone" -> tone = strOrNull()

                // Universal modifiers
                "a" -> {
                    tapAction = strOrNull()
                    hasMod = true
                }
                "x" -> xStr = strOrNull()
                "flex" -> {
                    flex = numOrNull()?.toInt()
                    hasMod = true
                }
                "op" -> {
                    opacity = numOrNull()
                    hasMod = true
                }
                "rt" -> {
                    rotate = numOrNull()
                    hasMod = true
                }
                "sc" -> {
                    scale = numOrNull()
                    hasMod = true
                }
                "clip" -> {
                    clip = boolOrNull()
                    hasMod = true
                }
                "z" -> {
                    z = numOrNull()
                    hasMod = true
                }
                "ly" -> {
                    layer = strOrNull()
                    hasMod = true
                }
                "ar" -> {
                    aspect = numOrNull()
                    hasMod = true
                }
                "mw" -> {
                    maxW = numOrNull()
                    hasMod = true
                }
                "bb" -> {
                    backdropBlur = numOrNull()
                    hasMod = true
                }
                "pad" -> {
                    ws()
                    if (peek() == '[') padEdges = doubleArr() else padNum = numOrNull()
                    hasMod = true
                }
                "px" -> {
                    padX = numOrNull()
                    hasMod = true
                }
                "py" -> {
                    padY = numOrNull()
                    hasMod = true
                }
                "w" -> {
                    w = numOrNull()
                    hasMod = true
                }
                "h" -> {
                    h = numOrNull()
                    hasMod = true
                }
                "nw" -> {
                    minW = numOrNull()
                    hasMod = true
                }
                "nh" -> {
                    minH = numOrNull()
                    hasMod = true
                }
                "mh" -> {
                    maxH = numOrNull()
                    hasMod = true
                }
                "fill" -> {
                    fill = boolOrNull()
                    hasMod = true
                }
                "ox" -> {
                    offsetX = numOrNull()
                    hasMod = true
                }
                "oy" -> {
                    offsetY = numOrNull()
                    hasMod = true
                }
                "sf" -> {
                    sfStr = strOrNull()
                    hasMod = true
                }
                "bg" -> {
                    bg = strOrNull()
                    hasMod = true
                }
                "r" -> {
                    ws()
                    if (peek() == '[') radiusCorners = doubleArr() else rNum = numOrNull()
                    hasMod = true
                }
                "bd" -> {
                    border = strOrNull()
                    hasMod = true
                }
                "bw" -> {
                    bwNum = numOrNull()
                    hasMod = true
                }
                "dash" -> {
                    dashed = boolOrNull()
                    hasMod = true
                }
                "sh" -> {
                    shadow = parseShadow()
                    hasMod = true
                }
                "bl" -> {
                    blurMod = numOrNull()
                    hasMod = true
                }
                "hid" -> {
                    hidden = boolOrNull()
                    hasMod = true
                }
                "off" -> {
                    offBool = boolOrNull()
                    hasMod = true
                }
                "al" -> {
                    a11yLabel = strOrNull()
                    hasMod = true
                }
                "ah" -> {
                    a11yHint = strOrNull()
                    hasMod = true
                }
                "ahd" -> {
                    a11yHeading = boolOrNull()
                    hasMod = true
                }
                "ahl" -> {
                    a11yHidden = boolOrNull()
                    hasMod = true
                }
                "tr" -> {
                    transition = strOrNull()
                    hasMod = true
                }
                "an" -> {
                    anim = strOrNull()
                    hasMod = true
                }
                "mg" -> {
                    matchId = strOrNull()
                    hasMod = true
                }
                "ev" -> {
                    on = parseEvents()
                    hasMod = true
                }
                "cm" -> {
                    contextMenu = parseButtonListOrNull()
                    hasMod = true
                }
                "sw" -> {
                    swipeActions = parseSwipeActions()
                    hasMod = true
                }
                "pri" -> {
                    priority = numOrNull()
                    hasMod = true
                }
                "fix" -> {
                    fixedSize = parseFixedSize()
                    hasMod = true
                }
                "ed" -> {
                    ignoresSafeArea = strOrNull()
                    hasMod = true
                }
                "pl" -> {
                    place = strOrNull()
                    hasMod = true
                }
                "se" -> {
                    scrollEffect = strOrNull()
                    hasMod = true
                }
                "pop" -> {
                    popover = parseNodeListOrNull()
                    hasMod = true
                }
                "as" -> {
                    actionSheet = parseDialog()
                    hasMod = true
                }
                "red" -> {
                    redacted = boolOrNull()
                    hasMod = true
                }
                "sen" -> {
                    sensory = strOrNull()
                    hasMod = true
                }
                "bdg" -> {
                    badge = strOrNull()
                    hasMod = true
                }
                "tnt" -> {
                    tintMod = strOrNull()
                    hasMod = true
                }
                "ht" -> {
                    hitTest = boolOrNull()
                    hasMod = true
                }
                "bm" -> {
                    blend = strOrNull()
                    hasMod = true
                }
                "mk" -> {
                    mask = strOrNull()
                    hasMod = true
                }
                "lp" -> {
                    loop = strOrNull()
                    hasMod = true
                }
                "zm" -> {
                    zoomIdMod = strOrNull()
                    hasMod = true
                }
                "lu" -> {
                    linkUrlMod = strOrNull()
                    hasMod = true
                }
                "gs" -> {
                    gesture = parseGesture()
                    if (gesture != null) hasMod = true
                }

                // Kind keys
                "dir" -> dir = strOrNull()
                "gap" -> gap = numOrNull()
                "align" -> align = strOrNull()
                "bleed" -> bleed = boolOrNull()
                "sec" -> sec = boolOrNull()
                "disc" -> disc = boolOrNull()
                "hd" -> hd = parseText()
                "ft" -> ft = parseText()
                "fit" -> fit = strOrNull()
                "va" -> valign = strOrNull()
                "justify" -> justify = strOrNull()
                "c" -> children = parseNodeListOrNull()
                "k" -> key = strOrNull()
                "v" -> {
                    ws()
                    when (peek()) {
                        '"' -> vStr = parseString()
                        'n' -> skipValue()
                        else -> vNum = numOrNull()
                    }
                }
                "spans" -> {
                    ws()
                    spans = if (peek() == '[') arr { parseText() ?: MatchText() } else {
                        skipValue()
                        null
                    }
                }
                "s" -> style = strOrNull()
                "color" -> color = strOrNull()
                "ml" -> mlInt = numOrNull()?.toInt()
                "sz" -> szNum = numOrNull()
                "wt" -> wt = strOrNull()
                "mono" -> mono = boolOrNull()
                "ff" -> ff = strOrNull()
                "it" -> italic = boolOrNull()
                "tk" -> tk = numOrNull()
                "ld" -> ld = numOrNull()
                "cs" -> cs = strOrNull()
                "ul" -> ul = boolOrNull()
                "st" -> stBool = boolOrNull()
                "ct" -> ctStr = strOrNull()
                "ms" -> {
                    ws()
                    if (peek() == '"') msStr = parseString() else msNum = numOrNull()
                }
                "sel" -> sel = boolOrNull()
                "md" -> {
                    ws()
                    when (peek()) {
                        '"' -> mdStr = parseString()
                        't', 'f' -> mdBool = boolVal()
                        else -> skipValue()
                    }
                }
                "tm" -> {
                    ws()
                    tmNum = numOrNull()
                }
                "ts" -> tsStr = strOrNull()
                "gr" -> gr = strOrNull()
                "n" -> {
                    ws()
                    if (peek() == '[') numArr = doubleArr() else nNum = numOrNull()
                }
                "args" -> {
                    ws()
                    args = if (peek() == '[') arr { parseTextArg() } else {
                        skipValue()
                        null
                    }
                }
                "d" -> fallback = strOrNull()
                "label" -> label = parseText()
                "i" -> icon = strOrNull()
                "ti" -> ti = strOrNull()
                "lit" -> lit = boolOrNull()
                "busy" -> busy = boolOrNull()
                "compact" -> compact = boolOrNull()
                "href" -> href = strOrNull()
                "shr" -> share = parseShare()
                "hm" -> hm = numOrNull()
                "hc" -> hc = strOrNull()
                "hl" -> hl = parseText()
                "items" -> {
                    itemsPos = pos
                    skipValue()
                }
                "ph" -> ph = parseText()
                "kind" -> kindStr = strOrNull()
                "live" -> live = boolOrNull()
                "foc" -> foc = boolOrNull()
                "min" -> minNum = numOrNull()
                "max" -> maxNum = numOrNull()
                "step" -> stepNum = numOrNull()
                "ps" -> ps = strOrNull()
                "sl" -> sl = strOrNull()
                "ac" -> ac = boolOrNull()
                "cap" -> cap = strOrNull()
                "kd" -> kd = boolOrNull()
                "on" -> onBool = boolOrNull()
                "url" -> url = strOrNull()
                "ini" -> ini = strOrNull()
                "hue" -> hue = numOrNull()?.toInt()
                "rat" -> rat = numOrNull()
                "rot" -> rot = numOrNull()
                "cls" -> {
                    ws()
                    cls = if (peek() == '[') stringArr() else {
                        skipValue()
                        null
                    }
                }
                "vv" -> vv = numOrNull()
                "ring" -> ring = boolOrNull()
                "dot" -> dot = boolOrNull()
                "blur" -> blurInt = numOrNull()?.toInt()
                "vec" -> vec = strOrNull()
                "cols" -> {
                    ws()
                    cols = if (peek() == '[') intArr() else {
                        skipValue()
                        null
                    }
                }
                "miw" -> miw = numOrNull()
                "snap" -> snap = strOrNull()
                "pk" -> pk = numOrNull()
                "iw" -> iw = strOrNull()
                "ix" -> ix = numOrNull()?.toInt()
                "ia" -> ia = strOrNull()
                "hsep" -> hsep = boolOrNull()
                "fx" -> fx = strOrNull()
                "anc" -> anc = strOrNull()
                "sct" -> sct = strOrNull()
                "da" -> da = strOrNull()
                "ma" -> ma = strOrNull()
                "pts" -> pts = doubleArrOrNull()
                "ser" -> {
                    ws()
                    ser = if (peek() == '[') arr { parseChartSeries() } else {
                        skipValue()
                        null
                    }
                }
                "xl" -> {
                    ws()
                    xl = if (peek() == '[') stringArr() else {
                        skipValue()
                        null
                    }
                }
                "yl" -> {
                    ws()
                    yl = if (peek() == '[') stringArr() else {
                        skipValue()
                        null
                    }
                }
                "swp" -> swp = numOrNull()
                "grid" -> grid = numOrNull()?.toInt()
                "dom" -> {
                    ws()
                    domSeen = true
                    when (peek()) {
                        '[' -> domArr = doubleArr()
                        '"' -> parseString()
                        else -> skipValue()
                    }
                }
                "ax" -> ax = strOrNull()
                "area" -> area = boolOrNull()
                "sa" -> sa = strOrNull()
                "seg" -> {
                    ws()
                    seg = if (peek() == '[') arr { parseChartSegment() }.filterNotNull() else {
                        skipValue()
                        null
                    }
                }
                "bnd" -> {
                    ws()
                    bnd = if (peek() == '[') arr { parseChartBand() }.filterNotNull() else {
                        skipValue()
                        null
                    }
                }
                "scl" -> {
                    ws()
                    scl = if (peek() == '[') stringArr() else {
                        skipValue()
                        null
                    }
                }
                "ska" -> ska = strOrNull()
                "slot" -> slotName = strOrNull()
                "cv" -> program = strOrNull()
                "state" -> state = strOrNull()
                "box" -> box = doubleArrOrNull()
                "p" -> props = parseStringMap()
                else -> skipValue()
            }
        }

        // Deferred type-dependent reparse of the items array (MatchButton vs MatchChoiceItem).
        var buttonItems: List<MatchButton>? = null
        var choiceItems: List<MatchChoiceItem>? = null
        if (itemsPos >= 0) {
            val save = pos
            pos = itemsPos
            ws()
            if (peek() == '[') {
                if (t == "input") {
                    choiceItems = arr { parseChoiceItem() }
                } else {
                    buttonItems = arr { parseButton() }
                }
            }
            pos = save
        }

        val mods = if (!hasMod) null else MatchNodeModifiers(
            tap = tapAction?.let { MatchTap(it, xStr ?: "") },
            flex = flex, opacity = opacity, rotate = rotate, scale = scale, clip = clip,
            z = z, layer = layer, aspect = aspect, maxW = maxW, backdropBlur = backdropBlur,
            pad = padNum, padEdges = padEdges, padX = padX, padY = padY,
            w = w, h = h, minW = minW, minH = minH, maxH = maxH,
            fill = fill, offsetX = offsetX, offsetY = offsetY,
            surface = sfStr, bg = bg, radius = rNum, radiusCorners = radiusCorners,
            border = border, borderWidth = bwNum, dashed = dashed, shadow = shadow, blur = blurMod,
            hidden = hidden, disabled = offBool,
            a11yLabel = a11yLabel, a11yHint = a11yHint, a11yHeading = a11yHeading, a11yHidden = a11yHidden,
            transition = transition, anim = anim, matchId = matchId,
            on = on, contextMenu = contextMenu, swipeActions = swipeActions,
            priority = priority, fixedSize = fixedSize, ignoresSafeArea = ignoresSafeArea, place = place,
            scrollEffect = scrollEffect, popover = popover, actionSheet = actionSheet, redacted = redacted,
            sensory = sensory, badge = badge, tint = tintMod,
            hitTest = hitTest, blend = blend, mask = mask, loop = loop, zoomId = zoomIdMod, linkUrl = linkUrlMod, gesture = gesture,
        )

        val kind: MatchNodeKind = when (t) {
            "stack" -> MatchNodeKind.Stack(
                MatchStack(
                    dir = dir, gap = gap, align = align,
                    pad = padNum, padX = padX, padY = padY,
                    surface = sfStr, bg = bg, radius = rNum, w = w, h = h,
                    border = border, borderWidth = bwNum, dashed = dashed, bleed = bleed,
                    fill = fill, offsetX = offsetX, offsetY = offsetY,
                    isSection = sec, disclosure = disc, sectionHeader = hd, sectionFooter = ft,
                    children = children,
                )
            )
            "row" -> MatchNodeKind.Row(
                MatchRow(
                    gap = gap, fit = fit, valign = valign, justify = justify,
                    pad = padNum, padX = padX, padY = padY,
                    surface = sfStr, bg = bg, radius = rNum, border = border, borderWidth = bwNum,
                    w = w, h = h, fill = fill, offsetX = offsetX, offsetY = offsetY,
                    children = children,
                )
            )
            "text" -> MatchNodeKind.Text(
                MatchText(
                    key = key, literal = vStr, spans = spans, style = style, tone = tone,
                    color = color, align = align, maxLines = mlInt, size = szNum, weight = wt,
                    mono = mono, fontFamily = ff, italic = italic, tracking = tk, leading = ld,
                    casing = cs, background = bg, radius = rNum, underline = ul, strike = stBool,
                    contentTransition = ctStr, minScale = msNum, selectable = sel, markdown = mdBool,
                    timer = tmNum, timerStyle = tsStr, gradient = gr,
                    num = numArr, args = args, fallback = fallback,
                )
            )
            "button" -> MatchNodeKind.Button(
                MatchButton(
                    action = tapAction, arg = xStr, label = label, icon = icon, trailingIcon = ti,
                    style = style, lit = lit, off = offBool, busy = busy, fill = fill,
                    surface = sfStr, tone = tone, bg = bg, color = color, border = border,
                    radius = rNum, w = w, h = h, pad = padNum, padX = padX, padY = padY,
                    items = buttonItems, compact = compact, menuStyle = msStr, href = href,
                    share = share, holdMs = hm, holdColor = hc, holdLabel = hl, children = children,
                )
            )
            "input" -> MatchNodeKind.Input(
                MatchInput(
                    label = label, placeholder = ph, value = vStr, kind = kindStr,
                    off = offBool, live = live, focus = foc, min = minNum, max = maxNum, step = stepNum,
                    items = choiceItems, pickStyle = ps, submitLabel = sl,
                    contentType = ctStr, autoCorrect = ac, autoCap = cap, keyboardDone = kd,
                    bg = bg, color = color, radius = rNum?.toInt(), size = szNum?.toInt(),
                )
            )
            "toggle" -> MatchNodeKind.Toggle(
                MatchToggle(on = onBool ?: false, label = label ?: MatchText(), off = offBool)
            )
            "image" -> MatchNodeKind.Image(
                MatchImage(
                    url = url, icon = icon, sfSymbol = sfStr, initials = ini, hue = hue,
                    fit = fit, fill = fill, ratio = rat, w = w, h = h, size = szNum,
                    radius = rNum, rot = rot, color = color, colors = cls,
                    mode = mdStr, effect = fx, variableValue = vv, ring = ring, dot = dot,
                    blur = blurInt, weight = wt, vec = vec,
                )
            )
            "list" -> MatchNodeKind.ListNode(
                MatchList(
                    dir = dir, cols = cols, minItemW = miw, gap = gap, snap = snap, peek = pk,
                    itemWidth = iw, index = ix, indexAction = ia, style = style,
                    sticky = stBool, hideSeparator = hsep, effect = fx, anchor = anc,
                    scrollTo = sct, deleteAction = da, moveAction = ma, children = children,
                )
            )
            "chart" -> MatchNodeKind.Chart(
                MatchChart(
                    kind = kindStr, value = vNum, points = pts, series = ser,
                    xLabels = xl, yLabels = yl, h = h, size = szNum, strokeWidth = bwNum,
                    sweep = swp, color = color, bg = bg, grid = grid, dot = dot,
                    domain = when {
                        domArr != null && (domArr?.size ?: 0) >= 2 -> MatchChartDomain.Range(domArr!![0], domArr!![1])
                        domSeen -> MatchChartDomain.Padded
                        else -> null
                    },
                    axis = ax, area = area, selectAction = sa, children = children,
                    segments = seg, bands = bnd, scrubLabels = scl, scrubAction = ska,
                )
            )
            "slot" -> MatchNodeKind.Slot(
                MatchSlot(
                    name = slotName ?: "", label = label, state = state, form = xStr,
                    value = nNum, box = box, props = props,
                )
            )
            "canvas" -> MatchNodeKind.Canvas(MatchCanvas(program = program ?: "", children = children))
            else -> MatchNodeKind.Unknown(t)
        }
        return MatchNode(kind, id, tone, mods)
    }

    private fun parseChartSeries(): MatchChartSeries {
        var name: String? = null
        var points: List<Double> = emptyList()
        var color: String? = null
        objEntries { k ->
            when (k) {
                "name" -> name = strOrNull()
                "points" -> points = doubleArrOrNull() ?: emptyList()
                "color" -> color = strOrNull()
                else -> skipValue()
            }
        }
        return MatchChartSeries(name, points, color)
    }

    private fun parseChartSegment(): MatchChartSegment? {
        ws()
        if (peek() != '{') { skipValue(); return null }
        var f: Int? = null
        var t: Int? = null
        var c: String? = null
        var d: Boolean? = null
        objEntries { k ->
            when (k) {
                "f" -> f = numOrNull()?.toInt()
                "t" -> t = numOrNull()?.toInt()
                "c" -> c = strOrNull()
                "d" -> d = boolOrNull()
                else -> skipValue()
            }
        }
        return if (f != null && t != null && c != null) MatchChartSegment(f!!, t!!, c!!, d) else null
    }

    private fun parseChartBand(): MatchChartBand? {
        ws()
        if (peek() != '{') { skipValue(); return null }
        var f: Double? = null
        var t: Double? = null
        var c: String? = null
        var l: String? = null
        objEntries { k ->
            when (k) {
                "f" -> f = numOrNull()
                "t" -> t = numOrNull()
                "c" -> c = strOrNull()
                "l" -> l = strOrNull()
                else -> skipValue()
            }
        }
        return if (f != null && t != null) MatchChartBand(f!!, t!!, c, l) else null
    }

    private fun parseChoiceItem(): MatchChoiceItem {
        var x = ""
        var label: MatchText? = null
        var on: Boolean? = null
        objEntries { k ->
            when (k) {
                "x" -> x = strOrNull() ?: ""
                "label" -> label = parseText()
                "on" -> on = boolOrNull()
                else -> skipValue()
            }
        }
        return MatchChoiceItem(x, label ?: MatchText(), on)
    }

    private fun parseStringMap(): Map<String, String>? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        val out = LinkedHashMap<String, String>()
        objEntries { k ->
            out[k] = strOrNull() ?: ""
        }
        return out
    }

    // MARK: - Vectors

    private fun parseVecPaint(): MatchVecPaint? {
        ws()
        return when (peek()) {
            '"' -> {
                val str = parseString()
                if (str == "c") MatchVecPaint.Current else MatchVecPaint.Color(str)
            }
            'n' -> {
                skipValue()
                null
            }
            else -> MatchVecPaint.Gradient(num().toInt())
        }
    }

    private fun parseVector(): MatchVector? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var vb: List<Double> = emptyList()
        var paths: List<MatchVecPath> = emptyList()
        var gradients: List<MatchVecGradient>? = null
        objEntries { k ->
            when (k) {
                "vb" -> vb = doubleArrOrNull() ?: emptyList()
                "p" -> {
                    ws()
                    paths = if (peek() == '[') arr { parseVecPath() } else {
                        skipValue()
                        emptyList()
                    }
                }
                "g" -> {
                    ws()
                    gradients = if (peek() == '[') arr { parseVecGradient() } else {
                        skipValue()
                        null
                    }
                }
                else -> skipValue()
            }
        }
        return MatchVector(vb, paths, gradients)
    }

    private fun parseVecPath(): MatchVecPath {
        var d = ""
        var fill: MatchVecPaint? = null
        var stroke: MatchVecPaint? = null
        var strokeWidth: Double? = null
        var lineCap: String? = null
        var lineJoin: String? = null
        var miterLimit: Double? = null
        var dash: List<Double>? = null
        var fillRule: String? = null
        var opacity: Double? = null
        objEntries { k ->
            when (k) {
                "d" -> d = strOrNull() ?: ""
                "f" -> fill = parseVecPaint()
                "s" -> stroke = parseVecPaint()
                "sw" -> strokeWidth = numOrNull()
                "lc" -> lineCap = strOrNull()
                "lj" -> lineJoin = strOrNull()
                "ml" -> miterLimit = numOrNull()
                "da" -> dash = doubleArrOrNull()
                "fr" -> fillRule = strOrNull()
                "o" -> opacity = numOrNull()
                else -> skipValue()
            }
        }
        return MatchVecPath(d, fill, stroke, strokeWidth, lineCap, lineJoin, miterLimit, dash, fillRule, opacity)
    }

    private fun parseVecGradient(): MatchVecGradient {
        var kind = ""
        var x1: Double? = null
        var y1: Double? = null
        var x2: Double? = null
        var y2: Double? = null
        var cx: Double? = null
        var cy: Double? = null
        var r: Double? = null
        var fx: Double? = null
        var fy: Double? = null
        var stops: List<MatchVecStop> = emptyList()
        var matrix: List<Double>? = null
        objEntries { k ->
            when (k) {
                "k" -> kind = strOrNull() ?: ""
                "x1" -> x1 = numOrNull()
                "y1" -> y1 = numOrNull()
                "x2" -> x2 = numOrNull()
                "y2" -> y2 = numOrNull()
                "cx" -> cx = numOrNull()
                "cy" -> cy = numOrNull()
                "r" -> r = numOrNull()
                "fx" -> fx = numOrNull()
                "fy" -> fy = numOrNull()
                "st" -> {
                    ws()
                    stops = if (peek() == '[') arr {
                        // MatchVecStop is an unkeyed [offset, color] pair.
                        ws()
                        if (peek() == '[') {
                            pos++
                            ws()
                            val off = num()
                            ws()
                            if (peek() == ',') pos++
                            ws()
                            val col = if (peek() == '"') parseString() else ""
                            ws()
                            if (peek() == ']') pos++
                            MatchVecStop(off, col)
                        } else {
                            skipValue()
                            MatchVecStop(0.0, "")
                        }
                    } else {
                        skipValue()
                        emptyList()
                    }
                }
                "m" -> matrix = doubleArrOrNull()
                else -> skipValue()
            }
        }
        return MatchVecGradient(kind, x1, y1, x2, y2, cx, cy, r, fx, fy, stops, matrix)
    }

    // MARK: - Screen-level objects

    private fun parseSheet(): MatchSheet? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var id = ""
        var title: MatchText? = null
        var bg: String? = null
        var bleed: Boolean? = null
        var detents: List<MatchSheetDetent>? = null
        var cover: Boolean? = null
        var dismissDisabled: Boolean? = null
        var cornerRadius: Double? = null
        var body: List<MatchNode> = emptyList()
        var foot: List<MatchNode> = emptyList()
        var dismiss = ""
        objEntries { k ->
            when (k) {
                "id" -> id = strOrNull() ?: ""
                "title" -> title = parseText()
                "bg" -> bg = strOrNull()
                "bleed" -> bleed = boolOrNull()
                "dt" -> {
                    ws()
                    detents = if (peek() == '[') arr {
                        ws()
                        val c = peek()
                        when {
                            c == '"' -> if (parseString() == "medium") MatchSheetDetent.Medium else MatchSheetDetent.Large
                            c == '-' || c in '0'..'9' -> MatchSheetDetent.Fraction(num())
                            else -> {
                                skipValue()
                                MatchSheetDetent.Large
                            }
                        }
                    } else {
                        skipValue()
                        null
                    }
                }
                "cv" -> cover = boolOrNull()
                "dd" -> dismissDisabled = boolOrNull()
                "cr" -> cornerRadius = numOrNull()
                "body" -> body = parseNodeListOrNull() ?: emptyList()
                "foot" -> foot = parseNodeListOrNull() ?: emptyList()
                "dismiss" -> dismiss = strOrNull() ?: ""
                else -> skipValue()
            }
        }
        return MatchSheet(id, title, bg, bleed, detents, cover, dismissDisabled, cornerRadius, body, foot, dismiss)
    }

    private fun parseToolbar(): MatchToolbar? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var lead: List<MatchNode>? = null
        var trail: List<MatchNode>? = null
        var bottom: List<MatchNode>? = null
        objEntries { k ->
            when (k) {
                "l" -> lead = parseNodeListOrNull()
                "t" -> trail = parseNodeListOrNull()
                "b" -> bottom = parseNodeListOrNull()
                else -> skipValue()
            }
        }
        return MatchToolbar(lead, trail, bottom)
    }

    private fun parseSearch(): MatchSearch? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var value = ""
        var prompt: MatchText? = null
        var action = ""
        objEntries { k ->
            when (k) {
                "v" -> value = strOrNull() ?: ""
                "ph" -> prompt = parseText()
                "a" -> action = strOrNull() ?: ""
                else -> skipValue()
            }
        }
        return MatchSearch(value, prompt, action)
    }

    private fun parsePage(): MatchPage? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var id = ""
        var title: MatchText? = null
        var titleMode: String? = null
        var toolbar: MatchToolbar? = null
        var bg: String? = null
        var bleed: Boolean? = null
        var backAction: String? = null
        var zoomId: String? = null
        var refreshAction: String? = null
        var layout: String? = null
        var body: List<MatchNode> = emptyList()
        var foot: List<MatchNode>? = null
        objEntries { k ->
            when (k) {
                "id" -> id = strOrNull() ?: ""
                "tt" -> title = parseText()
                "tm" -> titleMode = strOrNull()
                "tb" -> toolbar = parseToolbar()
                "bg" -> bg = strOrNull()
                "bleed" -> bleed = boolOrNull()
                "back" -> backAction = strOrNull()
                "zm" -> zoomId = strOrNull()
                "rf" -> refreshAction = strOrNull()
                "lay" -> layout = strOrNull()
                "body" -> body = parseNodeListOrNull() ?: emptyList()
                "foot" -> foot = parseNodeListOrNull()
                else -> skipValue()
            }
        }
        return MatchPage(id, title, titleMode, toolbar, bg, bleed, backAction, zoomId, body, foot, refreshAction, layout)
    }

    private fun parseTabItem(): MatchTabItem? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var x = ""
        var label: MatchText? = null
        var icon = ""
        var badge: String? = null
        var a11yLabel: String? = null
        objEntries { k ->
            when (k) {
                "x" -> x = strOrNull() ?: ""
                "label" -> label = parseText()
                "i" -> icon = strOrNull() ?: ""
                "badge" -> badge = strOrNull()
                "al" -> a11yLabel = strOrNull()
                else -> skipValue()
            }
        }
        return MatchTabItem(x, label ?: MatchText(), icon, badge, a11yLabel)
    }

    private fun parseScreen(): MatchScreen {
        ws()
        if (peek() != '{') err("screen is not an object")
        var v = 1
        var lead: MatchNode? = null
        var peekL: List<MatchNode> = emptyList()
        var body: List<MatchNode> = emptyList()
        var foot: List<MatchNode> = emptyList()
        var vecs: Map<String, MatchVector>? = null
        var dialog: MatchDialog? = null
        var sheet: MatchSheet? = null
        var bg: String? = null
        var footFloat: Boolean? = null
        var anim: Boolean? = null
        var bleed: Boolean? = null
        var scheme: String? = null
        var tint: String? = null
        var back: MatchNode? = null
        var fit: Boolean? = null
        var layout: String? = null
        var head: List<MatchNode> = emptyList()
        var scrollYAction: String? = null
        var scrollStep: Double? = null
        var barOver: Double? = null
        var title: MatchText? = null
        var titleMode: String? = null
        var backAction: String? = null
        var toolbar: MatchToolbar? = null
        var search: MatchSearch? = null
        var refreshAction: String? = null
        var pages: List<MatchPage>? = null
        var tabs: List<MatchTabItem>? = null
        var tab: String? = null
        var tabAction: String? = null
        var widget: MatchWidgetMeta? = null
        objEntries { k ->
            when (k) {
                "v" -> v = numOrNull()?.toInt() ?: 1
                "lead" -> lead = parseNode()
                "peek" -> peekL = parseNodeListOrNull() ?: emptyList()
                "body" -> body = parseNodeListOrNull() ?: emptyList()
                "foot" -> foot = parseNodeListOrNull() ?: emptyList()
                "vecs" -> {
                    ws()
                    if (peek() == '{') {
                        val map = LinkedHashMap<String, MatchVector>()
                        objEntries { name ->
                            parseVector()?.let { map[name] = it }
                        }
                        vecs = if (map.isEmpty()) null else map
                    } else skipValue()
                }
                "dialog" -> dialog = parseDialog()
                "sheet" -> sheet = parseSheet()
                "bg" -> bg = strOrNull()
                "footFloat" -> footFloat = boolOrNull()
                "anim" -> anim = boolOrNull()
                "bleed" -> bleed = boolOrNull()
                "scheme" -> scheme = strOrNull()
                "tint" -> tint = strOrNull()
                "back" -> back = parseNode()
                "fit" -> fit = boolOrNull()
                "lay" -> layout = strOrNull()
                "head" -> head = parseNodeListOrNull() ?: emptyList()
                "sy" -> scrollYAction = strOrNull()
                "ss" -> scrollStep = numOrNull()
                "bo" -> barOver = numOrNull()
                "tt" -> title = parseText()
                "tm" -> titleMode = strOrNull()
                "ba" -> backAction = strOrNull()
                "tb" -> toolbar = parseToolbar()
                "sr" -> search = parseSearch()
                "rf" -> refreshAction = strOrNull()
                "pg" -> {
                    ws()
                    pages = if (peek() == '[') arr { parsePage() ?: MatchPage("", body = emptyList()) } else {
                        skipValue()
                        null
                    }
                }
                "tabs" -> {
                    ws()
                    tabs = if (peek() == '[') arr { parseTabItem() ?: MatchTabItem("", MatchText(), "") } else {
                        skipValue()
                        null
                    }
                }
                "tab" -> tab = strOrNull()
                "ta" -> tabAction = strOrNull()
                "widget" -> widget = parseWidgetMeta()
                else -> skipValue()
            }
        }
        return MatchScreen(
            v = v, lead = lead, peek = peekL, body = body, foot = foot, vecs = vecs,
            dialog = dialog, sheet = sheet, bg = bg, footFloat = footFloat, anim = anim,
            bleed = bleed, scheme = scheme, tint = tint, back = back, fit = fit,
            layout = layout, head = head, scrollYAction = scrollYAction, scrollStep = scrollStep,
            barOver = barOver, title = title, titleMode = titleMode, backAction = backAction, toolbar = toolbar,
            search = search, refreshAction = refreshAction, pages = pages, tabs = tabs,
            tab = tab, tabAction = tabAction, widget = widget,
        )
    }

    private fun parseWidgetMeta(): MatchWidgetMeta? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var url: String? = null
        var refreshMinutes: Double? = null
        var accent: String? = null
        var families: List<String>? = null
        var pad: Double? = null
        var family: String? = null
        objEntries { k ->
            when (k) {
                "url" -> url = strOrNull()
                "refreshMinutes" -> refreshMinutes = numOrNull()
                "accent" -> accent = strOrNull()
                "families" -> {
                    ws()
                    families = if (peek() == '[') arr { strOrNull() ?: "" }.filter { it.isNotEmpty() } else {
                        skipValue()
                        null
                    }
                }
                "pad" -> pad = numOrNull()
                "family" -> family = strOrNull()
                else -> skipValue()
            }
        }
        return MatchWidgetMeta(
            url = url,
            refreshMinutes = refreshMinutes,
            accent = accent,
            families = families,
            pad = pad,
            family = family,
        )
    }

    // MARK: - Generic value parsing (for tests)

    internal fun parseAnyValue(): Any? {
        ws()
        return when (peek()) {
            '{' -> {
                val map = LinkedHashMap<String, Any?>()
                objEntries { k ->
                    map[k] = parseAnyValue()
                }
                map
            }
            '[' -> arr { parseAnyValue() }
            '"' -> parseString()
            't' -> {
                lit()
                true
            }
            'f' -> {
                lit()
                false
            }
            'n' -> {
                lit()
                null
            }
            else -> num()
        }
    }

    private fun parseGesture(): MatchGesture? {
        ws()
        if (peek() != '{') {
            skipValue()
            return null
        }
        var g = MatchGesture()
        objEntries { k ->
            when (k) {
                "d" -> g = g.copy(axis = strOrNull())
                "b" -> g = g.copy(bounds = doubleArrOrNull())
                "nr" -> g = g.copy(noRubber = boolOrNull() == true)
                "sn" -> g = g.copy(snap = doubleArrOrNull())
                "e" -> g = g.copy(end = strOrNull())
                "p" -> g = g.copy(pinch = doubleArrOrNull())
                "r" -> g = g.copy(rotate = boolOrNull() == true)
                "at" -> g = g.copy(at = doubleArrOrNull())
                "ms" -> g = g.copy(every = numOrNull())
                "on" -> g = g.copy(events = strOrNull())
                "a" -> g = g.copy(action = strOrNull())
                else -> skipValue()
            }
        }
        return g
    }
}

private const val FNV_BASIS: Long = -3750763034362895579L // 0xcbf29ce484222325
private const val FNV_PRIME: Long = 1099511628211L // 0x100000001b3
private const val PHI: Long = -7046029254386353131L // 0x9e3779b97f4a7c15

private fun sm64(z0: Long): Long {
    var z = z0
    z = (z xor (z ushr 30)) * -4658895280553007687L // 0xbf58476d1ce4e5b9
    z = (z xor (z ushr 27)) * -7723592293110705685L // 0x94d049bb133111eb
    return z xor (z ushr 31)
}
