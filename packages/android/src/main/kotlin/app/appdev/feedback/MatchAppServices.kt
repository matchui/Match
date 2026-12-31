package app.appdev.feedback

import android.app.Application
import android.content.Context
import android.net.Uri
import match.MatchDevLiveReload
import match.MatchMonitor
import match.MatchPatchStore
import match.MatchSession
import org.json.JSONObject

/**
 * What every Match app has from its first build: live reload (debug builds only), shake-to-send feedback and monitoring.
 *
 *     // Application.onCreate
 *     MatchAppServices.start(this, feedbackKey = "fb_…", debug = BuildConfig.DEBUG, engine = MatchQuickJs::boot)
 *     // the activity's onCreate and onNewIntent
 *     if (MatchAppServices.open(this, intent.data)) return   // onNewIntent; in onCreate go on
 *
 * - **Live reload**: a debug build runs the screens of `match live` on the developer's Mac once its link
 *   (`<application id>://dev-live-reload?url=…`) was opened. With `debug = false` there is none of it.
 * - **Feedback**: shaking the phone opens the sheet. Reports go to [start]'s server; from a debug build on live reload they
 *   go to the Mac. Without a key the shake does nothing, except on live reload.
 * - **Monitoring**: crashes (sent at the next launch) and problems in the screens ([MatchMonitor]) go the same way.
 *
 * docs/DEV_SERVER.md
 */
object MatchAppServices {
    private var key = ""
    private var home = ""
    private var shakes = true

    /** [engine] runs a screen's code (`MatchQuickJs::boot`). [scheme] is the link's scheme in the debug manifest; the application id unless the app names another. */
    fun start(
        app: Application, feedbackKey: String, feedbackServer: String = "https://appdev.agent4.xyz", debug: Boolean,
        engine: (code: String, id: String) -> MatchSession?, scheme: String = app.packageName,
    ) {
        // without a validator the patch store refuses every bundle, live reload's too
        MatchPatchStore.validator = { code, id -> engine(code, id)?.let { s -> try { s.screenJson().isNotEmpty() } catch (e: Exception) { false } finally { s.close() } } ?: false }
        key = feedbackKey
        home = feedbackServer
        shakes = AppDevFeedback.shakeEnabled
        AppDevFeedback.reportTransform = ::withScreen
        MatchMonitor.onProblem = { kind, screen, message ->
            AppDevFeedback.reportProblem("[Auto Problem Report] $kind${if (screen.isEmpty()) "" else " in $screen"}\n${message.take(1500)}")
        }
        MatchDevLiveReload.allowed = debug
        MatchDevLiveReload.scheme = scheme
        MatchDevLiveReload.onServerChange = { feedback(app, it) }
        feedback(app, if (MatchDevLiveReload.isEnabled(app)) MatchDevLiveReload.serverUrl(app) else null)
        MatchDevLiveReload.startIfEnabled(app)
    }

    /** Takes live reload's link; false for every other one, and always in a release build. */
    fun open(context: Context, uri: Uri?): Boolean = MatchDevLiveReload.handleDeepLink(context.applicationContext, uri)

    /** The dev server takes reports under any key. */
    private fun feedback(app: Application, mac: String?) {
        val use = if (key.isEmpty() && mac != null) "fb_dev" else key
        AppDevFeedback.shakeEnabled = shakes && use.isNotEmpty()
        if (use.isNotEmpty()) AppDevFeedback.start(app, use, mac ?: home)
    }

    /** Says which screen a report is about. */
    private fun withScreen(report: JSONObject): JSONObject {
        MatchDevLiveReload.attachContext(report)
        val screen = MatchMonitor.screen
        if (!report.has("matchContext") && screen.isNotEmpty())
            report.put("matchContext", JSONObject().put("screenId", screen).put("sourceFile", MatchDevLiveReload.sourceFile(screen)))
        return report
    }
}
