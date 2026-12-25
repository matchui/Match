import Foundation

// `<Canvas>`: the program a drawing travels as, and what it draws at a size. Foundation only, a twin of
// packages/dev/web/canvas.js (which describes the grammar) and MatchCanvas.kt: all three run
// packages/jsx/test/canvas.vectors.json. The view is MUCanvas.swift.

/// Path commands (`MLCZ`, ASCII) and their numbers, two for each point.
struct MUCanvasPath: Equatable {
    var c: [UInt8] = []
    var n: [Double] = []
}

struct MUCanvasGradient: Equatable {
    var linear: Bool
    var n: [Double]
    var offsets: [Double]
    var colors: [String]
}

struct MUCanvasOp: Equatable {
    var k: UInt8
    var id = ""
    var n: [Double] = []
    var d: MUCanvasPath?
    var fill = ""
    var stroke = ""
    var w = 1.0
    var dash: [Double] = []
    var cap = ""
    var join = ""
    var miter = 4.0
    var evenOdd = false
    var wedge = false
    var drawIn = false
    var opacity = 1.0
    var trim: [Double]?
    var radii: [Double] = []
    var move: [Double]?
    var clip: [Double]?
}

/// A paint once laid out: a colour, or a gradient with its line (x1 y1 x2 y2) or circle (cx cy r) in points.
enum MUCanvasPaint: Equatable {
    case color(String)
    case gradient(Int, [Double])
}

enum MUCanvasItem: Equatable {
    case fill(MUCanvasPath, evenOdd: Bool, MUCanvasPaint, opacity: Double)
    case stroke(MUCanvasPath, MUCanvasPaint, w: Double, dash: [Double], cap: String, join: String, miter: Double, opacity: Double)
    case clip(MUCanvasPath, evenOdd: Bool)
    case pop
    /// Where the child at `index` sits: the point, and the share of the child left of and above it.
    case placed(index: Int, x: Double, y: Double, ax: Double, ay: Double)
}

struct MUCanvasProgram: Equatable {
    static let maxChars = 400_000
    static let maxOps = 2000
    static let maxNumbers = 40_000
    static let maxGradients = 64
    static let maxStops = 32
    static let maxDepth = 16
    static let maxPlaced = 200
    static let maxDash = 64
    static let maxDashes = 20_000.0

    var viewBox: [Double] = []
    var stretch = false
    var ms = 0.0
    var gradients: [MUCanvasGradient] = []
    var ops: [MUCanvasOp] = []

    static func ease(_ t: Double) -> Double { t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }

    /// "name", "name@0.4" or "light/dark" for the scheme on screen: the colour and its alpha.
    static func pick(_ token: String, dark: Bool) -> (color: String, alpha: Double) {
        let pair = token.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false)
        let one = dark && pair.count > 1 ? pair[1] : pair.first ?? ""
        guard let at = one.firstIndex(of: "@") else { return (String(one), 1) }
        let alpha = Double(String(one[one.index(after: at)...])) ?? 1
        return (String(one[..<at]), alpha >= 0 && alpha <= 1 ? alpha : 1)
    }

    // MARK: Parsing

    /// Nil when the program is malformed or over a limit: then nothing is drawn.
    init?(_ text: String) {
        guard text.utf8.count <= Self.maxChars else { return nil }
        let bytes = Array(text.utf8)
        var rd = Reader(s: bytes)
        var depth = 0
        var placed = 0
        var first = true
        for step in Self.split(bytes, 0..<bytes.count, at: 59 /* ; */) {
            let fields = Self.split(bytes, step, at: 124 /* | */)
            let kind = Self.string(bytes, fields[0])
            if first {
                first = false
                guard kind == "1" else { return nil }
                for f in fields.dropFirst() where !f.isEmpty {
                    let v = (f.lowerBound + 1)..<f.upperBound
                    switch bytes[f.lowerBound] {
                    case Letter.v: viewBox = rd.numbers(v) ?? []
                    case Letter.f: stretch = Self.string(bytes, v) == "s"
                    case Letter.m:
                        guard let m = rd.numbers(v), m.count == 1 else { return nil }
                        ms = min(max(m[0], 0), 2000)
                    default: break
                    }
                }
                guard viewBox.count == 4, viewBox[2] > 0, viewBox[3] > 0 else { return nil }
                continue
            }
            if kind == "gl" || kind == "gr" {
                var g = MUCanvasGradient(linear: kind == "gl", n: [], offsets: [], colors: [])
                for f in fields.dropFirst() where !f.isEmpty {
                    let v = (f.lowerBound + 1)..<f.upperBound
                    switch bytes[f.lowerBound] {
                    case Letter.b: g.n = rd.numbers(v) ?? []
                    case Letter.o: g.offsets = rd.numbers(v) ?? []
                    case Letter.c: g.colors = Self.split(bytes, v, at: 32).map { Self.string(bytes, $0) }
                    default: break
                    }
                }
                guard g.n.count == (g.linear ? 4 : 3), !g.offsets.isEmpty, g.offsets.count <= Self.maxStops, g.offsets.count == g.colors.count else { return nil }
                gradients.append(g)
                guard gradients.count <= Self.maxGradients else { return nil }
                continue
            }
            let want: Int
            switch kind {
            case "p", "(", ")": want = 0
            case "r": want = 4
            case "c": want = 3
            case "a": want = 5
            case "@": want = 6
            default: continue
            }
            var op = MUCanvasOp(k: bytes[fields[0].lowerBound])
            for f in fields.dropFirst() where !f.isEmpty {
                guard Self.read(&op, bytes[f.lowerBound], (f.lowerBound + 1)..<f.upperBound, &rd) else { return nil }
            }
            guard op.n.count == want, [0, 1, 4].contains(op.radii.count), op.dash.count <= Self.maxDash else { return nil }
            switch op.k {
            case Letter.p: if op.d == nil { return nil }
            case Letter.open: depth += 1; if depth > Self.maxDepth { return nil }
            case Letter.close: depth -= 1; if depth < 0 { return nil }
            case Letter.at: placed += 1; if placed > Self.maxPlaced { return nil }
            default: break
            }
            ops.append(op)
            guard ops.count <= Self.maxOps else { return nil }
        }
        guard depth == 0 else { return nil }
    }

    private enum Letter {
        static let a: UInt8 = 97, b: UInt8 = 98, c: UInt8 = 99, d: UInt8 = 100, e: UInt8 = 101, f: UInt8 = 102, i: UInt8 = 105, j: UInt8 = 106
        static let k: UInt8 = 107, m: UInt8 = 109, o: UInt8 = 111, p: UInt8 = 112, q: UInt8 = 113, r: UInt8 = 114, s: UInt8 = 115, t: UInt8 = 116
        static let u: UInt8 = 117, v: UInt8 = 118, w: UInt8 = 119, x: UInt8 = 120, z: UInt8 = 122
        static let open: UInt8 = 40, close: UInt8 = 41, at: UInt8 = 64
        static let M: UInt8 = 77, L: UInt8 = 76, C: UInt8 = 67, Z: UInt8 = 90
    }

    private static func string(_ s: [UInt8], _ r: Range<Int>) -> String { String(decoding: s[r], as: UTF8.self) }

    private static func split(_ s: [UInt8], _ r: Range<Int>, at mark: UInt8) -> [Range<Int>] {
        var out: [Range<Int>] = []
        var start = r.lowerBound
        for i in r where s[i] == mark { out.append(start..<i); start = i + 1 }
        out.append(start..<r.upperBound)
        return out
    }

    /// One field into the step; false when it is malformed.
    private static func read(_ op: inout MUCanvasOp, _ letter: UInt8, _ v: Range<Int>, _ rd: inout Reader) -> Bool {
        switch letter {
        case Letter.i: op.id = string(rd.s, v)
        case Letter.f: op.fill = string(rd.s, v)
        case Letter.s: op.stroke = string(rd.s, v)
        case Letter.c: op.cap = string(rd.s, v)
        case Letter.j: op.join = string(rd.s, v)
        case Letter.e: op.evenOdd = true
        case Letter.z: op.wedge = true
        case Letter.u: op.drawIn = true
        case Letter.d:
            guard let d = rd.path(v) else { return false }
            op.d = d
        case Letter.b, Letter.k, Letter.q, Letter.x, Letter.r, Letter.t, Letter.w, Letter.m, Letter.o:
            guard let n = rd.numbers(v) else { return false }
            switch letter {
            case Letter.b: op.n = n
            case Letter.k: op.dash = n
            case Letter.q: op.radii = n
            case Letter.x: op.move = n; return n.count == 7
            case Letter.r: op.clip = n; return n.count == 4
            case Letter.t: op.trim = n; return n.count == 2
            default:
                guard n.count == 1 else { return false }
                if letter == Letter.w { op.w = n[0] } else if letter == Letter.m { op.miter = n[0] } else { op.opacity = n[0] }
            }
        default: break
        }
        return true
    }

    /// Reads the numbers of one program and keeps their count.
    private struct Reader {
        let s: [UInt8]
        var count = 0

        init(s: [UInt8]) { self.s = s }

        private static func digit(_ b: UInt8) -> Bool { b >= 48 && b <= 57 }

        /// Every number in the range, or nil when something else is in it.
        mutating func numbers(_ r: Range<Int>) -> [Double]? {
            var out: [Double] = []
            var i = r.lowerBound
            let end = r.upperBound
            while true {
                while i < end, s[i] == 32 || s[i] == 44 { i += 1 }
                if i >= end { return out }
                let start = i
                if s[i] == 43 || s[i] == 45 { i += 1 }
                var digits = false
                while i < end, Self.digit(s[i]) { i += 1; digits = true }
                if i < end, s[i] == 46 {
                    i += 1
                    while i < end, Self.digit(s[i]) { i += 1; digits = true }
                }
                guard digits else { return nil }
                if i < end, s[i] == 101 || s[i] == 69 {
                    i += 1
                    if i < end, s[i] == 43 || s[i] == 45 { i += 1 }
                    let exp = i
                    while i < end, Self.digit(s[i]) { i += 1 }
                    if i == exp { return nil }
                }
                guard let v = Double(String(decoding: s[start..<i], as: UTF8.self)), v.isFinite else { return nil }
                count += 1
                guard count <= MUCanvasProgram.maxNumbers else { return nil }
                out.append(min(max(v, -1e7), 1e7))
            }
        }

        /// Absolute M L C Z with repeated numbers unrolled, or nil.
        mutating func path(_ r: Range<Int>) -> MUCanvasPath? {
            var out = MUCanvasPath()
            var i = r.lowerBound
            while i < r.upperBound, s[i] == 32 || s[i] == 44 { i += 1 }
            while i < r.upperBound {
                let cmd = s[i]
                i += 1
                let start = i
                while i < r.upperBound, Self.digit(s[i]) || [101, 69, 46, 44, 32, 43, 45].contains(s[i]) { i += 1 }
                guard let a = numbers(start..<i) else { return nil }
                if cmd == Letter.Z {
                    guard a.isEmpty, !out.c.isEmpty else { return nil }
                    out.c.append(Letter.Z)
                    continue
                }
                guard cmd == Letter.C || cmd == Letter.M || cmd == Letter.L else { return nil }
                let each = cmd == Letter.C ? 6 : 2
                guard !a.isEmpty, a.count.isMultiple(of: each), cmd == Letter.M || !out.c.isEmpty else { return nil }
                for j in 0..<(a.count / each) { out.c.append(cmd == Letter.M && j > 0 ? Letter.L : cmd) }
                out.n.append(contentsOf: a)
            }
            return out.c.isEmpty ? nil : out
        }
    }

    // MARK: Between two drawings

    /// What to show at `t` (0..1, already eased) on the way here from `from`. Steps are matched by id, else by
    /// position; numbers move when the shapes have the same parts, everything else is the new one's at once.
    func moved(from: MUCanvasProgram?, _ t: Double) -> MUCanvasProgram {
        if t >= 1 { return self }
        var byId: [String: MUCanvasOp] = [:]
        for o in from?.ops ?? [] where !o.id.isEmpty && byId[o.id] == nil { byId[o.id] = o }
        var out = self
        for (i, o) in ops.enumerated() {
            var p: MUCanvasOp?
            if !o.id.isEmpty { p = byId[o.id] } else if let f = from, i < f.ops.count, f.ops[i].id.isEmpty { p = f.ops[i] }
            let to = o.trim ?? [0, 1]
            guard let p, p.k == o.k else {
                if o.drawIn { out.ops[i].trim = [to[0], Self.mix(to[0], to[1], t)] }
                continue
            }
            var m = o
            m.n = Self.mix(p.n, o.n, t)
            if let a = p.d, let b = o.d, a.c == b.c { m.d = MUCanvasPath(c: b.c, n: Self.mix(a.n, b.n, t)) }
            m.w = Self.mix(p.w, o.w, t)
            m.miter = Self.mix(p.miter, o.miter, t)
            m.opacity = Self.mix(p.opacity, o.opacity, t)
            m.dash = Self.mix(p.dash, o.dash, t)
            m.radii = Self.mix(p.radii, o.radii, t)
            if p.trim != nil || o.trim != nil { m.trim = Self.mix(p.trim ?? [0, 1], to, t) }
            if let any = o.move ?? p.move {
                // No move at all, round the same origin as the other side's.
                let still = [0, 0, 0, 1, 1, any[5], any[6]]
                m.move = Self.mix(p.move ?? still, o.move ?? still, t)
            }
            if let a = p.clip, let b = o.clip { m.clip = Self.mix(a, b, t) }
            out.ops[i] = m
        }
        for (i, g) in gradients.enumerated() {
            guard let p = from?.gradients, i < p.count, p[i].linear == g.linear, p[i].offsets.count == g.offsets.count else { continue }
            out.gradients[i].n = Self.mix(p[i].n, g.n, t)
            out.gradients[i].offsets = Self.mix(p[i].offsets, g.offsets, t)
        }
        if let from { out.viewBox = Self.mix(from.viewBox, viewBox, t) }
        return out
    }

    private static func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
    private static func mix(_ a: [Double], _ b: [Double], _ t: Double) -> [Double] {
        a.count == b.count ? zip(a, b).map { mix($0, $1, t) } : b
    }

    // MARK: Layout

    private struct Matrix {
        var a = 1.0, b = 0.0, c = 0.0, d = 1.0, e = 0.0, f = 0.0
        func at(_ x: Double, _ y: Double) -> (x: Double, y: Double) { (a * x + c * y + e, b * x + d * y + f) }
        static func * (m: Matrix, n: Matrix) -> Matrix {
            Matrix(a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
                   c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
                   e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f)
        }
        var unit: Double { abs(a * d - b * c).squareRoot() }
    }

    private struct State {
        var m: Matrix
        var l: Matrix
        var o = 1.0
        var clipped = false
    }

    /// The drawing at a size, in points: a flat list to paint in order.
    func layout(width: Double, height: Double) -> [MUCanvasItem] {
        var out: [MUCanvasItem] = []
        guard width > 0, height > 0 else { return out }
        let vx = viewBox[0], vy = viewBox[1], vw = viewBox[2], vh = viewBox[3]
        let s = min(width / vw, height / vh)
        var st = stretch
            ? State(m: Matrix(a: width / vw, d: height / vh, e: -vx * width / vw, f: -vy * height / vh), l: Matrix())
            : State(m: Matrix(a: s, d: s, e: (width - vw * s) / 2 - vx * s, f: (height - vh * s) / 2 - vy * s), l: Matrix(a: s, d: s))
        var stack: [State] = []
        var dashes = 0.0
        var placed = 0
        for op in ops {
            if op.k == Letter.close {
                if st.clipped { out.append(.pop) }
                if let last = stack.popLast() { st = last }
                continue
            }
            if op.k == Letter.open {
                stack.append(st)
                var g = st
                if let x = op.move {
                    let r = x[2] * .pi / 180
                    let lin = Matrix(a: cos(r) * x[3], b: sin(r) * x[3], c: -sin(r) * x[4], d: cos(r) * x[4])
                    g.m = st.m * Matrix(e: x[0] + x[5], f: x[1] + x[6]) * (lin * Matrix(e: -x[5], f: -x[6]))
                    g.l = st.l * lin
                }
                g.o = st.o * min(max(op.opacity, 0), 1)
                var clip = MUCanvasPath()
                if let d = op.d {
                    clip = Self.mapped(d, g.m)
                } else if let box = op.clip {
                    // Clipped to nothing: nothing of it shows (Core Graphics may read an empty clip as no clip).
                    if box[2] > 0, box[3] > 0 { Self.rect(&clip, g.m, g.l, box, op.radii) } else { g.o = 0 }
                }
                g.clipped = !clip.c.isEmpty
                if g.clipped { out.append(.clip(clip, evenOdd: op.evenOdd)) }
                st = g
                continue
            }
            let n = op.n, m = st.m, l = st.l
            if op.k == Letter.at {
                let p = m.at(n[0], n[1])
                out.append(.placed(index: placed, x: p.x + n[4], y: p.y + n[5], ax: n[2], ay: n[3]))
                placed += 1
                continue
            }
            let o = st.o * min(max(op.opacity, 0), 1)
            guard o > 0 else { continue }
            var d = MUCanvasPath()
            switch op.k {
            case Letter.p:
                d = Self.mapped(op.d ?? d, m)
            case Letter.r:
                guard n[2] > 0, n[3] > 0 else { continue }
                Self.rect(&d, m, l, n, op.radii)
            default:
                let circle = op.k == Letter.c
                let sweep = circle ? 360 : min(max(n[4], -360), 360)
                guard n[2] > 0, sweep != 0 else { continue }
                let c = m.at(n[0], n[1])
                Self.arc(&d, c, l, n[2], circle ? 0 : n[3], sweep, join: false)
                if op.wedge { d.c.append(Letter.L); d.n += [c.x, c.y] }
                if op.wedge || circle { d.c.append(Letter.Z) }
            }
            if let fill = paint(op.fill, m, l.unit) { out.append(.fill(d, evenOdd: op.evenOdd, fill, opacity: o)) }
            let w = min(op.w * l.unit, 10_000)
            guard let stroke = paint(op.stroke, m, l.unit), w > 0 else { continue }
            var line = d
            if let trim = op.trim {
                let a = min(max(trim[0], 0), 1), b = min(max(trim[1], 0), 1)
                guard b > a else { continue }
                if a > 0 || b < 1 { line = Self.trimmed(d, a, b) }
                guard !line.c.isEmpty else { continue }
            }
            var dash = op.dash.map { $0 * l.unit }
            let sum = dash.reduce(0, +)
            if !(sum > 0) || dash.contains(where: { $0 < 0 }) { dash = [] }
            if dash.count % 2 == 1 { dash += dash }
            if !dash.isEmpty {
                // A dash far shorter than its line is a million pieces to stroke: past the budget it is drawn solid.
                let pieces = Self.length(line) / sum * Double(op.dash.count)
                if dashes + pieces > Self.maxDashes { dash = [] } else { dashes += pieces }
            }
            out.append(.stroke(line, stroke, w: w, dash: dash, cap: op.cap, join: op.join, miter: max(1, op.miter), opacity: o))
        }
        return out
    }

    private func paint(_ token: String, _ m: Matrix, _ unit: Double) -> MUCanvasPaint? {
        guard !token.isEmpty else { return nil }
        guard token.hasPrefix("~") else { return .color(token) }
        guard let i = Int(token.dropFirst()), gradients.indices.contains(i) else { return nil }
        let g = gradients[i]
        let p = m.at(g.n[0], g.n[1])
        if g.linear {
            let q = m.at(g.n[2], g.n[3])
            return .gradient(i, [p.x, p.y, q.x, q.y])
        }
        return .gradient(i, [p.x, p.y, max(0, g.n[2] * unit)])
    }

    private static func mapped(_ d: MUCanvasPath, _ m: Matrix) -> MUCanvasPath {
        var out = d
        for i in stride(from: 0, to: d.n.count - 1, by: 2) {
            let p = m.at(d.n[i], d.n[i + 1])
            out.n[i] = p.x
            out.n[i + 1] = p.y
        }
        return out
    }

    /// A clockwise arc; angles in degrees from 12 o'clock; `l` turns and scales the radius.
    private static func arc(_ pen: inout MUCanvasPath, _ o: (x: Double, y: Double), _ l: Matrix, _ r: Double, _ start: Double, _ sweep: Double, join: Bool) {
        let parts = max(1, Int((abs(sweep) / 90 - 1e-9).rounded(.up)))
        let step = (sweep / Double(parts)) * .pi / 180
        let k = 4.0 / 3 * tan(step / 4)
        func add(_ x: Double, _ y: Double) {
            pen.n.append(o.x + l.a * x + l.c * y)
            pen.n.append(o.y + l.b * x + l.d * y)
        }
        var a = start * .pi / 180
        pen.c.append(join ? Letter.L : Letter.M)
        add(r * sin(a), -r * cos(a))
        for _ in 0..<parts {
            let b = a + step
            let s0 = sin(a), c0 = cos(a), s1 = sin(b), c1 = cos(b)
            pen.c.append(Letter.C)
            add(r * (s0 + k * c0), r * (-c0 + k * s0))
            add(r * (s1 - k * c1), r * (-c1 - k * s1))
            add(r * s1, -r * c1)
            a = b
        }
    }

    private static func rect(_ pen: inout MUCanvasPath, _ m: Matrix, _ l: Matrix, _ b: [Double], _ q: [Double]) {
        let c = [m.at(b[0], b[1]), m.at(b[0] + b[2], b[1]), m.at(b[0] + b[2], b[1] + b[3]), m.at(b[0], b[1] + b[3])]
        // Corners stay round when the box stretches: at most half of the drawn side.
        let ux = hypot(l.a, l.b), uy = hypot(l.c, l.d)
        let most = min(hypot(c[1].x - c[0].x, c[1].y - c[0].y) / (ux == 0 ? 1 : ux),
                       hypot(c[3].x - c[0].x, c[3].y - c[0].y) / (uy == 0 ? 1 : uy)) / 2
        for i in 0..<4 {
            let r = max(0, min(most, q.count == 4 ? q[i] : q.first ?? 0))
            if r == 0 {
                pen.c.append(i == 0 ? Letter.M : Letter.L)
                pen.n += [c[i].x, c[i].y]
                continue
            }
            let ix = i == 0 || i == 3 ? r : -r
            let iy = i < 2 ? r : -r
            arc(&pen, (c[i].x + l.a * ix + l.c * iy, c[i].y + l.b * ix + l.d * iy), l, r, 270 + 90 * Double(i), 90, join: i > 0)
        }
        pen.c.append(Letter.Z)
    }

    /// Its length: exact for lines, the control polygon for curves (never shorter).
    private static func length(_ d: MUCanvasPath) -> Double {
        var len = 0.0, x = 0.0, y = 0.0, sx = 0.0, sy = 0.0
        var i = 0
        func to(_ nx: Double, _ ny: Double) { len += hypot(nx - x, ny - y); x = nx; y = ny }
        for c in d.c {
            switch c {
            case Letter.M: x = d.n[i]; y = d.n[i + 1]; sx = x; sy = y; i += 2
            case Letter.L: to(d.n[i], d.n[i + 1]); i += 2
            case Letter.C: to(d.n[i], d.n[i + 1]); to(d.n[i + 2], d.n[i + 3]); to(d.n[i + 4], d.n[i + 5]); i += 6
            default: to(sx, sy)
            }
        }
        return len
    }

    /// Each straight piece of the path (curves as 12), with whether it starts a new part.
    private static func pieces(_ d: MUCanvasPath, _ line: (_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double, _ start: Bool) -> Void) {
        var x = 0.0, y = 0.0, sx = 0.0, sy = 0.0
        var i = 0
        var start = true
        func to(_ nx: Double, _ ny: Double) { line(x, y, nx, ny, start); start = false; x = nx; y = ny }
        for c in d.c {
            switch c {
            case Letter.M: x = d.n[i]; y = d.n[i + 1]; sx = x; sy = y; i += 2; start = true
            case Letter.L: to(d.n[i], d.n[i + 1]); i += 2
            case Letter.C:
                let x0 = x, y0 = y
                for s in 1...12 {
                    let t = Double(s) / 12
                    let u = 1 - t
                    let b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t
                    let nx = b0 * x0 + b1 * d.n[i] + b2 * d.n[i + 2] + b3 * d.n[i + 4]
                    let ny = b0 * y0 + b1 * d.n[i + 1] + b2 * d.n[i + 3] + b3 * d.n[i + 5]
                    to(nx, ny)
                }
                i += 6
            default: to(sx, sy); start = true
            }
        }
    }

    /// The part of the path between two shares of its length, curves as short lines.
    private static func trimmed(_ d: MUCanvasPath, _ from: Double, _ to: Double) -> MUCanvasPath {
        var total = 0.0
        pieces(d) { x0, y0, x1, y1, _ in total += hypot(x1 - x0, y1 - y0) }
        let a = from * total, b = to * total
        var at = 0.0
        var open = false
        var pen = MUCanvasPath()
        pieces(d) { x0, y0, x1, y1, start in
            if start { open = false }
            let len = hypot(x1 - x0, y1 - y0)
            let end = at + len
            if len > 0, end > a, at < b {
                let t0 = max(0, (a - at) / len), t1 = min(1, (b - at) / len)
                if !open {
                    pen.c.append(Letter.M)
                    pen.n += [mix(x0, x1, t0), mix(y0, y1, t0)]
                    open = true
                }
                pen.c.append(Letter.L)
                pen.n += [mix(x0, x1, t1), mix(y0, y1, t1)]
            }
            at = end
        }
        return pen
    }
}
