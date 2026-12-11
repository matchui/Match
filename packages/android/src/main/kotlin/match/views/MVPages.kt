package match.views

import android.widget.Toast
import match.MatchScreen
import match.MatchSlot
import match.MatchSubject
import match.MatchVerbs

// Any screen's part as a page pushed on the app host's back stack: the push twin of MatchSheets. The
// bundle draws the whole page (its `<Screen title onBack>` is the page's title bar and back) and works
// through verbs, answered with `request()`. Bundles open pages with `page.open` and close the one they
// are in with `page.close`, so a new page ships as a bundle alone. It opens screens with the core and
// the look the app gave MatchSheets.install. The twin of MatchUIKit's MUPages.
//
// `web.open` is here too: a URL in the app's own in-app browser, which the app registers with
// [MatchPages.installWeb], so a bundle needs no app-specific web page of its own.

object MatchPages {
    private var push: (MVPageSource) -> Unit = {}
    private var pop: () -> Unit = {}
    /** The pages `page.open` pushed that are still on the stack, newest last. */
    private val pages = ArrayList<Opened>()

    /**
     * Lets bundles open pages (`page.open`, `page.close` join the host's caps). [push] puts a Match page
     * drawing the source on the app host's stack (its back pops it); [pop] takes the top page off.
     * Call after MatchSheets.install.
     */
    fun install(push: (MVPageSource) -> Unit, pop: () -> Unit) {
        this.push = push
        this.pop = pop
        MatchVerbs.register("page.open") { call ->
            // `screen` (default: the caller's), `part`, `facts` (JSON), and the subject:
            // `kind` + `id` (+ any other field), else the caller's.
            val screen = call.str("screen").ifEmpty { call.screenId }
            val kind = call.str("kind")
            val id = call.str("id")
            val reserved = setOf("screen", "part", "facts", "kind", "id")
            val subject = if (kind.isNotEmpty() && id.isNotEmpty()) {
                MatchSubject(kind, id, call.fields.filterKeys { it !in reserved })
            } else call.subject
            open(screen, call.str("part"), call.str("facts").ifEmpty { "{}" }, subject)
        }
        MatchVerbs.register("page.close") { call ->
            // Pops the page the calling screen is in, when it is the newest one `page.open` pushed;
            // `key` / `text`: a toast after.
            val last = pages.lastOrNull() ?: return@register
            if (last.source.screenId != call.screenId) return@register
            this.pop()
            val msg = MatchSheets.toastText(call.str("key"), call.str("text"))
            if (msg.isNotEmpty()) Toast.makeText(call.context.applicationContext, msg, Toast.LENGTH_LONG).show()
        }
    }

    /** Lets bundles open a URL in the app's in-app browser (`web.open` with `url`, optional `title`). */
    fun installWeb(open: (context: android.content.Context, url: String, title: String) -> Unit) {
        MatchVerbs.register("web.open") { call ->
            val url = call.str("url")
            val scheme = runCatching { android.net.Uri.parse(url).scheme?.lowercase() }.getOrNull()
            if (scheme == "https" || scheme == "http") open(call.context, url, call.str("title"))
        }
    }

    /** Pushes [screen]'s [part] as a page on the app host's stack. */
    fun open(screen: String, part: String = "", factsJson: String = "{}", subject: MatchSubject? = null) {
        val make = MatchSheets.makeCore ?: return
        val a = MatchSheets.activity() ?: return
        val source = MVScreenSource(a, screen, part, factsJson, subject, { make(a, screen) }, MatchSheets.toastText)
        val opened = Opened(source)
        pages += opened
        push(opened)
    }

    /** The page's source, off the list once the page is gone. */
    private class Opened(val source: MVScreenSource) : MVPageSource {
        override fun start(show: (MatchScreen) -> Unit) = source.start(show)
        override fun tap(action: String, arg: String) = source.tap(action, arg)
        override fun slot(s: MatchSlot, old: android.view.View?): android.view.View? = source.slot(s, old)
        override fun stop() {
            MatchPages.pages.remove(this)
            source.stop()
        }
    }
}
