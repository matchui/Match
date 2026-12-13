#!/usr/bin/env node
// Builds (release, Mac Catalyst) and runs the SwiftUI-vs-UIKit Match renderer benchmark.
//   node run.mjs --project <MatchApps dir> --app showcase [--iters 30] [--renderers a,b] [--shots dir] [--no-uikit]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ios = path.resolve(here, '../../ios/MatchUI')
const argv = process.argv.slice(2)
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d }
const project = path.resolve(opt('project', process.cwd()))
const app = opt('app', 'showcase')
const iters = Number(opt('iters', 30))
const noUIKit = argv.includes('--no-uikit')
const renderers = opt('renderers', noUIKit ? 'swiftui-lazy,swiftui-full' : 'swiftui-lazy,swiftui-full,uikit').split(',')
const work = path.join(os.tmpdir(), 'match-uikit-bench')
const appDir = path.join(work, 'MatchBench.app')
const exe = path.join(appDir, 'Contents/MacOS/MatchBench')
fs.mkdirSync(path.dirname(exe), { recursive: true })

const srcs = ['MatchWire.swift', 'MatchIconMap.swift', 'MatchVector.swift', 'MatchRenderer.swift', 'MatchRuntime.swift', 'MatchBundleStore.swift', 'MatchPatchStore.swift'].map((f) => path.join(ios, f))
srcs.push(path.join(here, 'main.swift'))
if (noUIKit) srcs.push(path.join(here, 'NoUIKit.swift'))
else {
  // The UIKit engine under test is the real one (packages/ios/MatchUIKit); MATCH_WITH_SWIFTUI makes it share the
  // vector model with the SwiftUI renderer compiled beside it.
  const uk = path.resolve(here, '../../ios/MatchUIKit')
  srcs.push(path.join(here, 'MatchUIKitBench.swift'), ...fs.readdirSync(uk).filter((f) => f.endsWith('.swift')).map((f) => path.join(uk, f)))
}

const stampFile = path.join(work, 'stamp')
const stamp = srcs.map((f) => f + ':' + fs.statSync(f).mtimeMs).join('|')
if (!fs.existsSync(exe) || !fs.existsSync(stampFile) || fs.readFileSync(stampFile, 'utf8') !== stamp) {
  const sdk = spawnSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).stdout.trim()
  const t0 = Date.now()
  const r = spawnSync('xcrun', ['swiftc', '-O', '-wmo', '-D', 'MATCH_WITH_SWIFTUI', '-target', 'arm64-apple-ios26.0-macabi', '-sdk', sdk,
    '-F', sdk + '/System/iOSSupport/System/Library/Frameworks', '-I', sdk + '/System/iOSSupport/usr/lib/swift',
    '-module-name', 'MatchBench', '-o', exe, ...srcs], { encoding: 'utf8' })
  if (r.status !== 0) {
    console.error((r.stderr + r.stdout).split('\n').filter((l) => /error/.test(l)).slice(0, 40).join('\n') || r.stderr.slice(-4000))
    process.exit(1)
  }
  fs.writeFileSync(path.join(appDir, 'Contents/Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>' +
    '<key>CFBundleExecutable</key><string>MatchBench</string><key>CFBundleIdentifier</key><string>dev.matchui.bench</string><key>CFBundleName</key><string>MatchBench</string>' +
    '<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1.0</string>' +
    '<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>' +
    '<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict></dict></plist>\n')
  spawnSync('codesign', ['-f', '-s', '-', appDir])
  fs.writeFileSync(stampFile, stamp)
  console.error('built in ' + (Date.now() - t0) + ' ms')
}

// --vectors <dir> [--screens a,b]: screens come from recorded vector files ({cases:[{name, screen}]}) instead of
// an app bundle, e.g. onlyTrails' Tests/match-ui-vectors. No JS runs, so the live scenarios are skipped.
const toggle = argv.includes('--switch') && JSON.parse(fs.readFileSync(opt('switch'), 'utf8'))
const inputs = argv.includes('--inputs') && JSON.parse(fs.readFileSync(opt('inputs'), 'utf8'))
const vectors = opt('vectors', '')
const vecScreens = vectors ? (opt('screens', '') ? opt('screens').split(',') : fs.readdirSync(vectors).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))) : []
const vecCases = vecScreens.map((id) => ({ id, cases: JSON.parse(fs.readFileSync(path.join(vectors, id + '.json'), 'utf8')).cases.filter((c) => c.screen && (c.screen.body || []).length) }))
const bundle = inputs ? '' : toggle ? toggle.bundle : vectors ? '' : path.join(project, 'build/canvas', app + '.js')
const code = inputs || vectors ? '' : fs.readFileSync(bundle, 'utf8')
const cases = inputs || toggle || vectors ? [] : JSON.parse(fs.readFileSync(path.join(project, 'fixtures', app + '.json'), 'utf8')).cases
const fixtures = inputs || toggle ? [] : vectors ? vecCases.filter((v) => v.cases.length).map((v) => ({ name: v.id + '-' + v.cases[0].name, screen: v.cases[0].screen })) : cases.map((c) => {
  const sb = {}; sb.globalThis = sb
  vm.runInNewContext(code, sb)
  const s = sb.__MATCH_BUNDLE__.createSession()
  s.update(JSON.stringify(c.facts ?? {}))
  return { name: c.name, screen: JSON.parse(s.screenJson(c.part ?? '')) }
})

// Synthetic list: N card rows built from the primitives the showcase uses most.
const base = { ...fixtures[0]?.screen, lead: null, peek: [], foot: [], back: null, sheet: null, pg: undefined, bg: null }
const row = (i, price) => ({ t: 'row', gap: 12, va: 'center', bg: '#1C1C1E', r: 14, pad: 12, bd: 'rgba(255,255,255,0.12)', c: [
  { t: 'image', i: ['star.fill', 'bolt.fill', 'heart.fill', 'flame.fill'][i % 4], sz: 22, color: '#0A84FF' },
  { t: 'stack', gap: 2, flex: 1, c: [
    { t: 'text', v: 'Row ' + i + ' title', s: 'lead' },
    { t: 'text', tone: 'dim', v: 'Subtitle text for row ' + i + ' that is long enough to wrap onto a second line', s: 'caption', ml: 2 }] },
  { t: 'text', v: '$' + price, s: 'value', mono: true },
  { t: 'button', a: 'open', label: { t: 'text', v: 'Open', s: 'body' }, s: 'chip' }] })
const vecPairs = vecCases.filter((v) => v.cases.length > 1).map((v) => {
  // the pair of cases that differ least: closest to one tick of real facts
  const a = v.cases[0]; const sa = JSON.stringify(a.screen)
  const b = v.cases.slice(1).map((c) => ({ c, d: Math.abs(JSON.stringify(c.screen).length - sa.length) })).filter((x) => JSON.stringify(x.c.screen) !== sa).sort((x, y) => x.d - y.d)[0]
  return b && { name: v.id + ': ' + a.name + ' <-> ' + b.c.name, a: a.screen, b: b.c.screen }
}).filter(Boolean)
const stress = inputs || toggle ? [] : vectors ? vecPairs : [[50, true], [200, true], [200, false], [1000, false]].map(([n, nested]) => {
  const rowsA = Array.from({ length: n }, (_, i) => row(i, 100 + i))
  const rowsB = rowsA.slice(); rowsB[2] = row(2, 9999)
  const wrap = (rows) => (nested ? [{ t: 'stack', gap: 10, c: rows }] : rows)
  return { name: n + (nested ? ' rows in one Stack' : ' rows at top level'), a: { ...base, body: wrap(rowsA) }, b: { ...base, body: wrap(rowsB) } }
})

// Optional long list for timing scroll passes on the same Mac host as recorded screens.
const scroll = argv.includes('--scroll') ? { ...base, body: Array.from({ length: 1000 }, (_, i) => row(i, 100 + i)) } : undefined
const shots = opt('shots', '')
const repeats = Number(opt('repeats', 1))
// Results are written after every case, so a crash keeps what was measured. Across repeats the complete run
// with the lowest total cold time is kept (least machine noise).
const res = []
for (const rn of [renderers.join('+')]) {
  let best = null
  for (let rep = 0; rep < repeats; rep++) {
    const out = path.join(work, 'results.json')
    const specPath = path.join(work, 'spec.json')
    let everyCase
    if (vectors && argv.includes('--every-case')) {
      everyCase = path.join(work, 'every-case.json')
      const all = fs.readdirSync(vectors).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(vectors, f), 'utf8')).cases.filter((c) => c.screen).map((c) => ({ name: f.slice(0, -5) + '/' + c.name, screen: c.screen })))
      fs.writeFileSync(everyCase, JSON.stringify(all))
    }
    fs.writeFileSync(specPath, JSON.stringify({ bundle, out, iters, renderers, fixtures, stress, scroll, everyCase, ...(toggle && { toggle }), ...(inputs && { inputs }), ...(shots && rep === 0 ? { shots: path.resolve(shots) } : {}) }))
    fs.rmSync(out, { force: true })
    const r = spawnSync(exe, ['--spec', specPath], { encoding: 'utf8', timeout: 900000, stdio: ['ignore', 'inherit', argv.includes('--verbose') ? 'inherit' : 'pipe'] })
    if (r.status !== 0) console.error(rn + ' run ' + rep + ' ended early: status ' + r.status + ' signal ' + r.signal + ' (results up to that point are kept)\n' + (r.stderr || '').split('\n').filter((l) => /fatal|abort|precondition|error/i.test(l)).slice(-5).join('\n'))
    if (!fs.existsSync(out)) continue
    const rows = JSON.parse(fs.readFileSync(out, 'utf8')).results
    const score = rows.filter((x) => x.scenario === 'cold').reduce((s, x) => s + x.render.median, 0)
    if (!best || rows.length > best.rows.length || (rows.length === best.rows.length && score < best.score)) best = { rows, score }
  }
  if (best) res.push(...best.rows)
}
if (inputs && res.length !== inputs.length * renderers.length) throw Error('Incomplete input benchmark')
if (toggle && res.length !== 2 * renderers.length) throw Error('Incomplete switch benchmark')
const dst = opt('out', '')
if (dst) fs.writeFileSync(path.resolve(dst), JSON.stringify(res, null, 1))
const f = (x) => (x == null ? '' : x.toFixed(2))
const rc = res.find((x) => x.scenario === 'reuse-check')
if (rc) console.log('\nreuse-check (updated tree vs fresh tree, uikit): ' + (rc.mismatches.length ? 'MISMATCH ' + rc.mismatches.join(', ') : 'all ' + fixtures.length + ' pairs identical'))
const ec = res.find((r) => r.scenario === 'every-case')
if (ec) console.log('every recorded case through MUFragmentView: ' + ec.rendered + ' rendered, ' + ec.empty + ' empty, ' + ec.failed.length + ' failed ' + ec.failed.slice(0, 8).join(', '))
console.log('distinct fixture bodies: ' + new Set(fixtures.map((f) => JSON.stringify([f.screen.peek, f.screen.body]))).size + ' of ' + fixtures.length)
for (const sc of [...new Set(res.map((x) => x.scenario))].filter((s) => s !== 'reuse-check' && s !== 'every-case')) {
  console.log('\n## ' + sc + '  (ms, median / p95)')
  for (const cs of [...new Set(res.filter((x) => x.scenario === sc).map((x) => x.case))]) {
    const cells = renderers.map((rn) => {
      const x = res.find((y) => y.scenario === sc && y.case === cs && y.renderer === rn)
      if (!x) return rn + ': -'
      if (sc === 'replay') return rn + ': CPU ' + f(x.cpu.median) + ' / ' + f(x.cpu.p95)
      const extra = sc === 'live' ? ' [js ' + f(x.js.median) + ' dec ' + f(x.decode.median) + ' tot ' + f(x.total.median) + ' chg ' + x.changed + ']' : ''
      // An update pair alternates two directions that cost differently, so its mean is the fair figure.
      return rn + ': ' + (sc === 'stress-update' || sc === 'first-update' ? 'mean ' + f(x.render.mean) + ' med ' + f(x.render.median) : f(x.render.median) + ' / ' + f(x.render.p95)) + extra + (x.sync === false ? ' ASYNC!' : '') + (x.fallbacks ? ' fb=' + x.fallbacks : '') + (x.layers ? ' L=' + x.layers : '')
    })
    console.log(cs.padEnd(30) + cells.join('   |   '))
  }
}
