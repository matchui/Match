import Foundation
import Observation

// MARK: - The drawer's live state, with no SwiftUI behind it
//
// `MapDrawerPhysics` is the rule and `MapDrawerPageGesture` is the ownership
// machine; this is the object that holds both to a gesture — the latch, the
// freeze, the live translation, the commit. It lives outside SwiftUI because
// `DragGesture.Value` is a type nothing outside SwiftUI can construct, and the
// layer that wires the tested rule to the rendered view has to be testable.
//
// `pageGesture` is `@ObservationIgnored`, so a computed property over it would
// change value without invalidating any view: when the sheet claims a swipe
// mid-gesture, `.scrollDisabled(...)` would keep its touch-down value and, at
// the large stop, the page would scroll freely under every sheet-owned pull.
// Testing the machine alone cannot see that.
//
// So the state machine's entry points take scalars, and the value
// the view renders from (`pageScrollDisabled`) is an observed STORED property,
// synced at every mutation that can change it. `Tests/MapDrawerStateTests.swift`
// replays gestures through these entry points and — with
// `withObservationTracking` — asserts the view would have been told. The SwiftUI
// wrappers in `Views/MapDrawer.swift` are translation only: `DragGesture.Value`
// to scalars, `ScrollPhase` to `PagePhase`, `withAnimation` around `commit`.

/// One drawer's live geometry: the stop it rests at, the in-flight drag, and
/// enough recent history to tell a resize apart from a tap.
@MainActor
@Observable
public final class MapDrawerState {
    /// The stop the drawer reads as.
    public var stop: MapDrawerStop {
        get { docked ? .large : restingStop }
        set { restingStop = newValue }
    }

    /// Where the bottom sheet rests when it IS a bottom sheet.
    private var restingStop: MapDrawerStop {
        // The freeze is a function of the stop as well as of the swipe — below the tallest stop the page does not scroll at all — so a programmatic st…
        didSet { syncPageScrollDisabled() }
    }

    /// Where the drawer stands when the window is wide enough to dock it — beside the map, or on the lower half of a propped folding display — or `…
    public var dock: MapDrawerDock = .none {
        didSet {
            guard oldValue.isDocked != dock.isDocked else { return }
            // A swipe latched in one shape means nothing in the other.
            latched = nil
            live.drag = 0
            pageGesture.touchEnded()
            syncPageScrollDisabled()
        }
    }

    public var docked: Bool { dock.isDocked }

    /// How much of the map's leading side is not to be framed into — a floating card and its margins, or everything up to the far side of the crease on a bent display.
    public var dockCover: CGFloat { dock.leadingCover }

    /// Live drag translation, positive downward, in its own object.
    public let live = MapDrawerLiveDrag()

    /// Read-only view of the live translation, for geometry maths. Reading it
    /// does not subscribe the reader to per-frame updates.
    public var drag: CGFloat { live.drag }

    /// Whether the page the finger last landed on sat at its top edge.
    public var contentIsAtTop = true

    /// Whether the drawer's page should be scrolling at all right now — the value `mapDrawerScroll` renders `.scrollDisabled(_:)` from.
    public private(set) var pageScrollDisabled = false

    /// Height of the peek stop. Explore needs 360pt for its featured carousel;
    /// the Walk and Create drawers measure their own action block instead, so
    /// peek is exactly "the buttons, and a hint of what's below them".
    public var peekHeight: CGFloat

    @ObservationIgnored private var lastDragAt = Date.distantPast

    /// What the in-flight gesture was decided to be, and when it was decided.
    @ObservationIgnored private var latched: (disposition: MapDrawerDragDisposition, at: Date)?

    /// Who owns the swipe currently under way on the drawer's page. The rule,
    /// and what happens when the platform does not tell us what we asked, are
    /// both in `MapDrawerPageGesture`.
    @ObservationIgnored private var pageGesture = MapDrawerPageGesture()

    /// The clock, injectable so the latch's staleness window is testable.
    /// Release code never touches it: the default is the real clock.
    @ObservationIgnored var now: () -> Date = { Date() }

    /// The stops this drawer rests at (`MapDrawerPhysics.stops`).
    @ObservationIgnored let stops: [MapDrawerStop]

    public init(stop: MapDrawerStop = .medium, peekHeight: CGFloat = 360, stops: [MapDrawerStop] = MapDrawerStop.allCases) {
        self.restingStop = stop
        self.peekHeight = peekHeight
        self.stops = stops
        syncPageScrollDisabled()
    }

    public func physics(viewportHeight: CGFloat) -> MapDrawerPhysics {
        MapDrawerPhysics(viewportHeight: viewportHeight, peekHeight: peekHeight, stops: stops)
    }

    /// True in the moments just after a resize. A drag that ends over a button
    /// still delivers that button's tap, so selection handlers consult this
    /// before acting on what was really the tail of a gesture.
    public var dragRecentlyEnded: Bool {
        now().timeIntervalSince(lastDragAt) < 0.18
    }

    /// Resize the peek stop to fit content that measured itself. Clamped so a
    /// mid-layout zero height can't collapse the drawer. The caller animates —
    /// `mapDrawerPeekMeasure` wraps this in the drawer's standard transaction.
    public func setPeekHeight(_ height: CGFloat) {
        let clamped = max(140, height)
        guard abs(clamped - peekHeight) > 0.5 else { return }
        peekHeight = clamped
    }

    public func height(for stop: MapDrawerStop, viewportHeight: CGFloat) -> CGFloat {
        physics(viewportHeight: viewportHeight).height(for: stop)
    }

    /// Resting height plus the in-flight drag, clamped to the peek/large range.
    public func liveHeight(viewportHeight: CGFloat) -> CGFloat {
        // Propped, the drawer is exactly the half of the display on the table.
        if let height = dock.bottomHeight { return height }
        return physics(viewportHeight: viewportHeight).liveHeight(stop: stop, drag: drag)
    }

    /// The drawer sheds its side inset as it grows past medium, so the largest
    /// stop reads as a full screen rather than a very tall card.
    public func horizontalInset(viewportHeight: CGFloat) -> CGFloat {
        if docked { return 0 }
        return physics(viewportHeight: viewportHeight)
            .horizontalInset(atHeight: liveHeight(viewportHeight: viewportHeight))
    }

    /// How much of the map the drawer covers at rest. Map cameras use this to
    /// frame geometry in the part of the map the drawer isn't sitting on.
    /// What the drawer covers at its peek: a map that keeps this inset stays put while the drawer is
    /// dragged or expanded over it, instead of re-fitting to every stop.
    public func restingObscuredFraction(viewportHeight: CGFloat) -> CGFloat {
        if dock != .none { return obscuredFraction(viewportHeight: viewportHeight) }
        return physics(viewportHeight: viewportHeight).obscuredFraction(stop: .peek)
    }

    public func obscuredFraction(viewportHeight: CGFloat) -> CGFloat {
        switch dock {
        // Beside the map or floating over its side, it covers none of the
        // map's height.
        case .floating: return 0
        // Propped, it covers exactly the half it lies on.
        case .bottom(let height): return viewportHeight > 0 ? min(1, height / viewportHeight) : 0
        case .none: break
        }
        return physics(viewportHeight: viewportHeight).obscuredFraction(stop: stop)
    }

    // MARK: The gesture, as scalars

    /// One frame of a drag, from either origin.
    @discardableResult
    public func dragChanged(
        origin: MapDrawerDragOrigin,
        pageAtTop: Bool,
        translationWidth: CGFloat,
        translationHeight: CGFloat
    ) -> MapDrawerDragDisposition {
        // A panel is not resizable: every drag over it belongs to its content,
        // and the page is never frozen to make room for a resize.
        if docked { return .passThrough }
        // A page drag is watched from its first point so the freeze below can
        // land before the page has scrolled anywhere; the chrome keeps the
        // system pan threshold, since nothing scrolls under it to protect.
        if origin == .content {
            freezePageIfSheetWillClaim(
                pageAtTop: pageAtTop,
                translationWidth: translationWidth,
                translationHeight: translationHeight
            )
        }
        let disposition = decide(
            origin: origin,
            pageAtTop: pageAtTop,
            translationWidth: translationWidth,
            translationHeight: translationHeight
        )
        guard disposition == .resize else { return disposition }
        lastDragAt = now()
        // The freeze has already happened in `freezePageIfSheetWillClaim`,
        // several points earlier than this; the bounce correction covers
        // whatever the page managed in the meantime.
        live.drag = translationHeight
        return disposition
    }

    /// The drag's end.
    public func dragEnded(
        origin: MapDrawerDragOrigin,
        pageAtTop: Bool,
        viewportHeight: CGFloat,
        translationWidth: CGFloat,
        translationHeight: CGFloat,
        predictedTranslationHeight: CGFloat
    ) -> MapDrawerStop? {
        if docked {
            latched = nil
            live.drag = 0
            return nil
        }
        let disposition = decide(
            origin: origin,
            pageAtTop: pageAtTop,
            translationWidth: translationWidth,
            translationHeight: translationHeight
        )
        latched = nil
        // The page scrolls again whatever this drag turned out to be.
        if origin == .content {
            pageGesture.touchEnded()
            syncPageScrollDisabled()
        }
        guard disposition == .resize else {
            live.drag = 0
            return nil
        }
        lastDragAt = now()
        return physics(viewportHeight: viewportHeight).settledStop(
            from: stop,
            origin: origin,
            translationHeight: translationHeight,
            predictedTranslationHeight: predictedTranslationHeight
        )
    }

    /// Commit a settled stop and clear the live translation together — the caller wraps this in one animation transaction.
    public func commit(stop next: MapDrawerStop) {
        stop = next
        live.drag = 0
    }

    /// Whose swipe the page is currently under, for the debug overlay.
    public var pageSwipeOwner: String {
        pageGesture.sheetIsResizing ? "sheet (page frozen)" : pageGesture.owner.rawValue
    }

    /// Forget any swipe in progress. Called when the page underneath is replaced
    /// wholesale (Explore swapping one trail's detail for another's), where a
    /// latch about the old page means nothing about the new one.
    public func resetPageSwipe() {
        pageGesture.touchEnded()
        syncPageScrollDisabled()
    }

    // MARK: The page's own touches

    /// A touch landed on the page, or left it, in the vocabulary `MapDrawerPageGesture` is written and tested in.
    public func pagePhaseChanged(
        from old: MapDrawerPageGesture.PagePhase,
        to new: MapDrawerPageGesture.PagePhase,
        pageAtTop: Bool
    ) {
        pageGesture.pagePhaseChanged(from: old, to: new, pageAtTop: pageAtTop)
        syncPageScrollDisabled()
    }

    /// How far the page is currently pulled past its own top edge.
    public func pageOverscrolled(_ overscroll: CGFloat) {
        live.overscroll = overscroll
        if overscroll <= 0.5, live.cancelsBounce { live.cancelsBounce = false }
    }

    // MARK: Private

    /// What the gesture is entitled to believe about the page.
    private func pageAtTopForGesture(_ pageAtTop: Bool) -> Bool {
        guard stop == .large else { return true }
        return pageGesture.ownerForDrag(pageAtTopNow: pageAtTop) == .sheet
    }

    /// Stop the page scrolling as soon as it is clear the sheet wants this drag.
    private func freezePageIfSheetWillClaim(
        pageAtTop: Bool,
        translationWidth: CGFloat,
        translationHeight: CGFloat
    ) {
        guard !pageGesture.sheetIsResizing else { return }
        guard MapDrawerPhysics.sheetWillClaim(
            stop: stop,
            contentAtTop: pageAtTopForGesture(pageAtTop),
            translationWidth: translationWidth,
            translationHeight: translationHeight
        ) else { return }
        pageGesture.sheetTookTheSwipe()
        // The write the view can see.
        syncPageScrollDisabled()
        if !live.cancelsBounce { live.cancelsBounce = true }
    }

    /// This gesture's disposition, decided once and then remembered.
    private func decide(
        origin: MapDrawerDragOrigin,
        pageAtTop: Bool,
        translationWidth: CGFloat,
        translationHeight: CGFloat
    ) -> MapDrawerDragDisposition {
        if let latched, now().timeIntervalSince(latched.at) < 0.5 {
            self.latched = (latched.disposition, now())
            return latched.disposition
        }
        // Below the engagement threshold nothing is decided yet: the finger may
        // still turn into either, and latching "pass through" here would leave a
        // slow, deliberate pull unable to ever become a resize.
        guard abs(translationHeight)
                >= MapDrawerPhysics.engagementThreshold else { return .passThrough }
        let disposition = MapDrawerPhysics.disposition(
            origin: origin,
            stop: stop,
            contentAtTop: pageAtTopForGesture(pageAtTop),
            translationWidth: translationWidth,
            translationHeight: translationHeight
        )
        latched = (disposition, now())
        return disposition
    }

    /// Re-derive the one value the view renders from. Every mutation of
    /// `pageGesture`, and every change of `stop`, ends here.
    private func syncPageScrollDisabled() {
        let disabled = pageGesture.pageScrollDisabled(atLargestStop: stop == .large)
        if pageScrollDisabled != disabled { pageScrollDisabled = disabled }
    }
}

/// The live drag translation, published separately from everything else about a drawer.
@MainActor
@Observable
public final class MapDrawerLiveDrag {
    public var drag: CGFloat = 0

    /// How far the scroll surface is rubber-banded past its top edge, right now.
    public var overscroll: CGFloat = 0

    /// The sheet is being driven by this page's overscroll, so the rubber band that produced it has to be taken back out.
    public var cancelsBounce = false
}
