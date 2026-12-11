import UIKit

// Any screen's part as a native page pushed on the current navigation stack: the push twin of
// `MUSheets`. The bundle draws the whole page (its `<Screen title onBack>` is the bar's title and back,
// its foot stays pinned) and works through verbs, answered with `request()`. Bundles open pages with
// `page.open` and close the one they are in with `page.close`, so a new page ships as a bundle alone.
// It opens screens with the core and the look the app gave `MUSheets.install`.
//
// `web.open` is here too: a URL in the app's own in-app browser, which the app registers with
// `MUPages.installWeb`, so a bundle needs no app-specific web page of its own.

@MainActor
public enum MUPages {
    /// Lets bundles open pages (`page.open`, `page.close` join the host's caps). Call after `MUSheets.install`.
    public static func install() {
        MUVerbs.register("page.open") { call in
            // `screen` (default: the caller's), `part`, `facts` (JSON), and the subject: `kind` + `id`
            // (+ any other field), else the caller's.
            let screen = call.str("screen").isEmpty ? call.screenId : call.str("screen")
            var subject = call.subject
            let kind = call.str("kind"), id = call.str("id")
            if !kind.isEmpty, !id.isEmpty {
                let reserved: Set<String> = ["screen", "part", "facts", "kind", "id"]
                subject = MUSubject(kind: kind, id: id, fields: call.fields.filter { !reserved.contains($0.key) })
            }
            open(screen: screen, part: call.str("part"), factsJSON: call.str("facts").isEmpty ? "{}" : call.str("facts"),
                 subject: subject, from: call.presenter)
        }
        MUVerbs.register("page.close") { call in
            // Pops the page the calling screen is in (or closes it when it was presented); `key` / `text`: a toast after.
            guard let page = call.presenter else { return }
            close(page, toast: MUHost.toastText(call.str("key"), call.str("text")))
        }
    }

    /// Lets bundles open a URL in the app's in-app browser (`web.open` with `url`, optional `title`).
    /// `open` gets an http(s) URL, the title (may be empty) and the controller to present from.
    public static func installWeb(_ open: @escaping (_ url: URL, _ title: String, _ from: UIViewController?) -> Void) {
        MUVerbs.register("web.open") { call in
            guard let url = URL(string: call.str("url")), let scheme = url.scheme?.lowercased(),
                  scheme == "https" || scheme == "http" else { return }
            open(url, call.str("title"), call.presentingController)
        }
    }

    /// Opens `screen`'s `part` as a page: pushed on the navigation stack `presenter` is in (the top
    /// controller's when nil), or presented in a navigation controller of its own with the push motion.
    @discardableResult
    public static func open(screen: String, part: String = "", factsJSON: String = "{}", subject: MUSubject? = nil,
                            from presenter: UIViewController? = nil) -> UIViewController? {
        guard let makeCore = MUSheets.makeCore,
              let caller = presenter ?? UIApplication.shared.muTopViewController else { return nil }
        let top = caller.mu_top
        let driver = MUScreenDriver(screenId: screen, factsJSON: factsJSON, part: part, makeCore: { makeCore(screen) })
        driver.subject = subject
        var o = MUSheets.options()
        o.chrome = .navigationBar
        o.pinnedFoot = true
        let page = MUPushedPage(driver: driver, options: o)
        // The caller's own stack while nothing covers it, else a stack that is on top (a sheet's).
        if let nav = (top === caller ? caller.navigationController : nil) ?? (top as? UINavigationController) {
            nav.pushViewController(page, animated: true)
            return page
        }
        let nav = UINavigationController(rootViewController: page)
        nav.view.backgroundColor = o.background ?? .systemBackground
        page.fallbackBack = { [weak nav] in nav?.dismiss(animated: true) }
        MUPushTransition().attach(to: nav)
        top.present(nav, animated: true)
        return nav
    }

    /// Takes `page` off its stack: popped when something is under it, else its presentation closed.
    static func close(_ page: UIViewController, toast: String) {
        let done: (UIViewController?) -> Void = { host in
            if !toast.isEmpty, let view = host?.mu_top.view { MUVerbs.presentToast(toast, on: view) }
        }
        if let nav = page.navigationController, let i = nav.viewControllers.firstIndex(of: page), i > 0 {
            nav.popToViewController(nav.viewControllers[i - 1], animated: true)
            done(nav)
            return
        }
        let root = page.navigationController ?? page
        guard let under = root.presentingViewController else { return }
        under.dismiss(animated: true) { done(under) }
    }
}

/// A page `page.open` pushed: it shows the navigation bar (its title and back) on a stack that hides it,
/// and gives the stack back as it found it when it leaves.
private final class MUPushedPage: MUPageController {
    private var barWasHidden: Bool?

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard let nav = navigationController else { return }
        if barWasHidden == nil { barWasHidden = nav.isNavigationBarHidden }
        nav.setNavigationBarHidden(false, animated: animated)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isMovingFromParent, barWasHidden == true { navigationController?.setNavigationBarHidden(true, animated: animated) }
    }
}
