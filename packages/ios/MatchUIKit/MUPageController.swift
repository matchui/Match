import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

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
        let inner = min(pageOptions.maxContentWidth, max(0, bounds.width - 2 * horizontalPadding))
        let pad = (bounds.width - inner) / 2, vpad = verticalPadding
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
            navigationController?.interactivePopGestureRecognizer?.delegate = back == nil ? nil : swipeBack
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
