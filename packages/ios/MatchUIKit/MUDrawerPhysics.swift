import Foundation

/// The resting heights a map drawer snaps between.
public enum MapDrawerStop: String, CaseIterable, Sendable {
    /// Map-first: only the drawer's own action block is guaranteed visible.
    /// The floor — the drawer has no height left to give, so from here a
    /// downward drag over the page is always the page's.
    case peek
    /// The working height — roughly the lower half of the screen.
    case medium
    /// Full height — the drawer has no more to gain, so from here an upward
    /// drag over the page is always the page's.
    case large
}

/// Where a vertical drag started, which is the whole question the sheet has to
/// answer before it moves.
public enum MapDrawerDragOrigin: String, Sendable {
    /// The grip, the list header, the detail's sticky bar — chrome the drawer
    /// owns, with nothing scrolling underneath it. A drag here is always a
    /// resize.
    case chrome
    /// The scrolling page inside the drawer. A drag here belongs to the page
    /// unless the page has no use for it.
    case content
}

/// What a drag turned out to be.
public enum MapDrawerDragDisposition: String, Sendable {
    /// The drawer takes it and changes height.
    case resize
    /// The drawer ignores it entirely — it scrolls the content, or taps
    /// whatever is under the finger.
    case passThrough
}

/// Every rule the map drawer follows, with no framework behind any of it.
public struct MapDrawerPhysics: Sendable {

    /// How much of the screen the drawer may never cover, so the largest stop
    /// still reads as a sheet over a map rather than a screen of its own.
    public var topInset: CGFloat

    /// The viewport the drawer is measured against — full height, including
    /// whatever the floating tab bar covers.
    public var viewportHeight: CGFloat

    /// The peek stop's height. Explore fixes it; Walk and Create measure their
    /// own action block into it.
    public var peekHeight: CGFloat

    /// The stops a drag can rest at, in order. A recording drawer has two (collapsed, open); the rest have three.
    public var stops: [MapDrawerStop]

    public init(viewportHeight: CGFloat, peekHeight: CGFloat, topInset: CGFloat = 8, stops: [MapDrawerStop] = MapDrawerStop.allCases) {
        self.viewportHeight = viewportHeight
        self.peekHeight = peekHeight
        self.topInset = topInset
        self.stops = stops.isEmpty ? MapDrawerStop.allCases : stops
    }

    // MARK: Geometry

    public func height(for stop: MapDrawerStop) -> CGFloat {
        let maximum = max(peekHeight, viewportHeight - topInset)
        switch stop {
        case .peek:   return min(peekHeight, maximum)
        case .medium: return min(maximum, max(peekHeight, viewportHeight * 0.58))
        case .large:  return maximum
        }
    }

    /// Resting height plus an in-flight drag, clamped to the peek/large range.
    public func liveHeight(stop: MapDrawerStop, drag: CGFloat) -> CGFloat {
        min(height(for: .large), max(height(for: .peek), height(for: stop) - drag))
    }

    /// The drawer sheds its side inset as it grows past medium, so the largest
    /// stop reads as a full screen rather than a very tall card.
    public func horizontalInset(atHeight height: CGFloat) -> CGFloat {
        let mediumHeight = self.height(for: .medium)
        let largeHeight = self.height(for: .large)
        guard largeHeight > mediumHeight, height > mediumHeight else { return 5 }
        let expansion = min(1, (height - mediumHeight) / (largeHeight - mediumHeight))
        return 5 * (1 - expansion)
    }

    /// How much of the map the drawer covers at rest. Map cameras use this to
    /// frame geometry in the part of the map the drawer isn't sitting on — so
    /// it is capped below 1, because a fully covered map has nothing to frame in.
    public func obscuredFraction(stop: MapDrawerStop) -> CGFloat {
        guard viewportHeight > 1 else { return 0 }
        return min(0.92, height(for: stop) / viewportHeight)
    }

    /// The stop whose height is closest to `height`. Ties go to the smaller
    /// stop, because `MapDrawerStop.allCases` is ordered peek → large and the
    /// first minimum wins — the same order `MapDrawerStop.entries` gives Kotlin.
    public func nearestStop(to height: CGFloat) -> MapDrawerStop {
        var best = MapDrawerStop.peek
        var bestDistance = CGFloat.infinity
        for stop in stops {
            let distance = abs(self.height(for: stop) - height)
            if distance < bestDistance {
                bestDistance = distance
                best = stop
            }
        }
        return best
    }

    // MARK: The gesture

    /// Travel a drag needs before it counts as one at all — the system pan threshold, so ordinary finger jitter on a button stays a tap.
    public static let engagementThreshold: CGFloat = 12

    /// Travel at which a drag's DIRECTION is settled, well before its disposition is.
    public static let directionThreshold: CGFloat = 2

    /// Whether the sheet is going to claim this drag, decided as early as the
    /// direction allows. Same rule as `disposition`, asked sooner and used only
    /// to stop the page scrolling underneath it.
    public static func sheetWillClaim(
        stop: MapDrawerStop,
        contentAtTop: Bool,
        translationWidth: CGFloat,
        translationHeight: CGFloat
    ) -> Bool {
        guard abs(translationHeight) > abs(translationWidth) else { return false }
        guard abs(translationHeight) >= directionThreshold else { return false }
        return contentDragBelongsToDrawer(
            dy: translationHeight,
            contentAtTop: contentAtTop,
            atFullHeight: stop == .large,
            atSmallestHeight: stop == .peek
        )
    }

    /// Whether a vertical drag over the drawer's SCROLLING CONTENT belongs to the drawer at all — the rule in three lines, with no threshold and no…
    public static func contentDragBelongsToDrawer(
        dy: CGFloat,
        contentAtTop: Bool,
        atFullHeight: Bool,
        atSmallestHeight: Bool
    ) -> Bool {
        if dy > 0 {
            // Downward: the sheet gets only what the page could not use — and only while it has height left to give.
            return contentAtTop && !atSmallestHeight
        }
        // Upward: grow the sheet first, and once there is no height left to
        // gain the page keeps every drag — so its height never moves under a
        // reader's finger. The two directions are the same sentence.
        return !atFullHeight
    }

    /// Whose drag this is.
    public static func disposition(
        origin: MapDrawerDragOrigin,
        stop: MapDrawerStop,
        contentAtTop: Bool,
        translationWidth: CGFloat,
        translationHeight: CGFloat
    ) -> MapDrawerDragDisposition {
        // A photo rail, a month of hikes, a chip row — these sheets are full of
        // things you swipe sideways. A mostly horizontal drag is never ours.
        guard abs(translationHeight) > abs(translationWidth) else { return .passThrough }
        guard abs(translationHeight) >= engagementThreshold else { return .passThrough }
        if origin == .chrome { return .resize }
        return contentDragBelongsToDrawer(
            dy: translationHeight,
            contentAtTop: contentAtTop,
            atFullHeight: stop == .large,
            atSmallestHeight: stop == .peek
        ) ? .resize : .passThrough
    }

    /// The stop a released drag commits to.
    public func settledStop(
        from stop: MapDrawerStop,
        origin: MapDrawerDragOrigin,
        translationHeight: CGFloat,
        predictedTranslationHeight: CGFloat
    ) -> MapDrawerStop {
        let travel = origin == .chrome ? predictedTranslationHeight : translationHeight
        let next = nearestStop(to: height(for: stop) - travel)
        guard origin == .content else { return next }
        return Self.clampedToOneStep(from: stop, to: next, order: stops)
    }

    /// One stop per pull from the page. Two at once is how a reader ends up
    /// looking at a map they did not ask to see.
    public static func clampedToOneStep(from: MapDrawerStop, to: MapDrawerStop, order: [MapDrawerStop] = MapDrawerStop.allCases) -> MapDrawerStop {
        guard let start = order.firstIndex(of: from), let target = order.firstIndex(of: to) else { return to }
        let clamped = min(start + 1, max(start - 1, target))
        return order[clamped]
    }
}

/// Who owns one swipe over the drawer's scrolling page, and how that survives the platform telling us less than we asked for.
public struct MapDrawerPageGesture: Equatable, Sendable {

    public enum Owner: String, Sendable {
        /// No finger has been seen down on the page since the last one lifted.
        case undecided
        /// The page was at its top when the finger landed: the sheet's swipe.
        case sheet
        /// The page had somewhere to scroll: the page's swipe, all of it.
        case page
    }

    public private(set) var owner: Owner = .undecided

    /// The sheet has taken the swipe currently on the page and is resizing on it, so the page's own scrolling is switched OFF for the rest of it.
    public private(set) var sheetIsResizing = false

    public init() {}

    /// The sheet has taken this swipe. Idempotent.
    public mutating func sheetTookTheSwipe() {
        sheetIsResizing = true
    }

    /// Whether the page's own scrolling should be off right now.
    public func pageScrollDisabled(atLargestStop: Bool) -> Bool {
        sheetIsResizing || !atLargestStop
    }

    /// A scroll surface's phase, in the terms every platform this ships on happens to share.
    public enum PagePhase: String, Sendable {
        case idle
        /// A finger is down and the page is not moving.
        case tracking
        /// A finger is down and dragging the page.
        case interacting
        /// The finger has gone and the page is coasting.
        case decelerating
        /// The page is animating its OWN content offset.
        case animating
    }

    /// The page's scroll phase changed.
    public mutating func pagePhaseChanged(from old: PagePhase, to new: PagePhase, pageAtTop: Bool) {
        let fingerWasGone = old == .idle || old == .decelerating
        if new == .tracking || new == .interacting {
            if fingerWasGone {
                owner = pageAtTop ? .sheet : .page
                sheetIsResizing = false
            }
            return
        }
        if new == .idle || new == .decelerating { touchEnded() }
    }

    /// Forget the swipe in progress, so the next drag decides for itself.
    public mutating func touchEnded() {
        owner = .undecided
        // Load-bearing. A page left unscrollable is a worse failure than any
        // this type exists to prevent, so every path out of a swipe clears it,
        // and a new touch clears it again on the way in.
        sheetIsResizing = false
    }

    /// Who owns a drag that has just been recognised on the page.
    public mutating func ownerForDrag(pageAtTopNow: Bool) -> Owner {
        if owner == .undecided { owner = pageAtTopNow ? .sheet : .page }
        return owner
    }

    /// Whether the sheet may take a drag on the page right now, without
    /// committing to an answer. For a caller that only wants to know whether to
    /// draw something, not to decide the gesture.
    public func sheetMayTake(pageAtTopNow: Bool) -> Bool {
        switch owner {
        case .sheet: return true
        case .page: return false
        case .undecided: return pageAtTopNow
        }
    }
}
