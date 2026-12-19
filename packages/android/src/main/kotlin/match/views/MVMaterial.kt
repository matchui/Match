package match.views

/** A look for an app that brings none of its own: neutral surfaces and ink for one scheme, the engine's own type,
 *  Match's looks and icons. An app's bridge starts here, then sets its colours ([MVTheme.tones], then
 *  [MVTheme.applyStandardLooks]), type and icons. Pictures of an app without a bridge are drawn with it. */
fun MVTheme.Companion.material(dark: Boolean): MVTheme = MVTheme().apply {
    fun c(light: Long, night: Long) = (if (dark) night else light).toInt()
    tones = mapOf(
        "background" to c(0xFFF2F2F7, 0xFF0B0C10), "bg" to c(0xFFF2F2F7, 0xFF0B0C10),
        "raised" to c(0xFFFFFFFF, 0xFF1C1D22), "line" to c(0x1F000000, 0x2EFFFFFF),
        "ink" to c(0xFF111111, 0xFFF5F5F7), "primary" to c(0xFF111111, 0xFFF5F5F7),
        "soft" to c(0xFF3C3C43, 0xFFD1D1D6),
        "dim" to c(0xFF6B6B70, 0xFF9A9AA0), "secondary" to c(0xFF6B6B70, 0xFF9A9AA0), "tertiary" to c(0xFF6B6B70, 0xFF9A9AA0),
    )
    applyStandardLooks()
    textStyles = emptyMap()
    icon = MVIcons::path
}
