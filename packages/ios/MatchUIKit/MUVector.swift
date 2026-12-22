import Foundation
#if canImport(UIKit)
import UIKit
#endif
#if canImport(MatchCore)
import MatchCore
#endif

// The vector wire model lives in MatchUI/MatchVector.swift, which imports SwiftUI. SwiftUI-free builds get the same
// types from here; builds that also compile the SwiftUI renderer define MATCH_WITH_SWIFTUI and use the original.
#if !MATCH_WITH_SWIFTUI
public enum MatchVecPaint: Codable, Equatable, Sendable {
    case current
    case color(String)
    case gradient(Int)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let i = try? c.decode(Int.self) { self = .gradient(i); return }
        let s = try c.decode(String.self)
        self = s == "c" ? .current : .color(s)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .current: try c.encode("c")
        case .color(let s): try c.encode(s)
        case .gradient(let i): try c.encode(i)
        }
    }
}

public struct MatchVecStop: Codable, Equatable, Sendable {
    public let offset: Double
    public let color: String

    public init(offset: Double, color: String) {
        self.offset = offset
        self.color = color
    }

    public init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        offset = try c.decode(Double.self)
        color = try c.decode(String.self)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.unkeyedContainer()
        try c.encode(offset)
        try c.encode(color)
    }
}

public struct MatchVecPath: Codable, Equatable, Sendable {
    public let d: String
    public let fill: MatchVecPaint?
    public let stroke: MatchVecPaint?
    public let strokeWidth: Double?
    public let lineCap: String?
    public let lineJoin: String?
    public let miterLimit: Double?
    public let dash: [Double]?
    public let fillRule: String?
    public let opacity: Double?

    enum CodingKeys: String, CodingKey {
        case d, fill = "f", stroke = "s", strokeWidth = "sw", lineCap = "lc", lineJoin = "lj", miterLimit = "ml", dash = "da", fillRule = "fr", opacity = "o"
    }
}

public struct MatchVecGradient: Codable, Equatable, Sendable {
    public let kind: String
    public let x1: Double?
    public let y1: Double?
    public let x2: Double?
    public let y2: Double?
    public let cx: Double?
    public let cy: Double?
    public let r: Double?
    public let fx: Double?
    public let fy: Double?
    public let stops: [MatchVecStop]
    public let matrix: [Double]?

    enum CodingKeys: String, CodingKey {
        case kind = "k", x1, y1, x2, y2, cx, cy, r, fx, fy, stops = "st", matrix = "m"
    }
}

public struct MatchVector: Codable, Equatable, Sendable {
    public let vb: [Double]
    public let p: [MatchVecPath]
    public let g: [MatchVecGradient]?
}

#endif

#if canImport(UIKit)
private struct MUAffine {
    let a: Double, b: Double, c: Double, d: Double, e: Double, f: Double
    init(_ m: [Double]?) {
        if let m, m.count == 6 { a = m[0]; b = m[1]; c = m[2]; d = m[3]; e = m[4]; f = m[5] } else { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0 }
    }
    func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: a * x + c * y + e, y: b * x + d * y + f) }
    var scale: Double { sqrt(max(abs(a * d - b * c), 0.000001)) }
}

// Validated vector commands use the ASCII subset of SVG. Scan UTF-8 once
// without constructing a grapheme array for every point in a drawing.
private struct MUPathParser {
    private enum Command {
        static let move: UInt8 = 77, line: UInt8 = 76, curve: UInt8 = 67, close: UInt8 = 90
    }
    var scalars: [UInt8]
    var i = 0
    init(_ d: String) { scalars = Array(d.utf8) }

    mutating func skipSep() {
        while i < scalars.count && (scalars[i] == 32 || scalars[i] == 44) { i += 1 }
    }

    mutating func number() -> Double? {
        skipSep()
        guard i < scalars.count else { return nil }
        let start = i
        if scalars[i] == 43 || scalars[i] == 45 { i += 1 }
        var digits = false
        while i < scalars.count && (48...57).contains(scalars[i]) { i += 1; digits = true }
        if i < scalars.count && scalars[i] == 46 {
            i += 1
            while i < scalars.count && (48...57).contains(scalars[i]) { i += 1; digits = true }
        }
        guard digits else { i = start; return nil }
        if i < scalars.count && (scalars[i] == 101 || scalars[i] == 69) {
            let epos = i
            i += 1
            if i < scalars.count && (scalars[i] == 43 || scalars[i] == 45) { i += 1 }
            var expDigits = false
            while i < scalars.count && (48...57).contains(scalars[i]) { i += 1; expDigits = true }
            if !expDigits { i = epos }
        }
        return Double(String(decoding: scalars[start..<i], as: UTF8.self))
    }

    mutating func parse() -> CGPath {
        let path = CGMutablePath()
        var cmd: UInt8?
        var firstMove = false
        while true {
            skipSep()
            if i >= scalars.count { break }
            if scalars[i] == Command.move || scalars[i] == Command.line || scalars[i] == Command.curve || scalars[i] == Command.close {
                cmd = scalars[i]
                i += 1
                if cmd == Command.move { firstMove = true }
            }
            guard let op = cmd else { break }
            if op == Command.close {
                if !path.isEmpty { path.closeSubpath() }
                cmd = nil
                continue
            }
            if op == Command.move {
                guard let x = number(), let y = number() else { break }
                if firstMove { path.move(to: CGPoint(x: x, y: y)); firstMove = false } else if !path.isEmpty { path.addLine(to: CGPoint(x: x, y: y)) }
                continue
            }
            if path.isEmpty { break }
            if op == Command.line {
                guard let x = number(), let y = number() else { break }
                path.addLine(to: CGPoint(x: x, y: y))
                continue
            }
            guard let x1 = number(), let y1 = number(), let x2 = number(), let y2 = number(), let x = number(), let y = number() else { break }
            path.addCurve(to: CGPoint(x: x, y: y), control1: CGPoint(x: x1, y: y1), control2: CGPoint(x: x2, y: y2))
        }
        return path
    }
}

/// Core Graphics port of MatchVectorDrawing (same validation limits, same aspect-fit placement).
final class MUVectorView: UIView {
    var vector: MatchVector? { didSet { if vector != oldValue { paths = nil; setNeedsDisplay() } } }
    var currentColor: UIColor = .label { didSet { setNeedsDisplay() } }
    private var paths: [CGPath]?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError() }

    private static func valid(_ vector: MatchVector) -> Bool {
        guard vector.vb.count == 4, vector.vb.allSatisfy({ $0.isFinite }), vector.vb[2] > 0, vector.vb[3] > 0 else { return false }
        guard vector.p.count <= 2000, (vector.g?.count ?? 0) <= 64 else { return false }
        var chars = 0
        var numbers = 0
        for path in vector.p {
            chars += path.d.utf8.count
            if chars > 400000 { return false }
            var inNumber = false
            for byte in path.d.utf8 {
                switch byte {
                case 48...57, 46:
                    if !inNumber { numbers += 1; inNumber = true }
                case 77, 76, 67, 90, 32, 44, 101, 69, 43, 45: // MLCZ, separators, exponent and sign
                    inNumber = false
                default: return false
                }
            }
            if (path.strokeWidth.map { !$0.isFinite } ?? false) || (path.opacity.map { !$0.isFinite } ?? false) { return false }
            if (path.dash?.count ?? 0) > 64 || (path.dash?.contains(where: { !$0.isFinite }) ?? false) { return false }
        }
        for gradient in vector.g ?? [] where gradient.stops.count > 32 || gradient.stops.isEmpty { return false }
        return chars <= 400000 && numbers <= 40000
    }

    private enum Paint { case color(UIColor), linear(CGGradient, CGPoint, CGPoint), radial(CGGradient, CGPoint, CGFloat) }

    private func paint(_ p: MatchVecPaint?, _ vector: MatchVector) -> Paint? {
        guard let p else { return nil }
        switch p {
        case .current: return .color(currentColor)
        case .color(let hex): return MU.color(hex).map { .color($0) }
        case .gradient(let index):
            guard let gs = vector.g, gs.indices.contains(index) else { return nil }
            let g = gs[index]
            let cols = g.stops.compactMap { MU.color($0.color) }
            guard cols.count == g.stops.count,
                  let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: cols.map { MU.cg($0) } as CFArray, locations: g.stops.map { CGFloat(min(max($0.offset, 0), 1)) }) else { return nil }
            let m = MUAffine(g.matrix)
            if g.kind == "l" { return .linear(grad, m.point(g.x1 ?? 0, g.y1 ?? 0), m.point(g.x2 ?? 1, g.y2 ?? 0)) }
            if g.kind == "r" { return .radial(grad, m.point(g.cx ?? 0, g.cy ?? 0), CGFloat(max((g.r ?? 0) * m.scale, 0))) }
            return nil
        }
    }

    private func fillClip(_ ctx: CGContext, _ paint: Paint) {
        let opts: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        switch paint {
        case .color: break
        case .linear(let g, let s, let e): ctx.drawLinearGradient(g, start: s, end: e, options: opts)
        case .radial(let g, let c, let r): ctx.drawRadialGradient(g, startCenter: c, startRadius: 0, endCenter: c, endRadius: r, options: opts)
        }
    }

    override func draw(_ rect: CGRect) {
        guard let vector, let ctx = UIGraphicsGetCurrentContext() else { return }
        if paths == nil { paths = Self.valid(vector) ? vector.p.map { var p = MUPathParser($0.d); return p.parse() } : [] }
        guard let paths, paths.count == vector.p.count else { return }
        let vb = vector.vb
        let size = bounds.size
        let scale = min(size.width / CGFloat(vb[2]), size.height / CGFloat(vb[3]))
        ctx.translateBy(x: (size.width - CGFloat(vb[2]) * scale) / 2 - CGFloat(vb[0]) * scale, y: (size.height - CGFloat(vb[3]) * scale) / 2 - CGFloat(vb[1]) * scale)
        ctx.scaleBy(x: scale, y: scale)
        for (i, spec) in vector.p.enumerated() {
            let path = paths[i]
            if path.isEmpty { continue }
            ctx.saveGState()
            if let o = spec.opacity { ctx.setAlpha(CGFloat(max(0, min(1, o)))) }
            let eo = spec.fillRule == "e"
            if let fill = paint(spec.fill, vector) {
                ctx.addPath(path)
                if case .color(let c) = fill {
                    ctx.setFillColor(MU.cg(c))
                    ctx.fillPath(using: eo ? .evenOdd : .winding)
                } else {
                    ctx.saveGState()
                    ctx.clip(using: eo ? .evenOdd : .winding)
                    fillClip(ctx, fill)
                    ctx.restoreGState()
                }
            }
            if let stroke = paint(spec.stroke, vector) {
                ctx.addPath(path)
                ctx.setLineWidth(CGFloat(spec.strokeWidth ?? 1))
                ctx.setLineCap(spec.lineCap == "r" ? .round : (spec.lineCap == "s" ? .square : .butt))
                ctx.setLineJoin(spec.lineJoin == "r" ? .round : (spec.lineJoin == "b" ? .bevel : .miter))
                ctx.setMiterLimit(CGFloat(spec.miterLimit ?? 4))
                if let dash = spec.dash, !dash.isEmpty { ctx.setLineDash(phase: 0, lengths: dash.map { CGFloat($0) }) }
                if case .color(let c) = stroke {
                    ctx.setStrokeColor(MU.cg(c))
                    ctx.strokePath()
                } else {
                    ctx.saveGState()
                    ctx.replacePathWithStrokedPath()
                    ctx.clip()
                    fillClip(ctx, stroke)
                    ctx.restoreGState()
                }
            }
            ctx.restoreGState()
        }
    }
}
#endif
