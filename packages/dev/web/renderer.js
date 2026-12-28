// Generic Match UI Web Renderer for the 12-primitive orthogonal vocabulary:
// stack, row, text, button, input, toggle, image, list, sheet, dialog, chart, slot.

import { layoutOverlaps } from './layout-overlap.js'
import { createIcon } from './icons.js'
import { largeTextMetrics } from './typography.js'
import { attachGestures, gestureTurn } from './gesture.js'
import { applyLiquidGlass } from './liquid-glass.js'
import { renderSlot } from './slots.js'
import { renderCanvas, resetCanvasAnim } from './canvas.js'

const AVATAR_HUES = ['#E2725B', '#E9A23B', '#58B368', '#3FA7A0', '#4F8FE6', '#8F6FE0', '#D0609A']
const UNIT_KEYS = [
  null,
  'unit.km', 'unit.mi', 'unit.m', 'unit.ft',
  'unit.kmh', 'unit.mph', 'unit.per_km', 'unit.per_mi', 'unit.percent',
]
const WEIGHT_MAP = {
  ultralight: 200, thin: 200, light: 300, regular: 400, medium: 500,
  semibold: 600, bold: 700, heavy: 800, black: 900,
}

// UIKit's standard MU.tone colors differ from the legacy web palette.
const iosTones = {
  ink: 'var(--m-ink)', primary: 'var(--m-ink)', dim: 'var(--m-dim)', secondary: 'var(--m-dim)',
  tertiary: 'var(--m-caption)', red: '#FF453B', green: '#33C759', amber: '#FFB800',
  orange: '#FF9400', blue: '#0A85FF', violet: '#B052DE', slate: '#8F949E',
  clear: 'transparent', transparent: 'transparent', line: 'var(--m-line)',
}
function iosTint(value, fallback = 'var(--m-system-blue)') {
  if (!value || value === 'accent') return fallback
  if (value.startsWith('on:')) return 'var(--m-on-fill, #fff)'
  if (value.startsWith('#') || value.startsWith('rgba(')) return value
  return Object.hasOwn(iosTones, value) ? iosTones[value] : fallback
}

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export function createFormatter(catalog, locale = 'en') {
  const tr = (key, args = []) => {
    const entry = catalog?.[key]
    if (!entry) return `⟦${key}⟧`
    const raw = locale === 'en' ? entry.source : (entry.translations?.[locale] ?? entry.source)
    let i = 0
    return raw.replace(/%(?:(\d+)\$)?([@dsf%])/g, (m, pos, kind) => {
      if (kind === '%') return '%'
      const v = args[pos ? Number(pos) - 1 : i++]
      return v === undefined ? m : String(v)
    })
  }

  const fmtNum = (n) => {
    const [kind, value, dec, unit] = n
    if (kind === 0) return { v: '—', u: '', unit: 0 }
    if (kind === 4) return { v: tr('navigate.arrived'), u: '', unit: 0 }
    if (kind === 3) {
      const formatted = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
        .format(new Date(value * 1000))
      return { v: formatted, u: '', unit: 0 }
    }
    let v
    if (kind === 2) {
      const s = Math.max(0, Math.floor(value))
      const h = Math.floor(s / 3600)
      const m = Math.floor((s % 3600) / 60)
      const ss = String(s % 60).padStart(2, '0')
      v = h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
    } else {
      v = new Intl.NumberFormat(locale, {
        minimumFractionDigits: dec,
        maximumFractionDigits: dec,
      }).format(value)
    }
    return { v, u: UNIT_KEYS[unit] ? tr(UNIT_KEYS[unit]) : '', unit }
  }

  const numText = (n) => {
    const f = fmtNum(n)
    if (!f.u) return f.v
    return f.unit === 9 ? f.v + f.u : f.v + '\u00A0' + f.u
  }

  const textOf = (t) => {
    if (!t) return ''
    if (t.n) return numText(t.n)
    if (Array.isArray(t.spans) && t.spans.length) return t.spans.map(textOf).join('')
    if (t.v !== undefined) return String(t.v)
    if (!t.k) return ''
    const args = (t.args || []).map((a) => {
      if (a.n) return numText(a.n)
      if (a.text) return textOf(a.text)
      if (a.v !== undefined) return a.v
      if (a.k) return tr(a.k)
      return a.i
    })
    const res = tr(t.k, args)
    if (res.startsWith('⟦') && t.d) {
      let i = 0
      return t.d.replace(/%(?:(\d+)\$)?([@dsf%])/g, (m, pos, kind) => {
        if (kind === '%') return '%'
        const v = args[pos ? Number(pos) - 1 : i++]
        return v === undefined ? m : String(v)
      })
    }
    return res
  }

  return { tr, fmtNum, numText, textOf }
}

function applyBgSpec(e, bg) {
  if (!bg) return
  const raw = String(bg).trim()
  if (raw.startsWith('material:')) {
    const kind = raw.slice(9)
    const blur = kind === 'ultraThin' ? 12 : kind === 'thin' ? 18 : kind === 'thick' ? 32 : 24
    e.style.background = 'rgba(28, 28, 32, 0.62)'
    e.style.backdropFilter = `blur(${blur}px) saturate(180%)`
    e.style.webkitBackdropFilter = `blur(${blur}px) saturate(180%)`
    return
  }
  if (raw.startsWith('angular:')) {
    const stops = raw.slice(8).split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `conic-gradient(${stops.join(', ')})` : stops[0]
    return
  }
  if (raw.startsWith('radial')) {
    let cx = 50, cy = 0, body = raw.slice(6)
    const m = body.match(/^\(([^)]+)\):(.*)$/)
    if (m) {
      const pts = m[1].split(',').map((v) => parseFloat(v.trim()))
      if (pts.length >= 2 && Number.isFinite(pts[0]) && Number.isFinite(pts[1])) {
        cx = Math.round(pts[0] * 100)
        cy = Math.round(pts[1] * 100)
      }
      body = m[2]
    } else if (body.startsWith(':')) {
      body = body.slice(1)
    }
    const stops = body.split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `radial-gradient(ellipse 90% 55% at ${cx}% ${cy}%, ${stops.join(', ')})` : stops[0]
    return
  }
  // vertical:a,b,… runs top to bottom, horizontal:a,b,… leading to trailing (as Compose's verticalGradient).
  const axis = raw.match(/^(vertical|horizontal):(.*)$/)
  if (axis) {
    const stops = axis[2].split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `linear-gradient(${axis[1] === 'vertical' ? 180 : 90}deg, ${stops.join(', ')})` : stops[0]
    return
  }
  const lin = raw.match(/^linear\(([-0-9.]+)\):(.*)$/)
  if (lin) {
    const deg = parseFloat(lin[1]) || 180
    const stops = lin[2].split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `linear-gradient(${deg}deg, ${stops.join(', ')})` : stops[0]
    return
  }
  const stops = raw.split(',').map((s) => s.trim()).filter(Boolean)
  e.style.background = stops.length > 1 ? `linear-gradient(180deg, ${stops.join(', ')})` : stops[0]
}

function applyPad(e, n) {
  const hx = n.px ?? n.pad
  const vy = n.py ?? n.pad
  if (hx !== undefined) {
    e.style.paddingLeft = hx + 'px'
    e.style.paddingRight = hx + 'px'
  }
  if (vy !== undefined) {
    e.style.paddingTop = vy + 'px'
    e.style.paddingBottom = vy + 'px'
  }
}

function applyContainerStyle(e, n) {
  e.style.boxSizing = 'border-box'
  const isGlass = n.sf === 'glass' || n.sf === 'glass-tint'
  const isGlassDark = n.sf === 'glass-dark'
  if (n.sf) e.classList.add('m-sf-' + n.sf)
  if (isGlassDark) {
    e.classList.add('m-glass-dark')
  } else if (isGlass) {
    e.classList.add('m-glass')
    if (n.sf === 'glass-tint') {
      e.classList.add('m-glass-tint')
      if (n.bg) e.style.setProperty('--m-glass-tint', String(n.bg))
    }
  } else if (n.bg) {
    applyBgSpec(e, n.bg)
  }
  if (n.r !== undefined) {
    e.style.borderRadius = n.r >= 999 ? '9999px' : n.r + 'px'
    e.style.overflow = n.bleed ? 'hidden' : (e.style.overflow || '')
  }
  if (n.bd === 'none') {
    e.style.border = '0'
  } else if (n.bd && !isGlass && !isGlassDark) {
    const bw = n.bw ?? 1
    const style = n.dash ? 'dashed' : 'solid'
    const col = n.bd === 'line' ? 'var(--m-line)' : n.bd
    e.style.border = `${bw}px ${style} ${col}`
  }
  if (n.w !== undefined) { e.style.width = n.w + 'px'; e.style.minWidth = n.w + 'px'; e.style.flex = '0 0 auto' }
  if (n.h !== undefined) { e.style.height = n.h + 'px'; e.style.minHeight = n.h + 'px' }
  if (n.nw !== undefined) e.style.minWidth = n.nw + 'px'
  if (n.nh !== undefined) e.style.minHeight = n.nh + 'px'
  if (n.mh !== undefined) e.style.maxHeight = n.mh + 'px'
  // fill: the whole width in a column, the leftover width in a row (both natives).
  if (n.fill === true && n.w === undefined) { e.style.width = '100%'; e.classList.add('m-grow') }
  if (n.fill === false && n.w === undefined) e.style.width = 'fit-content'
  if (n.sh) {
    if (n.sh === 'lifted') e.style.boxShadow = '0 10px 24px rgba(0,0,0,0.38)'
    else if (n.sh === 'soft') e.style.boxShadow = '0 4px 12px rgba(0,0,0,0.22)'
    else if (typeof n.sh === 'object') e.style.boxShadow = `0 ${n.sh.y ?? 4}px ${n.sh.b ?? 12}px ${n.sh.c || 'rgba(0,0,0,0.25)'}`
  }
  if (n.bl) e.style.filter = `blur(${n.bl}px)`
  if (n.hid) e.style.visibility = 'hidden'
  if (n.off) { e.style.opacity = '0.45'; e.style.pointerEvents = 'none' }
  if (n.ar !== undefined) {
    e.style.aspectRatio = String(n.ar)
    if (n.w === undefined && n.h === undefined) e.style.width = '100%'
  }
  if (n.mw !== undefined) {
    if (n.w === undefined) e.style.width = 'fit-content'
    e.style.maxWidth = n.mw + 'px'
    e.style.minWidth = '0'
  }
  if (n.bb !== undefined) {
    e.style.backdropFilter = `blur(${n.bb}px) saturate(160%)`
    e.style.webkitBackdropFilter = `blur(${n.bb}px) saturate(160%)`
  }
  applyPad(e, n)
  if (n.ox || n.oy || n.rt !== undefined || n.sc !== undefined) {
    const parts = []
    if (n.ox || n.oy) parts.push(`translate(${n.ox || 0}px, ${n.oy || 0}px)`)
    if (n.rt !== undefined) parts.push(`rotate(${n.rt}deg)`)
    if (n.sc !== undefined) parts.push(`scale(${n.sc})`)
    e.style.transform = parts.join(' ')
    e.style.position = 'relative'
    if (n.ox || n.oy) e.style.zIndex = '5'
  }
  if (n.op !== undefined) e.style.opacity = String(n.op)
  if (n.clip) e.style.overflow = 'hidden'
  if (n.z !== undefined) {
    e.style.position = e.style.position || 'relative'
    e.style.zIndex = String(n.z)
  }
}

function addTone(elNode, tone, applyColor = false) {
  if (!tone) return elNode
  elNode.classList.add('m-tone-' + tone)
  if (applyColor) elNode.classList.add('m-toned')
  return elNode
}

/** Whether a node takes all the width it is offered on the natives: it fills, it flexes, or it holds a
 *  row with a flexible child (a spacer), however deep in plain stacks. SwiftUI and Compose propagate that
 *  up; a centred z-stack layer that wants width is therefore as wide as the box, not its content. */
// `fit: "stack"` (both natives): a row goes one-under-another when its children's
// one-line widths plus gaps exceed it, a flex child (it wraps) counting at most a
// quarter of the row. Outer rows first, since inner rows measure inside them.
function applyFitStack(root) {
  for (const row of root.querySelectorAll('.m-row.m-fit-stack')) {
    const cs = getComputedStyle(row)
    const avail = row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    if (!(avail > 0)) continue
    const kids = [...row.children].filter((k) => !k.matches('.m-spacer, .m-liquid-layer') && getComputedStyle(k).display !== 'none')
    if (kids.length < 2) continue
    let total = (parseFloat(cs.columnGap) || 0) * (kids.length - 1)
    for (const k of kids) {
      const saved = [k.style.flex, k.style.width, k.style.minWidth, k.style.maxWidth]
      k.style.flex = '0 0 auto'; k.style.width = 'max-content'; k.style.minWidth = '0'; k.style.maxWidth = 'none'
      // Compare layout pixels on both sides, regardless of the Canvas zoom transform.
      const ideal = k.offsetWidth
      ;[k.style.flex, k.style.width, k.style.minWidth, k.style.maxWidth] = saved
      const flexes = k.classList.contains('m-grow') || parseFloat(k.style.flexGrow || (k.style.flex || '').split(' ')[0]) > 0
      total += flexes ? Math.min(ideal, avail / 4) : ideal
    }
    if (total <= avail + 0.5) continue
    row.classList.add('m-stacked')
    row.style.flexDirection = 'column'
    row.style.alignItems = 'flex-start'
    for (const k of kids) {
      if (!k.style.flex) continue
      k.dataset.fsFlex = k.style.flex
      k.dataset.fsAlign = k.style.alignSelf
      k.style.flex = '0 0 auto'; k.style.alignSelf = 'stretch'
    }
  }
}

/** Undoes `applyFitStack`, so the rows can be decided again. */
function resetFitStack(root) {
  for (const row of root.querySelectorAll('.m-row.m-fit-stack.m-stacked')) {
    row.classList.remove('m-stacked')
    row.style.flexDirection = ''
    row.style.alignItems = ''
    for (const k of row.children) {
      if (k.dataset.fsFlex === undefined) continue
      k.style.flex = k.dataset.fsFlex
      k.style.alignSelf = k.dataset.fsAlign || ''
      delete k.dataset.fsFlex
      delete k.dataset.fsAlign
    }
  }
}

/** A row measured before its images (icons) loaded is decided on their placeholder widths: once
 *  the last one inside a fit-stack row loads (or fails), every row is decided again. Without this
 *  the result depended on the image cache (a cold render kept a row side by side that overflows). */
function refitWhenImagesLoad(root) {
  const pending = [...root.querySelectorAll('.m-row.m-fit-stack img')].filter((i) => !i.complete)
  if (!pending.length) return
  let left = pending.length
  const done = () => {
    if (--left > 0 || !root.isConnected) return
    resetFitStack(root)
    applyFitStack(root)
  }
  for (const i of pending) {
    i.addEventListener('load', done, { once: true })
    i.addEventListener('error', done, { once: true })
  }
}

function wantsWidth(n) {
  if (!n || typeof n !== 'object' || n.w !== undefined || n.fill === false) return false
  if (n.fill === true || (typeof n.flex === 'number' && n.flex > 0)) return true
  const kids = Array.isArray(n.c) ? n.c : []
  if (n.t === 'row') return kids.some((c) => hasFlex(c) || wantsWidth(c))
  if (n.t === 'stack') return kids.some(wantsWidth)
  return false
}

/** A screen-level node (body/foot): Android's MatchNodes gives each one the full width. */
function markTop(e) {
  if (e && e.nodeType === 1) e.classList.add('m-top')
  return e
}

function hasFlex(child) {
  return child && typeof child === 'object' && typeof child.flex === 'number' && child.flex > 0
}

let menuListenerBound = false
function ensureMenuCloseListener() {
  if (menuListenerBound) return
  menuListenerBound = true
  document.addEventListener('click', (ev) => {
    for (const open of document.querySelectorAll('.m-menu-wrap.open')) {
      if (!open.contains(ev.target)) open.classList.remove('open')
    }
  })
}

const animPrevRects = new WeakMap()
// A batch reuses the host. Restore its own background before drawing the next screen.
const hostBackgrounds = new WeakMap()
export function resetMatchScreenAnim(container) {
  animPrevRects.delete(container)
  resetCanvasAnim(container)
}

// Keep the drag alive when onSelect replaces the rendered screen.
const chartDrags = new WeakMap()

function attachLineSelection(container, host, n, count) {
  const key = n.id || n.sa
  const guide = el('div', 'm-chart-guide')
  guide.style.cssText = 'display:none;position:absolute;top:10px;bottom:10px;border-left:1px dashed currentColor;opacity:.35;pointer-events:none'
  host.style.position = 'relative'
  host.style.touchAction = 'pan-y'
  host.style.cursor = 'crosshair'
  host.append(guide)
  const show = (index) => {
    guide.style.display = index == null ? 'none' : 'block'
    guide.style.left = (100 * (index || 0) / Math.max(count - 1, 1)) + '%'
  }
  const active = chartDrags.get(container)
  if (active?.key === key) {
    Object.assign(active, { host, show, count, select: n._onSelect })
    show(active.index)
  }
  host.addEventListener('pointerdown', (down) => {
    if (down.button || down.isPrimary === false || chartDrags.has(container)) return
    const drag = { key, host, count, show, select: n._onSelect }
    chartDrags.set(container, drag)
    const end = (e) => {
      if (e.pointerId != null && e.pointerId !== down.pointerId) return
      drag.show(null)
      chartDrags.delete(container)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
    }
    const move = (e) => {
      if (e.pointerId !== down.pointerId) return
      const { left, width } = drag.host.getBoundingClientRect()
      if (!width) return end(e)
      const t = Math.max(0, Math.min(1, (e.clientX - left) / width))
      const index = Math.round(t * (drag.count - 1))
      if (index === drag.index) return
      drag.index = index
      drag.show(index)
      drag.select(index)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    move(down)
  })
}

function renderChartSvg(n, container) {
  const kind = n.kind || 'bar'
  if (kind === 'bar') {
    const track = addTone(el('div', 'm-bar'), n.tone)
    track.style.height = (n.h || 6) + 'px'
    if (n.bg) track.style.background = n.bg
    const fill = el('div', 'm-bar-fill')
    fill.style.width = Math.max(0, Math.min(1, n.v ?? 0)) * 100 + '%'
    if (n.color) fill.style.background = n.color
    track.append(fill)
    return track
  }

  if (kind === 'ring') {
    const sz = n.sz || 88
    const bw = n.bw || 8
    const pct = Math.max(0, Math.min(1, n.v ?? 0))
    const sweep = Math.max(0.1, Math.min(1, n.swp ?? 1))
    const r = (sz - bw) / 2
    const circ = 2 * Math.PI * r
    const rot = sweep < 0.99 ? (90 + (1 - sweep) * 180) : -90
    const wrap = addTone(el('div', 'm-ring'), n.tone)
    wrap.style.cssText = `position:relative;width:${sz}px;height:${sz}px;display:grid;place-items:center;flex:0 0 auto`
    const accent = n.color || 'var(--m-accent, var(--m-green))'
    const track = n.bg || 'var(--m-line)'
    wrap.innerHTML = `<svg width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}" style="position:absolute;inset:0;transform:rotate(${rot}deg)">
      <circle cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${bw}" stroke-linecap="round"
        stroke-dasharray="${circ * sweep} ${circ}"/>
      <circle cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="${accent}" stroke-width="${bw}" stroke-linecap="round"
        stroke-dasharray="${circ * sweep * pct} ${circ}"/>
    </svg>`
    return wrap
  }

  if (kind === 'pie' || kind === 'donut') {
    const pts = n.pts || []
    const total = pts.reduce((a, b) => a + Math.max(0, Number(b) || 0), 0) || 1
    const palette = [n.color || '#9FE870', '#0A84FF', '#FF9F0A', '#BF5AF2', '#FF375F', '#64D2FF']
    const sz = n.sz || n.h || 150
    const r = sz * 0.42
    const cx = sz / 2
    const cy = sz / 2
    let start = -Math.PI / 2
    let paths = ''
    pts.forEach((raw, idx) => {
      const val = Math.max(0, Number(raw) || 0)
      const angle = (val / total) * Math.PI * 2
      const end = start + angle
      const x1 = cx + r * Math.cos(start)
      const y1 = cy + r * Math.sin(start)
      const x2 = cx + r * Math.cos(end)
      const y2 = cy + r * Math.sin(end)
      const large = angle > Math.PI ? 1 : 0
      const col = palette[idx % palette.length]
      if (kind === 'donut') {
        const ir = r * 0.58
        const ix1 = cx + ir * Math.cos(end)
        const iy1 = cy + ir * Math.sin(end)
        const ix2 = cx + ir * Math.cos(start)
        const iy2 = cy + ir * Math.sin(start)
        paths += `<path d="M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${ir} ${ir} 0 ${large} 0 ${ix2} ${iy2} Z" fill="${col}"/>`
      } else {
        paths += `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${col}"/>`
      }
      start = end
    })
    const wrap = el('div', 'm-chart')
    wrap.style.cssText = `width:100%;display:flex;justify-content:center;align-items:center;height:${sz}px`
    wrap.innerHTML = `<svg width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}">${paths}</svg>`
    return wrap
  }

  if (kind === 'bars') {
    const pts = (Array.isArray(n.ser) && n.ser.length ? n.ser[0].points : n.pts) || []
    const h = n.h || 140
    const accent = n.color || '#9FE870'
    const maxV = Math.max(...pts.map((v) => Number(v) || 0), 1e-6)
    const wrap = el('div', 'm-chart')
    wrap.style.cssText = `width:100%;height:${h}px;display:flex;align-items:flex-end;gap:6px;padding:6px 0`
    pts.forEach((raw, idx) => {
      const col = el('div', '')
      const pct = Math.max(4, Math.round((Math.max(0, Number(raw) || 0) / maxV) * 100))
      col.style.cssText = `flex:1;height:${pct}%;background:${accent};border-radius:5px 5px 2px 2px;cursor:${n.sa ? 'pointer' : 'default'}`
      if (n.sa) col.onclick = () => n._onSelect?.(idx)
      wrap.append(col)
    })
    return wrap
  }

  // line / area chart (supports multi-series `ser`)
  const pts = (Array.isArray(n.ser) && n.ser.length ? n.ser[0].points : n.pts) || []
  const h = n.h || 150
  const yLabels = n.yl || []
  const xLabels = n.xl || []
  const accent = n.color || '#9FE870'
  const gridColor = n.bg || 'rgba(255,255,255,0.12)'
  const bw = n.bw || 2
  const gridCount = n.grid ?? 3

  const wrap = el('div', 'm-chart-line')
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;width:100%'

  const top = el('div', '')
  top.style.cssText = 'display:flex;align-items:stretch;gap:8px;width:100%'

  const vw = 300
  const vh = h
  const padT = 10
  const padB = 10
  const padR = 6
  const plotW = vw
  const plotH = Math.max(0, vh - padT - padB)
  let minV = pts.length ? Math.min(...pts) : 0
  let maxV = pts.length ? Math.max(...pts) : 1
  if (Array.isArray(n.dom) && n.dom.length >= 2) {
    minV = Number(n.dom[0])
    maxV = Number(n.dom[1])
  } else if (n.dom === 'p') {
    const rawSpan = Math.max(maxV - minV, 1e-6)
    minV -= rawSpan * 0.1
    maxV += rawSpan * 0.1
  }
  const span = Math.max(maxV - minV, 1e-6)

  const coords = pts.map((raw, i) => {
    const val = Math.max(minV, Math.min(maxV, raw))
    const x = pts.length > 1 ? (plotW * i) / (pts.length - 1) : 0
    const y = padT + plotH * (1 - (val - minV) / span)
    return [x, y]
  })
  const dLine = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const dArea = coords.length
    ? `${dLine} L${coords[coords.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`
    : ''

  let gridSvg = ''
  if (n.ax !== 'none') {
    for (let i = 0; i < gridCount; i++) {
      const y = padT + (plotH * i) / Math.max(gridCount - 1, 1)
      gridSvg += `<line x1="0" y1="${y.toFixed(1)}" x2="${plotW}" y2="${y.toFixed(1)}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="3 4"/>`
    }
    // Vertical end rule like Wise chart
    gridSvg += `<line x1="${plotW}" y1="${padT}" x2="${plotW}" y2="${padT + plotH}" stroke="${gridColor}" stroke-width="1"/>`
  }

  // Chart layers (seg / bnd / scl): bands behind, stretches over the line; the scrub callout is a title.
  const cssCol = (c) => (!c ? accent : /^(#|rgb)/.test(c) ? c : `var(--m-${c}, ${c})`)
  const yOf = (v) => padT + plotH * (1 - (Math.max(minV, Math.min(maxV, v)) - minV) / span)
  let bandSvg = ''
  for (const b of Array.isArray(n.bnd) ? n.bnd : []) {
    const y0 = yOf(Math.max(b.f, b.t)), y1 = yOf(Math.min(b.f, b.t))
    bandSvg += `<rect x="0" y="${y0.toFixed(1)}" width="${plotW}" height="${Math.max(0, y1 - y0).toFixed(1)}" fill="${cssCol(b.c)}" fill-opacity="${/^#[0-9a-f]{8}$/i.test(b.c || '') ? 1 : 0.12}"/>`
  }
  let segSvg = ''
  for (const sg of Array.isArray(n.seg) ? n.seg : []) {
    const lo = Math.max(0, sg.f), hi = Math.min(coords.length - 1, sg.t)
    if (hi <= lo) continue
    const part = coords.slice(lo, hi + 1)
    const d = part.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
    if (kind === 'area' || n.area) {
      segSvg += `<path d="${d} L${part[part.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${part[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z" fill="${cssCol(sg.c)}"/>`
    }
    segSvg += `<path d="${d}" fill="none" stroke="${cssCol(sg.c)}" stroke-width="${bw}" stroke-linecap="round"${sg.d ? ' stroke-dasharray="4 4"' : ''} vector-effect="non-scaling-stroke"/>`
  }

  let dotSvg = ''
  if (n.dot && coords.length) {
    const [lx, ly] = coords[coords.length - 1]
    dotSvg = `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="13" fill="${accent}" opacity="0.16"/>
      <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.2" fill="${accent}"/>`
  }

  const svgHost = el('div', '')
  const gid = `mcg${(++chartRenderSerial).toString(36)}`
  svgHost.style.cssText = `flex:1;min-width:0;margin-right:${padR}px;height:${h}px`
  svgHost.innerHTML = `<svg viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible">
    ${(kind === 'area' || n.area) && dArea ? `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${accent}" stop-opacity="0.25"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></linearGradient></defs>` : ''}
    ${gridSvg}
    ${bandSvg}
    ${(kind === 'area' || n.area) && dArea && !segSvg ? `<path d="${dArea}" fill="url(#${gid})"/>` : ''}
    ${dLine ? `<path d="${dLine}" fill="none" stroke="${accent}" stroke-width="${bw}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}
    ${segSvg}
    ${dotSvg}
  </svg>`
  if (Array.isArray(n.scl) && n.scl.length) svgHost.title = n.scl[n.scl.length - 1]
  if (n.sa && pts.length && !n.off) attachLineSelection(container, svgHost, n, pts.length)
  top.append(svgHost)

  if (yLabels.length && n.ax !== 'none') {
    const yCol = el('div', '')
    yCol.style.cssText = `display:flex;flex-direction:column;justify-content:space-between;height:${h}px;font-size:12px;color:var(--m-dim);font-variant-numeric:tabular-nums;text-align:right;flex:0 0 auto`
    for (const lbl of yLabels) yCol.append(el('span', '', lbl))
    top.append(yCol)
  }
  wrap.append(top)

  if (xLabels.length && n.ax !== 'none') {
    const xRow = el('div', '')
    xRow.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;color:var(--m-dim);padding-right:34px'
    for (const lbl of xLabels) xRow.append(el('span', '', lbl))
    wrap.append(xRow)
  }
  return wrap
}


let vecRenderSerial = 0
let chartRenderSerial = 0
const VEC_D_RE = /^[MLCZ0-9 .,eE+-]*$/
const VEC_COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/
const finiteNum = (x) => Number.isFinite(Number(x))

function vecPaint(paint, gradients, defs, uid, current) {
  if (paint === undefined || paint === null) return null
  if (paint === 'c') return current
  if (typeof paint === 'string' && VEC_COLOR_RE.test(paint)) return paint
  if (Number.isInteger(paint) && paint >= 0 && paint < gradients.length) {
    const g = gradients[paint]
    if (!g || (g.k !== 'l' && g.k !== 'r') || !Array.isArray(g.st) || !g.st.length || g.st.length > 32) return null
    const id = `${uid}g${paint}`
    const ge = document.createElementNS('http://www.w3.org/2000/svg', g.k === 'l' ? 'linearGradient' : 'radialGradient')
    ge.setAttribute('id', id)
    ge.setAttribute('gradientUnits', 'userSpaceOnUse')
    const attrs = g.k === 'l' ? ['x1', 'y1', 'x2', 'y2'] : ['cx', 'cy', 'r', 'fx', 'fy']
    for (const a of attrs) if (g[a] !== undefined) {
      if (!finiteNum(g[a])) return null
      ge.setAttribute(a, String(Number(g[a])))
    }
    if (g.m && Array.isArray(g.m) && g.m.length === 6 && g.m.every(finiteNum)) ge.setAttribute('gradientTransform', `matrix(${g.m.map(Number).join(' ')})`)
    for (const stop of g.st) {
      if (!Array.isArray(stop) || stop.length !== 2 || !finiteNum(stop[0]) || typeof stop[1] !== 'string' || !VEC_COLOR_RE.test(stop[1])) return null
      const se = document.createElementNS('http://www.w3.org/2000/svg', 'stop')
      se.setAttribute('offset', String(Math.max(0, Math.min(1, Number(stop[0])))))
      se.setAttribute('stop-color', stop[1])
      ge.appendChild(se)
    }
    defs.appendChild(ge)
    return `url(#${id})`
  }
  return null
}

function renderVectorImage(n, vector, ctx) {
  if (!vector || !Array.isArray(vector.vb) || vector.vb.length !== 4 || !vector.vb.every(finiteNum) || !Array.isArray(vector.p) || vector.p.length > 2000) return null
  if (vector.g && (!Array.isArray(vector.g) || vector.g.length > 64)) return null
  let chars = 0
  let coords = 0
  for (const p of vector.p) {
    if (!p || typeof p.d !== 'string' || !VEC_D_RE.test(p.d)) return null
    chars += p.d.length
    coords += (p.d.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || []).length / 2
  }
  if (chars > 400000 || coords > 40000) return null

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const vb = vector.vb.map(Number)
  if (!(vb[2] > 0) || !(vb[3] > 0)) return null
  svg.setAttribute('viewBox', vb.join(' '))
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  if (n.fill) {
    svg.setAttribute('width', '100%')
    svg.style.display = 'block'
    svg.style.width = '100%'
    svg.style.height = 'auto'
  } else {
    svg.setAttribute('width', String(Number(n.w ?? n.sz ?? vb[2])))
    svg.setAttribute('height', String(Number(n.h ?? n.sz ?? vb[3])))
  }
  svg.setAttribute('fill', 'none')
  const uid = `mv${(++vecRenderSerial).toString(36)}`
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
  const gradients = vector.g || []
  const current = 'currentColor'
  for (const p of vector.p) {
    const pe = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    pe.setAttribute('d', p.d)
    const fill = vecPaint(p.f, gradients, defs, uid, current)
    const stroke = vecPaint(p.s, gradients, defs, uid, current)
    pe.setAttribute('fill', fill || 'none')
    if (p.fr === 'e') pe.setAttribute('fill-rule', 'evenodd')
    if (stroke) {
      pe.setAttribute('stroke', stroke)
      if (finiteNum(p.sw)) pe.setAttribute('stroke-width', String(Number(p.sw)))
      if (p.lc === 'r') pe.setAttribute('stroke-linecap', 'round')
      else if (p.lc === 's') pe.setAttribute('stroke-linecap', 'square')
      if (p.lj === 'r') pe.setAttribute('stroke-linejoin', 'round')
      else if (p.lj === 'b') pe.setAttribute('stroke-linejoin', 'bevel')
      if (finiteNum(p.ml)) pe.setAttribute('stroke-miterlimit', String(Number(p.ml)))
      if (Array.isArray(p.da) && p.da.length && p.da.every(finiteNum)) pe.setAttribute('stroke-dasharray', p.da.map(Number).join(' '))
    }
    if (finiteNum(p.o) && Number(p.o) < 1) pe.setAttribute('opacity', String(Math.max(0, Math.min(1, Number(p.o)))))
    svg.appendChild(pe)
  }
  if (defs.childNodes.length) svg.insertBefore(defs, svg.firstChild)

  const wrap = el('div', 'm-vector')
  wrap.style.cssText = n.fill
    ? `display:block;width:100%;color:${n.color || '#fff'};line-height:0`
    : `display:inline-block;width:${Number(n.w ?? n.sz ?? vb[2])}px;height:${Number(n.h ?? n.sz ?? vb[3])}px;color:${n.color || '#fff'};flex:0 0 auto;line-height:0`
  if (n.r !== undefined) { wrap.style.borderRadius = n.r >= 999 ? '9999px' : n.r + 'px'; wrap.style.overflow = 'hidden' }
  if (n.rot) wrap.style.transform = `rotate(${Number(n.rot) || 0}deg)`
  if (n.blur) wrap.style.filter = `blur(${Number(n.blur) || 0}px)`
  if (n.a) { wrap.style.cursor = 'pointer'; wrap.onclick = () => ctx.onTap(n.a, n.x || '') }
  wrap.appendChild(svg)
  return wrap
}

export function renderMatchScreen(
  screen,
  {
    catalog,
    locale = 'en',
    onTap,
    container,
    footContainer,
    platform = 'ios',
    big = false,
    slotMode = 'rich',
    inlineFoot = false,
    hidePeekDivider = false,
  },
) {
  ensureMenuCloseListener()
  const fmt = createFormatter(catalog, locale)
  const measures = []
  const isAndroid = platform === 'android'
  const scaleText = big
  const host = container.closest('.match-root') || container
  const screenTint = iosTint(screen.tint)
  host.toggleAttribute('data-large-text', scaleText)
  function setType(e, style, explicitSize) {
    if (!scaleText) {
      if (explicitSize != null) e.style.fontSize = explicitSize + 'px'
      return
    }
    const { size, line } = largeTextMetrics(platform, style, explicitSize)
    e.style.fontSize = size + 'px'
    e.style.lineHeight = line + 'px'
  }
  const controlLabel = (style, text, extra = '') => {
    const label = el('div', `m-text m-t-${style} ${extra}`, text)
    setType(label, style)
    return label
  }
  const ctx = { ...fmt, onTap: onTap || (() => {}), measures, platform, slotMode, big }
  gestureTurn(container)

  // `on:<tone>`: the ink on a solid fill of that tone (a solid badge's words), white on the web.
  const cssColor = (c) => (c.startsWith('on:') ? 'var(--m-on-fill, #fff)' : c)
  const styleTextEl = (e, t, fallbackTone) => {
    addTone(e, t.tone || fallbackTone, !!(t.tone || fallbackTone))
    // Native text never takes a parent's tone: a badge without its own is green.
    if (t.s === 'badge' && !(t.tone || fallbackTone)) e.style.setProperty('--m-tone', 'initial')
    if (t.color) e.style.color = cssColor(t.color)
    // An unstyled rich-text span inherits its parent's already scaled metrics.
    if (t.s || t.sz != null || e.tagName !== 'SPAN') setType(e, t.s, t.sz)
    if (t.wt && WEIGHT_MAP[t.wt]) e.style.fontWeight = String(WEIGHT_MAP[t.wt])
    if (t.mono) e.style.fontVariantNumeric = 'tabular-nums'
    if (t.ff) {
      const families = {
        serif: '"New York", "Iowan Old Style", Charter, Georgia, serif',
        rounded: '"SF Pro Rounded", ui-rounded, "Nunito", system-ui, sans-serif',
        mono: '"SF Mono", ui-monospace, Menlo, monospace',
        sans: 'system-ui, sans-serif',
      }
      e.style.fontFamily = families[t.ff] || `"${t.ff}", system-ui, sans-serif`
    }
    if (t.it) e.style.fontStyle = 'italic'
    if (t.tk !== undefined) e.style.letterSpacing = t.tk + 'px'
    if (t.ld !== undefined) {
      if (scaleText) {
        const { size, line } = largeTextMetrics(platform, t.s, t.sz)
        e.style.lineHeight = line + Math.max(0, t.ld - 1) * size + 'px'
      } else e.style.lineHeight = String(t.ld)
    }
    if (t.cs === 'upper') e.style.textTransform = 'uppercase'
    if (t.cs === 'lower') e.style.textTransform = 'lowercase'
    const deco = []
    if (t.ul) deco.push('underline')
    if (t.st) deco.push('line-through')
    if (deco.length) e.style.textDecoration = deco.join(' ')
    if (t.bg) {
      e.style.background = t.bg
      e.style.borderRadius = (t.r ?? 3) + 'px'
      e.style.boxDecorationBreak = 'clone'
      e.style.webkitBoxDecorationBreak = 'clone'
      e.style.padding = '0 .15em'
    }
  }

  const wireNodes = new WeakMap()
  const renderNode = (n) => {
    const out = renderNodeInner(n)
    if (out && out.nodeType === 1 && n && typeof n === 'object') {
      if (n.id) out.dataset.matchId = n.id
      if (n.se) out.dataset.scrollFx = n.se
      wireNodes.set(out, n)
      out.dataset.matchType = n.t || ''
      if (n.w !== undefined) out.dataset.matchW = String(n.w)
      if (n.h !== undefined) out.dataset.matchH = String(n.h)
      if (n.ly) out.dataset.matchLayer = n.ly
      if (n.src) out.dataset.matchSrc = n.src
      if (n.ar !== undefined) {
        out.style.aspectRatio = String(n.ar)
        if (n.w === undefined && n.h === undefined) out.style.width = '100%'
      }
      if (n.mw !== undefined) {
        if (n.w === undefined) out.style.width = 'fit-content'
        out.style.maxWidth = n.mw + 'px'
        out.style.minWidth = '0'
      }
      if (n.bb !== undefined) {
        out.style.backdropFilter = `blur(${n.bb}px) saturate(160%)`
        out.style.webkitBackdropFilter = `blur(${n.bb}px) saturate(160%)`
      }
      if (!['stack', 'row', 'button', 'chart'].includes(n.t)) {
        if (n.sf || n.bg || n.bd || n.r !== undefined || n.pad !== undefined || n.px !== undefined || n.py !== undefined || n.sh || n.bl) {
          applyContainerStyle(out, n)
        } else {
          const parts = []
          if (n.ox || n.oy) parts.push(`translate(${n.ox || 0}px, ${n.oy || 0}px)`)
          if (n.rt !== undefined) parts.push(`rotate(${n.rt}deg)`)
          if (n.sc !== undefined) parts.push(`scale(${n.sc})`)
          if (parts.length) out.style.transform = parts.join(' ')
          if (n.op !== undefined) out.style.opacity = String(n.op)
          if (n.clip) out.style.overflow = 'hidden'
          if (n.z !== undefined) { out.style.position = out.style.position || 'relative'; out.style.zIndex = String(n.z) }
        }
        if (n.hid) out.style.visibility = 'hidden'
        if (n.off) { out.style.opacity = '0.45'; out.style.pointerEvents = 'none' }
      }
      if (n.al) out.setAttribute('aria-label', n.al)
      if (n.ah) out.setAttribute('aria-description', n.ah)
      if (n.ahd) out.setAttribute('role', 'heading')
      if (n.ahl) out.setAttribute('aria-hidden', 'true')
      if (n.red) {
        out.style.filter = 'blur(4px)'
        out.style.opacity = '0.45'
        out.style.userSelect = 'none'
      }
      if (n.ev) {
        if (n.ev.dt) out.addEventListener('dblclick', (ev) => { ev.stopPropagation(); ctx.onTap(n.ev.dt, '') })
        if (n.ev.lp) out.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); ctx.onTap(n.ev.lp, '') })
        if (n.ev.ap) measures.push(() => ctx.onTap(n.ev.ap, ''))
      }
      if (n.gs || n.ev?.dg) attachGestures(out, n, container, ctx.onTap)
      if (Array.isArray(n.cm) && n.cm.length) {
        out.addEventListener('contextmenu', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          const first = n.cm.find((it) => it && it.a)
          if (first) ctx.onTap(first.a, first.x || '')
        })
      }
      if (hasFlex(n)) { out.style.flex = `${n.flex} 1 0%`; out.style.minWidth = '0' }
    }
    return out
  }

  const layerGridAlign = (align) => {
    const map = {
      'top-start': ['start', 'start'], top: ['start', 'center'], 'top-end': ['start', 'end'],
      leading: ['center', 'start'], center: ['center', 'center'], trailing: ['center', 'end'],
      'bottom-start': ['end', 'start'], bottom: ['end', 'center'], 'bottom-end': ['end', 'end'],
    }
    return map[align] || ['stretch', 'stretch']
  }

  const appendChildrenWithLayers = (host, parent, kids, eachNormal) => {
    const normal = []
    const behind = []
    const front = []
    for (const child of kids) {
      if (child && typeof child === 'object' && child.ly === 'b') behind.push(child)
      else if (child && typeof child === 'object' && child.ly === 'f') front.push(child)
      else normal.push(child)
    }
    if (!behind.length && !front.length) {
      normal.forEach((child, idx) => eachNormal(child, idx))
      return
    }
    host.style.position = host.style.position || 'relative'
    host.style.isolation = 'isolate'
    const addLayer = (child, z) => {
      const wrap = el('div', 'm-layer')
      const [ai, ji] = layerGridAlign(parent.align)
      wrap.style.cssText = `position:absolute;inset:0;display:grid;align-items:${ai};justify-items:${ji};z-index:${z};pointer-events:none`
      const k = renderNode(child)
      if (k.nodeType === 1) {
        k.style.pointerEvents = 'auto'
        if (child.fill || child.t === 'image') k.style.width = '100%'
      }
      wrap.append(k)
      host.append(wrap)
    }
    for (const child of behind) addLayer(child, 0)
    normal.forEach((child, idx) => {
      const before = host.childNodes.length
      eachNormal(child, idx)
      const added = host.childNodes[before]
      if (added && added.nodeType === 1) {
        added.style.position = added.style.position || 'relative'
        added.style.zIndex = added.style.zIndex || '1'
      }
    })
    for (const child of front) addLayer(child, 2)
  }

  const renderNodeInner = (n) => {
    if (!n || typeof n !== 'object') return document.createTextNode('')
    switch (n.t) {
      case 'stack': {
        const kids = n.c || []
        // Spacer: empty stack with fill/flex and no surface/bg/dimensions
        if (!kids.length && !n.sf && !n.bg && n.w === undefined && n.h === undefined && n.ar === undefined) {
          const sp = el('div', 'm-spacer')
          sp.style.flex = `${n.flex || 1} 1 0px`
          return sp
        }
        // Hairline divider
        if (n.sf === 'line') {
          const d = el('div', n.w === 1 ? 'm-vdivider' : 'm-divider')
          if (n.w !== undefined) d.style.width = n.w + 'px'
          if (n.h !== undefined) d.style.height = n.h + 'px'
          return d
        }
        const isZ = n.dir === 'z'
        const isCard = !!n.sf
        const e = addTone(el('div', isZ ? 'm-box' : (isCard ? 'm-card' : 'm-col')), n.tone)
        if (isZ) {
          e.style.display = 'grid'
          const al = n.align || 'center'
          const map = {
            'top-start': ['start', 'start'], top: ['start', 'center'], 'top-end': ['start', 'end'],
            leading: ['center', 'start'], center: ['center', 'center'], trailing: ['center', 'end'],
            'bottom-start': ['end', 'start'], bottom: ['end', 'center'], 'bottom-end': ['end', 'end'],
          }
          const [ai, ji] = map[al] || ['center', 'center']
          e.style.alignItems = ai
          e.style.justifyItems = ji
        } else {
          e.style.display = 'flex'
          e.style.flexDirection = 'column'
          if (n.gap !== undefined) e.style.gap = Math.max(0, n.gap) + 'px'
          // MUStackContent places the measured column inside the explicit frame.
          if (!isAndroid && n.h != null) {
            const edge = (n.align || '').split('-')[0]
            e.style.justifyContent = edge === 'top' ? 'flex-start' : edge === 'bottom' ? 'flex-end' : 'safe center'
          }
          if (n.align === 'center') e.style.alignItems = 'center'
          else if (n.align === 'trailing' || n.align === 'end') e.style.alignItems = 'flex-end'
        }
        applyContainerStyle(e, n)
        if (n.a) {
          e.style.cursor = 'pointer'
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        appendChildrenWithLayers(e, n, kids, (child, idx) => {
          const k = renderNode(child)
          if (!isZ && n.gap < 0 && idx > 0 && k.nodeType === 1) {
            k.style.marginTop = n.gap + 'px'
            k.style.position ||= 'relative'
          }
          if (isZ && k.nodeType === 1 && !k.classList.contains('m-layer')) {
            k.style.gridArea = '1 / 1'
            // A layer with flexible content takes the box's whole width (SwiftUI/Compose expand it).
            if (wantsWidth(child)) {
              k.style.justifySelf = 'stretch'
              k.style.minWidth = '0'
            }
          }
          e.append(k)
        })
        return e
      }

      case 'row': {
        const kids = n.c || []
        const e = addTone(el('div', 'm-row' + (n.fit === 'wrap' ? ' m-wrap' : n.fit === 'stack' ? ' m-fit-stack' : '')), n.tone)
        e.style.display = 'flex'
        e.style.flexDirection = 'row'
        const gap = n.gap ?? 0
        if (gap >= 0) e.style.gap = gap + 'px'
        const vaMap = { top: 'flex-start', center: 'center', bottom: 'flex-end', baseline: 'baseline', stretch: 'stretch' }
        e.style.alignItems = vaMap[n.va] || 'center'
        const jMap = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between', around: 'space-around' }
        if (n.justify && jMap[n.justify]) e.style.justifyContent = jMap[n.justify]
        applyContainerStyle(e, n)
        if (n.a) {
          e.style.cursor = 'pointer'
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        appendChildrenWithLayers(e, n, kids, (child, idx) => {
          const k = renderNode(child)
          if (gap < 0 && idx > 0 && k.nodeType === 1) k.style.marginLeft = gap + 'px'
          e.append(k)
        })
        return e
      }

      case 'text': {
        const styleName = n.s || 'body'
        const e = el('div', `m-text m-t-${styleName}`)
        styleTextEl(e, n, n.tone)
        if (n.align === 'center') { e.style.textAlign = 'center'; e.style.width = '100%' }
        else if (n.align === 'trailing') { e.style.textAlign = 'right'; e.style.width = '100%' }
        if (n.mq) {
          // A still frame of the scroll: the native lanes animate it, the gallery shows its start.
          e.style.whiteSpace = 'nowrap'
          e.style.overflow = 'hidden'
          e.style.textOverflow = 'clip'
          e.style.minWidth = '0'
        } else if (n.ml) {
          e.style.display = '-webkit-box'
          e.style.webkitLineClamp = String(n.ml)
          e.style.webkitBoxOrient = 'vertical'
          e.style.overflow = 'hidden'
        }
        if (Array.isArray(n.spans) && n.spans.length) {
          for (const sp of n.spans) {
            const sEl = el('span', sp.s ? `m-t-${sp.s}` : '', fmt.textOf(sp))
            styleTextEl(sEl, sp, n.tone)
            if (sp.a) {
              sEl.style.cursor = 'pointer'
              sEl.setAttribute('role', 'link')
              sEl.onclick = (ev) => { ev.stopPropagation(); ctx.onTap(sp.a, '') }
            }
            e.append(sEl)
          }
        } else {
          e.textContent = fmt.textOf(n)
        }
        return e
      }

      case 'button': {
        if (Array.isArray(n.items) && n.items.length) {
          const wrap = el('div', 'm-menu-wrap')
          const circle = n.ms === 'circle'
          const trig = el('button', circle ? 'm-btn m-btn-icon m-glass'
            : 'm-menu-trigger' + (n.ms ? ` m-menu-${n.ms}` : '') + (n.compact ? ' m-menu-compact' : ''))
          addTone(trig, n.tone)
          trig.type = 'button'
          if (circle) {
            trig.style.cssText = 'width:50px;height:50px;min-height:50px;border-radius:9999px'
            trig.append(createIcon(n.i || 'more', { size: 18, weight: 'semibold' }))
            if (n.label) trig.setAttribute('aria-label', fmt.textOf(n.label))
          } else {
            if (n.i) trig.append(createIcon(n.i, { size: 16, weight: 'semibold' }))
            if (!n.compact && n.label) trig.append(el('span', '', fmt.textOf(n.label)))
            // Android menus carry a trailing chevron (MatchMenu.kt); iOS menus don't.
            if (isAndroid && !n.compact) trig.append(createIcon('chevron-down', { size: 16, weight: 'semibold' }))
          }
          const pop = el('div', 'm-menu-pop')
          for (const item of n.items) {
            if (item.s === 'divider' || (!item.label && !item.i)) {
              pop.append(el('div', 'm-menu-separator'))
              continue
            }
            const mi = el('button', 'm-menu-item', item.label ? fmt.textOf(item.label) : '')
            mi.type = 'button'
            if (item.i) mi.prepend(createIcon(item.i, { size: 16, weight: 'semibold' }))
            if (item.off) mi.disabled = true
            mi.onclick = (ev) => {
              ev.stopPropagation()
              wrap.classList.remove('open')
              if (!item.off && item.a) ctx.onTap(item.a, item.x || '')
            }
            pop.append(mi)
          }
          trig.onclick = (ev) => { ev.stopPropagation(); wrap.classList.toggle('open') }
          wrap.append(trig, pop)
          return wrap
        }
        const st = n.s || 'primary'
        const e = addTone(
          el('button', `m-btn m-btn-${st}` + (n.lit ? ' m-lit' : '') + (n.off ? ' m-off' : '') + (n.sf ? ` m-sf-${n.sf}` : '') +
            // A glass button is a glass surface on both natives (UIGlassEffect / raised at 72% with a hairline).
            ((st === 'glass' || st === 'glass-prominent') && !n.sf ? ' m-glass' : '')),
          n.tone,
        )
        e.type = 'button'
        if (!n.tone) e.style.setProperty('--m-tone', st === 'glass-prominent' && screen.tint ? screen.tint : 'initial')
        if (n.off) e.disabled = true
        applyContainerStyle(e, n)
        if ((n.bg || n.sf) && !n.fill && !n.flex && n.w == null) {
          e.style.width = 'auto'
          e.style.flexShrink = '0'
        }
        if (n.color) e.style.color = n.color
        if (Array.isArray(n.c) && n.c.length) {
          for (const child of n.c) e.append(renderNode(child))
        } else {
          if (n.busy) e.append(el('span', 'm-spin'))
          else if (n.i) e.append(createIcon(n.i, { size: 16, weight: 'semibold' }))
          // Icon-only buttons draw no label on iOS or Android; it is their accessibility name.
          if (n.label && st === 'icon') e.setAttribute('aria-label', fmt.textOf(n.label))
          else if (n.label) {
            setType(e, st === 'chip' || (isAndroid && st === 'round') ? 'chip' : 'button')
            const label = el('span', '', fmt.textOf(n.label))
            if (scaleText) label.className = n.h != null ? 'm-label-single' : 'm-label-wrap'
            e.append(label)
          }
          if (n.ti) e.append(createIcon(n.ti, { size: 13, weight: 'semibold' }))
        }
        e.onclick = () => { if (!n.off && n.a) ctx.onTap(n.a, n.x || '') }
        return e
      }

      case 'input': {
        if (n.kind === 'slide') {
          // Slide to confirm: drag the knob to the end; let go early and it springs back.
          const wrap = el('div', 'm-slide')
          if (n.tone) addTone(wrap, n.tone)
          if (n.off) wrap.classList.add('m-off')
          const label = el('span', 'm-slide-label', fmt.textOf(n.ph || n.label || ''))
          const knob = el('div', 'm-slide-knob')
          knob.append(el('span', 'm-slide-square'))
          wrap.append(label, knob)
          let startX = 0, x = 0, dragging = false
          const travel = () => Math.max(0, wrap.clientWidth - knob.offsetWidth - 8)
          const place = (animate) => {
            knob.style.transition = animate ? 'transform .35s cubic-bezier(.3,1.4,.6,1)' : 'none'
            knob.style.transform = `translateX(${x}px)`
            label.style.opacity = String(Math.max(0, 1 - x / (travel() * 0.6 || 1)))
          }
          knob.addEventListener('pointerdown', (ev) => {
            if (n.off) return
            dragging = true; startX = ev.clientX - x; knob.setPointerCapture(ev.pointerId)
          })
          knob.addEventListener('pointermove', (ev) => {
            if (!dragging) return
            x = Math.min(Math.max(0, ev.clientX - startX), travel()); place(false)
          })
          const end = () => {
            if (!dragging) return
            dragging = false
            if (x >= travel() * 0.92 && n.a) { x = travel(); place(false); ctx.onTap(n.a, n.v || '1') }
            x = 0; place(true)
          }
          knob.addEventListener('pointerup', end)
          knob.addEventListener('pointercancel', end)
          return wrap
        }
        if (n.kind === 'slider') {
          const inp = el('input', 'm-slider')
          inp.type = 'range'
          inp.min = String(n.min ?? 0)
          inp.max = String(n.max ?? 100)
          inp.step = String(n.step ?? 1)
          inp.value = String(n.v ?? n.min ?? 0)
          if (n.off) inp.disabled = true
          if (!isAndroid) {
            inp.style.setProperty('--m-control-tint', iosTint(n.color || n.tone || n.tnt, screenTint))
            const updateTrack = () => {
              const span = Number(inp.max) - Number(inp.min)
              const fraction = span > 0 ? (inp.valueAsNumber - Number(inp.min)) / span : 0
              inp.style.setProperty('--m-progress', (fraction * 100) + '%')
            }
            inp.oninput = updateTrack
            updateTrack()
          }
          inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
          return inp
        }
        if (n.kind === 'stepper') {
          const row = el('div', 'm-switch-row')
          const val = Number(n.v ?? n.min ?? 0)
          const min = n.min ?? 0
          const max = n.max ?? 100
          const step = n.step ?? 1
          row.append(controlLabel('body', n.label ? fmt.textOf(n.label) : String(val)))
          const ctrl = el('div', '')
          if (!isAndroid) {
            row.style.gap = '8px'
            row.style.justifyContent = 'space-between'
            ctrl.className = 'm-ios-stepper'
          } else ctrl.style.cssText = 'display:flex;align-items:center;gap:6px'
          const mkBtn = (txt, next) => {
            const b = el('button', isAndroid ? 'm-btn m-btn-chip' : '', isAndroid ? txt : '')
            if (!isAndroid) {
              b.setAttribute('aria-label', txt === '−' ? 'Decrease' : 'Increase')
              b.append(createIcon(txt === '−' ? 'minus' : 'plus', { size: 17, weight: 'medium' }))
            }
            b.type = 'button'
            if (isAndroid) b.style.cssText = 'min-width:30px;height:28px;padding:0 8px;border-radius:8px;font-weight:700'
            b.disabled = !!n.off || (txt === '−' ? val <= min : val >= max)
            b.onclick = () => n.a && ctx.onTap(n.a, String(Math.max(min, Math.min(max, next))))
            return b
          }
          ctrl.append(mkBtn('−', val - step), mkBtn('+', val + step))
          row.append(ctrl)
          return row
        }
        if (n.kind === 'pick') {
          const wrap = el('div', 'm-input-wrap')
          if (n.label) wrap.append(controlLabel('label', fmt.textOf(n.label)))
          if (n.ps === 'segmented') {
            const seg = el('div', '')
            seg.style.cssText = 'display:flex;background:rgba(120,120,128,0.22);border-radius:9px;padding:2px;gap:2px;width:100%'
            for (const it of n.items || []) {
              const active = String(it.x) === String(n.v ?? '')
              const b = el('button', '', fmt.textOf(it.label))
              b.type = 'button'
              b.style.cssText = `flex:1;border:0;border-radius:7px;padding:6px 8px;font-size:13px;font-weight:600;cursor:pointer;background:${active ? 'rgba(255,255,255,0.18)' : 'transparent'};color:inherit`
              b.onclick = () => n.a && ctx.onTap(n.a, String(it.x))
              seg.append(b)
            }
            wrap.append(seg)
          } else {
            const sel = el('select', 'm-input')
            sel.disabled = !!n.off
            for (const it of n.items || []) {
              const opt = el('option', '', fmt.textOf(it.label))
              opt.value = String(it.x)
              if (String(it.x) === String(n.v ?? '')) opt.selected = true
              sel.append(opt)
            }
            sel.onchange = () => n.a && ctx.onTap(n.a, sel.value)
            wrap.append(sel)
          }
          return wrap
        }
        if (n.kind === 'date' || n.kind === 'time' || n.kind === 'datetime') {
          const row = el('div', 'm-switch')
          if (n.label) row.append(controlLabel('body', fmt.textOf(n.label)))
          const inp = el('input', 'm-input')
          inp.type = n.kind === 'time' ? 'time' : (n.kind === 'datetime' ? 'datetime-local' : 'date')
          inp.value = String(n.v ?? '').slice(0, n.kind === 'date' ? 10 : 16)
          inp.style.width = 'auto'
          inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
          row.append(inp)
          return row
        }
        if (n.kind === 'color') {
          const row = el('div', 'm-switch')
          if (n.label) row.append(controlLabel('body', fmt.textOf(n.label)))
          const inp = el('input', '')
          inp.type = 'color'
          inp.value = /^#[0-9a-f]{6}$/i.test(String(n.v ?? '')) ? String(n.v) : '#0A84FF'
          inp.style.cssText = 'width:34px;height:28px;border:0;background:transparent;cursor:pointer'
          inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
          row.append(inp)
          return row
        }
        if (n.kind === 'photo') {
          const btn = el('button', 'm-btn m-btn-outline', n.label ? fmt.textOf(n.label) : 'Choose Photo')
          btn.type = 'button'
          btn.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;border:1px solid rgba(120,120,128,0.35);background:rgba(120,120,128,0.12);color:inherit;font-size:14px;font-weight:600;cursor:pointer'
          btn.onclick = () => n.a && ctx.onTap(n.a, 'photo://demo')
          return btn
        }
        if (n.kind === 'progress') {
          const wrap = el('div', 'm-input-wrap')
          if (n.label) wrap.append(controlLabel('label', fmt.textOf(n.label)))
          const track = el('div', 'm-bar')
          track.style.height = '6px'
          const fill = el('div', 'm-bar-fill')
          const pct = n.v !== undefined ? Math.max(0, Math.min(1, Number(n.v))) * 100 : 40
          fill.style.width = pct + '%'
          if (n.color) fill.style.background = n.color
          track.append(fill)
          wrap.append(track)
          return wrap
        }
        // A text field as the natives draw it: the label above in its own text style (6 pt gap), then
        // iOS a filled rounded box (8% ink, radius 12, 16 pt regular, 12 pt inset) and
        // Android an OutlinedTextField (hairline outline, radius 12, 56 dp tall, 16 sp regular).
        const wrap = el('div', 'm-input-group' + (n.off ? ' m-off' : ''))
        if (n.label) wrap.append(renderNode(n.label.t ? n.label : { t: 'text', s: 'label', ...n.label }))
        const multiline = n.kind === 'multiline'
        const box = el('div', 'm-input-box' + (multiline ? ' m-input-multi' : '') + (n.off ? ' m-off' : ''))
        const inp = el(multiline ? 'textarea' : 'input', 'm-input-el')
        if (!multiline) inp.type = n.kind === 'password' ? 'password' : (n.kind === 'number' ? 'number' : (n.kind === 'email' ? 'email' : (n.kind === 'url' ? 'url' : (n.kind === 'phone' ? 'tel' : (n.kind === 'search' ? 'search' : 'text')))))
        else {
          inp.rows = n.min ?? 3
          if (n.min !== undefined) box.style.minHeight = '0'
        }
        inp.value = n.v ?? ''
        if (n.ph) inp.placeholder = fmt.textOf(n.ph)
        if (n.off) inp.disabled = true
        if (n.bg) applyBgSpec(box, n.bg)
        if (n.color) inp.style.color = n.color
        if (n.r !== undefined) box.style.borderRadius = n.r + 'px'
        setType(inp, 'body', n.sz)
        if (n.live) inp.oninput = () => n.a && ctx.onTap(n.a, inp.value)
        inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
        box.append(inp)
        wrap.append(box)
        return wrap
      }

      case 'toggle': {
        // Label leading, switch trailing, as both native renderers lay a labelled toggle out.
        const row = el('div', 'm-switch-row' + (n.off ? ' m-off' : ''))
        row.append(controlLabel(n.label?.s || 'body', fmt.textOf(n.label), 'm-switch-label'))
        const btn = el('button', 'm-switch-track' + (n.on ? ' on' : ''))
        btn.type = 'button'
        btn.disabled = !!n.off
        btn.setAttribute('role', 'switch')
        btn.setAttribute('aria-checked', String(!!n.on))
        btn.setAttribute('aria-label', n.al || fmt.textOf(n.label))
        if (!isAndroid) btn.style.setProperty('--m-control-tint', iosTint(n.tnt, screenTint))
        btn.append(el('span', 'm-switch-thumb'))
        if (!n.off) btn.onclick = () => n.a && ctx.onTap(n.a, n.x || '')
        row.append(btn)
        return row
      }

      case 'image': {
        if (n.vec) {
          const out = renderVectorImage(n, screen.vecs?.[n.vec], ctx)
          if (out) return out
          return el('span', 'm-vector-empty')
        }
        if (n.url) {
          const img = el('img', 'm-img')
          img.src = n.url
          img.alt = ''
          img.style.objectFit = n.fit === 'contain' ? 'contain' : 'cover'
          const w = n.w ?? n.sz
          const h = n.h ?? n.sz
          if (n.fill) {
            img.style.width = '100%'
            img.style.display = 'block'
            if (h) img.style.height = h + 'px'
            else if (n.rat) img.style.aspectRatio = String(n.rat)
          } else {
            if (w) { img.style.width = w + 'px'; img.style.flex = '0 0 auto' }
            if (h) img.style.height = h + 'px'
            else if (n.rat) img.style.aspectRatio = String(n.rat)
          }
          if (n.r !== undefined) img.style.borderRadius = n.r >= 999 ? '9999px' : n.r + 'px'
          if (n.blur) img.style.filter = `blur(${n.blur}px)`
          if (n.a) { img.style.cursor = 'pointer'; img.onclick = () => ctx.onTap(n.a, n.x || '') }
          return img
        }
        if (n.ini !== undefined) {
          const sz = n.sz || 44
          const av = el('div', 'm-avatar', n.ini)
          av.style.cssText = `width:${sz}px;height:${sz}px;border-radius:9999px;display:grid;place-items:center;font-weight:700;font-size:${Math.round(sz * 0.38)}px;color:#fff;flex:0 0 auto;background:${AVATAR_HUES[Math.abs(n.hue || 0) % AVATAR_HUES.length]}`
          if (n.ring) av.style.boxShadow = '0 0 0 2px var(--m-bg, #000)'
          return av
        }
        const ic = createIcon(n.i || 'info', { rot: n.rot, tone: n.tone, size: n.sz ?? 18, weight: n.wt || 'semibold' })
        if (n.color) ic.style.color = cssColor(n.color)
        if (n.a) { ic.style.cursor = 'pointer'; ic.onclick = () => ctx.onTap(n.a, n.x || '') }
        return ic
      }

      case 'list': {
        const kids = n.c || []
        if (n.miw > 0) {
          const g = el('div', 'm-grid')
          g.style.display = 'grid'
          g.style.gridTemplateColumns = `repeat(auto-fill, minmax(${n.miw}px, 1fr))`
          g.style.gap = (n.gap ?? 10) + 'px'
          for (const child of kids) g.append(renderNode(child))
          return g
        }
        if (Array.isArray(n.cols) && n.cols.length) {
          const g = el('div', 'm-grid')
          g.style.display = 'grid'
          g.style.gridTemplateColumns = `repeat(${n.cols[0]}, minmax(0, 1fr))`
          g.style.gap = (n.gap ?? 10) + 'px'
          for (const child of kids) g.append(renderNode(child))
          return g
        }
        if (n.dir === 'sv') {
          const sv = el('div', 'm-list m-scroll')
          sv.style.cssText = `display:flex;flex-direction:column;gap:${n.gap ?? 10}px;overflow-y:auto;scrollbar-width:none`
          if (n.h) sv.style.height = n.h + 'px'
          for (const child of kids) sv.append(renderNode(child))
          if (n.anc === 'bottom') measures.push(() => { sv.scrollTop = sv.scrollHeight })
          return sv
        }
        if (n.dir === 'h') {
          const e = el('div', 'm-hscroll')
          const peek = Number(n.pk || 0)
          e.style.cssText = `display:flex;flex-direction:row;overflow-x:auto;width:100%;max-width:100%;gap:${n.gap ?? 8}px;scrollbar-width:none`
          if (peek) {
            e.style.paddingInline = peek + 'px'
            e.style.scrollPaddingInline = peek + 'px'
          }
          if (n.snap) e.style.scrollSnapType = 'x mandatory'
          const renderedKids = []
          for (const child of kids) {
            const k = renderNode(child)
            if (k.nodeType === 1) {
              k.style.flexShrink = '0'
              if (n.snap) k.style.scrollSnapAlign = n.snap === 's' ? 'start' : 'center'
              if (n.iw === 'p') k.style.flex = '0 0 100%'
              if (child.w === undefined && n.iw !== 'p') k.style.whiteSpace = 'nowrap'
              if (k.classList.contains('m-btn') && child.fill !== true && child.w === undefined) k.style.width = 'auto'
            }
            renderedKids.push(k)
            e.append(k)
          }
          if (n.ix !== undefined || n.ia) {
            const index = Math.max(0, Math.min(renderedKids.length - 1, Number(n.ix || 0)))
            const childStart = (k) => k.getBoundingClientRect().left - e.getBoundingClientRect().left + e.scrollLeft
            const targetScroll = (k) => {
              const start = childStart(k) - peek
              if (n.snap === 'c' || n.iw === 'p') {
                const snapWidth = e.clientWidth - 2 * peek
                return start - (snapWidth - k.offsetWidth) / 2
              }
              return start
            }
            const alignIndex = () => {
              const target = renderedKids[index]
              if (!target || target.nodeType !== 1) return
              e.scrollLeft = targetScroll(target)
            }
            measures.push(alignIndex)
            if (n.ia) {
              let scrollTimer = 0
              const settle = () => {
                let best = 0
                let bestDist = Infinity
                renderedKids.forEach((k, i) => {
                  if (!k || k.nodeType !== 1) return
                  const d = Math.abs(e.scrollLeft - targetScroll(k))
                  if (d < bestDist) { bestDist = d; best = i }
                })
                if (best !== Number(n.ix || 0)) ctx.onTap(n.ia, String(best))
              }
              e.addEventListener('scrollend', settle)
              e.addEventListener('scroll', () => {
                clearTimeout(scrollTimer)
                scrollTimer = setTimeout(settle, 120)
              }, { passive: true })
            }
          }
          return e
        }
        const e = el('div', 'm-list' + (n.s ? ' m-list-' + n.s : ''))
        e.style.display = 'flex'
        e.style.flexDirection = 'column'
        e.style.gap = (n.s === 'inset' || n.s === 'grouped' ? 14 : (n.gap ?? 10)) + 'px'
        for (const child of kids) {
          if ((n.s === 'inset' || n.s === 'grouped') && child && child.sec) {
            const sec = el('div', 'm-inset-section')
            sec.style.cssText = 'display:flex;flex-direction:column;gap:6px'
            if (child.hd) {
              const hd = el('div', 'm-text m-t-eyebrow', fmt.textOf(child.hd))
              hd.style.cssText = 'padding:0 12px;opacity:0.65;text-transform:uppercase;font-size:11px;letter-spacing:0.6px'
              sec.append(hd)
            }
            const card = el('div', '')
            card.style.cssText = `display:flex;flex-direction:column;background:rgba(120,120,128,0.14);border-radius:${n.s === 'inset' ? 14 : 0}px;overflow:hidden`
            const rows = (child.c || []).slice(1)
            rows.forEach((row, rIdx) => {
              const wrap = el('div', '')
              wrap.style.cssText = `padding:10px 14px;${rIdx > 0 ? 'border-top:1px solid rgba(120,120,128,0.18)' : ''}`
              wrap.append(renderNode(row))
              card.append(wrap)
            })
            sec.append(card)
            if (child.ft) {
              const ft = el('div', 'm-text m-t-caption', fmt.textOf(child.ft))
              ft.style.cssText = 'padding:0 12px;opacity:0.55;font-size:12px'
              sec.append(ft)
            }
            e.append(sec)
          } else {
            e.append(renderNode(child))
          }
        }
        return e
      }

      case 'chart': {
        if (n.sa) n._onSelect = (idx) => ctx.onTap(n.sa, String(idx))
        const wrap = renderChartSvg(n, container)
        if (n.kind === 'ring' && Array.isArray(n.c) && n.c.length) {
          const inner = el('div', '')
          inner.style.cssText = 'position:relative;z-index:1;display:flex;flex-direction:column;align-items:center'
          for (const child of n.c) inner.append(renderNode(child))
          wrap.append(inner)
        }
        return wrap
      }

      case 'canvas':
        return renderCanvas(n, {
          measures,
          kids: (n.c || []).map(renderNode),
          host: container,
          dark: (screen.scheme || host.dataset?.theme) === 'dark',
          tint: screen.tint,
          reduceMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
        })

      case 'slot': {
        if (n.slot === '__map__') {
          const p = n.p || {}
          const dark = p.dark === '1'
          const rc = p.rc || '#C7F552'
          const wrap = el('div', 'm-map')
          wrap.style.cssText = `position:relative;width:100%;height:100%;min-height:140px;overflow:hidden;background:${dark ? '#17212B' : '#E7EEDB'};border-radius:inherit`
          let pins = []
          let route = []
          try { if (p.pins) pins = JSON.parse(p.pins) } catch {}
          try { if (p.route) route = JSON.parse(p.route) } catch {}
          const roadCol = dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.88)'
          const waterCol = dark ? '#112A3E' : '#BDE1F5'
          const parkCol = dark ? '#183024' : '#D2E9C6'
          let routeSvg = ''
          if (route.length >= 2) {
            const lats = route.map((pt) => pt[0]), lngs = route.map((pt) => pt[1])
            const minLat = Math.min(...lats), maxLat = Math.max(...lats)
            const minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
            const dLat = Math.max(maxLat - minLat, 0.004), dLng = Math.max(maxLng - minLng, 0.004)
            const pts = route.map(([la, ln]) => `${(24 + ((ln - minLng) / dLng) * 252).toFixed(1)},${(146 - ((la - minLat) / dLat) * 112).toFixed(1)}`).join(' ')
            routeSvg = `<polyline points="${pts}" fill="none" stroke="${rc}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`
          }
          let pinSvg = ''
          pins.forEach((pin, i) => {
            const px = 70 + i * 75
            const py = 72 + (i % 2 ? -18 : 14)
            pinSvg += `<circle cx="${px}" cy="${py}" r="10" fill="${pin.color || '#FF3B30'}" stroke="#fff" stroke-width="2"/>`
          })
          wrap.innerHTML = `<svg viewBox="0 0 300 180" preserveAspectRatio="xMidYMid slice" style="width:100%;height:100%;display:block">
            <rect width="300" height="180" fill="${dark ? '#17212B' : '#EAEFE2'}"/>
            <rect x="0" y="18" width="90" height="65" rx="14" fill="${parkCol}"/>
            <rect x="210" y="96" width="90" height="84" rx="14" fill="${waterCol}"/>
            <path d="M0 55 H300 M0 120 H300 M85 0 V180 M195 0 V180 M40 0 L240 180" stroke="${roadCol}" stroke-width="4" fill="none"/>
            ${routeSvg}${pinSvg}
          </svg>`
          return wrap
        }
        const e = renderSlot(n, ctx)
        if (Array.isArray(n.box) && n.box.length >= 2) {
          if (n.box[0] > 0) e.style.width = n.box[0] + 'px'
          if (n.box[1] > 0) e.style.height = n.box[1] + 'px'
        }
        return e
      }

      default:
        return el('div', 'm-icon-missing', `unknown node: ${n.t}`)
    }
  }

  const animReduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const prevRects = screen.anim ? animPrevRects.get(container) : undefined
  container.textContent = ''
  const root = el('div', 'm-screen')
  if (screen.fit) root.classList.add('m-screen-fit')
  if (screen.scheme) root.dataset.scheme = screen.scheme
  if (hostBackgrounds.has(container)) {
    container.style.background = hostBackgrounds.get(container)
    hostBackgrounds.delete(container)
  }
  const activePage = Array.isArray(screen.pg) && screen.pg.length ? screen.pg[screen.pg.length - 1] : null
  const surfaceBg = activePage?.bg ?? screen.bg
  if (surfaceBg && !container?.closest?.('.mc-phone-screen')) {
    applyBgSpec(root, surfaceBg)
    if (container?.style) {
      hostBackgrounds.set(container, container.style.background)
      applyBgSpec(container, surfaceBg)
    }
  }
  if (screen.lead) root.append(renderNode(screen.lead))
  const hasPeek = screen.peek && screen.peek.length > 0
  if (hasPeek) {
    for (const n of screen.peek) root.append(markTop(renderNode(n)))
    if (!hidePeekDivider && screen.body && screen.body.length > 0) root.append(el('div', 'm-peek-divider'))
  }
  if (screen.head && screen.head.length) {
    const hw = el('div', 'm-screen-head')
    hw.style.cssText = 'position:sticky;top:0;z-index:4'
    for (const n of screen.head) hw.append(renderNode(n))
    root.append(hw)
  }

  // P4: Active pushed page or root screen navigation chrome (title, toolbar, search)
  const navTitle = activePage ? activePage.tt : screen.tt
  // A screen with its own back (`ba`) is a pushed page: an inline title, as the hosts draw it.
  const navMode = activePage ? (activePage.tm || 'inline') : (screen.tm || (screen.ba ? 'inline' : 'large'))
  const navToolbar = activePage ? activePage.tb : screen.tb
  let navBarEl = null
  if (activePage || navTitle || navToolbar || screen.sr || screen.ba) {
    const navBar = el('div', 'm-navbar')
    navBarEl = navBar
    navBar.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:4px 0 8px'
    const topRow = el('div', '')
    topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px'
    const leadGrp = el('div', '')
    leadGrp.style.cssText = 'display:flex;align-items:center;gap:6px'
    if (activePage) {
      const backBtn = el('button', 'm-btn m-btn-plain', '‹ Back')
      backBtn.type = 'button'
      backBtn.style.cssText = `border:0;background:transparent;font-size:15px;font-weight:600;color:${screen.tint || '#0A84FF'};cursor:pointer;padding:0`
      backBtn.onclick = () => activePage.back && ctx.onTap(activePage.back, activePage.id)
      leadGrp.append(backBtn)
    } else if (screen.ba) {
      const backBtn = el('button', 'm-btn m-btn-plain', '‹')
      backBtn.type = 'button'
      backBtn.setAttribute('aria-label', 'Back')
      backBtn.style.cssText = 'border:0;background:rgba(120,120,128,0.16);width:36px;height:36px;border-radius:18px;font-size:22px;font-weight:600;color:inherit;cursor:pointer;padding:0'
      backBtn.onclick = () => ctx.onTap(screen.ba, '')
      leadGrp.append(backBtn)
    }
    for (const n of navToolbar?.l || []) leadGrp.append(renderNode(n))
    topRow.append(leadGrp)
    if (navTitle && (navMode === 'inline' || navMode === 'floating')) {
      const tEl = el('div', 'm-text m-t-lead', fmt.textOf(navTitle))
      tEl.style.cssText = 'font-weight:700;font-size:16px'
      if (navMode === 'floating') {
        tEl.classList.add('m-glass')
        Object.assign(tEl.style, { borderRadius: '20px', padding: '8px 16px', fontSize: '17px', fontWeight: '600' })
        Object.assign(navBar.style, { position: 'sticky', top: '0', zIndex: '5', marginBottom: '-72px', padding: '12px 12px 0' })
      }
      topRow.append(tEl)
    }
    const trailGrp = el('div', '')
    trailGrp.style.cssText = 'display:flex;align-items:center;gap:6px'
    for (const n of navToolbar?.t || []) trailGrp.append(renderNode(n))
    topRow.append(trailGrp)
    navBar.append(topRow)
    if (navTitle && navMode === 'large') {
      const big = el('div', 'm-text m-t-display', fmt.textOf(navTitle))
      big.style.cssText = 'font-size:30px;font-weight:800;letter-spacing:-0.6px;line-height:1.1'
      navBar.append(big)
    }
    if (!activePage && screen.sr) {
      const sr = el('input', 'm-input')
      sr.type = 'search'
      sr.value = screen.sr.v || ''
      sr.placeholder = screen.sr.ph ? fmt.textOf(screen.sr.ph) : 'Search'
      sr.style.cssText = 'width:100%;padding:8px 12px;border-radius:10px;border:0;background:rgba(120,120,128,0.18);color:inherit;font-size:15px'
      sr.oninput = () => ctx.onTap(screen.sr.a, sr.value)
      navBar.append(sr)
    }
    root.append(navBar)
  }

  const bodyNodes = activePage ? (activePage.body || []) : (screen.body || [])
  const lay = activePage ? activePage.lay : screen.lay
  if (lay === 'form' || lay === 'list') {
    const wrapped = { t: 'list', s: 'inset', c: bodyNodes }
    root.append(renderNode(wrapped))
  } else {
    for (const n of bodyNodes) root.append(markTop(renderNode(n)))
  }

  if (lay === 'center' && bodyNodes.length) {
    root.style.minHeight = '100%'
    const first = navBarEl ? navBarEl.nextElementSibling : root.firstElementChild
    if (first) first.style.marginTop = 'auto'
    root.lastElementChild.style.marginBottom = 'auto'
  }
  const footNodes = (activePage || screen).foot || []
  const appendFoot = (target) => {
    const fcol = el('div', screen.footFloat ? 'm-foot-inline m-foot-float' : 'm-foot-inline')
    for (const n of footNodes) fcol.append(markTop(renderNode(n)))
    if (Array.isArray(screen.tabs) && screen.tabs.length && !activePage) {
      const bar = el('div', 'm-native-tabs')
      bar.style.cssText = 'display:flex;align-items:center;justify-content:space-around;padding:8px 6px 6px;border-radius:999px;background:rgba(28,28,32,0.82);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,0.12);width:100%'
      if (!isAndroid) {
        bar.classList.add('m-glass')
        Object.assign(bar.style, { width: '100%', maxWidth: (screen.tabs.length * 90 + 6) + 'px',
          alignSelf: 'center', boxSizing: 'border-box', padding: '4px', height: '62px', background: '' })
      }
      const active = screen.tab ?? screen.tabs[0].x
      for (const tb of screen.tabs) {
        const isOn = String(tb.x) === String(active)
        const item = el('button', '')
        item.type = 'button'
        item.style.cssText = `display:flex;flex-direction:column;align-items:center;gap:2px;border:0;background:transparent;cursor:pointer;position:relative;padding:2px 8px;color:${isOn ? (screen.tint || '#0A84FF') : 'rgba(255,255,255,0.58)'}`
        if (!isAndroid) {
          item.setAttribute('aria-pressed', String(isOn))
          Object.assign(item.style, { flex: '1 1 0', minWidth: '0', height: '100%', justifyContent: 'center',
            borderRadius: '999px', padding: '0', color: isOn ? screenTint : 'var(--m-ink)',
            background: isOn ? 'var(--m-tab-selection, color-mix(in srgb, var(--m-ink) 9%, transparent))' : 'transparent' })
        }
        item.append(createIcon(tb.i || 'circle', { size: isAndroid ? 19 : 23, weight: isOn ? 'semibold' : 'regular' }))
        const lbl = el('span', '', fmt.textOf(tb.label))
        lbl.style.cssText = 'font-size:10px;font-weight:600'
        if (!isAndroid) Object.assign(lbl.style, { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
        item.append(lbl)
        if (tb.badge) {
          const b = el('span', '', String(tb.badge))
          b.style.cssText = 'position:absolute;top:-2px;right:2px;background:#FF3B30;color:#fff;font-size:9px;font-weight:700;padding:1px 4px;border-radius:999px'
          item.append(b)
        }
        item.onclick = () => screen.ta && ctx.onTap(screen.ta, String(tb.x))
        bar.append(item)
      }
      fcol.append(bar)
    }
    target.append(fcol)
  }
  const hasFoot = footNodes.length > 0 || (Array.isArray(screen.tabs) && screen.tabs.length > 0 && !activePage)
  if (footContainer && !inlineFoot) {
    footContainer.textContent = ''
    if (hasFoot) appendFoot(footContainer)
  } else if (hasFoot) {
    appendFoot(root)
  }

  if (screen.dialog) {
    const d = screen.dialog
    const scrim = el('div', 'm-dialog-scrim')
    const box = el('div', `m-dialog m-dialog-${isAndroid ? 'android' : 'ios'}`)
    box.setAttribute('role', 'alertdialog')
    box.append(el('div', 'm-dialog-title', fmt.textOf(d.title)))
    if (d.body) box.append(el('div', 'm-dialog-body', fmt.textOf(d.body)))
    const acts = el('div', 'm-dialog-actions')
    for (const b of d.actions || []) {
      const e = el('button', 'm-dialog-action' + (b.s === 'cancel' ? ' m-dialog-cancel' : '') + (b.tone === 'red' ? ' m-dialog-destructive' : ''))
      e.type = 'button'
      e.textContent = b.label ? fmt.textOf(b.label) : ''
      if (b.off) e.disabled = true
      e.onclick = (ev) => { ev.stopPropagation(); if (!b.off && b.a) ctx.onTap(b.a, b.x || '') }
      acts.append(e)
    }
    box.append(acts)
    scrim.onclick = (ev) => { if (ev.target === scrim) ctx.onTap(d.dismiss, '') }
    scrim.append(box)
    root.append(scrim)
  }

  const overlayHost = container?.closest?.('.mc-phone-screen')
  if (overlayHost) {
    for (const x of overlayHost.querySelectorAll(':scope > .m-sheet-scrim, :scope > .m-screen-back')) x.remove()
    if (activePage?.bg) {
      const back = el('div', 'm-screen-back')
      back.style.cssText = 'position:absolute;inset:0;z-index:0;pointer-events:none'
      applyBgSpec(back, activePage.bg)
      overlayHost.prepend(back)
    } else if (screen.back) {
      const back = el('div', 'm-screen-back')
      back.style.cssText = 'position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none'
      const bn = renderNode(screen.back)
      if (bn.nodeType === 1) {
        bn.style.width = '100%'
        bn.style.height = '100%'
        if (bn.tagName === 'IMG') bn.style.objectFit = 'cover'
      }
      back.append(bn)
      overlayHost.prepend(back)
    }
  }
  if (screen.sheet) {
    // Drawn as an iOS page sheet over the phone when a frame exists, else after the content.
    const sh = screen.sheet
    const scrim = el('div', overlayHost ? 'm-sheet-scrim m-sheet-overlay' : 'm-sheet-scrim')
    const box = el('div', 'm-sheet')
    box.setAttribute('role', 'dialog')
    if (overlayHost && !isAndroid && !sh.cv) {
      // Match MUSheetController's first detent. The home indicator stays
      // outside the fraction of usable space.
      const first = sh.dt?.[0] ?? 'medium'
      const fraction = typeof first === 'number' ? Math.max(.15, Math.min(1, first)) : first === 'large' ? 1 : .5
      box.style.height = `calc(${100 * fraction}% + ${34 - 92 * fraction}px)`
      if (sh.cr != null) box.style.borderRadius = `${sh.cr}px ${sh.cr}px 0 0`
    }
    if (sh.bg) applyBgSpec(box, sh.bg)
    // MUSheetController uses a single padded column, including the footer.
    if (!isAndroid) box.style.padding = sh.bleed ? '0' : '18px'
    else if (sh.bleed) box.style.padding = '0'
    if (sh.title) {
      const title = el('div', 'm-sheet-title', fmt.textOf(sh.title))
      if (!isAndroid) title.style.cssText = 'font-size:20px;font-weight:700;text-align:start;padding:0 0 16px'
      box.append(title)
    }
    const bodyCol = el('div', 'm-col m-sheet-body')
    bodyCol.style.gap = isAndroid ? '10px' : '16px'
    if (sh.bleed) bodyCol.style.padding = '0'
    for (const n of sh.body || []) bodyCol.append(renderNode(n))
    box.append(bodyCol)
    if (sh.foot && sh.foot.length) {
      const f = el('div', 'm-foot-inline m-sheet-foot')
      if (!isAndroid) f.style.cssText = 'padding:0;gap:16px;margin-top:16px'
      for (const n of sh.foot) f.append(renderNode(n))
      box.append(f)
    }
    scrim.onclick = (ev) => { if (ev.target === scrim && !sh.dd && sh.dismiss) ctx.onTap(sh.dismiss, '') }
    scrim.append(box)
    if (overlayHost) overlayHost.append(scrim)
    else root.append(scrim)
  }

  container.append(root)
  applyFitStack(root)
  for (const area of new Set([host, footContainer, overlayHost])) applyLiquidGlass(area)
  refitWhenImagesLoad(root)
  if (scaleText && isAndroid && document.fonts.status === 'loading') {
    document.fonts.ready.then(() => {
      if (!root.isConnected) return
      resetFitStack(root)
      applyFitStack(root)
    })
  }

  // Scroll-linked chrome, a visual approximation of the native engines: nodes carrying `se`
  // transform with the scroll of the nearest scrolling ancestor; `bo` makes the nav bar float.
  {
    const fxEls = [...root.querySelectorAll('[data-scroll-fx]')]
    const barOver = Number(screen.bo) > 0 ? Number(screen.bo) : 0
    if (fxEls.length || barOver) {
      if (container._mFxCleanup) { container._mFxCleanup(); container._mFxCleanup = null }
      let scroller = container.parentElement
      while (scroller && scroller !== document.body) {
        const oy = getComputedStyle(scroller).overflowY
        if (oy === 'auto' || oy === 'scroll') break
        scroller = scroller.parentElement
      }
      if (!scroller || scroller === document.body) scroller = window
      if (barOver && navBarEl) {
        navBarEl.style.position = 'sticky'
        navBarEl.style.top = '0'
        navBarEl.style.zIndex = '6'
        navBarEl.style.margin = '0 -4px'
        navBarEl.style.padding = '4px'
        navBarEl.style.borderRadius = '10px'
      }
      const fxState = new WeakMap()
      const applyFx = () => {
        const isWin = scroller === window
        const vpH = isWin ? window.innerHeight : scroller.clientHeight
        const vpTop = isWin ? 0 : scroller.getBoundingClientRect().top
        const sy = isWin ? window.scrollY : scroller.scrollTop
        for (const fx of fxEls) {
          let st = fxState.get(fx)
          if (!st) {
            st = { base: fx.style.transform || '', op: parseFloat(fx.style.opacity || '1'), ty: 0 }
            fxState.set(fx, st)
          }
          const kind = fx.dataset.scrollFx
          const r = fx.getBoundingClientRect()
          const top = r.top - st.ty - vpTop
          const h = r.height
          let a = 1, sc = 1, ty = 0
          if (kind === 'fade' || kind === 'scale') {
            const vis = h <= 0 || vpH <= 0 ? 1 : Math.min(Math.max((Math.min(top + h, vpH) - Math.max(top, 0)) / h, 0), 1)
            if (kind === 'fade') a = 0.25 + 0.75 * vis
            else { sc = 0.9 + 0.1 * vis; a = 0.65 + 0.35 * vis }
          } else if (kind === 'parallax') ty = Math.min(40, Math.max(-40, -0.15 * top))
          else if (kind === 'hero') ty = sy > 0 ? sy * 0.5 : 0
          st.ty = ty
          const parts = []
          if (st.base) parts.push(st.base)
          if (ty) parts.push(`translateY(${ty}px)`)
          if (sc !== 1) parts.push(`scale(${sc})`)
          fx.style.transform = parts.join(' ')
          fx.style.opacity = String(st.op * a)
        }
        if (barOver && navBarEl) {
          const f = Math.min(Math.max(sy / barOver, 0), 1)
          const rgb = getComputedStyle(root).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]
          navBarEl.style.backgroundColor = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${f})`
          const inlineTitle = navBarEl.querySelector('.m-t-lead')
          if (inlineTitle) inlineTitle.style.opacity = String(f)
        }
      }
      const target = scroller === window ? window : scroller
      target.addEventListener('scroll', applyFx, { passive: true })
      container._mFxCleanup = () => target.removeEventListener('scroll', applyFx)
      requestAnimationFrame(applyFx)
    }
  }
  const warnings = []
  let resolveWarnings
  const warningsPromise = new Promise((resolve) => { resolveWarnings = resolve })
  const runMeasures = () => { for (const fn of measures) fn() }
  const collectWarnings = () => {
    const out = []
    const seen = new Set()
    const push = (kind, x, msg) => {
      const key = `${kind}|${msg}`
      if (seen.has(key)) return
      seen.add(key)
      const warn = { kind, id: x.dataset.matchId || '', msg }
      out.push(warn)
      console.warn('[match-layout]', msg)
    }
    // The sheet is attached to the phone, outside the underlying page.
    const surface = screen.sheet ? (overlayHost || root).querySelector('.m-sheet') : root
    if (surface && !screen.dialog) {
      const nodes = [], frames = [], index = new Map()
      const zoom = surface.getBoundingClientRect().width / surface.offsetWidth || 1
      for (const element of surface.querySelectorAll('[data-match-type]')) {
        const n = wireNodes.get(element)
        if (!n) continue
        const rect = element.getBoundingClientRect()
        if (!rect.width || !rect.height || getComputedStyle(element).visibility === 'hidden') continue
        const ancestor = element.parentElement?.closest('[data-match-type]')
        const parent = index.get(ancestor) ?? -1
        const hidden = frames[parent]?.hidden || getComputedStyle(element).opacity === '0'
        index.set(element, frames.length)
        nodes.push(element)
        frames.push({ parent, id: n.id, hidden, tap: !!n.a, surface: n.sf, bg: n.bg,
          kind: n.dir === 'z' ? 'box' : n.t === 'image' && n.i ? 'icon' : n.t,
          x: rect.left / zoom, y: rect.top / zoom, w: hidden ? 0 : rect.width / zoom, h: rect.height / zoom })
      }
      for (const hit of layoutOverlaps(frames)) push('layout-overlap', nodes[hit.base], hit.message)
    }
    const insideSkipped = (x) => !!x.closest('.m-hscroll, .m-layer')
    for (const x of container.querySelectorAll('[data-match-type]')) {
      if (insideSkipped(x)) continue
      const parent = x.parentElement
      if (parent) {
        const cs = getComputedStyle(parent)
        const avail = parent.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0)
        if (x.offsetWidth - avail > 0.5) {
          const type = x.dataset.matchType || 'node'
          const id = x.dataset.matchId ? `#${x.dataset.matchId}` : ''
          push('overflow-x', x, `${type}${id} w=${Math.round(x.offsetWidth)} > ${Math.round(avail)} available`)
        }
      }
      if (x.classList.contains('m-text')) {
        if (x.style.webkitLineClamp && x.scrollHeight > x.clientHeight + 1) {
          const id = x.dataset.matchId ? `#${x.dataset.matchId}` : ''
          push('text-clipped', x, `text${id} clipped to ${x.style.webkitLineClamp} lines`)
        }
        const bottom = x.getBoundingClientRect().bottom
        for (let a = x.parentElement; a && a !== container.parentElement; a = a.parentElement) {
          if (!a.dataset?.matchH) continue
          if (bottom - a.getBoundingClientRect().bottom > 1) {
            const id = x.dataset.matchId ? `#${x.dataset.matchId}` : ''
            const aid = a.dataset.matchId ? `#${a.dataset.matchId}` : ''
            push('text-overflow', x, `text${id} overflows fixed-height ${a.dataset.matchType}${aid}`)
            break
          }
        }
      }
    }
    return out
  }
  requestAnimationFrame(() => {
    runMeasures()
    warnings.push(...collectWarnings())
    resolveWarnings(warnings)
    if (!screen.anim) return
    const nodes = [...container.querySelectorAll('[data-match-id]')]
    const rects = new Map()
    for (const x of nodes) {
      const id = x.dataset.matchId
      const now = x.getBoundingClientRect()
      rects.set(id, now)
      if (prevRects && !animReduce) {
        const old = prevRects.get(id)
        if (old) {
          const dx = old.left - now.left, dy = old.top - now.top
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
            x.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 300, easing: 'ease-in-out' })
          }
        }
      }
    }
    animPrevRects.set(container, rects)
  })

  const missingKeys = (container.textContent.match(/⟦[^⟧]+⟧/g) || []).length
  const missingIcons = container.querySelectorAll('.m-icon-missing').length
  return { runMeasures, missingKeys, missingIcons, warnings, warningsPromise }
}
