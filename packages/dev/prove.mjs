#!/usr/bin/env node
// Prove that the screens, the core and both apps agree on what they send each other
// (docs/CONTRACTS.md). Every check runs, at the same time; one that cannot run here says so.
//
//   match prove                    every check
//   match prove --fast             only those that read files (what a commit hook has time for)
//   match prove --only hosts,swift these checks
//
//   types       every screen compiles: its commands, their fields, the facts it reads
//   generated   the generated types are the ones the schema gives
//   recorded    every command in the saved vectors is declared, with its fields
//   hosts       every declared command is handled in both apps, or listed with the reason
//   exhaustive  the code that handles a core's messages names every case (no default, no else)
//   swift       a sample of every command and message, through the generated Swift reader; one the app
//               sends (`"from":"host"`) is also written again and must come out as the core declares it
//   kotlin      the same, through the generated Kotlin code
//   rules       the app's own rules (match.config.json `contracts.rules`): random event sequences
//   proofs      the app's Kani proofs (`contracts.proofs`): every input there is, not a sample
//   api         the JSON between the server and the apps (`contracts.api`, api-contract.mjs)
//   breaks      the breaks of `match break` still fit the code (running them is that command's work)
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isMain, loadMatchConfig } from '../config/index.mjs'
import { checkApi } from './api-contract.mjs'
import { loadBreaks, problems, reader } from './break.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const generator = path.resolve(here, '../codegen/build.mjs')
// Performed by the engine or the runtime, on every screen (codegen/build.mjs ENGINE_COMMANDS).
const ENGINE_COMMANDS = new Set(['haptic', 'share', 'toast', 'clear_error'])

const words = (s) => s.split(/[-_:\s]+/).filter(Boolean)
const pascal = (s) => words(s).map((w) => w[0].toUpperCase() + w.slice(1)).join('')
const camel = (s) => { const p = pascal(s); return p[0].toLowerCase() + p.slice(1) }

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    const out = [], err = []
    p.stdout.on('data', (d) => out.push(d))
    p.stderr.on('data', (d) => err.push(d))
    p.on('error', (e) => resolve({ status: 127, out: '', err: String(e.message) }))
    p.on('close', (status) => resolve({ status, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() }))
  })
}

function sources(dirs, ext) {
  const found = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) { if (!/^(generated|build|node_modules)$/i.test(e.name)) walk(p) } else if (e.name.endsWith(ext)) found.push(p)
    }
  }
  for (const d of dirs) if (fs.existsSync(d)) walk(d)
  return found
}

// --- Samples ------------------------------------------------------------------

/** One of every command and message, each with what a reader must make of it (`writes`: and what the writer must give back). */
export function samples(schema) {
  const list = []
  const msgs = schema.messages ?? { enums: [], records: [], unions: [] }
  const enums = new Map(msgs.enums.map((e) => [e.name, e.values]))
  const records = new Map(msgs.records.map((r) => [r.name, r]))
  const unions = new Map(msgs.unions.map((u) => [u.name, u]))

  const command = (type, c) => {
    const fields = c.fields ?? [], optional = c.optional ?? []
    const all = Object.fromEntries(fields.map((f) => [f, `v-${f}`]))
    const add = (o, want) => list.push({ kind: 'command', type, json: JSON.stringify([{ c: c.name, ...o }]), at: `${type} ${c.name}`, ...want })
    add(all, { reads: fields.map((f) => `v-${f}`) })
    if (optional.length) add(Object.fromEntries(Object.entries(all).filter(([k]) => !optional.includes(k))), { reads: [] })
    for (const f of fields) if (!optional.includes(f)) add(Object.fromEntries(Object.entries(all).filter(([k]) => k !== f)), { reports: f })
  }
  for (const s of schema.screens) {
    for (const c of schema[s.prefix + 'Commands'] ?? []) command(s.id, c)
    list.push({ kind: 'command', type: s.id, json: '[{"c":"from_the_future"}]', at: `${s.id} from_the_future`, reports: 'from_the_future' })
  }

  // A value of a type, and the texts a reader's description of it must hold.
  let n = 1000
  const value = (type) => {
    const item = /^\[(\w+)\]$/.exec(type)
    if (item) { const a = value(item[1]), b = value(item[1]); return { v: [a.v, b.v], reads: [...a.reads, ...b.reads] } }
    if (enums.has(type)) return { v: enums.get(type)[0], reads: [] }
    if (records.has(type)) return object(records.get(type).fields)
    n += 1
    if (type === 'string') return { v: `v-${n}`, reads: [`v-${n}`] }
    if (type === 'bool') return { v: true, reads: ['true'] }
    if (type === 'int') return { v: n, reads: [String(n)] }
    if (type === 'double') return { v: n + 0.5, reads: [String(n + 0.5)] }
    throw new Error(`messages: no sample for the type ${type}`)
  }
  const object = (fields) => {
    const o = {}, reads = []
    for (const f of fields) {
      if (unions.has(f.type)) {
        const u = unions.get(f.type), c = u.cases[0], x = object(c.fields)
        Object.assign(o, { [u.tag]: c.name }, x.v)
        reads.push(...x.reads)
        continue
      }
      const x = value(f.type)
      o[f.wire] = x.v
      reads.push(...x.reads)
    }
    return { v: o, reads }
  }
  for (const u of msgs.unions) {
    for (const c of u.cases) {
      const at = `${u.name} ${c.name}`
      const add = (o, want) => list.push({ kind: 'message', type: u.name, json: JSON.stringify({ ...o, [u.tag]: c.name }), at, ...want, ...(u.from === 'host' && want.reads ? { writes: true } : {}) })
      const full = object(c.fields)
      add(full.v, { reads: full.reads })
      if (c.fields.some((f) => f.optional)) { const x = object(c.fields.filter((f) => !f.optional)); add(x.v, { reads: x.reads }) }
      for (const f of c.fields) {
        if (unions.has(f.type)) {
          // Each case of the nested message, and one it does not know.
          const inner = unions.get(f.type)
          for (const ic of inner.cases) { const x = object(ic.fields); add({ ...full.v, ...x.v, [inner.tag]: ic.name }, { reads: x.reads }) }
          add({ ...full.v, [inner.tag]: 'from_the_future' }, { reports: 'from_the_future' })
          continue
        }
        if (!f.optional) add(Object.fromEntries(Object.entries(full.v).filter(([k]) => k !== f.wire)), { reports: f.wire })
        if (enums.has(f.type)) {
          for (const word of enums.get(f.type)) add({ ...full.v, [f.wire]: word }, { reads: [] })
          add({ ...full.v, [f.wire]: 'from_the_future' }, { reports: 'from_the_future' })
        }
      }
    }
    list.push({ kind: 'message', type: u.name, json: JSON.stringify({ [u.tag]: 'from_the_future' }), at: `${u.name} from_the_future`, reports: 'from_the_future' })
  }
  return list
}

/** What the answers get wrong: `{ text, problems, written }` for each sample. */
export function judge(list, answers) {
  const issues = []
  if (answers.length !== list.length) return [`${answers.length} answers to ${list.length} samples`]
  list.forEach((s, i) => {
    const { text, problems } = answers[i]
    if (s.reports !== undefined) {
      if (!problems.some((p) => p.includes(s.reports))) issues.push(`${s.at}: ${s.json} was accepted without a word about ${s.reports}`)
      return
    }
    if (problems.length) issues.push(`${s.at}: ${problems.join('; ')}`)
    else if (text === null) issues.push(`${s.at}: not read`)
    else for (const r of s.reads) if (!text.includes(r)) { issues.push(`${s.at}: ${r} is missing from what was read: ${text}`); break }
    if (s.writes && text !== null && !isDeepStrictEqual(answers[i].written, JSON.parse(s.json))) issues.push(`${s.at}: ${s.json} was written as ${JSON.stringify(answers[i].written ?? null)}`)
  })
  return issues
}

// --- The two readers ------------------------------------------------------------

const swiftMain = (specs, unions) => `import Foundation

@main enum Prove {
    static func main() throws {
        var problems: [String] = []
        MatchContract.onProblem = { problems.append($0) }
        let list = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [[String: Any]]
        var out: [[String: Any]] = []
        for s in list {
            problems = []
            let json = Data((s["json"] as! String).utf8)
            let text: String?
            var written: [String: Any]?
            switch s["type"] as! String {
${specs.map(({ id, ty }) => `            case "${id}": text = ${ty}Spec.parseCommands(json).first.map { String(describing: $0) }`).join('\n')}
${unions.map(({ name, from }) => `            case "${name}":
                let x = ${name}.decode(try JSONSerialization.jsonObject(with: json) as! [String: Any])
                text = x.map { String(describing: $0) }${from === 'host' ? '\n                written = x?.encode()' : ''}`).join('\n')}
            case let other: fatalError("no reader for \\(other)")
            }
            out.append(["text": text as Any? ?? NSNull(), "problems": problems, "written": written as Any? ?? NSNull()])
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: out))
    }
}
`

const kotlinMain = (pkg, unions) => `import ${pkg}.*
import kotlinx.serialization.json.*

fun main(args: Array<String>) {
    val problems = mutableListOf<String>()
    MatchContract.onProblem = { problems += it }
    val list = Json.parseToJsonElement(java.io.File(args[0]).readText()).jsonArray
    println(JsonArray(list.map { e ->
        problems.clear()
        val s = e.jsonObject
        val json = s.getValue("json").jsonPrimitive.content
        var written: JsonElement = JsonNull
        val text: String? = when (val type = s.getValue("type").jsonPrimitive.content) {
${unions.map(({ name, from }) => `            "${name}" -> ${name}.decode(Json.parseToJsonElement(json).jsonObject)${from === 'host' ? '?.also { written = it.encode() }' : ''}?.toString()`).join('\n')}
            else -> MatchScreenSpecs.getValue(type).parseCommands(json).firstOrNull()?.toString()
        }
        JsonObject(mapOf("text" to JsonPrimitive(text), "problems" to JsonArray(problems.map { JsonPrimitive(it) }), "written" to written))
    }))
}
`

/** The Kotlin compiler Gradle already downloaded: its jars, at the newest version that has them all. */
function kotlinTools() {
  const base = path.join(process.env.GRADLE_USER_HOME ?? path.join(os.homedir(), '.gradle'), 'caches/modules-2/files-2.1')
  const versions = (group, name) => { try { return fs.readdirSync(path.join(base, group, name)) } catch { return [] } }
  const jar = (group, name, version) => {
    const dir = path.join(base, group, name, version)
    for (const h of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const p = path.join(dir, h, `${name}-${version}.jar`); if (fs.existsSync(p)) return p }
    return null
  }
  const newest = (group, name) => versions(group, name).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((v) => jar(group, name, v)).find(Boolean) ?? null
  const K = 'org.jetbrains.kotlin', X = 'org.jetbrains.kotlinx'
  const lib = ['kotlinx-serialization-core-jvm', 'kotlinx-serialization-json-jvm'].map((n) => newest(X, n))
  const more = [newest(X, 'kotlinx-coroutines-core-jvm'), newest('org.jetbrains', 'annotations')]
  for (const v of versions(K, 'kotlin-compiler-embeddable').sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
    const compiler = ['kotlin-compiler-embeddable', 'kotlin-stdlib', 'kotlin-script-runtime', 'kotlin-reflect', 'kotlin-daemon-embeddable'].map((n) => jar(K, n, v) ?? (n === 'kotlin-reflect' ? newest(K, n) : null))
    const plugin = jar(K, 'kotlin-serialization-compiler-plugin-embeddable', v)
    if ([...compiler, ...lib, ...more, plugin].every(Boolean)) return { version: v, compiler: [...compiler, ...more], lib: [compiler[1], ...lib], plugin }
  }
  return null
}

function findJava() {
  const homes = [process.env.JAVA_HOME, '/opt/homebrew/opt/openjdk@17', '/usr/local/opt/openjdk@17', '/usr/lib/jvm/java-17-openjdk-amd64'].filter(Boolean)
  return homes.map((h) => path.join(h, 'bin/java')).find((p) => fs.existsSync(p)) ?? null
}

/** Runs `build` once for these inputs, and keeps what it wrote. */
async function cached(ctx, name, inputs, build) {
  const key = crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 16)
  const dir = path.join(ctx.cache, `${name}-${key}`)
  if (fs.existsSync(path.join(dir, 'done'))) return { dir }
  fs.mkdirSync(ctx.cache, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(ctx.cache, `${name}-tmp-`))
  const error = await build(tmp)
  if (error) { fs.rmSync(tmp, { recursive: true, force: true }); return { error } }
  fs.writeFileSync(path.join(tmp, 'done'), '')
  try { fs.renameSync(tmp, dir) } catch { fs.rmSync(tmp, { recursive: true, force: true }) } // another run was first
  // The schema moves on: only the newest few are worth keeping.
  const old = fs.readdirSync(ctx.cache).filter((d) => d.startsWith(name + '-') && !d.includes('-tmp-'))
    .map((d) => path.join(ctx.cache, d)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  for (const d of old.slice(4)) fs.rmSync(d, { recursive: true, force: true })
  return { dir }
}

async function emitSchema(ctx, target, out) {
  const args = [generator, 'emit', target, ctx.cfg.schema, out]
  if (target === 'kotlin') args.push('--package', ctx.kotlinPackage)
  const r = await run(process.execPath, args, { cwd: ctx.root })
  return r.status ? `the generator failed:\n${r.err || r.out}` : null
}

async function ask(ctx, cmd, args) {
  const list = samples(ctx.schema)
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-prove-')), 'samples.json')
  fs.writeFileSync(file, JSON.stringify(list))
  const r = await run(cmd, [...args, file])
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
  if (r.status) return { issues: [`the reader stopped: ${(r.err || r.out).slice(-2000)}`] }
  return { issues: judge(list, JSON.parse(r.out)), note: `${list.length} samples` }
}

const unionsOf = (schema) => schema.messages?.unions ?? []
const generatorText = () => fs.readFileSync(generator, 'utf8')

// --- The checks -------------------------------------------------------------------

export const CHECKS = {
  async types(ctx) {
    const project = path.join(path.dirname(ctx.cfg.screens), 'tsconfig.json')
    if (!fs.existsSync(project)) return { skipped: `no ${path.relative(ctx.root, project)}` }
    const dirs = [ctx.root, ...(ctx.cfg.esbuildSearchDirs ?? []).map((d) => path.resolve(ctx.root, d))]
    const tsc = dirs.map((d) => path.join(d, 'node_modules/typescript/bin/tsc')).find((p) => fs.existsSync(p))
    if (!tsc) return { skipped: 'no TypeScript installed' }
    const r = await run(process.execPath, [tsc, '-p', project, '--noEmit', '--pretty', 'false'], { cwd: ctx.root })
    const issues = r.status ? r.out.split('\n').filter((l) => /error TS/.test(l)) : []
    if (r.status && !issues.length) issues.push(r.out + r.err)
    // A screen that opts out of its types is not checked at all.
    for (const f of sources([ctx.cfg.screens], '.tsx').concat(sources([ctx.cfg.screens], '.ts'))) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        const at = `${path.relative(ctx.root, f)}:${i + 1}`
        if (/\bemitCommand\(/.test(line)) issues.push(`${at}: emitCommand( is not checked: \`const emit: Emit<'<screen>'> = emitCommand\`, then emit(...)`)
        if (/\bemit\??:\s*(\(|any\b|Function\b)/.test(line)) issues.push(`${at}: a loose emit is not checked: type it Emit<'<screen>'>`)
      })
    }
    return { issues }
  },

  async generated(ctx) {
    const r = await run(process.execPath, [path.resolve(here, '../codegen/generate-facts.mjs'), '--check'], { cwd: ctx.root })
    return { issues: r.status ? [(r.err || r.out).trim()] : [] }
  },

  async recorded(ctx) {
    const issues = new Set()
    let seen = 0
    for (const s of ctx.schema.screens) {
      const file = path.join(ctx.cfg.vectors, `${s.id}.json`)
      if (!fs.existsSync(file)) continue
      const declared = new Map((ctx.schema[s.prefix + 'Commands'] ?? []).concat(ctx.schema.hostCommands ?? []).map((c) => [c.name, c]))
      for (const vector of JSON.parse(fs.readFileSync(file, 'utf8')).cases) {
        for (const { c: name, ...sent } of vector.commands ?? []) {
          seen += 1
          if (name.includes('.') || (ENGINE_COMMANDS.has(name) && !declared.has(name))) continue
          const at = `${s.id} (${vector.name ?? 'case'}): ${name}`
          const c = declared.get(name)
          if (!c) { issues.add(`${at} is not declared`); continue }
          for (const f of c.fields ?? []) if (!(f in sent) && !(c.optional ?? []).includes(f)) issues.add(`${at} was sent without ${f}`)
          // An engine command (toast) may be sent under either of its two shapes.
          if (!ENGINE_COMMANDS.has(name)) for (const f of Object.keys(sent)) if (!(c.fields ?? []).includes(f)) issues.add(`${at} was sent with ${f}, which is not declared`)
        }
      }
    }
    return { issues: [...issues], note: `${seen} commands` }
  },

  async hosts(ctx) {
    const { hosts, unhandled } = ctx.contracts
    if (!hosts) return { skipped: 'no contracts.hosts in match.config.json' }
    const listed = unhandled ? JSON.parse(fs.readFileSync(path.resolve(ctx.root, unhandled), 'utf8')) : {}
    const read = (dirs, ext) => sources((dirs ?? []).map((d) => path.resolve(ctx.root, d)), ext).map((f) => fs.readFileSync(f, 'utf8'))
    const text = { ios: read(hosts.swift, '.swift'), android: read(hosts.kotlin, '.kt') }
    const issues = [], used = new Set()
    for (const s of ctx.schema.screens) {
      const ty = s.prefix === 'backby' ? 'BackBy' : pascal(s.prefix) // as codegen/build.mjs names it
      const own = new RegExp(`\\b${ty}(Cmd|Spec)\\b|"${s.id}"`)
      const files = { ios: around(text.ios, own), android: around(text.android, own) }
      for (const c of ctx.schema[s.prefix + 'Commands'] ?? []) {
        const handled = {
          ios: files.ios.some((t) => new RegExp(`\\.\`?${camel(c.name)}\\b|"${c.name}"`).test(t)),
          android: files.android.some((t) => new RegExp(`\\b${ty}Cmd\\.${pascal(c.name)}\\b|"${c.name}"`).test(t)),
        }
        const why = listed[s.id]?.[c.name]
        const missing = Object.keys(handled).filter((p) => !handled[p])
        for (const p of missing) if (!why?.[p]) issues.push(`${s.id}: ${c.name} is not handled on ${p} (handle it, or say why not in ${unhandled ?? 'contracts.unhandled'})`)
        for (const p of Object.keys(why ?? {})) {
          if (handled[p]) issues.push(`${unhandled}: ${s.id} ${c.name} is handled on ${p} now; remove it from the list`)
        }
        if (why) used.add(`${s.id} ${c.name}`)
      }
    }
    for (const [id, cs] of Object.entries(listed)) for (const c of Object.keys(cs)) if (!used.has(`${id} ${c}`)) issues.push(`${unhandled}: ${id} has no command ${c}`)
    return { issues, note: `${used.size} listed as unhandled` }
  },

  async exhaustive(ctx) {
    const places = ctx.contracts.exhaustive ?? []
    if (!places.length) return { skipped: 'no contracts.exhaustive in match.config.json' }
    const issues = places.flatMap(({ file, on }) => catchAlls(fs.readFileSync(path.resolve(ctx.root, file), 'utf8'), on)
      .map((x) => (x.line ? `${file}:${x.line}: a catch-all hides the cases it stands for; name them` : `${file}: ${x.missing}`)))
    return { issues }
  },

  async swift(ctx) {
    const swiftc = process.env.SWIFTC ?? 'swiftc'
    if ((await run(swiftc, ['--version'])).status) return { skipped: 'no Swift compiler here' }
    const built = await cached(ctx, 'swift', [ctx.schemaText, generatorText(), String(swiftMain)], async (dir) => {
      const lib = path.join(dir, 'MatchSchema.swift')
      const error = await emitSchema(ctx, 'swift', lib)
      if (error) return error
      const specs = [...fs.readFileSync(lib, 'utf8').matchAll(/enum (\w+)Spec: MatchScreenSpec \{[^}]*?static let id = "(\w+)"/g)].map((m) => ({ ty: m[1], id: m[2] }))
      fs.writeFileSync(path.join(dir, 'Prove.swift'), swiftMain(specs, unionsOf(ctx.schema)))
      const sdk = process.platform === 'darwin' ? ['-sdk', (await run('xcrun', ['--sdk', 'macosx', '--show-sdk-path'])).out.trim()] : []
      const r = await run(swiftc, [...sdk, '-parse-as-library', lib, path.join(dir, 'Prove.swift'), '-o', path.join(dir, 'prove')])
      return r.status ? (r.err || r.out).split('\n').filter((l) => /error:/.test(l)).slice(0, 20).join('\n') || r.err : null
    })
    return built.error ? { issues: [built.error] } : ask(ctx, path.join(built.dir, 'prove'), [])
  },

  async kotlin(ctx) {
    const java = findJava(), tools = kotlinTools()
    if (!java || !tools) return { skipped: !java ? 'no Java 17 here' : 'no Kotlin compiler in the Gradle cache (build the Android app once)' }
    const built = await cached(ctx, 'kotlin', [ctx.schemaText, generatorText(), String(kotlinMain), tools.version, ctx.kotlinPackage], async (dir) => {
      const lib = path.join(dir, 'MatchSchema.kt')
      const error = await emitSchema(ctx, 'kotlin', lib)
      if (error) return error
      fs.writeFileSync(path.join(dir, 'Main.kt'), kotlinMain(`${ctx.kotlinPackage}.generated`, unionsOf(ctx.schema)))
      // The one name the generated file takes from Compose.
      fs.writeFileSync(path.join(dir, 'Immutable.kt'), 'package androidx.compose.runtime\n\nannotation class Immutable\n')
      const r = await run(java, ['-Xmx1500m', '-cp', tools.compiler.join(path.delimiter), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
        '-no-stdlib', '-no-reflect', '-nowarn', '-cp', tools.lib.join(path.delimiter), `-Xplugin=${tools.plugin}`, '-d', path.join(dir, 'prove.jar'),
        lib, path.join(dir, 'Main.kt'), path.join(dir, 'Immutable.kt')])
      return r.status ? (r.err || r.out).split('\n').filter((l) => /error:|exception:/.test(l)).slice(0, 20).join('\n') || r.err : null
    })
    return built.error ? { issues: [built.error] } : ask(ctx, java, ['-cp', [path.join(built.dir, 'prove.jar'), ...tools.lib].join(path.delimiter), 'MainKt'])
  },

  async rules(ctx) {
    const rules = ctx.contracts.rules ?? []
    if (!rules.length) return { skipped: 'no contracts.rules in match.config.json' }
    const issues = []
    for (const { name, cwd, env, run: [cmd, ...args] } of rules) {
      const r = await run(cmd, args, { cwd: path.resolve(ctx.root, cwd ?? '.'), env: { ...process.env, ...env } })
      if (r.status) issues.push(`${name}:\n${(r.out + r.err).trim().slice(-3000)}`)
    }
    return { issues, note: rules.map((r) => r.name).join(', ') }
  },

  async proofs(ctx) {
    const proofs = ctx.contracts.proofs ?? []
    if (!proofs.length) return { skipped: 'no contracts.proofs in match.config.json' }
    const version = await run('cargo', ['kani', '--version'], { cwd: ctx.root })
    if (version.status) return { skipped: 'no Kani here (cargo install --locked kani-verifier && cargo kani setup)' }
    const issues = [], notes = []
    for (const { name, cwd, args = [], inputs } of proofs) {
      // Without `inputs` there is no telling whether the code changed: always prove again.
      const done = inputs && path.join(ctx.cache, `proofs-${contentHash(ctx.root, inputs, [name, cwd, args, version.out])}`)
      if (done && fs.existsSync(done)) { notes.push(`${name}: ${fs.readFileSync(done, 'utf8')}, unchanged`); continue }
      // Numbers that are not numbers are inputs like any other: `--no-overflow-checks` stops Kani from
      // reporting NaN itself (integer overflow is still caught, by Rust's own check).
      const r = await run('cargo', ['kani', '--no-overflow-checks', '--output-format', 'terse', '-j', '5', ...args], { cwd: path.resolve(ctx.root, cwd ?? '.') })
      const total = /^Complete - (\d+) successfully verified harnesses, 0 failures/m.exec(r.out)?.[1]
      if (r.status || !Number(total)) { issues.push(...(kaniFailures(r.out).length ? kaniFailures(r.out) : [`${name}: ${total === '0' ? 'there is no proof here' : (r.out + r.err).trim().slice(-2000)}`])); continue }
      notes.push(`${name}: ${total} proofs`)
      if (done) { fs.mkdirSync(ctx.cache, { recursive: true }); fs.writeFileSync(done, `${total} proofs`) }
    }
    return { issues, note: notes.join(', ') }
  },

  async api(ctx) { return checkApi({ root: ctx.root, config: ctx.contracts.api }) },

  async breaks(ctx) {
    if (!ctx.contracts.breaks) return { skipped: 'no contracts.breaks in match.config.json' }
    const list = loadBreaks(ctx.root, ctx.contracts.breaks)
    return { issues: problems(list, reader(ctx.root)), note: `${list.breaks.length} breaks (match break runs them)` }
  },
}

/** Everything under `inputs`, by content: a proof holds until its code changes. */
function contentHash(root, inputs, more) {
  const h = crypto.createHash('sha256').update(JSON.stringify(more))
  const add = (p) => {
    if (fs.statSync(p).isDirectory()) { for (const e of fs.readdirSync(p).sort()) if (e !== 'target') add(path.join(p, e)) } else h.update(path.relative(root, p)).update('\0').update(fs.readFileSync(p)).update('\0')
  }
  for (const i of inputs) add(path.resolve(root, i))
  return h.digest('hex').slice(0, 16)
}

/** What `cargo kani --output-format terse` says: the proofs that failed, each with its reasons. */
export function kaniFailures(out) {
  const lines = out.split('\n').map((l) => l.replace(/^Thread \d+: ?/, ''))
  const failed = [...new Set(lines.filter((l) => l.startsWith('Verification failed for - ')).map((l) => l.slice(26)))]
  const why = [...new Set(lines.flatMap((l, i) => (l.startsWith('Failed Checks: ') ? [`${l.slice(15)}${/^ File: "([^"]+)", line (\d+)/.exec(lines[i + 1] ?? '')?.slice(1).join(':').replace(/^/, '  ') ?? ''}`] : [])))]
  return failed.length ? [`not true: ${failed.join(', ')}\n${why.join('\n')}`.trim()] : []
}

/** The files that name a screen's types, and those that use a class such a file declares (a wrapper view). */
function around(texts, own) {
  const direct = texts.filter((t) => own.test(t))
  const wrappers = new Set(direct.flatMap((t) => [...t.matchAll(/^\s*(?:\w+ )*class (\w+)/gm)].map((m) => m[1])))
  if (!wrappers.size) return direct
  const uses = new RegExp(`\\b(${[...wrappers].join('|')})\\b`)
  return texts.filter((t) => own.test(t) || uses.test(t))
}

/** The checks that only read files. */
export const FAST = ['types', 'generated', 'recorded', 'hosts', 'exhaustive', 'breaks']

/** The catch-all branches (`default:`, `else ->`) of a file, or of its switches on the names in `on`. */
export function catchAlls(text, on) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length))
  const lineOf = (i) => code.slice(0, i).split('\n').length
  const within = (from, to) => [...code.slice(from, to).matchAll(/(?:^|[\s;{}])((?:@unknown\s+)?default\s*:|else\s*->)/g)].map((m) => ({ line: lineOf(from + m.index + m[0].length - 1) }))
  if (!on) return within(0, code.length)
  return on.flatMap((name) => {
    const opened = [...code.matchAll(new RegExp(`\\bswitch\\s+${name}\\s*\\{|\\bwhen\\s*\\(\\s*(?:val\\s+)?${name}\\b[^\\n]*\\)\\s*\\{`, 'g'))]
    if (!opened.length) return [{ missing: `no switch on ${name} here; fix contracts.exhaustive` }]
    return opened.flatMap((m) => {
      const start = m.index + m[0].length
      let depth = 1, i = start
      for (; i < code.length && depth; i++) { if (code[i] === '{') depth += 1; else if (code[i] === '}') depth -= 1 }
      return within(start, i)
    })
  })
}

export async function prove({ names = Object.keys(CHECKS), onResult = (_result) => {} } = {}) {
  const cfg = loadMatchConfig()
  const raw = JSON.parse(fs.readFileSync(path.join(cfg.appRoot, 'match.config.json'), 'utf8'))
  const schemaText = fs.readFileSync(cfg.schema, 'utf8')
  const ctx = {
    cfg, root: cfg.appRoot, schemaText, schema: JSON.parse(schemaText), contracts: raw.contracts ?? {},
    kotlinPackage: raw.codegen?.kotlinPackage ?? 'match', cache: path.join(os.homedir(), `.cache/${cfg.name}/prove`),
  }
  return Promise.all(names.map(async (name) => {
    const t = Date.now()
    let r
    try { r = await CHECKS[name](ctx) } catch (e) { r = { issues: [e.stack ?? String(e)] } }
    const result = { name, issues: [], ...r, ms: Date.now() - t }
    onResult(result)
    return result
  }))
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : args.includes('--fast') ? FAST : Object.keys(CHECKS)
  const unknown = only.filter((n) => !CHECKS[n])
  if (unknown.length) { console.error(`match prove: no check ${unknown.join(', ')} (${Object.keys(CHECKS).join(', ')})`); process.exit(2) }
  const results = await prove({
    names: only,
    onResult: ({ name, issues, skipped, note, ms }) => {
      const state = skipped ? `NOT RUN  ${skipped}` : issues.length ? `${issues.length} problem(s)` : `ok${note ? `  ${note}` : ''}`
      console.log(`${name.padEnd(11)}${(ms / 1000).toFixed(1).padStart(5)}s  ${state}`)
      for (const i of issues) console.log(`  ${i.replaceAll('\n', '\n  ')}`)
    },
  })
  process.exit(results.some((r) => r.issues.length) ? 1 : 0)
}
