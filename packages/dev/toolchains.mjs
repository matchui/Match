// The compilers a check may use when this machine has them, without a native build: Java and the
// Kotlin compiler Gradle already downloaded, swiftc, and a small store of compiled checkers.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    const out = [], err = []
    p.stdout.on('data', (d) => out.push(d))
    p.stderr.on('data', (d) => err.push(d))
    p.on('error', (e) => resolve({ status: 127, out: '', err: String(e.message) }))
    p.on('close', (status) => resolve({ status, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() }))
  })
}

/** The Kotlin compiler Gradle already downloaded: its jars, at the newest version that has them all. */
export function kotlinTools() {
  const base = path.join(process.env.GRADLE_USER_HOME ?? path.join(os.homedir(), '.gradle'), 'caches/modules-2/files-2.1')
  const newestFirst = (a, b) => b.localeCompare(a, 'en', { numeric: true })
  const versions = (group, name) => { try { return fs.readdirSync(path.join(base, group, name)).sort(newestFirst) } catch { return [] } }
  const jar = (group, name, version) => {
    const dir = path.join(base, group, name, version)
    for (const h of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const p = path.join(dir, h, `${name}-${version}.jar`); if (fs.existsSync(p)) return p }
    return null
  }
  const newest = (group, name) => versions(group, name).map((v) => jar(group, name, v)).find(Boolean) ?? null
  const K = 'org.jetbrains.kotlin', X = 'org.jetbrains.kotlinx'
  const lib = ['kotlinx-serialization-core-jvm', 'kotlinx-serialization-json-jvm'].map((n) => newest(X, n))
  const more = [newest(X, 'kotlinx-coroutines-core-jvm'), newest('org.jetbrains', 'annotations')]
  for (const v of versions(K, 'kotlin-compiler-embeddable')) {
    const compiler = ['kotlin-compiler-embeddable', 'kotlin-stdlib', 'kotlin-script-runtime', 'kotlin-reflect', 'kotlin-daemon-embeddable'].map((n) => jar(K, n, v) ?? (n === 'kotlin-reflect' ? newest(K, n) : null))
    const plugin = jar(K, 'kotlin-serialization-compiler-plugin-embeddable', v)
    if ([...compiler, ...lib, ...more, plugin].every(Boolean)) return { version: v, compiler: [...compiler, ...more], lib: [compiler[1], ...lib], plugin }
  }
  return null
}

export function findJava() {
  const homes = [process.env.JAVA_HOME, '/opt/homebrew/opt/openjdk@17', '/usr/local/opt/openjdk@17', '/usr/lib/jvm/java-17-openjdk-amd64'].filter(Boolean)
  return homes.map((h) => path.join(h, 'bin/java')).find((p) => fs.existsSync(p)) ?? null
}

/** Compiles Kotlin files with the serialization plugin into `jar`; the errors, or null. */
export async function compileKotlin(java, tools, files, jar) {
  const r = await run(java, ['-Xmx1500m', '-cp', tools.compiler.join(path.delimiter), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
    '-no-stdlib', '-no-reflect', '-nowarn', '-cp', tools.lib.join(path.delimiter), `-Xplugin=${tools.plugin}`, '-d', jar, ...files])
  return r.status ? (r.err || r.out).split('\n').filter((l) => /error:|exception:/.test(l)).slice(0, 20).join('\n') || r.err : null
}

/** Compiles Swift files into `out`; the errors, or null. */
export async function compileSwift(swiftc, files, out) {
  const sdk = process.platform === 'darwin' ? ['-sdk', (await run('xcrun', ['--sdk', 'macosx', '--show-sdk-path'])).out.trim()] : []
  const r = await run(swiftc, [...sdk, '-parse-as-library', ...files, '-o', out])
  return r.status ? (r.err || r.out).split('\n').filter((l) => /error:/.test(l)).slice(0, 20).join('\n') || r.err : null
}

/** Runs `build(dir)` once for these inputs and keeps what it wrote (the newest four of a name). */
export async function cached(cache, name, inputs, build) {
  const key = crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 16)
  const dir = path.join(cache, `${name}-${key}`)
  if (fs.existsSync(path.join(dir, 'done'))) return { dir }
  fs.mkdirSync(cache, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(cache, `${name}-tmp-`))
  const error = await build(tmp)
  if (error) { fs.rmSync(tmp, { recursive: true, force: true }); return { error } }
  fs.writeFileSync(path.join(tmp, 'done'), '')
  try { fs.renameSync(tmp, dir) } catch { fs.rmSync(tmp, { recursive: true, force: true }) } // another run was first
  const old = fs.readdirSync(cache).filter((d) => d.startsWith(name + '-') && !d.includes('-tmp-'))
    .map((d) => path.join(cache, d)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  for (const d of old.slice(4)) fs.rmSync(d, { recursive: true, force: true })
  return { dir }
}
