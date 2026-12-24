// Builds and drives the standalone Android renderer for Match UI: the Views engine apps ship (packages/android) with Main.kt,
// compiled against layoutlib (Android's own view code for the desktop) and run on a plain Java 17. No Android SDK, no
// Gradle, no app: the jars are the pinned ones of jars.txt. The twin of ios-catalyst/runner.mjs.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const engineDir = path.resolve(here, '../../android/src/main/kotlin/match')
// its own folder for a host that keeps an engine of its own (a service), else one for this user
const cacheRoot = process.env.MATCH_ANDROID_DIR || path.join(os.homedir(), '.cache/match-android')
const libs = path.join(cacheRoot, 'lib')
// Screens a host draws in one go, and hosts drawing at once: each takes a second or two to start, and a short list waits for one.
const CHUNK = 16
const HOSTS = Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function java() {
  const homes = [process.env.MATCH_JAVA_HOME, process.env.JAVA_HOME, '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home', '/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home', '/usr/lib/jvm/default-java']
  for (const home of homes) {
    const bin = home && path.join(home, 'bin/java')
    if (bin && fs.existsSync(bin) && version(bin) >= 17) return bin
  }
  if (version('java') >= 17) return 'java'
  throw new Error('the Android renderer needs Java 17 or newer (set JAVA_HOME)')
}
const version = (bin) => Number(/version "(\d+)/.exec(spawnSync(bin, ['-version'], { encoding: 'utf8' }).stderr || '')?.[1] || 0)

const platform = () => process.platform === 'darwin' ? (process.arch === 'arm64' ? 'mac-arm' : 'mac') : process.platform === 'linux' && process.arch === 'x64' ? 'linux' : null

export function jars() {
  const out = { run: [], build: [], data: [] }
  let list
  for (const line of fs.readFileSync(path.join(here, 'jars.txt'), 'utf8').split('\n')) {
    if (line.startsWith('[')) { list = out[line.slice(1, -1)]; continue }
    const m = /^(google|central) ([\w.-]+):([\w.-]+):([\w.-]+)(?::([\w-]+))?(?:@(\w+))? ([0-9a-f]{64})$/.exec(line)
    if (!m) continue
    const [, repo, group, name, v, classifier, ext = 'jar', sha] = m
    const file = name + '-' + v + (classifier ? '-' + classifier : '') + '.' + ext
    list.push({ file, sha, classifier, ext, url: (repo === 'google' ? 'https://dl.google.com/dl/android/maven2/' : 'https://repo1.maven.org/maven2/') + [group.replaceAll('.', '/'), name, v, file].join('/') })
  }
  out.data = out.data.filter((j) => !j.classifier || j.classifier === platform())
  return out
}

export async function fetched(jar) {
  fs.mkdirSync(libs, { recursive: true })
  const at = path.join(libs, jar.file)
  if (fs.existsSync(at)) return at
  const r = await fetch(jar.url)
  if (!r.ok) throw new Error('could not get ' + jar.url + ': ' + r.status)
  const bytes = Buffer.from(await r.arrayBuffer())
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== jar.sha) throw new Error(jar.file + ' is not the file jars.txt names')
  fs.writeFileSync(at + '.' + process.pid, bytes)
  fs.renameSync(at + '.' + process.pid, at)
  return at
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts })
  if (r.status !== 0) throw new Error(path.basename(cmd) + ' failed:\n' + (r.error ? String(r.error) : (r.stderr || r.stdout).slice(-4000)))
  return r.stdout
}

/** The jars, Android's data unpacked, and the class layoutlib keeps under another name: once a machine. */
async function library() {
  if (!platform()) throw new Error('the Android renderer runs on macOS and on Linux x64')
  const list = jars()
  const id = crypto.createHash('sha256').update(fs.readFileSync(path.join(here, 'jars.txt'))).update(fs.readFileSync(path.join(here, 'BuildClass.java'))).digest('hex').slice(0, 16)
  const data = path.join(cacheRoot, 'android-' + id)
  fs.mkdirSync(libs, { recursive: true })
  const get = async (l) => Promise.all(l.map(fetched))
  const cp = (await get(list.run)).map((f) => (f.endsWith('.aar') ? path.join(data, path.basename(f, '.aar') + '.jar') : f))
  const tools = await get(list.build)
  const packed = await get(list.data)
  if (!fs.existsSync(data)) {
    const next = data + '.' + process.pid
    fs.mkdirSync(next, { recursive: true })
    for (const f of packed) run('unzip', ['-qo', f, '-d', path.join(next, f.includes('resources') ? 'resources' : 'runtime')])
    for (const j of list.run.filter((j) => j.ext === 'aar')) {
      run('unzip', ['-qo', path.join(libs, j.file), 'classes.jar', '-d', next])
      fs.renameSync(path.join(next, 'classes.jar'), path.join(next, path.basename(j.file, '.aar') + '.jar'))
    }
    const at = (name) => path.join(libs, list.run.find((j) => j.file.startsWith(name)).file)
    run(java(), ['-cp', at('byte-buddy-1'), path.join(here, 'BuildClass.java'), at('layoutlib-1'), path.join(next, 'android-build.jar')])
    try { fs.renameSync(next, data) } catch (e) { fs.rmSync(next, { recursive: true, force: true }); if (!fs.existsSync(data)) throw e }
  }
  return { data, cp: [...cp, path.join(data, 'android-build.jar')], tools }
}

export function androidSources() {
  return [...fs.readdirSync(engineDir, { recursive: true }).map(String).filter((f) => f.endsWith('.kt')).sort().map((f) => path.join(engineDir, f)), path.join(here, 'Main.kt')]
}

/** What draws: the engine, the host and the library they run on. */
function sourceKey() {
  const h = crypto.createHash('sha256').update('android-views-v1')
  for (const f of [...androidSources(), path.join(here, 'jars.txt')]) h.update(path.basename(f)).update('\0').update(fs.readFileSync(f))
  return h.digest('hex').slice(0, 16)
}

let building
export function buildAndroid() {
  return (building ??= build().finally(() => { building = null }))
}
async function build() {
  const t = Date.now()
  const lib = await library()
  const key = sourceKey()
  const classes = path.join(cacheRoot, 'host-' + key)
  if (fs.existsSync(classes)) return { built: false, ms: 0, key, classes, lib }
  const next = classes + '.' + process.pid
  fs.rmSync(next, { recursive: true, force: true })
  const kotlin = [...lib.tools, ...lib.cp.filter((f) => /kotlin-stdlib|trove4j|annotations-13|coroutines-core/.test(f))]
  const r = spawnSync(java(), ['-Xmx2g', '-cp', kotlin.join(path.delimiter), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect', '-nowarn', '-Xskip-metadata-version-check',
    '-Xplugin=' + lib.tools.find((f) => f.includes('serialization')), '-jvm-target', '17', '-cp', lib.cp.join(path.delimiter), '-d', next, ...androidSources()], { encoding: 'utf8', maxBuffer: 64 << 20 })
  if (r.status !== 0) {
    fs.rmSync(next, { recursive: true, force: true })
    const errs = (r.stderr + r.stdout).split('\n').filter((l) => l.includes('error:'))
    throw new Error('the Android renderer does not compile:\n' + (errs.length ? errs.slice(0, 20).join('\n') : (r.stderr || String(r.error)).slice(-3000)))
  }
  try { fs.renameSync(next, classes) } catch { fs.rmSync(next, { recursive: true, force: true }) }
  // the engines before this one: two are kept, for two checkouts in turn
  const old = fs.readdirSync(cacheRoot).filter((f) => /^host-[0-9a-f]{16}$/.test(f)).map((f) => path.join(cacheRoot, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  for (const f of old.slice(3)) fs.rmSync(f, { recursive: true, force: true })
  return { built: true, ms: Date.now() - t, key, classes, lib }
}

// Hosts belong to this process and end with it. With MATCH_ANDROID_STAY=<minutes> the first one is left running for the
// processes after it (a service that draws in short jobs) until it has had nothing to do for that long; one process
// holds it at a time, and another that comes meanwhile starts its own.
const STAY = Number(process.env.MATCH_ANDROID_STAY || 0)
const hosts = []
let work
process.once('exit', stopAndroid)

/** Stops this process's hosts, and lets go of the one that stays. */
export function stopAndroid() {
  for (const h of hosts.splice(0)) {
    if (h?.held) fs.rmSync(h.held, { recursive: true, force: true })
    else if (h) h.kill()
  }
  if (work) { fs.rmSync(work, { recursive: true, force: true }); work = undefined }
}

const running = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const number = (file) => { try { return Number(fs.readFileSync(file, 'utf8')) } catch { return 0 } }

/** The host that stays, held for this process: null when another process has it. */
function hold(b) {
  const dir = path.join(cacheRoot, 'stay-' + b.key), held = dir + '.held'
  for (let again = false; ; again = true) {
    try { fs.mkdirSync(held); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      // its holder died without letting go
      const owner = number(path.join(held, 'pid'))
      if (again || !owner || running(owner)) return null
      fs.rmSync(held, { recursive: true, force: true })
    }
  }
  fs.writeFileSync(path.join(held, 'pid'), String(process.pid))
  const pid = number(path.join(dir, 'pid'))
  // by its command too: the number may be another process's by now
  if (pid && running(pid) && spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout.includes(dir)) {
    return { dir, key: b.key, held, stopped: () => !running(pid), kill: () => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }, turn: Promise.resolve() }
  }
  return { ...launch(dir, b, ['--idle', String(STAY)]), held }
}

function start(n, b) {
  if (hosts[n]?.key === b.key && !hosts[n].stopped()) return hosts[n]
  if (hosts[n]?.held) fs.rmSync(hosts[n].held, { recursive: true, force: true })
  hosts[n]?.kill()
  const kept = n === 0 && STAY > 0 ? hold(b) : null
  if (kept) return (hosts[n] = kept)
  work ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'match-android-'))
  return (hosts[n] = launch(path.join(work, 'host-' + n), b, ['--with-parent']))
}

function launch(dir, b, args) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true })
  const log = fs.openSync(path.join(dir, 'log'), 'w')
  const child = spawn(java(), ['-Djava.awt.headless=true', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-Xshare:auto', '-Xmx1g', '-XX:+EnableDynamicAgentLoading',
    '--add-opens', 'java.base/java.lang=ALL-UNNAMED', '--add-opens', 'java.base/java.lang.reflect=ALL-UNNAMED',
    '-Dpaparazzi.layoutlib.runtime.root=' + path.join(b.lib.data, 'runtime'), '-Dpaparazzi.layoutlib.resources.root=' + path.join(b.lib.data, 'resources'),
    '-cp', [b.classes, ...b.lib.cp].join(path.delimiter), 'MainKt', '--dir', dir, ...args], { stdio: ['ignore', log, log], cwd: dir, detached: args[0] === '--idle' })
  fs.closeSync(log)
  child.on('error', (e) => fs.appendFileSync(path.join(dir, 'log'), String(e)))
  child.unref()
  if (child.pid) fs.writeFileSync(path.join(dir, 'pid'), String(child.pid))
  return { dir, key: b.key, stopped: () => child.exitCode !== null || !!child.signalCode || !child.pid, kill: () => child.kill('SIGKILL'), turn: Promise.resolve() }
}

let seq = 0
/** One request to host `n`; requests to a host take turns. */
function ask(n, b, req) {
  const h = start(n, b)
  const task = h.turn.then(async () => {
    const s = process.pid + '-' + Date.now() % 1e9 + '-' + ++seq
    fs.writeFileSync(path.join(h.dir, 'req.tmp'), JSON.stringify({ seq: s, ...req }))
    fs.renameSync(path.join(h.dir, 'req.tmp'), path.join(h.dir, 'req.json'))
    const until = Date.now() + 60000 + req.items.length * 500
    while (Date.now() < until) {
      let done = null
      try { done = JSON.parse(fs.readFileSync(path.join(h.dir, 'out/done.json'), 'utf8')) } catch { /* not there yet */ }
      if (done?.seq === s) {
        if (done.error) throw new Error('Android render error: ' + done.error)
        return { ...done, dir: path.join(h.dir, 'out') }
      }
      if (h.stopped()) throw new Error('the Android render host stopped: ' + fs.readFileSync(path.join(h.dir, 'log'), 'utf8').slice(-1500))
      await sleep(8)
    }
    throw new Error('the Android render host did not answer')
  })
  h.turn = task.catch(() => {})
  return task
}

/** The catalog keys a screen can show: every string in its JSON that is one. */
function wordsFor(value, strings, into) {
  if (typeof value === 'string') { if (Object.hasOwn(strings, value)) into.add(value) }
  else if (value && typeof value === 'object') for (const v of Object.values(value)) wordsFor(v, strings, into)
  return into
}

/**
 * Render one or more Match wire screens through the Android Views engine.
 * Options as renderIOS (ios-catalyst/runner.mjs): width, minHeight, dark, big, rtl, locale, strings, theme, cacheDir.
 * With `cacheDir` a picture is kept by what made it (the screen, its words, the look, the engine) and not drawn again;
 * `paths` are then files of that folder, not to be changed; without it they last as long as this process.
 * `issues`: per item, what is wrong with it. `drawn`: how many were not kept yet.
 * @param {any[]} items @param {{ cacheDir?: string, strings?: Record<string, any>, [look: string]: any }} [options]
 */
export async function renderAndroid(items, { cacheDir, strings = {}, ...look } = {}) {
  const t = Date.now()
  const req = { width: 390, dark: true, locale: 'en', ...look }
  const b = await buildAndroid()
  // the words the engine asks for itself ("navigate.arrived" for a time that has passed)
  const own = new Set(androidSources().flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/"([\w-]+\.[\w.-]+)"/g)].map((m) => m[1])).filter((k) => Object.hasOwn(strings, k)))
  const paths = new Array(items.length), issues = items.map(() => [])
  const used = items.map((item) => [...wordsFor(item.screen, strings, new Set(own))].sort())
  if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true })
  const made = b.key + (platform() ?? '') + JSON.stringify(req), now = new Date()
  const todo = new Map()
  items.forEach((item, i) => {
    const key = crypto.createHash('sha256').update(made).update('\0').update(JSON.stringify([item.screen, used[i].map((k) => [k, strings[k]])])).digest('hex')
    const at = cacheDir && path.join(cacheDir, key)
    if (at) try {
      issues[i] = JSON.parse(fs.readFileSync(at + '.json', 'utf8'))
      fs.utimesSync(at + '.json', now, now)
      fs.accessSync((paths[i] = at + '.png'))
      return
    } catch { /* not kept yet */ }
    if (todo.has(key)) todo.get(key).all.push(i)
    else todo.set(key, { i, at, all: [i] })
  })
  const list = [...todo.values()]
  let next = 0
  await Promise.all(Array.from({ length: Math.min(HOSTS, Math.ceil(list.length / CHUNK)) }, async (_, n) => {
    while (next < list.length) {
      const some = list.slice(next, next += CHUNK)
      const words = {}
      for (const one of some) for (const k of used[one.i]) words[k] = strings[k]
      const done = await ask(n, b, { ...req, items: some.map((one) => items[one.i]), ...(Object.keys(strings).length ? { strings: { '': '', ...words } } : {}) })
      some.forEach((one, k) => {
        const file = path.join(done.dir, done.files[k]), found = done.issues?.[done.files[k]] || []
        if (one.at) {
          fs.copyFileSync(file, one.at + '.tmp', fs.constants.COPYFILE_FICLONE)
          fs.rmSync(file)
          fs.renameSync(one.at + '.tmp', one.at + '.png')
          fs.writeFileSync(one.at + '.json', JSON.stringify(found))
        }
        for (const i of one.all) { paths[i] = one.at ? one.at + '.png' : file; issues[i] = found }
      })
    }
  }))
  return { ms: Date.now() - t, built: b.built, key: b.key, paths, issues, drawn: list.length }
}
