package match.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import match.MatchScreen
import match.MatchWireDecoder

/**
 * Snapshot store for Match home screen widgets on Android.
 *
 * The host app renders its Match JSX widget bundle for each family (`small`, `medium`, `large`)
 * and calls [save], then [requestUpdate] to push fresh wire JSON to all active instances of the
 * app's [MatchWidgetProvider].
 */
class MatchWidgetStore(
    private val context: Context,
    prefsName: String = DEFAULT_PREFS_NAME,
) {
    private val prefs = context.applicationContext.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    private fun key(widgetId: String, family: MatchWidgetFamily): String =
        "match.widget.$widgetId.${family.wireName}"

    fun save(widgetId: String, family: MatchWidgetFamily, screenJson: String) {
        prefs.edit().putString(key(widgetId, family), screenJson).apply()
    }

    fun loadJson(widgetId: String, family: MatchWidgetFamily): String? =
        prefs.getString(key(widgetId, family), null)

    fun load(widgetId: String, family: MatchWidgetFamily): MatchScreen? {
        val raw = loadJson(widgetId, family) ?: return null
        return runCatching { MatchWireDecoder.decodeScreen(raw) }.getOrNull()
    }

    fun clear(widgetId: String) {
        val ed = prefs.edit()
        for (fam in MatchWidgetFamily.entries) {
            ed.remove(key(widgetId, fam))
        }
        ed.apply()
    }

    companion object {
        const val DEFAULT_PREFS_NAME = "match_widget_snapshots"

        /** Ask Android's [AppWidgetManager] to re-render all widgets backed by [providerClass]. */
        fun requestUpdate(context: Context, providerClass: Class<out MatchWidgetProvider>) {
            val appCtx = context.applicationContext
            val manager = AppWidgetManager.getInstance(appCtx)
            val ids = manager.getAppWidgetIds(ComponentName(appCtx, providerClass))
            if (ids.isEmpty()) return
            val intent = Intent(appCtx, providerClass).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            }
            appCtx.sendBroadcast(intent)
        }
    }
}
