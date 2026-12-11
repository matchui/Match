import CoreGraphics
import Foundation

// MARK: - Where the map drawer stands in a wide window
//
// On a phone the drawer is a bottom sheet over the map. In a regular-width
// window it docks, and WHERE it docks is decided here, from three facts about
// the window and nothing else — no SwiftUI, so `Tests/MapDrawerStateTests.swift`
// can ask it every question a simulator would.
//
// The convention for a map app on a wide screen — Apple Maps on iPad, Google
// Maps on a tablet — is a map that fills the window and a card FLOATING over
// its leading side. The map is the product; the card is a thing laid on it.
// A panel that takes half the window and gives the map the other reads as two
// apps sharing a screen.
//
// The fold is the one case that overrides the float. iPhone Duo's inner
// display has a crease, and when it is actually bent a card lying across it
// has a ridge through its list. Apple's own answer for "a map and the card for
// the place you tapped" is that the two are pulled apart, each to its own side
// of the fold. So:
//
//   - flat (an iPad, or the Duo open flat): the card floats over the leading
//     side of a full-window map. On a folding display it fills its own half,
//     up to the clearance the system asks for beside the crease — so it is
//     already where it needs to be when the phone bends;
//   - bent, crease running top to bottom (open like a book): the card does not
//     move. What moves is what the map treats as its visible part, which now
//     starts past the crease, so the route and the hiker land on the other
//     half. The map itself still runs underneath: Apple's rule is that
//     scrollable content need not avoid the crease, only what is tapped;
//   - bent, crease running side to side (propped like a laptop): the drawer
//     is the half lying on the table and the map is the half standing up —
//     readable from a distance, with everything tappable on the surface that
//     does not wobble when touched.
//
// Measured on the iPhone Duo simulator, open flat: a window 867pt wide beside
// the system's 84pt vertical bar, the crease reported at x 455.5–495.5 (40pt
// wide even when flat) with 20pt of clearance asked for on each side.

/// The crease of a folding display, in the coordinate space of the layout that
/// is asking. `isActive` is whether the display is actually bent there now; a
/// flat display still reports where its crease is.
public struct DrawerFold: Equatable {
    public var frame: CGRect
    public var isActive: Bool
    /// How far the system asks content to stay from the crease on each side.
    public var clearance: CGFloat = 0
}

public enum MapDrawerDock: Equatable {
    /// The phone's bottom sheet.
    case none
    /// A card `panelWidth` wide floating over the leading side of a map that still fills the window, `margin` in from the edges.
    case floating(panelWidth: CGFloat, margin: CGFloat, cover: CGFloat)
    /// The lower half of a propped display, `height` tall, full width.
    case bottom(height: CGFloat)

    /// A regular-width window at least this wide docks even with no crease to split at.
    public static let minWidth: CGFloat = 700

    /// Neither half of a split may be narrower than this, or shorter than
    /// `minHalfHeight` — below it the dock is worse than the sheet it replaces.
    public static let minHalfWidth: CGFloat = 280
    /// The card is readable between these widths.
    public static let minPanelWidth: CGFloat = 300
    public static let maxPanelWidth: CGFloat = 560
    public static let minHalfHeight: CGFloat = 240

    /// How far a floating card stands in from the window's edges — the same on
    /// every side it has one. At 12 on the leading edge and 22 at the bottom
    /// the card looks pushed into the corner of the display.
    public static let floatMargin: CGFloat = 16

    /// Extra padding a floating card gives its content on each side.
    public static let floatContentInset: CGFloat = 4

    /// Width of the floating card in a window `windowWidth` wide: 56%, so the content leads and the map beside it is context.
    public static func panelWidth(windowWidth: CGFloat) -> CGFloat {
        min(560, max(340, windowWidth * 0.56))
    }

    public static func resolve(windowSize: CGSize, regularWidth: Bool, fold: DrawerFold?) -> MapDrawerDock {
        // Compact width is a phone — the cover display, half a Split View.
        guard regularWidth else { return .none }
        if let fold {
            let crease = fold.frame
            if crease.height >= crease.width {
                // Open like a book. The card takes its own half, stopping at
                // the clearance the system asks for beside the crease.
                let width = min(maxPanelWidth, crease.minX - fold.clearance - floatMargin)
                let trailingHalf = windowSize.width - crease.maxX
                if width >= minPanelWidth, trailingHalf >= minHalfWidth {
                    let cover = fold.isActive
                        ? crease.maxX + fold.clearance      // bent: the map's visible part is the other half
                        : floatMargin + width + floatMargin // flat: just the card
                    return .floating(panelWidth: width, margin: floatMargin, cover: cover)
                }
            } else if fold.isActive {
                // Propped: the half on the table is the drawer.
                let below = windowSize.height - crease.maxY
                if below >= minHalfHeight, crease.minY >= minHalfHeight {
                    return .bottom(height: below)
                }
            }
        }
        guard windowSize.width >= minWidth else { return .none }
        let width = panelWidth(windowWidth: windowSize.width)
        return .floating(panelWidth: width, margin: floatMargin, cover: floatMargin + width + floatMargin)
    }

    public var isDocked: Bool { self != .none }

    /// How much of the map's leading side is not to be framed into. The map
    /// is still drawn there — it fills the window — so this is what its camera
    /// frames around, and what anything pinned to its leading edge clears.
    public var leadingCover: CGFloat {
        if case .floating(_, _, let cover) = self { return cover }
        return 0
    }

    /// The card's own width when it is on the leading side; nil means full width.
    public var panelWidth: CGFloat? {
        if case .floating(let width, _, _) = self { return width }
        return nil
    }

    /// The gap a floating card keeps from the window's edges; zero otherwise.
    public var margin: CGFloat {
        if case .floating(_, let margin, _) = self { return margin }
        return 0
    }

    /// Extra horizontal padding for the content of a floating card.
    public var contentInset: CGFloat {
        if case .floating = self { return MapDrawerDock.floatContentInset }
        return 0
    }

    /// The drawer's fixed height when it is the lower half of a propped display.
    public var bottomHeight: CGFloat? {
        if case .bottom(let height) = self { return height }
        return nil
    }

    /// A short name for cache keys: a map fit is FOR a drawer shape.
    public var shapeKey: String {
        switch self {
        case .none: return ""
        case .floating(_, _, let cover): return "|floating\(Int(cover))"
        case .bottom: return "|propped"
        }
    }
}

// MARK: - Two halves of a wide window

/// Where a screen with no map drawer splits into two columns in a wide window.
public struct WideSplit: Equatable {
    /// Width of the leading column.
    public var leadingWidth: CGFloat
    /// The space between the columns: the crease and its clearance on a folding
    /// display, a plain gutter otherwise.
    public var gap: CGFloat

    /// The gutter between two columns when there is no crease to keep clear of.
    public static let gutter: CGFloat = 24

    /// Nil when the window is a phone's, or when the crease runs side to side
    /// (the device propped like a laptop) — there the halves are top and
    /// bottom, which the phone's own single column already is.
    public static func resolve(windowSize: CGSize, regularWidth: Bool, fold: DrawerFold?) -> WideSplit? {
        guard regularWidth else { return nil }
        if let fold {
            let crease = fold.frame
            if crease.height >= crease.width {
                let leading = crease.minX - fold.clearance
                let trailing = windowSize.width - crease.maxX - fold.clearance
                if leading >= MapDrawerDock.minHalfWidth, trailing >= MapDrawerDock.minHalfWidth {
                    return WideSplit(leadingWidth: leading, gap: crease.width + fold.clearance * 2)
                }
            } else if fold.isActive {
                return nil
            }
        }
        guard windowSize.width >= MapDrawerDock.minWidth else { return nil }
        return WideSplit(leadingWidth: (windowSize.width - gutter) / 2, gap: gutter)
    }
}
