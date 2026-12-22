import SwiftUI

/// Supply two children, a label and a control. Measure the control at its
/// ideal width and move it below the label when the label loses reading room.
/// Both children keep their identity across resizes, including keyboard focus.
public struct MatchControlLayout: Layout {
    public var minimumLabelWidth: CGFloat
    public var indent: CGFloat
    public var spacing: CGFloat
    public var rowSpacing: CGFloat
    public var alwaysStack: Bool

    public init(minimumLabelWidth: CGFloat = 180, indent: CGFloat = 0,
                spacing: CGFloat = 16, rowSpacing: CGFloat = 8, alwaysStack: Bool = false) {
        self.minimumLabelWidth = minimumLabelWidth
        self.indent = indent
        self.spacing = spacing
        self.rowSpacing = rowSpacing
        self.alwaysStack = alwaysStack
    }

    private struct Plan {
        let size: CGSize
        let label: CGRect
        let control: CGRect
    }

    private func plan(width: CGFloat?, views: Subviews) -> Plan {
        precondition(views.count == 2, "MatchControlLayout requires a label and a control")
        let ideal = views[1].sizeThatFits(.unspecified)
        let available: CGFloat
        if let width, width.isFinite {
            available = max(0, width)
        } else {
            let label = max(minimumLabelWidth, views[0].sizeThatFits(.unspecified).width)
            available = alwaysStack ? max(label, indent + ideal.width) : label + spacing + ideal.width
        }
        let empty = ideal == .zero
        let stacked = !empty && (alwaysStack || available < minimumLabelWidth + spacing + ideal.width)
        let labelWidth = stacked || empty ? available : max(0, available - spacing - ideal.width)
        let labelHeight = views[0].sizeThatFits(.init(width: labelWidth, height: nil)).height
        if stacked {
            // Drop the indent before making the control itself narrower.
            let leading = ideal.width + indent <= available ? indent : 0
            let width = available - leading
            let height = views[1].sizeThatFits(.init(width: width, height: nil)).height
            let y = labelHeight + rowSpacing
            return Plan(size: .init(width: available, height: y + height),
                        label: CGRect(x: 0, y: 0, width: available, height: labelHeight),
                        control: CGRect(x: leading, y: y, width: width, height: height))
        }
        let height = max(labelHeight, ideal.height)
        return Plan(size: .init(width: available, height: height),
                    label: CGRect(x: 0, y: (height - labelHeight) / 2, width: labelWidth, height: labelHeight),
                    control: CGRect(x: available - ideal.width, y: (height - ideal.height) / 2,
                                    width: ideal.width, height: ideal.height))
    }

    public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        plan(width: proposal.width, views: subviews).size
    }

    public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = plan(width: bounds.width, views: subviews)
        for (index, rect) in [result.label, result.control].enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + rect.minX, y: bounds.minY + rect.minY),
                                  anchor: .topLeading, proposal: ProposedViewSize(rect.size))
        }
    }
}
