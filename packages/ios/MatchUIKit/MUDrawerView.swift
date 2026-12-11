import UIKit
import Observation

// MARK: - The map drawer, in UIKit
//
// `MapDrawer` for the UIKit tabs. Every rule stays in `MapDrawerState` / `MapDrawerPhysics` /
// `MapDrawerDock`; this is translation only (touches to scalars, `UIScrollView` callbacks to
// `PagePhase`, `UIView.animate` around `commit`); the card's look is `MapDrawerCardChrome`. The
// host adds it full-size over the map and sets `peekView` and `scrollView`; outside the card is the map's.

/// A map-first tab's drawer, drawn by UIKit on the shared drawer physics.
@MainActor
public final class MapDrawerView: UIView {
    public let state: MapDrawerState
    /// Draw a grab handle (Walk, Create, Explore's search and events); Explore's list has none.
    public var showsGrip: Bool { didSet { if oldValue != showsGrip { syncGrip(); setNeedsLayout() } } }
    /// Render the card as glass rather than an opaque surface.
    public let glass: Bool

    /// The viewport the drawer is measured against. Nil: this view's own height.
    public var viewportHeight: CGFloat? {
        didSet { if oldValue != viewportHeight { setNeedsLayout() } }
    }

    /// The fixed area under the grip: dragging on it resizes the drawer, and its
    /// fitted height plus `peekMeasureExtra` becomes the peek stop when `measuresPeek`.
    public var peekView: UIView? {
        didSet {
            guard oldValue !== peekView else { return }
            if let oldValue {
                oldValue.removeGestureRecognizer(peekDrag)
                if oldValue.superview === contentView { oldValue.removeFromSuperview() }
            }
            if let peekView {
                peekView.translatesAutoresizingMaskIntoConstraints = true
                contentView.addSubview(peekView)
                peekView.addGestureRecognizer(peekDrag)
            }
            measuredPeek = 0
            setNeedsLayout()
        }
    }

    /// Feed the peek view's measured height into `state.setPeekHeight`.
    public var measuresPeek = true
    /// What a measured peek block needs added to become a peek height.
    public var peekMeasureExtra: CGFloat = MapDrawerMetrics.peekChrome {
        didSet { if oldValue != peekMeasureExtra { measuredPeek = 0; setNeedsLayout() } }
    }
    /// The peek holds a sideways scroller (Explore's chips): its drag runs beside that scroller's pan.
    public var peekSideScrolls = false
    /// Measures the peek block at a width (a frame-laid peek). Nil: `systemLayoutSizeFitting`.
    public var peekHeightForWidth: ((CGFloat) -> CGFloat)? {
        didSet { measuredPeek = 0; setNeedsLayout() }
    }

    /// The page under the peek. Its delegate becomes the drawer's, which forwards to `scrollDelegate`.
    public var scrollView: UIScrollView? {
        didSet {
            guard oldValue !== scrollView else { return }
            if let oldValue {
                oldValue.removeGestureRecognizer(contentDrag)
                if oldValue.superview === contentView { oldValue.removeFromSuperview() }
            }
            if let scrollView {
                scrollView.translatesAutoresizingMaskIntoConstraints = true
                scrollView.addGestureRecognizer(contentDrag)
                contentView.insertSubview(scrollView, at: 0)
            }
            page.attach(scrollView)
            setNeedsLayout()
        }
    }

    /// Receives every delegate call the page makes, after the drawer has seen it.
    public weak var scrollDelegate: UIScrollViewDelegate? {
        didSet { page.setForward(scrollDelegate) }
    }

    /// The drawer's own delegate, for a host that must own the page's delegate itself: forward
    /// every `UIScrollViewDelegate` scroll, drag, deceleration and scroll-to-top call to it.
    public var scrollViewDelegate: UIScrollViewDelegate { page }

    /// The peek floats over the page's top (a sticky bar) instead of sitting above it: the page
    /// runs under it from the grip down and keeps its own content clear of it.
    public var pageUnderPeek = false { didSet { if oldValue != pageUnderPeek { setNeedsLayout() } } }

    /// Pinned over the page's foot (a floating action bar), `footHeightForWidth` tall. It takes
    /// its own touches: it neither scrolls the page nor resizes the drawer.
    public var footView: UIView? {
        didSet {
            guard oldValue !== footView else { return }
            if let oldValue, oldValue.superview === contentView { oldValue.removeFromSuperview() }
            if let footView { contentView.addSubview(footView) }
            setNeedsLayout()
        }
    }
    public var footHeightForWidth: ((CGFloat) -> CGFloat)?

    /// The card as drawn (inset included), in this view's space.
    public var cardFrame: CGRect { chrome.clipView.frame }

    /// The peek view's content changed size: measure it again.
    public func peekContentDidChange() {
        measuredPeek = 0
        setNeedsLayout()
    }

    // MARK: Views

    /// Shadow, surface, clip and grip.
    private let chrome: MapDrawerCardChrome
    /// The column — grip, peek, page — at a width that never changes with the inset.
    private let contentView = UIView()

    private lazy var gripDrag = makeDrag(minimumDistance: 12, action: #selector(chromeDragged(_:)))
    private lazy var peekDrag = makeDrag(minimumDistance: 12, action: #selector(chromeDragged(_:)))
    /// A page drag is watched from its first point, so the freeze lands before the page scrolls.
    private lazy var contentDrag: MapDrawerDragRecognizer = {
        let recognizer = makeDrag(minimumDistance: 1, action: #selector(contentDragged(_:)))
        recognizer.cancelsTouchesInView = false
        recognizer.onTouchDown = { [weak self] in self?.page.touchDown() }
        recognizer.onTouchUp = { [weak self] in self?.page.touchUp() }
        return recognizer
    }()

    /// The page's delegate, top edge, phases and freeze.
    private let page: MapDrawerPageCoordinator

    // MARK: Render bookkeeping

    private var measuredPeek: CGFloat = 0
    private var measuredPeekWidth: CGFloat = 0
    private var renderedStop: MapDrawerStop?
    private var renderedPeekHeight: CGFloat?

    // MARK: Init

    public init(state: MapDrawerState, showsGrip: Bool = false, glass: Bool = false) {
        self.state = state
        self.showsGrip = showsGrip
        self.glass = glass
        page = MapDrawerPageCoordinator(state: state)
        chrome = MapDrawerCardChrome(glass: glass)
        super.init(frame: .zero)
        backgroundColor = .clear
        chrome.install(in: self)
        chrome.clipView.addSubview(contentView)
        chrome.gripView.addGestureRecognizer(gripDrag)
        syncGrip()
        registerForTraitChanges([UITraitHorizontalSizeClass.self]) { (view: MapDrawerView, _: UITraitCollection) in
            view.setNeedsLayout()
        }
        observeState()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    private func syncGrip() { showsGrip ? contentView.addSubview(chrome.gripView) : chrome.gripView.removeFromSuperview() }

    /// `.easeOut(duration: 0.24)`, the drawer's one transaction.
    private static let settleDuration: TimeInterval = 0.24

    // MARK: Hit testing

    /// Only the card takes touches; everywhere else is the map's.
    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        chrome.clipView.frame.contains(point)
    }

    // MARK: Layout

    public override func layoutSubviews() {
        super.layoutSubviews()
        syncDock()
        measurePeekIfNeeded()
        layoutCard()
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { setNeedsLayout() }
    }

    private var resolvedViewportHeight: CGFloat { viewportHeight ?? bounds.height }

    /// Width the content is laid out at: the card's, less a floating card's content padding.
    private var contentWidth: CGFloat {
        let dock = state.dock
        return max(0, (dock.panelWidth ?? bounds.width) - dock.contentInset * 2)
    }

    /// Size and place every piece for the state as it is now (inside an animation block to animate).
    private func layoutCard() {
        #if DEBUG
        DrawerPerf.shared.tick("MapDrawerView.layoutCard")
        #endif
        let viewport = resolvedViewportHeight
        let dock = state.dock
        // A floating card stops short of the bottom edge by the margin it keeps from the leading one.
        let floatBottom = dock.margin
        let height = max(0, state.liveHeight(viewportHeight: viewport) - floatBottom)
        let width = dock.panelWidth ?? bounds.width
        let x = state.docked ? dock.margin : (bounds.width - width) / 2
        let card = CGRect(x: x, y: bounds.height - floatBottom - height, width: width, height: height)

        // Edge-to-edge by revealing more of a full-width surface, not by relaying out the content.
        let inset = max(0, min(state.horizontalInset(viewportHeight: viewport), width / 2))
        let shape = CGRect(x: card.minX + inset, y: card.minY,
                           width: max(0, width - inset * 2), height: height)

        chrome.layout(shape: shape, floating: state.docked)
        contentView.frame = CGRect(x: -inset + dock.contentInset, y: 0,
                                   width: max(0, width - dock.contentInset * 2), height: height)

        let columnWidth = contentView.bounds.width
        var y: CGFloat = 0
        if showsGrip {
            // A docked panel does not move: no handle, but its room stays (the first line sits as on a phone).
            chrome.gripView.isHidden = state.docked
            gripDrag.isEnabled = !state.docked
            chrome.layoutGrip(width: columnWidth)
            y = MapDrawerMetrics.gripHeight
        }
        let pageTop = pageUnderPeek ? y : y + measuredPeek
        if let peekView {
            peekView.frame = CGRect(x: 0, y: y, width: columnWidth, height: measuredPeek)
        }
        scrollView?.frame = CGRect(x: 0, y: pageTop, width: columnWidth, height: max(0, height - pageTop))
        if let footView {
            let footHeight = min(height, footHeightForWidth?(columnWidth) ?? 0)
            footView.frame = CGRect(x: 0, y: height - footHeight, width: columnWidth, height: footHeight)
        }

        renderedStop = state.stop
        renderedPeekHeight = state.peekHeight
    }

    private func animateSettle(_ changes: @escaping () -> Void) {
        guard window != nil else { return changes() }
        UIView.animate(withDuration: Self.settleDuration, delay: 0,
                       options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction],
                       animations: changes)
    }

    // MARK: Dock

    /// Dock or undock for the window as it is now (first layout, rotation, Split View, size
    /// class). UIKit has no reserved-region (fold) reading here, so the fold is nil.
    private func syncDock() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let dock = MapDrawerDock.resolve(
            windowSize: bounds.size,
            regularWidth: traitCollection.horizontalSizeClass == .regular,
            fold: nil
        )
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-ot_dock_debug") {
            NSLog("[DockDebug] %@", "MapDrawerView size=\(bounds.size) sizeClass=\(traitCollection.horizontalSizeClass.rawValue) dock=\(dock)")
        }
        #endif
        if state.dock != dock {
            state.dock = dock
            page.applyFreeze()
        }
    }

    // MARK: Peek measurement (`mapDrawerPeekMeasure`)

    private func measurePeekIfNeeded() {
        guard let peekView else { measuredPeek = 0; return }
        let width = contentWidth
        guard width > 0 else { return }
        if measuredPeek > 0, abs(measuredPeekWidth - width) < 0.5 { return }
        let height: CGFloat
        if let peekHeightForWidth {
            height = peekHeightForWidth(width)
        } else {
            height = peekView.systemLayoutSizeFitting(
                CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required,
                verticalFittingPriority: .fittingSizeLevel
            ).height
        }
        guard height > 1 else { return }
        measuredPeek = ceil(height)
        measuredPeekWidth = width
        // The state clamps and guards; the observed change comes back through `stateDidChange`.
        if measuresPeek { state.setPeekHeight(measuredPeek + peekMeasureExtra) }
    }

    // MARK: Observing the state

    /// Re-armed after every change: `withObservationTracking` fires once, before the write lands.
    private func observeState() {
        withObservationTracking {
            _ = state.stop
            _ = state.dock
            _ = state.peekHeight
            _ = state.pageScrollDisabled
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.stateDidChange()
                self.observeState()
            }
        }
    }

    /// A change made outside this view's own gestures (a host's stop, a newly measured peek, a
    /// dock). A new stop or peek height animates, as SwiftUI's `.animation(_:value:)` does.
    private func stateDidChange() {
        page.applyFreeze()
        if renderedStop != state.stop || renderedPeekHeight != state.peekHeight {
            animateSettle { self.layoutCard() }
        } else {
            setNeedsLayout()
        }
    }

    // MARK: The drag (`MapDrawerState.dragGesture`)

    private func makeDrag(minimumDistance: CGFloat, action: Selector) -> MapDrawerDragRecognizer {
        let recognizer = MapDrawerDragRecognizer(minimumDistance: minimumDistance)
        recognizer.addTarget(self, action: action)
        recognizer.delegate = self
        return recognizer
    }

    @objc private func chromeDragged(_ recognizer: MapDrawerDragRecognizer) {
        drag(recognizer, origin: .chrome, pageAtTop: true)
    }

    @objc private func contentDragged(_ recognizer: MapDrawerDragRecognizer) {
        drag(recognizer, origin: .content, pageAtTop: page.isAtTop)
    }

    private func drag(_ recognizer: MapDrawerDragRecognizer, origin: MapDrawerDragOrigin, pageAtTop: Bool) {
        let translation = recognizer.translation
        switch recognizer.state {
        case .began, .changed:
            let disposition = state.dragChanged(
                origin: origin,
                pageAtTop: pageAtTop,
                translationWidth: translation.x,
                translationHeight: translation.y
            )
            page.applyFreeze()
            layoutCard()
            guard disposition == .resize else { return }
            #if DEBUG
            DrawerPerf.shared.beginDragWindow()
            #endif
        case .ended, .cancelled:
            // A cancelled drag settles like a release: no latch or live translation outlives it.
            let next = state.dragEnded(
                origin: origin,
                pageAtTop: pageAtTop,
                viewportHeight: resolvedViewportHeight,
                translationWidth: translation.x,
                translationHeight: translation.y,
                predictedTranslationHeight: recognizer.predictedEndTranslation.y
            )
            page.applyFreeze()
            guard let next else {
                layoutCard()
                return
            }
            // Commit the stop and clear the live translation together, in one transaction.
            animateSettle {
                self.state.commit(stop: next)
                self.layoutCard()
            }
            page.applyFreeze()
            #if DEBUG
            DrawerPerf.shared.endDragWindow()
            #endif
        default:
            break
        }
    }
}

// MARK: - Gesture arbitration

extension MapDrawerView: UIGestureRecognizerDelegate {
    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        // The page drag runs beside the page's own pan (`simultaneousGesture`),
        // and so does the grip's. The peek's wins over what is inside it
        // (`highPriorityGesture`) unless it holds a sideways scroller.
        if gestureRecognizer === contentDrag || gestureRecognizer === gripDrag { return true }
        if gestureRecognizer === peekDrag { return peekSideScrolls }
        return false
    }
}
