package match

import java.text.NumberFormat
import java.util.Locale

/** App-supplied localization and unit hooks for formatting `MatchText` wire values directly inside Match Core. */
class MVLocale(
    val tr: (String, Array<out Any>) -> String,
    val hasKey: (String) -> Boolean = { true },
    val locale: () -> Locale = { Locale.getDefault() },
    val formatTemplate: (String, Array<out Any>) -> String = { tpl, args ->
        if (args.isEmpty()) tpl else runCatching { String.format(locale(), tpl, *args) }.getOrDefault(tpl)
    },
    val formatTime: (Long) -> String,
    val unitKey: (Int) -> String?,
    val isPercentUnit: (Int) -> Boolean = { false },
    val arrivedKey: String = "navigate.arrived",
)

/** Formats Match wire numbers (`[kind, value, decimals, unit]`) and `MatchText` trees in the app's locale and units. */
object MVFormat {
    private const val NBSP = '\u00A0'
    private var loc: MVLocale? = null

    fun install(locale: MVLocale) {
        loc = locale
        MatchText.resolver = { text(it) }
    }

    fun clock(seconds: Double): String {
        val s = if (seconds.isFinite()) seconds.toLong().coerceAtLeast(0) else 0
        val h = s / 3600
        val m = (s % 3600) / 60
        val ss = s % 60
        return if (h > 0) "%d:%02d:%02d".format(Locale.ROOT, h, m, ss) else "%d:%02d".format(Locale.ROOT, m, ss)
    }

    /** Formats a wire number tuple `[kind, value, decimals, unit]`. Kind: 0=number, 1=clock, 2=time, 3=dash, 4=arrived. */
    fun numParts(kind: Int, value: Double, decimals: Int, unitCode: Int): Pair<String, String> {
        val l = loc ?: return "" to ""
        val unit = l.unitKey(unitCode)?.let { l.tr(it, emptyArray()) }.orEmpty()
        return when (kind) {
            0 -> {
                val f = NumberFormat.getNumberInstance(l.locale()).apply {
                    minimumFractionDigits = decimals.coerceAtLeast(0)
                    maximumFractionDigits = decimals.coerceAtLeast(0)
                }
                f.format(value) to unit
            }
            1 -> clock(value) to unit
            2 -> l.formatTime((value * 1000).toLong()) to ""
            4 -> l.tr(l.arrivedKey, emptyArray()) to ""
            3 -> "—" to ""
            else -> "" to ""
        }
    }

    fun num(n: List<Double>): String {
        if (n.size < 4) return ""
        val kind = n[0].toInt()
        val unitCode = n[3].toInt()
        val (v, u) = numParts(kind, n[1], n[2].toInt(), unitCode)
        return when {
            u.isEmpty() -> v
            loc?.isPercentUnit(unitCode) == true -> v + u
            else -> "$v$NBSP$u"
        }
    }

    fun text(t: MatchText): String {
        t.num?.let { return num(it) }
        if (!t.spans.isNullOrEmpty()) return t.spans.joinToString("") { text(it) }
        val key = t.key ?: return t.literal.orEmpty()
        val l = loc ?: return key
        val args: Array<Any> = t.args.orEmpty().map { a ->
            when (a) {
                is MatchTextArg.Num -> num(a.v)
                is MatchTextArg.Literal -> a.v
                is MatchTextArg.Key -> l.tr(a.v, emptyArray())
                is MatchTextArg.IntArg -> a.v.toLong().coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong()).toInt()
                is MatchTextArg.TextArg -> text(a.v)
            }
        }.toTypedArray()
        val fallback = t.fallback
        return if (fallback != null && !l.hasKey(key)) l.formatTemplate(fallback, args) else l.tr(key, args)
    }
}
