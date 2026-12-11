package match.views

import androidx.core.view.ViewCompat
import kotlin.math.roundToInt

// MARK: - Nested scrolling (the port of MapDrawerState.nestedScroll)
//
// View convention: dy > 0 is the finger moving UP (content scrolling
// forward). The Compose connection's `available.y` is the opposite sign,
// so every Compose `y` below is `-dy`.
//
// `MapDrawerView` implements `NestedScrollingParent3` and hands each call
// here; this decides how much of a content drag the drawer takes.

/** Who owns a drag that starts in the drawer's scrolling content, and how much of it the card uses. */
internal class MapDrawerNestedScroll(private val motion: MapDrawerMotion) {

    private var contentDragOwner = MapDrawerContentDragOwner.Undecided

    fun onAccepted(type: Int) {
        if (type == ViewCompat.TYPE_TOUCH) contentDragOwner = MapDrawerContentDragOwner.Undecided
    }

    fun onPreScroll(dy: Int, consumed: IntArray, type: Int) {
        // Compose onPreScroll: only an upward finger (available.y < 0).
        if (type != ViewCompat.TYPE_TOUCH || dy <= 0) return
        val belongs = MapDrawerPhysics.contentDragBelongsToDrawer(
            dy = -dy.toFloat(),
            // Irrelevant upward, and unknowable here.
            contentAtTop = true,
            atFullHeight = motion.atFullHeight(),
            atSmallestHeight = motion.atSmallestHeight(),
        )
        if (belongs) {
            val used = motion.consume(-dy.toFloat()) // negative: the card grew
            consumed[1] += (-used).roundToInt()
        }
    }

    fun onScroll(dyConsumed: Int, dyUnconsumed: Int, type: Int, consumed: IntArray) {
        if (type != ViewCompat.TYPE_TOUCH) return
        val pageConsumed = -dyConsumed.toFloat()
        val available = -dyUnconsumed.toFloat()
        if (pageConsumed <= 0f && available <= 0f) return
        contentDragOwner = MapDrawerPhysics.decideDownwardOwner(
            current = contentDragOwner,
            pageConsumed = pageConsumed,
            leftover = available,
        )
        if (contentDragOwner != MapDrawerContentDragOwner.Drawer) return
        if (available <= 0f) return
        val belongs = MapDrawerPhysics.contentDragBelongsToDrawer(
            dy = available,
            contentAtTop = true,
            atFullHeight = motion.atFullHeight(),
            atSmallestHeight = motion.atSmallestHeight(),
        )
        if (belongs) {
            val used = motion.consume(available) // positive: the card shrank
            consumed[1] += -used.roundToInt()
        }
    }

    /**
     * The port of the Compose connection's `onPreFling`: the gesture boundary.
     * [velocityY] is Compose-signed (positive = finger downward). Returns
     * whether the drawer used the release (so the page must not fling).
     */
    fun endContentDrag(velocityY: Float): Boolean {
        contentDragOwner = MapDrawerContentDragOwner.Undecided
        return motion.release(velocityY)
    }
}
