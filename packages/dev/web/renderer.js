// Generic Match UI Web Renderer (100% of Match UI v1 + v2 primitives).
// Draws any Screen JSON emitted by nav-core (or a dev prototype) using
// OnlyTrails' semantic tokens, real i18n catalog, and measured adaptive layout.

import { createIcon } from './icons.js'
import { renderSlot } from './slots.js'

const AVATAR_HUES = ['#E2725B', '#E9A23B', '#58B368', '#3FA7A0', '#4F8FE6', '#8F6FE0', '#D0609A']
const UNIT_KEYS = [
  null,
  'unit.km', 'unit.mi', 'unit.m', 'unit.ft',
  'unit.kmh', 'unit.mph', 'unit.per_km', 'unit.per_mi', 'unit.percent',
]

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
    if (t.v !== undefined) return String(t.v)
    const args = (t.args || []).map((a) => {
      if (a.n) return numText(a.n)
      if (a.text) return textOf(a.text)
      if (a.v !== undefined) return a.v
      if (a.k) return tr(a.k)
      return a.i
    })
    return tr(t.k, args)
  }

  return { tr, fmtNum, numText, textOf }
}

const BOX_ALIGN = {
  'top-start': ['start', 'start'], top: ['start', 'center'], 'top-end': ['start', 'end'],
  center: ['center', 'center'],
  'bottom-start': ['end', 'start'], bottom: ['end', 'center'], 'bottom-end': ['end', 'end'],
}

// bg is a hex colour or comma-separated gradient stops (schema: card/box).
function applySurface(e, n) {
  if (n.bg) {
    const stops = String(n.bg).split(',').map((s) => s.trim()).filter(Boolean)
    e.style.background = stops.length > 1 ? `linear-gradient(180deg, ${stops.join(', ')})` : stops[0]
  }
  if (n.bd && n.t === 'card') e.style.border = n.bd === 'none' ? '0' : `1px solid ${n.bd}`
  if (n.r !== undefined) e.style.borderRadius = n.r + 'px'
  if (n.w) { e.style.width = n.w + 'px'; e.style.flex = '0 0 auto' }
  if (n.h) e.style.height = n.h + 'px'
}

function addTone(elNode, tone, applyColor = false) {
  if (!tone) return elNode
  elNode.classList.add('m-tone-' + tone)
  if (applyColor) elNode.classList.add('m-toned')
  return elNode
}

function fitsWithin(container) {
  if (container.scrollWidth > container.clientWidth + 1.5) return false
  for (const child of container.querySelectorAll('.m-text, .m-num, .m-btn, .m-stat, .m-stat-label, .m-choice-item, .m-t-badge, .m-menu-trigger')) {
    const st = getComputedStyle(child)
    if (st.display === 'none') continue
    if (child.scrollWidth > child.clientWidth + 1.5) return false
  }
  return true
}

function gridReadsWithinTwoLines(grid) {
  if (!fitsWithin(grid)) return false
  for (const cell of grid.children) {
    if (cell.scrollWidth > cell.clientWidth + 1.5) return false
    // MatchMeasure.reads only constrains direct button/text grid children to 2 lines
    if (cell.classList.contains('m-btn') || cell.classList.contains('m-text')) {
      const target = cell.classList.contains('m-btn') ? (cell.querySelector('span:not(.m-icon):not(.m-spin)') || cell) : cell
      const st = getComputedStyle(target)
      const lh = parseFloat(st.lineHeight) || parseFloat(st.fontSize) * 1.25
      if (target.getBoundingClientRect().height > lh * 2.4) return false
    }
  }
  return true
}

// On box/card/img, `w` is an explicit pixel width—not a flex weight.
function hasFlexWeight(child) {
  if (!child || typeof child !== 'object') return false
  if (child.t === 'box' || child.t === 'card' || child.t === 'img') return false
  return typeof child.w === 'number' && child.w > 0
}

function nodeGrowsInRow(child, hasExplicitWeight = false) {
  if (!child || typeof child !== 'object') return false
  if (hasFlexWeight(child)) return true
  if (child.t === 'box' || child.t === 'card' || child.t === 'img') return false
  if (hasExplicitWeight) return false
  if (child.t === 'col' || child.t === 'stat' || child.t === 'list' || child.t === 'bar') return true
  if (child.t === 'button') return typeof child.fill === 'boolean' ? child.fill : (child.s === 'primary' || child.s === 'outline')
  return false
}

function trailsWhenStacked(child) {
  if (!child || typeof child !== 'object') return false
  if (child.t === 'menu') return true
  if (child.t === 'button' && child.s === 'chip') return true
  return false
}

// Close any open menu popovers when clicking outside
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

// Glisse-inspired SVG displacement lens filter for iOS 26 Liquid Glass refraction.
let glassSvgInjected = false
function ensureLiquidGlassSvg() {
  if (glassSvgInjected || typeof document === 'undefined') return
  glassSvgInjected = true
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;overflow:hidden'
  const mapSvg = encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
      '<defs>' +
        '<linearGradient id="gx" x1="0" y1="0" x2="1" y2="0">' +
          '<stop offset="0%" stop-color="#ff8080"/>' +
          '<stop offset="12%" stop-color="#808080"/>' +
          '<stop offset="88%" stop-color="#808080"/>' +
          '<stop offset="100%" stop-color="#008080"/>' +
        '</linearGradient>' +
        '<linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" stop-color="#80ff80"/>' +
          '<stop offset="14%" stop-color="#808080"/>' +
          '<stop offset="86%" stop-color="#808080"/>' +
          '<stop offset="100%" stop-color="#800080"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<rect width="200" height="200" fill="#808080"/>' +
      '<rect width="200" height="200" fill="url(#gx)" style="mix-blend-mode:overlay"/>' +
      '<rect width="200" height="200" fill="url(#gy)" style="mix-blend-mode:overlay"/>' +
    '</svg>'
  )
  svg.innerHTML = `
    <defs>
      <filter id="match-liquid-glass" x="-8%" y="-8%" width="116%" height="116%" color-interpolation-filters="sRGB">
        <feImage href="data:image/svg+xml,${mapSvg}" result="lensMap" preserveAspectRatio="none"/>
        <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="14" xChannelSelector="R" yChannelSelector="G" result="refracted"/>
        <feGaussianBlur in="refracted" stdDeviation="0.4" result="soft"/>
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

  const renderNode = (n) => {
    const out = renderNodeInner(n)
    if (out && out.nodeType === 1 && n && typeof n === 'object') {
      if (n.id) out.dataset.matchId = n.id
      if (n.src) {
        out.dataset.matchSrc = n.src
        if (!out.title) out.title = n.src
      }
    }
    return out
  }

  const renderNodeInner = (n) => {
    if (!n || typeof n !== 'object') return document.createTextNode('')
    switch (n.t) {
      case 'col':
      case 'list': {
        const e = el('div', n.t === 'list' ? 'm-list' : 'm-col')
        e.style.gap = (n.gap ?? 8) + 'px'
        if (n.pad !== undefined) e.style.padding = n.pad + 'px'
        if (n.align === 'center') e.style.alignItems = 'center'
        else if (n.align === 'trailing' || n.align === 'end') e.style.alignItems = 'flex-end'
        for (const child of n.c || []) e.append(renderNode(child))
        return e
      }

      case 'hscroll': {
        const e = el('div', 'm-hscroll')
        e.style.display = 'flex'
        e.style.flexDirection = 'row'
        e.style.overflowX = 'auto'
        e.style.gap = (n.gap ?? 8) + 'px'
        for (const child of n.c || []) e.append(renderNode(child))
        return e
      }

      case 'row': {
        const children = n.c || []
        const hasExplicitWeight = children.some(hasFlexWeight)
        const hasGrower = children.some((c) => nodeGrowsInRow(c, hasExplicitWeight))
        const hasTile = children.some((c) => c.t === 'tile')
        const spread = n.fit === 'stack' && !hasGrower && children.length >= 2
        const e = el(
          'div',
          'm-row' +
            (n.fit === 'wrap' ? ' m-wrap' : '') +
            (spread ? ' m-spread' : ''),
        )
        e.style.gap = (n.gap ?? 8) + 'px'
        if (n.pad !== undefined) e.style.padding = n.pad + 'px'
        if (n.valign === 'top') e.style.alignItems = 'flex-start'
        else if (n.valign === 'bottom') e.style.alignItems = 'flex-end'
        else if (n.valign === 'center') e.style.alignItems = 'center'
        for (const child of children) {
          if (hasGrower && child.t === 'spacer') continue
          const k = renderNode(child)
          if (nodeGrowsInRow(child, hasExplicitWeight)) {
            k.classList.add('m-grow')
            if (hasFlexWeight(child)) k.style.flex = `${child.w} 1 0`
          } else if (child.t === 'col' || child.t === 'text' || child.t === 'num') {
            k.style.flex = '0 0 auto'
          }
          if (trailsWhenStacked(child)) k.classList.add('m-trail-stacked')
          e.append(k)
        }
        if (n.fit === 'stack') {
          measures.push(() => {
            e.classList.remove('m-stacked', 'm-drop-tile')
            if (fitsWithin(e)) return
            if (!isAndroid && hasTile) {
              e.classList.add('m-drop-tile')
              if (fitsWithin(e)) return
              e.classList.remove('m-drop-tile')
            }
            e.classList.add('m-stacked')
          })
        }
        return e
      }

      case 'grid': {
        const e = el('div', 'm-grid')
        const cols = n.cols && n.cols.length ? n.cols : [2, 1]
        for (const child of n.c || []) e.append(renderNode(child))
        measures.push(() => {
          for (const k of cols) {
            e.style.gridTemplateColumns = `repeat(${k}, minmax(0, 1fr))`
            if (gridReadsWithinTwoLines(e) || k === 1) break
          }
        })
        return e
      }

      case 'text': {
        const e = el('div', `m-text m-t-${n.s || 'body'}`, fmt.textOf(n))
        if (n.align === 'center') { e.style.textAlign = 'center'; e.style.width = '100%' }
        else if (n.align === 'trailing' || n.align === 'end') { e.style.textAlign = 'right'; e.style.width = '100%' }
        if (n.ml === 1) {
          e.style.whiteSpace = 'nowrap'
          e.style.overflow = 'hidden'
          e.style.textOverflow = 'ellipsis'
        } else if (typeof n.ml === 'number' && n.ml > 1) {
          e.style.display = '-webkit-box'
          e.style.webkitLineClamp = String(n.ml)
          e.style.webkitBoxOrient = 'vertical'
          e.style.overflow = 'hidden'
        }
        return addTone(e, n.tone, true)
      }

      case 'num': {
        const f = fmt.fmtNum(n.n)
        const e = el('div', `m-num m-t-${n.s || 'value'}`, f.v)
        if (f.u) e.append(el('span', 'm-unit', (f.unit === 9 ? '' : '\u00A0') + f.u))
        return addTone(e, n.tone, true)
      }

      case 'icon':
        return createIcon(n.i, { tone: n.tone })

      case 'tile': {
        const e = addTone(el('div', 'm-tile'), n.tone || 'ink')
        e.append(createIcon(n.i))
        return e
      }

      case 'stat': {
        const isHero = n.s === 'hero'
        const e = el('div', 'm-stat' + (isHero ? ' m-stat-hero' : '') + (n.a ? ' m-tappable' : ''))
        const lbl = el('div', 'm-stat-label')
        if (n.i && (isHero || isAndroid)) lbl.append(createIcon(n.i))
        lbl.append(fmt.tr(n.k))
        const f = fmt.fmtNum(n.n)
        const val = el('div', 'm-stat-val ' + (isHero ? 'm-t-hero' : 'm-t-value'), f.v)
        if (f.u) val.append(el('span', 'm-unit', (f.unit === 9 ? '' : '\u00A0') + f.u))
        e.append(lbl, val)
        if (n.a) {
          e.setAttribute('role', 'button')
          e.tabIndex = 0
          e.title = `tap: ${n.a}${n.x ? ' (' + n.x + ')' : ''}`
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        return e
      }

      case 'bar': {
        const e = addTone(el('div', 'm-bar'), n.tone)
        const fill = el('div', 'm-bar-fill')
        fill.style.width = Math.max(0, Math.min(100, (n.v ?? 0) * 100)) + '%'
        e.append(fill)
        return e
      }

      case 'dot':
        return addTone(el('span', 'm-dot'), n.tone || (isAndroid ? 'dim' : 'ink'))

      case 'card': {
        const isTap = !!n.a
        const isGlass = n.sf === 'glass' || n.sf === 'glass-tint'
        const e = el(
          isTap ? 'button' : 'div',
          'm-card' +
            (n.tone ? ' m-card-tinted' : '') +
            (isGlass ? ' m-glass' + (n.sf === 'glass-tint' ? ' m-glass-tint' : '') : '') +
            (isTap ? ' m-tappable' : ''),
        )
        if (isTap) e.type = 'button'
        addTone(e, n.tone)
        applySurface(e, n)
        if (n.bleed) e.style.padding = '0'
        else if (n.pad !== undefined) e.style.padding = n.pad + 'px'
        if (n.gap !== undefined) e.style.gap = n.gap + 'px'
        for (const child of n.c || []) e.append(renderNode(child))
        if (isTap) {
          e.title = `tap: ${n.a}${n.x ? ' (' + n.x + ')' : ''}`
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        return e
      }

      case 'lead': {
        const e = addTone(el('div', 'm-lead' + (n.a ? ' m-tappable' : '')), n.tone || 'ink')
        const ic = el('div', 'm-lead-ic')
        ic.append(createIcon(n.i, { rot: n.rot }))
        const tx = el('div', 'm-lead-tx')
        tx.append(renderNode(n.title))
        if (n.detail) tx.append(renderNode(n.detail))
        if (n.note) tx.append(renderNode(n.note))
        e.append(ic, tx)

        if (n.btns && n.btns.length) {
          const btns = el('div', 'm-lead-btns')
          for (const b of n.btns) btns.append(renderNode(b))
          e.append(btns)
          measures.push(() => {
            e.classList.remove('m-btns-under')
            if (!fitsWithin(tx)) e.classList.add('m-btns-under')
          })
        }
        if (n.more) {
          const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n.more)
          const more = el('button', 'm-lead-more')
          more.type = 'button'
          if (isAndroid && n.open) {
            more.append(createIcon('chevron-up'))
          } else {
            more.textContent = (n.open ? '−\u00A0' : '+') + formatted
          }
          more.onclick = (ev) => { ev.stopPropagation(); ctx.onTap('queue', '') }
          e.append(more)
        }
        if (n.a) {
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        return e
      }

      case 'button': {
        const style = n.s || 'outline'
        const lbl = n.label ? fmt.textOf(n.label) : ''
        const isPlainCircle = (style === 'plain' || style === 'cancel') && !lbl && !!n.i
        const effectiveTone = n.tone || n.label?.tone
        const isGlassBtn = style === 'glass' || style === 'glass-prominent'
        const e = el(
          'button',
          `m-btn m-btn-${style}${isGlassBtn ? ' m-glass' : ''}${style === 'glass-prominent' ? ' m-glass-tint' : ''}${isPlainCircle ? ' m-btn-plain-circle' : ''}${n.lit ? ' m-lit' : ''}${n.off ? ' m-off' : ''}`,
        )
        if (n.fill === true) e.style.width = '100%'
        else if (n.fill === false) e.style.width = 'auto'
        e.type = 'button'
        if (style === 'chip' && isAndroid && n.label?.tone) {
          const dot = addTone(el('span', 'm-chip-dot'), n.label.tone)
          e.append(dot)
        } else {
          addTone(e, effectiveTone)
        }
        if (n.busy) e.append(el('span', 'm-spin'))
        else if (n.i) e.append(createIcon(n.i))

        if (lbl && style !== 'round' && style !== 'icon') {
          e.append(el('span', '', lbl))
        } else if (lbl) {
          e.setAttribute('aria-label', lbl)
        }
        if (n.ti) e.append(createIcon(n.ti))
        if (n.off) e.disabled = true
        e.title = `action: ${n.a}${n.x ? ' (' + n.x + ')' : ''}`
        e.onclick = (ev) => {
          ev.stopPropagation()
          if (!n.off) ctx.onTap(n.a, n.x || '')
        }
        return e
      }

      case 'switch': {
        const row = el('div', 'm-switch-row' + (n.off ? ' m-off' : ''))
        row.setAttribute('role', 'switch')
        row.setAttribute('aria-checked', String(!!n.on))
        row.tabIndex = n.off ? -1 : 0
        const lblWrap = el('div', 'm-switch-label')
        if (n.label) lblWrap.append(renderNode(n.label))
        const track = el('div', 'm-switch-track' + (n.on ? ' on' : ''))
        track.append(el('div', 'm-switch-thumb'))
        row.append(lblWrap, track)
        row.title = `action: ${n.a}${n.off ? ' (off)' : ''}`
        if (!n.off) {
          row.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        return row
      }

      case 'menu': {
        const wrap = el('div', 'm-menu-wrap')
        const trigger = el('button', 'm-menu-trigger')
        trigger.type = 'button'
        if (n.i) trigger.append(createIcon(n.i))
        if (n.compact) {
          trigger.classList.add('m-menu-compact')
          trigger.setAttribute('aria-label', fmt.textOf(n.label))
        } else {
          trigger.append(el('span', '', fmt.textOf(n.label)))
        }
        if (isAndroid && !n.compact) trigger.append(createIcon('chevron-down'))
        const pop = el('div', 'm-menu-pop')
        for (const item of n.items || []) {
          const it = el('button', 'm-menu-item')
          it.type = 'button'
          if (item.i) it.append(createIcon(item.i))
          it.append(el('span', '', item.label ? fmt.textOf(item.label) : item.a))
          if (item.off) it.disabled = true
          it.onclick = (ev) => {
            ev.stopPropagation()
            wrap.classList.remove('open')
            if (!item.off) ctx.onTap(item.a, item.x || '')
          }
          pop.append(it)
        }
        trigger.onclick = (ev) => {
          ev.stopPropagation()
          const wasOpen = wrap.classList.contains('open')
          for (const o of document.querySelectorAll('.m-menu-wrap.open')) o.classList.remove('open')
          if (!wasOpen) wrap.classList.add('open')
        }
        wrap.append(trigger, pop)
        return wrap
      }

      case 'divider':
        return el('hr', 'm-divider')

      case 'spacer':
        return el('div', 'm-spacer')

      case 'slot':
        return renderSlot(n, ctx)

      case 'avatar': {
        const sz = n.s || 'm'
        const e = el('div', `m-avatar m-avatar-${sz}${n.dot ? ' m-unheard' : ''}`)
        const hueIdx = (((n.hue ?? 0) % AVATAR_HUES.length) + AVATAR_HUES.length) % AVATAR_HUES.length
        e.style.backgroundColor = AVATAR_HUES[hueIdx]
        if (n.url && slotMode !== 'parity') {
          e.style.backgroundImage = `url(${JSON.stringify(n.url)})`
        } else {
          e.textContent = n.ini || '?'
        }
        return e
      }

      case 'choice': {
        const e = el('div', 'm-choice')
        if (n.label) e.setAttribute('aria-label', fmt.textOf(n.label))
        for (const item of n.items || []) {
          const btn = el('button', 'm-choice-item' + (item.on ? ' on' : ''))
          btn.type = 'button'
          btn.append(el('span', 'm-choice-radio'), el('span', '', fmt.textOf(item.label)))
          btn.title = `action: ${n.a} (${item.x})`
          btn.onclick = () => ctx.onTap(n.a, item.x || '')
          e.append(btn)
        }
        measures.push(() => {
          e.classList.remove('m-choice-stacked')
          if (!fitsWithin(e)) e.classList.add('m-choice-stacked')
        })
        return e
      }

      case 'section': {
        const sec = el('div', 'm-section')
        const collapsible = !!n.a
        const head = el(collapsible ? 'button' : 'div', 'm-section-head' + (collapsible ? ' m-tappable' : ''))
        if (collapsible) head.type = 'button'
        const titles = el('div', 'm-section-titles')
        if (n.title) titles.append(renderNode(n.title))
        if (n.detail) titles.append(renderNode(n.detail))
        head.append(titles)
        if (collapsible) {
          head.append(createIcon(n.open ? 'chevron-up' : 'chevron-down', { tone: 'dim' }))
          head.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        sec.append(head)
        if (n.open !== false && n.c && n.c.length) {
          const body = el('div', 'm-section-body')
          for (const child of n.c) body.append(renderNode(child))
          sec.append(body)
        }
        return sec
      }

      case 'tabs': {
        const isGlass = n.s === 'glass'
        const e = el('div', 'm-tabs' + (isGlass ? ' m-tabs-glass' : ''))
        e.setAttribute('role', 'tablist')
        for (const item of n.items || []) {
          const tab = el('button', 'm-tab' + (isGlass ? ' m-glass' : '') + (item.on ? ' on' : ''), fmt.textOf(item.label))
          tab.type = 'button'
          tab.setAttribute('role', 'tab')
          tab.setAttribute('aria-selected', String(!!item.on))
          tab.onclick = () => ctx.onTap(n.a, item.x || '')
          e.append(tab)
        }
        return e
      }

      case 'input': {
        const group = el('div', 'm-input-group')
        if (n.label) group.append(renderNode(n.label))
        const box = el('div', 'm-input-box' + (n.off ? ' m-off' : ''))
        if (n.kind === 'search' && !isAndroid) box.append(createIcon('route-search', { tone: 'dim' }))
        const field = document.createElement(n.kind === 'multiline' ? 'textarea' : 'input')
        field.className = 'm-input-el'
        if (n.kind === 'multiline') field.rows = 3
        else field.type = n.kind === 'search' ? 'search' : 'text'
        field.value = n.value || ''
        const ph = n.ph || n.placeholder
        if (ph) field.placeholder = fmt.textOf(ph)
        if (n.off) field.disabled = true

        let timer = null
        let lastCommitted = n.value || ''
        const commit = () => {
          clearTimeout(timer)
          if (field.value !== lastCommitted && n.a) {
            lastCommitted = field.value
            ctx.onTap(n.a, field.value)
          }
        }
        field.addEventListener('input', () => {
          clearTimeout(timer)
          timer = setTimeout(commit, 250)
        })
        field.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && n.kind !== 'multiline') {
            ev.preventDefault()
            commit()
          }
        })
        box.append(field)
        group.append(box)
        return group
      }

      case 'chip': {
        const isTap = !!n.a
        const isBadge = !isTap && n.label?.s === 'badge'
        const isGlass = n.sf === 'glass' || n.sf === 'glass-tint'
        const e = el(
          isTap ? 'button' : 'span',
          'm-chip' +
            (isBadge ? ' m-chip-badge' : '') +
            (isGlass ? ' m-glass' + (n.sf === 'glass-tint' ? ' m-glass-tint' : '') : '') +
            (n.lit ? ' m-lit' : '') +
            (isTap ? ' m-tappable' : ''),
        )
        if (isTap) e.type = 'button'
        addTone(e, n.tone)
        if (n.i) e.append(createIcon(n.i))
        if (n.label) e.append(el('span', '', fmt.textOf(n.label)))
        if (n.ti) e.append(createIcon(n.ti))
        if (isTap) {
          e.onclick = () => ctx.onTap(n.a, n.x || '')
        }
        return e
      }

      case 'box': {
        // Z-stack: every child shares one grid cell; al places it.
        const isGlass = n.sf === 'glass' || n.sf === 'glass-tint'
        const e = el('div', 'm-box' + (isGlass ? ' m-glass' + (n.sf === 'glass-tint' ? ' m-glass-tint' : '') : ''))
        e.style.display = 'grid'
        addTone(e, n.tone)
        applySurface(e, n)
        if (n.fill === false && !n.w) { e.style.width = 'fit-content'; e.style.flex = '0 0 auto' }
        if (n.pad !== undefined) e.style.padding = n.pad + 'px'
        if (n.bd) e.style.border = `${n.bw || 1}px ${n.dash ? 'dashed' : 'solid'} ${n.bd}`
        const [v, h] = BOX_ALIGN[n.al] || ['stretch', 'stretch']
        for (const child of n.c || []) {
          const c = renderNode(child)
          const [cv, ch] = (child && child.t === 'box' && child.al && BOX_ALIGN[child.al]) || [v, h]
          c.style.gridArea = '1 / 1'
          c.style.alignSelf = cv
          c.style.justifySelf = ch
          e.append(c)
        }
        return e
      }

      case 'img': {
        const e = el('div', 'm-img')
        e.style.background = '#c9c4b8'
        e.style.borderRadius = (n.r || 0) + 'px'
        if (n.w) e.style.width = n.w + 'px'
        if (n.h) e.style.height = n.h + 'px'
        else if (n.rat) e.style.aspectRatio = String(n.rat)
        e.title = n.url || ''
        return e
      }

      case 'stars': {
        const max = Math.max(1, Math.min(10, n.max || 5))
        const sz = Math.max(10, Math.min(48, n.sz || 14))
        const e = addTone(el('span', 'm-stars'), n.tone || 'amber', true)
        e.style.display = 'inline-flex'
        e.style.gap = Math.round(sz / 6) + 'px'
        e.style.fontSize = sz + 'px'
        e.style.lineHeight = '1'
        for (let i = 1; i <= max; i++) {
          const s = el(n.a ? 'button' : 'span', '', '★')
          if ((n.v ?? 0) < i - 0.25) s.style.opacity = '0.25'
          if (n.a) {
            s.type = 'button'
            s.style.cssText += ';background:none;border:0;padding:0;font:inherit;color:inherit'
            s.onclick = () => ctx.onTap(n.a, String(i))
          }
          e.append(s)
        }
        return e
      }

      default:
        return el('div', 'm-icon-missing', `unknown node: ${n.t}`)
    }
  }

  // Render screen parts: lead + peek + body into main container, foot into footContainer (or inline)
  container.textContent = ''
  const root = el('div', 'm-screen')
  if (screen.lead) root.append(renderNode(screen.lead))
  const hasPeek = screen.peek && screen.peek.length > 0
  if (hasPeek) {
    for (const n of screen.peek) root.append(renderNode(n))
    if (!hidePeekDivider && screen.body && screen.body.length > 0) root.append(el('div', 'm-peek-divider'))
  }
  for (const n of screen.body || []) root.append(renderNode(n))

  if (footContainer && !inlineFoot) {
    footContainer.textContent = ''
    if (screen.foot && screen.foot.length > 0) {
      const fcol = el('div', 'm-foot-inline')
      for (const n of screen.foot) fcol.append(renderNode(n))
      footContainer.append(fcol)
    }
  } else if (screen.foot && screen.foot.length > 0) {
    const fcol = el('div', 'm-foot-inline')
    for (const n of screen.foot) fcol.append(renderNode(n))
    root.append(fcol)
  }

  // The screen's dialog, drawn as the platform's alert after the content (so a
  // static render shows it): iOS stacks three or more choices, Android puts
  // the last choice at the trailing end and the others before it.
  if (screen.dialog) {
    const d = screen.dialog
    const scrim = el('div', 'm-dialog-scrim')
    const box = el('div', `m-dialog m-dialog-${isAndroid ? 'android' : 'ios'}`)
    box.setAttribute('role', 'alertdialog')
    box.dataset.dismiss = d.dismiss
    box.append(el('div', 'm-dialog-title', fmt.textOf(d.title)))
    if (d.body) box.append(el('div', 'm-dialog-body', fmt.textOf(d.body)))
    const acts = el('div', 'm-dialog-actions' + (!isAndroid && (d.actions || []).length > 2 ? ' m-dialog-stacked' : ''))
    for (const b of d.actions || []) {
      const e = el('button', 'm-dialog-action' + (b.s === 'cancel' ? ' m-dialog-cancel' : '') + (b.tone === 'red' ? ' m-dialog-destructive' : ''))
      e.type = 'button'
      e.textContent = b.label ? fmt.textOf(b.label) : ''
      e.title = `action: ${b.a}${b.x ? ' (' + b.x + ')' : ''}`
      if (b.off) e.disabled = true
      e.onclick = (ev) => { ev.stopPropagation(); if (!b.off) ctx.onTap(b.a, b.x || '') }
      acts.append(e)
    }
    box.append(acts)
    scrim.onclick = (ev) => { if (ev.target === scrim) ctx.onTap(d.dismiss, '') }
    scrim.append(box)
    root.append(scrim)
  }

  if (screen.sheet) {
    const sh = screen.sheet
    const scrim = el('div', 'm-dialog-scrim')
    const box = el('div', `m-dialog m-dialog-${isAndroid ? 'android' : 'ios'}`)
    box.setAttribute('role', 'dialog')
    box.dataset.sheetId = sh.id
    box.dataset.dismiss = sh.dismiss
    if (sh.title) box.append(el('div', 'm-dialog-title', fmt.textOf(sh.title)))
    const bodyCol = el('div', 'm-col')
    bodyCol.style.gap = '10px'
    for (const n of sh.body || []) bodyCol.append(renderNode(n))
    box.append(bodyCol)
    if (sh.foot && sh.foot.length > 0) {
      const footCol = el('div', 'm-foot-inline')
      for (const n of sh.foot) footCol.append(renderNode(n))
      box.append(footCol)
    }
    scrim.onclick = (ev) => { if (ev.target === scrim) ctx.onTap(sh.dismiss, '') }
    scrim.append(box)
    root.append(scrim)
  }

  // Alt+Click any rendered node in match-dev web to inspect/copy its Rust file:line source.
  root.addEventListener('click', (ev) => {
    if (!ev.altKey) return
    const target = ev.target?.closest?.('[data-match-src]')
    if (!target) return
    ev.preventDefault()
    ev.stopPropagation()
    const loc = `rust/nav-core/src/${target.dataset.matchSrc}`
    navigator.clipboard?.writeText?.(loc).catch(() => {})
    console.info('[match-dev] source:', loc)
  }, true)

  container.append(root)

  const runMeasures = () => {
    for (const fn of measures) fn()
  }
  requestAnimationFrame(runMeasures)

  const missingKeys = (container.textContent.match(/⟦[^⟧]+⟧/g) || []).length +
    (footContainer ? (footContainer.textContent.match(/⟦[^⟧]+⟧/g) || []).length : 0)
  const missingIcons = container.querySelectorAll('.m-icon-missing').length +
    (footContainer ? footContainer.querySelectorAll('.m-icon-missing').length : 0)

  return { runMeasures, missingKeys, missingIcons }
}
