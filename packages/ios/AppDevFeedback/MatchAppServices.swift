import UIKit
#if canImport(MatchUIKit)
import MatchUIKit
#endif

/// What every Match app has from its first build: live reload (debug builds only), shake-to-send feedback and monitoring.
/// One call at launch, before the first screen is made:
///
///     MatchAppServices.start(feedbackKey: "fb_…")
///     MUApp.openURL = { url in if MatchAppServices.open(url) { return } /* the app's own links */ }
///
/// - **Live reload**: a debug build runs the screens of `match live` on the developer's Mac once its link
///   (`<bundle id>://dev-live-reload?url=…`) was opened. A release build has none of it.
/// - **Feedback**: shaking the phone opens the sheet. Reports go to `feedbackServer`; from a debug build on live reload they
///   go to the Mac. Without a key the shake does nothing, except on live reload.
/// - **Monitoring**: crashes (sent at the next launch) and problems in the screens (`MatchMonitor`) go the same way.
///
/// docs/DEV_SERVER.md
@MainActor
public enum MatchAppServices {
    private static var key = ""
    private static var home = URL(string: "https://appdev.agent4.xyz")!
    private static var shakes = true

    /// `scheme` is the link's scheme in the debug build's Info.plist; the bundle id unless the app names another.
    public static func start(feedbackKey: String, feedbackServer: URL = URL(string: "https://appdev.agent4.xyz")!, scheme: String? = nil) {
        key = feedbackKey
        home = feedbackServer
        shakes = AppDevFeedback.shakeEnabled
        AppDevFeedback.willShow = { MatchDevLiveReload.shared.freezeContext() }
        AppDevFeedback.reportTransform = withScreen
        MatchMonitor.onProblem = problem
        #if DEBUG
        AppDevFeedback.reportUnexplainedExits = false // Xcode stops and replaces the app all day
        let live = MatchDevLiveReload.shared
        live.allowed = true
        live.scheme = scheme ?? Bundle.main.bundleIdentifier ?? ""
        live.onServerChange = { feedback(to: $0) }
        feedback(to: live.activeDevServerURL)
        live.startIfEnabled()
        #else
        feedback(to: nil)
        #endif
    }

    /// Takes live reload's link; false for every other one, and always in a release build.
    @discardableResult
    public static func open(_ url: URL) -> Bool { MatchDevLiveReload.shared.handleDeepLink(url) }

    /// The dev server takes reports under any key.
    private static func feedback(to mac: URL?) {
        let use = key.isEmpty && mac != nil ? "fb_dev" : key
        AppDevFeedback.shakeEnabled = shakes && !use.isEmpty
        if !use.isEmpty { AppDevFeedback.start(key: use, server: mac ?? home) }
    }

    private static func problem(_ kind: String, _ screen: String, _ message: String) {
        #if DEBUG
        if kind == "screen" { return } // the host has told the dev server already ([runtime-error])
        #endif
        AppDevFeedback.reportProblem("[Auto Problem Report] \(kind)\(screen.isEmpty ? "" : " in \(screen)")\n\(message.prefix(1500))")
    }

    /// Says which screen a report is about. The report ends in `}` and may hold megabytes of pictures: it is added to, not read.
    private static func withScreen(_ report: Data) -> Data {
        let told = MatchDevLiveReload.shared.attachContext(to: report)
        let screen = MatchMonitor.screen
        guard told.count == report.count, !screen.isEmpty, report.last == UInt8(ascii: "}"),
              let context = try? JSONSerialization.data(withJSONObject: ["screenId": screen, "sourceFile": MatchDevLiveReload.shared.sourceFile(screen)]) else { return told }
        return report.dropLast() + Data(",\"matchContext\":".utf8) + context + Data("}".utf8)
    }
}
