import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

// UIKit app host for a Match bundle: tab bar, one navigation stack per tab, pushed pages, sheets, dialogs,
// search, pull to refresh, toolbars, colour scheme and tint. The JS runtime owns all state; UIKit controls
// report what the user did and are then set from the next screen.

/// Everything one navigation level shows: the root screen of a tab or a pushed page.
struct MUPageSpec: Equatable {
    enum Mode { case scroll, fit, form, list, pinned }
    var id = ""
    var mode = Mode.scroll
    var body: [MatchNode] = []
    var head: [MatchNode] = []
    var foot: [MatchNode] = []
    var back: MatchNode?
    /// The screen's own way back (`onBack`): the bar's back button on a root screen.
    var backAction: String?
    var bg: String?
    var bleed = false
    var title: String?
    var largeTitle = false
    var hidesNavigationBar: Bool { id.isEmpty && title == nil && toolbar == nil && search == nil }
    var floatingTitle = false
    /// `titleMode="over"` on a `fit` page: the bar and the foot lie over the body, which has the whole page. `"away"`: the
    /// same page, with both faded out.
    var over = false
    var away = false
    var centerContent = false
    var toolbar: MatchToolbar?
    var search: MatchSearch?
    var refresh: String?
    var scrollY: String?
    var scrollStep: Double = 16
    /// dp of scroll over which the floating bar fades in (wire `bo`); nil keeps the bar inline.
    var barOver: Double?
    var customBackground = false
    /// SwiftUI's scrolling root never expanded its large title (its top safe-area inset blocked the tracking).
    var inlineTitleOnly = false

    static func root(_ s: MatchScreen, customBackground: Bool, backgroundScrollable: Bool, suppressFoot: Bool = false) -> MUPageSpec {
        var p = MUPageSpec()
        // Screen `lead` is the first row of the content (the SwiftUI host dropped it).
        p.body = (s.lead.map { [$0] } ?? []) + s.peek + s.body
        p.head = s.head
        p.foot = suppressFoot ? [] : s.foot
        p.back = s.back
        p.backAction = s.backAction
        p.bg = s.bg
        p.bleed = s.bleed == true
        p.title = s.title?.renderedString
        p.largeTitle = s.titleMode != "inline"
        p.toolbar = s.toolbar
        p.search = s.search
        p.refresh = s.refreshAction
        p.scrollY = s.scrollYAction
        p.scrollStep = max(1, s.scrollStep ?? 16)
        p.barOver = s.barOver
        p.customBackground = customBackground
        // a scrolling page keeps its title in the bar unless it asks for a large one by name
        p.inlineTitleOnly = s.titleMode != "large" && !(s.layout == "form" || s.layout == "list" || s.fit == true || s.layout == "fit")
        if customBackground && !backgroundScrollable { p.mode = .pinned } else if s.layout == "form" { p.mode = .form } else if s.layout == "list" { p.mode = .list } else if s.fit == true || s.layout == "fit" { p.mode = .fit }
        return p
    }

    static func page(_ pg: MatchPage, screen: MatchScreen) -> MUPageSpec {
        var p = MUPageSpec()
        p.id = pg.id
        p.body = pg.body
        p.foot = pg.foot ?? []
        p.bg = pg.bg ?? screen.bg
        p.bleed = pg.bleed == true
        p.title = pg.title?.renderedString ?? ""
        p.largeTitle = pg.titleMode == "large"
        p.centerContent = pg.layout == "center"
        p.away = pg.titleMode == "away"
        p.over = (p.away || pg.titleMode == "over") && pg.layout == "fit"
        p.floatingTitle = pg.titleMode == "floating" || p.over
        if p.floatingTitle { p.barOver = 1 }
        p.toolbar = pg.toolbar
        p.refresh = pg.refreshAction
        switch pg.layout {
        case "fit": p.mode = .fit
        case "form": p.mode = .form
        case "list": p.mode = .list
        default: break
        }
        return p
    }
}

// Track focus separately from the keyboard frame. Next, typing and live updates
// can move the active input without a keyboard notification.
@MainActor private final class MUKeyboardFocus: NSObject, UIGestureRecognizerDelegate {
    private weak var field: UIView?
    private weak var root: UIView?
    private weak var footer: UIView?
    private weak var header: UIView?
    var inset: CGFloat = 0
    private var revealing = false

    func observe(_ root: UIView, footer: UIView? = nil, header: UIView? = nil) {
        self.root = root
        self.footer = footer
        self.header = header
        for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification,
                     UITextField.textDidChangeNotification, UITextView.textDidChangeNotification,
                     UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(edit(_:)), name: name, object: nil)
        }
        // A tap beside the fields, or a swipe down on the foot, puts the keyboard away. Dragging the content only does
        // so once the finger reaches the keyboard, which is under the foot, and a `fit` screen may have nothing to drag.
        let tap = UITapGestureRecognizer(target: self, action: #selector(putAway))
        let swipe = UISwipeGestureRecognizer(target: self, action: #selector(putAway))
        swipe.direction = .down
        for g in [tap, swipe] { g.cancelsTouchesInView = false; g.delegate = self }
        root.addGestureRecognizer(tap)
        footer?.addGestureRecognizer(swipe)
    }

    @objc private func putAway() { root?.endEditing(true) }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let root, root.mu_holdsFirstResponder else { return false }
        guard g is UITapGestureRecognizer else { return true }
        // What the tap is already for goes first: a control, a field, a row with an action, anything in the foot.
        var at = touch.view
        while let v = at, v !== root {
            if v is UIControl || v === footer || (v as? UITextView)?.isEditable == true || (v as? MUNodeView)?.node.tap != nil { return false }
            at = v.superview
        }
        return true
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    @objc private func edit(_ note: Notification) {
        guard let input = note.object as? UIView, let root, input.isDescendant(of: root) else { return }
        if note.name == UITextField.textDidEndEditingNotification || note.name == UITextView.textDidEndEditingNotification {
            if field === input { field = nil }
            return
        }
        field = input
        reveal()
    }

    func reveal() {
        guard !revealing, inset > 0, let root, let field, field.isDescendant(of: root) else { return }
        revealing = true
        defer { revealing = false }
        var top = root.safeAreaInsets.top
        var bottom = root.bounds.maxY - root.safeAreaInsets.bottom - inset
        if let header, !header.isHidden { top = max(top, header.frame.maxY) }
        if let footer, !footer.isHidden { bottom = min(bottom, footer.frame.minY) }
        var parent = field.superview
        while let v = parent, v !== root {
            parent = v.superview
            guard let sc = v as? UIScrollView, sc.isScrollEnabled, !sc.isDragging else { continue }
            let insets = sc.adjustedContentInset
            let minY = -insets.top
            let maxY = sc.contentSize.height + insets.bottom - sc.bounds.height
            guard maxY > minY else { continue }
            let viewport = sc.convert(sc.bounds.inset(by: insets), to: root)
            let lo = max(top, viewport.minY), hi = min(bottom, viewport.maxY)
            guard hi > lo else { continue }
            var rect = field.convert(field.bounds, to: root)
            if rect.height > hi - lo, let text = field as? UITextView, let end = text.selectedTextRange?.end {
                rect = text.convert(text.caretRect(for: end), to: root)
            }
            let pad = max(0, min(8, (hi - lo - rect.height) / 2))
            let dy = rect.minY < lo + pad ? rect.minY - lo - pad : max(0, rect.maxY - hi + pad)
            if abs(dy) > 0.5 {
                sc.contentOffset.y = min(maxY, max(minY, sc.contentOffset.y + dy))
            }
        }
    }
}

@MainActor final class MUScreenController: UIViewController, UIScrollViewDelegate, UISearchResultsUpdating {
    let ctx: MUContext
    private(set) var spec = MUPageSpec()
    var pageId: String { spec.id }
    private let backdrop = MUBackdropView()
    private var backView: MUNodeView?
    private let scroll = UIScrollView()
    private let fitBox = UIView()
    private let headBox = UIView()
    private let footBox = UIView()
    private var scrollCol: MUColumn!
    private var fitCol: MUColumn!
    private var headCol: MUColumn!
    private var footCol: MUColumn!
    private var table: MUTableBox?
    private var scrollBucket = -1
    private let focusTracker = MUKeyboardFocus()
    private var keyboardInset: CGFloat = 0
    private var toolbarKey: MatchToolbar?
    private var barBack: String?
    private var customBackground: UIView?
    private var refresher: UIRefreshControl?
    /// The `<Scroll>` of a `fit` screen that runs under its bars.
    private weak var fitScroll: UIScrollView?
    private var footEdge: UIInteraction?

    init(ctx: MUContext, background: UIView? = nil) {
        self.ctx = ctx
        self.customBackground = background
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        backdrop.frame = view.bounds
        view.addSubview(backdrop)
        if let bg = customBackground { bg.frame = view.bounds; bg.autoresizingMask = [.flexibleWidth, .flexibleHeight]; view.addSubview(bg) }
        scroll.frame = view.bounds
        scroll.delegate = self
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.contentInsetAdjustmentBehavior = .always
        view.addSubview(scroll)
        view.addSubview(fitBox)
        view.addSubview(headBox)
        view.addSubview(footBox)
        scrollCol = MUColumn(ctx: ctx, container: scroll)
        scrollCol.lazy = true
        fitCol = MUColumn(ctx: ctx, container: fitBox)
        headCol = MUColumn(ctx: ctx, container: headBox)
        headCol.spacing = 10
        footCol = MUColumn(ctx: ctx, container: footBox)
        footCol.spacing = 8
        footCol.alignX = 0.5
        focusTracker.observe(view, footer: footBox, header: headBox)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        apply()
    }

    @objc private func keyboardChanged(_ n: Notification) {
        guard isViewLoaded, let win = view.window else { return }
        var overlap: CGFloat = 0
        if n.name != UIResponder.keyboardWillHideNotification, let end = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue {
            let frame = view.convert(end, from: win.screen.coordinateSpace)
            if frame.intersects(view.bounds) {
                overlap = max(0, view.bounds.maxY - frame.minY - view.safeAreaInsets.bottom)
            }
        }
        guard keyboardInset != overlap else { return }
        keyboardInset = overlap
        focusTracker.inset = overlap
        // A footer field can focus without a model update. Reposition the
        // actual footer and fitted content in the keyboard's animation.
        let duration = (n.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (n.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 0
        UIView.animate(withDuration: duration, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .init(rawValue: curve << 16)]) {
            self.layoutContent()
            self.scroll.verticalScrollIndicatorInsets.bottom = overlap
            self.table?.table?.contentInset.bottom = overlap
            self.focusTracker.reveal()
        }
    }

    func set(_ s: MUPageSpec) {
        guard s != spec else { return }
        spec = s
        // Load now so the navigation item is complete before the bar first shows it.
        if isViewLoaded { apply() } else { loadViewIfNeeded() }
    }

    func invalidate() {
        guard isViewLoaded else { return }
        scrollCol.markDirty(); fitCol.markDirty(); headCol.markDirty(); footCol.markDirty()
        table?.relayout()
        view.setNeedsLayout()
    }

    func refreshTraits() {
        guard isViewLoaded else { return }
        scrollCol.refreshTraits(); fitCol.refreshTraits(); headCol.refreshTraits(); footCol.refreshTraits()
        backView?.refreshTraits()
        table?.refreshTraits()
        backdrop.set(spec.bg.flatMap { MU.backdrop($0) })
        toolbarKey = nil
        applyChrome()
        view.setNeedsLayout()
    }

    private var isList: Bool { spec.mode == .form || spec.mode == .list }

    private func apply() {
        let s = spec
        let b = s.customBackground ? nil : s.bg.flatMap { MU.backdrop($0) }
        backdrop.set(b)
        backdrop.isHidden = b == nil
        if let back = s.back {
            if let v = backView, v.kind == MUKind.of(back) { v.update(back, env: MUEnv()) } else {
                backView?.removeFromSuperview()
                let v = MUNodeView(node: back, env: MUEnv(), ctx: ctx)
                v.isUserInteractionEnabled = false
                view.insertSubview(v, aboveSubview: customBackground ?? backdrop)
                backView = v
            }
            backView?.isUserInteractionEnabled = false
        } else { backView?.removeFromSuperview(); backView = nil }

        let pad: CGFloat = s.mode == .pinned ? 12 : (s.bleed ? 0 : 16)
        let bottom: CGFloat = s.mode == .pinned ? 8 : (s.foot.isEmpty ? 24 : 96)
        scroll.isHidden = s.mode != .scroll
        fitBox.isHidden = !(s.mode == .fit || s.mode == .pinned)
        scrollCol.insets = UIEdgeInsets(top: 8, left: pad, bottom: bottom, right: pad)
        fitCol.insets = s.over ? .zero : UIEdgeInsets(top: 8, left: pad, bottom: s.mode == .pinned ? 0 : bottom, right: pad)
        headCol.insets = UIEdgeInsets(top: s.mode == .fit ? 8 : 0, left: pad, bottom: 0, right: pad)
        footCol.insets = UIEdgeInsets(top: 0, left: pad, bottom: 8, right: pad)
        scrollCol.set(s.mode == .scroll ? s.body : [])
        fitCol.set(s.mode == .fit || s.mode == .pinned ? s.body : [])
        headCol.set(s.mode == .pinned ? [] : s.head)
        footCol.set(s.foot)
        if isList {
            if table == nil {
                let t = MUTableBox(ctx: ctx, parent: view)
                t.clearBackground = s.bg != nil
                table = t
            }
            table?.clearBackground = s.bg != nil
            table?.set(s.body, style: "inset", hideSeparator: false, deleteAction: nil, moveAction: nil, env: MUEnv(inList: true))
            if let t = table?.table {
                view.insertSubview(t, belowSubview: headBox)
                t.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                t.frame = view.bounds
            }
        } else { table?.remove(); table = nil }

        // Pull to refresh.
        let target: UIScrollView? = isList ? table?.table : (s.mode == .scroll ? scroll : nil)
        if s.refresh != nil, let target {
            if refresher == nil || target.refreshControl !== refresher {
                let r = UIRefreshControl()
                r.addAction(UIAction { [weak self, weak r] _ in
                    guard let self, let action = self.spec.refresh else { return }
                    self.ctx.onTap(action, "")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { r?.endRefreshing() }
                }, for: .valueChanged)
                target.refreshControl = r
                refresher = r
            }
        } else if refresher != nil {
            scroll.refreshControl = nil
            table?.table?.refreshControl = nil
            refresher = nil
        }
        applyChrome()
        view.setNeedsLayout()
        fadeChrome()
    }

    // MARK: navigation bar

    /// `titleMode="away"`. Someone who listens to the screen keeps what they can not see come back.
    private var chromeAway: Bool { spec.over && spec.away && !UIAccessibility.isVoiceOverRunning }
    override var prefersStatusBarHidden: Bool { chromeAway }
    override var preferredStatusBarUpdateAnimation: UIStatusBarAnimation { .fade }

    private func fadeChrome() {
        let to: CGFloat = chromeAway ? 0 : 1
        let bar = navigationController.flatMap { $0.topViewController === self ? $0.navigationBar : nil }
        guard footBox.alpha != to || (bar?.alpha ?? to) != to else { return }
        UIView.animate(withDuration: view.window == nil ? 0 : 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            // UIKit lays the bar out again for the status bar, and shows it whole: ours comes after
            self.setNeedsStatusBarAppearanceUpdate()
            self.navigationController?.view.layoutIfNeeded()
            self.footBox.alpha = to
            bar?.alpha = to
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        fadeChrome()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        // the bar belongs to the next page too
        if let bar = navigationController?.navigationBar, bar.alpha != 1 { UIView.animate(withDuration: 0.2) { bar.alpha = 1 } }
    }

    private func barItems(_ nodes: [MatchNode]?) -> [UIBarButtonItem] { MUBarChrome.items(nodes, ctx: ctx) }

    private func applyChrome() {
        let s = spec
        if navigationItem.title != s.title { navigationItem.title = s.title }
        navigationItem.backButtonDisplayMode = .minimal
        if s.floatingTitle, let title = s.title {
            if navigationItem.titleView?.accessibilityLabel != title {
                let label = UILabel()
                label.text = title
                label.font = .preferredFont(forTextStyle: .headline)
                label.textAlignment = .center
                let effect: UIVisualEffect
                if #available(iOS 26.0, *) { effect = UIGlassEffect() }
                else { effect = UIBlurEffect(style: .systemThinMaterial) }
                let pill = UIVisualEffectView(effect: effect)
                pill.frame = CGRect(x: 0, y: 0, width: min(220, ceil(label.intrinsicContentSize.width) + 32), height: 38)
                pill.clipsToBounds = true
                pill.layer.cornerRadius = 19
                pill.isAccessibilityElement = true
                pill.accessibilityLabel = title
                pill.accessibilityTraits = .header
                label.frame = pill.bounds.insetBy(dx: 12, dy: 0)
                label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                pill.contentView.addSubview(label)
                navigationItem.titleView = pill
            }
        } else if navigationItem.titleView is UIVisualEffectView {
            navigationItem.titleView = nil
        }
        MUBarChrome.applyBarOver(s.barOver, to: navigationItem)
        navigationItem.largeTitleDisplayMode = s.largeTitle && !s.inlineTitleOnly ? .always : .never
        let tracked: UIScrollView? = isList ? table?.table : (s.mode == .scroll ? scroll : s.mode == .fit ? fitScroll : nil)
        setContentScrollView(tracked)
        if toolbarKey != s.toolbar || barBack != s.backAction || (s.toolbar == nil && navigationItem.rightBarButtonItems?.isEmpty == false) {
            toolbarKey = s.toolbar
            barBack = s.backAction
            var lead = barItems(s.toolbar?.lead)
            if s.backAction != nil {
                // The action carries the title and the image: an item takes its look from its primary action (iOS 27
                // draws nothing for an empty one), and iPhone Duo's side bar wants both.
                let item = UIBarButtonItem(primaryAction: UIAction(title: MUHost.backButtonLabel(), image: UIImage(systemName: "chevron.backward")) { [weak self] _ in
                    if let self, let back = self.spec.backAction { self.ctx.onTap(back, "") }
                })
                item.accessibilityLabel = MUHost.backButtonLabel()
                lead.insert(item, at: 0)
            }
            navigationItem.leftBarButtonItems = lead
            navigationItem.leftItemsSupplementBackButton = true
            navigationItem.rightBarButtonItems = barItems(s.toolbar?.trail).reversed()
            toolbarItems = barItems(s.toolbar?.bottom).flatMap { [$0, UIBarButtonItem(systemItem: .flexibleSpace)] }.dropLast()
        }
        if let sr = s.search {
            let sc = navigationItem.searchController ?? {
                let c = UISearchController(searchResultsController: nil)
                c.obscuresBackgroundDuringPresentation = false
                c.searchResultsUpdater = self
                navigationItem.searchController = c
                navigationItem.hidesSearchBarWhenScrolling = false
                navigationItem.preferredSearchBarPlacement = .stacked
                return c
            }()
            sc.searchBar.placeholder = sr.prompt?.renderedString ?? "Search"
            if !sc.searchBar.isFirstResponder, sc.searchBar.text != sr.value { sc.searchBar.text = sr.value }
        } else if navigationItem.searchController != nil {
            navigationItem.searchController = nil
        }
        if let nav = navigationController, nav.topViewController === self {
            nav.setToolbarHidden((toolbarItems ?? []).isEmpty, animated: false)
        }
    }

    func updateSearchResults(for searchController: UISearchController) {
        guard let sr = spec.search else { return }
        let text = searchController.searchBar.text ?? ""
        if text != sr.value { ctx.onTap(sr.action, text) }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setToolbarHidden((toolbarItems ?? []).isEmpty, animated: animated)
    }

    // MARK: layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutContent()
        if chromeAway, let nav = navigationController, nav.topViewController === self, nav.transitionCoordinator == nil, nav.navigationBar.alpha == 1 { nav.navigationBar.alpha = 0 }
    }

    func inputViewport(for field: UIView) -> CGRect {
        let top = headBox.isHidden || field.isDescendant(of: headBox) ? view.safeAreaInsets.top : headBox.frame.maxY
        let bottom = footBox.isHidden || field.isDescendant(of: footBox) ? view.bounds.maxY : footBox.frame.minY
        return CGRect(x: 0, y: top, width: view.bounds.width, height: max(0, bottom - top))
    }

    func layoutNow() {
        guard isViewLoaded else { return }
        layoutContent()
    }

    /// The safe area at the left and right, as last laid out.
    private var sides: [CGFloat] = [0, 0]

    private func layoutContent() {
        defer { focusTracker.reveal() }
        let b = view.bounds
        let safe = view.safeAreaInsets
        if sides != [safe.left, safe.right] {
            sides = [safe.left, safe.right]
            ctx.onSafeArea?()
        }
        backdrop.frame = b
        backView?.place(b)
        // The content stays clear of the bars and cameras at the sides (iPhone Duo, a phone on its side);
        // the background and `back` fill the screen under them.
        let x = safe.left, w = max(0, b.width - safe.left - safe.right)

        let footH = footCol.isEmpty ? 0 : footCol.layout(width: w)
        // What floats at the foot sits low, beside the home bar's line, as the system's own bars do. Over a tab bar or
        // the keyboard it stays above them.
        let homeBar = view.window?.safeAreaInsets.bottom ?? 0
        let dip = keyboardInset > 0 || homeBar > 40 || abs(safe.bottom - homeBar) > 1 ? 0 : max(0, safe.bottom - 14)
        footBox.frame = CGRect(x: x, y: b.height - safe.bottom - keyboardInset - footH + dip, width: w, height: footH)
        footBox.isHidden = footCol.isEmpty
        let headH = headCol.isEmpty ? 0 : headCol.layout(width: w)
        headBox.frame = CGRect(x: x, y: safe.top, width: w, height: headH)
        headBox.isHidden = headCol.isEmpty

        switch spec.mode {
        case .scroll:
            let frame = CGRect(x: x, y: 0, width: w, height: b.height)
            if scroll.frame != frame { scroll.frame = frame }
            // A floating bar (`barOver`) gives the content the full height: it starts under the bar.
            let floating = (spec.barOver ?? 0) > 0
            let adjust: UIScrollView.ContentInsetAdjustmentBehavior = floating ? .never : .always
            if scroll.contentInsetAdjustmentBehavior != adjust { scroll.contentInsetAdjustmentBehavior = adjust }
            let topInset = spec.floatingTitle ? max(0, safe.top - (navigationController?.navigationBar.bounds.height ?? 44)) : headH
            if scroll.contentInset.top != topInset { scroll.contentInset.top = topInset }
            let bottomInset = (floating ? safe.bottom : 0) + keyboardInset + (keyboardInset > 0 ? max(0, footH + 8 - scrollCol.insets.bottom) : 0)
            if scroll.contentInset.bottom != bottomInset { scroll.contentInset.bottom = bottomInset }
            let h = scrollCol.layout(width: w, visible: scroll.bounds)
            if spec.centerContent {
                // Measure natural height first. Long content remains scrollable.
                let visibleHeight = b.height - safe.top - safe.bottom - keyboardInset - footH
                let contentHeight = h - scrollCol.insets.top - scrollCol.insets.bottom
                let offset = max(0, (visibleHeight - contentHeight) / 2 - scrollCol.insets.top)
                if offset > 0 {
                    scrollCol.layout(width: scroll.bounds.width, visible: scroll.bounds, origin: CGPoint(x: 0, y: offset))
                }
            }
            let size = CGSize(width: w, height: h)
            if scroll.contentSize != size { scroll.contentSize = size }
            if !ctx.fxNodes.isEmpty {
                if ctx.fxScrollY == nil {
                    ctx.fxScrollY = scroll.contentOffset.y + scroll.adjustedContentInset.top
                    ctx.fxViewportH = scroll.bounds.height
                }
                ctx.applyScrollFx(root: scroll)
            }
        case .fit where spec.over:
            fitBox.frame = b
            fitCol.layout(width: b.width, height: b.height)
        case .fit:
            // the content ends above the foot and the keyboard: a list of its own inside must not run under them
            fitBox.frame = b.inset(by: safe).inset(by: UIEdgeInsets(top: 0, left: 0, bottom: min(keyboardInset, max(0, b.height - safe.top - safe.bottom)), right: 0))
            if footH > 0 { fitCol.insets.bottom = max(96, footH + 8) - dip }
            fitCol.layout(width: w, height: fitBox.bounds.height)
            runScrollsUnderChrome()
        case .pinned:
            fitBox.frame = CGRect(x: x, y: safe.top, width: w, height: max(0, b.height - safe.top - safe.bottom - keyboardInset - footH - 8 + (footH > 0 ? dip : 0)))
            fitCol.layout(width: w, height: fitBox.bounds.height)
        case .form, .list:
            break
        }
    }

    /// Bars, the composer and other chrome float: a `<Scroll>` that reaches the top or the foot of a `fit`
    /// screen draws on to the screen's edge, under them, and its content rests clear of them.
    private func runScrollsUnderChrome() {
        let top = fitBox.frame.minY + fitCol.insets.top, bottom = fitBox.frame.maxY - fitCol.insets.bottom
        var tracked: UIScrollView?
        func visit(_ v: MUNodeView) {
            if v.layer.masksToBounds { return } // a card keeps its content inside
            guard let list = v.content as? MUScrollListContent else { v.allKids.forEach(visit); return }
            let r = v.convert(list.box, to: view)
            let atTop = abs(r.minY - top) <= 1, atFoot = abs(r.maxY - bottom) <= 1
            list.runUnder(top: atTop ? r.minY : 0, bottom: atFoot ? max(0, view.bounds.maxY - r.maxY) : 0)
            if atTop || atFoot, r.width > (tracked?.bounds.width ?? 0) { tracked = list.scrollView }
        }
        fitBox.subviews.forEach { if let v = $0 as? MUNodeView { visit(v) } }
        guard tracked !== fitScroll else { return }
        fitScroll = tracked
        setContentScrollView(tracked)
        if #available(iOS 26.0, *) {
            let edge = footEdge as? UIScrollEdgeElementContainerInteraction ?? {
                let made = UIScrollEdgeElementContainerInteraction()
                made.edge = .bottom
                footBox.addInteraction(made)
                footEdge = made
                return made
            }()
            edge.scrollView = tracked
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if scrollView === scroll, scrollCol.needsMoreRows(in: scroll.bounds) { layoutContent() }
        if scrollView === scroll {
            ctx.fxScrollY = scrollView.contentOffset.y + scrollView.adjustedContentInset.top
            ctx.fxViewportH = scrollView.bounds.height
            ctx.applyScrollFx(root: scrollView)
        }
        guard let action = spec.scrollY else { return }
        let y = scrollView.contentOffset.y + scrollView.adjustedContentInset.top
        let bucket = Int(floor(max(0, y) / spec.scrollStep))
        if bucket != scrollBucket {
            scrollBucket = bucket
            ctx.onTap(action, String(Double(bucket) * spec.scrollStep))
        }
    }
}

// MARK: - Bar chrome

/// A screen's navigation-bar items and its floating bar, shared by the app host's pages and by
/// fragments an app hosts in its own navigation stack (`MUFragmentView.applyBarChrome`).
@MainActor enum MUBarChrome {
    static func items(_ nodes: [MatchNode]?, ctx: MUContext) -> [UIBarButtonItem] {
        (nodes ?? []).map { n in
            if case .button(let b) = n.kind, (b.children ?? []).isEmpty, (b.holdMs ?? 0) == 0 {
                let ctx = ctx
                let tap = b.tap ?? n.tap
                var img = MU.image(MU.sfSymbol(b.icon))
                // An explicit colour is baked into the symbol: the bar drops item tints while a search bar is attached.
                if let c = b.tone == "red" ? UIColor.systemRed : MU.color(b.color) { img = img?.withTintColor(c, renderingMode: .alwaysOriginal) }
                // An icon's spoken name is its title too: iPhone Duo's overflow menu shows titles.
                let action = UIAction(title: b.label?.renderedString ?? (img == nil ? "" : n.a11yLabel ?? ""), image: img) { _ in
                    if let href = b.href, let url = URL(string: href) { UIApplication.shared.open(url) } else if let tap { ctx.onTap(tap.action, tap.arg) }
                }
                let item: UIBarButtonItem
                if let items = b.items, !items.isEmpty {
                    item = UIBarButtonItem(title: b.label?.renderedString, image: img, primaryAction: nil, menu: MU.menu(items) { a, x in ctx.onTap(a, x) })
                } else {
                    item = UIBarButtonItem(primaryAction: action)
                }
                item.isEnabled = !(b.off ?? false)
                if b.tone == "red" { item.tintColor = .systemRed } else if let c = MU.color(b.color) { item.tintColor = c }
                if b.style == "primary" { item.style = .done }
                item.accessibilityLabel = n.a11yLabel ?? b.label?.renderedString
                return item
            }
            let v = MUNodeView(node: n, env: MUEnv(), ctx: ctx)
            let s = v.measure(MUProposal(nil))
            let box = UIView(frame: CGRect(origin: .zero, size: s))
            box.addSubview(v)
            v.place(CGRect(origin: .zero, size: s))
            box.widthAnchor.constraint(equalToConstant: s.width).isActive = true
            box.heightAnchor.constraint(equalToConstant: s.height).isActive = true
            let item = UIBarButtonItem(customView: box)
            if #available(iOS 26.0, *) {
                // One layer: an item that brings glass of its own stands apart from the bar's, not inside it.
                if v.node.surface?.hasPrefix("glass") == true { item.hidesSharedBackground = true }
                // A name is not one of the buttons beside it: it gets a capsule of its own.
                else if !hasAction(v) { item.sharesBackground = false }
            }
            return item
        }
    }

    private static func hasAction(_ view: UIView) -> Bool {
        if view is UIControl { return true }
        if let n = (view as? MUNodeView)?.node {
            if n.tap != nil { return true }
            if case .button = n.kind { return true }
        }
        return view.subviews.contains(where: hasAction)
    }

    /// `barOver` (wire `bo`): the bar floats over the content, transparent at the scroll edge,
    /// its usual look back once content leaves the top. UIKit has no public way to fade it gradually.
    static func applyBarOver(_ barOver: Double?, to item: UINavigationItem) {
        if let bo = barOver, bo > 0 {
            if item.scrollEdgeAppearance == nil {
                let edge = UINavigationBarAppearance()
                edge.configureWithTransparentBackground()
                item.scrollEdgeAppearance = edge
            }
        } else if item.scrollEdgeAppearance != nil {
            item.scrollEdgeAppearance = nil
        }
    }
}

// MARK: - Sheet

private extension UIView {
    var mu_holdsFirstResponder: Bool { isFirstResponder || subviews.contains { $0.mu_holdsFirstResponder } }
}

@MainActor public final class MUSheetController: UIViewController, UIAdaptivePresentationControllerDelegate {
    let ctx: MUContext
    private(set) var sheet: MatchSheet
    private let fallbackBg: String?
    public var onSwipeDown: (() -> Void)?
    private let backdrop = MUBackdropView()
    private let scroll = UIScrollView()
    private let focusTracker = MUKeyboardFocus()

    @objc private func sheetKeyboard(_ n: Notification) {
        guard let window = view.window else { return }
        let end = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue ?? .zero
        let frame = view.convert(end, from: window.screen.coordinateSpace)
        let overlap = n.name == UIResponder.keyboardWillHideNotification || !frame.intersects(view.bounds)
            ? 0 : max(0, view.bounds.maxY - frame.minY - view.safeAreaInsets.bottom)
        guard keyboardInset != overlap else { return }
        keyboardInset = overlap
        focusTracker.inset = overlap
        let duration = (n.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (n.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 0
        UIView.animate(withDuration: duration, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .init(rawValue: curve << 16)]) {
            self.layoutContent()
        }
    }
    private var keyboardInset: CGFloat = 0
    private let titleLabel = UILabel()
    private var column: MUColumn!
    /// The sheet's `foot`: it stays at the bottom, above the keyboard, while the body scrolls.
    private let footBox = UIView()
    private var footCol: MUColumn!

    init(sheet: MatchSheet, ctx: MUContext, fallbackBg: String?) {
        self.sheet = sheet
        self.ctx = ctx
        self.fallbackBg = fallbackBg
        super.init(nibName: nil, bundle: nil)
    }

    public convenience init(
        screen: MatchScreen,
        theme: MUTheme? = nil,
        fallbackBg: String? = nil,
        onTap: @escaping (String, String) -> Void,
        slot: @escaping (MatchSlot) -> UIView? = { _ in nil }
    ) {
        let ctx = MUContext()
        ctx.theme = theme ?? .standard
        ctx.vectors = screen.vecs ?? [:]
        ctx.onTap = onTap
        ctx.slot = slot
        self.init(sheet: screen.sheet ?? MatchSheet(id: "", body: [], foot: [], dismiss: ""), ctx: ctx, fallbackBg: fallbackBg)
        ctx.presenter = self
        configurePresentation()
        presentationController?.delegate = self
    }

    required init?(coder: NSCoder) { fatalError() }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .secondarySystemBackground
        view.addSubview(backdrop)
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)
        titleLabel.font = MU.font(size: UIFont.preferredFont(forTextStyle: .title3).pointSize, weight: .bold)
        titleLabel.numberOfLines = 0
        scroll.addSubview(titleLabel)
        column = MUColumn(ctx: ctx, container: scroll)
        column.spacing = 16
        view.addSubview(footBox)
        footCol = MUColumn(ctx: ctx, container: footBox)
        footCol.spacing = 16
        focusTracker.observe(view, footer: footBox)
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(sheetKeyboard(_:)), name: name, object: nil)
        }
        // Its traits settle after the host's: when it is presented, and when the scheme changes under it.
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: MUSheetController, _: UITraitCollection) in
            self.refreshTraits()
        }
        apply()
    }

    func set(_ s: MatchSheet) {
        guard s != sheet else { return }
        sheet = s
        if isViewLoaded { apply() }
    }

    public func update(screen: MatchScreen) {
        ctx.vectors = screen.vecs ?? [:]
        if let s = screen.sheet { set(s) }
    }

    func invalidate() { if isViewLoaded { column.markDirty(); footCol.markDirty(); view.setNeedsLayout() } }
    func refreshTraits() {
        guard isViewLoaded else { return }
        ctx.enter(traits: traitCollection)
        column.refreshTraits(); footCol.refreshTraits(); apply()
    }

    public func configurePresentation() {
        if sheet.cover == true { modalPresentationStyle = .fullScreen; return }
        #if targetEnvironment(macCatalyst)
        modalPresentationStyle = .formSheet // as large as what it holds: fitDialog
        #else
        modalPresentationStyle = .pageSheet
        #endif
        isModalInPresentation = sheet.dismissDisabled == true
        guard let sp = sheetPresentationController else { return }
        var detents: [UISheetPresentationController.Detent] = []
        for d in sheet.detents ?? [] {
            switch d {
            case .medium: detents.append(.medium())
            case .large: detents.append(.large())
            case .fraction(let f):
                let fr = CGFloat(min(max(f, 0.15), 1.0))
                detents.append(.custom(identifier: .init("f\(fr)")) { $0.maximumDetentValue * fr })
            }
        }
        sp.mu_setUp(detents: detents, cornerRadius: sheet.cornerRadius.map { CGFloat($0) })
    }

    #if targetEnvironment(macCatalyst)
    /// The dialog follows its content, up to a height that fits a small window; past that it scrolls.
    private func fitDialog(_ height: CGFloat) {
        guard sheet.cover != true else { return }
        let size = CGSize(width: 520, height: min(max(ceil(height), 160), 680))
        if preferredContentSize != size { preferredContentSize = size }
    }
    #endif

    /// From iOS 26 the system draws a sheet below full height in glass, unless something opaque covers it.
    private var systemMaterial: Bool {
        #if targetEnvironment(macCatalyst)
        return false
        #else
        guard #available(iOS 26.0, *) else { return false }
        return sheet.cover != true && modalPresentationStyle == .pageSheet
        #endif
    }

    private func apply() {
        ctx.enter(traits: traitCollection)
        let b = (sheet.bg ?? fallbackBg).flatMap { MU.backdrop($0) }
        backdrop.set(b)
        backdrop.isHidden = b == nil
        view.backgroundColor = b == nil && systemMaterial ? .clear : .secondarySystemBackground
        let t = sheet.title?.renderedString ?? ""
        titleLabel.text = t
        titleLabel.isHidden = t.isEmpty
        // a cover that bleeds is laid out from the top edge by its screen (`useEnv()` has the insets): the system adds nothing
        let edge = sheet.cover == true && sheet.bleed == true
        scroll.contentInsetAdjustmentBehavior = edge ? .never : .automatic
        scroll.alwaysBounceVertical = !edge
        if #available(iOS 26.0, *) {
            scroll.topEdgeEffect.isHidden = edge
            scroll.bottomEdgeEffect.isHidden = edge
        }
        column.set(sheet.body)
        footCol.set(sheet.foot)
        isModalInPresentation = sheet.dismissDisabled == true
        view.setNeedsLayout()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutContent()
    }

    private func layoutContent() {
        defer { focusTracker.reveal() }
        backdrop.frame = view.bounds
        // clear of the bars and cameras at the sides, like the screen under it
        let safe = view.safeAreaInsets
        let b = view.bounds.inset(by: UIEdgeInsets(top: 0, left: safe.left, bottom: 0, right: safe.right))
        let pad: CGFloat = sheet.bleed == true ? 0 : 18
        // The body needs some room of its own (`least`): a foot too tall for that scrolls with it, and one that only
        // the keyboard leaves no room for stays under the keyboard, unless it holds the field being typed in.
        let least: CGFloat = 88
        footCol.insets = UIEdgeInsets(top: 8, left: pad, bottom: safe.bottom > 0 && pad > 0 ? 8 : pad, right: pad)
        let footH = footCol.isEmpty ? 0 : footCol.layout(width: b.width)
        let room = b.height - safe.top - safe.bottom - footH
        let pinned = footH > 0 && room >= least
        footBox.isHidden = footH == 0
        let home: UIView = pinned ? view : scroll
        if footBox.superview !== home { home.addSubview(footBox) }
        if pinned {
            let lift = room - keyboardInset >= least || footBox.mu_holdsFirstResponder ? keyboardInset : 0
            let top = max(0, b.height - safe.bottom - lift - footH)
            footBox.frame = CGRect(x: b.minX, y: top, width: b.width, height: footH)
            scroll.frame = CGRect(x: b.minX, y: b.minY, width: b.width, height: top)
            scroll.contentInset.bottom = lift > 0 ? 0 : max(0, keyboardInset - footH)
        } else {
            scroll.frame = b
            scroll.contentInset.bottom = keyboardInset
        }
        var y = pad
        if !titleLabel.isHidden {
            let s = titleLabel.sizeThatFits(CGSize(width: b.width - pad * 2, height: .greatestFiniteMagnitude))
            titleLabel.frame = CGRect(x: pad, y: y, width: b.width - pad * 2, height: ceil(s.height))
            y += ceil(s.height) + 16
        }
        column.insets = UIEdgeInsets(top: 0, left: pad, bottom: footH > 0 ? 8 : pad, right: pad)
        var h = column.layout(width: b.width, origin: CGPoint(x: 0, y: y))
        if footH > 0, !pinned {
            footBox.frame = CGRect(x: 0, y: y + h, width: b.width, height: footH)
            h += footH
        }
        scroll.contentSize = CGSize(width: b.width, height: y + h)
        #if targetEnvironment(macCatalyst)
        fitDialog(y + h + safe.top + safe.bottom + (pinned ? footH : 0))
        #endif
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        onSwipeDown?()
    }
}

// MARK: - Host

@MainActor public final class MUAppHostController: UIViewController, UITabBarControllerDelegate, UINavigationControllerDelegate, UIAdaptivePresentationControllerDelegate {
    public let model: MUAppModel
    public let ctx = MUContext()
    private let sheetBg: String?
    private let makeBackground: (() -> UIView)?
    private let backgroundScrollable: Bool

    private var tabBar: UITabBarController?
    /// The tab bar, once the screen declares tabs: for what only the app knows to put there
    /// (a bottom accessory, hiding the bar under a full-screen page).
    public var tabs: UITabBarController? { tabBar }
    private var tabAccessoryView: MUTabAccessoryView?
    private var tabAccessoryActive = false
    /// Rendered view currently registered for a Match wire `zoomId` (`zm`), for iOS 18+ `.zoom` transitions.
    public func zoomSourceView(id: String) -> UIView? { ctx.zoomSource(id: id) }
    /// Present a native view controller with an Apple Music / Podcasts style zoom morph from a Match node's `zoomId`.
    public func presentZoomed(_ viewController: UIViewController, fromZoomId id: String, animated: Bool = true) {
        if #available(iOS 18.0, *), !id.isEmpty {
            viewController.preferredTransition = .zoom { [weak self] _ in
                self?.zoomSourceView(id: id)
            }
        }
        mu_top.present(viewController, animated: animated)
    }
    private let tabRoot: (String) -> UIViewController?
    /// Tabs whose root is the app's own controller (`tabRoot`), by key.
    private var nativeRoots: [String: UIViewController] = [:]
    private var navs: [String: UINavigationController] = [:]
    private var roots: [String: MUScreenController] = [:]
    private var tabKeys: [String] = []
    private var pageIds: [String: [String]] = [:]
    private var shell: UIViewController?
    private var sheetVC: MUSheetController?
    private var alertVC: UIAlertController?
    private var alertId: String?
    private var errorLabel: UILabel?
    private var applied: MatchScreen?
    private var lastTint: String?
    private var syncingNav = false
    private var debugBanner: UIControl?
    private var toast: UILabel?
    private var envKey = ""
    /// The scheme was set on this controller because there was no window yet.
    private var schemeOnSelf = false
    private var selectingTabIndex: Int?

    public init(
        bundleName: String,
        initialFactsJson: String = "{}",
        sheetBg: String? = nil,
        liveReloadURL: URL? = nil,
        persistsSession: Bool = true,
        backgroundScrollable: Bool = true,
        background: (() -> UIView)? = nil,
        theme: MUTheme? = nil,
        tabRoot: @escaping (String) -> UIViewController? = { _ in nil },
        slot: @escaping (MatchSlot) -> UIView? = { _ in nil }
    ) {
        model = MUAppModel(bundleName: bundleName, initialFactsJson: initialFactsJson, liveReloadURL: liveReloadURL, persistsSession: persistsSession)
        self.sheetBg = sheetBg
        self.makeBackground = background
        self.backgroundScrollable = backgroundScrollable
        self.tabRoot = tabRoot
        super.init(nibName: nil, bundle: nil)
        if let theme { ctx.theme = theme }
        ctx.slot = slot
        ctx.presenter = self
        ctx.onTap = { [weak self] a, b in self?.model.tap(a, b) }
        ctx.invalidate = { [weak self] in self?.invalidateAll() }
        ctx.onSafeArea = { [weak self] in DispatchQueue.main.async { self?.reportEnv() } }
        model.onChange = { [weak self] in self?.modelChanged() }
    }

    required init?(coder: NSCoder) { fatalError() }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        ctx.enter(traits: traitCollection)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self, UITraitDisplayScale.self]) { (self: MUAppHostController, _: UITraitCollection) in
            self.traitsChanged()
        }
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(resignedActive), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardMoved(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardMoved(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        applyScheme()
        modelChanged()
    }

    @objc private func becameActive() { model.setActive(true) }
    @objc private func resignedActive() { model.setActive(false) }

    /// A page that has the whole screen (`titleMode="away"`) puts the status bar away too.
    public override var childForStatusBarHidden: UIViewController? {
        var at: UIViewController? = children.last { $0.isViewLoaded && $0.view.window != nil }
        while let inside = (at as? UITabBarController)?.selectedViewController ?? (at as? UINavigationController)?.topViewController { at = inside }
        return at
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        applyScheme()
        // Presentations asked for before the view was on screen.
        if let s = applied { syncSheet(s); syncDialog(s) }
        model.setActive(UIApplication.shared.applicationState != .background)
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        model.setActive(false)
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        shell?.view.frame = view.bounds
        errorLabel?.frame = view.bounds.inset(by: view.safeAreaInsets).insetBy(dx: 16, dy: 16)
        layoutDebug()
        reportEnv()
    }

    public override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        reportEnv()
    }

    /// The shown page's safe area at the sides (its bars are there on iPhone Duo), in this view's terms.
    private func sideInsets() -> (left: CGFloat, right: CGFloat) {
        let own = view.safeAreaInsets
        guard let shown = allScreens().first(where: { $0.viewIfLoaded?.window != nil })?.view.safeAreaInsets else { return (own.left, own.right) }
        return (max(own.left, shown.left), max(own.right, shown.right))
    }

    /// Where a partly folded iPhone Duo's crease crosses this view; nil when flat, closed, or on any other device.
    private func foldFrame() -> CGRect? {
        #if compiler(>=6.4.2)
        if #available(iOS 27.1, *) { return view.reservedRegions(kind: .division).first(where: \.isActive)?.frame }
        #endif
        return nil
    }

    /// How much of this view the keyboard covers.
    private var keyboard: CGFloat = 0
    @objc private func keyboardMoved(_ n: Notification) {
        guard let window = view.window else { return }
        var covered: CGFloat = 0
        if n.name != UIResponder.keyboardWillHideNotification, let end = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue {
            let frame = view.convert(end, from: window.screen.coordinateSpace)
            if frame.intersects(view.bounds) { covered = max(0, view.bounds.maxY - frame.minY) }
        }
        guard covered != keyboard else { return }
        keyboard = covered
        reportEnv()
    }

    private func reportEnv() {
        let size = view.bounds.size
        guard size.width > 0 else { return }
        let sides = sideInsets(), fold = foldFrame()
        let dark = traitCollection.userInterfaceStyle != .light
        let regular = traitCollection.horizontalSizeClass == .regular
        let safe = UIEdgeInsets(top: view.safeAreaInsets.top, left: sides.left, bottom: view.safeAreaInsets.bottom, right: sides.right)
        let key = "\(size)|\(safe)|\(String(describing: fold))|\(regular)|\(dark)|\(keyboard)|\(traitCollection.preferredContentSizeCategory.rawValue)"
        guard key != envKey else { return }
        envKey = key
        model.setEnv(size: size, safeArea: safe, keyboard: keyboard, fold: fold, dark: dark,
                     dynamicType: MatchEnv.dynamicTypeName(traitCollection.preferredContentSizeCategory),
                     reduceMotion: UIAccessibility.isReduceMotionEnabled,
                     regular: regular)
    }

    private func allScreens() -> [MUScreenController] {
        navs.values.flatMap { $0.viewControllers.compactMap { $0 as? MUScreenController } }
    }

    private func invalidateAll() {
        allScreens().forEach { $0.invalidate() }
        sheetVC?.invalidate()
    }

    private func traitsChanged() {
        ctx.enter(traits: traitCollection)
        MU.invalidateMetrics()
        allScreens().forEach { $0.refreshTraits() }
        sheetVC?.refreshTraits()
        reportEnv()
    }

    /// Dark unless the screen says "light" or "system".
    private func applyScheme() {
        let style: UIUserInterfaceStyle
        switch model.screen?.scheme {
        case "light": style = .light
        case "system": style = .unspecified
        default: style = .dark
        }
        if let w = view.window {
            // The window leads from here on. What was set on this controller before it had one would win over
            // every later choice; an app's own override stays.
            if schemeOnSelf { schemeOnSelf = false; overrideUserInterfaceStyle = .unspecified }
            if w.overrideUserInterfaceStyle != style { w.overrideUserInterfaceStyle = style }
            // A sheet that is up took the window's style when it was presented.
            if let vc = sheetVC, vc.overrideUserInterfaceStyle != style { vc.overrideUserInterfaceStyle = style }
        } else if overrideUserInterfaceStyle != style {
            schemeOnSelf = true
            overrideUserInterfaceStyle = style
        }
    }

    // MARK: screen → controllers

    private func modelChanged() {
        guard isViewLoaded else { return }
        updateDebug()
        if let err = model.errorMessage {
            let l = errorLabel ?? {
                let l = UILabel()
                l.textColor = .systemRed
                l.numberOfLines = 0
                l.textAlignment = .center
                view.addSubview(l)
                errorLabel = l
                return l
            }()
            l.text = err
            shell?.view.isHidden = true
            view.setNeedsLayout()
            return
        }
        errorLabel?.removeFromSuperview(); errorLabel = nil
        shell?.view.isHidden = false
        guard let screen = model.screen, screen != applied else { return }
        let tabChanged = applied != nil && applied?.tab != screen.tab
        let pagesChanged = applied != nil && (applied?.pages?.map(\.id) ?? []) != (screen.pages?.map(\.id) ?? [])
        let animated = screen.anim == true && applied != nil && !tabChanged && !pagesChanged && !UIAccessibility.isReduceMotionEnabled
        applied = screen
        ctx.vectors = screen.vecs ?? [:]
        ctx.requestedAnim = nil
        let retint = screen.tint != lastTint || screen.tint != MU.baseTintName
        if retint {
            lastTint = screen.tint
            MU.baseTintName = screen.tint
            let t = MU.color(screen.tint)
            MU.tint = t ?? .systemBlue
            MU.theme.colorCache.removeAll()
            MU.theme.gradientCache.removeAll()
            view.window?.tintColor = t
            view.tintColor = t
        }
        applyScheme()
        if animated {
            ctx.animating = true
            UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
                self.applyScreen(screen)
                self.layoutVisible()
            }
            ctx.animating = false
        } else {
            applyScreen(screen)
            if ctx.requestedAnim != nil, !UIAccessibility.isReduceMotionEnabled {
                ctx.requestedAnim = nil
                ctx.animating = true
                UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.layoutVisible() }
                ctx.animating = false
            }
        }
        // Only now: before the new nodes are in, a redraw would put a field's previous value back over what was just typed.
        if retint { allScreens().forEach { $0.refreshTraits() } }
        syncSheet(screen)
        syncDialog(screen)
    }

    private func layoutVisible() {
        allScreens().forEach { if $0.viewIfLoaded?.window != nil { $0.layoutNow() } }
        sheetVC?.viewIfLoaded?.layoutIfNeeded()
    }

    private func makeNav(_ key: String) -> UINavigationController {
        let root = MUScreenController(ctx: ctx, background: makeBackground?())
        let nav = UINavigationController(rootViewController: root)
        nav.delegate = self
        nav.navigationBar.prefersLargeTitles = true
        nav.setNavigationBarHidden(true, animated: false)
        navs[key] = nav
        roots[key] = root
        return nav
    }

    private func setShell(_ vc: UIViewController) {
        if let old = shell { old.willMove(toParent: nil); old.view.removeFromSuperview(); old.removeFromParent() }
        addChild(vc)
        vc.view.frame = view.bounds
        view.insertSubview(vc.view, at: 0)
        vc.didMove(toParent: self)
        shell = vc
    }

    private func applyScreen(_ screen: MatchScreen) {
        let tabs = screen.tabs ?? []
        let keys = tabs.isEmpty ? ["_root"] : tabs.map(\.x)
        if keys != tabKeys || shell == nil {
            tabKeys = keys
            navs = [:]; roots = [:]; pageIds = [:]; nativeRoots = [:]
            if tabs.isEmpty {
                tabBar = nil
                tabAccessoryView = nil
                tabAccessoryActive = false
                setShell(makeNav("_root"))
            } else {
                let tb = UITabBarController()
                tb.delegate = self
                if #available(iOS 26.0, *) {
                    tb.tabBarMinimizeBehavior = .onScrollDown
                }
                // A tab the app draws itself (a map, a feed it already has) is its own controller, with no
                // navigation controller around it: it keeps its own navigation.
                tb.viewControllers = keys.map { key in
                    if let vc = tabRoot(key) { nativeRoots[key] = vc; return vc }
                    return makeNav(key)
                }
                tabBar = tb
                tabAccessoryView = nil
                tabAccessoryActive = false
                setShell(tb)
            }
        }
        var active = "_root"
        if let tb = tabBar {
            active = screen.tab ?? tabs.first?.x ?? ""
            ctx.enter()
            for (i, t) in tabs.enumerated() {
                guard let nav: UIViewController = navs[t.x] ?? nativeRoots[t.x] else { continue }
                let item = nav.tabBarItem ?? UITabBarItem()
                item.title = t.label.renderedString
                item.image = MU.image(MU.sfSymbol(t.icon) ?? t.icon, size: 22)
                item.badgeValue = t.badge
                item.accessibilityLabel = t.a11yLabel
                item.tag = i
                nav.tabBarItem = item
            }
            if let i = keys.firstIndex(of: active), tb.selectedIndex != i, selectingTabIndex != i {
                tb.selectedIndex = i
            }
            syncTabAccessory(screen, on: tb)
        }
        if nativeRoots[active] != nil { return }
        guard let nav = navs[active], let root = roots[active] else { return }
        let pages = screen.pages ?? []
        var usesTabAccessory = false
        if #available(iOS 26.0, *), tabBar != nil, screen.footFloat == true, !screen.foot.isEmpty {
            usesTabAccessory = true
        }
        root.set(.root(screen, customBackground: makeBackground != nil, backgroundScrollable: backgroundScrollable, suppressFoot: usesTabAccessory))

        // The runtime's page list drives the stack; a user's back gesture is reported through backAction and
        // otherwise stays popped until the page list itself changes (same rule as the SwiftUI host).
        let ids = pages.map(\.id)
        var stack: [UIViewController] = [root]
        let existing = nav.viewControllers.compactMap { $0 as? MUScreenController }.filter { !$0.pageId.isEmpty }
        if ids != (pageIds[active] ?? []) {
            pageIds[active] = ids
            for p in pages {
                let vc = existing.first { $0.pageId == p.id } ?? MUScreenController(ctx: ctx)
                vc.hidesBottomBarWhenPushed = true
                vc.set(.page(p, screen: screen))
                if #available(iOS 18.0, *), let zm = p.zoomId, !zm.isEmpty {
                    vc.preferredTransition = .zoom { [weak self] _ in self?.zoomSourceView(id: zm) }
                }
                stack.append(vc)
            }
            if nav.viewControllers != stack {
                syncingNav = true
                nav.setViewControllers(stack, animated: applied != nil && nav.view.window != nil)
                syncingNav = false
            }
        } else {
            for vc in existing { if let p = pages.first(where: { $0.id == vc.pageId }) { vc.set(.page(p, screen: screen)) } }
        }
        // During a pop the runtime still describes the outgoing page. Only
        // willShow knows the destination until the interaction settles.
        if nav.transitionCoordinator == nil, let top = nav.topViewController as? MUScreenController,
           nav.isNavigationBarHidden != top.spec.hidesNavigationBar {
            nav.setNavigationBarHidden(top.spec.hidesNavigationBar, animated: false)
        }
    }

    public func tabBarController(_ tabBarController: UITabBarController, shouldSelect viewController: UIViewController) -> Bool {
        guard let i = tabBarController.viewControllers?.firstIndex(of: viewController), tabKeys.indices.contains(i) else { return false }
        if tabBarController.selectedIndex == i { return true }
        guard let action = model.screen?.tabAction else { return false }
        selectingTabIndex = i
        model.tap(action, tabKeys[i])
        selectingTabIndex = nil
        // Let UIKit complete the native tab transition whenever the screen switched synchronously,
        // avoiding the rejected-tap bounce-back on iOS 26/27 tab bars.
        return model.screen?.tab == tabKeys[i]
    }

    public func navigationController(_ nav: UINavigationController, willShow vc: UIViewController, animated: Bool) {
        guard let screen = vc as? MUScreenController else { return }
        let hide = screen.spec.hidesNavigationBar
        // UIKit hides its shared bar vertically. When swiping to a barless
        // root, carry the last rendered bar with the departing page instead.
        // Keep UIKit in charge of the gesture, navigation stack and back action.
        if hide, animated, let transition = nav.transitionCoordinator, transition.isInteractive,
           let source = transition.viewController(forKey: .from) as? MUScreenController,
           !source.pageId.isEmpty, !nav.isNavigationBarHidden,
           nav.navigationBar.bounds.width > 0, nav.navigationBar.bounds.height > 0 {
            let bar = nav.navigationBar
            let image = UIGraphicsImageRenderer(bounds: bar.bounds).image { _ in
                bar.drawHierarchy(in: bar.bounds, afterScreenUpdates: false)
            }
            let header = UIImageView(image: image)
            header.isUserInteractionEnabled = false
            header.accessibilityElementsHidden = true
            header.accessibilityIdentifier = "match.swipe.header"
            header.frame = nav.navigationBar.convert(nav.navigationBar.bounds, to: source.view)
            source.view.addSubview(header)
            let tabs = source.hidesBottomBarWhenPushed ? nav.tabBarController?.tabBar : nil
            // Preserve the native hide animation and safe-area updates so a
            // cancellation restores the exact original bar geometry. Avoid
            // showing the live controls twice or revealing tabs over the footer.
            let saved = [bar, tabs].compactMap { $0 }.map { ($0, $0.mask) }
            for (view, _) in saved { view.mask = UIView(frame: .zero) }
            nav.setNavigationBarHidden(true, animated: true)
            transition.animate(alongsideTransition: nil) { _ in
                header.removeFromSuperview()
                for (view, mask) in saved { view.mask = mask }
            }
            return
        }
        if nav.isNavigationBarHidden != hide { nav.setNavigationBarHidden(hide, animated: animated) }
    }

    public func navigationController(_ nav: UINavigationController, didShow viewController: UIViewController, animated: Bool) {
        guard !syncingNav, let key = navs.first(where: { $0.value === nav })?.key else { return }
        let shown = nav.viewControllers.compactMap { ($0 as? MUScreenController)?.pageId }.filter { !$0.isEmpty }
        let expected = pageIds[key] ?? []
        guard shown.count < expected.count else { return }
        // The user went back: tell the app once per page that left.
        let pages = model.screen?.pages ?? []
        pageIds[key] = shown
        for id in expected.dropFirst(shown.count).reversed() {
            if let back = pages.first(where: { $0.id == id })?.backAction { model.tap(back, id) }
        }
    }

    private func syncTabAccessory(_ screen: MatchScreen, on tb: UITabBarController) {
        guard #available(iOS 26.0, *) else { return }
        let wantsAccessory = screen.footFloat == true && !screen.foot.isEmpty
        if wantsAccessory {
            let av = tabAccessoryView ?? {
                let v = MUTabAccessoryView(ctx: ctx)
                tabAccessoryView = v
                return v
            }()
            av.set(screen.foot)
            if !tabAccessoryActive {
                tabAccessoryActive = true
                tb.setBottomAccessory(UITabAccessory(contentView: av), animated: tb.view.window != nil)
            }
        } else if tabAccessoryActive {
            tabAccessoryActive = false
            tb.setBottomAccessory(nil, animated: tb.view.window != nil)
        }
    }

    // MARK: sheet and dialog

    private func syncSheet(_ screen: MatchScreen) {
        if let sh = screen.sheet {
            if let vc = sheetVC, vc.sheet.id == sh.id, (vc.sheet.cover == true) == (sh.cover == true), vc.presentingViewController != nil {
                vc.set(sh)
                return
            }
            guard view.window != nil else { return }
            let present = { [weak self] in
                guard let self else { return }
                let vc = MUSheetController(sheet: sh, ctx: self.ctx, fallbackBg: self.sheetBg)
                vc.configurePresentation()
                if #available(iOS 18.0, *), let zm = sh.zoomId, !zm.isEmpty {
                    vc.preferredTransition = .zoom { [weak self] _ in self?.zoomSourceView(id: zm) }
                }
                vc.presentationController?.delegate = self
                vc.overrideUserInterfaceStyle = self.view.window?.overrideUserInterfaceStyle ?? .unspecified
                self.sheetVC = vc
                self.mu_top.present(vc, animated: self.view.window != nil)
            }
            if let old = sheetVC, old.presentingViewController != nil { sheetVC = nil; old.dismiss(animated: false, completion: present) } else { present() }
        } else if let vc = sheetVC {
            sheetVC = nil
            if vc.presentingViewController != nil { vc.dismiss(animated: true) }
        }
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard let vc = sheetVC, presentationController.presentedViewController === vc else { return }
        sheetVC = nil
        if let sh = model.screen?.sheet, sh.id == vc.sheet.id { model.tap(sh.dismiss, "") }
    }

    private func syncDialog(_ screen: MatchScreen) {
        if let dlg = screen.dialog {
            if alertId == dlg.id, alertVC?.presentingViewController != nil { return }
            guard view.window != nil || sheetVC?.presentingViewController != nil else { return }
            alertVC?.dismiss(animated: false)
            let ac = MU.alert(dlg, sheet: dlg.style == "sheet", source: view, onTap: { [weak self] a, b in self?.model.tap(a, b) }, done: { [weak self] in
                guard let self else { return }
                self.alertVC = nil
                self.alertId = nil
                // Closing the alert always dismisses the dialog in the app's state, as the SwiftUI binding did.
                if let still = self.model.screen?.dialog, still.id == dlg.id { self.model.tap(dlg.dismiss, "") }
            })
            if dlg.style == "sheet", let pop = ac.popoverPresentationController {
                pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
            }
            alertVC = ac
            alertId = dlg.id
            mu_top.present(ac, animated: true)
        } else if let ac = alertVC {
            alertVC = nil
            alertId = nil
            if ac.presentingViewController != nil { ac.dismiss(animated: true) }
        }
    }

    // MARK: debug overlay

    private func updateDebug() {
        #if DEBUG
        if let text = model.liveReloadToast {
            let l = toast ?? {
                let l = UILabel()
                l.font = .preferredFont(forTextStyle: .caption1)
                l.textColor = .white
                l.backgroundColor = UIColor.black.withAlphaComponent(0.78)
                l.textAlignment = .center
                l.layer.masksToBounds = true
                view.addSubview(l)
                toast = l
                return l
            }()
            l.text = "● " + text
        } else { toast?.removeFromSuperview(); toast = nil }
        if let latest = model.debugErrors.first {
            let b = debugBanner ?? {
                let b = UIControl()
                b.backgroundColor = UIColor(red: 0.82, green: 0.12, blue: 0.14, alpha: 1)
                b.layer.cornerRadius = 14
                b.layer.cornerCurve = .continuous
                let l = UILabel()
                l.tag = 1
                l.numberOfLines = 3
                l.textColor = .white
                l.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
                b.addSubview(l)
                let x = UIButton(type: .close)
                x.tag = 2
                x.addAction(UIAction { [weak self] _ in self?.model.clearDebugErrors() }, for: .touchUpInside)
                b.addSubview(x)
                b.addAction(UIAction { [weak self] _ in self?.showLog() }, for: .touchUpInside)
                view.addSubview(b)
                debugBanner = b
                return b
            }()
            (b.viewWithTag(1) as? UILabel)?.text = "Runtime Error (\(model.debugErrors.count))\n" + (latest.split(separator: "\n").first.map(String.init) ?? latest)
            view.bringSubviewToFront(b)
        } else { debugBanner?.removeFromSuperview(); debugBanner = nil }
        view.setNeedsLayout()
        #endif
    }

    private func layoutDebug() {
        let top = view.safeAreaInsets.top + 6
        if let b = debugBanner {
            b.frame = CGRect(x: 12, y: top, width: view.bounds.width - 24, height: 62)
            b.viewWithTag(1)?.frame = CGRect(x: 14, y: 6, width: b.bounds.width - 60, height: 50)
            b.viewWithTag(2)?.frame = CGRect(x: b.bounds.width - 40, y: 16, width: 30, height: 30)
        }
        if let l = toast {
            let w = l.intrinsicContentSize.width + 24
            l.frame = CGRect(x: (view.bounds.width - w) / 2, y: top + (debugBanner == nil ? 0 : 68), width: w, height: 28)
            l.layer.cornerRadius = 14
        }
    }

    #if DEBUG
    private func showLog() {
        let vc = UIViewController()
        let tv = UITextView()
        tv.isEditable = false
        tv.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        let n = model.debugErrors.count
        tv.text = model.debugErrors.enumerated().map { "#\(n - $0)\n\($1)" }.joined(separator: "\n\n")
        vc.view = tv
        vc.navigationItem.title = "Match Runtime Errors"
        vc.navigationItem.leftBarButtonItem = UIBarButtonItem(title: "Reset State", primaryAction: UIAction { [weak self, weak vc] _ in self?.model.resetAndReboot(); vc?.dismiss(animated: true) })
        vc.navigationItem.leftBarButtonItem?.tintColor = .systemRed
        vc.navigationItem.rightBarButtonItems = [
            UIBarButtonItem(title: "Clear", primaryAction: UIAction { [weak self, weak vc] _ in self?.model.clearDebugErrors(); vc?.dismiss(animated: true) }),
            UIBarButtonItem(title: "Copy", primaryAction: UIAction { [weak tv] _ in UIPasteboard.general.string = tv?.text }),
        ]
        let nav = UINavigationController(rootViewController: vc)
        nav.sheetPresentationController?.mu_setUp(detents: [], grabber: false)
        mu_top.present(nav, animated: true)
    }
    #else
    private func showLog() {}
    #endif
}

// MARK: - App entry

/// Entry point for an app whose whole UI is one Match bundle:
///
///     MUApp.run { MUAppHostController(bundleName: "showcase") }
///
/// An app with its own application delegate (push, analytics) passes it as `delegate`; it asks
/// `MUApp.sceneConfiguration(for:)` for its scenes (or subclasses `MUAppDelegate`). Links and
/// handed-over web pages reach `openURL` and `continueActivity`, at launch and while running.
/// The Info.plist needs a UIApplicationSceneManifest entry (it may be an empty dictionary).
@MainActor public enum MUApp {
    static var makeRoot: @MainActor () -> UIViewController = { UIViewController() }
    /// Called with the window once it is on screen (dev harnesses hook in here).
    public static var didShow: (UIWindow, UIViewController) -> Void = { _, _ in }
    /// A URL the app was opened with (a custom scheme, a file, a sign-in callback).
    public static var openURL: (URL) -> Void = { _ in }
    /// A handed-over activity (a universal link arrives as `NSUserActivityTypeBrowsingWeb`).
    public static var continueActivity: (NSUserActivity) -> Void = { _ in }
    private static var adopter: NSObjectProtocol?

    public nonisolated static func run(delegate: AnyClass = MUAppDelegate.self, _ root: @escaping @MainActor () -> UIViewController) -> Never {
        MainActor.assumeIsolated {
            makeRoot = root
            // A scene session restored from an earlier launch keeps the configuration it was made with
            // (another host's, such as SwiftUI's, or none): it is not offered to the delegate again, and comes
            // up with no window. Such a scene gets Match's scene delegate here.
            adopter = NotificationCenter.default.addObserver(forName: UIScene.willConnectNotification, object: nil, queue: .main) { note in
                MainActor.assumeIsolated {
                    guard let ws = note.object as? UIWindowScene, ws.session.role == .windowApplication, !(ws.delegate is MUSceneDelegate) else { return }
                    let delegate = MUSceneDelegate()
                    ws.delegate = delegate
                    delegate.connect(ws, urls: [], activities: [])
                }
            }
            _ = UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(delegate))
        }
        fatalError()
    }

    /// The scene configuration that puts `run`'s root in a window, for an app's own delegate.
    public nonisolated static func sceneConfiguration(for session: UISceneSession) -> UISceneConfiguration {
        let cfg = UISceneConfiguration(name: nil, sessionRole: session.role)
        // Catalyst also creates a system UI scene for the menu bar. It must
        // never open a second runtime or take ownership of deep links.
        if session.role == .windowApplication { cfg.delegateClass = MUSceneDelegate.self }
        return cfg
    }
}

open class MUAppDelegate: UIResponder, UIApplicationDelegate {
    open func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        MUApp.sceneConfiguration(for: connectingSceneSession)
    }
}

public final class MUSceneDelegate: UIResponder, UIWindowSceneDelegate {
    public var window: UIWindow?

    public func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        connect(ws, urls: connectionOptions.urlContexts.map(\.url), activities: Array(connectionOptions.userActivities))
    }

    func connect(_ ws: UIWindowScene, urls: [URL], activities: [NSUserActivity]) {
        guard window == nil, ws.session.role == .windowApplication else { return }
        let w = UIWindow(windowScene: ws)
        let root = MUApp.makeRoot()
        w.rootViewController = root
        w.makeKeyAndVisible()
        window = w
        MUApp.didShow(w, root)
        urls.forEach(MUApp.openURL)
        activities.forEach(MUApp.continueActivity)
    }

    public func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts { MUApp.openURL(context.url) }
    }

    public func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        MUApp.continueActivity(userActivity)
    }
}

// MARK: - iOS 26 Floating Tab Bar Accessory (Apple Music / Podcasts mini player)

@MainActor private final class MUTabAccessoryView: UIView {
    private let ctx: MUContext
    private var column: MUColumn!
    private var lastNodes: [MatchNode] = []

    init(ctx: MUContext) {
        self.ctx = ctx
        super.init(frame: .zero)
        backgroundColor = .clear
        column = MUColumn(ctx: ctx, container: self)
        column.spacing = 0
        column.insets = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 6)
    }

    required init?(coder: NSCoder) { fatalError() }

    func set(_ nodes: [MatchNode]) {
        guard nodes != lastNodes else { return }
        lastNodes = nodes
        column.set(nodes)
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    override var intrinsicContentSize: CGSize {
        let w = bounds.width > 1 ? bounds.width : 350
        let h = column.layout(width: w, origin: .zero)
        return CGSize(width: UIView.noIntrinsicMetric, height: max(48, min(68, ceil(h))))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 1 else { return }
        ctx.enter(traits: traitCollection)
        let h = column.layout(width: bounds.width, origin: .zero)
        if h < bounds.height {
            let y = (bounds.height - h) / 2
            _ = column.layout(width: bounds.width, origin: CGPoint(x: 0, y: y))
        }
    }
}
