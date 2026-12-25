// The rules of a live gesture (JSX `gesture`), as plain functions: no DOM, no clock.
// The same functions are in MUGestureMath.swift and MatchGesture.kt; all three run
// packages/dev/gesture.vectors.json, so a change here is a change there.
//
// Units: pt for x/y, 1 = natural size for scale, degrees for rotation, seconds for spring and velocity.

/** How far past a bound the finger can stretch the view, in pt and in scale. */
export const RUBBER_PT = 100
export const RUBBER_SCALE = 0.5
/** The spring's speed (critically damped, so it never overshoots) and the longest it may run. */
export const OMEGA = 16
export const SPRING_MAX = 1.2
/** Seconds of the release speed added to the position before the nearest snap point is picked. */
export const PROJECT = 0.12

/** Rounds halves up, on every platform. */
export const whole = (v) => Math.floor(v + 0.5) || 0

/** 'wait' until the finger has moved past the slop, then 'take' the touch or 'leave' it to the scroller. */
export function decide(dx, dy, slop, axis) {
  const x = Math.abs(dx)
  const y = Math.abs(dy)
  if (axis === 'xy') return x * x + y * y > slop * slop ? 'take' : 'wait'
  const [along, across] = axis === 'x' ? [x, y] : [y, x]
  if (along > slop && along >= across) return 'take'
  return across > slop && across > along ? 'leave' : 'wait'
}

/** Overshoot `d` past a bound as drawn: follows the finger at 0.55 at first and never reaches `dim`. */
export const rubber = (d, dim) => (d <= 0 ? 0 : dim > 0 ? (1 - 1 / ((d * 0.55) / dim + 1)) * dim : 0)
/** The finger travel behind a drawn overshoot, so grabbing a stretched view does not make it jump. */
export const unrubber = (r, dim) => {
  if (r <= 0 || dim <= 0) return 0
  const q = Math.min(r / dim, 0.99)
  return (dim / 0.55) * (1 / (1 - q) - 1)
}

/** Where the view is for a finger at `v`: free between the bounds (null = none), stretched past them. `dim` 0 stops dead. */
export function follow(v, lo, hi, dim) {
  if (lo != null && v < lo) return lo - rubber(lo - v, dim)
  if (hi != null && v > hi) return hi + rubber(v - hi, dim)
  return v
}
export function unfollow(v, lo, hi, dim) {
  if (lo != null && v < lo) return lo - unrubber(lo - v, dim)
  if (hi != null && v > hi) return hi + unrubber(v - hi, dim)
  return v
}

/** The wire object `gs` with its defaults filled in: `b` is how far left, up, right and down it may go
 *  (-1 = no limit), `sn` the snap points as x, y, x, y. */
export function readSpec(gs) {
  const b = gs.b || []
  const at = gs.at || [0, 0, 1, 0]
  const sn = gs.sn || []
  const side = (i, sign) => (b[i] >= 0 ? sign * b[i] || 0 : null)
  return {
    axis: gs.d || null,
    lo: [side(0, -1), side(1, -1)],
    hi: [side(2, 1), side(3, 1)],
    rubber: !gs.nr,
    snap: Array.from({ length: sn.length >> 1 }, (_, i) => [sn[2 * i], sn[2 * i + 1]]),
    stay: gs.e === 'stay',
    pinch: gs.p || null,
    rotate: !!gs.r,
    at,
    every: gs.ms || 100,
    on: gs.on || '',
    action: gs.a || '',
  }
}

/**
 * Where the view goes when the finger lifts at `[x, y, scale, rotation]` with speed vx, vy (pt/s):
 * the snap point nearest to where it was heading, else where it is (inside its bounds) for 'stay',
 * else its resting place. Returns [x, y, scale, rotation, snap index or -1].
 */
export function settle(spec, [x, y, s, r], vx, vy) {
  let to = spec.at
  let snap = -1
  if (spec.stay) {
    const p = spec.pinch
    to = [
      follow(x, spec.lo[0], spec.hi[0], 0),
      follow(y, spec.lo[1], spec.hi[1], 0),
      p ? follow(s, p[0], p[1], 0) : s,
      r,
    ]
  }
  if (spec.snap.length) {
    const px = x + vx * PROJECT
    const py = y + vy * PROJECT
    let best = Infinity
    spec.snap.forEach(([sx, sy], i) => {
      const d = (sx - px) * (sx - px) + (sy - py) * (sy - py)
      if (d < best) { best = d; snap = i }
    })
    to = [spec.snap[snap][0], spec.snap[snap][1], to[2], to[3]]
  }
  return [...to, snap]
}

/** May a change be sent now? `last` is the time of the last one sent, in ms. */
export const due = (now, last, every) => now - last >= every

/** Distance left to the target after `t` seconds, from distance `d0` moving at `v0` per second. */
export const spring = (d0, v0, t) => (d0 + (v0 + OMEGA * d0) * t) * Math.exp(-OMEGA * t)

/** The spring's first speed with `left` to go: the finger's, when it was heading there, and never enough to overshoot. */
export const launch = (v, left) => (v * left > 0 ? Math.sign(v) * Math.min(Math.abs(v), OMEGA * Math.abs(left)) : 0)

/** What the bundle receives: whole numbers only (scale in thousandths, rotation in tenths of a degree). */
export const stateArg = ([x, y, s, r]) => [whole(x), whole(y), whole(s * 1000), whole(r * 10)].join(',')
export const endArg = (at, vx, vy, to) => `e:${stateArg(at)},${whole(vx)},${whole(vy)},${to[4]},${stateArg(to)}`
