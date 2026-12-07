// match-dev web: a live dev server that drives the REAL Match UI Rust core
// (wasm), renders screens interactively in a faithful Web Match UI renderer
// with instant live reload, and optionally shows the REAL SwiftUI and Compose
// native renders side by side.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { root, work, buildCore, wasmPath, render, locales } from './match-dev.mjs'
import { handleSFSymbolRequest } from './sf-symbols/sf-symbols.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const webDir = path.join(here, 'web')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

export async function serve({ port }) {
  const clients = new Set()
  const send = (ev) => {
    const payload = 'data: ' + JSON.stringify(ev) + '\n\n'
    for (const c of clients) {
      try { c.write(payload) } catch { clients.delete(c) }
    }
  }

  let building = null
  let core = { ok: true, ms: 0 }
  const rebuild = () => {
    if (building) { building.again = true; return }
    building = { again: false }
    send({ type: 'core_building' })
    setTimeout(() => {
      core = buildCore({ wasm: true })
      const again = building.again
      building = null
      send({ type: 'core', ...core })
      if (again) rebuild()
    }, 60)
  }

  core = buildCore({ wasm: true })

  const debounce = (ms, fn) => {
    let t = null
    return (...args) => {
      clearTimeout(t)
      t = setTimeout(() => fn(...args), ms)
    }
  }
  const watch = (dir, fn) => {
    if (!fs.existsSync(dir)) return
    try {
      fs.watch(dir, { recursive: true }, (_, f) => f && fn(String(f)))
    } catch {
      // Fallback for non-recursive watch environments
    }
  }

  watch(path.join(root, 'rust/nav-core/src'), (f) => f.endsWith('.rs') && rebuild())
  watch(path.join(root, 'rust/match-dev/src'), (f) => f.endsWith('.rs') && rebuild())
  watch(path.join(root, 'Tests/match-fixtures'), debounce(60, (f) => send({ type: 'fixture', file: f })))
  watch(webDir, debounce(50, (f) => send({ type: 'web', file: f })))
  watch(path.join(root, 'Shared/i18n'), debounce(100, (f) => {
    if (f.endsWith('.json')) {
      catalogCache = null
      send({ type: 'catalog', file: f })
    }
    send({ type: 'renderer' })
  }))
  for (const d of ['OnlyTrails/MatchUI', 'android/app/src/main/java/com/onlytrails/ui/match']) {
    watch(path.join(root, d), debounce(120, () => send({ type: 'renderer' })))
  }

  let catalogCache = null
  const getCatalog = () => {
    if (!catalogCache) {
      catalogCache = fs.readFileSync(path.join(root, 'Shared/i18n/catalog.json'))
    }
    return catalogCache
  }

  const json = (res, code, v) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(v))
  }
  const body = (req) => new Promise((ok) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => ok(s)) })

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    try {
      if (url.pathname.startsWith('/__sf/')) {
        if (await handleSFSymbolRequest(req, res, url)) return
      }
      if (url.pathname === '/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        clients.add(res)
        res.write('data: ' + JSON.stringify({ type: 'hello', core }) + '\n\n')
        return req.on('close', () => clients.delete(res))
      }
      if (url.pathname === '/wasm') {
        if (!fs.existsSync(wasmPath)) return json(res, 503, { error: core.error || 'wasm not built yet' })
        res.writeHead(200, { 'content-type': 'application/wasm', 'cache-control': 'no-store' })
        return res.end(fs.readFileSync(wasmPath))
      }
      if (url.pathname === '/catalog') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(getCatalog())
      }
      if (url.pathname === '/schema') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(fs.readFileSync(path.join(root, 'Shared/match-ui-schema.json')))
      }
      if (url.pathname === '/emergency-numbers') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(fs.readFileSync(path.join(root, 'Shared/emergency-numbers.json')))
      }
      if (url.pathname === '/locales') return json(res, 200, locales)
      if (url.pathname === '/fixtures') {
        const ids = fs.readdirSync(path.join(root, 'Tests/match-fixtures'))
          .filter((f) => f.endsWith('.json') && !f.includes('.parity-allow'))
          .map((f) => f.slice(0, -5))
          .sort()
        return json(res, 200, ids)
      }
      const fx = url.pathname.match(/^\/fixture\/([a-z0-9_]+)$/)
      if (fx) {
        const p = path.join(root, 'Tests/match-fixtures', fx[1] + '.json')
        if (req.method === 'PUT') { fs.writeFileSync(p, await body(req)); return json(res, 200, { ok: true }) }
        return json(res, 200, JSON.parse(fs.readFileSync(p, 'utf8')))
      }
      if (url.pathname === '/render' && req.method === 'POST') {
        const { items, opts, lanes } = JSON.parse(await body(req))
        const out = await render(items, opts, lanes || ['ios', 'android'])
        for (const r of Object.values(out)) {
          r.files = (r.files || []).map((f) => '/out/' + path.relative(path.join(work, 'out'), f))
        }
        return json(res, 200, out)
      }
      if (url.pathname.startsWith('/out/')) {
        const p = path.join(work, 'out', path.normalize(url.pathname.slice(5)).replace(/^(\.\.[/\\])+/, ''))
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        return res.end(fs.readFileSync(p))
      }

      // Static files under tools/match-dev/web/
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '')
      const filePath = path.join(webDir, safeRel)
      if (filePath.startsWith(webDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath)
        res.writeHead(200, {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': 'no-store',
        })
        return res.end(fs.readFileSync(filePath))
      }

      res.writeHead(404); res.end('Not found')
    } catch (e) {
      json(res, 500, { error: String(e.message || e) })
    }
  })

  server.listen(port, '127.0.0.1', () => {
    console.log('match-dev web: http://127.0.0.1:' + port + '/')
  })
}
