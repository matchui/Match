// Builds and drives the standalone Mac Catalyst renderer for Match UI.
// Compiles MatchUIKit (the engine iOS apps ship) with main.swift, caches the binary by source hash, and keeps a hidden LSUIElement daemon alive.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const iosDir = path.resolve(here, '../../ios')
// its own folder for a host that keeps an engine of its own (a service), else one for this user
const cacheRoot = process.env.MATCH_CATALYST_DIR || path.join(fs.realpathSync(os.tmpdir()), 'match-catalyst-cache')
const ENGINE = 'catalyst-uikit-v2'
const workDir = path.join(cacheRoot, 'work')
const outDir = path.join(workDir, 'out')
const appBundle = path.join(cacheRoot, 'MatchCatalystHost.app')

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  if (r.status !== 0 && !opts.allowFail) {
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.stderr || r.stdout}`)
  }
  return r
}

function hashFiles(files, salt = 'v1') {
  const h = crypto.createHash('sha256').update(salt)
  for (const f of files) {
    h.update(f).update('\0').update(fs.readFileSync(f))
  }
  return h.digest('hex').slice(0, 16)
}

function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

function plist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>MatchCatalystHost</string>
<key>CFBundleIdentifier</key><string>dev.matchui.catalysthost</string>
<key>CFBundleName</key><string>MatchCatalystHost</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>LSUIElement</key><true/>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict>
</dict></plist>
`
}

function entitlements() {

  const dirs = Array.from({ length: HOSTS }, (_, n) => `<string>${dirOf(n).replace(/&/g, '&amp;').replace(/</g, '&lt;')}/</string>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>com.apple.security.app-sandbox</key><true/>
<key>com.apple.security.temporary-exception.files.absolute-path.read-write</key><array>${dirs}</array>
</dict></plist>
`
}

export function catalystSources() {
  return [
    ...['MatchWire', 'MatchIconMap', 'MatchRuntime', 'MatchBundleStore', 'MatchPatchStore'].map((f) => path.join(iosDir, 'MatchUI', f + '.swift')),
    ...fs.readdirSync(path.join(iosDir, 'MatchUIKit')).filter((f) => f.endsWith('.swift')).sort().map((f) => path.join(iosDir, 'MatchUIKit', f)),
    path.join(here, 'main.swift'),
  ]
}

export function buildCatalyst() {
  const t0 = Date.now()
  fs.mkdirSync(cacheRoot, { recursive: true })
  fs.mkdirSync(workDir, { recursive: true })
  const srcs = catalystSources()
  const key = hashFiles(srcs, ENGINE + cacheRoot)
  const stamp = path.join(cacheRoot, 'build.key')
  const exe = path.join(appBundle, 'Contents/MacOS/MatchCatalystHost')
  if (fs.existsSync(exe) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) {
    return { built: false, ms: 0, key }
  }

  const next = appBundle + '.next'
  fs.rmSync(next, { recursive: true, force: true })
  const nextExe = path.join(next, 'Contents/MacOS/MatchCatalystHost')
  fs.mkdirSync(path.dirname(nextExe), { recursive: true })

  const sdk = run('xcrun', ['--sdk', 'macosx', '--show-sdk-path']).stdout.trim()
  const r = run('xcrun', [
    'swiftc', '-Onone',
    '-target', 'arm64-apple-ios26.0-macabi',
    '-sdk', sdk,
    '-F', sdk + '/System/iOSSupport/System/Library/Frameworks',
    '-I', sdk + '/System/iOSSupport/usr/lib/swift',
    // MATCH_CANVAS: Catalyst's own text metrics do not scale; the engine's measured curves stand in
    '-D', 'DEBUG', '-D', 'MATCH_CANVAS',
    '-module-name', 'MatchCatalystHost',
    '-o', nextExe,
    ...srcs,
  ], { allowFail: true })

  if (r.status !== 0) {
    const errs = (r.stderr + r.stdout).split('\n').filter((l) => l.includes('error:'))
    throw new Error('MatchCatalystHost failed to compile:\n' + (errs.length ? errs.join('\n') : r.stderr.slice(-4000)))
  }

  fs.writeFileSync(path.join(next, 'Contents/Info.plist'), plist())
  // A screen may name any picture: the host draws in the app sandbox, with no network and no files but its own folders.
  const rights = path.join(cacheRoot, 'host.entitlements')
  fs.writeFileSync(rights, entitlements())
  run('codesign', ['-f', '-s', '-', '--entitlements', rights, next])

  stopCatalyst()
  fs.rmSync(appBundle, { recursive: true, force: true })
  fs.renameSync(next, appBundle)
  fs.writeFileSync(stamp, key)
  return { built: true, ms: Date.now() - t0, key }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Hosts beside the first draw a long list together; three is where this stops helping (they share the window server).
const HOSTS = 3
const CHUNK = 24
const dirOf = (n) => (n ? path.join(cacheRoot, 'work-' + n) : workDir)
const pidOf = (dir) => { try { return Number(fs.readFileSync(path.join(dir, 'catalyst.pid'), 'utf8').trim()) } catch { return 0 } }

export async function ensureCatalyst(n = 0) {
  const b = buildCatalyst()
  const dir = dirOf(n)
  const pid = pidOf(dir)
  const keyFile = path.join(dir, 'catalyst.key')
  const runningKey = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : ''
  if (pid && alive(pid) && runningKey === b.key) return { ...b, started: false }
  if (pid && alive(pid)) { try { process.kill(pid) } catch {} }
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true })
  for (const f of ['catalyst.pid', 'req.json']) fs.rmSync(path.join(dir, f), { force: true })

  for (let i = 0; i < 4; i++) {
    const r = run('open', ['-g', '-j', '-n', appBundle, '--args', '--dir', dir], { allowFail: true })
    if (r.status === 0) break
    if (i === 3) throw new Error('Could not launch MatchCatalystHost:\n' + r.stderr)
    await sleep(250)
  }

  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const p = pidOf(dir)
    if (p && alive(p)) {
      fs.writeFileSync(keyFile, b.key)
      return { ...b, started: true }
    }
    await sleep(20)
  }
  throw new Error('MatchCatalystHost did not start within 8s')
}

/** Stops this cache folder's hosts. */
export function stopCatalyst() {
  for (let n = 0; n < HOSTS; n++) {
    const pid = pidOf(dirOf(n))
    if (pid && alive(pid)) { try { process.kill(pid) } catch {} }
    fs.rmSync(path.join(dirOf(n), 'catalyst.pid'), { force: true })
  }
}

let seqCounter = Math.floor(Date.now() % 1000000)
const queues = Array.from({ length: HOSTS }, () => Promise.resolve())

/** One request to host `n`; requests to a host take turns. */
function ask(n, items, req) {
  const task = queues[n].then(async () => {
    const host = await ensureCatalyst(n)
    const dir = dirOf(n)
    const seq = ++seqCounter
    const reqPath = path.join(dir, 'req.json')
    fs.writeFileSync(reqPath + '.tmp', JSON.stringify({ seq, items, ...req }))
    fs.renameSync(reqPath + '.tmp', reqPath)
    const donePath = path.join(dir, 'out/done.json')
    const deadline = Date.now() + 15000 + items.length * 300
    while (Date.now() < deadline) {
      let done = null
      try { done = JSON.parse(fs.readFileSync(donePath, 'utf8')) } catch { /* not there yet */ }
      if (done?.seq === seq) {
        if (done.error) throw new Error('Catalyst render error: ' + done.error)
        // every host's pictures end up in one folder
        if (n) for (const f of done.files) fs.renameSync(path.join(dir, 'out', f), path.join(outDir, f))
        return { ...done, built: host.built }
      }
      if (!alive(pidOf(dir))) throw new Error('MatchCatalystHost stopped while drawing ' + items.map((i) => i.name).join(', ').slice(0, 300))
      await sleep(8)
    }
    throw new Error('Timed out waiting for MatchCatalystHost')
  })
  queues[n] = task.catch(() => {})
  return task
}

/** The catalog keys a screen can show: every string in its JSON that is one. */
function wordsFor(value, strings, into = new Set()) {
  if (typeof value === 'string') { if (Object.hasOwn(strings, value)) into.add(value) }
  else if (value && typeof value === 'object') for (const v of Object.values(value)) wordsFor(v, strings, into)
  return into
}

/** The catalog keys the engine asks for itself ("navigate.arrived" for a time that has passed). */
function engineWords(strings) {
  const out = new Set()
  for (const f of catalystSources()) for (const m of fs.readFileSync(f, 'utf8').matchAll(/"([\w.-]+)"/g)) if (m[1].includes('.') && Object.hasOwn(strings, m[1])) out.add(m[1])
  return out
}

/**
 * Render one or more Match wire screens through MatchUIKit in a Mac Catalyst app.
 * With `cacheDir` a picture is kept by what made it (the screen, its words, the look, the engine) and not drawn again;
 * `paths` are then files of that folder, not to be changed. `issues`: per item, what is wrong with it.
 * @param {Array<{name: string, screen: object}>} items
 * @param {{ width?: number, dark?: boolean, minHeight?: number, keyboardAudit?: boolean, overlapAudit?: boolean, big?: boolean, locale?: string, rtl?: boolean, strings?: Record<string, string>, theme?: object, bundleTheme?: Record<'light' | 'dark', Record<string, string>>, cacheDir?: string }} opts
 */
export async function renderIOS(items, opts = {}) {
  const t0 = Date.now()
  fs.mkdirSync(outDir, { recursive: true })
  const { cacheDir, strings = {}, ...rest } = opts
  const req = { width: 390, dark: true, ...rest }
  const own = engineWords(strings)
  const used = items.map((i) => wordsFor(i.screen, strings, new Set(own)))
  const paths = new Array(items.length), files = new Array(items.length), issues = items.map(() => [])
  let keys = []
  if (cacheDir) {
    fs.mkdirSync(cacheDir, { recursive: true })
    const made = hashFiles(catalystSources(), ENGINE) + os.release() + JSON.stringify(req)
    keys = items.map((item, i) => crypto.createHash('sha256').update(made).update('\0')
      .update(JSON.stringify([item.screen, [...used[i]].sort().map((k) => [k, strings[k]])])).digest('hex'))
  }
  const todo = [], twins = new Map()
  const now = new Date()
  items.forEach((_, i) => {
    if (keys[i]) {
      const at = path.join(cacheDir, keys[i])
      try {
        issues[i] = JSON.parse(fs.readFileSync(at + '.json', 'utf8'))
        fs.utimesSync(at + '.png', now, fs.statSync(at + '.png').mtime)
        paths[i] = at + '.png'
        return
      } catch { /* not kept yet */ }
      if (twins.has(keys[i])) { twins.get(keys[i]).push(i); return }
      twins.set(keys[i], [])
    }
    todo.push(i)
  })

  let built = false, next = 0
  const worker = async (n) => {
    while (next < todo.length) {
      const some = todo.slice(next, next += CHUNK)
      const words = {}
      for (const i of some) for (const k of used[i]) words[k] = strings[k]
      const done = await ask(n, some.map((i) => items[i]), { ...req, ...(Object.keys(strings).length ? { strings: { '': '', ...words } } : {}) })
      built ||= done.built
      some.forEach((i, k) => {
        files[i] = done.files[k]
        paths[i] = path.join(outDir, files[i])
        issues[i] = done.issues?.[files[i]] || []
        if (!cacheDir) return
        const at = path.join(cacheDir, keys[i])
        fs.copyFileSync(paths[i], at + '.tmp', fs.constants.COPYFILE_FICLONE)
        fs.rmSync(paths[i], { force: true })
        fs.renameSync(at + '.tmp', at + '.png')
        fs.writeFileSync(at + '.json', JSON.stringify(issues[i]))
        for (const j of [i, ...twins.get(keys[i])]) { paths[j] = at + '.png'; issues[j] = issues[i] }
      })
    }
  }
  if (todo.length) {
    // built (and its first host started) once, before the others need it
    if (todo.length > CHUNK) built = (await ensureCatalyst()).built
    await Promise.all(Array.from({ length: Math.min(HOSTS, Math.ceil(todo.length / CHUNK)) }, (_, n) => worker(n)))
  }
  return { ms: Date.now() - t0, built, outDir, files, paths, issues, drawn: todo.length }
}

/** The name from when this host drew with SwiftUI (Match Canvas calls it). */
export const renderSwiftUI = renderIOS

export { themeOf } from './theme.mjs'

export function catalystOutDir() {
  return outDir
}
