package match

/** A single spoken label is safe only when grouping won't hide a separate control. */
internal fun MatchNode.combinedTapLabel(): String? {
    if (tap == null || (kind !is MatchNodeKind.Row && kind !is MatchNodeKind.Stack)) return null
    val words = mutableListOf<String>()
    fun collect(n: MatchNode): Boolean {
        if (n.hidden == true || n.a11yHidden == true || n.opacity == 0.0) return true
        if (n !== this && (n.tap != null || n.on != null || !n.contextMenu.isNullOrEmpty())) return false
        val start = words.size
        when (val k = n.kind) {
            is MatchNodeKind.Text -> {
                if (k.v.selectable == true) return false
                k.v.renderedString.takeIf { it.isNotBlank() }?.let { words.add(it) }
            }
            is MatchNodeKind.Image -> Unit
            is MatchNodeKind.Row -> if (!k.v.children.orEmpty().all(::collect)) return false
            is MatchNodeKind.Stack -> if (k.v.disclosure == true || !k.v.children.orEmpty().all(::collect)) return false
            else -> return false
        }
        n.a11yLabel?.takeIf { it.isNotBlank() }?.let {
            words.subList(start, words.size).clear()
            words.add(it)
        }
        return true
    }
    return if (collect(this) && words.isNotEmpty()) words.joinToString(", ") else null
}
