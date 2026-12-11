import UIKit

// MARK: - The UIKit drawer's page (`MapDrawerScrollSurface`, in UIKit)
//
// The scroll view under the drawer's peek: its delegate. It reports the page's
// top edge, its overscroll and its scroll phases to `MapDrawerState`, renders
// the freeze (`pageScrollDisabled`) onto it, and forwards every delegate call —
// table and collection view ones included — to the host's own delegate.

/// The page's `UIScrollViewDelegate` and the bookkeeping `MapDrawerScrollSurface` keeps in `@State`.
@MainActor
public final class MapDrawerPageCoordinator: NSObject, UIScrollViewDelegate {
    /// Held outside the actor so the Objective-C forwarding hooks can read it.
    public final class WeakDelegate: @unchecked Sendable {
        weak var value: UIScrollViewDelegate?
    }

    public let state: MapDrawerState
    /// The host's delegate, told everything after the drawer.
    public let forward = WeakDelegate()
    private(set) weak var scrollView: UIScrollView?

    private var phase: MapDrawerPageGesture.PagePhase = .idle
    /// The finger is on this page, so its phases and its overscroll are the
    /// ones that mean anything.
    private var hasTheTouch = false
    private var lastAtTop = true
    /// The sheet took the swipe while the page's own pan was already running.
    /// Switching that pan off would end the swipe (and report it over), so the
    /// page is held where it is for the rest of it instead.
    private var freezePinned = false
    private var pinnedOffset: CGPoint = .zero
    private var isPinning = false

    public init(state: MapDrawerState) {
        self.state = state
        super.init()
    }

    /// Make `scrollView` the page (nil: no page).
    public func attach(_ newPage: UIScrollView?) {
        if let old = scrollView, old !== newPage {
            if old.delegate === self { old.delegate = nil }
            old.isScrollEnabled = true
        }
        scrollView = newPage
        phase = .idle
        hasTheTouch = false
        freezePinned = false
        if let newPage {
            // `.scrollIndicators(.hidden)`
            newPage.showsVerticalScrollIndicator = false
            newPage.showsHorizontalScrollIndicator = false
            newPage.delegate = self
            lastAtTop = isAtTop
        }
        applyFreeze()
    }

    /// The host's delegate changed. Table and collection views cache what their
    /// delegate answers when it is set, so it is set again.
    public func setForward(_ delegate: UIScrollViewDelegate?) {
        forward.value = delegate
        guard let scrollView, scrollView.delegate === self else { return }
        scrollView.delegate = nil
        scrollView.delegate = self
    }

    /// This page's own top-edge state.
    public var isAtTop: Bool {
        guard let scrollView else { return true }
        return scrollView.contentOffset.y + scrollView.adjustedContentInset.top <= 1
    }

    // MARK: The freeze (`MapDrawerScrollFreeze`)

    /// Render `pageScrollDisabled` onto the page: `isScrollEnabled` when no pan
    /// is running, the held offset when one is.
    public func applyFreeze() {
        let disabled = state.pageScrollDisabled
        #if DEBUG
        // What the view RENDERED, not what the state holds.
        MapDrawerTheme.onFreezeRendered?(disabled, state.stop == .large, ObjectIdentifier(state))
        #endif
        guard let scrollView else { return }
        guard disabled, scrollView.isDragging else {
            freezePinned = false
            if scrollView.isScrollEnabled == disabled { scrollView.isScrollEnabled = !disabled }
            return
        }
        guard !freezePinned else { return }
        freezePinned = true
        // The sheet only takes a page at its top: hold it there, rubber band taken back out.
        let top = -scrollView.adjustedContentInset.top
        pinnedOffset = CGPoint(x: scrollView.contentOffset.x,
                               y: isAtTop ? top : scrollView.contentOffset.y)
        pin(scrollView)
    }

    private func pin(_ scrollView: UIScrollView) {
        guard !isPinning, scrollView.contentOffset != pinnedOffset else { return }
        isPinning = true
        scrollView.contentOffset = pinnedOffset
        isPinning = false
    }

    // MARK: Phases

    /// A phase change of the page, forwarded only while the finger is on it —
    /// a surface nobody touched would otherwise end a swipe that is still going.
    private func phaseChanged(to new: MapDrawerPageGesture.PagePhase) {
        let old = phase
        guard old != new else { return }
        phase = new
        let touching = new == .tracking || new == .interacting
        if touching, !hasTheTouch {
            hasTheTouch = true
            state.contentIsAtTop = isAtTop
        }
        guard hasTheTouch else { return }
        state.pagePhaseChanged(from: old, to: new, pageAtTop: isAtTop)
        if new == .idle || new == .decelerating { hasTheTouch = false }
        applyFreeze()
    }

    /// A finger landed on the page: SwiftUI's `.tracking`. A page that is not
    /// scrolling at all reports no phases, as a disabled `ScrollView` does not.
    public func touchDown() {
        guard let scrollView, scrollView.isScrollEnabled else { return }
        guard phase == .idle || phase == .decelerating else { return }
        phaseChanged(to: .tracking)
    }

    /// The finger left without the page's pan ever starting (a tap, or a pull
    /// the frozen page never saw). A pan that did start reports its own end.
    public func touchUp() {
        guard phase == .tracking, let scrollView else { return }
        guard !scrollView.isDragging, !scrollView.isDecelerating else { return }
        phaseChanged(to: .idle)
    }

    // MARK: Forwarding

    public override func responds(to aSelector: Selector!) -> Bool {
        if super.responds(to: aSelector) { return true }
        return forward.value?.responds(to: aSelector) ?? false
    }

    public override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let target = forward.value, target.responds(to: aSelector) { return target }
        return super.forwardingTarget(for: aSelector)
    }

    // MARK: UIScrollViewDelegate

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if freezePinned { pin(scrollView) }
        let atTop = isAtTop
        if atTop != lastAtTop {
            lastAtTop = atTop
            // Only the surface under the finger may write the shared copy.
            if hasTheTouch { state.contentIsAtTop = atTop }
        }
        // How far this page has rubber-banded past its top edge.
        if hasTheTouch {
            state.pageOverscrolled(max(0, -(scrollView.contentOffset.y + scrollView.adjustedContentInset.top)))
        }
        forward.value?.scrollViewDidScroll?(scrollView)
    }

    public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        phaseChanged(to: .interacting)
        forward.value?.scrollViewWillBeginDragging?(scrollView)
    }

    public func scrollViewWillEndDragging(
        _ scrollView: UIScrollView,
        withVelocity velocity: CGPoint,
        targetContentOffset: UnsafeMutablePointer<CGPoint>
    ) {
        forward.value?.scrollViewWillEndDragging?(scrollView, withVelocity: velocity,
                                                  targetContentOffset: targetContentOffset)
        // A held page does not coast off from where it was held.
        if freezePinned { targetContentOffset.pointee = pinnedOffset }
    }

    public func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        phaseChanged(to: decelerate ? .decelerating : .idle)
        freezePinned = false
        applyFreeze()
        forward.value?.scrollViewDidEndDragging?(scrollView, willDecelerate: decelerate)
    }

    public func scrollViewWillBeginDecelerating(_ scrollView: UIScrollView) {
        phaseChanged(to: .decelerating)
        forward.value?.scrollViewWillBeginDecelerating?(scrollView)
    }

    public func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
        phaseChanged(to: .idle)
        forward.value?.scrollViewDidEndDecelerating?(scrollView)
    }

    public func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        phaseChanged(to: .idle)
        forward.value?.scrollViewDidEndScrollingAnimation?(scrollView)
    }

    public func scrollViewDidScrollToTop(_ scrollView: UIScrollView) {
        phaseChanged(to: .idle)
        forward.value?.scrollViewDidScrollToTop?(scrollView)
    }
}

// MARK: - MapDrawerDragRecognizer

/// The UIKit drawer's drag (`MapDrawerView`): a pan with a chosen minimum
/// distance — 1 for the page, so the freeze lands before the page has scrolled,
/// and the system's 12 for chrome — measured in window space, since the drawer
/// moves under the finger and a translation in its own space would chase
/// itself. `DragGesture(coordinateSpace: .global)` in the SwiftUI drawer.
public final class MapDrawerDragRecognizer: UIGestureRecognizer {
    public let minimumDistance: CGFloat
    /// The tracked finger landed, before any movement.
    public var onTouchDown: (() -> Void)?
    /// The tracked finger lifted or was cancelled, whether or not the drag began.
    public var onTouchUp: (() -> Void)?

    private weak var touch: UITouch?
    private var start: CGPoint = .zero
    private var current: CGPoint = .zero
    private var samples: [(time: TimeInterval, point: CGPoint)] = []

    public init(minimumDistance: CGFloat) {
        self.minimumDistance = minimumDistance
        super.init(target: nil, action: nil)
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    /// `DragGesture.Value.translation`.
    public var translation: CGPoint {
        CGPoint(x: current.x - start.x, y: current.y - start.y)
    }

    /// Points per second over the last tenth of a second.
    public var velocity: CGPoint {
        guard let last = samples.last,
              let first = samples.first(where: { last.time - $0.time <= 0.1 }),
              last.time - first.time > 0.001 else { return .zero }
        let dt = CGFloat(last.time - first.time)
        return CGPoint(x: (last.point.x - first.point.x) / dt, y: (last.point.y - first.point.y) / dt)
    }

    /// `DragGesture.Value.predictedEndTranslation`: a quarter second more of the current velocity.
    public var predictedEndTranslation: CGPoint {
        let translation = translation
        let velocity = velocity
        return CGPoint(x: translation.x + velocity.x * 0.25, y: translation.y + velocity.y * 0.25)
    }

    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard touch == nil, let first = touches.first else {
            // One finger drives the drawer; the rest are not this gesture's.
            for extra in touches where extra !== touch { ignore(extra, for: event) }
            return
        }
        touch = first
        start = first.location(in: nil)
        current = start
        samples = [(time: first.timestamp, point: start)]
        for extra in touches where extra !== first { ignore(extra, for: event) }
        onTouchDown?()
    }

    public override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch) else { return }
        record(touch)
        switch state {
        case .possible:
            let t = translation
            if hypot(t.x, t.y) >= minimumDistance { state = .began }
        case .began, .changed:
            state = .changed
        default:
            break
        }
    }

    public override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch) else { return }
        // A finger that paused before lifting has no velocity left.
        record(touch)
        onTouchUp?()
        state = state == .possible ? .failed : .ended
    }

    public override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch) else { return }
        onTouchUp?()
        state = state == .possible ? .failed : .cancelled
    }

    public override func reset() {
        super.reset()
        touch = nil
        samples.removeAll(keepingCapacity: true)
    }

    private func record(_ touch: UITouch) {
        current = touch.location(in: nil)
        samples.append((time: touch.timestamp, point: current))
        if samples.count > 32 { samples.removeFirst(samples.count - 32) }
    }
}
