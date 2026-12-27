// `<Canvas>`: the reference for what the phones draw. The first part is pure and has two twins that must
// give the same numbers, MUCanvasCore.swift and MatchCanvas.kt; all three run
// `packages/jsx/test/canvas.vectors.json`. The second part draws it here as SVG.
//
// A drawing travels as one text program (packages/jsx/runtime/canvas.ts writes it): steps split by `;`,
// a step's fields by `|`, each field one letter and its value. Steps this engine doesn't know and fields
// it doesn't know are skipped; anything malformed or over a limit makes the whole drawing empty.

export const CANVAS_LIMITS = { chars: 400000, ops: 2000, numbers: 40000, gradients: 64, stops: 32, depth: 16, placed: 200, dash: 64, dashes: 20000 }

const NUM = /[ ,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y

class Reader {
  constructor() { this.count = 0 }
  /** Every number in the text, or null when something else is in it. */
  nums(s) {
    const out = []
    NUM.lastIndex = 0
    let at = 0
    for (let m; (m = NUM.exec(s)); at = NUM.lastIndex) {
      const v = Number(m[1])
      if (!Number.isFinite(v) || ++this.count > CANVAS_LIMITS.numbers) return null
      out.push(Math.max(-1e7, Math.min(1e7, v)))
    }
    return /^[ ,]*$/.test(s.slice(at)) ? out : null
  }
  /** Absolute M L C Z with repeated numbers unrolled: { c: 'MLLZ', n: [...] }, or null. */
  path(s) {
    let c = ''
    const n = []
    for (const [, cmd, args] of s.matchAll(/([^0-9eE., +-]|^)([0-9eE., +-]*)/g)) {
      if (!cmd) {
        if (/^[ ,]*$/.test(args)) continue
        return null
      }
      const a = this.nums(args)
      if (!a) return null
      if (cmd === 'Z') {
        if (a.length || !c) return null
        c += 'Z'
        continue
      }
      const size = cmd === 'C' ? 6 : cmd === 'M' || cmd === 'L' ? 2 : 0
      if (!size || !a.length || a.length % size || (!c && cmd !== 'M')) return null
      for (let i = 0; i < a.length; i += size) c += cmd === 'M' && i ? 'L' : cmd
      for (const v of a) n.push(v)
    }
    return c ? { c, n } : null
  }
}

/** The program as { vb, stretch, ms, grads, ops }, or null when the phones would draw nothing. */
export function parseCanvas(text) {
  if (typeof text !== 'string' || text.length > CANVAS_LIMITS.chars) return null
  const rd = new Reader()
  const steps = text.split(';')
  const out = { vb: null, stretch: false, ms: 0, grads: [], ops: [] }
  let depth = 0
  let placed = 0
  for (let i = 0; i < steps.length; i++) {
    const [kind, ...fields] = steps[i].split('|')
    if (i === 0) {
      if (kind !== '1') return null
      for (const f of fields) {
        const v = f.slice(1)
        if (f[0] === 'v') out.vb = rd.nums(v)
        else if (f[0] === 'f') out.stretch = v === 's'
        else if (f[0] === 'm') { const m = rd.nums(v); if (m?.length !== 1) return null; out.ms = Math.max(0, Math.min(2000, m[0])) }
      }
      if (out.vb?.length !== 4 || !(out.vb[2] > 0) || !(out.vb[3] > 0)) return null
      continue
    }
    if (kind === 'gl' || kind === 'gr') {
      const g = { k: kind[1], n: [], off: [], col: [] }
      for (const f of fields) {
        const v = f.slice(1)
        if (f[0] === 'b') g.n = rd.nums(v)
        else if (f[0] === 'o') g.off = rd.nums(v)
        else if (f[0] === 'c') g.col = v.split(' ')
      }
      if (g.n?.length !== (g.k === 'l' ? 4 : 3) || !g.off?.length || g.off.length > CANVAS_LIMITS.stops || g.off.length !== g.col.length) return null
      out.grads.push(g)
      if (out.grads.length > CANVAS_LIMITS.gradients) return null
      continue
    }
    if (!['p', 'r', 'c', 'a', '(', ')', '@'].includes(kind)) continue
    const op = { k: kind, id: '', n: [], d: null, f: '', s: '', w: 1, dash: [], cap: '', join: '', ml: 4, eo: false, wedge: false, draw: false, o: 1, t: null, q: [], x: null, clip: null }
    for (const f of fields) {
      const v = f.slice(1)
      switch (f[0]) {
        case 'i': op.id = v; break
        case 'b': op.n = rd.nums(v); break
        case 'd': op.d = rd.path(v); if (!op.d) return null; break
        case 'f': op.f = v; break
        case 's': op.s = v; break
        case 'k': op.dash = rd.nums(v); break
        case 'c': op.cap = v; break
        case 'j': op.join = v; break
        case 'e': op.eo = true; break
        case 'z': op.wedge = true; break
        case 'u': op.draw = true; break
        case 'q': op.q = rd.nums(v); break
        case 'x': op.x = rd.nums(v); if (op.x?.length !== 7) return null; break
        case 'r': op.clip = rd.nums(v); if (op.clip?.length !== 4) return null; break
        case 't': op.t = rd.nums(v); if (op.t?.length !== 2) return null; break
        case 'w': case 'm': case 'o': {
          const a = rd.nums(v)
          if (a?.length !== 1) return null
          if (f[0] === 'w') op.w = a[0]
          else if (f[0] === 'm') op.ml = a[0]
          else op.o = a[0]
        }
      }
    }
    const want = { p: 0, r: 4, c: 3, a: 5, '(': 0, ')': 0, '@': 6 }[kind]
    if (op.n?.length !== want || !op.q || ![0, 1, 4].includes(op.q.length) || !op.dash || op.dash.length > CANVAS_LIMITS.dash) return null
    if (kind === 'p' && !op.d) return null
    if (kind === '(' && ++depth > CANVAS_LIMITS.depth) return null
    if (kind === ')' && --depth < 0) return null
    if (kind === '@' && ++placed > CANVAS_LIMITS.placed) return null
    out.ops.push(op)
    if (out.ops.length > CANVAS_LIMITS.ops) return null
  }
  return depth === 0 ? out : null
}

export const canvasEase = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

const mix = (a, b, t) => a + (b - a) * t
const mixAll = (a, b, t) => (a.length === b.length ? b.map((v, i) => mix(a[i], v, t)) : b)

/** No move at all, round the same origin as `x`. */
const still = (x) => [0, 0, 0, 1, 1, x[5], x[6]]

/** What to show at `t` (0..1, already eased) on the way from `a` to `b`. Steps are matched by id, else by
 *  position; numbers move when the shapes have the same parts, everything else is `b`'s at once. With no
 *  counterpart in `a`, a step is simply there, or draws its line in when it asks to. */
export function lerpCanvas(a, b, t) {
  if (t >= 1) return b
  const byId = new Map()
  a?.ops.forEach((o) => { if (o.id && !byId.has(o.id)) byId.set(o.id, o) })
  const ops = b.ops.map((o, i) => {
    const p = o.id ? byId.get(o.id) : a?.ops[i]?.id ? undefined : a?.ops[i]
    const to = o.t ?? [0, 1]
    if (!p || p.k !== o.k) return o.draw ? { ...o, t: [to[0], mix(to[0], to[1], t)] } : o
    return {
      ...o,
      n: mixAll(p.n, o.n, t),
      d: o.d && p.d && p.d.c === o.d.c ? { c: o.d.c, n: mixAll(p.d.n, o.d.n, t) } : o.d,
      w: mix(p.w, o.w, t), ml: mix(p.ml, o.ml, t), o: mix(p.o, o.o, t),
      dash: mixAll(p.dash, o.dash, t), q: mixAll(p.q, o.q, t),
      t: p.t || o.t ? mixAll(p.t ?? [0, 1], to, t) : null,
      x: p.x || o.x ? mixAll(p.x ?? still(o.x), o.x ?? still(p.x), t) : null,
      clip: p.clip && o.clip ? mixAll(p.clip, o.clip, t) : o.clip,
    }
  })
  const grads = b.grads.map((g, i) => {
    const p = a?.grads[i]
    return p && p.k === g.k && p.off.length === g.off.length ? { ...g, n: mixAll(p.n, g.n, t), off: mixAll(p.off, g.off, t) } : g
  })
  return { ...b, vb: a ? mixAll(a.vb, b.vb, t) : b.vb, grads, ops }
}

/** "name", "name@0.4" or "light/dark" for the scheme on screen: [colour, alpha]. */
export function pickCanvasColor(token, dark) {
  const pair = token.split('/')
  const one = dark && pair.length > 1 ? pair[1] : pair[0]
  const at = one.indexOf('@')
  if (at < 0) return [one, 1]
  const alpha = Number(one.slice(at + 1))
  return [one.slice(0, at), alpha >= 0 && alpha <= 1 ? alpha : 1]
}

// Matrices are [a, b, c, d, e, f], as in SVG and Core Graphics.
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
]
const unit = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))

class Pen {
  constructor() { this.c = ''; this.n = [] }
  put(cmd, ...n) { this.c += cmd; for (const v of n) this.n.push(v) }
}

/** A clockwise arc round `p` (already placed); angles in degrees from 12 o'clock; `l` turns and scales the radius. */
function arc(pen, p, l, r, start, sweep, join) {
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / 90 - 1e-9))
  const step = (sweep / parts) * Math.PI / 180
  const k = (4 / 3) * Math.tan(step / 4)
  const at = (x, y) => [p[0] + l[0] * x + l[2] * y, p[1] + l[1] * x + l[3] * y]
  let a = start * Math.PI / 180
  pen.put(join ? 'L' : 'M', ...at(r * Math.sin(a), -r * Math.cos(a)))
  for (let i = 0; i < parts; i++) {
    const b = a + step
    const [s0, c0, s1, c1] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b)]
    pen.put('C', ...at(r * (s0 + k * c0), r * (-c0 + k * s0)), ...at(r * (s1 - k * c1), r * (-c1 - k * s1)), ...at(r * s1, -r * c1))
    a = b
  }
}

function rect(pen, m, l, [x, y, w, h], q) {
  const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const corners = [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]
  // Corners stay round when the box stretches: at most half of the drawn side.
  const sx = Math.hypot(l[0], l[1]) || 1
  const sy = Math.hypot(l[2], l[3]) || 1
  const max = Math.min(Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / sx, Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]) / sy) / 2
  const rs = [0, 1, 2, 3].map((i) => Math.max(0, Math.min(max, (q.length === 4 ? q[i] : q[0]) ?? 0)))
  if (rs.every((r) => r === 0)) {
    pen.put('M', ...corners[0]); pen.put('L', ...corners[1]); pen.put('L', ...corners[2]); pen.put('L', ...corners[3]); pen.put('Z')
    return
  }
  const inward = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
  for (let i = 0; i < 4; i++) {
    if (rs[i] === 0) { pen.put(i ? 'L' : 'M', ...corners[i]); continue }
    const [ix, iy] = inward[i]
    const c = [corners[i][0] + (l[0] * ix + l[2] * iy) * rs[i], corners[i][1] + (l[1] * ix + l[3] * iy) * rs[i]]
    arc(pen, c, l, rs[i], 270 + 90 * i, 90, i > 0)
  }
  pen.put('Z')
}

/** Its length: exact for lines, the control polygon for curves (never shorter). */
function pathLength(d) {
  let [len, x, y, sx, sy, i] = [0, 0, 0, 0, 0, 0]
  const to = (nx, ny) => { len += Math.hypot(nx - x, ny - y); x = nx; y = ny }
  for (const c of d.c) {
    if (c === 'M') { x = sx = d.n[i]; y = sy = d.n[i + 1]; i += 2 }
    else if (c === 'L') { to(d.n[i], d.n[i + 1]); i += 2 }
    else if (c === 'C') { to(d.n[i], d.n[i + 1]); to(d.n[i + 2], d.n[i + 3]); to(d.n[i + 4], d.n[i + 5]); i += 6 }
    else to(sx, sy)
  }
  return len
}

/** The part of the path between two shares of its length, curves as short lines. */
function trimPath(d, from, to) {
  const runs = []
  let [x, y, sx, sy, i, total] = [0, 0, 0, 0, 0, 0]
  const line = (nx, ny) => { const len = Math.hypot(nx - x, ny - y); runs.push([x, y, nx, ny, len, 0]); total += len; x = nx; y = ny }
  let jump = true
  const add = (nx, ny) => { line(nx, ny); if (jump) runs[runs.length - 1][5] = 1; jump = false }
  for (const c of d.c) {
    if (c === 'M') { x = sx = d.n[i]; y = sy = d.n[i + 1]; i += 2; jump = true }
    else if (c === 'L') { add(d.n[i], d.n[i + 1]); i += 2 }
    else if (c === 'C') {
      const [x0, y0, x1, y1, x2, y2, x3, y3] = [x, y, ...d.n.slice(i, i + 6)]
      for (let s = 1; s <= 12; s++) {
        const t = s / 12
        const u = 1 - t
        add(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3)
      }
      i += 6
    } else { add(sx, sy); jump = true }
  }
  const pen = new Pen()
  const [a, b] = [from * total, to * total]
  let at = 0
  let open = false
  for (const [x0, y0, x1, y1, len, start] of runs) {
    if (start) open = false
    const end = at + len
    if (len > 0 && end > a && at < b) {
      const t0 = Math.max(0, (a - at) / len)
      const t1 = Math.min(1, (b - at) / len)
      if (!open) { pen.put('M', mix(x0, x1, t0), mix(y0, y1, t0)); open = true }
      pen.put('L', mix(x0, x1, t1), mix(y0, y1, t1))
    }
    at = end
  }
  return pen
}

/** The drawing at a size, in points, as a flat list the platform only has to paint, in order:
 *  { k: 'fill', d, eo, paint, o }, { k: 'stroke', d, paint, w, dash, cap, join, ml, o },
 *  { k: 'clip', d, eo } … { k: 'pop' }, and { k: 'at', i, x, y, ax, ay } for the i-th placed child.
 *  `paint` is { c: colour } or { g: gradient index, p: its line or circle in points }. */
export function layoutCanvas(prog, width, height) {
  const out = []
  if (!prog || !(width > 0) || !(height > 0)) return out
  const [vx, vy, vw, vh] = prog.vb
  const s = Math.min(width / vw, height / vh)
  const base = prog.stretch
    ? { m: [width / vw, 0, 0, height / vh, -vx * width / vw, -vy * height / vh], l: [1, 0, 0, 1, 0, 0] }
    : { m: [s, 0, 0, s, (width - vw * s) / 2 - vx * s, (height - vh * s) / 2 - vy * s], l: [s, 0, 0, s, 0, 0] }
  let st = { ...base, o: 1, clipped: false }
  const stack = []
  let dashes = 0
  let placed = 0
  for (const op of prog.ops) {
    const { m, l } = st
    if (op.k === ')') {
      if (st.clipped) out.push({ k: 'pop' })
      st = stack.pop()
      continue
    }
    if (op.k === '(') {
      stack.push(st)
      let [gm, gl] = [m, l]
      if (op.x) {
        const [tx, ty, rot, sx, sy, ox, oy] = op.x
        const r = rot * Math.PI / 180
        const lin = [Math.cos(r) * sx, Math.sin(r) * sx, -Math.sin(r) * sy, Math.cos(r) * sy, 0, 0]
        gm = mul(mul(m, [1, 0, 0, 1, tx + ox, ty + oy]), mul(lin, [1, 0, 0, 1, -ox, -oy]))
        gl = mul(l, lin)
      }
      const clip = new Pen()
      let go = st.o * Math.max(0, Math.min(1, op.o))
      if (op.d) mapPath(clip, op.d, gm)
      else if (op.clip) {
        // Clipped to nothing: nothing of it shows (a platform may read an empty clip as no clip).
        if (op.clip[2] > 0 && op.clip[3] > 0) rect(clip, gm, gl, op.clip, op.q)
        else go = 0
      }
      st = { m: gm, l: gl, o: go, clipped: clip.c !== '' }
      if (st.clipped) out.push({ k: 'clip', d: clip, eo: op.eo })
      continue
    }
    const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    const n = op.n
    if (op.k === '@') {
      const p = at(n[0], n[1])
      out.push({ k: 'at', i: placed++, x: p[0] + n[4], y: p[1] + n[5], ax: n[2], ay: n[3] })
      continue
    }
    const o = st.o * Math.max(0, Math.min(1, op.o))
    if (!(o > 0)) continue
    const d = new Pen()
    if (op.k === 'p') mapPath(d, op.d, m)
    else if (op.k === 'r') {
      if (!(n[2] > 0) || !(n[3] > 0)) continue
      rect(d, m, l, n, op.q)
    } else {
      if (!(n[2] > 0)) continue
      const sweep = op.k === 'c' ? 360 : Math.max(-360, Math.min(360, n[4]))
      if (sweep === 0) continue
      arc(d, at(n[0], n[1]), l, n[2], op.k === 'c' ? 0 : n[3], sweep, false)
      if (op.wedge) d.put('L', ...at(n[0], n[1]))
      if (op.wedge || op.k === 'c') d.put('Z')
    }
    const u = unit(l)
    const paintOf = (token) => {
      if (!token) return null
      if (token[0] !== '~') return { c: token }
      const g = prog.grads[Number(token.slice(1))]
      if (!g) return null
      const p = at(g.n[0], g.n[1])
      return { g: Number(token.slice(1)), p: g.k === 'l' ? [...p, ...at(g.n[2], g.n[3])] : [...p, Math.max(0, g.n[2] * u)] }
    }
    const fill = paintOf(op.f)
    if (fill) out.push({ k: 'fill', d, eo: op.eo, paint: fill, o })
    const stroke = paintOf(op.s)
    const w = Math.min(op.w * u, 10000)
    if (!stroke || !(w > 0)) continue
    let line = d
    if (op.t) {
      const [a, b] = op.t.map((v) => Math.max(0, Math.min(1, v)))
      if (b <= a) continue
      if (a > 0 || b < 1) line = trimPath(d, a, b)
      if (!line.c) continue
    }
    let dash = op.dash.map((v) => v * u)
    const sum = dash.reduce((x, v) => x + v, 0)
    if (!(sum > 0) || dash.some((v) => v < 0)) dash = []
    if (dash.length % 2) dash = dash.concat(dash)
    if (dash.length) {
      // A dash far shorter than its line is a million pieces to stroke: past the budget it is drawn solid.
      const pieces = pathLength(line) / sum * op.dash.length
      if (dashes + pieces > CANVAS_LIMITS.dashes) dash = []
      else dashes += pieces
    }
    out.push({ k: 'stroke', d: line, paint: stroke, w, dash, cap: op.cap, join: op.join, ml: Math.max(1, op.ml), o })
  }
  return out
}

function mapPath(pen, d, m) {
  pen.c += d.c
  for (let i = 0; i < d.n.length; i += 2) pen.n.push(m[0] * d.n[i] + m[2] * d.n[i + 1] + m[4], m[1] * d.n[i] + m[3] * d.n[i + 1] + m[5])
}

// ---- Drawing it here -----------------------------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(SVG, tag)
  for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== '') e.setAttribute(k, String(attrs[k]))
  return e
}
const TONES = new Set(['ink', 'primary', 'dim', 'secondary', 'tertiary', 'green', 'amber', 'orange', 'red', 'blue', 'violet', 'slate'])
const TONE_VARS = { primary: 'ink', secondary: 'dim', tertiary: 'dim' }
/** A tone name is the theme's; a CSS name the phones don't know (`white`) draws nothing here either. */
const cssColor = (c) => (c === 'clear' || c === 'transparent' ? 'transparent'
  : /^[a-zA-Z][\w-]*$/.test(c) ? `var(--m-${TONE_VARS[c] ?? c}, ${TONES.has(c) ? 'currentColor' : 'transparent'})`
  : c.startsWith('on:') ? 'var(--m-on-fill, #fff)' : c)
const pathData = (d) => {
  let i = 0
  let out = ''
  for (const c of d.c) {
    const size = c === 'C' ? 6 : c === 'Z' ? 0 : 2
    out += c + d.n.slice(i, i + size).map((v) => +v.toFixed(3)).join(' ')
    i += size
  }
  return out
}

let serial = 0
/** The display list as SVG children; returns the placed children's spots. */
function paintCanvas(svg, prog, list, dark, tint) {
  const uid = `mc${(++serial).toString(36)}`
  svg.textContent = ''
  const defs = svgEl('defs', {})
  const spots = []
  let into = svg
  let ids = 0
  const color = (token) => {
    const [c, a] = pickCanvasColor(token, dark)
    return [c === 'accent' ? tint || 'var(--m-green)' : cssColor(c), a]
  }
  const paint = (p) => {
    if (p.c !== undefined) return color(p.c)
    const g = prog.grads[p.g]
    const id = `${uid}-${ids++}`
    const e = g.k === 'l'
      ? svgEl('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: p.p[0], y1: p.p[1], x2: p.p[2], y2: p.p[3] })
      : svgEl('radialGradient', { id, gradientUnits: 'userSpaceOnUse', cx: p.p[0], cy: p.p[1], r: p.p[2] })
    g.off.forEach((off, i) => {
      const [c, a] = color(g.col[i])
      e.append(svgEl('stop', { offset: Math.max(0, Math.min(1, off)), style: `stop-color:${c};stop-opacity:${a}` }))
    })
    defs.append(e)
    return [`url(#${id})`, 1]
  }
  for (const it of list) {
    if (it.k === 'at') spots.push(it)
    else if (it.k === 'pop') into = into.parentNode
    else if (it.k === 'clip') {
      const id = `${uid}-${ids++}`
      const cp = svgEl('clipPath', { id })
      cp.append(svgEl('path', { d: pathData(it.d), 'clip-rule': it.eo ? 'evenodd' : undefined }))
      defs.append(cp)
      const g = svgEl('g', { 'clip-path': `url(#${id})` })
      into.append(g)
      into = g
    } else {
      const [c, a] = paint(it.paint)
      into.append(it.k === 'fill'
        ? svgEl('path', { d: pathData(it.d), style: `fill:${c}`, 'fill-rule': it.eo ? 'evenodd' : undefined, opacity: it.o * a < 1 ? it.o * a : undefined })
        : svgEl('path', {
          d: pathData(it.d), fill: 'none', style: `stroke:${c}`, 'stroke-width': it.w, 'stroke-dasharray': it.dash.join(' '),
          'stroke-linecap': { r: 'round', s: 'square' }[it.cap], 'stroke-linejoin': { r: 'round', b: 'bevel' }[it.join], 'stroke-miterlimit': it.ml,
          opacity: it.o * a < 1 ? it.o * a : undefined,
        }))
    }
  }
  if (defs.childNodes.length) svg.prepend(defs)
  return spots
}

/** What each canvas with an id showed last, per host, so the next render can move from it. */
const shown = new WeakMap()
export const resetCanvasAnim = (host) => shown.delete(host)

/** The node's element. `kids` are its placed children, already rendered. */
export function renderCanvas(n, { kids = [], host, measures, dark = false, tint, reduceMotion = false }) {
  const wrap = document.createElement('div')
  wrap.className = 'm-canvas'
  const prog = parseCanvas(n.cv)
  // Exactly the box the phones give it: the node's own size, else the width offered and the view box's shape.
  wrap.style.cssText = `position:relative;box-sizing:border-box;flex-shrink:0;width:${n.w !== undefined ? n.w + 'px' : '100%'};` +
    (n.h !== undefined ? `height:${n.h}px` : prog ? `aspect-ratio:${prog.vb[2]} / ${prog.vb[3]}` : 'height:0')
  if (n.al) { wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', n.al) }
  if (!prog) return wrap
  const svg = svgEl('svg', { 'aria-hidden': 'true' })
  svg.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;display:block'
  wrap.append(svg)
  for (const kid of kids) {
    kid.style.position = 'absolute'
    kid.style.width = kid.style.width || 'max-content'
    kid.style.maxWidth = '100%'
    wrap.append(kid)
  }
  let store = host && shown.get(host)
  if (host && !store) shown.set(host, store = new Map())
  const before = n.id ? store?.get(n.id) : undefined
  let now = prog
  const draw = () => {
    const box = wrap.getBoundingClientRect()
    const [w, h] = [wrap.clientWidth || box.width, wrap.clientHeight || box.height]
    const spots = paintCanvas(svg, now, layoutCanvas(now, w, h), dark, tint)
    kids.forEach((kid, i) => {
      const p = spots[i]
      if (!p) { kid.style.display = 'none'; return }
      kid.style.left = `${p.x}px`
      kid.style.top = `${p.y}px`
      kid.style.transform = `translate(${-p.ax * 100}%, ${-p.ay * 100}%)`
    })
    if (n.id) store?.set(n.id, now)
  }
  if (prog.ms > 0 && !reduceMotion && (before || prog.ops.some((o) => o.draw))) {
    const start = performance.now()
    now = lerpCanvas(before, prog, 0)
    const tick = () => {
      if (!wrap.isConnected) return
      const t = Math.min(1, (performance.now() - start) / prog.ms)
      now = lerpCanvas(before, prog, canvasEase(t))
      draw()
      if (t < 1) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  // The initial audit runs in requestAnimationFrame, before ResizeObserver.
  // Place Canvas.At children before their frames can be checked for overlap.
  if (kids.length) measures?.push(draw)
  new ResizeObserver(draw).observe(wrap)
  return wrap
}
