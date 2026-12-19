package match.widget

/**
 * Cross-platform Match home screen widget family identifiers.
 * Wire names match `WidgetFamily` in `packages/jsx/runtime/types.ts` and `MatchWidgetFamily` on iOS.
 */
enum class MatchWidgetFamily(
    val wireName: String,
    val defaultWidthDp: Int,
    val defaultHeightDp: Int,
) {
    SMALL("small", 170, 170),
    MEDIUM("medium", 364, 170),
    LARGE("large", 364, 378),
    EXTRA_LARGE("extra-large", 560, 378);

    companion object {
        fun fromWireName(name: String?): MatchWidgetFamily =
            entries.firstOrNull { it.wireName == name } ?: SMALL

        /**
         * Classify Android `AppWidgetManager` bounding dimensions (dp) into the closest Match widget family.
         * Standard Android launcher cells are roughly ~70–85 dp per column/row:
         * - <= 220w x <= 220h -> SMALL (2x2)
         * - > 220w x <= 220h  -> MEDIUM (4x2)
         * - <= 480w x > 220h  -> LARGE (4x4)
         * - > 480w x > 220h   -> EXTRA_LARGE (tablet wide)
         */
        fun fromDp(widthDp: Int, heightDp: Int): MatchWidgetFamily = when {
            widthDp > 480 && heightDp > 220 -> EXTRA_LARGE
            heightDp > 220 -> LARGE
            widthDp > 220 -> MEDIUM
            else -> SMALL
        }
    }
}
