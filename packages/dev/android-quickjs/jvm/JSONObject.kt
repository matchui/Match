package org.json

/** For a plain JVM: the one function zipline's MatchQuickJs.kt uses, written as Android's is, so it costs about the same. */
object JSONObject {
    @JvmStatic fun quote(s: String): String {
        val out = StringBuilder(s.length + 16).append('"')
        for (c in s) when (c) {
            '"', '\\', '/' -> out.append('\\').append(c)
            '\t' -> out.append("\\t")
            '\b' -> out.append("\\b")
            '\n' -> out.append("\\n")
            '\r' -> out.append("\\r")
            '\u000C' -> out.append("\\f")
            else -> if (c.code <= 0x1F) out.append(String.format("\\u%04x", c.code)) else out.append(c)
        }
        return out.append('"').toString()
    }
}
