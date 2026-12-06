// Android-only APIs the renderer touches for avatar pictures and clock
// times. A picture avatar draws its initials (no network in a render); a
// clock time uses the JVM's short time format for the locale.
package com.onlytrails.util

object AppClock {
    fun time(epochMs: Long): String =
        java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, com.onlytrails.ui.i18n.I18n.locale)
            .format(java.util.Date(epochMs)).replace(' ', '\u00A0')
}
