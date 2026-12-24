// Standalone Android renderer powered by apksim (https://github.com/aglose/apksim):
// builds a thin Match Host APK from packages/android + MatchHostActivity.kt with zero Android SDK / Gradle
// (using apksim's bundled JDK + android-all-flat.jar + Maven kotlinc/r8/aapt2), runs it inside apksim
// (real AOSP Android 17 HWUI/Skia/Metal), and serves render/show requests over localhost HTTP.

import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const viewsDir = path.resolve(here, '../android-views')
const engineDir = path.resolve(here, '../../android/src/main/kotlin/match')
const cacheRoot = process.env.MATCH_ANDROID_DIR || path.join(os.homedir(), '.cache/match-android')
const libsDir = path.join(cacheRoot, 'lib')

const R8_JAR = {
  file: 'r8-8.7.18.jar',
  url: 'https://dl.google.com/dl/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.jar',
}
const AAPT2_JAR = {
  file: process.platform === 'darwin' ? 'aapt2-8.7.3-12006047-osx.jar' : 'aapt2-8.7.3-12006047-linux.jar',
  url: process.platform === 'darwin'
    ? 'https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047-osx.jar'
    : 'https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047-linux.jar',
}

// Runtime jars from android-views/jars.txt needed inside the APK (no layoutlib/paparazzi/junit).
const APK_RUNTIME_FILTER = /^(kotlin-stdlib|annotations-13|kotlinx-coroutines-|kotlinx-serialization-|core-1\.13|customview-1\.1|annotation-jvm|collection-jvm|lifecycle-common-jvm)/

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function findApksim() {
  const which = spawnSync('which', ['apksim'], { encoding: 'utf8' })
  const bin = process.env.APKSIM_BIN || which.stdout.trim()
  if (!bin || !fs.existsSync(bin)) {
    throw new Error('apksim not found in PATH (install: brew tap aglose/apksim && brew trust aglose/apksim && brew install apksim)')
  }
  const real = fs.realpathSync(bin)
  const root = path.dirname(real)
  const javaBin = path.join(root, 'work/jre/bin/java')
  const androidJar = path.join(root, 'work/runtime/android-all-flat.jar')
  const runtimeLibDir = path.join(root, 'work/runtime/lib')
  const androidResJar = fs.existsSync(runtimeLibDir)
    ? fs.readdirSync(runtimeLibDir).filter((f) => /^android-all-.*\.jar$/.test(f)).map((f) => path.join(runtimeLibDir, f))[0]
    : null
  if (!fs.existsSync(javaBin)) throw new Error('apksim bundled JDK not found at ' + javaBin)
  if (!fs.existsSync(androidJar)) throw new Error('apksim android-all-flat.jar not found at ' + androidJar)
  if (!androidResJar) throw new Error('apksim android-all resource jar not found in ' + runtimeLibDir)
  return { bin, real, root, javaBin, androidJar, androidResJar }
}

function parseJarsTxt() {
  const out = { run: [], build: [] }
  let list = null
  for (const line of fs.readFileSync(path.join(viewsDir, 'jars.txt'), 'utf8').split('\n')) {
    if (line.startsWith('[')) {
      const sec = line.slice(1, -1)
      list = out[sec] || null
      continue
    }
    if (!list) continue
    const m = /^(google|central) ([\w.-]+):([\w.-]+):([\w.-]+)(?::([\w-]+))?(?:@(\w+))? ([0-9a-f]{64})$/.exec(line)
    if (!m) continue
    const [, repo, group, name, v, classifier, ext = 'jar', sha] = m
    const file = name + '-' + v + (classifier ? '-' + classifier : '') + '.' + ext
    const url = (repo === 'google' ? 'https://dl.google.com/dl/android/maven2/' : 'https://repo1.maven.org/maven2/')
      + [group.replaceAll('.', '/'), name, v, file].join('/')
    list.push({ file, sha, ext, url })
  }
  return out
}

async function fetchJar(jar) {
  fs.mkdirSync(libsDir, { recursive: true })
  const at = path.join(libsDir, jar.file)
  if (fs.existsSync(at)) return at
  const r = await fetch(jar.url)
  if (!r.ok) throw new Error('could not fetch ' + jar.url + ': ' + r.status)
  const bytes = Buffer.from(await r.arrayBuffer())
  if (jar.sha && crypto.createHash('sha256').update(bytes).digest('hex') !== jar.sha) {
    throw new Error(jar.file + ' sha256 mismatch')
  }
  fs.writeFileSync(at + '.' + process.pid, bytes)
  fs.renameSync(at + '.' + process.pid, at)
  return at
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts })
  if (r.status !== 0) {
    throw new Error(path.basename(cmd) + ' failed:\n' + (r.error ? String(r.error) : (r.stderr || r.stdout).slice(-4000)))
  }
  return r.stdout
}

export function engineSources() {
  return [
    ...fs.readdirSync(engineDir, { recursive: true }).map(String)
      .filter((f) => f.endsWith('.kt') && !f.startsWith('widget' + path.sep) && !f.startsWith('widget/'))
      .sort()
      .map((f) => path.join(engineDir, f)),
    path.join(here, 'MatchHostActivity.kt'),
  ]
}

function sourceKey() {
  const h = crypto.createHash('sha256').update('android-apksim-v1')
  for (const f of [...engineSources(), path.join(here, 'AndroidManifest.xml')]) {
    h.update(path.basename(f)).update('\0').update(fs.readFileSync(f))
  }
  return h.digest('hex').slice(0, 16)
}

async function ensureToolchain(apksim) {
  const parsed = parseJarsTxt()
  const runtimeEntries = parsed.run.filter((j) => APK_RUNTIME_FILTER.test(j.file))
  const layoutlibEntry = parsed.run.find((j) => j.file.startsWith('layoutlib-1'))
  const byteBuddyEntry = parsed.run.find((j) => j.file.startsWith('byte-buddy-1'))
  const [buildJars, rawRuntime, layoutlibJar, byteBuddyJar, r8Jar, aapt2Jar] = await Promise.all([
    Promise.all(parsed.build.map(fetchJar)),
    Promise.all(runtimeEntries.map(fetchJar)),
    fetchJar(layoutlibEntry),
    fetchJar(byteBuddyEntry),
    fetchJar(R8_JAR),
    fetchJar(AAPT2_JAR),
  ])

  const toolsDir = path.join(cacheRoot, 'apksim-tools')
  fs.mkdirSync(toolsDir, { recursive: true })

  // Build android-build.jar (restores android.os.Build from layoutlib's _Original_Build) once
  const androidBuildJar = path.join(toolsDir, 'android-build.jar')
  if (!fs.existsSync(androidBuildJar)) {
    const tmp = androidBuildJar + '.' + process.pid
    run(apksim.javaBin, ['-cp', byteBuddyJar, path.join(viewsDir, 'BuildClass.java'), layoutlibJar, tmp])
    try { fs.renameSync(tmp, androidBuildJar) } catch { fs.rmSync(tmp, { force: true }) }
  }

  // Unpack aapt2 native binary once
  const aapt2Bin = path.join(toolsDir, 'aapt2')
  if (!fs.existsSync(aapt2Bin)) {
    const tmp = path.join(toolsDir, 'aapt2-' + process.pid)
    fs.mkdirSync(tmp, { recursive: true })
    run('unzip', ['-qo', aapt2Jar, 'aapt2', '-d', tmp])
    fs.chmodSync(path.join(tmp, 'aapt2'), 0o755)
    try { fs.renameSync(path.join(tmp, 'aapt2'), aapt2Bin) } catch { /* raced */ }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  // Unpack AAR classes.jar once
  const aarDir = path.join(toolsDir, 'aars')
  fs.mkdirSync(aarDir, { recursive: true })
  const runtimeJars = runtimeEntries.map((entry, idx) => {
    const file = rawRuntime[idx]
    if (entry.ext !== 'aar') return file
    const outJar = path.join(aarDir, path.basename(entry.file, '.aar') + '.jar')
    if (!fs.existsSync(outJar)) {
      const tmp = path.join(aarDir, 'tmp-' + process.pid + '-' + idx)
      fs.mkdirSync(tmp, { recursive: true })
      run('unzip', ['-qo', file, 'classes.jar', '-d', tmp])
      try { fs.renameSync(path.join(tmp, 'classes.jar'), outJar) } catch { /* raced */ }
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    return outJar
  })

  // Pre-dex runtime dependency jars once into a reusable classes.dex
  const depsHash = crypto.createHash('sha256')
    .update('deps-v1')
    .update(runtimeEntries.map((j) => j.sha).join(':'))
    .digest('hex').slice(0, 12)
  const depsDexDir = path.join(cacheRoot, 'apksim-deps-' + depsHash)
  const depsDex = path.join(depsDexDir, 'classes.dex')
  if (!fs.existsSync(depsDex)) {
    const tmp = depsDexDir + '.' + process.pid
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp, { recursive: true })
    run(apksim.javaBin, [
      '-Xmx1g', '-cp', r8Jar, 'com.android.tools.r8.D8',
      '--min-api', '28',
      '--lib', apksim.androidJar,
      '--output', tmp,
      ...runtimeJars,
    ])
    try { fs.renameSync(tmp, depsDexDir) } catch { fs.rmSync(tmp, { recursive: true, force: true }) }
  }

  return { buildJars, runtimeJars, layoutlibJar, androidBuildJar, r8Jar, aapt2Bin, depsDexDir }
}

let building
export function buildApksimHost() {
  return (building ??= build().finally(() => { building = null }))
}

async function build() {
  const t = Date.now()
  const apksim = findApksim()
  const key = sourceKey()
  const apkDir = path.join(cacheRoot, 'apksim-host-' + key)
  const apkPath = path.join(apkDir, 'match-host.apk')
  if (fs.existsSync(apkPath)) return { built: false, ms: 0, key, apkPath, apksim }

  const tc = await ensureToolchain(apksim)
  const tmp = apkDir + '.' + process.pid
  fs.rmSync(tmp, { recursive: true, force: true })
  const classesDir = path.join(tmp, 'classes')
  const dexDir = path.join(tmp, 'dex')
  const pkgDir = path.join(tmp, 'pkg')
  fs.mkdirSync(classesDir, { recursive: true })
  fs.mkdirSync(dexDir, { recursive: true })
  fs.mkdirSync(pkgDir, { recursive: true })

  // 1. Compile Match Android engine + MatchHostActivity.kt -> .class
  const kotlincCp = [
    ...tc.buildJars,
    ...tc.runtimeJars.filter((f) => /kotlin-stdlib|annotations-13|coroutines-core/.test(f)),
  ]
  const compileCp = [tc.layoutlibJar, tc.androidBuildJar, ...tc.runtimeJars]
  const kr = spawnSync(apksim.javaBin, [
    '-Xmx2g', '-cp', kotlincCp.join(path.delimiter),
    'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
    '-no-stdlib', '-no-reflect', '-nowarn', '-Xskip-metadata-version-check',
    '-Xplugin=' + tc.buildJars.find((f) => f.includes('serialization')),
    '-jvm-target', '17',
    '-cp', compileCp.join(path.delimiter),
    '-d', classesDir,
    ...engineSources(),
  ], { encoding: 'utf8', maxBuffer: 64 << 20 })
  if (kr.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true })
    const errs = (kr.stderr + kr.stdout).split('\n').filter((l) => l.includes('error:'))
    throw new Error('MatchHost APK Kotlin compile failed:\n' + (errs.length ? errs.slice(0, 25).join('\n') : (kr.stderr || String(kr.error)).slice(-3000)))
  }

  // 2. Dex compiled engine+host classes -> classes.dex (small & fast!)
  const classFiles = fs.readdirSync(classesDir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.class'))
    .map((f) => path.join(classesDir, f))
  run(apksim.javaBin, [
    '-Xmx1g', '-cp', tc.r8Jar, 'com.android.tools.r8.D8',
    '--min-api', '28',
    '--lib', apksim.androidJar,
    ...tc.runtimeJars.flatMap((j) => ['--classpath', j]),
    '--output', dexDir,
    ...classFiles,
  ])

  // 3. Link AndroidManifest.xml with aapt2 -> base APK
  const outApk = path.join(tmp, 'match-host.apk')
  run(tc.aapt2Bin, [
    'link',
    '-I', apksim.androidResJar,
    '--manifest', path.join(here, 'AndroidManifest.xml'),
    '-o', outApk,
  ])

  // 4. Add engine classes.dex + pre-dexed runtime deps as classes2.dex (and classes3.dex if multidex)
  const depsDexFiles = fs.readdirSync(tc.depsDexDir).filter((f) => /^classes\d*\.dex$/.test(f)).sort()
  fs.copyFileSync(path.join(dexDir, 'classes.dex'), path.join(pkgDir, 'classes.dex'))
  depsDexFiles.forEach((f, idx) => {
    fs.copyFileSync(path.join(tc.depsDexDir, f), path.join(pkgDir, `classes${idx + 2}.dex`))
  })
  run('zip', ['-q', '-j', outApk, ...fs.readdirSync(pkgDir).map((f) => path.join(pkgDir, f))])

  // Clean up scratch subdirs before atomic rename
  fs.rmSync(classesDir, { recursive: true, force: true })
  fs.rmSync(dexDir, { recursive: true, force: true })
  fs.rmSync(pkgDir, { recursive: true, force: true })
  try { fs.renameSync(tmp, apkDir) } catch { fs.rmSync(tmp, { recursive: true, force: true }) }

  // Keep last 3 builds
  const old = fs.readdirSync(cacheRoot)
    .filter((f) => /^apksim-host-[0-9a-f]{16}$/.test(f))
    .map((f) => path.join(cacheRoot, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  for (const f of old.slice(3)) fs.rmSync(f, { recursive: true, force: true })

  return { built: true, ms: Date.now() - t, key, apkPath, apksim }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (s.address())
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })
}

const STAY_MS = Number(process.env.MATCH_APKSIM_IDLE_MS ?? 900_000) // 15 min resident idle by default for fast agent loops

let resident = null

function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

function stayFile(key) {
  return path.join(cacheRoot, `apksim-stay-${key}.json`)
}

export function stopApksim() {
  if (resident && !resident.stay) {
    try { resident.child?.kill('SIGTERM') } catch { /* gone */ }
  }
  resident = null
  if (fs.existsSync(cacheRoot)) {
    for (const f of fs.readdirSync(cacheRoot).filter((x) => /^apksim-stay-.*\.json$/.test(x))) {
      const full = path.join(cacheRoot, f)
      try {
        const info = JSON.parse(fs.readFileSync(full, 'utf8'))
        if (info.pid && pidAlive(info.pid)) try { process.kill(info.pid, 'SIGTERM') } catch {}
      } catch {}
      fs.rmSync(full, { force: true })
    }
  }
}

async function ensureHost(b, { headless = true, device = '390x844@2' } = {}) {
  const stay = headless && process.env.MATCH_APKSIM_STAY !== '0'
  if (resident && resident.key === b.key && resident.headless === headless) {
    try {
      const r = await fetch(`http://127.0.0.1:${resident.port}/health`)
      if (r.ok) return { ...resident, launchMs: 0 }
    } catch { resident = null }
  }

  // Reuse an already-running cross-process resident apksim host for this APK hash
  if (stay) {
    const sf = stayFile(b.key)
    if (fs.existsSync(sf)) {
      try {
        const info = JSON.parse(fs.readFileSync(sf, 'utf8'))
        if (info.pid && pidAlive(info.pid) && info.port) {
          const r = await fetch(`http://127.0.0.1:${info.port}/health`)
          if (r.ok) {
            resident = { key: b.key, headless: true, stay: true, port: info.port, pid: info.pid, launchMs: 0 }
            return resident
          }
        }
      } catch { /* stale */ }
      fs.rmSync(sf, { force: true })
    }
  }

  if (resident && !resident.stay) {
    try { resident.child?.kill('SIGTERM') } catch {}
    resident = null
  }

  const port = await freePort()
  const logPath = path.join(os.tmpdir(), `match-apksim-${process.pid}-${port}.log`)
  const logFd = fs.openSync(logPath, 'w')
  const args = [
    ...(headless ? ['--headless'] : ['--window', 'front']),
    '--device', device,
    '--control', 'auto',
    '--jvm', `-Dmatch.port=${port}`,
    ...(stay && STAY_MS > 0 ? ['--jvm', `-Dmatch.idleMs=${STAY_MS}`] : []),
    b.apkPath,
  ]
  const t0 = Date.now()
  const child = spawn(b.apksim.bin, args, {
    detached: stay,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, APKSIM_OWNER: 'match-canvas' },
  })
  fs.closeSync(logFd)
  child.unref()
  if (!stay) process.once('exit', () => { try { child.kill('SIGTERM') } catch {} })

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').slice(-2000) : ''
      throw new Error(`apksim exited (${child.exitCode}) before MatchHost became ready:\n${log}`)
    }
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`)
      if (r.ok) {
        const launchMs = Date.now() - t0
        resident = { key: b.key, headless, stay, port, pid: child.pid, child, logPath, launchMs }
        if (stay) {
          fs.mkdirSync(cacheRoot, { recursive: true })
          fs.writeFileSync(stayFile(b.key), JSON.stringify({ pid: child.pid, port, key: b.key }))
        }
        return resident
      }
    } catch { /* starting */ }
    await sleep(30)
  }
  try { child.kill('SIGKILL') } catch {}
  const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').slice(-2000) : ''
  throw new Error(`apksim MatchHost did not become ready in 30s:\n${log}`)
}

function wordsFor(value, strings, into) {
  if (typeof value === 'string') { if (Object.hasOwn(strings, value)) into.add(value) }
  else if (value && typeof value === 'object') for (const v of Object.values(value)) wordsFor(v, strings, into)
  return into
}

/**
 * Render one or more Match wire screens through the Android Views engine running inside apksim.
 * Drop-in compatible with renderAndroid in packages/dev/android-views/runner.mjs.
 * @param {any[]} items @param {{ cacheDir?: string, strings?: Record<string, any>, [look: string]: any }} [options]
 */
export async function renderAndroidApksim(items, { cacheDir, strings = {}, ...look } = {}) {
  const t0 = Date.now()
  const req = { width: 390, dark: true, locale: 'en', ...look }
  const b = await buildApksimHost()
  const own = new Set(
    engineSources()
      .flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/"([\w-]+\.[\w.-]+)"/g)].map((m) => m[1]))
      .filter((k) => Object.hasOwn(strings, k)),
  )
  const paths = new Array(items.length)
  const issues = items.map(() => [])
  const used = items.map((item) => [...wordsFor(item.screen, strings, new Set(own))].sort())
  if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true })
  const made = b.key + JSON.stringify(req)
  const todo = []

  items.forEach((item, i) => {
    const key = crypto.createHash('sha256')
      .update(made).update('\0')
      .update(JSON.stringify([item.screen, used[i].map((k) => [k, strings[k]])]))
      .digest('hex')
    const at = cacheDir && path.join(cacheDir, key)
    if (at && fs.existsSync(at + '.png') && fs.existsSync(at + '.json')) {
      paths[i] = at + '.png'
      issues[i] = JSON.parse(fs.readFileSync(at + '.json', 'utf8'))
    } else {
      todo.push({ i, item, key, at })
    }
  })

  let launchMs = 0
  let renderMs = 0
  if (todo.length) {
    const host = await ensureHost(b, { headless: true })
    launchMs = host.launchMs
    const needStrings = Object.fromEntries([...new Set(todo.flatMap((t) => used[t.i]))].map((k) => [k, strings[k]]))
    const resp = await fetch(`http://127.0.0.1:${host.port}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...req,
        strings: needStrings,
        items: todo.map((t) => ({ name: t.item.name, screen: t.item.screen })),
      }),
    })
    const data = await resp.json()
    if (!data.ok) throw new Error('apksim MatchHost render error: ' + (data.error || resp.status))
    renderMs = data.ms
    const outDir = cacheDir || fs.mkdtempSync(path.join(os.tmpdir(), 'match-apksim-out-'))
    todo.forEach((t, idx) => {
      const rendered = data.items[idx]
      const pngPath = t.at ? t.at + '.png' : path.join(outDir, `${idx}-${rendered.name}.png`)
      fs.writeFileSync(pngPath, Buffer.from(rendered.pngBase64, 'base64'))
      if (t.at) fs.writeFileSync(t.at + '.json', JSON.stringify(rendered.issues || []))
      paths[t.i] = pngPath
      issues[t.i] = rendered.issues || []
    })
  }

  return {
    paths,
    issues,
    ms: Date.now() - t0,
    launchMs,
    renderMs,
    built: b.built,
    buildMs: b.ms,
    drawn: todo.length,
  }
}

/**
 * Show a Match wire screen live inside a visible apksim window (interactive 120fps Android Views).
 */
export async function showInApksim(item, { strings = {}, ...look } = {}) {
  const b = await buildApksimHost()
  const host = await ensureHost(b, { headless: false })
  const resp = await fetch(`http://127.0.0.1:${host.port}/show`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      width: 390,
      dark: true,
      locale: 'en',
      ...look,
      strings,
      items: [{ name: item.name || 'screen', screen: item.screen }],
    }),
  })
  const data = await resp.json()
  if (!data.ok) throw new Error('apksim MatchHost show error: ' + (data.error || resp.status))
  return { ...data, port: host.port, launchMs: host.launchMs }
}
