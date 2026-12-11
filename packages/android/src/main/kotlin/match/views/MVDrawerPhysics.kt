package match.views

import kotlin.math.abs
import kotlin.math.min

/** The resting heights a map drawer snaps between. */
enum class MapDrawerStop {
    /** Map-first: only the drawer's own action block is guaranteed visible. */
    Peek,

    /** The working height — roughly the lower half of the screen. */
    Medium,

    /** Full height — nothing left to gain, so an upward drag over the page is
     *  always the page's from here. */
    Large,
}

/** Where a vertical drag started, which is the whole question the sheet has to
 *  answer before it moves. */
enum class MapDrawerDragOrigin {
    /** The grip, or a header the drawer owns, with nothing scrolling under it.
     *  A drag here is always a resize. */
    Chrome,

    /** The scrolling page inside the drawer. A drag here belongs to the page
     *  unless the page has no use for it. */
    Content,
}

/** What a drag turned out to be. */
enum class MapDrawerDragDisposition { Resize, PassThrough }

/** Who owns one swipe over the drawer's scrolling page, once that is settled. */
enum class MapDrawerContentDragOwner {
    /** Nothing downward has happened yet this swipe. */
    Undecided,

    /** The page had somewhere to scroll when the swipe began, so the whole
     *  swipe is the page's — including the part after it reaches the top. */
    Page,

    /** The page was already at its top, so the swipe is the sheet's. */
    Drawer,
}

/** Every rule the map drawer follows, with no framework behind any of it. */
data class MapDrawerPhysics(
    /** The viewport the drawer is measured against — full height, including
     *  whatever the floating tab bar covers. */
    val viewportHeight: Float,
    /** The peek stop's height. Explore fixes it; Walk and Create measure their
     *  own action block into it. */
    val peekHeight: Float,
    /** How much of the screen the drawer may never cover, so the largest stop
     *  still reads as a sheet over a map rather than a screen of its own. On a
     *  phone this is the status bar plus a small margin. */
    val topInset: Float = 8f,
    /** The stops a drag can rest at, in order. A recording drawer has two (collapsed, open); the rest have three. */
    val stops: List<MapDrawerStop> = MapDrawerStop.entries,
) {

    // MARK: Geometry

    fun height(stop: MapDrawerStop): Float {
        val maximum = maxOf(peekHeight, viewportHeight - topInset)
        return when (stop) {
            MapDrawerStop.Peek -> minOf(peekHeight, maximum)
            MapDrawerStop.Medium -> minOf(maximum, maxOf(peekHeight, viewportHeight * 0.58f))
            MapDrawerStop.Large -> maximum
        }
    }

    /** Resting height plus an in-flight drag, clamped to the peek/large range. */
    fun liveHeight(stop: MapDrawerStop, drag: Float): Float =
        (height(stop) - drag).coerceIn(height(MapDrawerStop.Peek), height(MapDrawerStop.Large))

    /** The drawer sheds its side inset as it grows past medium, so the largest
     *  stop reads as a full screen rather than a very tall card. */
    fun horizontalInset(atHeight: Float): Float {
        val medium = height(MapDrawerStop.Medium)
        val large = height(MapDrawerStop.Large)
        if (large <= medium || atHeight <= medium) return 5f
        val expansion = min(1f, (atHeight - medium) / (large - medium))
        return 5f * (1f - expansion)
    }

    /** How much of the map the drawer covers at rest. */
    fun obscuredFraction(stop: MapDrawerStop): Float {
        if (viewportHeight <= 1f) return 0f
        return min(0.92f, height(stop) / viewportHeight)
    }

    /** The stop whose height is closest to [atHeight]. */
    fun nearestStop(atHeight: Float): MapDrawerStop {
        var best = MapDrawerStop.Peek
        var bestDistance = Float.MAX_VALUE
        for (stop in stops.ifEmpty { MapDrawerStop.entries }) {
            val distance = abs(height(stop) - atHeight)
            if (distance < bestDistance) {
                bestDistance = distance
                best = stop
            }
        }
        return best
    }

    // MARK: The gesture

    /**
     * The stop a released drag commits to.
     *
     * @param translation where the finger actually got to.
     * @param predictedTranslation where the system thinks the flick was going.
     *   Used for a [MapDrawerDragOrigin.Chrome] drag and deliberately ignored
     *   for a [MapDrawerDragOrigin.Content] one — see the type's note.
     */
    fun settledStop(
        from: MapDrawerStop,
        origin: MapDrawerDragOrigin,
        translation: Float,
        predictedTranslation: Float,
    ): MapDrawerStop {
        val travel = if (origin == MapDrawerDragOrigin.Chrome) predictedTranslation else translation
        val next = nearestStop(height(from) - travel)
        if (origin != MapDrawerDragOrigin.Content) return next
        return clampedToOneStep(from, next, stops.ifEmpty { MapDrawerStop.entries })
    }

    companion object {
        /** Travel a drag needs before it counts as one at all — the system pan threshold, so ordinary finger jitter on a button stays a tap. */
        const val ENGAGEMENT_THRESHOLD = 12f

        /**
         * Whether a vertical drag over the drawer's SCROLLING CONTENT belongs to
         * the drawer at all — the rule in three lines, with no threshold and no
         * stop vocabulary, so a continuous nested-scroll connection can ask it
         * per delta and a discrete gesture can ask it once.
         *
         * @param dy positive downward.
         * @param contentAtTop whether the page was at its top WHEN THE SWIPE
         *   BEGAN — not whether it is now. A swipe that scrolled to the top
         *   part-way through and kept pulling stays the page's for its whole
         *   length, so the sheet never changes hands under a finger already in
         *   motion. See [MapDrawerContentDragOwner].
         * @param atFullHeight the drawer has no height left to gain.
         * @param atSmallestHeight the drawer has no height left to give.
         */
        fun contentDragBelongsToDrawer(
            dy: Float,
            contentAtTop: Boolean,
            atFullHeight: Boolean,
            atSmallestHeight: Boolean,
        ): Boolean =
            if (dy > 0f) {
                // Downward: the sheet gets only what the page could not use — and only while it has height left to give.
                contentAtTop && !atSmallestHeight
            } else {
                // Upward: grow the sheet first, and once there is no height left
                // to gain the page keeps every drag — so its height never moves
                // under a reader's finger.
                !atFullHeight
            }

        /** Whose drag this is. */
        fun disposition(
            origin: MapDrawerDragOrigin,
            stop: MapDrawerStop,
            contentAtTop: Boolean,
            translationWidth: Float,
            translationHeight: Float,
        ): MapDrawerDragDisposition {
            // A photo rail, a month of hikes, a chip row — these sheets are full
            // of things you swipe sideways. A mostly horizontal drag is never
            // ours.
            if (abs(translationHeight) <= abs(translationWidth)) return MapDrawerDragDisposition.PassThrough
            if (abs(translationHeight) < ENGAGEMENT_THRESHOLD) return MapDrawerDragDisposition.PassThrough
            if (origin == MapDrawerDragOrigin.Chrome) return MapDrawerDragDisposition.Resize
            return if (
                contentDragBelongsToDrawer(
                    dy = translationHeight,
                    contentAtTop = contentAtTop,
                    atFullHeight = stop == MapDrawerStop.Large,
                    atSmallestHeight = stop == MapDrawerStop.Peek,
                )
            ) {
                MapDrawerDragDisposition.Resize
            } else {
                MapDrawerDragDisposition.PassThrough
            }
        }

        /**
         * Who owns this swipe, from what the page did with a downward delta.
         *
         * Called for each downward delta of a gesture and latched on the first
         * one that decides anything: a page that used ANY of it had somewhere to
         * scroll when the finger went down, so the swipe is the page's for its
         * whole length — reaching the top part-way through is the end of the
         * scroll, not the start of a resize. A page that used none of it was
         * already at its top, so the swipe is the sheet's.
         *
         * That is the same rule iOS gets by sampling "at top" once at
         * touch-down, stated in the only terms a nested-scroll connection has.
         *
         * @param pageConsumed how much of the delta the page took (>= 0 downward).
         * @param leftover what the page could not use.
         */
        fun decideDownwardOwner(
            current: MapDrawerContentDragOwner,
            pageConsumed: Float,
            leftover: Float,
        ): MapDrawerContentDragOwner {
            if (current != MapDrawerContentDragOwner.Undecided) return current
            if (pageConsumed > 0f) return MapDrawerContentDragOwner.Page
            if (leftover > 0f) return MapDrawerContentDragOwner.Drawer
            return MapDrawerContentDragOwner.Undecided
        }

        /** One stop per pull from the page. Two at once is how a reader ends up
         *  looking at a map they did not ask to see. */
        fun clampedToOneStep(from: MapDrawerStop, to: MapDrawerStop, order: List<MapDrawerStop> = MapDrawerStop.entries): MapDrawerStop {
            val start = order.indexOf(from)
            val target = order.indexOf(to)
            return order[target.coerceIn(start - 1, start + 1).coerceIn(0, order.size - 1)]
        }

        /**
         * Where a released drag comes to rest. A quick or short deliberate swipe advances one
         * stop from where the drag started (more when the momentum carries further), so it
         * never snaps back; otherwise the nearest stop to the projected height wins.
         *
         * @param velDp height velocity in dp/s (positive = growing).
         * @param netDp height change since the drag started, in dp.
         * @param lastDtMs time span of the recent samples; under 8 ms is a single-frame flick.
         * @param lastDirDp height change across the recent samples.
         */
        fun settleTarget(
            origin: MapDrawerStop,
            projected: MapDrawerStop,
            order: List<MapDrawerStop>,
            velDp: Float,
            netDp: Float,
            lastDtMs: Long,
            lastDirDp: Float,
            oneStepOnly: Boolean,
        ): MapDrawerStop {
            val travel = kotlin.math.abs(netDp)
            val flickDir = when {
                kotlin.math.abs(velDp) >= 280f && travel >= 8f -> if (velDp > 0f) 1 else -1
                (lastDtMs < 8L && travel >= 20f) || (travel >= 48f && netDp * lastDirDp >= 0f) -> if (netDp > 0f) 1 else -1
                else -> 0
            }
            if (flickDir == 0) return if (oneStepOnly) clampedToOneStep(origin, projected, order) else projected
            val step = order[(order.indexOf(origin).coerceAtLeast(0) + flickDir).coerceIn(0, order.lastIndex)]
            if (oneStepOnly) return step
            val further = (order.indexOf(projected) - order.indexOf(step)) * flickDir > 0
            return if (further) projected else step
        }
    }
}
