#!/usr/bin/env node
// Checks and times the two MatchQuickJs of packages/android: src/quickjs (zipline) and src/quickjs-ng.
//   node run.mjs sizes                          builds the four ABIs; stripped sizes beside zipline's, 16 KB alignment
//   node run.mjs test  [--project <dir>]        the contract tests, then every fixture case on both engines, compared
//   node run.mjs bench [--project <dir>] [--rounds 5] [--samples 10] [--only a,b] [--json out.json]
// On this computer's JVM, or with --device <adb serial> on Android: no app is installed, app_process runs it from
// /data/local/tmp. Times from a JVM or an emulator say nothing about a phone.
// <dir> has a match.config.json, or is a MatchApps checkout (fixtures/<app>.json, apps/<app>/…). It is only read.
// Needs Java 17; for sizes and --device also ANDROID_HOME with an NDK (or ANDROID_NDK_HOME), cmake and build-tools.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadMatchConfig } from '../../config/index.mjs'
import { fetched, jars, java } from '../android-views/runner.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const android = path.resolve(here, '../../android/src')
const argv = process.argv.slice(2)
const mode = argv[0]
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d }
const device = opt('device')
const work = path.join(process.env.MATCH_ANDROID_DIR || path.join(os.homedir(), '.cache/match-android'), 'quickjs')
const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64']
const ENGINES = ['zipline', 'ng']
const folder = { zipline: 'quickjs', ng: 'quickjs-ng' }
const JOBS = '4'
fs.mkdirSync(work, { recursive: true })

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 << 20, cwd: work, ...opts })
  if (r.status !== 0) throw new Error([path.basename(cmd), ...args.slice(-3)].join(' ') + ' failed:\n' + (r.error ? String(r.error) : (r.stdout + r.stderr).slice(-6000)))
  return r.stdout
}
const newest = (dir) => fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)

function sdk() {
  const home = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), 'Library/Android/sdk')].find((d) => d && fs.existsSync(d))
  if (!home) throw new Error('set ANDROID_HOME')
  return home
}
const ndk = () => process.env.ANDROID_NDK_HOME || path.join(sdk(), 'ndk', newest(path.join(sdk(), 'ndk')))
const llvm = (tool) => { const at = path.join(ndk(), 'toolchains/llvm/prebuilt'); return path.join(at, newest(at), 'bin', tool) }

/** libmatchquickjs for an ABI, or for this computer: with asserts for the tests, so a leaked JavaScript object stops them. */
function library(abi, type) {
  const at = path.join(work, 'build', (abi ?? 'host') + '-' + type)
  const tools = process.env.ANDROID_HOME && fs.existsSync(path.join(process.env.ANDROID_HOME, 'cmake')) ? path.join(process.env.ANDROID_HOME, 'cmake', newest(path.join(process.env.ANDROID_HOME, 'cmake')), 'bin/cmake') : 'cmake'
  const args = ['-S', path.join(android, 'quickjs-ng/cpp'), '-B', at, '-DCMAKE_BUILD_TYPE=' + type]
  if (fs.existsSync(path.join(path.dirname(tools), 'ninja'))) args.push('-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=' + path.join(path.dirname(tools), 'ninja'))
  if (abi) args.push('-DCMAKE_TOOLCHAIN_FILE=' + path.join(ndk(), 'build/cmake/android.toolchain.cmake'), '-DANDROID_ABI=' + abi, '-DANDROID_PLATFORM=android-24')
  else {
    const home = /java\.home = (.*)/.exec(spawnSync(java(), ['-XshowSettings:properties', '-version'], { encoding: 'utf8' }).stderr)[1]
    args.push(`-DCMAKE_C_FLAGS=-I"${home}/include" -I"${home}/include/${process.platform === 'darwin' ? 'darwin' : 'linux'}"`)
  }
  run(tools, args)
  run(tools, ['--build', at, '--parallel', JOBS])
  const built = path.join(at, fs.readdirSync(at).find((f) => /^libmatchquickjs\.(so|dylib)$/.test(f)))
  if (!abi) return built
  const stripped = path.join(at, 'stripped', 'libmatchquickjs.so')
  fs.mkdirSync(path.dirname(stripped), { recursive: true })
  run(llvm('llvm-strip'), ['--strip-unneeded', '-o', stripped, built])
  return stripped
}

/** Zipline's Android library unpacked. */
async function zipline() {
  const aar = await fetched(jars(path.join(here, 'jars.txt')).data[0])
  const at = path.join(work, path.basename(aar, '.aar'))
  if (!fs.existsSync(at)) { fs.mkdirSync(at + '.new', { recursive: true }); run('unzip', ['-qo', aar, '-d', at + '.new']); fs.renameSync(at + '.new', at) }
  return at
}

async function sizes() {
  const theirs = await zipline()
  const rows = []
  for (const abi of ABIS) {
    const row = { abi }
    for (const [name, file] of [['quickjs-ng', library(abi, 'RelWithDebInfo')], ['zipline', path.join(theirs, 'jni', abi, 'libquickjs.so')]]) {
      const load = run(llvm('llvm-readelf'), ['-lW', file]).split('\n').filter((l) => /^\s*LOAD/.test(l)).map((l) => Number(l.trim().split(/\s+/).at(-1)))
      row[name + ' bytes'] = fs.statSync(file).size
      row[name + ' deflated'] = Number(run('sh', ['-c', 'gzip -9 -c "$1" | wc -c', 'sh', file]))
      row[name + ' align'] = '0x' + Math.min(...load).toString(16)
      if (name === 'quickjs-ng' && Math.min(...load) < 0x4000) throw new Error(abi + ' is not aligned to 16 KB pages')
    }
    rows.push(row)
  }
  console.table(rows)
}

/** Main.kt with one engine's MatchQuickJs: the class path for a JVM, or a folder ready for a device. */
async function program(engine, abi, type) {
  const views = jars()
  const tools = await Promise.all(views.build.map(fetched))
  const libs = await Promise.all(views.run.filter((j) => /^(kotlin-stdlib|annotations-13|trove4j|kotlinx-coroutines-core)/.test(j.file)).map(fetched))
  const stdlib = libs.find((f) => f.includes('kotlin-stdlib'))
  const theirs = engine !== 'zipline' ? null : abi ? path.join(await zipline(), 'classes.jar') : await fetched(jars(path.join(here, 'jars.txt')).run[0])
  const sdkJar = abi && path.join(sdk(), 'platforms', newest(path.join(sdk(), 'platforms')), 'android.jar')
  const sources = [path.join(here, 'Main.kt'), path.join(android, 'main/kotlin/match/MatchSession.kt'), path.join(android, folder[engine], 'kotlin/match/MatchQuickJs.kt'),
    ...(abi ? [] : ['Log', 'Context', 'JSONObject'].map((f) => path.join(here, 'jvm', f + '.kt')))]
  const key = crypto.createHash('sha256').update(sources.map((f) => fs.readFileSync(f, 'utf8')).join('\0')).digest('hex').slice(0, 12)
  const at = path.join(work, [engine, abi ?? 'jvm', key].join('-'))
  const jar = path.join(at, 'main.jar')
  if (!fs.existsSync(jar)) {
    fs.mkdirSync(at, { recursive: true })
    const r = run(java(), ['-Xmx1g', '-cp', [...tools, ...libs].join(path.delimiter), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect', '-nowarn',
      '-Xskip-metadata-version-check', '-jvm-target', '17', '-cp', [stdlib, theirs, sdkJar].filter(Boolean).join(path.delimiter), '-d', jar + '.new.jar', ...sources])
    if (r) console.error(r)
    fs.renameSync(jar + '.new.jar', jar)
  }
  if (!abi) return { cp: [jar, stdlib, theirs].filter(Boolean), libs: engine === 'ng' ? path.dirname(library(null, type)) : null }
  const dex = path.join(at, 'main-dex.jar')
  if (!fs.existsSync(dex)) {
    const tools = path.join(sdk(), 'build-tools')
    run(java(), ['-Xmx1g', '-cp', path.join(tools, newest(tools), 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '26', '--lib', sdkJar, '--output', dex, ...[jar, stdlib, theirs].filter(Boolean)])
  }
  return { dex, so: engine === 'ng' ? library(abi, 'RelWithDebInfo') : path.join(await zipline(), 'jni', abi, 'libquickjs.so') }
}

/** The project's bundles and fixture cases as Main.kt reads them. */
function inputs() {
  const at = fs.mkdtempSync(path.join(work, 'inputs-'))
  process.once('exit', () => fs.rmSync(at, { recursive: true, force: true }))
  fs.copyFileSync(path.join(here, 'contract.js'), path.join(at, 'contract.js'))
  const project = opt('project')
  if (!project) return { at, ids: [], cases: 0 }
  const root = path.resolve(project)
  const cfg = fs.existsSync(path.join(root, 'match.config.json')) ? loadMatchConfig({ startDir: root }) : null
  const fixtures = cfg?.fixtures ?? path.join(root, 'fixtures')
  const only = opt('only')?.split(',')
  const ids = []
  let cases = 0
  for (const f of fs.readdirSync(fixtures).filter((f) => f.endsWith('.json')).sort()) {
    const id = f.slice(0, -5)
    const bundle = (cfg ? [path.join(cfg.bundlesOut, id + '.js')] : ['build/canvas/' + id + '.js', `apps/${id}/ios/Resources/${id}.js`].map((p) => path.join(root, p))).find(fs.existsSync)
    const list = JSON.parse(fs.readFileSync(path.join(fixtures, f), 'utf8')).cases
    if (!bundle || !list?.length || (only && !only.includes(id))) continue
    const out = []
    const int = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); out.push(b) }
    const text = (s) => { const b = Buffer.from(s); int(b.length); out.push(b) }
    const json = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
    int(list.length)
    for (const c of list) {
      text(c.name); text(c.part ?? ''); text(JSON.stringify(c.facts ?? {}))
      const config = Object.entries(c.config ?? {})
      int(config.length)
      for (const [k, v] of config) { text(k); text(json(v)) }
      const steps = [
        ...(c.taps ?? []).map((t) => { const [a, b] = Array.isArray(t) ? t : typeof t === 'string' ? [t] : [t.action ?? t.a, t.arg ?? t.x]; return ['tap', a, typeof b === 'string' ? b : ''] }),
        ...(c.events ?? []).map((e) => ['event', json(e), '']),
        ...(c.clock > 0 ? [['advance', String(c.clock), '']] : []),
      ]
      int(steps.length)
      for (const s of steps) s.forEach(text)
    }
    fs.copyFileSync(bundle, path.join(at, id + '.js'))
    fs.writeFileSync(path.join(at, id + '.cases'), Buffer.concat(out))
    ids.push(id)
    cases += list.length
  }
  return { at, ids, cases }
}

/** Puts everything where it runs; answers a function that runs Main there. */
async function host(type, input) {
  if (!device) {
    const programs = {}
    for (const e of ENGINES) programs[e] = await program(e, null, type)
    return {
      where: `JVM on ${os.type()} ${os.arch()}, not Android`,
      main: (e, args) => run(java(), [...(programs[e].libs ? ['-Djava.library.path=' + programs[e].libs] : []), '-cp', programs[e].cp.join(path.delimiter), 'MainKt', args[0], e, input.at, ...args.slice(1)]),
      read: (f) => fs.readFileSync(f, 'utf8'),
      out: (name) => path.join(input.at, name),
      done: () => {},
    }
  }
  const adb = (...args) => run('adb', ['-s', device, ...args])
  const prop = (k) => adb('shell', 'getprop', k).trim()
  const abi = opt('abi', prop('ro.product.cpu.abi'))
  const at = '/data/local/tmp/match-quickjs'
  adb('shell', 'rm', '-rf', at)
  adb('shell', 'mkdir', '-p', at)
  adb('push', input.at, at + '/inputs')
  for (const e of ENGINES) {
    const p = await program(e, abi, type)
    adb('shell', 'mkdir', '-p', at + '/' + e)
    adb('push', p.dex, `${at}/${e}/main.jar`)
    adb('push', p.so, `${at}/${e}/`)
    adb('shell', 'chmod', '444', `${at}/${e}/main.jar`) // Android 14 loads no dex it could write
  }
  return {
    where: `${prop('ro.product.model')}, Android ${prop('ro.build.version.release')}, ${abi}` + (prop('ro.kernel.qemu') === '1' || prop('ro.boot.qemu') === '1' ? ' (EMULATOR, not a phone)' : ''),
    main: (e, args) => adb('shell', `CLASSPATH=${at}/${e}/main.jar app_process -Djava.library.path=${at}/${e} /system/bin MainKt ${args[0]} ${e} ${at}/inputs ${args.slice(1).join(' ')}`),
    read: (f) => adb('shell', 'cat', f),
    out: (name) => at + '/' + name,
    done: () => adb('shell', 'rm', '-rf', at),
  }
}

async function test() {
  const input = inputs()
  const h = await host('Debug', input)
  console.log(h.where)
  try {
    for (const e of ENGINES) console.log(e.padEnd(8) + 'contract: ' + h.main(e, ['contract']).trim())
    if (!input.ids.length) return console.log('no --project: no bundles were replayed')
    const said = ENGINES.map((e) => { h.main(e, ['replay', h.out(e + '.txt')]); return h.read(h.out(e + '.txt')).split('\n') })
    const differ = said[0].flatMap((l, i) => (l === said[1][i] ? [] : [[l, said[1][i]]]))
    const errors = said[1].filter((l) => l.includes('\tthrows: ')).length
    console.log(`${input.ids.length} bundles, ${input.cases} cases: ${said[0].length - 1} answers, ${differ.length} differ, ${errors} are errors`)
    for (const [a, b] of differ.slice(0, 5)) {
      const i = [...a].findIndex((c, i) => c !== b?.[i])
      console.log(`  ${a.split('\t')[0]}\n    zipline    …${a.slice(Math.max(0, i - 60), i + 100)}\n    quickjs-ng …${b?.slice(Math.max(0, i - 60), i + 100)}`)
    }
    if (differ.length || said[0].length !== said[1].length) process.exitCode = 1
  } finally { h.done() }
}

const median = (l) => { const s = [...l].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }

async function bench() {
  const input = inputs()
  if (!input.ids.length) throw new Error('bench needs --project <dir> with bundles and fixtures')
  const h = await host('Release', input)
  const rounds = Number(opt('rounds', 5)), samples = Number(opt('samples', 10))
  const got = {}
  try {
    for (let r = 0; r < rounds; r++) {
      for (const e of r % 2 ? [...ENGINES].reverse() : ENGINES) {
        for (const line of h.main(e, ['bench', samples]).split('\n')) {
          const [what, id, list] = line.split('\t')
          if (list) (((got[what] ??= {})[id] ??= {})[e] ??= []).push(...list.trim().split(' ').map(Number))
        }
      }
      console.error(`round ${r + 1} of ${rounds}`)
    }
  } finally { h.done() }
  console.log(`${h.where}\n${input.ids.length} apps, ${rounds} rounds of ${samples} samples; the median of each app; load ${os.loadavg()[0].toFixed(1)} on this computer`)
  const names = { start: 'start and first screen', facts: 'new facts and redraw', tap: 'tap and redraw', memory: 'native memory a session' }
  const rows = {}
  for (const [what, byApp] of Object.entries(got)) {
    const m = Object.values(byApp).map((a) => ENGINES.map((e) => median(a[e])))
    const ratios = m.map(([z, n]) => n / z)
    const shown = (i) => (what === 'memory' ? (median(m.map((x) => x[i])) / 1024).toFixed(0) + ' KB' : (median(m.map((x) => x[i])) / 1e6).toFixed(3) + ' ms')
    rows[names[what]] = { apps: m.length, zipline: shown(0), 'quickjs-ng': shown(1), ratio: Math.exp(ratios.reduce((a, r) => a + Math.log(r), 0) / ratios.length).toFixed(2), range: Math.min(...ratios).toFixed(2) + '-' + Math.max(...ratios).toFixed(2) }
  }
  console.table(rows)
  if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify({ where: h.where, rounds, samples, ns: got }))
}

const modes = { sizes, test, bench }
if (!modes[mode]) { console.error('usage: node run.mjs sizes|test|bench [--project <dir>] [--device <serial>]'); process.exit(2) }
await modes[mode]()
