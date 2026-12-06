// Rich dev-mode slot renderers for Match UI Node::Slot / Node::Native.
// These give SOS, Trail Details, Cockpit, Settings, Race, and Radio screens
// realistic, interactive visual previews on the web without needing native
// MapLibre / CoreMotion / Audio engines.

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function compassDial(slot, textOf) {
  const deg = Math.round(((slot.n ?? 38) % 360 + 360) % 360)
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const cardinal = dirs[Math.round(deg / 45) % 8]
  const label = slot.label ? textOf(slot.label) : 'Bearing to trailhead'

  const card = el('div', 'm-slot-card slot-compass')
  card.innerHTML = `
    <svg width="74" height="74" viewBox="0 0 80 80" aria-hidden="true" style="flex:none">
      <circle cx="40" cy="40" r="35" fill="none" style="stroke: var(--m-line)" stroke-width="2"/>
      <circle cx="40" cy="40" r="28" fill="none" style="stroke: var(--m-line)" stroke-width="1" stroke-dasharray="2 3"/>
      <text x="40" y="13" text-anchor="middle" font-size="8" font-weight="800" style="fill: var(--m-red)">N</text>
      <text x="69" y="43" text-anchor="middle" font-size="7.5" font-weight="700" style="fill: var(--m-dim)">E</text>
      <text x="40" y="72" text-anchor="middle" font-size="7.5" font-weight="700" style="fill: var(--m-dim)">S</text>
      <text x="11" y="43" text-anchor="middle" font-size="7.5" font-weight="700" style="fill: var(--m-dim)">W</text>
      <g transform="rotate(${deg} 40 40)">
        <polygon points="40,14 45,40 40,36 35,40" style="fill: var(--m-green)"/>
        <polygon points="40,66 44,40 40,44 36,40" style="fill: var(--m-dim)" opacity="0.45"/>
        <circle cx="40" cy="40" r="3.5" style="fill: var(--m-ink)"/>
      </g>
    </svg>
    <div class="m-col" style="gap:3px;min-width:0;flex:1">
      <div class="m-t-eyebrow">${label}</div>
      <div class="m-t-value">${deg}° ${cardinal}</div>
      <div class="m-t-caption">${slot.state || 'Magnetic heading'}</div>
    </div>
    <span class="m-slot-tag">compass_dial</span>
  `
  return card
}

function cellBars(slot, textOf) {
  const level = Math.max(0, Math.min(4, Math.round(slot.n ?? 2)))
  const wrap = el('div', 'slot-cell')
  wrap.title = slot.label ? textOf(slot.label) : `Cell signal: ${level}/4`
  const heights = [6, 10, 14, 18]
  heights.forEach((h, i) => {
    const bar = el('span', 'slot-cell-bar' + (i < level ? (level <= 1 ? ' warn' : ' on') : ''))
    bar.style.height = h + 'px'
    wrap.append(bar)
  })
  const txt = el('span', 'm-t-caption', slot.state || (level === 0 ? 'No signal' : `${level}/4`))
  txt.style.marginInlineStart = '6px'
  wrap.append(txt)
  return wrap
}

function trailMapCard(slot, textOf) {
  const card = el('div', 'm-slot-card')
  const title = slot.label ? textOf(slot.label) : 'Topographic preview'
  card.innerHTML = `
    <svg viewBox="0 0 360 176" style="width:100%;height:176px;display:block" aria-label="${title}">
      <defs>
        <linearGradient id="otMapBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style="stop-color: var(--m-sunken)"/>
          <stop offset="100%" style="stop-color: var(--m-bg)"/>
        </linearGradient>
      </defs>
      <rect width="360" height="176" fill="url(#otMapBg)"/>
      <!-- Contour lines -->
      <g fill="none" style="stroke: var(--m-line)" stroke-width="1">
        <path d="M-10,145 C45,120 95,155 155,115 C215,75 270,108 370,72"/>
        <path d="M-10,122 C52,95 104,128 164,88 C222,50 278,84 370,48"/>
        <path d="M-10,96 C58,72 114,98 175,60 C234,24 290,56 370,26"/>
        <path d="M18,178 C78,150 130,170 198,136 C265,102 315,128 370,106"/>
        <ellipse cx="268" cy="54" rx="52" ry="26" opacity="0.65"/>
        <ellipse cx="268" cy="54" rx="30" ry="14" opacity="0.8"/>
      </g>
      <!-- Trail route halo + line -->
      <path d="M44,136 C76,126 98,108 128,112 C158,116 176,82 208,74 C242,66 254,48 274,52 C294,56 312,86 292,108 C272,130 226,136 184,132"
        fill="none" style="stroke: var(--m-bg)" stroke-width="7" stroke-linecap="round" opacity="0.85"/>
      <path d="M44,136 C76,126 98,108 128,112 C158,116 176,82 208,74 C242,66 254,48 274,52 C294,56 312,86 292,108 C272,130 226,136 184,132"
        fill="none" style="stroke: var(--m-green)" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Start pin -->
      <circle cx="44" cy="136" r="6" style="fill: var(--m-green); stroke: var(--m-raised)" stroke-width="2.5"/>
      <!-- Summit marker -->
      <g transform="translate(274,52)">
        <circle r="7" style="fill: var(--m-amber); stroke: var(--m-raised)" stroke-width="2"/>
        <path d="M-3,2 L0,-3 L3,2 Z" fill="#16120a"/>
      </g>
      <!-- Scale bar -->
      <g transform="translate(14,156)">
        <line x1="0" y1="0" x2="54" y2="0" style="stroke: var(--m-dim)" stroke-width="1.5"/>
        <line x1="0" y1="-3" x2="0" y2="3" style="stroke: var(--m-dim)" stroke-width="1.5"/>
        <line x1="54" y1="-3" x2="54" y2="3" style="stroke: var(--m-dim)" stroke-width="1.5"/>
        <text x="60" y="3" font-size="9" font-family="ui-monospace, monospace" style="fill: var(--m-dim)">500 m</text>
      </g>
    </svg>
    <span class="m-slot-tag">${slot.slot}</span>
  `
  return card
}

function elevationProfile(slot) {
  const pts = [
    410, 425, 460, 488, 535, 590, 640, 710, 765, 845,
    920, 980, 1065, 1140, 1185, 1210, 1175, 1090, 995, 910,
    830, 745, 670, 595, 515, 455, 415,
  ]
  const totalKm = slot.n || 11.4
  const minE = Math.min(...pts)
  const maxE = Math.max(...pts)
  const w = 320, h = 96, padT = 8, padB = 18

  const xAt = (i) => (i / (pts.length - 1)) * w
  const yAt = (e) => padT + (1 - (e - minE) / Math.max(1, maxE - minE)) * (h - padT - padB)

  const line = pts.map((e, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(e).toFixed(1)}`).join(' ')
  const area = `${line} L${w},${h - padB} L0,${h - padB} Z`

  const card = el('div', 'm-slot-card slot-elev-wrap')
  const head = el('div', 'slot-elev-head')
  const left = el('span', '', `${minE} m – ${maxE} m`)
  const readout = el('span', 'slot-elev-val', `Hover profile · ${totalKm.toFixed(1)} km`)
  head.append(left, readout)

  const svgNS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  svg.setAttribute('class', 'slot-elev-svg')
  svg.innerHTML = `
    <defs>
      <linearGradient id="otElevGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" style="stop-color: var(--m-steep-0)"/>
        <stop offset="32%" style="stop-color: var(--m-steep-2)"/>
        <stop offset="56%" style="stop-color: var(--m-steep-3)"/>
        <stop offset="76%" style="stop-color: var(--m-steep-1)"/>
        <stop offset="100%" style="stop-color: var(--m-steep-0)"/>
      </linearGradient>
    </defs>
    <line x1="0" y1="${h - padB}" x2="${w}" y2="${h - padB}" style="stroke: var(--m-line)" stroke-width="1"/>
    <path d="${area}" fill="url(#otElevGrad)" opacity="0.22"/>
    <path d="${line}" fill="none" stroke="url(#otElevGrad)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <line class="elev-cursor" x1="0" y1="${padT}" x2="0" y2="${h - padB}" style="stroke: var(--m-ink)" stroke-width="1" stroke-dasharray="2 2" opacity="0"/>
    <circle class="elev-dot" cx="0" cy="0" r="4" style="fill: var(--m-green); stroke: var(--m-raised)" stroke-width="2" opacity="0"/>
    <text x="0" y="${h - 4}" font-size="8.5" font-family="ui-monospace, monospace" style="fill: var(--m-caption)">0 km</text>
    <text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="8.5" font-family="ui-monospace, monospace" style="fill: var(--m-caption)">${(totalKm / 2).toFixed(1)} km</text>
    <text x="${w}" y="${h - 4}" text-anchor="end" font-size="8.5" font-family="ui-monospace, monospace" style="fill: var(--m-caption)">${totalKm.toFixed(1)} km</text>
  `

  const cursor = svg.querySelector('.elev-cursor')
  const dot = svg.querySelector('.elev-dot')
  svg.addEventListener('pointermove', (ev) => {
    const rect = svg.getBoundingClientRect()
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)))
    const idx = Math.round(frac * (pts.length - 1))
    const cx = xAt(idx), cy = yAt(pts[idx])
    cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('opacity', '0.6')
    dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('opacity', '1')
    readout.textContent = `${(frac * totalKm).toFixed(1)} km · ${pts[idx]} m`
  })
  svg.addEventListener('pointerleave', () => {
    cursor.setAttribute('opacity', '0')
    dot.setAttribute('opacity', '0')
    readout.textContent = `Hover profile · ${totalKm.toFixed(1)} km`
  })

  card.append(head, svg)
  return card
}

function weatherForecast() {
  const card = el('div', 'm-slot-card slot-weather')
  card.innerHTML = `
    <div class="slot-weather-now">
      <span class="slot-weather-temp">22°C</span>
      <div class="m-col" style="gap:1px;flex:1">
        <div class="m-t-body">Partly cloudy</div>
        <div class="m-t-caption">Wind 9 km/h · Ridge breeze</div>
      </div>
      <span style="font-size:24px" aria-hidden="true">⛅</span>
    </div>
    <div class="slot-weather-days">
      <div class="slot-weather-day"><b>Today</b><span>⛅</span><span>24° / 15°</span><span style="color:var(--m-blue)">20%</span></div>
      <div class="slot-weather-day"><b>Tomorrow</b><span>☀️</span><span>26° / 16°</span><span style="color:var(--m-dim)">5%</span></div>
      <div class="slot-weather-day"><b>Sun</b><span>🌦</span><span>21° / 14°</span><span style="color:var(--m-blue)">55%</span></div>
      <div class="slot-weather-day"><b>Mon</b><span>⛅</span><span>23° / 15°</span><span style="color:var(--m-dim)">10%</span></div>
    </div>
    <div class="m-t-caption">Open-Meteo · Trailhead elevation</div>
    <span class="m-slot-tag">weather_forecast</span>
  `
  return card
}

function photosStrip(slot) {
  const strip = el('div', 'slot-photos')
  const scenes = [
    { label: 'Summit ridge', bg: 'linear-gradient(155deg,#2c5e4f,#17332b)', peak: '#46c98a' },
    { label: 'Pine switchbacks', bg: 'linear-gradient(155deg,#3a5a40,#1c2e22)', peak: '#8cb22a' },
    { label: 'Waterfall crossing', bg: 'linear-gradient(155deg,#2b4c6f,#15283d)', peak: '#5ba8ff' },
    { label: 'Golden hour', bg: 'linear-gradient(155deg,#6f482b,#2e1d12)', peak: '#e0a94a' },
  ]
  scenes.forEach((s) => {
    const tile = el('div', 'slot-photo-tile')
    tile.style.background = s.bg
    tile.innerHTML = `
      <svg viewBox="0 0 116 82" style="width:100%;height:100%;display:block">
        <path d="M0,62 L32,32 L58,52 L84,22 L116,54 L116,82 L0,82 Z" fill="${s.peak}" opacity="0.32"/>
        <path d="M0,72 L44,44 L76,62 L116,38 L116,82 L0,82 Z" fill="#000" opacity="0.28"/>
        <text x="8" y="73" font-size="9" font-weight="600" fill="#fff" opacity="0.92">${s.label}</text>
      </svg>
    `
    strip.append(tile)
  })
  return strip
}

function offlineStorageBar() {
  const wrap = el('div', 'slot-storage-track')
  wrap.innerHTML = `
    <div style="width:12%;background:var(--m-violet)"></div>
    <div style="width:78%;background:var(--m-blue)"></div>
    <div style="width:10%;background:var(--m-amber)"></div>
  `
  return wrap
}

function raceDial(slot, textOf) {
  const card = el('div', 'm-slot-card')
  card.style.padding = '18px 16px'
  card.style.display = 'grid'
  card.style.placeItems = 'center'

  const clock = slot.label ? textOf(slot.label) : '00:00'
  const frac = Math.max(0, Math.min(1, slot.n ?? 0))
  const r = 62
  const circ = 2 * Math.PI * r
  const dash = Math.max(8, frac * circ)
  const stateMap = {
    count: { label: 'COUNTDOWN', color: 'var(--m-green)' },
    final10: { label: 'FINAL 10S', color: 'var(--m-amber)' },
    go: { label: 'GO!', color: 'var(--m-green)' },
    away: { label: 'AWAY FROM START', color: 'var(--m-amber)' },
    finding: { label: 'FINDING GPS', color: 'var(--m-dim)' },
    started: { label: 'STARTED', color: 'var(--m-red)' },
  }
  const st = stateMap[slot.state] || { label: (slot.state || 'COUNTDOWN').toUpperCase(), color: 'var(--m-green)' }

  card.innerHTML = `
    <svg width="156" height="156" viewBox="0 0 156 156" aria-label="${clock}">
      <circle cx="78" cy="78" r="${r}" fill="none" style="stroke: var(--m-line)" stroke-width="8"/>
      <circle cx="78" cy="78" r="${r}" fill="none" style="stroke: ${st.color}" stroke-width="8"
        stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 78 78)"/>
      <text x="78" y="76" text-anchor="middle" font-size="25" font-weight="800"
        font-family="-apple-system, system-ui, sans-serif" style="fill: var(--m-ink); font-variant-numeric: tabular-nums">${clock}</text>
      <text x="78" y="96" text-anchor="middle" font-size="9" font-weight="700" letter-spacing="0.06em"
        style="fill: var(--m-dim)">${st.label}</text>
    </svg>
    <span class="m-slot-tag">${slot.slot}</span>
  `
  return card
}

function sized(el, slot) {
  const box = Array.isArray(slot.box) ? slot.box : []
  const w = Number(box[0] || 0)
  const h = Number(box[1] || 0)
  if (w > 0) {
    el.style.width = w + 'px'
    el.style.minWidth = w + 'px'
    el.style.maxWidth = w + 'px'
    el.style.flex = '0 0 auto'
  } else if (box.length) {
    el.style.width = '100%'
    el.style.minWidth = '0'
  }
  if (h > 0) {
    el.style.height = h + 'px'
    el.style.minHeight = h + 'px'
    el.style.maxHeight = h + 'px'
    el.style.overflow = 'hidden'
  }
  return el
}

export function renderSlot(slot, ctx) {
  const name = slot.slot || ''
  if (ctx?.slotMode === 'parity') {
    return sized(el('div', 'm-slot-parity', `slot: ${name}`), slot)
  }
  if (name === 'compass_dial') return sized(compassDial(slot, ctx.textOf), slot)
  if (name === 'cell_bars') return sized(cellBars(slot, ctx.textOf), slot)
  if (name === 'trail_map_card') return sized(trailMapCard(slot, ctx.textOf), slot)
  if (name === 'elevation_profile' || name === 'elevation') return sized(elevationProfile(slot), slot)
  if (name === 'weather_forecast') return sized(weatherForecast(), slot)
  if (name === 'photos') return sized(photosStrip(slot), slot)
  if (name === 'offline_storage_bar') return sized(offlineStorageBar(), slot)
  if (name === 'race_dial') return sized(raceDial(slot, ctx.textOf), slot)

  const bits = [
    slot.label && ctx.textOf(slot.label),
    slot.state,
    slot.x,
    slot.n != null ? 'n=' + slot.n : null,
  ].filter(Boolean)
  return sized(el('div', 'm-slot-fallback', `slot: ${name}${bits.length ? ' · ' + bits.join(' · ') : ''}`), slot)
}
