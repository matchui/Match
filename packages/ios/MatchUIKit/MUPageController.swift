import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

public enum MUSheetDetent {
    case medium
    case large
    case fraction(CGFloat)

    @MainActor
    func uiDetent() -> UISheetPresentationController.Detent {
        switch self {
        case .medium: return .medium()
        case .large: return .large()
        case .fraction(let f):
            return .custom(identifier: .init("mu_frac_\(Int((f * 100).rounded()))")) { $0.maximumDetentValue * f }
        }
    }
}

extension UISheetPresentationController {
    /// The one place a sheet gets its heights and grabber.
    /// On a Mac the system shows the sheet in a window of its own and leaves this controller's phone frame, grabber
    /// included, in the window behind. The dialog covers it until it closes; then the frame slides down by itself.
    /// A Mac dialog has no heights to drag between, so it gets neither.
    func mu_setUp(detents: [Detent], grabber: Bool = true, cornerRadius: CGFloat? = nil) {
        #if targetEnvironment(macCatalyst)
        prefersGrabberVisible = false
        #else
        self.detents = detents.isEmpty ? [.medium(), .large()] : detents
        prefersGrabberVisible = grabber
        if let cornerRadius { preferredCornerRadius = cornerRadius }
        #endif
    }
}

public extension MUPageController {
    /// Configures nav-bar title and optional Cancel (leading) / Done (trailing) dismiss buttons.
    @discardableResult
    func configureBar(title: String? = nil, cancel: Bool = false, doneTitle: String? = nil, onDismiss: (() -> Void)? = nil) -> Self {
        if let title { navigationItem.title = title }
        navigationItem.largeTitleDisplayMode = .never
        let close: () -> Void = onDismiss ?? { [weak self] in self?.dismiss(animated: true) }
        if cancel {
            navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { _ in close() })
        }
        if let doneTitle {
            navigationItem.rightBarButtonItem = UIBarButtonItem(title: doneTitle, primaryAction: UIAction { _ in close() })
        }
        return self
    }

    /// Wraps this page in a navigation controller configured as a page sheet with detents and grabber.
    func asSheet(
        title: String? = nil,
        cancel: Bool = false,
        doneTitle: String? = nil,
        detents: [MUSheetDetent] = [.medium, .large],
        selectedIndex: Int? = nil,
        grabber: Bool = true,
        background: UIColor? = nil,
        maxTextSize: UIContentSizeCategory? = .accessibilityLarge
    ) -> UINavigationController {
        configureBar(title: title, cancel: cancel, doneTitle: doneTitle)
        let nav = UINavigationController(rootViewController: self)
        nav.navigationBar.prefersLargeTitles = false
        if let background { nav.view.backgroundColor = background }
        nav.modalPresentationStyle = .pageSheet
        if let sheet = nav.sheetPresentationController {
            let uiDetents = detents.map { $0.uiDetent() }
            sheet.mu_setUp(detents: uiDetents, grabber: grabber)
            #if !targetEnvironment(macCatalyst)
            if let idx = selectedIndex, uiDetents.indices.contains(idx) {
                sheet.selectedDetentIdentifier = uiDetents[idx].identifier
            }
            #endif
        }
        if let maxTextSize { nav.view.maximumContentSizeCategory = maxTextSize }
        return nav
    }
}

/// Where a Match screen's `<Screen title onBack>` is drawn on a UIKit page.
public enum MUPageChrome {
    case none
    case navigationBar
    case header
    case sheet
}

public struct MUPageOptions {
    public var layout = MUPageController.Layout.scroll
    public var chrome = MUPageChrome.none
    public var includePeek = true
    public var includeFoot = true
    /// The foot stays above the bottom edge while the rest scrolls.
    public var pinnedFoot = false
    public var dropHeader = false
    public var spacing: CGFloat = 16
    public var footSpacing: CGFloat = 10
    public var horizontalPadding: CGFloat = 16
    /// The content's widest (a reading column on a wide window), centred.
    public var maxContentWidth: CGFloat = .infinity
    public var verticalPadding: CGFloat = 16
    public var theme: MUTheme?
    /// Nil: the page is transparent (its parent paints).
    public var background: UIColor? = .systemBackground

    public init() {}
}

/// A Match screen as a UIKit page: scrolling or fitted content, optional pinned foot, navigation-bar
/// chrome (`title`, `onBack`, toolbar, `barOver`), `dialog` alert, `sheet` presentation, and scroll effects.
@MainActor
open class MUPageController: UIViewController {
    public enum Layout { case scroll, fit }

    /// The app's UIKit view for a slot; nil draws the engine's placeholder.
    public var slotView: (MatchSlot) -> UIView? { get { screenDriver.slot } set { screenDriver.slot = newValue } }
    public func registerSlot(_ name: String, _ make: @escaping (MatchSlot) -> UIView?) { screenDriver.registerSlot(name, make) }
    public func registerSlot<V: UIView>(_ name: String, make: @escaping (MatchSlot) -> V, update: @escaping (V, MatchSlot) -> Void) {
        screenDriver.registerSlot(name, make: make, update: update)
    }
    /// [Layout.fit]: the content's height may have changed.
    public var onHeightChange: (() -> Void)?
    /// Drawn instead of the screen when the bundle gives none (it faulted on every tier).
    public var fallback: (() -> UIView)?
    /// A native view under the screen's body, scrolling with it (laid out at its own fitting height).
    public var accessory: UIView? { didSet { oldValue?.removeFromSuperview(); placeAccessory() } }
    /// [MUPageChrome.navigationBar]: the way out while the screen gives none (a page still loading).
    public var fallbackBack: (() -> Void)?
    public var screen: MatchScreen? { screenDriver.screen }

    public let pageOptions: MUPageOptions
    public let screenDriver: MUScreenDriver

    private let scroll = UIScrollView()
    private let bodyView: MUFragmentView
    private let footView: MUFragmentView
    private var fallbackView: UIView?
    private var sheetController: MUSheetController?
    private lazy var scrollFx = ScrollFxDelegate()
    private lazy var swipeBack = SwipeBackDelegate()
    private lazy var sheetClose = SheetCloseDelegate()

    public init(driver: MUScreenDriver, options: MUPageOptions = MUPageOptions()) {
        self.screenDriver = driver
        self.pageOptions = options
        let resolvedTheme = options.theme ?? .standard
        bodyView = MUFragmentView(theme: resolvedTheme)
        footView = MUFragmentView(theme: resolvedTheme)
        bodyView.backgroundColor = .clear
        footView.backgroundColor = .clear
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("made in code") }

    // MARK: view

    open override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = pageOptions.background ?? .clear
        bodyView.spacing = pageOptions.spacing
        footView.spacing = pageOptions.footSpacing
        for v in [bodyView, footView] {
            v.onHeightChange = { [weak self] in self?.contentHeightChanged() }
        }
        if pageOptions.layout == .scroll {
            scroll.alwaysBounceVertical = true
            scroll.showsVerticalScrollIndicator = false
            scroll.keyboardDismissMode = .interactive
            scroll.contentInsetAdjustmentBehavior = .always
            scroll.delegate = scrollFx
            scrollFx.onScroll = { [weak self] in self?.applyScrollFx() }
            scroll.addSubview(bodyView)
            placeAccessory()
            view.addSubview(scroll)
            setContentScrollView(scroll, for: .top)
        } else {
            view.addSubview(bodyView)
        }
        view.addSubview(footView)

        let o = pageOptions
        screenDriver.attach(bodyView) {
            [.lead] + (o.includePeek ? [.peek] : []) + [o.dropHeader ? .bodyWithoutHeader : .body]
                + (o.includeFoot && !o.pinnedFoot ? [.foot] : [])
        }
        screenDriver.attach(footView) { o.pinnedFoot ? [.foot] : [] }
        screenDriver.presenter = self
        screenDriver.onScreen = { [weak self] in self?.screenChanged() }
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self, UITraitUserInterfaceStyle.self]) { (self: MUPageController, _: UITraitCollection) in
            self.screenDriver.environmentChanged(self.traitCollection)
        }
        screenDriver.start(traits: traitCollection)
    }

    open override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutContent()
    }

    open override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        #if DEBUG
        screenDriver.appeared()
        #endif
        screenDriver.presentDialogIfNeeded()
        presentSheetIfNeeded()
    }

    #if DEBUG
    open override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        screenDriver.disappeared()
    }
    #endif

    private func placeAccessory() {
        guard isViewLoaded, pageOptions.layout == .scroll, let accessory else { return }
        scroll.addSubview(accessory)
        view.setNeedsLayout()
    }

    /// [Layout.fit]: the height the content takes at a width.
    public func fittingHeight(forWidth width: CGFloat) -> CGFloat {
        let inner = min(pageOptions.maxContentWidth, max(0, width - 2 * horizontalPadding))
        let body = bodyView.fittingHeight(forWidth: inner)
        let foot = showsPinnedFoot ? footView.fittingHeight(forWidth: inner) + pageOptions.footSpacing : 0
        return body + foot + 2 * verticalPadding
    }

    private var showsPinnedFoot: Bool { pageOptions.pinnedFoot && screenDriver.screen?.hasFoot == true }
    /// A screen that bleeds (`<Screen bleed>`) runs to the edges: it pads itself.
    private var horizontalPadding: CGFloat { screenDriver.screen?.bleeds == true ? 0 : pageOptions.horizontalPadding }
    private var verticalPadding: CGFloat { screenDriver.screen?.bleeds == true ? 0 : pageOptions.verticalPadding }

    private func layoutContent() {
        let bounds = view.bounds
        guard bounds.width > 0 else { return }
        // clear of the bars and cameras at the sides (iPhone Duo, a phone on its side)
        let safe = view.safeAreaInsets, width = max(0, bounds.width - safe.left - safe.right)
        let inner = min(pageOptions.maxContentWidth, max(0, width - 2 * horizontalPadding))
        let pad = safe.left + (width - inner) / 2, vpad = verticalPadding
        var footTop = bounds.height
        if showsPinnedFoot {
            let h = footView.height(forWidth: inner)
            footTop = bounds.height - view.safeAreaInsets.bottom - 14 - h
            footView.frame = CGRect(x: pad, y: footTop, width: inner, height: h)
            footView.isHidden = false
        } else {
            footView.isHidden = true
        }
        let h = bodyView.height(forWidth: inner)
        bodyView.frame = CGRect(x: pad, y: vpad, width: inner, height: h)
        if pageOptions.layout == .scroll {
            // A floating bar (`barOver`) gives the content the full height: it starts under the bar.
            let floating = screenDriver.screen?.floatsBar == true
            let adjust: UIScrollView.ContentInsetAdjustmentBehavior = floating ? .never : .always
            if scroll.contentInsetAdjustmentBehavior != adjust { scroll.contentInsetAdjustmentBehavior = adjust }
            let bottom = floating ? view.safeAreaInsets.bottom : 0
            if scroll.contentInset.bottom != bottom { scroll.contentInset.bottom = bottom }
            var contentH = h + 2 * vpad
            if let a = accessory {
                let ah = a.sizeThatFits(CGSize(width: inner, height: .greatestFiniteMagnitude)).height
                a.frame = CGRect(x: pad, y: contentH, width: inner, height: ah)
                contentH += ah
            }
            scroll.frame = CGRect(x: 0, y: 0, width: bounds.width, height: showsPinnedFoot ? footTop - 10 : bounds.height)
            scroll.contentSize = CGSize(width: bounds.width, height: contentH)
            applyScrollFx()
        }
        fallbackView?.frame = view.bounds.inset(by: view.safeAreaInsets)
    }

    /// Feeds the screen's scroll effects (`fade`, `scale`, `parallax`, `hero`) from the page's scroll.
    private func applyScrollFx() {
        let y = scroll.contentOffset.y + scroll.adjustedContentInset.top
        bodyView.applyScroll(y: y, viewportHeight: scroll.bounds.height)
        // A floating bar is clear over the hero at rest (no edge blur smearing the picture); once the
        // content scrolls under it, the soft glass edge comes in so the title and buttons stay readable.
        if #available(iOS 26.0, *), pageOptions.layout == .scroll {
            let hidden = screenDriver.screen?.floatsBar == true && y <= 4
            if scroll.topEdgeEffect.isHidden != hidden { scroll.topEdgeEffect.isHidden = hidden }
            if scroll.topEdgeEffect.style != .soft { scroll.topEdgeEffect.style = .soft }
        }
    }

    private func contentHeightChanged() {
        view.setNeedsLayout()
        if pageOptions.layout == .fit { onHeightChange?() }
    }

    // MARK: screen

    private func screenChanged() {
        updateFallback()
        applyChrome()
        presentSheetIfNeeded()
        view.setNeedsLayout()
        if pageOptions.layout == .fit { onHeightChange?() }
    }

    private func updateFallback() {
        if screenDriver.screen == nil, let fallback {
            if fallbackView == nil {
                let v = fallback()
                fallbackView = v
                view.addSubview(v)
            }
        } else {
            fallbackView?.removeFromSuperview()
            fallbackView = nil
        }
    }

    // MARK: chrome

    private func applyChrome() {
        if screen?.pages?.isEmpty == false {
            NSLog("[Match] %@: this screen pushed a <Page>, and MUPageController draws one page, so nothing opened. Show it in MUAppHostController, or push from the app (docs/NATIVE_UX.md).", screenDriver.screenId)
        }
        guard pageOptions.chrome == .navigationBar || pageOptions.chrome == .sheet else { return }
        let title = screen?.title?.renderedString
        let back = screen?.backAction
        switch pageOptions.chrome {
        case .none, .header:
            break
        case .navigationBar:
            if let title { navigationItem.title = title }
            navigationItem.largeTitleDisplayMode = .never
            // The screen's toolbar (share, an overflow menu…) and its floating bar.
            bodyView.applyBarChrome(screen, to: navigationItem, title: false)
            hideTitleAtScrollEdge()
            navigationItem.hidesBackButton = back != nil
            let backTap: (() -> Void)? = back.map { action in { [weak self] in self?.screenDriver.tap(action, "") } } ?? fallbackBack
            navigationItem.leftBarButtonItem = backTap.map { run in
                let item = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), primaryAction: UIAction { _ in run() })
                item.accessibilityLabel = MUHost.backButtonLabel()
                return item
            }
            // The edge swipe goes back the screen's way too.
            let modalPush = navigationController?.transitioningDelegate is MUPushTransition
                && (navigationController?.viewControllers.count ?? 0) <= 1
            navigationController?.interactivePopGestureRecognizer?.delegate = (back == nil || modalPush) ? nil : swipeBack
            swipeBack.action = back.map { action in { [weak self] in self?.screenDriver.tap(action, "") } }
        case .sheet:
            if let title { navigationItem.title = title }
            navigationItem.largeTitleDisplayMode = .never
            navigationItem.leftBarButtonItem = back.map { action in
                let item = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.screenDriver.tap(action, "") })
                item.accessibilityLabel = MUHost.closeButtonLabel()
                return item
            }
            // A swipe down is the close too.
            (navigationController ?? self).presentationController?.delegate = sheetClose
            sheetClose.action = back.map { action in { [weak self] in self?.screenDriver.tap(action, "") } }
        }
    }

    /// Over a floating bar's content (a hero map) the title waits until the content scrolls under the bar.
    private func hideTitleAtScrollEdge() {
        guard screen?.floatsBar == true, let edge = navigationItem.scrollEdgeAppearance,
              edge.titleTextAttributes[.foregroundColor] as? UIColor != .clear else { return }
        let a = edge.copy()
        a.titleTextAttributes[.foregroundColor] = UIColor.clear
        navigationItem.scrollEdgeAppearance = a
    }

    // MARK: sheet

    private func presentSheetIfNeeded() {
        guard view.window != nil else { return }
        guard let screen, screen.hasSheet else {
            if let s = sheetController { sheetController = nil; s.dismiss(animated: true) }
            return
        }
        if let s = sheetController {
            s.update(screen: screen)
            return
        }
        guard presentedViewController == nil else { return }
        let s = MUSheetController(screen: screen, theme: pageOptions.theme, onTap: { [weak self] a, b in
            self?.screenDriver.tap(a, b)
        }, slot: { [weak self] in self?.slotView($0) })
        s.onSwipeDown = { [weak self] in
            self?.sheetController = nil
            if let d = self?.screen?.sheet?.dismiss { self?.screenDriver.tap(d, "") }
        }
        sheetController = s
        present(s, animated: true)
    }

    /// Wraps this page in a navigation controller configured as a native page sheet.
    public func wrappedInSheet(
        detents: [UISheetPresentationController.Detent]? = nil,
        grabber: Bool = true,
        cornerRadius: CGFloat? = nil
    ) -> UINavigationController {
        let nav = UINavigationController(rootViewController: self)
        nav.navigationBar.prefersLargeTitles = false
        nav.modalPresentationStyle = .pageSheet
        if let sheet = nav.sheetPresentationController {
            sheet.mu_setUp(detents: detents ?? [], grabber: grabber, cornerRadius: cornerRadius)
        }
        return nav
    }
}

/// The edge swipe on a page whose screen owns its back.
private final class SwipeBackDelegate: NSObject, UIGestureRecognizerDelegate {
    var action: (() -> Void)?

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        action?()
        return false
    }
}

/// A swipe down on a sheet whose screen owns its close: the screen decides.
private final class SheetCloseDelegate: NSObject, UIAdaptivePresentationControllerDelegate {
    var action: (() -> Void)?

    func presentationControllerShouldDismiss(_ presentationController: UIPresentationController) -> Bool { action == nil }
    func presentationControllerDidAttemptToDismiss(_ presentationController: UIPresentationController) { action?() }
}

/// The page's scroll view delegate: only to feed the scroll effects.
private final class ScrollFxDelegate: NSObject, UIScrollViewDelegate {
    var onScroll: () -> Void = {}
    func scrollViewDidScroll(_ scrollView: UIScrollView) { onScroll() }
}

/// Presents a full-screen controller with a right-to-left push (mirrored in RTL) and an
/// interactive leading-edge swipe to dismiss.
@MainActor
public final class MUPushTransition: NSObject, UIViewControllerTransitioningDelegate, UIGestureRecognizerDelegate {
    private nonisolated(unsafe) static var assocKey: UInt8 = 0
    private weak var controller: UIViewController?
    private var edgePan: UIScreenEdgePanGestureRecognizer?
    private var interaction: UIPercentDrivenInteractiveTransition?

    public override init() { super.init() }

    public func attach(to controller: UIViewController) {
        self.controller = controller
        controller.modalPresentationStyle = .fullScreen
        controller.transitioningDelegate = self
        objc_setAssociatedObject(controller, &Self.assocKey, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    private static func hasPushedChild(in vc: UIViewController) -> Bool {
        if let nav = vc as? UINavigationController, nav.viewControllers.count > 1 { return true }
        return vc.children.contains { hasPushedChild(in: $0) }
    }

    private func installEdgeSwipeIfNeeded(on controller: UIViewController) {
        guard edgePan == nil else { return }
        let pan = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleEdgePan(_:)))
        let rtl = controller.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
        pan.edges = rtl ? .right : .left
        pan.delegate = self
        controller.view.addGestureRecognizer(pan)
        edgePan = pan
    }

    public func animationController(
        forPresented presented: UIViewController,
        presenting: UIViewController,
        source: UIViewController
    ) -> (any UIViewControllerAnimatedTransitioning)? {
        installEdgeSwipeIfNeeded(on: presented)
        return MUPushAnimator(presenting: true)
    }

    public func animationController(forDismissed dismissed: UIViewController) -> (any UIViewControllerAnimatedTransitioning)? {
        MUPushAnimator(presenting: false)
    }

    public func interactionControllerForDismissal(
        using animator: any UIViewControllerAnimatedTransitioning
    ) -> (any UIViewControllerInteractiveTransitioning)? {
        interaction
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let controller, controller.presentedViewController == nil else { return false }
        if Self.hasPushedChild(in: controller) { return false }
        return true
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy other: UIGestureRecognizer
    ) -> Bool {
        guard let host = gestureRecognizer.view, let otherView = other.view else { return false }
        return otherView.isDescendant(of: host)
    }

    @objc private func handleEdgePan(_ pan: UIScreenEdgePanGestureRecognizer) {
        guard let controller, let view = pan.view else { return }
        let sign: CGFloat = view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? -1 : 1
        let width = max(1, view.bounds.width)
        let dx = pan.translation(in: view).x * sign
        let vx = pan.velocity(in: view).x * sign
        switch pan.state {
        case .began:
            let ic = UIPercentDrivenInteractiveTransition()
            ic.completionCurve = .easeOut
            interaction = ic
            controller.dismiss(animated: true)
        case .changed:
            interaction?.update(min(1, max(0, dx / width)))
        case .ended:
            let commit = dx > width * 0.3 || (dx > 20 && vx > 700)
            if commit { interaction?.finish() } else { interaction?.cancel() }
            interaction = nil
        case .cancelled, .failed:
            interaction?.cancel()
            interaction = nil
        default:
            break
        }
    }
}

private final class MUPushAnimator: NSObject, UIViewControllerAnimatedTransitioning {
    let presenting: Bool

    init(presenting: Bool) {
        self.presenting = presenting
        super.init()
    }

    func transitionDuration(using transitionContext: (any UIViewControllerContextTransitioning)?) -> TimeInterval {
        presenting ? 0.32 : 0.30
    }

    func animateTransition(using ctx: any UIViewControllerContextTransitioning) {
        let container = ctx.containerView
        let fromVC = ctx.viewController(forKey: .from)
        let toVC = ctx.viewController(forKey: .to)
        guard let fromView = ctx.view(forKey: .from) ?? fromVC?.view,
              let toView = ctx.view(forKey: .to) ?? toVC?.view else {
            ctx.completeTransition(false)
            return
        }
        let rtl = container.effectiveUserInterfaceLayoutDirection == .rightToLeft
        let sign: CGFloat = rtl ? -1 : 1
        let rawFinal = toVC.map { ctx.finalFrame(for: $0) } ?? .zero
        let bounds = rawFinal.isEmpty ? container.bounds : rawFinal
        let dim = UIView(frame: bounds)
        dim.backgroundColor = UIColor.black.withAlphaComponent(0.16)
        dim.isUserInteractionEnabled = false
        let duration = transitionDuration(using: ctx)

        if presenting {
            toView.frame = bounds.offsetBy(dx: sign * bounds.width, dy: 0)
            dim.alpha = 0
            container.addSubview(dim)
            container.addSubview(toView)
            toView.layoutIfNeeded()
            toView.layer.shadowColor = UIColor.black.cgColor
            toView.layer.shadowOpacity = 0.18
            toView.layer.shadowRadius = 14
            toView.layer.shadowOffset = CGSize(width: -sign * 4, height: 0)
            toView.layer.shadowPath = UIBezierPath(rect: CGRect(origin: .zero, size: bounds.size)).cgPath
            UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseOut]) {
                toView.frame = bounds
                fromView.frame = bounds.offsetBy(dx: -sign * bounds.width * 0.28, dy: 0)
                dim.alpha = 1
            } completion: { _ in
                dim.removeFromSuperview()
                toView.layer.shadowOpacity = 0
                toView.layer.shadowPath = nil
                fromView.frame = bounds
                ctx.completeTransition(!ctx.transitionWasCancelled)
            }
        } else {
            toView.frame = bounds.offsetBy(dx: -sign * bounds.width * 0.28, dy: 0)
            dim.alpha = 1
            container.insertSubview(toView, belowSubview: fromView)
            container.insertSubview(dim, aboveSubview: toView)
            fromView.layer.shadowColor = UIColor.black.cgColor
            fromView.layer.shadowOpacity = 0.18
            fromView.layer.shadowRadius = 14
            fromView.layer.shadowOffset = CGSize(width: -sign * 4, height: 0)
            fromView.layer.shadowPath = UIBezierPath(rect: CGRect(origin: .zero, size: bounds.size)).cgPath
            let options: UIView.AnimationOptions = ctx.isInteractive ? [.curveLinear] : [.curveEaseOut]
            UIView.animate(withDuration: duration, delay: 0, options: options) {
                fromView.frame = bounds.offsetBy(dx: sign * bounds.width, dy: 0)
                toView.frame = bounds
                dim.alpha = 0
            } completion: { _ in
                dim.removeFromSuperview()
                fromView.layer.shadowOpacity = 0
                fromView.layer.shadowPath = nil
                if ctx.transitionWasCancelled {
                    fromView.frame = bounds
                    toView.frame = bounds
                    toView.removeFromSuperview()
                }
                ctx.completeTransition(!ctx.transitionWasCancelled)
            }
        }
    }
}
