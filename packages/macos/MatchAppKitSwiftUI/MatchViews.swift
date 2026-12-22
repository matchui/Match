import MatchAppKit
import SwiftUI

/// A static Match column inside a SwiftUI layout. The host supplies the
/// semantic label and controls. SwiftUI alone sets the NSView frame.
public struct MatchColumn: NSViewRepresentable {
    public let nodes: [MatchNode]
    public let width: CGFloat

    public init(nodes: [MatchNode], width: CGFloat) {
        self.nodes = nodes
        self.width = width
    }

    public func makeNSView(context: Context) -> MatchCanvas {
        let view = MatchCanvas()
        view.layerContentsRedrawPolicy = .onSetNeedsDisplay
        return view
    }

    public func updateNSView(_ view: MatchCanvas, context: Context) {
        view.updateColumn(nodes, width: width)
    }
}

/// A presentation-only batch with stable row IDs. Keep the frame within
/// the viewport and overlay native controls for interaction and accessibility.
public struct MatchRows: NSViewRepresentable {
    public let rows: [MatchRowSurface.Row]

    public init(_ rows: [MatchRowSurface.Row]) { self.rows = rows }

    public func makeNSView(context: Context) -> MatchRowSurface {
        let view = MatchRowSurface()
        view.layerContentsRedrawPolicy = .onSetNeedsDisplay
        return view
    }

    public func updateNSView(_ view: MatchRowSurface, context: Context) {
        view.set(rows: rows)
    }
}
