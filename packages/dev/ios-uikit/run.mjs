#!/usr/bin/env node
// Builds the Match dev harness for Mac Catalyst and renders fixture cases to PNGs.
//   node run.mjs --project <MatchApps dir> --app showcase [--renderer uikit|swiftui|both] [--only a,b] [--out dir]
// --fast waits once after all synchronous UIKit actions for strictTaps fixtures.
// Keep it off for presentation transitions or asynchronous app callbacks.
// The "uikit" binary is the SwiftUI-free MatchUIKit host: the build fails if it links SwiftUI.
// The "swiftui" binary is the old MatchAppHost, kept as the visual reference (facts only, no taps).
import { tapPair } from '../fixture-taps.mjs'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ios = path.resolve(here, '../../ios')
const argv = process.argv.slice(2)
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d }
const project = path.resolve(opt('project', process.cwd()))
const app = opt('app', 'showcase')
const which = opt('renderer', 'both')
const only = opt('only', '').split(',').filter(Boolean)
const out = path.resolve(opt('out', path.join(project, 'build/ios-shots', app)))
const work = path.join(os.tmpdir(), 'match-ios-uikit')
const swiftFiles = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.swift')).map((f) => path.join(dir, f))

// Keep the compiler product reusable but isolate the signed bundle, resources
// and launch specification. Two workers must never re-sign a running app.
fs.mkdirSync(work, { recursive: true })
const runDir = fs.mkdtempSync(path.join(work, 'run-'))
process.once('exit', () => fs.rmSync(runDir, {recursive: true, force: true}))

function checked(command, args) {
  const r = spawnSync(command, args, {encoding:'utf8'})
  if (r.error) throw r.error
  if (r.status !== 0) throw Error(command + ' failed: ' + (r.stderr || r.signal))
  return r.stdout
}

function build(name) {
  const appDir = path.join(runDir, name + '.app')
  const exe = path.join(appDir, 'Contents/MacOS/' + name)
  fs.mkdirSync(path.dirname(exe), { recursive: true })
  fs.mkdirSync(path.join(appDir, 'Contents/Resources'), { recursive: true })
  const srcs = name === 'uikit'
    ? [...['MatchWire.swift', 'MatchIconMap.swift', 'MatchRuntime.swift', 'MatchBundleStore.swift', 'MatchPatchStore.swift'].map((f) => path.join(ios, 'MatchUI', f)), ...swiftFiles(path.join(ios, 'MatchUIKit'))]
    : swiftFiles(path.join(ios, 'MatchUI'))
  srcs.push(path.join(here, 'main.swift'))
  const sdk = checked('xcrun', ['--sdk', 'macosx', '--show-sdk-path']).trim()
  const flags = ['-O', '-wmo', '-D', 'DEBUG', ...(name === 'swiftui' ? ['-D', 'MATCH_WITH_SWIFTUI'] : []),
    '-target', 'arm64-apple-ios26.0-macabi', '-sdk', sdk,
    '-F', sdk + '/System/iOSSupport/System/Library/Frameworks', '-I', sdk + '/System/iOSSupport/usr/lib/swift',
    '-module-name', 'MatchHarness']
  const key = createHash('sha256').update(JSON.stringify(flags))
  const compiler = checked('xcrun', ['--find','swiftc']).trim()
  key.update(compiler).update(String(fs.statSync(compiler).mtimeMs))
  for (const f of srcs) key.update(f).update(fs.readFileSync(f))
  const cache = path.join(work, name + '-' + key.digest('hex'))
  if (fs.existsSync(cache)) {
    fs.copyFileSync(cache, exe, fs.constants.COPYFILE_FICLONE)
  } else {
    const t0 = Date.now()
    const r = spawnSync('xcrun', ['swiftc', ...flags, '-o', exe, ...srcs], {encoding:'utf8'})
    if (r.status !== 0) {
      console.error((r.stderr + r.stdout).split('\n').filter((l) => /error/.test(l)).slice(0, 40).join('\n') || r.stderr.slice(-4000))
      process.exit(1)
    }
    const staged = path.join(runDir, name + '-cache')
    fs.copyFileSync(exe, staged, fs.constants.COPYFILE_FICLONE)
    fs.renameSync(staged, cache)
    console.error(name + ' built in ' + (Date.now() - t0) + ' ms')
  }
  fs.writeFileSync(path.join(appDir, 'Contents/Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>' +
    '<key>CFBundleExecutable</key><string>' + name + '</string><key>CFBundleIdentifier</key><string>dev.matchui.harness.' + name + '</string><key>CFBundleName</key><string>' + name + '</string>' +
    '<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1.0</string>' +
    '<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>' +
    '<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict></dict></plist>\n')
  if (name === 'uikit') {
    // The gate: the UIKit host must not link SwiftUI (or Swift Charts, which is built on it), directly or not.
    const libs = checked('otool', ['-L', exe])
    const bad = libs.split('\n').filter((l) => /SwiftUI|Charts\.framework/.test(l))
    if (bad.length) { console.error('uikit binary links SwiftUI:\n' + bad.join('\n')); process.exit(1) }
    console.error('uikit binary: no SwiftUI linked (' + libs.split('\n').length + ' libraries checked)')
  }
  return { appDir, exe }
}

const cases = JSON.parse(fs.readFileSync(path.join(project, 'fixtures', app + '.json'), 'utf8')).cases
  .filter((c) => !only.length || only.includes(c.name))
const missing = only.filter(id => !cases.some(c => c.name === id))
if (missing.length) throw Error('Unknown fixture(s) in ' + app + ': ' + missing.join(', '))
if (!['uikit','swiftui','both'].includes(which)) throw Error('Unknown renderer ' + which)
const js = path.join(project, 'apps', app, 'ios/Resources', app + '.js')
let failed = false
for (const name of which === 'both' ? ['uikit', 'swiftui'] : [which]) {
  const { appDir, exe } = build(name)
  fs.copyFileSync(js, path.join(appDir, 'Contents/Resources', app + '.js'))
  const fontDir = path.join(project, 'apps', app, 'fonts')
  if (fs.existsSync(fontDir)) for (const f of fs.readdirSync(fontDir)) fs.copyFileSync(path.join(fontDir, f), path.join(appDir, 'Contents/Resources', f))
  checked('codesign', ['-f', '-s', '-', appDir])
  const dir = path.join(out, name)
  fs.mkdirSync(dir, { recursive: true })
  const spec = path.join(runDir, name + '-spec.json')
  fs.writeFileSync(spec, JSON.stringify({ find: opt('find', undefined), bundle: app, out: dir, width: Number(opt('width',390)), height: Number(opt('height',844)),
    cases: cases.map((c) => ({
      name: c.name, facts: JSON.stringify(c.facts ?? {}),
      taps: name === 'uikit' ? (c.nativeTaps ?? (c.strictTaps ? c.taps?.map(tapPair) : undefined)) : undefined,
      events: c.strictTaps ? c.events?.map(event => JSON.stringify(event)) : undefined,
      clock: c.strictTaps ? (c.clock ?? 0) : undefined,
      drive: c.drive, scrollY: c.scrollY,
      expect: c.expect ?? (c.strictTaps ? c.expectText : undefined),
      expectFits: c.expectFits, expectCentered: c.expectCentered, expectPages: c.expectPages, expectSheet: c.expectSheet ?? undefined, swipe: c.swipe,
      fast: name === 'uikit' && c.strictTaps === true && argv.includes('--fast'),
      wait: opt('wait', undefined) && Number(opt('wait')),
    })) }))
  const r = spawnSync(exe, [spec], { encoding: 'utf8', timeout: 240000 })
  if (r.status !== 0) {
    failed = true
    console.error(name + ' exited ' + (r.status ?? r.signal) + '\n' + (r.stderr || '').split('\n').filter((l) => !/^\d{4}-/.test(l) || /rror|atal/.test(l)).slice(-25).join('\n'))
    continue
  }
  const rep = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'))
  if (rep.length !== cases.length || rep.some((e, i) => e.name !== cases[i].name)) { failed = true; console.error("Fixture report does not match requested cases") }
  for (const e of rep) if (name === 'uikit' && e.layoutErrors?.length) {
    failed = true
    console.error('FAIL ' + e.name + ': ' + e.layoutErrors.join(' | '))
  }
  // Every native control that was operated must have reached the JS runtime as an action.
  for (const e of rep) if (name === 'uikit' && e.driven && (e.driven.some((d) => d.startsWith('lost')) || e.actions.length < e.driven.length)) { failed = true; console.error('FAIL ' + e.name + ': ' + e.driven.length + ' controls driven, ' + e.actions.length + ' actions received') }
  // `expect`: label texts that must be on screen once the case has run.
  for (const e of rep) if (name === 'uikit' && e.unfitted?.length) { failed = true; console.error('FAIL ' + e.name + ': clipped or absent label: ' + e.unfitted.join(' | ')) }
  for (const e of rep) if (name === 'uikit' && e.missing && e.missing.length) { failed = true; console.error('FAIL ' + e.name + ': not on screen: ' + e.missing.join(' | ')) }
  for (const e of rep) console.log(name.padEnd(8) + e.name.padEnd(22) + (e.firstMs.toFixed(0) + ' ms').padStart(8) + String(e.views).padStart(6) + ' views' + (e.driven ? '  drove ' + e.driven.join(',') + ' → ' + e.actions.join(' ') : '') + (e.presented ? '  presented ' + e.presented : '') + (e.found ? '\n    ' + e.found.join('\n    ') : ''))
}
console.log('shots: ' + out)
process.exit(failed ? 1 : 0)
