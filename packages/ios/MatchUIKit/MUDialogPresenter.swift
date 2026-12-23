import UIKit

/// Shows a screen's `<Dialog>` as the system alert, for a host that draws the screen itself instead
/// of through `MUScreenDriver` (a sheet over a map). Call `sync` with every new screen.
@MainActor
public final class MUDialogPresenter {
    private var shownId: String?
    private weak var alert: UIAlertController?

    public init() {}

    /// Shows, keeps or closes the alert so that it matches `screen`. `onTap` takes the button's action.
    public func sync(_ screen: MatchScreen?, from host: UIViewController, onTap: @escaping (String, String) -> Void) {
        guard let dialog = screen?.dialog else {
            shownId = nil
            alert?.dismiss(animated: true)
            alert = nil
            return
        }
        guard shownId != dialog.id, host.viewIfLoaded?.window != nil else { return }
        // The last alert goes first; the next screen shows this one.
        if let alert { alert.dismiss(animated: false); self.alert = nil }
        let top = host.mu_top
        guard !top.isBeingDismissed else { return }
        shownId = dialog.id
        let next = MU.alert(dialog, sheet: dialog.style == "sheet", source: top.view, onTap: onTap, done: { [weak self] in
            self?.shownId = nil
            self?.alert = nil
        })
        alert = next
        top.present(next, animated: true)
    }
}
