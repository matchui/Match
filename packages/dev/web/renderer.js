// Generic Match UI Web Renderer for the 12-primitive orthogonal vocabulary:
// stack, row, text, button, input, toggle, image, list, sheet, dialog, chart, slot.

import { createIcon } from './icons.js'
import { renderSlot } from './slots.js'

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
      const formatted = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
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
  if (raw.startsWith('radial:')) {
    const stops = raw.slice(7).split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `radial-gradient(ellipse 90% 55% at 50% 0%, ${stops.join(', ')})` : stops[0]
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
  if (n.sf) e.classList.add('m-sf-' + n.sf)
  if (isGlass) {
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
  } else if (n.bd && !isGlass) {
    const bw = n.bw ?? 1
    const style = n.dash ? 'dashed' : 'solid'
    const col = n.bd === 'line' ? 'var(--m-line)' : n.bd
    e.style.border = `${bw}px ${style} ${col}`
  }
  if (n.w !== undefined) { e.style.width = n.w + 'px'; e.style.minWidth = n.w + 'px'; e.style.flex = '0 0 auto' }
  if (n.h !== undefined) { e.style.height = n.h + 'px'; e.style.minHeight = n.h + 'px' }
  if (n.fill === true && n.w === undefined) e.style.width = '100%'
  if (n.fill === false && n.w === undefined) e.style.width = 'fit-content'
  applyPad(e, n)
  if (n.ox || n.oy) {
    e.style.transform = `translate(${n.ox || 0}px, ${n.oy || 0}px)`
    e.style.position = 'relative'
    e.style.zIndex = '5'
  }
}

function addTone(elNode, tone, applyColor = false) {
  if (!tone) return elNode
  elNode.classList.add('m-tone-' + tone)
  if (applyColor) elNode.classList.add('m-toned')
  return elNode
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
export function resetMatchScreenAnim(container) {
  animPrevRects.delete(container)
}

function renderChartSvg(n) {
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
    const r = (sz - bw) / 2
    const circ = 2 * Math.PI * r
    const wrap = addTone(el('div', 'm-ring'), n.tone)
    wrap.style.cssText = `position:relative;width:${sz}px;height:${sz}px;display:grid;place-items:center;flex:0 0 auto`
    const accent = n.color || 'var(--m-accent, var(--m-green))'
    const track = n.bg || 'var(--m-line)'
    wrap.innerHTML = `<svg width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}" style="position:absolute;inset:0;transform:rotate(-90deg)">
      <circle cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${bw}"/>
      <circle cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="${accent}" stroke-width="${bw}" stroke-linecap="round"
        stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}"/>
    </svg>`
    return wrap
  }

  // line / area chart
  const pts = n.pts || []
  const h = n.h || 140
  const yLabels = n.yl || []
  const xLabels = n.xl || []
  const accent = n.color || '#9FE870'
  const gridColor = n.bg || 'rgba(255,255,255,0.12)'
  const bw = n.bw || 2.2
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
  const plotW = vw - padR
  const plotH = vh - padT - padB
  const minV = pts.length ? Math.min(...pts) : 0
  const maxV = pts.length ? Math.max(...pts) : 1
  const span = Math.max(maxV - minV, 1e-6)

  const coords = pts.map((val, i) => {
    const x = pts.length > 1 ? (plotW * i) / (pts.length - 1) : plotW / 2
    const y = padT + plotH * (1 - (val - minV) / span)
    return [x, y]
  })
  const dLine = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const dArea = coords.length
    ? `${dLine} L${coords[coords.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`
    : ''

  let gridSvg = ''
  for (let i = 0; i < gridCount; i++) {
    const y = padT + (plotH * i) / Math.max(gridCount - 1, 1)
    gridSvg += `<line x1="0" y1="${y.toFixed(1)}" x2="${plotW}" y2="${y.toFixed(1)}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="2.5 3.5"/>`
  }
  // Vertical end rule like Wise chart
  gridSvg += `<line x1="${plotW}" y1="${padT}" x2="${plotW}" y2="${padT + plotH}" stroke="${gridColor}" stroke-width="1"/>`

  let dotSvg = ''
  if (n.dot && coords.length) {
    const [lx, ly] = coords[coords.length - 1]
    dotSvg = `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="13" fill="${accent}" opacity="0.16"/>
      <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.2" fill="${accent}"/>`
  }

  const svgHost = el('div', '')
  svgHost.style.cssText = `flex:1;min-width:0;height:${h}px`
  svgHost.innerHTML = `<svg viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible">
    ${gridSvg}
    ${kind === 'area' && dArea ? `<path d="${dArea}" fill="${accent}" opacity="0.14"/>` : ''}
    ${dLine ? `<path d="${dLine}" fill="none" stroke="${accent}" stroke-width="${bw}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}
    ${dotSvg}
  </svg>`
  top.append(svgHost)

  if (yLabels.length) {
    const yCol = el('div', '')
    yCol.style.cssText = `display:flex;flex-direction:column;justify-content:space-between;height:${h}px;font-size:12px;color:var(--m-dim);font-variant-numeric:tabular-nums;text-align:right;flex:0 0 auto`
    for (const lbl of yLabels) yCol.append(el('span', '', lbl))
    top.append(yCol)
  }
  wrap.append(top)

  if (xLabels.length) {
    const xRow = el('div', '')
    xRow.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;color:var(--m-dim);padding-right:34px'
    for (const lbl of xLabels) xRow.append(el('span', '', lbl))
    wrap.append(xRow)
  }
  return wrap
}


let vecRenderSerial = 0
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
  svg.setAttribute('width', String(Number(n.w ?? n.sz ?? vb[2])))
  svg.setAttribute('height', String(Number(n.h ?? n.sz ?? vb[3])))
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
  wrap.style.cssText = `display:inline-block;width:${Number(n.w ?? n.sz ?? vb[2])}px;height:${Number(n.h ?? n.sz ?? vb[3])}px;color:${n.color || '#fff'};flex:0 0 auto;line-height:0`
  if (n.r !== undefined) { wrap.style.borderRadius = n.r >= 999 ? '9999px' : n.r + 'px'; wrap.style.overflow = 'hidden' }
  if (n.rot) wrap.style.transform = `rotate(${Number(n.rot) || 0}deg)`
  if (n.blur) wrap.style.filter = `blur(${Number(n.blur) || 0}px)`
  if (n.a) { wrap.style.cursor = 'pointer'; wrap.onclick = () => ctx.onTap(n.a, n.x || '') }
  wrap.appendChild(svg)
  return wrap
}

let glassSvgInjected = false
/** Physically-based Snell's-law convex-bevel SDF displacement + RGB chromatic aberration filter
 *  (inspired by ybouane/liquidglass), baked once to a data URI so all canvas artboards share it at 60fps. */
function ensureLiquidGlassSvg() {
  if (glassSvgInjected || typeof document === 'undefined') return
  glassSvgInjected = true
  const size = 128
  const bevel = 0.24
  let mapUrl = ''
  try {
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const g = c.getContext('2d')
    if (g) {
      const img = g.createImageData(size, size)
      const d = img.data
      const rad = 0.22
      const half = 0.5 - rad
      for (let y = 0; y < size; y++) {
        const ny = (y + 0.5) / size - 0.5
        for (let x = 0; x < size; x++) {
          const nx = (x + 0.5) / size - 0.5
          // Rounded-box SDF + gradient normal
          const qx = Math.abs(nx) - half
          const qy = Math.abs(ny) - half
          const ox = Math.max(qx, 0)
          const oy = Math.max(qy, 0)
          const outside = Math.hypot(ox, oy)
          const inside = Math.min(Math.max(qx, qy), 0)
          const sdf = outside + inside - rad // <= 0 inside
          const distFromEdge = Math.max(0, -sdf)
          let dx = 0
          let dy = 0
          if (distFromEdge < bevel) {
            // Convex squircle bevel profile (Snell's law refraction normal)
            const t = 1 - distFromEdge / bevel
            const slope = Math.pow(t, 1.65)
            let gx = 0
            let gy = 0
            if (outside > 1e-5) {
              gx = (ox / outside) * Math.sign(nx)
              gy = (oy / outside) * Math.sign(ny)
            } else if (qx > qy) {
              gx = Math.sign(nx)
            } else {
              gy = Math.sign(ny)
            }
            dx = -gx * slope
            dy = -gy * slope
          }
          const idx = (y * size + x) * 4
          d[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)))
          d[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)))
          d[idx + 2] = 128
          d[idx + 3] = 255
        }
      }
      g.putImageData(img, 0, 0)
      mapUrl = c.toDataURL('image/png')
    }
  } catch {
    mapUrl = ''
  }
  if (!mapUrl) return
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;overflow:hidden'
  svg.innerHTML = `
    <defs>
      <filter id="match-liquid-glass" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
        <feImage href="${mapUrl}" result="lensMap" preserveAspectRatio="none"/>
        <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="22" xChannelSelector="R" yChannelSelector="G" result="dispR"/>
        <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chanR"/>
        <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="19" xChannelSelector="R" yChannelSelector="G" result="dispG"/>
        <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chanG"/>
        <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="16" xChannelSelector="R" yChannelSelector="G" result="dispB"/>
        <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="chanB"/>
        <feBlend in="chanR" in2="chanG" mode="screen" result="rg"/>
        <feBlend in="rg" in2="chanB" mode="screen" result="rgb"/>
      </filter>
    </defs>
  `
  document.body?.appendChild(svg)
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
    slotMode = 'rich',
    inlineFoot = false,
    hidePeekDivider = false,
  },
) {
  ensureMenuCloseListener()
  ensureLiquidGlassSvg()
  const fmt = createFormatter(catalog, locale)
  const measures = []
  const isAndroid = platform === 'android'
  const ctx = { ...fmt, onTap: onTap || (() => {}), measures, platform, slotMode }

  const styleTextEl = (e, t, fallbackTone) => {
    addTone(e, t.tone || fallbackTone, !!(t.tone || fallbackTone))
    if (t.color) e.style.color = t.color
    if (t.sz) e.style.fontSize = t.sz + 'px'
    if (t.wt && WEIGHT_MAP[t.wt]) e.style.fontWeight = String(WEIGHT_MAP[t.wt])
    if (t.mono) e.style.fontVariantNumeric = 'tabular-nums'
  }

  const renderNode = (n) => {
    const out = renderNodeInner(n)
    if (out && out.nodeType === 1 && n && typeof n === 'object') {
      if (n.id) out.dataset.matchId = n.id
      if (n.src) out.dataset.matchSrc = n.src
      if (hasFlex(n)) { out.style.flex = `${n.flex} 1 0%`; out.style.minWidth = '0' }
    }
    return out
  }

  const renderNodeInner = (n) => {
    if (!n || typeof n !== 'object') return document.createTextNode('')
    switch (n.t) {
      case 'stack': {
        const kids = n.c || []
        // Spacer: empty stack with fill/flex and no surface/bg/dimensions
        if (!kids.length && !n.sf && !n.bg && n.w === undefined && n.h === undefined) {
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
          if (n.gap !== undefined) e.style.gap = n.gap + 'px'
          if (n.align === 'center') e.style.alignItems = 'center'
          else if (n.align === 'trailing' || n.align === 'end') e.style.alignItems = 'flex-end'
        }
        applyContainerStyle(e, n)
        if (n.a) {
          e.style.cursor = 'pointer'
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        for (const child of kids) {
          const k = renderNode(child)
          if (isZ && k.nodeType === 1) k.style.gridArea = '1 / 1'
          e.append(k)
        }
        return e
      }

      case 'row': {
        const kids = n.c || []
        const e = addTone(el('div', 'm-row' + (n.fit === 'wrap' ? ' m-wrap' : '')), n.tone)
        e.style.display = 'flex'
        e.style.flexDirection = 'row'
        const gap = n.gap ?? 0
        if (gap >= 0) e.style.gap = gap + 'px'
        const vaMap = { top: 'flex-start', center: 'center', bottom: 'flex-end', baseline: 'baseline' }
        e.style.alignItems = vaMap[n.va] || 'center'
        const jMap = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between', around: 'space-around' }
        if (n.justify && jMap[n.justify]) e.style.justifyContent = jMap[n.justify]
        applyContainerStyle(e, n)
        if (n.a) {
          e.style.cursor = 'pointer'
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        kids.forEach((child, idx) => {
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
        if (n.ml) {
          e.style.display = '-webkit-box'
          e.style.webkitLineClamp = String(n.ml)
          e.style.webkitBoxOrient = 'vertical'
          e.style.overflow = 'hidden'
        }
        if (Array.isArray(n.spans) && n.spans.length) {
          for (const sp of n.spans) {
            const sEl = el('span', sp.s ? `m-t-${sp.s}` : '', fmt.textOf(sp))
            styleTextEl(sEl, sp, n.tone)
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
          const trig = el('button', 'm-menu-trigger')
          trig.type = 'button'
          if (n.i) trig.append(createIcon(n.i, { size: 16, weight: 'semibold' }))
          if (!n.compact && n.label) trig.append(el('span', '', fmt.textOf(n.label)))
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
          el('button', `m-btn m-btn-${st}` + (n.lit ? ' m-lit' : '') + (n.off ? ' m-off' : '') + (n.sf ? ` m-sf-${n.sf}` : '')),
          n.tone,
        )
        e.type = 'button'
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
          if (n.label) e.append(el('span', '', fmt.textOf(n.label)))
          if (n.ti) e.append(createIcon(n.ti, { size: 13, weight: 'semibold' }))
        }
        e.onclick = () => { if (!n.off && n.a) ctx.onTap(n.a, n.x || '') }
        return e
      }

      case 'input': {
        if (n.kind === 'slider') {
          const inp = el('input', 'm-slider')
          inp.type = 'range'
          inp.min = String(n.min ?? 0)
          inp.max = String(n.max ?? 100)
          inp.step = String(n.step ?? 1)
          inp.value = String(n.v ?? 0)
          if (n.off) inp.disabled = true
          inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
          return inp
        }
        const wrap = el('div', 'm-input-wrap')
        if (n.label) wrap.append(el('div', 'm-text m-t-label', fmt.textOf(n.label)))
        const inp = el(n.kind === 'multiline' ? 'textarea' : 'input', 'm-input')
        if (n.kind !== 'multiline') inp.type = n.kind === 'password' ? 'password' : (n.kind === 'number' ? 'number' : 'text')
        inp.value = n.v ?? ''
        if (n.ph) inp.placeholder = fmt.textOf(n.ph)
        if (n.off) inp.disabled = true
        if (n.bg) applyBgSpec(inp, n.bg)
        if (n.color) inp.style.color = n.color
        if (n.r !== undefined) inp.style.borderRadius = n.r + 'px'
        if (n.sz) inp.style.fontSize = n.sz + 'px'
        inp.onchange = () => n.a && ctx.onTap(n.a, inp.value)
        wrap.append(inp)
        return wrap
      }

      case 'toggle': {
        const row = el('div', 'm-switch' + (n.off ? ' m-off' : ''))
        row.append(el('div', 'm-text m-t-body', fmt.textOf(n.label)))
        const btn = el('button', 'm-switch-track' + (n.on ? ' m-on' : ''))
        btn.type = 'button'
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
          if (w) { img.style.width = w + 'px'; img.style.flex = '0 0 auto' }
          if (h) img.style.height = h + 'px'
          else if (n.rat) img.style.aspectRatio = String(n.rat)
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
        if (n.color) ic.style.color = n.color
        if (n.a) { ic.style.cursor = 'pointer'; ic.onclick = () => ctx.onTap(n.a, n.x || '') }
        return ic
      }

      case 'list': {
        const kids = n.c || []
        if (Array.isArray(n.cols) && n.cols.length) {
          const g = el('div', 'm-grid')
          g.style.display = 'grid'
          g.style.gridTemplateColumns = `repeat(${n.cols[0]}, minmax(0, 1fr))`
          g.style.gap = (n.gap ?? 10) + 'px'
          for (const child of kids) g.append(renderNode(child))
          return g
        }
        if (n.dir === 'h') {
          const e = el('div', 'm-hscroll')
          e.style.cssText = `display:flex;flex-direction:row;overflow-x:auto;width:100%;max-width:100%;gap:${n.gap ?? 8}px;scrollbar-width:none`
          for (const child of kids) {
            const k = renderNode(child)
            if (k.nodeType === 1) {
              k.style.flexShrink = '0'
              if (child.w === undefined) k.style.whiteSpace = 'nowrap'
              if (k.classList.contains('m-btn') && child.fill !== true && child.w === undefined) k.style.width = 'auto'
            }
            e.append(k)
          }
          return e
        }
        const e = el('div', 'm-list')
        e.style.display = 'flex'
        e.style.flexDirection = 'column'
        e.style.gap = (n.gap ?? 10) + 'px'
        for (const child of kids) e.append(renderNode(child))
        return e
      }

      case 'chart': {
        const wrap = renderChartSvg(n)
        if (n.kind === 'ring' && Array.isArray(n.c) && n.c.length) {
          const inner = el('div', '')
          inner.style.cssText = 'position:relative;z-index:1;display:flex;flex-direction:column;align-items:center'
          for (const child of n.c) inner.append(renderNode(child))
          wrap.append(inner)
        }
        return wrap
      }

      case 'slot': {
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
  if (screen.bg && !container?.closest?.('.mc-phone-screen')) {
    applyBgSpec(root, screen.bg)
    if (container && container.style) applyBgSpec(container, screen.bg)
  }
  if (screen.lead) root.append(renderNode(screen.lead))
  const hasPeek = screen.peek && screen.peek.length > 0
  if (hasPeek) {
    for (const n of screen.peek) root.append(renderNode(n))
    if (!hidePeekDivider && screen.body && screen.body.length > 0) root.append(el('div', 'm-peek-divider'))
  }
  for (const n of screen.body || []) root.append(renderNode(n))

  const appendFoot = (target) => {
    const fcol = el('div', screen.footFloat ? 'm-foot-inline m-foot-float' : 'm-foot-inline')
    for (const n of screen.foot) fcol.append(renderNode(n))
    target.append(fcol)
  }
  if (footContainer && !inlineFoot) {
    footContainer.textContent = ''
    if (screen.foot && screen.foot.length > 0) appendFoot(footContainer)
  } else if (screen.foot && screen.foot.length > 0) {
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
  if (overlayHost) for (const x of overlayHost.querySelectorAll(':scope > .m-sheet-scrim')) x.remove()
  if (screen.sheet) {
    // Drawn as an iOS page sheet over the phone when a frame exists, else after the content.
    const sh = screen.sheet
    const scrim = el('div', overlayHost ? 'm-sheet-scrim m-sheet-overlay' : 'm-sheet-scrim')
    const box = el('div', 'm-sheet')
    box.setAttribute('role', 'dialog')
    if (sh.bg) applyBgSpec(box, sh.bg)
    if (sh.title) box.append(el('div', 'm-sheet-title', fmt.textOf(sh.title)))
    const bodyCol = el('div', 'm-col m-sheet-body')
    bodyCol.style.gap = '10px'
    for (const n of sh.body || []) bodyCol.append(renderNode(n))
    box.append(bodyCol)
    if (sh.foot && sh.foot.length) {
      const f = el('div', 'm-foot-inline m-sheet-foot')
      for (const n of sh.foot) f.append(renderNode(n))
      box.append(f)
    }
    scrim.onclick = (ev) => { if (ev.target === scrim && sh.dismiss) ctx.onTap(sh.dismiss, '') }
    scrim.append(box)
    if (overlayHost) overlayHost.append(scrim)
    else root.append(scrim)
  }

  container.append(root)
  const runMeasures = () => { for (const fn of measures) fn() }
  requestAnimationFrame(() => {
    runMeasures()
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
  return { runMeasures, missingKeys, missingIcons }
}
