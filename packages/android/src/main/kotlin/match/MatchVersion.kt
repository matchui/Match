package match

/**
 * Dotted versions ("1.25", "0.1.55") and ranges over them (">=1.25 <1.27"): what a bundle's
 * `requires.app` is written in. The rules are `packages/jsx/version-range.mjs`; this, the Swift
 * twin (MUVersion.swift) and the server all run `packages/jsx/test/version-range.vectors.json`.
 */
object MatchVersion {
    /** A segment is a number when it is 1 to 9 ASCII digits; anything else counts as 0. */
    private fun segment(part: String): Int? =
        if (part.length in 1..9 && part.all { it in '0'..'9' }) part.toInt() else null

    /** The first four segments; a missing or non-numeric one is 0. Surrounding whitespace is ignored. */
    internal fun parse(version: String): IntArray {
        val out = IntArray(4)
        version.trim().split('.').take(4).forEachIndexed { i, part -> out[i] = segment(part) ?: 0 }
        return out
    }

    private fun compare(l: IntArray, r: IntArray): Int {
        for (i in 0 until 4) if (l[i] != r[i]) return if (l[i] < r[i]) -1 else 1
        return 0
    }

    /** -1, 0 or 1. */
    fun compare(a: String, b: String): Int = compare(parse(a), parse(b))

    private val operators = listOf(">=", "<=", ">", "<", "=")
    private val whitespace = Regex("\\s+")

    /** A range's comparators (none: any version), or null when the range is malformed. Inside a
     *  range a version is strict: 1 to 4 segments, each 1 to 9 digits. */
    private fun comparators(range: String): List<Pair<String, IntArray>>? {
        val text = range.trim()
        if (text.isEmpty() || text == "*") return emptyList()
        val out = ArrayList<Pair<String, IntArray>>()
        for (token in text.split(whitespace)) {
            val op = operators.firstOrNull { token.startsWith(it) }.orEmpty()
            val version = token.substring(op.length)
            val parts = version.split('.')
            if (parts.size !in 1..4 || parts.any { segment(it) == null }) return null
            out += op.ifEmpty { "=" } to parse(version)
        }
        return out
    }

    /** Whether [range] is empty, `*`, or a list of well-formed comparators. */
    fun isValid(range: String): Boolean = comparators(range) != null

    /** Whether [version] meets every comparator of [range]. An empty range or `*` takes any
     *  version; a malformed range takes none. */
    fun satisfies(version: String, range: String): Boolean {
        val all = comparators(range) ?: return false
        val v = parse(version)
        return all.all { (op, want) ->
            val order = compare(v, want)
            when (op) {
                ">=" -> order >= 0
                "<=" -> order <= 0
                ">" -> order > 0
                "<" -> order < 0
                else -> order == 0
            }
        }
    }
}
