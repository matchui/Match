import Foundation

/// Shared by the UIKit and AppKit fixed-height columns. A jump never walks
/// through the intervening rows, and a resize can expose both ends at once.
enum MatchRowWindow {
    static func indices(in bounds: CGRect, top: CGFloat, height: CGFloat, count: Int) -> Range<Int> {
        let first = max(0, min(count, Int(floor((bounds.minY - top) / height)) - 1))
        let end = max(first, min(count, Int(ceil((bounds.maxY - top) / height)) + 1))
        return first..<end
    }

    static func missing(in next: Range<Int>, from old: Range<Int>, _ mount: (Range<Int>) -> Void) {
        guard !next.isEmpty else { return }
        if next.lowerBound < old.lowerBound { mount(next.lowerBound..<min(next.upperBound, old.lowerBound)) }
        if next.upperBound > old.upperBound { mount(max(next.lowerBound, old.upperBound)..<next.upperBound) }
    }
}

#if canImport(UIKit)
import UIKit

/// A scrollable Match column for fixed-height rows. The provider receives only
/// missing indices, in document order. Keep durable row state in the model:
/// views outside the viewport and its one-row margin are discarded.
@MainActor public final class MUFixedRowList: UIScrollView {
    public let header: MUFragmentView
    public var onTap: (String, String) -> Void = { _, _ in } {
        didSet { header.onTap = onTap }
    }
    private var count = 0
    private var rowHeight: CGFloat = 1
    private var provide: ((Range<Int>) -> [MatchNode])?
    private var mounted: [Int: MUFragmentView] = [:]
    private var range = 0..<0

    public init(theme: MUTheme? = nil) {
        header = MUFragmentView(theme: theme)
        super.init(frame: .zero)
        header.spacing = 0
        header.onHeightChange = { [weak self] in self?.setNeedsLayout() }
        addSubview(header)
    }

    public required init?(coder: NSCoder) { fatalError("MUFixedRowList is created in code") }

    /// Call again when the data or its ordering changes. Return one node per
    /// requested index, with each node sized to fit within rowHeight points.
    public func setRows(count: Int, rowHeight: CGFloat, provide: @escaping (Range<Int>) -> [MatchNode]) {
        precondition(count >= 0 && rowHeight.isFinite && rowHeight > 0)
        self.count = count
        self.rowHeight = rowHeight
        self.provide = provide
        for view in mounted.values { view.removeFromSuperview() }
        mounted.removeAll(keepingCapacity: true)
        range = 0..<0
        setNeedsLayout()
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0, let provide else { return }
        let width = bounds.width
        let top = header.height(forWidth: width)
        let size = CGSize(width: width, height: top + CGFloat(count) * rowHeight)
        let resized = header.frame.size != CGSize(width: width, height: top)
        if resized { header.frame = CGRect(x: 0, y: 0, width: width, height: top) }
        if contentSize != size { contentSize = size }

        let next = MatchRowWindow.indices(in: bounds, top: top, height: rowHeight, count: count)
        guard resized || range != next else { return }
        for i in range where !next.contains(i) {
            mounted.removeValue(forKey: i)?.removeFromSuperview()
        }
        // A scroll can uncover rows above and below the previous viewport.
        // A jump to a disjoint range needs just one request, even at row 1M.
        func mount(_ indices: Range<Int>) {
            guard !indices.isEmpty else { return }
            let nodes = provide(indices)
            precondition(nodes.count == indices.count, "Expected one Match node per row")
            for (i, node) in zip(indices, nodes) {
                let view = MUFragmentView(theme: header.theme)
                view.onTap = { [weak self] in self?.onTap($0, $1) }
                view.set([node])
                mounted[i] = view
                addSubview(view)
            }
        }
        MatchRowWindow.missing(in: next, from: range, mount)
        for i in next where resized || !range.contains(i) {
            mounted[i]?.frame = CGRect(x: 0, y: top + CGFloat(i) * rowHeight, width: width, height: rowHeight)
        }
        range = next
    }
}
#endif
