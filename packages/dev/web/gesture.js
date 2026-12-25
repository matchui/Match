// Live gestures (JSX `gesture`, wire `gs`) and `onDragEnd` in the browser. The element follows the
// pointer here, frame by frame; the bundle hears a begin, throttled changes and an end.
// The rules are in gesture-math.js, shared with the phones.
//
// Every render builds new elements, so a gesture's place lives here, by node id, and moves over to the
// node's new element: a drag goes on through the renders it causes.
import {
  RUBBER_PT, RUBBER_SCALE, SPRING_MAX,
  decide, due, endArg, follow, launch, readSpec, settle, spring, stateArg, unfollow,
} from './gesture-math.js'

const SLOP = 8
const screens = new WeakMap() // container -> { turn, live: Map<node key, Live> }

/** Before the container's screen is drawn again: forgets the gestures of nodes that left the screen. */
export function gestureTurn(container) {
  const s = screens.get(container) || { turn: 0, live: new Map() }
  screens.set(container, s)
  for (const [key, live] of s.live) if (live.turn < s.turn) { live.drop(); s.live.delete(key) }
  s.turn++
}

/** Attaches the node's gestures to its element. */
export function attachGestures(el, n, container, onTap) {
  const off = n.off || n.ht === false
  if (n.gs) {
    const s = screens.get(container)
    const key = n.id || n.gs.a
    let live = key && s?.live.get(key)
    if (live) live.update(el, n.gs, onTap)
    else {
      live = new Live(el, n.gs, onTap, container)
      if (key) s?.live.set(key, live)
    }
    live.turn = s?.turn ?? 0
    if (!off) live.listen(el)
  }
  if (n.ev?.dg && !n.gs?.d && !off) dragEnd(el, n.ev.dg, container, onTap)
}

/** The preview may be drawn zoomed: css px per screen px. */
const zoom = (container) => container.offsetWidth / (container.getBoundingClientRect().width || 1) || 1

/** A drag must not end in a click on what it started on. */
function eatClick() {
  const eat = (e) => { e.preventDefault(); e.stopPropagation() }
  addEventListener('click', eat, { capture: true, once: true })
  setTimeout(() => removeEventListener('click', eat, { capture: true }), 0)
}

function dragEnd(el, action, container, onTap) {
  el.style.touchAction = 'pan-y'
  el.addEventListener('pointerdown', (down) => {
    if (down.button) return
    const done = (e) => {
      if (e.pointerId !== down.pointerId) return
      removeEventListener('pointerup', done)
      removeEventListener('pointercancel', done)
      if (e.type === 'pointercancel') return
      const k = zoom(container)
      const dx = Math.trunc((e.clientX - down.clientX) * k)
      const dy = Math.trunc((e.clientY - down.clientY) * k)
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return
      eatClick()
      onTap(action, `${dx},${dy}`)
    }
    addEventListener('pointerup', done)
    addEventListener('pointercancel', done)
  })
}

class Live {
  constructor(el, gs, onTap, container) {
    this.gs = JSON.stringify(gs)
    this.spec = readSpec(gs)
    this.onTap = onTap
    this.container = container
    this.state = [...this.spec.at]
    this.target = this.state
    this.fingers = new Map()
    this.taken = false
    this.frame = 0
    this.timer = 0
    this.el = el
    this.show(this.state)
    this.onMove = (e) => this.move(e)
    this.onUp = (e) => this.up(e)
  }

  update(el, gs, onTap) {
    this.el = el
    this.onTap = onTap
    const json = JSON.stringify(gs)
    if (json !== this.gs) {
      const was = this.spec.at
      this.gs = json
      this.spec = readSpec(gs)
      // Under a finger the new resting place waits for the end.
      if (!this.taken && this.spec.at.some((v, i) => v !== was[i])) this.go(this.spec.at, 0, 0)
    }
    this.show(this.state)
  }

  listen(el) {
    const { axis, pinch, rotate } = this.spec
    el.style.touchAction = pinch || rotate || axis === 'xy' ? 'none' : axis === 'x' ? 'pan-y' : 'pan-x'
    el.style.userSelect = 'none'
    el.style.webkitUserSelect = 'none'
    el.addEventListener('dragstart', (e) => e.preventDefault())
    el.addEventListener('pointerdown', (e) => this.down(e))
  }

  drop() {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
    this.frame = this.timer = 0
    this.fingers.clear()
    this.taken = false
    this.release()
  }

  release() {
    removeEventListener('pointermove', this.onMove)
    removeEventListener('pointerup', this.onUp)
    removeEventListener('pointercancel', this.onUp)
  }

  show(s) {
    this.state = s
    const st = this.el.style
    // Apart from `transform`, which holds the node's own offset, rotation and scale.
    st.translate = s[0] || s[1] ? `${s[0]}px ${s[1]}px` : ''
    st.scale = s[2] === 1 ? '' : String(s[2])
    st.rotate = s[3] ? `${s[3]}deg` : ''
  }

  // ---- fingers ----

  read() {
    const k = zoom(this.container)
    const p = [...this.fingers.values()]
    const [a, b] = p
    return {
      x: (p.reduce((t, q) => t + q[0], 0) / p.length) * k,
      y: (p.reduce((t, q) => t + q[1], 0) / p.length) * k,
      span: b ? Math.hypot(b[0] - a[0], b[1] - a[1]) * k : 0,
      angle: b ? (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI : 0,
    }
  }

  down(e) {
    if (e.button || (this.fingers.size && !this.spec.pinch && !this.spec.rotate)) return
    // An element inside with a gesture of its own goes first.
    if (e.matchGesture) return
    e.matchGesture = true
    if (!this.fingers.size) {
      addEventListener('pointermove', this.onMove)
      addEventListener('pointerup', this.onUp)
      addEventListener('pointercancel', this.onUp)
      this.gone = [0, 0]
      this.trail = []
    }
    this.fingers.set(e.pointerId, [e.clientX, e.clientY])
    this.at = this.read()
    this.first = this.at
  }

  move(e) {
    if (!this.fingers.has(e.pointerId)) return
    this.fingers.set(e.pointerId, [e.clientX, e.clientY])
    const was = this.at
    const at = (this.at = this.read())
    const { axis, pinch, rotate } = this.spec
    const two = this.fingers.size > 1
    const turn = (from, to) => ((((to - from + 180) % 360) + 360) % 360) - 180
    if (!this.taken) {
      this.gone[0] += at.x - was.x
      this.gone[1] += at.y - was.y
      const pinched = two && ((pinch && Math.abs(at.span - this.first.span) > SLOP) || (rotate && Math.abs(turn(this.first.angle, at.angle)) > 8))
      const way = axis ? decide(this.gone[0], this.gone[1], SLOP, axis) : 'wait'
      if (pinched || way === 'take') this.begin()
      else if (way === 'leave' && !two) { this.fingers.clear(); this.release() }
      return
    }
    const r = this.raw
    if (axis === 'x' || axis === 'xy') r[0] += at.x - was.x
    if (axis === 'y' || axis === 'xy') r[1] += at.y - was.y
    if (two && pinch && was.span > 1) r[2] *= at.span / was.span
    if (two && rotate) r[3] += turn(was.angle, at.angle)
    this.trail.push([e.timeStamp, r[0], r[1]])
    while (this.trail.length > 2 && e.timeStamp - this.trail[0][0] > 100) this.trail.shift()
    this.show(this.bounded(follow, r))
    this.change()
  }

  up(e) {
    if (!this.fingers.delete(e.pointerId)) return
    if (this.fingers.size) { this.at = this.read(); this.first = this.at; return }
    this.release()
    if (!this.taken) return
    this.taken = false
    clearTimeout(this.timer)
    this.timer = 0
    let vx = 0
    let vy = 0
    const [a, b] = [this.trail[0], this.trail[this.trail.length - 1]]
    // A finger that stopped before it lifted throws nothing.
    if (e.type === 'pointerup') {
      eatClick()
      if (a && b[0] > a[0] && e.timeStamp - b[0] < 50) {
        vx = ((b[1] - a[1]) / (b[0] - a[0])) * 1000
        vy = ((b[2] - a[2]) / (b[0] - a[0])) * 1000
      }
    }
    const from = this.state
    const to = settle(this.spec, from, vx, vy)
    this.go(to.slice(0, 4), vx, vy)
    if (this.spec.on.includes('e')) this.send(endArg(from, vx, vy, to))
  }

  begin() {
    this.taken = true
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.raw = this.bounded(unfollow, this.state)
    this.sentAt = -Infinity
    this.sent = ''
    if (this.spec.on.includes('b')) this.send('b')
  }

  bounded(fn, [x, y, s, r]) {
    const { lo, hi, pinch, rubber } = this.spec
    const d = rubber ? RUBBER_PT : 0
    return [
      fn(x, lo[0], hi[0], d),
      fn(y, lo[1], hi[1], d),
      pinch ? fn(s, pinch[0], pinch[1], rubber ? RUBBER_SCALE : 0) : s,
      r,
    ]
  }

  // ---- events ----

  send(arg) { this.onTap(this.spec.action, arg) }

  /** At most one change per `every` ms, and the last one always arrives (here or with the end). */
  change() {
    if (!this.spec.on.includes('c') || this.timer) return
    const now = performance.now()
    if (due(now, this.sentAt, this.spec.every)) return this.sendChange(now)
    this.timer = setTimeout(() => { this.timer = 0; this.sendChange(performance.now()) }, this.sentAt + this.spec.every - now)
  }

  sendChange(now) {
    const arg = `c:${stateArg(this.state)}`
    if (arg === this.sent) return
    this.sent = arg
    this.sentAt = now
    this.send(arg)
  }

  // ---- the spring ----

  go(to, vx, vy) {
    // A spring on its way hands over its speed, so a new target bends its path.
    let v = [vx, vy, 0, 0]
    if (this.frame) {
      const t = (performance.now() - this.startedAt) / 1000
      const a = this.position(t)
      v = this.position(t + 1 / 120).map((p, i) => (p - a[i]) * 120)
    }
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.target = to
    if (to.every((p, i) => p === this.state[i])) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return this.show(to)
    this.from = this.state
    this.speed = v.map((p, i) => launch(p, to[i] - this.from[i]))
    this.startedAt = performance.now()
    const step = () => {
      const t = Math.max(0, (performance.now() - this.startedAt) / 1000)
      const done = t >= SPRING_MAX || !this.el.isConnected
      this.frame = done ? 0 : requestAnimationFrame(step)
      this.show(done ? this.target : this.position(t))
    }
    this.frame = requestAnimationFrame(step)
  }

  position(t) {
    return this.target.map((to, i) => to + spring(this.from[i] - to, this.speed[i], t))
  }
}
