import UIKit

/// The snapping photo row of the hike page's photos card (and the live nav sheet's): tiles 224 pt
/// tall, a portrait frame narrower than a landscape one, each snapping to the leading edge; under
/// the row, page dots (at most seven: past that they show a compressed position) and a trailing
/// note on the same line. The tiles are the caller's views, made once per id.
@MainActor
open class MUPhotoCarouselView: UIView, UIScrollViewDelegate {
    public static let rowHeight: CGFloat = 224
    private static let gap: CGFloat = 8
    private static let peek: CGFloat = 34

    /// Sits to the right of the dots, on the same line (the "N Private" note). Sized by `sizeThatFits`.
    public var trailing: UIView? {
        didSet {
            oldValue?.removeFromSuperview()
            if let trailing { addSubview(trailing) }
            sizeChanged()
        }
    }
    /// The photo snapped to the leading edge.
    public private(set) var visibleID: String?
    public var onVisibleChange: ((String?) -> Void)?

    private let dotActive: UIColor
    private let dotInactive: UIColor
    private let scroll = UIScrollView()
    private let dotsRow = UIView()
    private var dots: [UIView] = []
    private var ids: [String] = []
    private var tiles: [String: UIView] = [:]
    private var portrait: [String: Bool] = [:]
    private var lastHeight: CGFloat = -1

    public var accessibilityPageLabel: ((Int, Int) -> String) = { "\($0) / \($1)" }

    public init(dotActive: UIColor = .systemGreen, dotInactive: UIColor = UIColor.tertiaryLabel.withAlphaComponent(0.35)) {
        self.dotActive = dotActive
        self.dotInactive = dotInactive
        super.init(frame: .zero)
        scroll.showsHorizontalScrollIndicator = false
        scroll.decelerationRate = .fast
        scroll.delegate = self
        scroll.clipsToBounds = false
        addSubview(scroll)
        dotsRow.isAccessibilityElement = true
        addSubview(dotsRow)
        clipsToBounds = false
    }

    public required init?(coder: NSCoder) { fatalError("made in code") }

    /// The row's photos, in order. `tile` makes the view for an id seen for the first time; an id
    /// already shown keeps its view. A snapped photo that left the row gives way to the first.
    public func setItems(_ newIDs: [String], tile: (String) -> UIView) {
        for (id, view) in tiles where !newIDs.contains(id) {
            view.removeFromSuperview()
            tiles[id] = nil
            portrait[id] = nil
        }
        for id in newIDs where tiles[id] == nil {
            let view = tile(id)
            tiles[id] = view
            scroll.addSubview(view)
        }
        ids = newIDs
        if visibleID.map({ !newIDs.contains($0) }) ?? true {
            visibleID = newIDs.first
            scroll.contentOffset.x = 0
            onVisibleChange?(visibleID)
        }
        rebuildDots()
        sizeChanged()
    }

    /// A portrait photo gets a narrower tile; an unknown one is drawn landscape.
    public func setPortrait(_ isPortrait: Bool, for id: String) {
        guard portrait[id] != isPortrait else { return }
        portrait[id] = isPortrait
        setNeedsLayout()
    }

    // MARK: Layout

    private var bottomHeight: CGFloat {
        let dotsH: CGFloat = ids.count > 1 ? 5 : 0
        let trailingH = trailing.map { $0.sizeThatFits(CGSize(width: bounds.width, height: 100)).height } ?? 0
        return max(dotsH, trailingH)
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: Self.rowHeight + 12 + bottomHeight)
    }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: Self.rowHeight + 12 + bottomHeight)
    }

    private func sizeChanged() {
        setNeedsLayout()
        invalidateIntrinsicContentSize()
        let h = intrinsicContentSize.height
        if abs(h - lastHeight) > 0.5 {
            lastHeight = h
            muSlotSizeChanged()
        }
    }

    private func tileWidth(_ id: String, rowWidth w: CGFloat) -> CGFloat {
        if portrait[id] == true { return min(168, max(142, w * 0.48)) }
        // A landscape frame takes nearly the full width: two side by side would each be too small to read.
        return ids.count == 1 ? w : max(220, w - Self.peek)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let w = bounds.width
        scroll.frame = CGRect(x: 0, y: 0, width: w, height: Self.rowHeight)
        var x: CGFloat = 0
        for id in ids {
            guard let tile = tiles[id] else { continue }
            let tw = tileWidth(id, rowWidth: w)
            tile.frame = CGRect(x: x, y: 0, width: tw, height: Self.rowHeight)
            x += tw + Self.gap
        }
        scroll.contentSize = CGSize(width: max(0, x - Self.gap), height: Self.rowHeight)
        scroll.contentInset.right = ids.count > 1 ? Self.peek : 0

        let y = Self.rowHeight + 12
        let bh = bottomHeight
        var dotsW: CGFloat = 0
        if ids.count > 1 { dotsW = layoutDots() }
        dotsRow.frame = CGRect(x: 0, y: y + (bh - 5) / 2, width: dotsW, height: 5)
        if let trailing {
            let s = trailing.sizeThatFits(CGSize(width: max(0, w - dotsW - 18), height: 100))
            trailing.frame = CGRect(x: w - s.width, y: y + (bh - s.height) / 2, width: s.width, height: s.height)
        }
        let h = intrinsicContentSize.height
        if abs(h - lastHeight) > 0.5 { sizeChanged() }
    }

    // MARK: Dots

    private var currentIndex: Int { ids.firstIndex { $0 == visibleID } ?? 0 }

    /// More photos than dots: the dots show a compressed position along the roll.
    private var activeDot: Int {
        let count = min(ids.count, 7)
        let current = currentIndex
        guard ids.count > count else { return current }
        return Int((Double(current) / Double(ids.count - 1) * Double(count - 1)).rounded())
    }

    private func rebuildDots() {
        let count = ids.count > 1 ? min(ids.count, 7) : 0
        while dots.count > count { dots.removeLast().removeFromSuperview() }
        while dots.count < count {
            let dot = UIView()
            dot.layer.cornerRadius = 2.5
            dotsRow.addSubview(dot)
            dots.append(dot)
        }
        paintDots()
    }

    private func paintDots() {
        let active = activeDot
        for (i, dot) in dots.enumerated() { dot.backgroundColor = i == active ? dotActive : dotInactive }
        dotsRow.isHidden = dots.isEmpty
        dotsRow.accessibilityLabel = accessibilityPageLabel(currentIndex + 1, ids.count)
    }

    // MARK: Snapping

    /// Where each tile's leading edge sits when it is snapped.
    private var snapOffsets: [CGFloat] {
        let maxX = max(0, scroll.contentSize.width + scroll.contentInset.right - scroll.bounds.width)
        return ids.compactMap { id in tiles[id].map { tile in min(tile.frame.minX, maxX) } }
    }

    public func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint,
                                   targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        let offsets = snapOffsets
        guard !offsets.isEmpty else { return }
        let current = scrollView.contentOffset.x
        let target: CGFloat
        if velocity.x > 0.2 {
            target = offsets.first { $0 > current + 1 } ?? offsets.last!
        } else if velocity.x < -0.2 {
            target = offsets.last { $0 < current - 1 } ?? offsets.first!
        } else {
            let wanted = targetContentOffset.pointee.x
            target = offsets.min { abs($0 - wanted) < abs($1 - wanted) }!
        }
        targetContentOffset.pointee.x = target
    }

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let x = scrollView.contentOffset.x
        let offsets = snapOffsets
        guard let i = offsets.indices.min(by: { abs(offsets[$0] - x) < abs(offsets[$1] - x) }) else { return }
        let id = ids[i]
        guard id != visibleID else { return }
        visibleID = id
        onVisibleChange?(id)
        paintDots()
        UIView.animate(withDuration: 0.2) { self.layoutDots() }
    }

    /// Lays the dots out from the leading edge (the snapped one wide); returns the row's width.
    @discardableResult
    private func layoutDots() -> CGFloat {
        let active = activeDot
        var dx: CGFloat = 0
        for (i, dot) in dots.enumerated() {
            let dw: CGFloat = i == active ? 14 : 5
            dot.frame = CGRect(x: dx, y: 0, width: dw, height: 5)
            dx += dw + 5
        }
        return max(0, dx - 5)
    }
}
