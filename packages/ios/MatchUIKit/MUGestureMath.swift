import Foundation

/// x/y in pt from the laid-out place, scale 1 = natural size, rotation in degrees.
struct MUGestureState: Equatable {
    var x: Double = 0
    var y: Double = 0
    var scale: Double = 1
    var rotation: Double = 0
}

extension MatchGesture {
    var rest: MUGestureState {
        guard let a = at, a.count == 4 else { return MUGestureState() }
        return MUGestureState(x: a[0], y: a[1], scale: a[2], rotation: a[3])
    }

    func wants(_ event: Character) -> Bool { action != nil && events?.contains(event) == true }

    /// The bound on `side` (0 left, 1 top, 2 right, 3 bottom) as a position, nil when there is none.
    func bound(_ side: Int) -> Double? {
        guard let b = bounds, side < b.count, b[side] >= 0 else { return nil }
        return side < 2 ? -b[side] : b[side]
    }
}

/// The rules of a live gesture as plain functions: no view, no clock. The same functions are in
/// packages/dev/web/gesture-math.js and MatchGesture.kt; all three run packages/dev/gesture.vectors.json,
/// so a change here is a change there.
enum MUGestureMath {
    static let rubberPt = 100.0
    static let rubberScale = 0.5
    static let omega = 16.0
    static let springMax = 1.2
    static let project = 0.12

    enum Decision: String { case wait, take, leave }

    /// Rounds halves up, on every platform.
    static func whole(_ v: Double) -> Int { v.isFinite ? Int((v + 0.5).rounded(.down)) : 0 }

    /// `wait` until the finger has moved past the slop, then `take` the touch or `leave` it to the scroller.
    static func decide(_ dx: Double, _ dy: Double, slop: Double, axis: String) -> Decision {
        let x = abs(dx), y = abs(dy)
        if axis == "xy" { return x * x + y * y > slop * slop ? .take : .wait }
        let along = axis == "x" ? x : y
        let across = axis == "x" ? y : x
        if along > slop && along >= across { return .take }
        return across > slop && across > along ? .leave : .wait
    }

    /// Overshoot `d` past a bound as drawn: follows the finger at 0.55 at first and never reaches `dim`.
    static func rubber(_ d: Double, _ dim: Double) -> Double {
        guard d > 0, dim > 0 else { return 0 }
        return (1 - 1 / ((d * 0.55) / dim + 1)) * dim
    }

    /// The finger travel behind a drawn overshoot, so grabbing a stretched view does not make it jump.
    static func unrubber(_ r: Double, _ dim: Double) -> Double {
        guard r > 0, dim > 0 else { return 0 }
        let q = min(r / dim, 0.99)
        return (dim / 0.55) * (1 / (1 - q) - 1)
    }

    /// Where the view is for a finger at `v`: free between the bounds, stretched past them. `dim` 0 stops dead.
    static func follow(_ v: Double, _ lo: Double?, _ hi: Double?, _ dim: Double) -> Double {
        if let lo, v < lo { return lo - rubber(lo - v, dim) }
        if let hi, v > hi { return hi + rubber(v - hi, dim) }
        return v
    }

    static func unfollow(_ v: Double, _ lo: Double?, _ hi: Double?, _ dim: Double) -> Double {
        if let lo, v < lo { return lo - unrubber(lo - v, dim) }
        if let hi, v > hi { return hi + unrubber(v - hi, dim) }
        return v
    }

    /// Where the view goes when the finger lifts at `from` with speed vx, vy (pt/s), and the snap index or -1.
    static func settle(_ g: MatchGesture, _ from: MUGestureState, vx: Double, vy: Double) -> (to: MUGestureState, snap: Int) {
        var to = g.rest
        if g.end == "stay" {
            to = from
            to.x = follow(from.x, g.bound(0), g.bound(2), 0)
            to.y = follow(from.y, g.bound(1), g.bound(3), 0)
            if let p = g.pinch, p.count == 2 { to.scale = follow(from.scale, p[0], p[1], 0) }
        }
        let sn = g.snap ?? []
        let px = from.x + vx * project, py = from.y + vy * project
        var best = Double.infinity
        var snap = -1
        for i in 0..<(sn.count / 2) {
            let dx = sn[2 * i] - px, dy = sn[2 * i + 1] - py
            let d = dx * dx + dy * dy
            if d < best { best = d; snap = i }
        }
        if snap >= 0 { to.x = sn[2 * snap]; to.y = sn[2 * snap + 1] }
        return (to, snap)
    }

    /// May a change be sent now? `last` is the time of the last one sent, in ms.
    static func due(_ now: Double, _ last: Double, _ every: Double) -> Bool { now - last >= every }

    /// Distance left to the target after `t` seconds, from distance `d0` moving at `v0` per second.
    static func spring(_ d0: Double, _ v0: Double, _ t: Double) -> Double { (d0 + (v0 + omega * d0) * t) * exp(-omega * t) }

    /// The spring's first speed with `left` to go: the finger's, when it was heading there, and never enough to overshoot.
    static func launch(_ v: Double, _ left: Double) -> Double {
        v * left > 0 ? (v < 0 ? -1 : 1) * min(abs(v), omega * abs(left)) : 0
    }

    /// What the bundle receives: whole numbers only (scale in thousandths, rotation in tenths of a degree).
    static func stateArg(_ s: MUGestureState) -> String {
        "\(whole(s.x)),\(whole(s.y)),\(whole(s.scale * 1000)),\(whole(s.rotation * 10))"
    }

    static func endArg(_ at: MUGestureState, vx: Double, vy: Double, to: MUGestureState, snap: Int) -> String {
        "e:\(stateArg(at)),\(whole(vx)),\(whole(vy)),\(snap),\(stateArg(to))"
    }
}
