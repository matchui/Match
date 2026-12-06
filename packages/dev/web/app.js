import { renderMatchScreen } from './renderer.js'

const $ = (id) => document.getElementById(id)
const enc = new TextEncoder()
const dec = new TextDecoder()

const SCREEN_LABELS = {
  help: 'help · SOS & Safety',
  settings: 'settings · Settings & Offline',
  backby: 'backby · Back-By Check-In',
  race: 'race · Race Countdown',
  event_onboarding: 'event_onboarding · Event Onboarding',
  onboarding: 'onboarding · App Onboarding',
  where_am_i: 'where_am_i · Where Am I',
}

let wasm = null
let catalog = {}
let localesMeta = []
let emergencyNumbersRaw = null

let fixture = null
let current = { name: '', part: '', facts: {}, taps: [], config: {} }
let commands = []
let wasmSession = -1
let lastScreen = null
let lastMeasure = null
let nativeSeq = 0

// ── WASM bridge ──────────────────────────────────────────────────────────

async function loadWasm() {
  const res = await fetch('/wasm?t=' + Date.now())
  if (!res.ok) throw new Error('Failed to load WASM: ' + (await res.text()))
  const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {})
  wasm = instance.exports
  wasmSession = -1
}

function put(str) {
  const bytes = enc.encode(str)
  const ptr = wasm.md_alloc(bytes.length)
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes)
  return [ptr, bytes.length]
}

function readOut() {
  return dec.decode(new Uint8Array(wasm.memory.buffer, wasm.md_out_ptr(), wasm.md_out_len()))
}

function replay() {
  const screenId = $('screen').value
  commands = []

  if (!wasm) return fail('WASM core not loaded yet')
  if (wasmSession >= 0) wasm.md_drop(wasmSession)
  wasmSession = wasm.md_new(...put(screenId))
  if (wasmSession < 0) return fail(`Unknown screen id "${screenId}" (registered in match_session.rs?)`)

  // Auto-inject Shared/emergency-numbers.json for the SOS/Help screen unless overridden
  const cfg = { ...(current.config || {}) }
  if (screenId === 'help' && emergencyNumbersRaw && !cfg.numbers) {
    cfg.numbers = emergencyNumbersRaw
  }
  for (const [k, v] of Object.entries(cfg)) {
    if (!wasm.md_config(wasmSession, ...put(k), ...put(v))) {
      return fail(`config "${k}" refused: ` + readOut())
    }
  }
  if (!wasm.md_update(wasmSession, ...put(JSON.stringify(current.facts || {})))) {
    return fail('facts refused: ' + readOut())
  }
  for (const [a, x] of current.taps || []) {
    if (!wasm.md_tap(wasmSession, ...put(a), ...put(x))) {
      commands.push({ _unhandled: true, action: a, arg: x })
    }
    drainWasm()
  }
  return true
}

function drainWasm() {
  wasm.md_drain(wasmSession)
  const raw = readOut()
  if (!raw) return
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) commands.push(...parsed)
  } catch {
    commands.push({ _raw: raw })
  }
}

function getScreen() {
  wasm.md_screen(wasmSession, ...put(current.part || ''))
  return JSON.parse(readOut())
}

function handleTap(action, arg = '') {
  current.taps.push([action, arg])
  if (!wasm.md_tap(wasmSession, ...put(action), ...put(arg))) {
    commands.push({ _unhandled: true, action, arg })
  }
  drainWasm()
  draw()
}

// ── Rendering & UI updates ───────────────────────────────────────────────

function tapsOf(node, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) { node.forEach((n) => tapsOf(n, acc)); return acc }
  if (node.a && node.t !== 'choice' && node.t !== 'tabs') {
    acc.push([node.a, node.x || ''])
  }
  if (node.t === 'menu') {
    for (const i of node.items || []) if (i.a) acc.push([i.a, i.x || ''])
  }
  if (node.t === 'choice' || node.t === 'tabs') {
    for (const i of node.items || []) acc.push([node.a, i.x || ''])
  }
  for (const k of ['lead', 'peek', 'body', 'foot', 'c', 'btns']) {
    if (node[k]) tapsOf(node[k], acc)
  }
  return acc
}

function applyViewportSettings() {
  const width = Number($('width').value) || 390
  const theme = $('theme').value
  const platform = $('platform')?.value || 'ios'
  const big = $('big').checked
  const locCode = $('locale').value
  const loc = localesMeta.find((l) => l.code === locCode)
  const rtl = loc?.dir === 'rtl'

  const frame = $('device-frame')
  frame.style.width = (width + 20) + 'px'

  const root = $('match-root')
  root.setAttribute('data-theme', theme)
  root.setAttribute('data-platform', platform)
  root.setAttribute('dir', rtl ? 'rtl' : 'ltr')
  root.style.setProperty('--m-scale', big ? (platform === 'android' ? '1.85' : '1.65') : '1')

  $('lane-web-meta').textContent = `${platform} · ${width}px · ${theme} · ${locCode}${big ? ' · big' : ''}`
}

function draw() {
  $('err').textContent = ''
  applyViewportSettings()

  const t0 = performance.now()
  const screen = getScreen()
  lastScreen = screen

  const platform = $('platform')?.value || 'ios'
  const slotMode = $('parity-slots')?.checked ? 'parity' : 'rich'
  const res = renderMatchScreen(screen, {
    catalog,
    locale: $('locale').value,
    onTap: handleTap,
    container: $('web-viewport'),
    footContainer: $('web-foot'),
    platform,
    slotMode,
    hidePeekDivider: slotMode === 'parity',
  })
  lastMeasure = res.runMeasures

  const elapsed = (performance.now() - t0).toFixed(1)
  const warnBits = []
  if (res.missingKeys) warnBits.push(`${res.missingKeys} missing keys`)
  if (res.missingIcons) warnBits.push(`${res.missingIcons} missing icons`)
  setStatus(
    warnBits.length ? `${elapsed} ms · ${warnBits.join(', ')}` : `rendered in ${elapsed} ms`,
    warnBits.length > 0 ? 'error' : 'ok',
  )

  // Update inspector panels
  renderInspector(screen)

  // Optional native PNG lanes
  drawNativeLanes(screen)
}

function renderInspector(screen) {
  // Taps
  const tapsEl = $('taps')
  tapsEl.textContent = ''
  const seen = new Set()
  for (const [a, x] of tapsOf(screen)) {
    const key = a + '|' + x
    if (seen.has(key)) continue
    seen.add(key)
    const b = document.createElement('button')
    b.className = 'tap-chip'
    b.textContent = x ? `${a} · ${x}` : a
    b.onclick = () => handleTap(a, x)
    tapsEl.append(b)
  }

  $('tap-history').textContent = current.taps.length
    ? current.taps.map(([a, x], i) => `${i + 1}. ${a}${x ? `(${x})` : ''}`).join('\n')
    : 'No taps yet — click directly inside the phone preview.'

  // Commands
  $('cmd-count').textContent = String(commands.length)
  const cmdEl = $('cmds')
  cmdEl.textContent = ''
  if (!commands.length) {
    const d = document.createElement('div')
    d.className = 'cmd-empty'
    d.textContent = 'No commands emitted yet.'
    cmdEl.append(d)
  } else {
    for (const c of [...commands].reverse()) {
      const item = document.createElement('div')
      item.className = 'cmd-item'
      const name = c.c || (c._unhandled ? 'unhandled' : 'cmd')
      item.innerHTML = `<span class="cmd-name">${name}</span>\n${JSON.stringify(c, null, 2)}`
      cmdEl.append(item)
    }
  }

  // Tree JSON
  $('tree-json').textContent = JSON.stringify(screen, null, 2)
}

async function drawNativeLanes(screen) {
  const lanes = []
  if ($('lane-ios').checked) lanes.push('ios')
  if ($('lane-android').checked) lanes.push('android')

  const host = $('native-lanes')
  if (!lanes.length) {
    host.textContent = ''
    return
  }

  const my = ++nativeSeq
  const theme = $('theme').value
  const opts = {
    locale: $('locale').value,
    dark: theme !== 'light',
    cockpit: theme === 'cockpit',
    big: $('big').checked,
    width: Number($('width').value) || 390,
  }
  try {
    const r = await (await fetch('/render', {
      method: 'POST',
      body: JSON.stringify({ items: [{ name: $('screen').value + '-live', screen }], opts, lanes }),
    })).json()
    if (my !== nativeSeq) return
    if (r.error) return fail(r.error)
    host.textContent = ''
    for (const [lane, v] of Object.entries(r)) {
      const col = document.createElement('div')
      col.className = 'lane-col'
      const head = document.createElement('div')
      head.className = 'lane-head'
      head.innerHTML = `<span>${lane === 'ios' ? 'iOS · SwiftUI' : 'Android · Compose'}</span><span class="lane-badge">${v.ms ?? '?'} ms</span>`
      col.append(head)
      if (v.error) {
        const pre = document.createElement('pre')
        pre.className = 'stage-error'
        pre.textContent = v.error
        col.append(pre)
      }
      for (const f of v.files || []) {
        const img = new Image()
        img.className = 'native-img'
        img.style.width = opts.width + 'px'
        img.src = f + '?' + Date.now()
        col.append(img)
      }
      host.append(col)
    }
  } catch (e) {
    if (my === nativeSeq) fail('Native render failed: ' + e.message)
  }
}

function setStatus(msg, state = 'ok') {
  $('status').textContent = msg
  $('status').classList.toggle('bad', state === 'error')
  const dot = $('live-dot')
  dot.classList.toggle('building', state === 'building')
  dot.classList.toggle('error', state === 'error')
}

function fail(msg) {
  $('err').textContent = msg
  setStatus('error', 'error')
  return false
}

// ── Fixture & URL state ──────────────────────────────────────────────────

function syncUrl() {
  const q = new URLSearchParams()
  q.set('screen', $('screen').value)
  if ($('case').value) q.set('case', $('case').value)
  q.set('theme', $('theme').value)
  q.set('locale', $('locale').value)
  q.set('width', $('width').value)
  if ($('big').checked) q.set('big', '1')
  history.replaceState(null, '', '?' + q.toString())
}

async function loadFixture(preferredCase) {
  const id = $('screen').value
  fixture = await (await fetch('/fixture/' + id + '?t=' + Date.now())).json()
  const prev = preferredCase || $('case').value
  $('case').textContent = ''
  for (const c of fixture.cases) {
    $('case').append(new Option(c.name, c.name))
  }
  if (fixture.cases.some((c) => c.name === prev)) $('case').value = prev
  pickCase()
}

function pickCase() {
  const c = fixture.cases.find((x) => x.name === $('case').value) || fixture.cases[0]
  current = JSON.parse(JSON.stringify({ ...c, taps: c.taps || [] }))
  $('facts').value = JSON.stringify(current.facts, null, 2)
  syncUrl()
  if (replay()) draw()
}

// ── Live reload SSE ──────────────────────────────────────────────────────

function connectLiveReload() {
  const es = new EventSource('/events')
  es.onmessage = async (e) => {
    const ev = JSON.parse(e.data)
    if (ev.type === 'core_building') {
      setStatus('rebuilding rust wasm…', 'building')
    } else if (ev.type === 'core') {
      if (!ev.ok) return fail('Rust core failed to build:\n' + ev.error)
      await loadWasm()
      setStatus(`wasm rebuilt in ${ev.ms} ms`, 'ok')
      if (replay()) draw()
    } else if (ev.type === 'fixture') {
      await loadFixture()
    } else if (ev.type === 'catalog') {
      const cat = await (await fetch('/catalog?t=' + Date.now())).json()
      catalog = cat.strings || {}
      setStatus('i18n catalog reloaded', 'ok')
      draw()
    } else if (ev.type === 'web') {
      if (ev.file && ev.file.endsWith('.css')) {
        const link = $('theme-css')
        link.href = '/theme.css?t=' + Date.now()
        setStatus('CSS hot-reloaded', 'ok')
        setTimeout(() => lastMeasure && lastMeasure(), 60)
      } else {
        location.reload()
      }
    } else if (ev.type === 'renderer') {
      if ($('lane-ios').checked || $('lane-android').checked) drawNativeLanes(lastScreen)
    }
  }
  es.onerror = () => setStatus('live reload reconnecting…', 'building')
}

// ── Boot ─────────────────────────────────────────────────────────────────

async function init() {
  setStatus('loading core & catalog…', 'building')
  const [catRes, locRes, fxRes, emRes] = await Promise.all([
    fetch('/catalog').then((r) => r.json()),
    fetch('/locales').then((r) => r.json()),
    fetch('/fixtures').then((r) => r.json()),
    fetch('/emergency-numbers').then((r) => r.ok ? r.text() : null).catch(() => null),
    loadWasm().catch((e) => { fail(e.message) }),
  ])

  catalog = catRes.strings || {}
  localesMeta = locRes || []
  emergencyNumbersRaw = emRes

  // Populate screens: put help (SOS) and trail_details right at the top for fast access
  const allScreens = [...new Set(['help', ...fxRes])]
  for (const id of allScreens) {
    $('screen').append(new Option(SCREEN_LABELS[id] || id, id))
  }
  for (const l of localesMeta) {
    $('locale').append(new Option(l.code, l.code))
  }

  // Restore query params
  const q = new URLSearchParams(location.search)
  if (q.get('screen') && allScreens.includes(q.get('screen'))) $('screen').value = q.get('screen')
  if (q.get('theme')) $('theme').value = q.get('theme')
  if (q.get('locale') && localesMeta.some((l) => l.code === q.get('locale'))) $('locale').value = q.get('locale')
  if (q.get('width')) $('width').value = q.get('width')
  if (q.get('big') === '1') $('big').checked = true

  // Controls
  $('screen').onchange = () => loadFixture()
  $('case').onchange = pickCase
  $('reset').onclick = pickCase
  $('undo-tap').onclick = () => {
    if (!current.taps.length) return
    current.taps.pop()
    if (replay()) draw()
  }
  for (const id of ['platform', 'theme', 'locale', 'width', 'big', 'parity-slots']) {
    if ($(id)) $(id).onchange = () => { syncUrl(); draw() }
  }
  for (const id of ['lane-ios', 'lane-android']) {
    $(id).onchange = () => lastScreen && drawNativeLanes(lastScreen)
  }

  $('toggle-inspector').onclick = () => {
    const ws = $('workspace')
    const hidden = ws.classList.toggle('inspector-hidden')
    $('toggle-inspector').classList.toggle('active', !hidden)
    setTimeout(() => lastMeasure && lastMeasure(), 80)
  }

  // Inspector tabs
  for (const btn of document.querySelectorAll('.inspector-tabs button')) {
    btn.onclick = () => {
      document.querySelectorAll('.inspector-tabs button').forEach((b) => b.classList.remove('active'))
      document.querySelectorAll('.inspector-pane').forEach((p) => p.classList.remove('active'))
      btn.classList.add('active')
      $('pane-' + btn.dataset.tab).classList.add('active')
    }
  }

  $('apply').onclick = () => {
    try {
      current.facts = JSON.parse($('facts').value)
    } catch (e) {
      return fail('Facts JSON error: ' + e.message)
    }
    if (replay()) draw()
  }

  $('save').onclick = async () => {
    const i = fixture.cases.findIndex((c) => c.name === current.name)
    const name = prompt('Case name (an existing name overwrites it)', current.name)
    if (!name) return
    const c = { ...current, name }
    const j = fixture.cases.findIndex((x) => x.name === name)
    if (j >= 0) fixture.cases[j] = c
    else fixture.cases.splice(i + 1, 0, c)
    await fetch('/fixture/' + $('screen').value, {
      method: 'PUT',
      body: JSON.stringify(fixture, null, 2) + '\n',
    })
    setStatus(`saved case "${name}" to fixture`, 'ok')
  }

  $('copy-tree').onclick = () => {
    navigator.clipboard?.writeText($('tree-json').textContent)
    setStatus('copied Screen JSON', 'ok')
  }

  connectLiveReload()
  await loadFixture(q.get('case'))
}

init().catch((e) => fail(String(e.stack || e)))
