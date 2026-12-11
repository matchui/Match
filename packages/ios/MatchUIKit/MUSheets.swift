import UIKit

// Any screen's part as a native sheet, with no controller of the app's own: the bundle draws the
// whole sheet (its `<Screen title onBack>` is the bar's title and close, its foot stays pinned) and
// does its work through verbs, answered with `request()`. The app installs this once with how to
// open a screen's core and the page look; bundles then open sheets with `sheet.open` and close the
// one they are in with `sheet.close`, so a new sheet ships as a bundle alone.

@MainActor
public enum MUSheets {
    /// The app's core for a screen id (its bundle cascade); nil until `install`.
    /// `MUPages` opens its pages with the same core and look.
    static private(set) var makeCore: ((String) -> any MatchCoreSession)?
    /// How a sheet's page is laid out and painted (theme, padding, `background`: the sheet surface).
    static private(set) var options: () -> MUPageOptions = { MUPageOptions() }

    /// Lets bundles open sheets (`sheet.open`, `sheet.close` join the host's caps).
    public static func install(makeCore: @escaping (String) -> any MatchCoreSession,
                               options: @escaping () -> MUPageOptions) {
        self.makeCore = makeCore
        self.options = options
        MUVerbs.register("sheet.open") { call in
            // `screen` (default: the caller's), `part`, `detents` ("medium,large", "large", "0.4"),
            // `facts` (JSON), and the subject: `kind` + `id` (+ any other field), else the caller's.
            let screen = call.str("screen").isEmpty ? call.screenId : call.str("screen")
            var subject = call.subject
            let kind = call.str("kind"), id = call.str("id")
            if !kind.isEmpty, !id.isEmpty {
                let reserved: Set<String> = ["screen", "part", "detents", "facts", "kind", "id"]
                subject = MUSubject(kind: kind, id: id, fields: call.fields.filter { !reserved.contains($0.key) })
            }
            present(screen: screen, part: call.str("part"), factsJSON: call.str("facts").isEmpty ? "{}" : call.str("facts"),
                    subject: subject, detents: call.str("detents"), from: call.presentingController)
        }
        MUVerbs.register("sheet.close") { call in
            // Closes the sheet (or modal page) the calling screen is in; `key` / `text`: a toast after.
            guard let page = call.presenter else { return }
            let root = page.navigationController ?? page
            guard let under = root.presentingViewController else { return }
            let msg = MUHost.toastText(call.str("key"), call.str("text"))
            under.dismiss(animated: true) {
                if !msg.isEmpty, let host = under.mu_top.view { MUVerbs.presentToast(msg, on: host) }
            }
        }
    }

    /// Opens `screen`'s `part` as a page sheet over `presenter` (the top controller when nil).
    /// `detents`: comma-separated `medium`, `large` or a fraction of the height; default medium and large.
    @discardableResult
    public static func present(screen: String, part: String = "", factsJSON: String = "{}", subject: MUSubject? = nil,
                               detents: String = "", from presenter: UIViewController? = nil) -> UIViewController? {
        guard let makeCore, let host = (presenter ?? UIApplication.shared.muTopViewController)?.mu_top else { return nil }
        let driver = MUScreenDriver(screenId: screen, factsJSON: factsJSON, part: part, makeCore: { makeCore(screen) })
        driver.subject = subject
        var o = options()
        o.chrome = .sheet
        o.pinnedFoot = true
        let page = MUPageController(driver: driver, options: o)
        let nav = page.wrappedInSheet(detents: parseDetents(detents))
        // The sheet paints its own opaque surface in the app's scheme: a partial-height sheet would
        // otherwise show the system's glass, which samples what is behind it (a light sheet over a dark app).
        let surface = o.background ?? .systemBackground
        nav.view.backgroundColor = surface
        nav.navigationBar.standardAppearance = barAppearance(surface)
        nav.navigationBar.scrollEdgeAppearance = barAppearance(surface)
        nav.overrideUserInterfaceStyle = host.view.window?.overrideUserInterfaceStyle ?? host.traitCollection.userInterfaceStyle
        host.present(nav, animated: true)
        return nav
    }

    private static func barAppearance(_ bg: UIColor) -> UINavigationBarAppearance {
        let a = UINavigationBarAppearance()
        a.configureWithOpaqueBackground()
        a.backgroundColor = bg
        a.shadowColor = .clear
        return a
    }

    static func parseDetents(_ raw: String) -> [UISheetPresentationController.Detent] {
        var out: [UISheetPresentationController.Detent] = []
        for token in raw.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            switch token {
            case "medium": out.append(.medium())
            case "large": out.append(.large())
            default:
                guard let f = Double(token), f > 0 else { continue }
                let fr = CGFloat(min(max(f, 0.15), 1.0))
                out.append(.custom(identifier: .init("f\(fr)")) { $0.maximumDetentValue * fr })
            }
        }
        return out.isEmpty ? [.medium(), .large()] : out
    }
}
