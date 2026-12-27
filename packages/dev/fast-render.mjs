// Headless batch renderer & DOM/layout auditor powered by the shared
// tools/match-dev/web/ Match UI render engine. Zero native builds required.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { loadMatchConfig } from '../config/index.mjs'
import { handleSFSymbolRequest } from './sf-symbols/sf-symbols.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const cfg = loadMatchConfig()
const root = cfg.appRoot
const webDir = path.join(here, 'web')
// The project's icon table (schema iconGlyphs), as its native apps draw it (web/icons.js reads it).
const iconGlyphs = (() => {
  try {
    const g = JSON.parse(fs.readFileSync(cfg.schema, 'utf8')).iconGlyphs || []
    return Object.fromEntries(g.filter((x) => x.name && x.sf).map((x) => [x.name, x.sf]))
  } catch { return {} }
})()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

function findChrome() {
  const candidates = [
    process.env.MATCH_DEV_CHROME,
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return undefined
}

// Worktrees frequently rely on the same shared tool install as the JSX compiler.
// Resolve first so a broken package reports its real loader error.
export function loadPlaywright(dirs = cfg.esbuildSearchDirs) {
  const req = createRequire(import.meta.url)
  for (const dir of [path.join(root, 'web'), ...dirs]) {
    const candidate = path.join(dir, 'node_modules', 'playwright-core')
    if (fs.existsSync(candidate)) return req(candidate)
  }
  return req('playwright-core')
}

const HARNESS_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="/theme.css" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      background: transparent;
      overflow: visible;
      height: auto;
      display: block;
    }
    #render-root {
      padding: 16px;
      background: var(--m-bg);
      color: var(--m-ink);
      display: block;
      box-sizing: border-box;
    }
  </style>
</head>
<body>
  <script>globalThis.__MATCH_ICON_GLYPHS__ = ${JSON.stringify(iconGlyphs).replace(/</g, '\\u003c')}</script>
  <div id="render-root" class="match-root" data-theme="light" data-platform="ios" data-mode="parity"></div>
  <script type="module">
    import { renderMatchScreen, resetMatchScreenAnim } from '/renderer.js'

    let catalog = null
    async function ensureCatalog() {
      if (catalog) return catalog
      const res = await fetch('/catalog')
      const json = await res.json()
      catalog = json.strings || {}
      return catalog
    }

    window.__renderBatchItem = async (item) => {
      const cat = await ensureCatalog()
      const rootEl = document.getElementById('render-root')
      const width = item.width || 390
      const scheme = item.screen.scheme
      const theme = scheme === 'light' || scheme === 'dark' ? scheme : item.theme || 'light'
      const platform = item.platform || 'ios'
      const slotMode = item.slotMode || 'parity'
      const rtl = !!item.rtl
      const big = !!item.big

      rootEl.style.width = width + 'px'
      rootEl.setAttribute('data-theme', theme)
      rootEl.setAttribute('data-platform', platform)
      rootEl.setAttribute('data-mode', slotMode)
      rootEl.setAttribute('dir', rtl ? 'rtl' : 'ltr')

      resetMatchScreenAnim(rootEl)
      const res = renderMatchScreen(item.screen, {
        catalog: cat,
        locale: item.locale || 'en',
        container: rootEl,
        footContainer: null,
        platform, big,
        slotMode,
        inlineFoot: true,
        hidePeekDivider: slotMode === 'parity',
      })

      if (big && platform === 'android') await document.fonts.ready
      // Wait two animation frames so adaptive measurements settle
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      if (res.runMeasures) res.runMeasures()
      await new Promise((r) => requestAnimationFrame(r))

      // DOM & layout audit
      const rootRect = rootEl.getBoundingClientRect()
      const fullText = rootEl.innerText || rootEl.textContent || ''
      const missingKeys = [...fullText.matchAll(/⟦([^⟧]+)⟧/g)].map((m) => m[1])
      const rawPlaceholders = [...fullText.matchAll(/%(?:\d+\$)?[@dsf]/g)].map((m) => m[0])
      const missingIcons = [...rootEl.querySelectorAll('.m-icon-missing')].map((e) => e.textContent)

      const overflows = []
      const rootRight = rootRect.right + 1.5
      const rootLeft = rootRect.left - 1.5
      for (const el of rootEl.querySelectorAll('.m-text, .m-num, .m-btn, .m-stat, .m-card, .m-chip, .m-tab, .m-choice-item')) {
        const st = getComputedStyle(el)
        if (st.display === 'none' || st.visibility === 'hidden') continue
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        // A maxLines:1 text truncates with an ellipsis on purpose on every
        // platform; that is the design, not an overflow.
        const intentionalEllipsis = st.textOverflow === 'ellipsis' && st.overflowX === 'hidden'
        if (!intentionalEllipsis && el.scrollWidth > el.clientWidth + 2 && st.overflowX !== 'auto' && st.overflowX !== 'scroll') {
          overflows.push({
            cls: el.className,
            src: el.closest('[data-match-src]')?.dataset.matchSrc || null,
            text: (el.textContent || '').trim().slice(0, 48),
            scrollW: Math.round(el.scrollWidth),
            clientW: Math.round(el.clientWidth),
          })
        } else if ((r.right > rootRight || r.left < rootLeft) && !el.closest('.m-hscroll')) {
          const scrollable = el.parentElement?.closest('.m-tabs, .m-hscroll')
          if (scrollable && ['auto', 'scroll'].includes(getComputedStyle(scrollable).overflowX)) continue
          overflows.push({
            cls: el.className,
            src: el.closest('[data-match-src]')?.dataset.matchSrc || null,
            text: (el.textContent || '').trim().slice(0, 48),
            clipPx: Math.round(Math.max(r.right - rootRect.right, rootRect.left - r.left)),
          })
        }
      }

      // A clamped label can fit inside the viewport yet hide most of the action.
      // Record these separately from overflow since some previews deliberately truncate.
      const textIssues = []
      if (big) for (const el of rootEl.querySelectorAll('.m-text, .m-label-single, .m-label-wrap')) {
        const rect = el.getBoundingClientRect()
        if (!rect.height || el.closest('[aria-hidden="true"]')) continue
        const fixed = el.closest('[data-match-h]')
        const type = el.scrollHeight > el.clientHeight + 1 && el.style.webkitLineClamp ? 'clamped'
          : el.classList.contains('m-label-single') && el.scrollWidth > el.clientWidth + 1 ? 'ellipsis'
          : fixed && rect.bottom > fixed.getBoundingClientRect().bottom + 1 ? 'fixed-height'
          : rect.width < 3 * parseFloat(getComputedStyle(el).fontSize) &&
            rect.height > 2.5 * parseFloat(getComputedStyle(el).lineHeight) ? 'narrow' : ''
        if (type) textIssues.push({ type, id: el.closest('[data-match-id]')?.dataset.matchId || '',
          text: el.textContent.slice(0, 60), width: Math.round(rect.width) })
      }

      const stackedRows = rootEl.querySelectorAll('.m-row.m-stacked').length
      const stackedChoices = rootEl.querySelectorAll('.m-choice.m-choice-stacked').length
      const grids = [...rootEl.querySelectorAll('.m-grid')].map((g) => {
        const cols = getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length
        return cols
      })

      const boxes = [...rootEl.querySelectorAll('[data-match-src], [data-match-id]')].map((el) => {
        const r = el.getBoundingClientRect()
        return {
          id: el.dataset.matchId || null,
          src: el.dataset.matchSrc || null,
          x: Math.round(r.left - rootRect.left),
          y: Math.round(r.top - rootRect.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
        }
      })

      return {
        width: Math.round(rootRect.width),
        height: Math.ceil(rootRect.height),
        missingKeys: [...new Set(missingKeys)],
        rawPlaceholders: [...new Set(rawPlaceholders)],
        missingIcons: [...new Set(missingIcons)],
        overflows: overflows.slice(0, 12),
        ...(big ? { textIssues } : {}),
        layout: { stackedRows, stackedChoices, grids, boxes },
      }
    }
  </script>
</body>
</html>
`

function startStaticServer() {
  const catalogFile = path.join(root, 'Shared/i18n/catalog.json')
  const catalogBuf = fs.existsSync(catalogFile) ? fs.readFileSync(catalogFile) : Buffer.from('{"strings":{}}')
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname.startsWith('/__sf/')) {
      if (await handleSFSymbolRequest(req, res, url)) return
    }
    if (url.pathname === '/harness.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(HARNESS_HTML)
    }
    if (url.pathname === '/catalog') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(catalogBuf)
    }
    const safeRel = path.normalize(url.pathname.slice(1)).replace(/^(\.\.[/\\])+/, '')
    const filePath = path.join(webDir, safeRel)
    if (filePath.startsWith(webDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath)
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' })
      return res.end(fs.readFileSync(filePath))
    }
    res.writeHead(404)
    res.end('Not found')
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: /** @type {import('node:net').AddressInfo} */ (server.address()).port })
    })
  })
}

/**
 * Render a batch of Match UI screens headlessly via the shared web render engine.
 * items: [{ name, screenId?, caseName?, screen, locale?, rtl?, theme?, big?, width?, platform?, slotMode? }]
 * @param {any[]} items @param {{ outDir?: string, screenshots?: boolean, scale?: number }} [options]
 */
export async function fastRenderBatch(items, { outDir, screenshots = true, scale = 2 } = {}) {
  const t0 = Date.now()
  if (outDir) fs.mkdirSync(outDir, { recursive: true })
  const { chromium } = loadPlaywright()
  const executablePath = findChrome()
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'],
  })

  const results = []
  let server
  try {
    const host = await startStaticServer()
    server = host.server
    const port = host.port
    const context = await browser.newContext({
      viewport: { width: 1024, height: 4000 },
      deviceScaleFactor: scale,
    })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(String(err)))
    await page.goto(`http://127.0.0.1:${port}/harness.html`, { waitUntil: 'networkidle' })

    for (const item of items) {
      const it0 = Date.now()
      const audit = await page.evaluate((payload) => /** @type {any} */ (window).__renderBatchItem(payload), item)
      let file = null
      if (screenshots && outDir) {
        const safe = item.name.replace(/[^A-Za-z0-9_-]/g, '_')
        file = path.join(outDir, `${safe}.png`)
        const el = await page.$('#render-root')
        await el.screenshot({ path: file })
      }
      const issues = []
      if (audit.missingKeys.length) issues.push(`missingKeys(${audit.missingKeys.join(',')})`)
      if (audit.rawPlaceholders.length) issues.push(`rawPlaceholders(${audit.rawPlaceholders.join(',')})`)
      if (audit.missingIcons.length) issues.push(`missingIcons(${audit.missingIcons.join(',')})`)
      if (audit.overflows.length) issues.push(`overflows(${audit.overflows.length})`)
      results.push({
        name: item.name,
        screenId: item.screenId || '',
        caseName: item.caseName || '',
        platform: item.platform || 'ios',
        theme: item.theme || 'light',
        locale: item.locale || 'en',
        width: item.width || 390,
        big: !!item.big,
        file,
        ms: Date.now() - it0,
        pass: issues.length === 0,
        issues,
        audit,
      })
    }
    if (pageErrors.length) {
      throw new Error('Fast render page errors:\n' + pageErrors.join('\n'))
    }
  } finally {
    server?.close()
    await browser.close()
  }

  const totalMs = Date.now() - t0
  const passed = results.filter((r) => r.pass).length
  const summary = {
    total: results.length,
    passed,
    failed: results.length - passed,
    totalMs,
    avgMs: results.length ? Math.round(totalMs / results.length) : 0,
    results,
  }

  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(summary, null, 2))
    fs.writeFileSync(path.join(outDir, 'index.html'), buildContactSheetHtml(summary, outDir))
  }
  return summary
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

function buildContactSheetHtml(summary, outDir) {
  const cards = summary.results.map((r) => {
    const rel = r.file ? path.relative(outDir, r.file) : ''
    const badge = r.pass
      ? '<span class="ok">PASS</span>'
      : `<span class="fail">FAIL: ${esc(r.issues.join(' · '))}</span>`
    return `<div class="card ${r.pass ? 'pass' : 'bad'}">
      <div class="head">
        <strong>${esc(r.name)}</strong>
        ${badge}
      </div>
      <div class="meta">${esc(r.platform)} · ${esc(r.theme)} · ${esc(r.locale)} · ${r.width}px${r.big ? ' · big' : ''} · ${r.audit.height}px · ${r.ms}ms</div>
      ${rel ? `<img src="${esc(rel)}" loading="lazy" />` : ''}
    </div>`
  }).join('\n')

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Match UI Fast Batch Report (${summary.passed}/${summary.total} passed)</title>
  <style>
    body { margin: 0; padding: 20px; background: #0f1311; color: #edf2ee; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
    header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 18px; border-bottom: 1px solid #28322c; padding-bottom: 12px; }
    h1 { margin: 0; font-size: 18px; }
    .stats { color: #92a197; font-family: ui-monospace, monospace; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; align-items: start; }
    .card { background: #151a17; border: 1px solid #28322c; border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .card.bad { border-color: #ff6b5c; }
    .head { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
    .meta { font: 11px/1.3 ui-monospace, monospace; color: #92a197; }
    .ok { color: #46c98a; font-weight: 700; font-size: 11px; }
    .fail { color: #ff6b5c; font-weight: 700; font-size: 11px; }
    img { width: 100%; border-radius: 10px; border: 1px solid #28322c; display: block; }
  </style>
</head>
<body>
  <header>
    <h1>Match UI Fast Batch Render</h1>
    <div class="stats">${summary.passed}/${summary.total} passed · ${summary.totalMs} ms total (${summary.avgMs} ms/screen)</div>
  </header>
  <div class="grid">${cards}</div>
</body>
</html>`
}
