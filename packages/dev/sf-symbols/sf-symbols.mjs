// On-demand SF Symbol rasterizer for local development renderers.
// Glyphs are produced by the developer's macOS installation at request time;
// no symbol bitmaps are committed or shipped.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const swiftSource = path.join(here, 'sf-symbols.swift')
const weights = new Set(['ultralight', 'thin', 'light', 'regular', 'medium', 'semibold', 'bold', 'heavy', 'black'])
const nameRe = /^[a-z0-9]+(\.[a-z0-9]+)*$/

let service = null
let unavailable = false
let loggedFailure = false

function logOnce(message) {
  if (!loggedFailure) {
    console.warn(`sf-symbols unavailable: ${message}`)
    loggedFailure = true
  }
}

function cacheRoot() {
  return path.join(os.homedir(), 'Library', 'Caches', 'match')
}

function compileHelper() {
  if (process.platform !== 'darwin') throw new Error('SF Symbols require macOS')
  const source = fs.readFileSync(swiftSource)
  const hash = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)
  const dir = path.join(cacheRoot(), `sf-symbols-${hash}`)
  const bin = path.join(dir, 'sf-symbols')
  if (!fs.existsSync(bin)) {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${bin}.tmp-${process.pid}`
    const r = spawnSync('xcrun', ['swiftc', '-O', swiftSource, '-o', tmp], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'swiftc failed').trim())
    fs.renameSync(tmp, bin)
  }
  return bin
}

class SFSymbolService {
  constructor() {
    this.bin = compileHelper()
    this.child = null
    this.buffer = ''
    this.pending = []
    this.queue = Promise.resolve()
  }

  ensureChild() {
    if (this.child && !this.child.killed) return this.child
    this.child = spawn(this.bin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.buffer = ''
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk
      for (;;) {
        const idx = this.buffer.indexOf('\n')
        if (idx < 0) break
        const line = this.buffer.slice(0, idx)
        this.buffer = this.buffer.slice(idx + 1)
        const req = this.pending.shift()
        if (!req) continue
        try { req.resolve(JSON.parse(line)) } catch (e) { req.reject(e) }
      }
    })
    this.child.on('error', (e) => this.failAll(e))
    this.child.on('exit', (code) => {
      if (code !== 0) this.failAll(new Error(`helper exited with status ${code}`))
    })
    return this.child
  }

  failAll(error) {
    for (const req of this.pending.splice(0)) req.reject(error)
  }

  request(payload) {
    const run = () => new Promise((resolve, reject) => {
      const child = this.ensureChild()
      this.pending.push({ resolve, reject })
      child.stdin.write(JSON.stringify(payload) + '\n', (err) => {
        if (err) reject(err)
      })
    })
    const out = this.queue.then(run, run)
    this.queue = out.catch(() => {})
    return out
  }
}

function getService() {
  if (unavailable) return null
  if (!service) {
    try { service = new SFSymbolService() } catch (e) {
      unavailable = true
      logOnce(e.message || String(e))
      return null
    }
  }
  return service
}

function send(res, status, headers, body) {
  res.writeHead(status, headers)
  res.end(body)
}

function badRequest(res, message) {
  send(res, 400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, message)
}

function notFound(res) {
  send(res, 404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, 'SF Symbol not available')
}

function pngCachePaths(key) {
  const digest = crypto.createHash('sha256').update(key).digest('hex')
  const dir = path.join(cacheRoot(), 'sf-symbols-png')
  return { dir, png: path.join(dir, `${digest}.png`), meta: path.join(dir, `${digest}.json`) }
}

export function isSFSymbolPath(pathname) {
  return pathname.startsWith('/__sf/') && pathname.endsWith('.png')
}

export async function handleSFSymbolRequest(req, res, url) {
  if (req.method !== 'GET' || !isSFSymbolPath(url.pathname)) return false

  const name = decodeURIComponent(url.pathname.slice('/__sf/'.length, -'.png'.length))
  const pt = Number(url.searchParams.get('pt') || '18')
  const weight = url.searchParams.get('weight') || 'semibold'
  const scale = Number(url.searchParams.get('scale') || '3')
  if (!nameRe.test(name)) return badRequest(res, 'invalid symbol name'), true
  if (!Number.isFinite(pt) || pt < 1 || pt > 200) return badRequest(res, 'invalid pt'), true
  if (!weights.has(weight)) return badRequest(res, 'invalid weight'), true
  if (!Number.isFinite(scale) || scale < 1 || scale > 6) return badRequest(res, 'invalid scale'), true

  const svc = getService()
  if (!svc) return notFound(res), true

  const cacheKey = JSON.stringify({ name, pt, weight, scale })
  const cache = pngCachePaths(cacheKey)
  let png = null
  let meta = null
  try {
    png = fs.readFileSync(cache.png)
    meta = JSON.parse(fs.readFileSync(cache.meta, 'utf8'))
  } catch {
    // Cache miss: rasterise on the developer's Mac.
  }

  if (!png || !meta) {
    let out
    try {
      out = await svc.request({ name, pt, weight, scale })
    } catch (e) {
      logOnce(e.message || String(e))
      return notFound(res), true
    }
    if (!out?.ok || typeof out.png !== 'string') return notFound(res), true
    png = Buffer.from(out.png, 'base64')
    meta = { w: Number(out.w), h: Number(out.h) }
    try {
      fs.mkdirSync(cache.dir, { recursive: true })
      fs.writeFileSync(cache.png, png)
      fs.writeFileSync(cache.meta, JSON.stringify(meta))
    } catch {
      // Serving still works when the disk cache is read-only.
    }
  }

  send(res, 200, {
    'content-type': 'image/png',
    'cache-control': 'public, max-age=31536000, immutable',
    'x-sf-width': String(meta.w),
    'x-sf-height': String(meta.h),
  }, png)
  return true
}
