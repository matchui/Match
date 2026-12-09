#!/usr/bin/env node
// Match UI fast loop: see a screen on the real SwiftUI and Compose renderers
// without building either app. docs/MATCH_UI_ARCHITECTURE.md §5 "Fast loop".
//
//   node tools/match-dev/match-dev.mjs fast <screens|--all|--json path>  batch headless render + audit (ZERO native builds)
//        --case a,b  --locale en,de,th  --dark  --cockpit  --big  --width 320  --platform ios|android|both  --slots parity|rich  --matrix  --no-shots
//   node tools/match-dev/match-dev.mjs verify <screens|--all> [opts]     gate with fast first, then batch-verify native iOS/Android + parity diff
//        --case a,b  --locale th  --dark  --cockpit  --big  --width 320  --ios|--android  --max-hdiff 12  --skip-fast
//   node tools/match-dev/match-dev.mjs batch-new <id1> [id2...] [--spec file.json] [--force]   scaffold Match screens in batch
//   node tools/match-dev/match-dev.mjs check-icons                       verify web icons.js matches rust/nav-core/src/ui.rs
//   node tools/match-dev/match-dev.mjs shot <screen> [opts]              PNGs from the native renderers
//        --case a,b   --locale th   --dark   --big   --width 320   --cockpit   --ios | --android (default both)
//   node tools/match-dev/match-dev.mjs dump <screen> [--case a] [--check] vectors from the fixture (never blessed)
//   node tools/match-dev/match-dev.mjs stop                              stop the resident render hosts
//
// Screens are Match JSX bundles; their vectors come from jsx-dump.mjs (no
// cargo). Each native lane compiles only what it draws: the iOS renderer files
// alone (swiftc → a hidden Mac Catalyst app), the Compose renderer files alone
// (Compose Desktop). The render hosts stay resident and re-render on each
// request, so after the first build an edit reaches pixels in about two seconds.

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { loadMatchConfig } from '../config/index.mjs'
import { jsxScreenIds, renderJsxScreen, renderJsxBatch, checkJsxScreen } from './jsx-dump.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const cfg = loadMatchConfig()
export const root = cfg.appRoot
const cache = path.join(os.homedir(), `.cache/${cfg.name}/match-dev`)
// The work dir lives in the cache, and .match-dev in the checkout links to it. macOS guards
// ~/Documents, ~/Desktop and ~/Downloads per app identity: the iOS host is ad-hoc signed and
// rebuilt whenever the renderer changes, so each new build waited in open() on a consent
// prompt nobody saw, and every iOS render timed out.
export const work = path.join(cache, 'work', crypto.createHash('sha1').update(root).digest('hex').slice(0, 12))
fs.mkdirSync(cache, { recursive: true })
linkWork(path.join(root, '.match-dev'))

function linkWork(link) {
  let st = null
  try { st = fs.lstatSync(link) } catch {}
  if (st?.isSymbolicLink() && fs.readlinkSync(link) === work) { fs.mkdirSync(work, { recursive: true }); return }
  fs.mkdirSync(path.dirname(work), { recursive: true })
  // An older checkout kept its work dir in the tree: move it (same volume) rather than lose it.
  if (st?.isDirectory() && !fs.existsSync(work)) fs.renameSync(link, work)
  else if (st) fs.rmSync(link, { recursive: true, force: true })
  fs.mkdirSync(work, { recursive: true })
  fs.symlinkSync(work, link)
}
// The renderers compile the generated Match types, which are git-ignored:
// the Swift into the tree (Xcode's folder), the Kotlin into this work dir
// (under src/ Gradle would compile it twice). Skip when schema + generator are unchanged.
const matchBuild = path.resolve(here, '../codegen/build.mjs')
const schemaPath = cfg.schema
const genKt = path.join(work, 'gen')
const genSwift = cfg.codegen.swift
// An app with no schema (no native core: every screen is JSX, drawn by Match's own renderers) generates nothing.
const hasSchema = !!schemaPath && fs.existsSync(schemaPath)
const srcMtime = hasSchema ? Math.max(fs.statSync(schemaPath).mtimeMs, fs.statSync(matchBuild).mtimeMs) : 0
const needsGen = (p) => hasSchema && (!fs.existsSync(p) || fs.statSync(p).mtimeMs < srcMtime)
if (needsGen(genSwift)) {
  spawnSync(process.execPath, [matchBuild], { cwd: root, stdio: 'ignore' })
}
for (const [target, name] of [['kotlin', 'MatchSchema.kt'], ['kotlin-icons', 'MatchIconVectors.kt']]) {
  const outPath = path.join(genKt, name)
  if (needsGen(outPath)) {
    fs.mkdirSync(genKt, { recursive: true })
    spawnSync(process.execPath, [matchBuild, 'emit', target, schemaPath, outPath], { cwd: root, stdio: 'ignore' })
  }
}

const log = (...a) => { if (!process.env.MATCH_DEV_QUIET) console.error(...a) }
const secs = (t) => ((Date.now() - t) / 1000).toFixed(1) + 's'

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 << 20, ...opts })
  if (r.status !== 0 && !opts.allowFail) {
    const msg = (r.stderr || '') + (r.stdout || '')
    throw new Error(cmd + ' ' + args.slice(0, 3).join(' ') + ' failed:\n' + msg.slice(-4000))
  }
  return r
}
function hashFiles(files, extra = '') {
  const h = crypto.createHash('sha256').update(extra)
  for (const f of files) h.update(f).update(fs.readFileSync(f))
  return h.digest('hex').slice(0, 16)
}
const localesFile = cfg.i18n.locales && fs.existsSync(cfg.i18n.locales) ? cfg.i18n.locales : path.join(root, 'Shared/i18n/locales.json')
export const locales = fs.existsSync(localesFile)
  ? JSON.parse(fs.readFileSync(localesFile, 'utf8')).locales
  : [{ code: 'en', lproj: 'en', intl: 'en', dir: 'ltr' }]

// ── core ────────────────────────────────────────────────────────────────

const isJsxScreen = (id) => jsxScreenIds().includes(id)
function needJsx(screen) {
  if (!isJsxScreen(screen)) throw new Error(`${screen}: not a Match JSX screen (no ${path.join(cfg.screens, screen, 'index.tsx')})`)
}

/** One screen's vectors from its fixture (the built bundle, never the golden). */
export function dump(screen, { cases = [], fixture } = {}) {
  needJsx(screen)
  return JSON.parse(renderJsxScreen(screen, { cases, fixture }))
}

/** Many screens (or all) dumped through their bundles. */
export function dumpBatch(screens, { cases = [], all = false } = {}) {
  const ids = all ? jsxScreenIds() : screens
  ids.forEach(needJsx)
  const merged = renderJsxBatch(ids, { cases })
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)))
}

/** Compare one screen's current vectors with its committed golden. */
export function dumpCheck(screen, { cases = [], fixture } = {}) {
  needJsx(screen)
  return checkJsxScreen(screen, { cases, fixture })
}

/** Verify tools/match-dev/web/icons.js covers 100% of rust/nav-core/src/ui.rs::ICON_GLYPHS. */
export function checkIcons() {
  // only an app with a Rust core has an icon table of its own to compare
  const uiPath = path.join(root, 'rust/nav-core/src/ui.rs')
  if (!fs.existsSync(uiPath)) return { ok: true, total: 0, covered: 0, missing: [] }
  const ui = fs.readFileSync(uiPath, 'utf8')
  const m = ui.match(/ICON_GLYPHS[\s\S]*?\[([\s\S]*?)\];/)
  const uiIcons = new Set([...(m ? m[1] : '').matchAll(/\("([a-z0-9-]+)",/g)].map((x) => x[1]))
  const js = fs.readFileSync(path.join(here, 'web/icons.js'), 'utf8')
  const jsIcons = new Set([...js.matchAll(/'([a-z0-9-]+)':/g)].map((x) => x[1]))
  const missing = [...uiIcons].filter((i) => !jsIcons.has(i)).sort()
  return { ok: missing.length === 0, total: uiIcons.size, covered: uiIcons.size - missing.length, missing }
}

/** The Swift files under OnlyTrails/ that declare each symbol (rg, so a moved type is followed). */
function definingFiles(decls) {
  const files = new Set()
  for (const d of decls) {
    const r = run('grep', ['-rlE', '--include=*.swift', '^(public |final |private |fileprivate )?' + d + '([^A-Za-z0-9_]|$)', path.join(root, 'OnlyTrails')], { allowFail: true })
    const hit = r.stdout.trim().split('\n').filter(Boolean)
    if (!hit.length) throw new Error('no Swift file declares ' + d)
    hit.forEach((f) => files.add(f))
  }
  return [...files].sort()
}

/**
 * Single declarations lifted verbatim from a real source file whose other
 * contents need the whole app (models, R, networking). Each entry is
 * [file, a line inside the declaration, optionally the declaration's first
 * line]; without one the block starts at the inside line plus the annotations
 * right above it. It runs to its matching close brace or paren.
 * Copying by hand would drift; this re-reads the file on every build.
 */
function extracted(name, header, entries) {
  let out = '// Extracted by tools/match-dev from the app sources; do not edit.\n' + header
  for (const [rel, inside, first] of entries) {
    const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n')
    const at = lines.findIndex((l) => l.includes(inside))
    if (at < 0) throw new Error(rel + ': no line containing ' + inside)
    let start = at
    if (first) {
      while (start >= 0 && !lines[start].startsWith(first)) start--
      if (start < 0) throw new Error(rel + ': no "' + first + '" above ' + inside)
    } else {
      while (start > 0 && lines[start - 1].trim().startsWith('@')) start--
    }
    let depth = 0, seen = false, end = start
    for (; end < lines.length; end++) {
      for (const ch of lines[end].replace(/"(?:[^"\\]|\\.)*"/g, '')) {
        if (ch === '{' || ch === '(') { depth++; seen = true } else if (ch === '}' || ch === ')') depth--
      }
      if (seen && depth === 0) break
    }
    out += '\n// ' + rel + '\n' + lines.slice(start, end + 1).join('\n') + '\n'
  }
  const p = path.join(cache, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== out) fs.writeFileSync(p, out)
  return p
}

// ── render hosts ────────────────────────────────────────────────────────

const iosSources = () => {
  const ui = path.join(root, 'OnlyTrails/MatchUI')
  return [
    // The renderer and its theme only (the hosts, live reload and patch store need the whole app).
    ...['MatchNode', 'MatchFormat', 'MatchTheme', 'MatchUIKitBridge', 'MatchEnginePart', 'MatchAnim'].map((f) => path.join(ui, f + '.swift')),
    // The host's bar (<Screen title onBack>), as the app draws it; an app without one skips it.
    ...['MatchTitleBar', 'MatchScreenChrome'].map((f) => path.join(ui, f + '.swift')).filter((p) => fs.existsSync(p)),
    ...['SwipeBack', 'SwipeBack+View'].map((f) => path.join(root, 'OnlyTrails/Support', f + '.swift')).filter((p) => fs.existsSync(p)),
    path.join(ui, 'Generated/MatchSchema.swift'),
    ...['Localization', 'Units', 'AppLanguages.generated'].map((f) => path.join(root, 'OnlyTrails/Support', f + '.swift')),
    // OTDesignSystem.swift and its ios-fast split extensions.
    ...fs.readdirSync(path.join(root, 'OnlyTrails/Support')).filter((f) => /^OTDesignSystem(\+\w+)?\.swift$/.test(f)).map((f) => path.join(root, 'OnlyTrails/Support', f)),
    // Theme.swift and its ios-fast split extensions (Theme+Color/+Font/+UIColor/+View).
    ...fs.readdirSync(path.join(root, 'OnlyTrails/Support')).filter((f) => /^Theme(\+\w+)?\.swift$/.test(f)).map((f) => path.join(root, 'OnlyTrails/Support', f)),
    path.join(root, 'OnlyTrails/Views/Nav/NavGlass.swift'),
    // Wherever these live today (files get split and retired): found by declaration.
    ...definingFiles(['enum OTIcon', 'struct FlowLayout']),
    extracted('ios/Extracted.swift', 'import SwiftUI\n', [['OnlyTrails/Views/Components.swift', 'func otTemplateIcon(', 'extension Image {']]),
    path.join(here, 'ios/main.swift'),
    path.join(here, 'ios/Shims.swift'),
  ]
}

const iosApp = path.join(cache, 'ios/MatchDevHost.app')

/** The app's UIKit engine (MatchUIKit, then MatchUIKitSwiftUI) as static modules the host links.
 *  They declare MatchNode/MatchScreen… like the app's generated schema, so each is its own module. */
function buildEngineModules() {
  const pkg = path.join(root, 'Packages/MatchUIKit')
  const dir = path.join(cache, 'ios/modules')
  const swiftFiles = (d) => fs.readdirSync(d).filter((f) => f.endsWith('.swift')).sort().map((f) => path.join(d, f))
  const mods = [
    { name: 'MatchUIKit', srcs: swiftFiles(path.join(pkg, 'Sources')) },
    { name: 'MatchUIKitSwiftUI', srcs: swiftFiles(path.join(pkg, 'SwiftUI')) },
  ]
  const all = mods.flatMap((m) => m.srcs)
  const key = hashFiles(all, 'modules-v1')
  const stamp = path.join(dir, 'build.key')
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) return { dir, key }
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const sdk = run('xcrun', ['--sdk', 'macosx', '--show-sdk-path']).stdout.trim()
  for (const m of mods) {
    const r = run('xcrun', ['swiftc', '-Onone', '-g', '-swift-version', '5', '-parse-as-library', '-target', 'arm64-apple-ios26.0-macabi', '-sdk', sdk,
      '-F', sdk + '/System/iOSSupport/System/Library/Frameworks', '-I', sdk + '/System/iOSSupport/usr/lib/swift', '-I', dir,
      '-D', 'DEBUG', '-module-name', m.name, '-emit-module', '-emit-module-path', path.join(dir, m.name + '.swiftmodule'),
      '-emit-library', '-static', '-o', path.join(dir, 'lib' + m.name + '.a'), ...m.srcs], { allowFail: true })
    if (r.status !== 0) {
      const errs = (r.stderr + r.stdout).split('\n').filter((l) => l.includes('error:'))
      throw new Error(m.name + ' does not compile:\n' + (errs.length ? errs.join('\n') : r.stderr.slice(-4000)))
    }
  }
  fs.writeFileSync(stamp, key)
  return { dir, key }
}

/** Compile the iOS renderer alone; skipped when no source changed. */
export function buildIos() {
  const t = Date.now()
  const srcs = iosSources()
  const mods = buildEngineModules()
  const key = hashFiles(srcs, 'v2-uikit' + mods.key)
  const stamp = path.join(cache, 'ios/build.key')
  const exe = path.join(iosApp, 'Contents/MacOS/MatchDevHost')
  const strings = buildIosStrings() + buildIosIcons()
  if (fs.existsSync(exe) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key + strings) return { built: false, ms: 0, key }
  // Build a fresh bundle beside the old one and swap it in: macOS caches a
  // binary's code signature per file, so overwriting an executable that has
  // run gets the next launch SIGKILLed ("Code Signature Invalid").
  const next = iosApp + '.next'
  fs.rmSync(next, { recursive: true, force: true })
  const nextExe = path.join(next, 'Contents/MacOS/MatchDevHost')
  fs.mkdirSync(path.dirname(nextExe), { recursive: true })
  const sdk = run('xcrun', ['--sdk', 'macosx', '--show-sdk-path']).stdout.trim()
  const r = run('xcrun', ['swiftc', '-Onone', '-target', 'arm64-apple-ios26.0-macabi', '-sdk', sdk,
    '-F', sdk + '/System/iOSSupport/System/Library/Frameworks', '-I', sdk + '/System/iOSSupport/usr/lib/swift',
    '-I', mods.dir, '-L', mods.dir, '-lMatchUIKit', '-lMatchUIKitSwiftUI',
    '-D', 'DEBUG', '-module-name', 'MatchDevHost', '-o', nextExe, ...srcs], { allowFail: true })
  if (r.status !== 0) {
    const errs = (r.stderr + r.stdout).split('\n').filter((l) => l.includes('error:'))
    throw new Error('iOS renderer does not compile:\n' + (errs.length ? errs.join('\n') : r.stderr.slice(-4000)))
  }
  fs.writeFileSync(path.join(next, 'Contents/Info.plist'), plist())
  fs.cpSync(path.join(cache, 'ios/strings'), path.join(next, 'Contents/Resources'), { recursive: true })
  if (fs.existsSync(path.join(cache, 'ios/icons/Assets.car'))) fs.cpSync(path.join(cache, 'ios/icons/Assets.car'), path.join(next, 'Contents/Resources/Assets.car'))
  run('codesign', ['-f', '-s', '-', next])
  const pid = readPid('ios.pid')
  if (pid && alive(pid)) process.kill(pid)
  fs.rmSync(iosApp, { recursive: true, force: true })
  fs.renameSync(next, iosApp)
  fs.writeFileSync(stamp, key + strings)
  return { built: true, ms: Date.now() - t, key }
}

/** The app's own icon drawings (`*Icon.imageset`, what a host's `asset:` icon names), compiled to an Assets.car. */
function buildIosIcons() {
  const catalog = path.join(root, 'OnlyTrails/Assets.xcassets')
  if (!fs.existsSync(catalog)) return ''
  const sets = fs.readdirSync(catalog).filter((f) => f.endsWith('Icon.imageset')).sort()
  const files = sets.flatMap((d) => fs.readdirSync(path.join(catalog, d)).map((f) => path.join(catalog, d, f)))
  const key = hashFiles(files)
  const dir = path.join(cache, 'ios/icons')
  const stamp = path.join(cache, 'ios/icons.key')
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) return key
  const src = path.join(dir, 'src/Icons.xcassets')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(src, { recursive: true })
  fs.writeFileSync(path.join(src, 'Contents.json'), JSON.stringify({ info: { author: 'xcode', version: 1 } }))
  for (const d of sets) fs.cpSync(path.join(catalog, d), path.join(src, d), { recursive: true })
  const r = run('xcrun', ['actool', '--compile', dir, '--platform', 'macosx', '--minimum-deployment-target', '15.0', '--ui-framework-family', 'uikit', '--target-device', 'mac', '--output-format', 'human-readable-text', src], { allowFail: true })
  if (r.status !== 0 || !fs.existsSync(path.join(dir, 'Assets.car'))) throw new Error('icon catalog does not compile:\n' + (r.stdout + r.stderr).slice(-2000))
  fs.writeFileSync(stamp, key)
  return key
}

/** The app's real Localizable.xcstrings (generated as the build does), compiled to .lproj. */
function buildIosStrings() {
  const catalog = path.join(root, 'Shared/i18n/catalog.json')
  const key = hashFiles([catalog])
  const dir = path.join(cache, 'ios/strings')
  const stamp = path.join(cache, 'ios/strings.key')
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) return key
  const t = Date.now()
  const xc = path.join(cache, 'ios/Localizable.xcstrings')
  run(path.join(root, 'tools/i18n/run-i18n.sh'), ['generate', '--only', 'ios', '--out', xc, '--quiet', '--allow-untranslated'], { cwd: root })
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  run('xcrun', ['xcstringstool', 'compile', xc, '--output-directory', dir])
  fs.writeFileSync(stamp, key)
  log('ios strings compiled', secs(t))
  return key
}

function plist() {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n' +
    '<key>CFBundleExecutable</key><string>MatchDevHost</string>\n<key>CFBundleIdentifier</key><string>app.onlytrails.matchdev</string>\n' +
    '<key>CFBundleName</key><string>MatchDevHost</string>\n<key>CFBundlePackageType</key><string>APPL</string>\n' +
    '<key>CFBundleShortVersionString</key><string>1.0</string>\n<key>CFBundleVersion</key><string>1</string>\n' +
    '<key>CFBundleDevelopmentRegion</key><string>en</string>\n<key>LSUIElement</key><true/>\n' +
    '<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>\n' +
    '<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict>\n</dict></plist>\n'
}

function alive(pid) { try { process.kill(pid, 0); return true } catch { return false } }
function readPid(name) { try { return Number(fs.readFileSync(path.join(work, name), 'utf8')) } catch { return 0 } }

/** The resident iOS host, (re)started when its build changed. */
export function ensureIos() {
  const b = buildIos()
  const pid = readPid('ios.pid')
  const runningKey = fs.existsSync(path.join(work, 'ios.key')) ? fs.readFileSync(path.join(work, 'ios.key'), 'utf8') : ''
  if (pid && alive(pid) && runningKey === b.key) return { ...b, started: false }
  if (pid && alive(pid)) process.kill(pid)
  killStrayIosHosts()
  fs.rmSync(path.join(work, 'ios.pid'), { force: true })
  // Through LaunchServices (a Catalyst app run as a bare executable violates
  // its launch constraints). Retried: a relaunch right after a kill can fail.
  for (let i = 0; ; i++) {
    const r = run('open', ['-g', '-j', '-n', iosApp, '--args', '--dir', work], { allowFail: true })
    if (r.status === 0) break
    if (i === 3) throw new Error('could not launch the iOS render host:\n' + r.stderr)
    spawnSync('sleep', ['0.5'])
  }
  fs.writeFileSync(path.join(work, 'ios.key'), b.key)
  return { ...b, started: true }
}

const lanes = { ios: { ensure: () => ensureIos() }, android: { ensure: () => ensureAndroid() } }

let seq = Date.now() % 1e9
/** Render screens on the given native lanes; resolves { lane: { files, ms, error } }. */
export async function render(items, opts = {}, which = ['ios', 'android'], timeoutMs = 20000) {
  const release = await lockRequests(timeoutMs)
  try {
    let out = await renderLocked(items, opts, which, timeoutMs)
    const timedOut = which.filter((l) => out[l]?.error?.includes('timed out'))
    if (timedOut.length) {
      // Auto-restart hung resident hosts once (e.g., stale Catalyst/Compose host from another worktree).
      for (const l of timedOut) {
        const pid = readPid(l + '.pid')
        if (pid && alive(pid)) try { process.kill(pid) } catch {}
        fs.rmSync(path.join(work, l + '.pid'), { force: true })
        fs.rmSync(path.join(work, l + '.key'), { force: true })
      }
      const retry = await renderLocked(items, opts, timedOut, timeoutMs)
      out = { ...out, ...retry }
    }
    return out
  } finally {
    release()
  }
}

/** Both hosts read the one req.json, so two `shot`s at once (say --ios and
 *  --android in parallel) would overwrite each other's request and time out.
 *  Requests take turns instead; a lock older than the timeout is stale. */
async function lockRequests(timeoutMs) {
  const lock = path.join(work, 'req.lock')
  const t = Date.now()
  for (;;) {
    try {
      fs.mkdirSync(lock)
      return () => fs.rmSync(lock, { recursive: true, force: true })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > timeoutMs + 5000) fs.rmSync(lock, { recursive: true, force: true })
      } catch {}
      if (Date.now() - t > timeoutMs) throw new Error('another match-dev render held .match-dev/req.lock too long')
      await new Promise((r) => setTimeout(r, 25))
    }
  }
}

async function renderLocked(items, opts, which, timeoutMs) {
  const loc = locales.find((l) => l.code === (opts.locale || 'en')) || locales[0]
  for (const lane of which) lanes[lane].ensure()
  const req = {
    seq: ++seq, items,
    lproj: loc.lproj, locale: loc.code, intl: loc.intl, rtl: loc.dir === 'rtl',
    dark: !!opts.dark, big: !!opts.big, width: opts.width || 390, colors: opts.cockpit ? 'cockpit' : 'page',
  }
  const tmp = path.join(work, 'req.json.tmp')
  fs.writeFileSync(tmp, JSON.stringify(req))
  fs.renameSync(tmp, path.join(work, 'req.json'))
  const out = {}
  const t = Date.now()
  await Promise.all(which.map(async (lane) => {
    const done = path.join(work, 'out', lane, 'done.json')
    for (;;) {
      try {
        const d = JSON.parse(fs.readFileSync(done, 'utf8'))
        if (d.seq === req.seq) {
          out[lane] = {
            ...d,
            files: d.files.map((f) => path.join(work, 'out', lane, f)),
            // Accidental clipping the renderer reported (Android: MatchClipAudit), by full path.
            issues: Object.fromEntries(Object.entries(d.issues || {}).map(([f, l]) => [path.join(work, 'out', lane, f), l])),
            wallMs: Date.now() - t,
          }
          return
        }
      } catch {}
      const pid = readPid(lane + '.pid')
      if (Date.now() - t > 8000 && !(pid && alive(pid))) {
        const logTail = (() => { try { return fs.readFileSync(path.join(work, lane + '.log'), 'utf8').slice(-1500) } catch { return '' } })()
        out[lane] = { error: 'the ' + lane + ' render host is not running (see .match-dev/' + lane + '.log)\n' + logTail }
        return
      }
      if (Date.now() - t > timeoutMs) { out[lane] = { error: 'timed out waiting for the ' + lane + ' host' }; return }
      await new Promise((r) => setTimeout(r, 25))
    }
  }))
  return out
}

export function stop() {
  for (const name of ['ios.pid', 'android.pid']) {
    const pid = readPid(name)
    if (pid && alive(pid)) process.kill(pid)
    fs.rmSync(path.join(work, name), { force: true })
  }
  killStrayIosHosts()
}

/** Every iOS host serving this checkout, not just the one in ios.pid: hosts launch through
 *  LaunchServices (`open -n`), so a retried or raced launch can leave a second one behind that
 *  answers renders from an old build and hides every engine change made since. */
function killStrayIosHosts() {
  run('pkill', ['-f', `MatchDevHost.app/Contents/MacOS/MatchDevHost --dir ${work}$`], { allowFail: true })
}

// ── Android (Compose Desktop) ───────────────────────────────────────────

const androidDir = path.join(here, 'android')
const androidSrc = path.join(cache, 'android/real-src')

/** The real Compose renderer files, plus single declarations from files that need :app. */
function androidSources() {
  const a = (p) => path.join(root, 'android/app/src/main/java/com/onlytrails', p)
  return [
    a('ui/match/MatchRenderer.kt'), a('ui/match/MatchClipAudit.kt'), a('ui/match/MatchIcons.kt'), a('ui/match/OwnedIcons.kt'), a('ui/match/MatchVectorImage.kt'), a('ui/match/MatchMenu.kt'), a('ui/match/MatchInteractivePrimitives.kt'),
    path.join(genKt, 'MatchIconVectors.kt'), path.join(genKt, 'MatchSchema.kt'),
    a('ui/theme/Tokens.kt'), a('ui/theme/Type.kt'), a('ui/nav/NavCockpitParts.kt'),
    ...fs.readdirSync(path.join(root, 'android/match-schema/src/main/java/com/onlytrails/ui/match'))
      .filter((f) => f.endsWith('.kt')).map((f) => path.join(root, 'android/match-schema/src/main/java/com/onlytrails/ui/match', f)),
  ]
}

function java() {
  for (const c of [process.env.JAVA_HOME, '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', '/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home']) {
    if (c && fs.existsSync(path.join(c, 'bin/java'))) return c
  }
  throw new Error('no JDK 17 found (brew install openjdk@17)')
}

/** An app that draws its screens with Match's own Compose renderer (no app renderer of its own, as onlyTrails has):
 *  the Android lane compiles packages/android's MatchWire + MatchRenderer with the generic host in dev/android-generic. */
const genericAndroid = !fs.existsSync(path.join(root, 'android/app/src/main/java/com/onlytrails/ui/match/MatchRenderer.kt'))
const genericAndroidDir = path.join(here, 'android-generic')

function gradlew() {
  for (const c of [path.join(root, 'android/gradlew'), path.join(root, 'gradlew')]) if (fs.existsSync(c)) return c
  throw new Error('no gradlew in android/ or the app root: the Android lane runs Gradle through the app\'s wrapper')
}

function buildGenericAndroid() {
  const t = Date.now()
  const engine = path.resolve(here, '../android/src/main/kotlin/match')
  const real = ['MatchWire.kt', 'MatchRenderer.kt'].map((f) => path.join(engine, f))
  fs.rmSync(androidSrc, { recursive: true, force: true })
  fs.mkdirSync(androidSrc, { recursive: true })
  real.forEach((f) => fs.copyFileSync(f, path.join(androidSrc, path.basename(f))))
  const own = fs.readdirSync(path.join(genericAndroidDir, 'src/main/kotlin')).map((f) => path.join(genericAndroidDir, 'src/main/kotlin', f))
  const key = hashFiles([...real, ...own, path.join(genericAndroidDir, 'build.gradle.kts')], 'generic')
  const stamp = path.join(cache, 'android/build.key')
  const bin = path.join(genericAndroidDir, 'build/install/match-dev-android-generic/bin/match-dev-android-generic')
  if (fs.existsSync(bin) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) return { built: false, ms: 0, key, bin }
  const r = run(gradlew(), ['-q', '-p', genericAndroidDir, 'installDist', '-PrealSrc=' + androidSrc, '--console=plain'],
    { env: { ...process.env, JAVA_HOME: java() }, allowFail: true })
  if (r.status !== 0) {
    const out = r.stderr + r.stdout
    const errs = out.split('\n').filter((l) => l.startsWith('e: '))
    throw new Error('Android renderer does not compile:\n' + (errs.length ? errs.join('\n') : out.slice(-4000)))
  }
  fs.mkdirSync(path.dirname(stamp), { recursive: true })
  fs.writeFileSync(stamp, key)
  return { built: true, ms: Date.now() - t, key, bin }
}

/** Compile the Compose renderer alone (Gradle, only when a source changed). */
export function buildAndroid() {
  if (genericAndroid) return buildGenericAndroid()
  const t = Date.now()
  const real = androidSources()
  fs.rmSync(androidSrc, { recursive: true, force: true })
  fs.mkdirSync(androidSrc, { recursive: true })
  real.forEach((f, i) => fs.copyFileSync(f, path.join(androidSrc, i + '-' + path.basename(f))))
  const nav = 'android/app/src/main/java/com/onlytrails/ui/nav/NavSheetV2.kt'
  const navImports = fs.readFileSync(path.join(root, nav), 'utf8').split('\n').filter((l) => l.startsWith('import androidx.')).join('\n')
  fs.writeFileSync(path.join(androidSrc, 'NavGlass.kt'), fs.readFileSync(extracted('android/NavGlass.kt', 'package com.onlytrails.ui.nav\n' + navImports + '\n', [
    [nav, 'object NavGlass {'],
    [nav, 'fun navSwitchColors()'],
  ]), 'utf8'))
  fs.writeFileSync(path.join(androidSrc, 'I18nFormat.kt'), fs.readFileSync(extracted('android/I18nFormat.kt', 'package com.onlytrails.i18n\n', [
    ['android/shared/src/main/java/com/onlytrails/i18n/NativeStrings.kt', 'object I18nFormat {'],
  ]), 'utf8'))
  // The app's Material colour schemes (OnlyTrailsTheme), so Material components (text fields,
  // menus) draw with the app's outline and surfaces rather than Material's baseline lavender.
  const th = 'android/app/src/main/java/com/onlytrails/ui/theme/Theme.kt'
  fs.writeFileSync(path.join(androidSrc, 'AppColorSchemes.kt'), fs.readFileSync(extracted('android/AppColorSchemes.kt',
    'package com.onlytrails.ui.theme\nimport androidx.compose.material3.darkColorScheme\nimport androidx.compose.material3.lightColorScheme\nimport androidx.compose.ui.graphics.Color\n', [
      [th, 'private val LightColors = lightColorScheme('],
      [th, 'private val DarkColors = darkColorScheme('],
    ]), 'utf8').replace(/^private val /gm, 'internal val '))
  const ds = 'android/app/src/main/java/com/onlytrails/ui/components/OtDesignSystem.kt'
  const dsImports = fs.readFileSync(path.join(root, ds), 'utf8').split('\n').filter((l) => l.startsWith('import androidx.')).join('\n')
  fs.writeFileSync(path.join(androidSrc, 'OtIconButton.kt'), fs.readFileSync(extracted('android/OtIconButton.kt',
    'package com.onlytrails.ui.components\n' + dsImports + '\nimport com.onlytrails.ui.theme.ot\n', [[ds, 'fun OtIconButton(']]), 'utf8'))
  const own = fs.readdirSync(path.join(androidDir, 'src/main/kotlin')).map((f) => path.join(androidDir, 'src/main/kotlin', f))
  const key = hashFiles([...fs.readdirSync(androidSrc).map((f) => path.join(androidSrc, f)), ...own, path.join(androidDir, 'build.gradle.kts')])
  const stamp = path.join(cache, 'android/build.key')
  const bin = path.join(androidDir, 'build/install/match-dev-android/bin/match-dev-android')
  if (fs.existsSync(bin) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) return { built: false, ms: 0, key }
  const r = run(path.join(root, 'android/gradlew'), ['-q', '-p', androidDir, 'installDist', '-PrealSrc=' + androidSrc, '--console=plain'],
    { env: { ...process.env, JAVA_HOME: java() }, allowFail: true })
  if (r.status !== 0) {
    const out = r.stderr + r.stdout
    const errs = out.split('\n').filter((l) => l.startsWith('e: '))
    throw new Error('Android renderer does not compile:\n' + (errs.length ? errs.join('\n') : out.slice(-4000)))
  }
  fs.writeFileSync(stamp, key)
  return { built: true, ms: Date.now() - t, key }
}

export function ensureAndroid() {
  const b = buildAndroid()
  const pid = readPid('android.pid')
  const keyFile = path.join(work, 'android.key')
  const runningKey = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : ''
  if (pid && alive(pid) && runningKey === b.key) return { ...b, started: false }
  if (pid && alive(pid)) process.kill(pid)
  fs.rmSync(path.join(work, 'android.pid'), { force: true })
  const bin = b.bin ?? path.join(androidDir, 'build/install/match-dev-android/bin/match-dev-android')
  const child = spawn(bin, ['--dir', work, '--repo', root], {
    detached: true, stdio: ['ignore', fs.openSync(path.join(work, 'android.log'), 'a'), fs.openSync(path.join(work, 'android.log'), 'a')],
    env: { ...process.env, JAVA_HOME: java(), JAVA_OPTS: '-Djava.awt.headless=true -Xmx1g' },
  })
  child.unref()
  fs.writeFileSync(path.join(work, 'android.pid'), String(child.pid))
  fs.writeFileSync(keyFile, b.key)
  return { ...b, started: true }
}

// ── Review: what a lane checks before handing a screen back ─────────────

/** The variants every screen must survive (match-ui skill). */
const REVIEW_VARIANTS = [
  { label: 'en' },
  { label: 'de (long words)', locale: 'de' },
  { label: 'th (non-Latin)', locale: 'th' },
  { label: 'en dark', dark: true },
  { label: 'en big text', big: true },
  { label: 'de 320 pt', locale: 'de', width: 320 },
]

/** Lint the vectors, render every case in every variant on both platforms and
 *  write one contact sheet per case to .match-dev/out/review/. */
async function review(screen, o) {
  const t = Date.now()
  const lint = spawnSync('node', [path.join(root, 'scripts/lint/match-vectors.mjs'), screen], { encoding: 'utf8' })
  process.stdout.write((lint.stdout || '') + (lint.stderr || ''))
  const v = dump(screen, { cases: o.case ? o.case.split(',') : [], fixture: o.fixture })
  const byCase = new Map(v.cases.map((c) => [c.name, []]))
  for (const variant of REVIEW_VARIANTS) {
    const items = v.cases.map((c) => ({ name: [screen, c.name, variant.locale || 'en', variant.dark ? 'dark' : '', variant.big ? 'big' : '', variant.width || ''].filter(Boolean).join('-'), screen: c.screen }))
    const res = await render(items, { locale: variant.locale, dark: !!variant.dark, big: !!variant.big, width: variant.width })
    v.cases.forEach((c, i) => {
      byCase.get(c.name).push({
        label: variant.label,
        ios: res.ios?.files?.[i] ?? null,
        android: res.android?.files?.[i] ?? null,
      })
    })
    for (const [lane, r] of Object.entries(res)) if (r.error) console.log(lane + ' (' + variant.label + '): ' + r.error)
  }
  const outDir = path.join(work, 'out', 'review')
  fs.mkdirSync(outDir, { recursive: true })
  for (const [name, rows] of byCase) {
    const out = path.join(outDir, screen + '-' + name + '.png')
    const r = spawnSync('python3', ['-I', path.join(here, 'contact-sheet.py')], { input: JSON.stringify({ out, title: screen + ' / ' + name, rows }), encoding: 'utf8' })
    if (r.status !== 0) throw new Error('contact sheet failed: ' + r.stderr)
    console.log(out)
  }
  log('review: ' + byCase.size + ' sheet(s), ' + byCase.size * REVIEW_VARIANTS.length * 2 + ' renders in ' + secs(t))
  if (lint.status !== 0) process.exitCode = 1
}

// ── CLI ─────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const o = { _: [] }
  const valueFlags = new Set(['case', 'locale', 'width', 'port', 'fixture', 'platform', 'slots', 'json', 'spec', 'max-hdiff', 'out'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { o._.push(a); continue }
    const k = a.slice(2)
    const next = argv[i + 1]
    if (valueFlags.has(k)) { o[k] = next; i++ } else o[k] = true
  }
  return o
}

function loadJsonDrafts(jsonPath) {
  const abs = path.resolve(jsonPath)
  const files = fs.statSync(abs).isDirectory()
    ? fs.readdirSync(abs).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(abs, f))
    : [abs]
  const out = {}
  for (const f of files) {
    const id = path.basename(f, '.json')
    const data = JSON.parse(fs.readFileSync(f, 'utf8'))
    if (Array.isArray(data.cases)) {
      out[id] = { screen: id, cases: data.cases }
    } else if (data && typeof data === 'object' && ('body' in data || 'lead' in data || 'peek' in data || 'foot' in data)) {
      out[id] = { screen: id, cases: [{ name: 'default', screen: data }] }
    } else {
      throw new Error(`${f}: expected a Screen JSON ({body,...}) or {cases:[{name,screen}]}`)
    }
  }
  return out
}

function collectBatchVectors(o) {
  const cases = o.case ? o.case.split(',').filter(Boolean) : []
  if (o.json) return loadJsonDrafts(o.json)
  if (o.all) return dumpBatch([], { cases, all: true })
  const screens = o._.slice(1).flatMap((s) => s.split(',')).filter(Boolean)
  if (!screens.length) throw new Error('provide screen id(s), --all, or --json <path>')
  if (screens.length === 1 && o.fixture) {
    return { [screens[0]]: dump(screens[0], { cases, fixture: o.fixture }) }
  }
  return dumpBatch(screens, { cases })
}

function buildFastItems(vectors, o) {
  const platforms = o.platform === 'both' ? ['ios', 'android'] : [o.platform || 'ios']
  const slotMode = o.slots || 'parity'
  const baseVariants = o.matrix
    ? [
        { tag: 'en', locale: 'en', theme: 'light', width: 390, big: false },
        { tag: 'dark', locale: 'en', theme: 'dark', width: 390, big: false },
        { tag: 'de', locale: 'de', theme: 'light', width: 390, big: false },
        { tag: 'th', locale: 'th', theme: 'light', width: 390, big: false },
        { tag: 'w320', locale: 'en', theme: 'light', width: 320, big: false },
        { tag: 'big', locale: 'en', theme: 'light', width: 390, big: true },
      ]
    : (o.locale ? o.locale.split(',') : ['en']).map((loc) => ({
        tag: [loc !== 'en' ? loc : '', o.cockpit ? 'cockpit' : o.dark ? 'dark' : '', o.big ? 'big' : '', o.width ? `w${o.width}` : ''].filter(Boolean).join('-'),
        locale: loc,
        theme: o.cockpit ? 'cockpit' : o.dark ? 'dark' : 'light',
        width: o.width ? Number(o.width) : 390,
        big: !!o.big,
      }))

  const items = []
  for (const [sid, vec] of Object.entries(vectors)) {
    for (const c of vec.cases || []) {
      for (const v of baseVariants) {
        const locMeta = locales.find((l) => l.code === v.locale) || locales[0]
        for (const platform of platforms) {
          const nameParts = [platforms.length > 1 ? platform : '', sid, c.name, v.tag].filter(Boolean)
          items.push({
            name: nameParts.join('-'),
            screenId: sid,
            caseName: c.name,
            screen: c.screen,
            locale: v.locale,
            rtl: locMeta?.dir === 'rtl',
            theme: v.theme,
            width: v.width,
            big: v.big,
            platform,
            slotMode,
          })
        }
      }
    }
  }
  return items
}

function buildVerifyHtml(rows, outDir, meta) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const body = rows.map((r) => {
    const cols = []
    for (const lane of meta.lanes) {
      const m = r.lanes[lane]
      const fastRel = m?.fastFile ? path.relative(outDir, m.fastFile) : ''
      const natRel = m?.nativeFile ? path.relative(outDir, m.nativeFile) : ''
      const ok = m && !m.error && m.diff && m.diff.heightDiffPct <= meta.maxHdiff
      cols.push(`<div class="pair ${ok ? 'ok' : 'warn'}">
        <div class="phead"><span>${lane.toUpperCase()}</span><span>${m?.diff ? `hDiff ${m.diff.heightDiffPct}% · MAE ${m.diff.maePct}% · SSIM ${m.diff.ssim.toFixed(3)}` : esc(m?.error || 'n/a')}</span></div>
        <div class="imgs">
          ${fastRel ? `<figure><figcaption>Fast Web (${m.diff.fastSize[0]}×${m.diff.fastSize[1]})</figcaption><img src="${esc(fastRel)}" loading="lazy"/></figure>` : ''}
          ${natRel ? `<figure><figcaption>Native ${lane.toUpperCase()} (${m.diff.nativeSize[0]}×${m.diff.nativeSize[1]})</figcaption><img src="${esc(natRel)}" loading="lazy"/></figure>` : ''}
        </div>
      </div>`)
    }
    return `<section class="row"><h2>${esc(r.name)}</h2><div class="pairs">${cols.join('')}</div></section>`
  }).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8"/><title>Match UI Batch Native Verification</title>
  <style>
    body{margin:0;padding:20px;background:#0f1311;color:#edf2ee;font:13px/1.4 -apple-system,system-ui,sans-serif}
    header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #28322c;padding-bottom:12px;margin-bottom:18px}
    h1{margin:0;font-size:18px} h2{margin:0 0 10px;font-size:14px;font-family:ui-monospace,monospace}
    .meta{color:#92a197;font:12px ui-monospace,monospace}
    .row{background:#151a17;border:1px solid #28322c;border-radius:14px;padding:14px;margin-bottom:16px}
    .pairs{display:grid;grid-template-columns:repeat(auto-fit,minmax(520px,1fr));gap:14px}
    .pair{background:#101512;border:1px solid #28322c;border-radius:10px;padding:10px}
    .pair.warn{border-color:#ffb740}
    .phead{display:flex;justify-content:space-between;font:11px ui-monospace,monospace;color:#92a197;margin-bottom:8px}
    .imgs{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    figure{margin:0} figcaption{font:10.5px ui-monospace,monospace;color:#92a197;margin-bottom:4px}
    img{width:100%;border-radius:8px;border:1px solid #28322c;display:block}
  </style></head><body>
  <header><h1>Match UI Batch Native Verification</h1><div class="meta">${meta.summary}</div></header>
  ${body}</body></html>`
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const [cmd, screen] = o._
  if (cmd === 'check-icons') {
    const ic = checkIcons()
    if (!ic.ok) {
      console.error(`web/icons.js is missing ${ic.missing.length}/${ic.total} icons from rust/nav-core/src/ui.rs: ${ic.missing.join(', ')}`)
      process.exit(1)
    }
    console.log(`icons OK: ${ic.covered}/${ic.total} icons in tools/match-dev/web/icons.js match ui.rs`)
  } else if (cmd === 'keys') {
    const files = o._.slice(1)
    if (!files.length) {
      console.error('usage: match-dev.mjs keys <file1> [file2 ...]')
      process.exit(2)
    }
    const cat = JSON.parse(fs.readFileSync(path.join(root, 'Shared/i18n/catalog.json'), 'utf8')).strings || {}
    const found = new Set()
    for (const f of files) {
      const txt = fs.readFileSync(path.resolve(f), 'utf8')
      for (const m of txt.matchAll(/\bR\.string\.([A-Za-z0-9_]+)/g)) found.add(m[1].replaceAll('__', '.'))
      for (const m of txt.matchAll(/\btr\(\s*"([a-z0-9_]+\.[a-z0-9_.]+)"/g)) found.add(m[1])
    }
    const both = [], single = [], missing = []
    for (const k of [...found].sort()) {
      const e = cat[k]
      if (!e) { missing.push(k); continue }
      const p = e.platforms || []
      if (p.includes('android') && p.includes('ios')) both.push([k, e.source || ''])
      else single.push([k, p.join(','), e.source || ''])
    }
    console.log(`=== BOTH (${both.length}) ===`)
    for (const [k, s] of both) console.log(`  ${k.padEnd(48)} ${s}`)
    if (single.length) {
      console.log(`=== SINGLE-PLATFORM (${single.length}) ===`)
      for (const [k, p, s] of single) console.log(`  [${p.padEnd(11)}] ${k.padEnd(44)} ${s}`)
    }
    if (missing.length) console.log(`=== MISSING (${missing.length}) ===\n  ${missing.join(', ')}`)
  } else if (cmd === 'batch-new') {
    const { scaffoldBatch } = await import('./scaffold.mjs')
    const specs = o.spec
      ? JSON.parse(fs.readFileSync(path.resolve(o.spec), 'utf8'))
      : o._.slice(1).flatMap((s) => s.split(',')).filter(Boolean)
    if (!specs.length) {
      console.error('usage: match-dev.mjs batch-new <id1> [id2 ...] [--spec file.json] [--force]')
      process.exit(2)
    }
    const res = scaffoldBatch(root, specs, { force: !!o.force, screensDir: cfg.screens })
    for (const f of res.created) console.log('created:', f)
    for (const f of res.skipped) console.log('skipped (exists):', f)
    console.log(`scaffolded ${res.created.length} file(s); next: node tools/match-dev/match-dev.mjs fast ${specs.map((s) => (typeof s === 'string' ? s : s.id)).join(',')}`)
  } else if (cmd === 'fast') {
    const t = Date.now()
    const ic = checkIcons()
    if (!ic.ok) log(`warning: web/icons.js missing ${ic.missing.length} icon(s): ${ic.missing.join(', ')}`)
    const vectors = collectBatchVectors(o)
    const items = buildFastItems(vectors, o)
    const outDir = o.out ? path.resolve(o.out) : path.join(work, 'out/fast')
    const { fastRenderBatch } = await import('./fast-render.mjs')
    const summary = await fastRenderBatch(items, { outDir, screenshots: !o['no-shots'] })
    for (const r of summary.results) {
      const mark = r.pass ? 'PASS' : 'FAIL'
      const detail = r.pass ? `${r.audit.height}px` : r.issues.join(' | ')
      console.log(`${mark}  ${r.name.padEnd(44)} ${detail}`)
    }
    log(`fast batch: ${summary.passed}/${summary.total} passed in ${secs(t)} (${summary.avgMs} ms/screen)`)
    if (!o['no-shots']) log('gallery:', path.join(outDir, 'index.html'))
    if (summary.failed > 0) process.exit(1)
  } else if (cmd === 'verify') {
    const t = Date.now()
    const vectors = collectBatchVectors(o)
    const lanesToRun = o.ios || o.android ? ['ios', 'android'].filter((l) => o[l]) : ['ios', 'android']
    const maxHdiff = o['max-hdiff'] ? Number(o['max-hdiff']) : 12
    const theme = o.cockpit ? 'cockpit' : o.dark ? 'dark' : 'light'
    const locale = o.locale || 'en'
    const width = o.width ? Number(o.width) : 390
    const big = !!o.big
    const locMeta = locales.find((l) => l.code === locale) || locales[0]
    const outDir = o.out ? path.resolve(o.out) : path.join(work, 'out/verify')
    fs.mkdirSync(outDir, { recursive: true })

    const baseItems = []
    for (const [sid, vec] of Object.entries(vectors)) {
      for (const c of vec.cases || []) {
        baseItems.push({ name: `${sid}-${c.name}`, screenId: sid, caseName: c.name, screen: c.screen })
      }
    }

    const { fastRenderBatch } = await import('./fast-render.mjs')
    const { comparePngs } = await import('./parity-diff.mjs')

    const fastByLane = {}
    let fastFailed = 0
    for (const lane of lanesToRun) {
      const fItems = baseItems.map((b) => ({
        ...b,
        name: `fast-${lane}-${b.name}`,
        locale,
        rtl: locMeta?.dir === 'rtl',
        theme,
        width,
        big,
        platform: lane,
        slotMode: 'parity',
      }))
      const fRes = await fastRenderBatch(fItems, { outDir: path.join(outDir, 'fast-' + lane) })
      fastByLane[lane] = fRes
      fastFailed += fRes.failed
      if (fRes.failed > 0 && !o['skip-fast']) {
        for (const r of fRes.results.filter((x) => !x.pass)) {
          console.error(`FAST FAIL [${lane}] ${r.name}: ${r.issues.join(' | ')}`)
        }
      }
    }
    if (fastFailed > 0 && !o['skip-fast']) {
      console.error(`verify aborted: ${fastFailed} fast dev UI check(s) failed — fix in fast loop before running native renderers (or pass --skip-fast)`)
      process.exit(1)
    }

    const natRes = await render(
      baseItems.map((b) => ({ name: b.name, screen: b.screen })),
      { locale, dark: !!o.dark, cockpit: !!o.cockpit, big, width },
      lanesToRun,
      Math.max(20000, baseItems.length * 500),
    )

    const rows = baseItems.map((b) => ({ name: b.name, lanes: {} }))
    const stats = {}
    let driftCount = 0
    let clipCount = 0
    for (const lane of lanesToRun) {
      const lr = natRes[lane]
      if (lr.error) {
        console.error(`${lane} native error: ${lr.error}`)
        driftCount++
        continue
      }
      let sH = 0, sM = 0, sS = 0
      for (let i = 0; i < baseItems.length; i++) {
        const fastFile = fastByLane[lane].results[i].file
        const natFile = lr.files[i]
        const diff = comparePngs(fastFile, natFile)
        sH += diff.heightDiffPct; sM += diff.maePct; sS += diff.ssim
        if (diff.heightDiffPct > maxHdiff) driftCount++
        const clips = lr.issues?.[natFile] || []
        rows[i].lanes[lane] = { fastFile, nativeFile: natFile, diff, clips }
        console.log(
          `[${lane.padEnd(7)}] ${baseItems[i].name.padEnd(36)} hDiff=${String(diff.heightDiffPct).padStart(5)}%  mae=${String(diff.maePct).padStart(5)}%  ssim=${diff.ssim.toFixed(4)}`,
        )
        // A screenshot diff can't see a cut every lane makes alike; the renderer reports it.
        for (const c of clips) console.error(`  CLIPPED [${lane}] ${baseItems[i].name}: ${c}`)
        clipCount += clips.length
      }
      const n = Math.max(1, baseItems.length)
      stats[lane] = { avgHdiff: Number((sH / n).toFixed(1)), avgMae: Number((sM / n).toFixed(2)), avgSsim: Number((sS / n).toFixed(4)), nativeMs: lr.ms }
    }

    const summaryStr = lanesToRun
      .filter((l) => stats[l])
      .map((l) => `${l}: hDiff=${stats[l].avgHdiff}% MAE=${stats[l].avgMae}% SSIM=${stats[l].avgSsim} (${stats[l].nativeMs}ms)`)
      .join(' | ')
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ stats, rows }, null, 2))
    fs.writeFileSync(path.join(outDir, 'index.html'), buildVerifyHtml(rows, outDir, { lanes: lanesToRun, maxHdiff, summary: summaryStr }))
    log(`verify batch (${baseItems.length} screens): ${summaryStr} | total ${secs(t)}`)
    log('gallery:', path.join(outDir, 'index.html'))
    if (driftCount > 0) {
      log(`warning: ${driftCount} screen(s) exceeded --max-hdiff ${maxHdiff}%`)
    }
    if (clipCount > 0) {
      console.error(`verify FAIL: ${clipCount} clipping issue(s) (content cut off by its container), see CLIPPED above`)
      process.exitCode = 1
    }
  } else if (cmd === 'inspect') {
    const names = (screen || '').split(',').map((s) => s.trim()).filter(Boolean)
    if (!names.length) { console.error('usage: match-dev.mjs inspect <Spec1,Spec2,...>'); process.exit(2) }
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
    const swift = fs.readFileSync(path.join(repoRoot, 'OnlyTrails/MatchUI/Generated/MatchSchema.swift'), 'utf8')
    for (const raw of names) {
      const name = raw.replace(/(?:^|_)([a-z])/g, (_, c) => c.toUpperCase())
      const facts = swift.match(new RegExp(`struct ${name}Facts:[\\s\\S]*?func encodedJSON`))?.[0]?.replace(/func encodedJSON$/, '').trim() || '(no Facts)'
      const cmds = swift.match(new RegExp(`enum ${name}Cmd:[\\s\\S]*?static func parseAll`))?.[0]?.replace(/static func parseAll$/, '').trim() || '(no Cmd)'
      const slots = swift.match(new RegExp(`enum ${name}Slot:[\\s\\S]*?\\}`))?.[0]?.trim() || ''
      const parts = swift.match(new RegExp(`enum ${name}Part:[\\s\\S]*?\\}`))?.[0]?.trim() || ''
      const rsId = raw.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
      const flatRs = path.join(repoRoot, 'rust/nav-core/src', `${rsId}.rs`)
      const dirRs = path.join(repoRoot, 'rust/nav-core/src', rsId, 'mod.rs')
      const rsFile = fs.existsSync(flatRs) ? flatRs : dirRs
      const cfg = fs.existsSync(rsFile) ? (fs.readFileSync(rsFile, 'utf8').match(/config:\s*\{[^}]*\}/)?.[0] || '') : ''
      console.log(`=== ${name} ===\n${facts}\n${cmds}${slots ? '\n' + slots : ''}${parts ? '\n' + parts : ''}${cfg ? '\n' + cfg : ''}\n`)
    }
  } else if (cmd === 'dump') {
    const cases = o.case ? o.case.split(',') : []
    if (o.check) {
      const r = dumpCheck(screen, { cases, fixture: o.fixture })
      if (!r.ok) {
        console.error(r.error || `${screen}: vectors differ`)
        process.exit(3)
      }
    } else {
      const v = dump(screen, { cases, fixture: o.fixture })
      process.stdout.write(JSON.stringify(v, null, 1) + '\n')
    }
  } else if (cmd === 'shot') {
    const t = Date.now()
    const v = dump(screen, { cases: o.case ? o.case.split(',') : [], fixture: o.fixture })
    const items = v.cases.map((c) => ({ name: screen + '-' + c.name + (o.locale ? '-' + o.locale : '') + (o.dark ? '-dark' : '') + (o.big ? '-big' : ''), screen: c.screen }))
    const which = o.ios || o.android ? ['ios', 'android'].filter((l) => o[l]) : ['ios', 'android']
    const res = await render(items, { locale: o.locale, dark: o.dark, big: o.big, width: o.width && Number(o.width), cockpit: o.cockpit }, which)
    for (const [lane, r] of Object.entries(res)) {
      if (r.error) console.log(lane + ': ' + r.error)
      for (const f of r.files || []) {
        console.log(f)
        for (const issue of r.issues?.[f] || []) console.log('  ' + issue)
      }
      const clipped = Object.values(r.issues || {}).flat().length
      if (clipped) log(lane + ': ' + clipped + ' clipping issue(s), listed under their screens')
      if (r.ms != null) log(lane + ': ' + r.files.length + ' screens rendered in ' + r.ms + ' ms')
    }
    log('total', secs(t))
  } else if (cmd === 'review') {
    await review(screen, o)
  } else if (cmd === 'stop') {
    stop()
  } else {
    console.error('usage: match-dev.mjs fast <screens|--all|--json p> | verify <screens|--all> | batch-new <ids...> | check-icons | review <screen> | shot <screen> | dump <screen> | stop')
    process.exit(2)
  }
}

if (import.meta.url === 'file://' + process.argv[1]) main().then(() => {
  // Exit once stdout has drained (a piped dump is larger than one pipe buffer); verify's
  // headless browser can otherwise keep the process alive.
  process.stdout.write('', () => process.exit(process.exitCode ?? 0))
}, (e) => { console.error(e.message || e); process.exit(1) })
