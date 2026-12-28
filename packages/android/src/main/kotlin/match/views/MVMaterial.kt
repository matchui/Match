package match.views

/** A look for an app that brings none of its own: neutral surfaces and ink for one scheme, the engine's own type,
 *  Match's looks and icons. An app's bridge starts here, then sets its colours ([MVTheme.tones], then
 *  [MVTheme.applyStandardLooks]), type and icons. Pictures of an app without a bridge are drawn with it. */
fun MVTheme.Companion.material(dark: Boolean): MVTheme = MVTheme().apply {
    light = !dark
    fun c(light: Long, night: Long) = (if (dark) night else light).toInt()
    tones = mapOf(
        "background" to c(0xFFF2F2F7, 0xFF0B0C10), "bg" to c(0xFFF2F2F7, 0xFF0B0C10),
        "raised" to c(0xFFFFFFFF, 0xFF1C1D22), "line" to c(0x1F000000, 0x2EFFFFFF),
        "ink" to c(0xFF111111, 0xFFF5F5F7), "primary" to c(0xFF111111, 0xFFF5F5F7),
        "soft" to c(0xFF3C3C43, 0xFFD1D1D6),
        "dim" to c(0xFF6B6B70, 0xFF9A9AA0), "secondary" to c(0xFF6B6B70, 0xFF9A9AA0), "tertiary" to c(0xFF6B6B70, 0xFF9A9AA0),
    )
    val blue = c(0xFF007AFF, 0xFF0A84FF)
    tint = blue
    tones = tones + mapOf("blue" to blue, "accent" to blue)
    fills = listOf("green", "red", "orange", "amber", "blue", "violet", "slate").mapNotNull { name -> MV.tone(this, name)?.let { name to (it to android.graphics.Color.WHITE) } }.toMap() +
        ("ink" to (tones.getValue("ink") to tones.getValue("background"))) + ("" to (blue to android.graphics.Color.WHITE))
    applyStandardLooks()
    // a button is as wide as its words, as the iPhone's standard one is, unless the screen says `fill`
    for (name in listOf("primary", "glass-prominent", "glass", "outline", "cancel")) buttonLooks[name]?.fillsWidth = false
    textStyles = emptyMap()
    icon = MVIcons::path
}

/** The screen's own tint (`<Screen tint>`) over a look: switches, sliders, prominent buttons and the open tab take it. */
fun MVTheme.wearTint(color: Int) {
    tint = color
    tones = tones + ("accent" to color)
    fills = fills + ("" to (color to android.graphics.Color.WHITE))
    colorCache.clear(); gradientCache.clear()
}
