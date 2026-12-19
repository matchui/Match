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
const cacheRoot = path.join(os.tmpdir(), 'match-catalyst-cache')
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

function readPid() {
  try { return Number(fs.readFileSync(path.join(workDir, 'catalyst.pid'), 'utf8').trim()) } catch { return 0 }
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
  const key = hashFiles(srcs, 'catalyst-uikit-v1')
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
  run('codesign', ['-f', '-s', '-', next])

  const pid = readPid()
  if (pid && alive(pid)) {
    try { process.kill(pid) } catch {}
  }
  fs.rmSync(appBundle, { recursive: true, force: true })
  fs.renameSync(next, appBundle)
  fs.writeFileSync(stamp, key)
  return { built: true, ms: Date.now() - t0, key }
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms))
}

export async function ensureCatalyst() {
  const b = buildCatalyst()
  const pid = readPid()
  const runningKeyPath = path.join(workDir, 'catalyst.key')
  const runningKey = fs.existsSync(runningKeyPath) ? fs.readFileSync(runningKeyPath, 'utf8') : ''
  if (pid && alive(pid) && runningKey === b.key) {
    return { ...b, started: false }
  }
  if (pid && alive(pid)) {
    try { process.kill(pid) } catch {}
  }
  fs.rmSync(path.join(workDir, 'catalyst.pid'), { force: true })
  fs.mkdirSync(workDir, { recursive: true })

  for (let i = 0; i < 4; i++) {
    const r = run('open', ['-g', '-j', '-n', appBundle, '--args', '--dir', workDir], { allowFail: true })
    if (r.status === 0) break
    if (i === 3) throw new Error('Could not launch MatchCatalystHost:\n' + r.stderr)
    await sleep(250)
  }

  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const p = readPid()
    if (p && alive(p)) {
      fs.writeFileSync(runningKeyPath, b.key)
      return { ...b, started: true }
    }
    await sleep(60)
  }
  throw new Error('MatchCatalystHost did not start within 8s')
}

let seqCounter = Math.floor(Date.now() % 1000000)
let queue = Promise.resolve()

/**
 * Render one or more Match wire screens through MatchUIKit in a Mac Catalyst app.
 * @param {Array<{name: string, screen: object}>} items
 * @param {{ width?: number, dark?: boolean, minHeight?: number, big?: boolean, locale?: string, strings?: Record<string, string> }} opts
 */
export function renderIOS(items, opts = {}) {
  const task = queue.then(async () => {
    const hostInfo = await ensureCatalyst()
    fs.mkdirSync(outDir, { recursive: true })
    const seq = ++seqCounter
    const req = {
      seq,
      items,
      width: opts.width ?? 390,
      dark: opts.dark ?? true,
      ...(opts.minHeight ? { minHeight: opts.minHeight } : {}),
      ...(opts.big ? { big: true } : {}),
      ...(opts.locale ? { locale: opts.locale } : {}),
      ...(opts.strings ? { strings: opts.strings } : {}),
    }
    const reqPath = path.join(workDir, 'req.json')
    const tmpPath = reqPath + '.tmp'
    fs.writeFileSync(tmpPath, JSON.stringify(req))
    fs.renameSync(tmpPath, reqPath)

    const donePath = path.join(outDir, 'done.json')
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (fs.existsSync(donePath)) {
        try {
          const done = JSON.parse(fs.readFileSync(donePath, 'utf8'))
          if (done.seq === seq) {
            if (done.error) throw new Error('Catalyst render error: ' + done.error)
            return {
              ...done,
              built: hostInfo.built,
              outDir,
              paths: done.files.map((f) => path.join(outDir, f)),
            }
          }
        } catch (err) {
          if (String(err.message || '').startsWith('Catalyst render error:')) throw err
        }
      }
      await sleep(30)
    }
    throw new Error('Timed out waiting for MatchCatalystHost')
  })
  queue = task.catch(() => {})
  return task
}

/** The name from when this host drew with SwiftUI (Match Canvas calls it). */
export const renderSwiftUI = renderIOS

export function catalystOutDir() {
  return outDir
}
