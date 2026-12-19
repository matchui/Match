package match.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.widget.RemoteViews
import match.MatchScreen

/**
 * Base [AppWidgetProvider] for Match JSX home screen widgets on Android.
 *
 * Minimal Android integration (~12 lines):
 * ```kotlin
 * class TodayWidgetProvider : MatchWidgetProvider() {
 *     override val widgetId = "today_widget"
 *     override val rootLayoutId = R.layout.match_widget_root
 *     override val imageViewId = R.id.match_widget_image
 *     override fun placeholder(family: MatchWidgetFamily) = myPlaceholderScreen(family)
 * }
 * ```
 */
abstract class MatchWidgetProvider : AppWidgetProvider() {
    /** Identifier matching the Match widget bundle ID used in [MatchWidgetStore.save]. */
    abstract val widgetId: String

    /** Layout resource containing the widget root `ImageView` (e.g. `R.layout.match_widget_root`). */
    abstract val rootLayoutId: Int

    /** View ID of the `ImageView` inside [rootLayoutId] (e.g. `R.id.match_widget_image`). */
    abstract val imageViewId: Int

    /** Fallback [MatchScreen] rendered when no snapshot has been saved yet. */
    open fun placeholder(family: MatchWidgetFamily): MatchScreen? = null

    /** Override to handle interactive widget action broadcasts (`ACTION_MATCH_WIDGET_TAP`). */
    open fun onWidgetAction(context: Context, appWidgetId: Int, action: String, arg: String) {}

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_MATCH_WIDGET_TAP) {
            val appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            val actionName = intent.getStringExtra(EXTRA_MATCH_ACTION).orEmpty()
            val arg = intent.getStringExtra(EXTRA_MATCH_ARG).orEmpty()
            if (actionName.isNotEmpty()) {
                onWidgetAction(context, appWidgetId, actionName, arg)
            }
            return
        }
        super.onReceive(context, intent)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            renderWidget(context, appWidgetManager, id, appWidgetManager.getAppWidgetOptions(id))
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        renderWidget(context, appWidgetManager, appWidgetId, newOptions)
    }

    private fun renderWidget(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        options: Bundle?,
    ) {
        val minW = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)?.takeIf { it > 0 } ?: 170
        val minH = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)?.takeIf { it > 0 } ?: 170
        val family = MatchWidgetFamily.fromDp(minW, minH)

        val store = MatchWidgetStore(context)
        val screen = store.load(widgetId, family)
            ?: store.load(widgetId, MatchWidgetFamily.SMALL)
            ?: placeholder(family)
            ?: return

        val nightMask = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        val systemDark = nightMask == Configuration.UI_MODE_NIGHT_YES
        val isDark = when (screen.scheme) {
            "light" -> false
            "dark" -> true
            else -> systemDark
        }

        val renderer = MatchWidgetCanvasRenderer(context)
        val bitmap = renderer.render(screen, widthDp = minW, heightDp = minH, isDark = isDark)

        val views = RemoteViews(context.packageName, rootLayoutId)
        views.setImageViewBitmap(imageViewId, bitmap)

        val rootUrl = screen.widget?.url
        if (!rootUrl.isNullOrBlank()) {
            val viewIntent = Intent(Intent.ACTION_VIEW, Uri.parse(rootUrl)).apply {
                setPackage(context.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pi = PendingIntent.getActivity(
                context,
                appWidgetId,
                viewIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(imageViewId, pi)
        }

        manager.updateAppWidget(appWidgetId, views)
    }

    companion object {
        const val ACTION_MATCH_WIDGET_TAP = "match.widget.ACTION_TAP"
        const val EXTRA_MATCH_ACTION = "match_action"
        const val EXTRA_MATCH_ARG = "match_arg"
    }
}
