import UIKit
#if canImport(MatchCore)
import MatchCore
#endif

// MARK: - Horizontal list / carousel

final class MUHListContent: MUContent, UIScrollViewDelegate {
    private let scroll = UIScrollView()
    private let box = UIView()
    private var list: MatchList?
    private var gap: CGFloat = 10
    private var peek: CGFloat = 0
    private var index: Int?
    private var reported: Int?
    private var frames: [CGRect] = []
    private var laidOut = false

    override init(host: MUNodeView) {
        super.init(host: host)
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.clipsToBounds = false
        scroll.delegate = self
        scroll.decelerationRate = .fast
        scroll.addSubview(box)
        host.addSubview(scroll)
    }

    override var kidsParent: UIView { box }
    override var greedyW: Bool { true }

    override func configure(_ node: MatchNode) {
        guard case .list(let l) = node.kind else { return }
        let old = list
        list = l
        gap = CGFloat(l.gap ?? 10)
        peek = CGFloat(l.peek ?? 0)
        scroll.decelerationRate = l.snap != nil ? .fast : .normal
        host.setKids(l.children ?? [], env: childEnv())
        if l.index != old?.index, let i = l.index, laidOut {
            index = i
            DispatchQueue.main.async { [weak self] in self?.scrollTo(i, animated: true) }
        } else if !laidOut { index = l.index }
    }

    private func itemWidth(_ w: CGFloat?) -> CGFloat? {
        guard list?.itemWidth == "p", let w else { return nil }
        return max(0, w - peek * 2)
    }

    override func measure(_ p: MUProposal) -> CGSize {
        let iw = itemWidth(p.w)
        var h: CGFloat = 0, total: CGFloat = 0
        for k in kids {
            let s = k.measure(MUProposal(iw))
            h = max(h, s.height)
            total += (iw ?? s.width) + gap
        }
        return CGSize(width: p.w ?? max(0, total - gap + peek * 2), height: h)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        // Bleed to the node's full padded width so cards scroll edge to edge like scrollClipDisabled.
        let iw = itemWidth(rect.width)
        var x = peek
        frames.removeAll(keepingCapacity: true)
        for k in kids {
            var s = k.measure(MUProposal(iw))
            if let iw { s.width = iw }
            let f = CGRect(x: x, y: 0, width: s.width, height: s.height)
            frames.append(f)
            k.place(f)
            x += s.width + gap
        }
        let contentW = max(rect.width, x - gap + peek)
        let offset = scroll.contentOffset
        scroll.frame = rect
        box.frame = CGRect(x: 0, y: 0, width: contentW, height: rect.height)
        scroll.contentSize = box.bounds.size
        if !laidOut {
            laidOut = true
            if let i = index, i > 0 { scrollTo(i, animated: false) }
        } else {
            scroll.contentOffset = CGPoint(x: min(offset.x, max(0, contentW - rect.width)), y: 0)
        }
        applyEffect()
    }

    private func target(_ i: Int) -> CGFloat {
        guard frames.indices.contains(i) else { return 0 }
        let maxX = max(0, scroll.contentSize.width - scroll.bounds.width)
        let x = list?.snap == "c" ? frames[i].midX - scroll.bounds.width / 2 : frames[i].minX - peek
        return min(max(0, x), maxX)
    }

    private func scrollTo(_ i: Int, animated: Bool) {
        scroll.setContentOffset(CGPoint(x: target(i), y: 0), animated: animated)
        reported = i
    }

    private func nearest(_ x: CGFloat) -> Int {
        var best = 0
        var dist = CGFloat.greatestFiniteMagnitude
        for i in frames.indices {
            let d = abs(target(i) - x)
            if d < dist { dist = d; best = i }
        }
        return best
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        guard list?.snap != nil, !frames.isEmpty else { return }
        var i = nearest(targetContentOffset.pointee.x)
        let here = nearest(scrollView.contentOffset.x)
        // A flick always advances one item, like view-aligned paging.
        if list?.itemWidth == "p" || list?.snap == "p" {
            if velocity.x > 0.3 { i = min(here + 1, frames.count - 1) } else if velocity.x < -0.3 { i = max(here - 1, 0) } else { i = here }
        }
        targetContentOffset.pointee.x = target(i)
    }

    private func report() {
        guard let action = list?.indexAction, !frames.isEmpty else { return }
        let i = nearest(scroll.contentOffset.x)
        guard i != reported else { return }
        reported = i
        if list?.index != nil ? i != list?.index : i != 0 { ctx.onTap(action, String(i)) }
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { report() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if !decelerate { report() } }
    func scrollViewDidScroll(_ scrollView: UIScrollView) { applyEffect() }

    /// Carousel effect: items off centre shrink and dim.
    private func applyEffect() {
        guard list?.effect == "c", scroll.bounds.width > 0 else { return }
        let mid = scroll.contentOffset.x + scroll.bounds.width / 2
        for (i, k) in kids.enumerated() where frames.indices.contains(i) {
            let d = min(1, abs(frames[i].midX - mid) / max(frames[i].width, 1))
            let s = 1 - 0.08 * d
            k.transform = CGAffineTransform(scaleX: s, y: s)
            k.alpha = 1 - 0.28 * d
        }
    }
}

// MARK: - Nested vertical scroll

final class MUScrollListContent: MUContent {
    private let scroll = UIScrollView()
    private var column: MUColumn!
    private var list: MatchList?
    private var contentH: CGFloat = 0
    private var laidOut = false
    private var pendingScroll: String?
    /// The room layout gave this scroll, and how far it runs on past it under the screen's bars and foot (`runUnder`).
    private(set) var box = CGRect.zero
    private var under = UIEdgeInsets.zero
    var scrollView: UIScrollView { scroll }

    override init(host: MUNodeView) {
        super.init(host: host)
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = true
        host.addSubview(scroll)
        column = MUColumn(ctx: host.ctx, container: scroll)
    }

    override var greedyW: Bool { true }
    override var greedyH: Bool { true }

    override func configure(_ node: MatchNode) {
        guard case .list(let l) = node.kind else { return }
        if let t = l.scrollTo, !t.isEmpty, t != list?.scrollTo { pendingScroll = t }
        list = l
        column.spacing = CGFloat(l.gap ?? 10)
        column.set(l.children ?? [], env: childEnv())
    }

    override func traitsChanged() { column.refreshTraits() }

    override func measure(_ p: MUProposal) -> CGSize {
        if let w = p.w, let h = p.h { return CGSize(width: w, height: h) }
        let w = p.w ?? 320
        column.markDirty()
        let h = column.layout(width: w)
        return CGSize(width: w, height: p.h ?? h)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        box = rect
        contentH = column.layout(width: rect.width)
        place(under)
        laidOut = true
    }

    /// Lets the content pass under what floats over the screen's edges, and rest clear of it.
    func runUnder(top: CGFloat, bottom: CGFloat) {
        let next = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
        if next != under { place(next) }
    }

    private func place(_ next: UIEdgeInsets) {
        let old = scroll.contentInset, y = scroll.contentOffset.y
        let atTop = y <= 1 - old.top
        let atBottom = y >= scroll.contentSize.height + old.bottom - scroll.bounds.height - 4
        under = next
        if next != .zero, scroll.contentInsetAdjustmentBehavior != .never { scroll.contentInsetAdjustmentBehavior = .never }
        scroll.keyboardDismissMode = next.bottom > 0 ? .interactive : .none
        // Content fades out under the bars; the automatic style can end it at a hard line.
        if #available(iOS 26.0, *), next != .zero, scroll.topEdgeEffect.style != .soft {
            scroll.topEdgeEffect.style = .soft
            scroll.bottomEdgeEffect.style = .soft
        }
        let frame = CGRect(x: box.minX, y: box.minY - next.top, width: box.width, height: box.height + next.top + next.bottom)
        if scroll.frame != frame { scroll.frame = frame }
        if old != next { scroll.contentInset = next }
        scroll.contentSize = CGSize(width: box.width, height: contentH)
        let top = -next.top, maxY = max(top, contentH + next.bottom - frame.height)
        if let id = pendingScroll, let f = column.frame(ofId: id) {
            pendingScroll = nil
            scroll.setContentOffset(CGPoint(x: 0, y: min(maxY, max(top, f.maxY + next.bottom - frame.height))), animated: laidOut)
        } else if list?.anchor == "bottom", !laidOut || atBottom {
            scroll.contentOffset = CGPoint(x: 0, y: maxY)
        } else if old.top != next.top {
            scroll.contentOffset = CGPoint(x: 0, y: atTop ? top : min(maxY, y - (next.top - old.top)))
        }
    }
}

// MARK: - Native table (inset / grouped / plain) with swipe actions, delete and move

final class MUTableCell: UITableViewCell {
    weak var nodeView: MUNodeView?
    func host(_ v: MUNodeView) {
        if nodeView !== v || v.superview !== contentView {
            contentView.subviews.forEach { $0.removeFromSuperview() }
            contentView.addSubview(v)
            nodeView = v
        }
        setNeedsLayout()
    }
    override func systemLayoutSizeFitting(_ targetSize: CGSize, withHorizontalFittingPriority h: UILayoutPriority, verticalFittingPriority v: UILayoutPriority) -> CGSize {
        guard let nv = nodeView else { return CGSize(width: targetSize.width, height: 44) }
        let m = contentView.layoutMargins
        let s = nv.measure(MUProposal(max(0, targetSize.width - m.left - m.right)))
        return CGSize(width: targetSize.width, height: max(52, s.height + 30))
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        guard let v = nodeView else { return }
        let m = contentView.layoutMargins
        let w = max(0, contentView.bounds.width - m.left - m.right)
        let s = v.measure(MUProposal(w))
        v.place(CGRect(x: m.left, y: (contentView.bounds.height - s.height) / 2, width: s.width, height: s.height))
    }
}

/// A native table over Match nodes; used by list nodes with a style and by form/list screen layouts.
@MainActor final class MUTableBox: NSObject, UITableViewDataSource, UITableViewDelegate {
    private struct Section {
        var header: String?
        var footer: String?
        var rows: [MUNodeView]
        var loose: Bool
    }
    let ctx: MUContext
    unowned let parent: UIView
    private(set) var table: UITableView?
    private var style = ""
    private var deleteAction: String?
    private var moveAction: String?
    private var sections: [Section] = []
    private var rowViews: [String: MUNodeView] = [:]
    var clearBackground = false
    var onScroll: ((UIScrollView) -> Void)?

    init(ctx: MUContext, parent: UIView) {
        self.ctx = ctx
        self.parent = parent
    }

    func remove() { table?.removeFromSuperview(); table = nil; rowViews = [:]; sections = []; lastShape = [] }

    func set(_ children: [MatchNode], style st: String, hideSeparator: Bool, deleteAction: String?, moveAction: String?, env: MUEnv) {
        self.deleteAction = deleteAction
        self.moveAction = moveAction
        if table == nil || st != style {
            table?.removeFromSuperview()
            let t = UITableView(frame: parent.bounds, style: st == "plain" ? .plain : (st == "grouped" ? .grouped : .insetGrouped))
            t.dataSource = self
            t.delegate = self
            t.register(MUTableCell.self, forCellReuseIdentifier: "c")
            t.rowHeight = UITableView.automaticDimension
            t.estimatedRowHeight = 52
            t.keyboardDismissMode = .interactive
            t.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16)
            parent.addSubview(t)
            table = t
            style = st
            lastShape = []
        }
        if st == "plain" || clearBackground { table?.backgroundColor = .clear }
        table?.separatorStyle = hideSeparator ? .none : .singleLine

        var next: [String: MUNodeView] = [:]
        var out: [Section] = []
        var shape: [String] = []
        var resized = false
        func row(_ n: MatchNode, _ key: String) -> MUNodeView {
            shape.append(key)
            if let v = rowViews[key], v.kind == MUKind.of(n) {
                if v.update(n, env: env) { resized = true }
                next[key] = v
                return v
            }
            let v = MUNodeView(node: n, env: env, ctx: ctx)
            next[key] = v
            return v
        }
        for (i, ch) in children.enumerated() {
            if case .stack(let s) = ch.kind, s.isSection == true {
                let rows = Array((s.children ?? []).dropFirst())
                shape.append("[\(s.sectionHeader?.renderedString ?? "")|\(s.sectionFooter?.renderedString ?? "")")
                out.append(Section(header: s.sectionHeader?.renderedString, footer: s.sectionFooter?.renderedString,
                                   rows: rows.enumerated().map { row($1, "s\(i)/" + ($1.id ?? "#\($0)")) }, loose: false))
            } else {
                let v = row(ch, ch.id ?? "#\(i)")
                if var last = out.last, last.loose { last.rows.append(v); out[out.count - 1] = last } else { out.append(Section(header: nil, footer: nil, rows: [v], loose: true)) }
            }
        }
        rowViews = next
        sections = out
        // Reloading detaches every row (and cancels a drag on a slider inside one), so it only happens when
        // rows were added, removed or reordered. Otherwise the rows updated in place and at most change height.
        if shape != lastShape || next.count != shape.filter({ !$0.hasPrefix("[") }).count {
            lastShape = shape
            table?.reloadData()
        } else if resized {
            for case let cell as MUTableCell in table?.visibleCells ?? [] { cell.setNeedsLayout() }
            relayout()
        }
    }

    private var lastShape: [String] = []

    func refreshTraits() { rowViews.values.forEach { $0.refreshTraits() }; table?.reloadData() }
    /// Row heights are cached by the table; ask for them again after a row changed size on its own.
    func relayout() { table?.beginUpdates(); table?.endUpdates() }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { onScroll?(scrollView) }
    func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? { sections[section].header }
    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? { sections[section].footer }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "c", for: indexPath) as! MUTableCell
        cell.host(sections[indexPath.section].rows[indexPath.row])
        cell.selectionStyle = .none
        if style == "plain" { cell.backgroundColor = .clear }
        return cell
    }

    private func swipe(_ items: [MatchButton]?) -> UISwipeActionsConfiguration? {
        guard let items, !items.isEmpty else { return nil }
        let ctx = ctx
        let actions = items.map { b -> UIContextualAction in
            let a = UIContextualAction(style: b.tone == "red" ? .destructive : .normal, title: b.label?.renderedString) { _, _, done in
                if let t = b.tap { ctx.onTap(t.action, t.arg) }
                done(true)
            }
            if let name = MU.sfSymbol(b.icon) { a.image = MU.image(name) }
            if b.tone != "red", let c = MU.tone(b.tone) { a.backgroundColor = c }
            return a
        }
        return UISwipeActionsConfiguration(actions: actions)
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        let v = sections[indexPath.section].rows[indexPath.row]
        if let c = swipe(v.node.swipeActions?.trailing) { return c }
        guard let da = deleteAction else { return nil }
        let ctx = ctx
        return UISwipeActionsConfiguration(actions: [UIContextualAction(style: .destructive, title: "Delete") { _, _, done in
            ctx.onTap(da, String(indexPath.row))
            done(true)
        }])
    }

    func tableView(_ tableView: UITableView, leadingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        swipe(sections[indexPath.section].rows[indexPath.row].node.swipeActions?.leading)
    }

    func tableView(_ tableView: UITableView, canMoveRowAt indexPath: IndexPath) -> Bool { moveAction != nil }
    func tableView(_ tableView: UITableView, editingStyleForRowAt indexPath: IndexPath) -> UITableViewCell.EditingStyle { .none }
    func tableView(_ tableView: UITableView, shouldIndentWhileEditingRowAt indexPath: IndexPath) -> Bool { false }

    func tableView(_ tableView: UITableView, targetIndexPathForMoveFromRowAt source: IndexPath, toProposedIndexPath proposed: IndexPath) -> IndexPath {
        proposed.section == source.section ? proposed : source
    }

    func tableView(_ tableView: UITableView, moveRowAt source: IndexPath, to destination: IndexPath) {
        guard let ma = moveAction, source != destination else { return }
        let v = sections[source.section].rows.remove(at: source.row)
        sections[destination.section].rows.insert(v, at: destination.row)
        // Same convention as SwiftUI's onMove: the destination is an offset in the list before removal.
        ctx.onTap(ma, "\(source.row),\(destination.row > source.row ? destination.row + 1 : destination.row)")
    }
}

final class MUTableContent: MUContent {
    private var box: MUTableBox!

    override init(host: MUNodeView) {
        super.init(host: host)
        box = MUTableBox(ctx: host.ctx, parent: host)
    }

    override var greedyW: Bool { true }
    override var greedyH: Bool { true }

    override func configure(_ node: MatchNode) {
        guard case .list(let l) = node.kind else { return }
        box.set(l.children ?? [], style: l.style ?? "plain", hideSeparator: l.hideSeparator == true, deleteAction: l.deleteAction, moveAction: l.moveAction, env: childEnv(inList: true))
        // Reordering needs edit mode for the drag handles.
        box.table?.isEditing = l.moveAction != nil
    }

    override func traitsChanged() { box.refreshTraits() }

    /// Inside a scrolling screen the SwiftUI List was given a 220pt minimum and scrolled inside it.
    override func measure(_ p: MUProposal) -> CGSize { CGSize(width: p.w ?? 320, height: p.h ?? 220) }
    override func layout(_ rect: CGRect, inner: CGRect) { box.table?.frame = rect }
}

// Nested feeds live inside the page's scroll view. Keep exact offsets so the
// surrounding page, its scrollbar and jumps don't shift as rows enter view.
final class MUWindowList: MUContent {
    private var nodes: [MatchNode] = []
    private var sizes: [CGSize?] = []
    private var frames: [CGRect] = []
    private var width: CGFloat?
    private var gap: CGFloat = 0
    private var origin = CGPoint.zero
    private var mounted: Range<Int>?
    private weak var scroll: UIScrollView?
    private var observation: NSKeyValueObservation?
    override var greedyW: Bool { true }

    override func configure(_ node: MatchNode) {
        guard case .list(let list) = node.kind else { return }
        let next = list.children ?? []
        sizes = next.indices.map { i in
            nodes.indices.contains(i) && nodes[i] == next[i] ? sizes[i] : nil
        }
        gap = CGFloat(list.gap ?? 10)
        nodes = next
        mounted = nil
        frames.removeAll(keepingCapacity: true)
    }

    override func traitsChanged() {
        sizes = Array(repeating: nil, count: nodes.count)
        mounted = nil
    }

    override func measure(_ p: MUProposal) -> CGSize {
        if width != p.w { width = p.w; traitsChanged() }
        // A single detached sizing view per consecutive row kind. On append
        // only new or changed rows need measuring.
        var probe: MUNodeView?
        var w = p.w ?? 0, y: CGFloat = 0
        frames.removeAll(keepingCapacity: true)
        for i in nodes.indices {
            if sizes[i] == nil {
                if let v = probe, v.kind == MUKind.of(nodes[i]) {
                    v.update(nodes[i], env: childEnv())
                } else {
                    probe = MUNodeView(node: nodes[i], env: childEnv(), ctx: ctx)
                }
                sizes[i] = probe?.measure(MUProposal(p.w))
            }
            let size = sizes[i] ?? .zero
            frames.append(CGRect(origin: CGPoint(x: 0, y: y), size: size))
            w = max(w, size.width)
            y += size.height + gap
        }
        return CGSize(width: w, height: max(0, y - gap))
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        _ = measure(MUProposal(inner.width))
        origin = CGPoint(x: inner.minX, y: rect.minY)
        var ancestor = host.superview
        while let view = ancestor, !(view is UIScrollView) { ancestor = view.superview }
        let parent = ancestor as? UIScrollView
        if scroll !== parent {
            scroll = parent
            observation = parent?.observe(\.contentOffset) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.updateWindow() }
            }
        }
        mounted = nil
        updateWindow()
    }

    private func updateWindow() {
        guard frames.count == nodes.count else { return }
        var lo = 0, hi = nodes.count
        if let scroll, scroll.bounds.height > 0, !UIAccessibility.isVoiceOverRunning {
            let bounds = host.convert(scroll.bounds, from: scroll).offsetBy(dx: 0, dy: -origin.y).insetBy(dx: 0, dy: -320)
            func first(_ test: (CGRect) -> Bool) -> Int {
                var low = 0, high = frames.count
                while low < high {
                    let mid = (low + high) / 2
                    if test(frames[mid]) { high = mid } else { low = mid + 1 }
                }
                return low
            }
            lo = first { $0.maxY >= bounds.minY }
            hi = max(lo, first { $0.minY > bounds.maxY })
        }
        let range = lo..<hi
        guard mounted != range else { return }
        mounted = range
        ctx.enter()
        host.setKids(Array(nodes[range]), env: childEnv())
        for (i, child) in zip(range, kids) {
            let f = frames[i]
            _ = child.measure(MUProposal(width))
            child.place(f.offsetBy(dx: origin.x, dy: origin.y))
        }
    }
}
