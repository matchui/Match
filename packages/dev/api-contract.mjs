#!/usr/bin/env node
// The server and the apps agree on the JSON between them, and a server change cannot break an app
// that is already in the stores.
//
//   node api-contract.mjs                       every check (config: `contracts.api` in match.config.json)
//   node api-contract.mjs --config check.json   the same, from another file
//   node api-contract.mjs --fast                only what reads files: no compilers, no server tests
//   node api-contract.mjs --at <git ref>        the client code as it was then, against today's schema
//   node api-contract.mjs --shipped "ios 1.2, android 0.4"   write the baseline: run it when apps ship
//
// The config, all paths from the app's root:
//   { "schema": ["api/hikes.json"],            the declared shapes (format: api-schema.mjs)
//     "shipped": "api/shipped.json",           the baseline: the schema as the shipped apps know it
//     "swift":  { "files": [...], "compile": [...] },     read for their types; compiled to read samples
//     "kotlin": { "files": [...], "compile": [...], "calls": ["ApiService.kt"], "coerceNulls": true },
//     "typescript": { "dir": "web", "files": [...] },     dir has node_modules/typescript
//     "tests": [{ "cwd": "server", "run": ["node", "--import", "./test/api-hook.mjs", "--test", "test/api.test.js"] }] }
//
//   clients    every property a client needs is always sent and never null; every word is known; what it
//              sends is what the server takes (api-clients.mjs)
//   samples    the clients' real types read every answer the schema allows (api-decode.mjs)
//   shipped    nothing an app in the stores relies on has changed (api-shipped.mjs)
//   tests      the server's real answers fit the schema, and every covered endpoint gave one (api-recorder.mjs)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { isMain } from '../config/index.mjs'
import { loadSchema, showType } from './api-schema.mjs'
import { compare, parseKotlin, parseSwift, readTypeScript, retrofitCalls } from './api-clients.mjs'
import { decodeSamples } from './api-decode.mjs'
import { breaksSince, snapshot } from './api-shipped.mjs'
import { run } from './toolchains.mjs'

const LANGUAGES = ['swift', 'kotlin', 'typescript']

function readClients(root, config, schema, at) {
  const read = (f) => (at ? execFileSync('git', ['show', `${at}:${f}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }) : fs.readFileSync(path.resolve(root, f), 'utf8'))
  const present = (files) => files.flatMap((f) => { try { return [read(f)] } catch (e) { if (at) return []; throw e } })
  const issues = [], uses = { swift: [], kotlin: [], typescript: [] }
  for (const e of schema.endpoints) {
    for (const l of LANGUAGES) {
      const u = e[l]
      if (!u) continue
      for (const [side, part] of [['reads', 'response'], ['sends', 'request']]) {
        if (!u[side]) continue
        if (e[part]) uses[l].push({ e, side, type: e[part], client: u[side] })
        else issues.push(`${e.key}: ${l} ${side} ${u[side]}, but no ${part} is declared`)
      }
    }
  }
  if (config.kotlin) {
    for (const c of present(config.kotlin.calls ?? []).flatMap(retrofitCalls)) {
      const e = schema.endpoints.find((x) => x.method === c.method && x.parts.length === c.route.split('/').length && x.parts.every((p, i) => p === c.route.split('/')[i] || (p[0] === ':' && c.route.split('/')[i][0] === ':')))
      if (!e || e.uncovered) continue
      for (const [side, part] of [['reads', 'response'], ['sends', 'request']]) {
        if (!c[side] || uses.kotlin.some((u) => u.e === e && u.side === side && u.client === c[side])) continue
        if (e[part]) uses.kotlin.push({ e, side, type: e[part], client: c[side] })
        else issues.push(`${e.key}: kotlin ${side} ${c[side]}, but no ${part} is declared`)
      }
    }
  }
  const clients = {}
  if (config.swift) clients.swift = parseSwift(present(config.swift.files))
  if (config.kotlin) clients.kotlin = parseKotlin(present(config.kotlin.files), config.kotlin)
  if (config.typescript && !at) {
    clients.typescript = readTypeScript(root, config.typescript, [...new Set(uses.typescript.map((u) => u.client))])
    issues.push(...clients.typescript.problems.map((p) => `typescript: ${p}`))
  }
  // An older app without a type did not have that feature yet.
  const older = []
  if (at) for (const l of Object.keys(clients)) uses[l] = uses[l].filter((u) => clients[l].decls.has(u.client) || !older.push(`${l} ${u.client}`))
  return { clients, uses, issues, older }
}

/** @returns {Promise<{ issues: string[], note?: string, skipped?: string }>} */
export async function checkApi({ root, config, fast = false, at = null, shipped = null }) {
  if (!config) return { issues: [], skipped: 'no contracts.api in match.config.json' }
  if (typeof config === 'string') config = JSON.parse(fs.readFileSync(path.resolve(root, config), 'utf8'))
  let schema
  try { schema = loadSchema(config.schema.map((f) => path.resolve(root, f))) } catch (e) { return { issues: [e.message] } }
  const issues = [], notes = []

  // clients
  const { clients, uses, issues: found, older } = readClients(root, config, schema, at)
  issues.push(...found)
  const allowed = new Set(), readers = { fields: new Map(), strict: new Map() }
  let fields = 0
  for (const l of Object.keys(clients)) {
    const reported = new Set()
    const report = (key, text) => {
      const k = `${l} ${key}`
      if (schema.allow[k]) { allowed.add(k); return }
      if (!reported.has(k + text)) { reported.add(k + text); issues.push(`${k} ${text}`) }
    }
    const answered = new Set(), unknown = new Map()
    const onField = (type, field, needs, key) => {
      fields += 1
      answered.add(key)
      if (l === 'typescript') return // the web is deployed with the server
      const by = readers.fields.get(`${type}.${field}`) ?? {}
      const kind = needs ? 'needs' : 'reads', app = l === 'swift' ? 'ios' : 'android'
      if (!by.needs?.includes(app)) {
        if (needs && by.reads) { by.reads = by.reads.filter((x) => x !== app); if (!by.reads.length) delete by.reads }
        by[kind] = [...new Set([...(by[kind] ?? []), app])].sort()
      }
      readers.fields.set(`${type}.${field}`, by)
    }
    const onWords = (name) => {
      if (l === 'typescript') return
      readers.strict.set(name, (readers.strict.get(name) ?? new Set()).add(l === 'swift' ? 'ios' : 'android'))
      report(name, 'is read as a closed list: one new word from the server would make the whole answer unreadable. Read it as text or with a fallback')
    }
    const seen = new Set()
    for (const u of uses[l]) compare(schema, clients[l], u.type, u.client, { reads: u.side === 'reads', report, onField, onUnknown: (key, text) => unknown.set(key, text), onWords, seen })
    // TypeScript types extend each other, so an optional property nobody sends is only noise there.
    if (l !== 'typescript') for (const [key, text] of unknown) if (!answered.has(key)) report(key, text)
  }
  if (!at) for (const k of Object.keys(schema.allow)) if (!allowed.has(k)) issues.push(`allow: ${k} is not needed any more; remove it`)
  notes.push(`${schema.endpoints.filter((e) => !e.uncovered).length} endpoints, ${fields} client fields`)
  if (older.length) notes.push(`not in ${at}: ${older.join(', ')}`)
  if (at) return { issues, note: notes.join(', ') }

  // shipped
  const file = config.shipped && path.resolve(root, config.shipped)
  if (file && fs.existsSync(file)) {
    const now = breaksSince(JSON.parse(fs.readFileSync(file, 'utf8')), schema), argued = new Set()
    for (const { key, text } of now) if (schema.breaks[key]) argued.add(key); else issues.push(`shipped apps: ${text}. Keep it, or argue for it in "breaks"`)
    if (!shipped) for (const k of Object.keys(schema.breaks)) if (!argued.has(k)) issues.push(`breaks: ${k} is not a break any more; remove it`)
  } else if (file && !shipped) issues.push(`${config.shipped} is missing: write it with --shipped`)
  if (shipped) {
    if (issues.length) return { issues: ['the baseline was not written:', ...issues] }
    const apps = Object.fromEntries(shipped.split(',').map((s) => s.trim().split(/\s+/)))
    // One line per field, so that a diff of the baseline can be read.
    const text = JSON.stringify(snapshot(schema, readers, apps), null, 1).replace(/\[[^[\]{}]*\]/g, (m) => m.replace(/\s+/g, ' ')).replace(/\{\s+"(type|response|request)"[^}]*?\n\s*\}/g, (m) => m.replace(/\s+/g, ' '))
    fs.writeFileSync(file, text + '\n')
    return { issues, note: `wrote ${config.shipped}` }
  }
  if (fast) return { issues, note: notes.join(', ') }

  // samples and tests, side by side
  const cache = path.join(os.homedir(), '.cache/match-api')
  const jobs = ['swift', 'kotlin'].filter((l) => config[l]?.compile?.length).map(async (l) => {
    const compiled = new Set((l === 'swift' ? parseSwift : parseKotlin)(config[l].compile.map((f) => fs.readFileSync(path.resolve(root, f), 'utf8'))).decls.keys())
    const pairs = new Map()
    for (const u of uses[l]) if (u.side === 'reads' && compiled.has(u.client)) pairs.set(`${showType(u.type)} ${u.client}`, { type: u.type, client: u.client })
    const r = await decodeSamples({ root, schema, language: l, config: config[l], pairs: [...pairs.values()], cache })
    issues.push(...(r.issues ?? []))
    const left = [...new Set(uses[l].filter((u) => u.side === 'reads' && !compiled.has(u.client)).map((u) => u.client))]
    notes.push(r.skipped ? `${l} samples NOT RUN: ${r.skipped}` : `${r.count ?? 0} ${l} samples${left.length ? ` (not compiled: ${left.join(', ')})` : ''}`)
  })
  jobs.push((async () => {
    if (!config.tests?.length) return
    const seenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-api-seen-'))
    for (const t of config.tests) {
      const { NODE_TEST_CONTEXT, ...env } = process.env // inside a test runner, node --test would not run
      const r = await run(t.run[0], t.run.slice(1), { cwd: path.resolve(root, t.cwd ?? '.'), env: { ...env, ...t.env, MATCH_API_SEEN: seenDir } })
      if (r.status) issues.push(`${t.run.join(' ')}:\n${(r.out + r.err).trim().slice(-4000)}`)
    }
    const seen = new Set(fs.readdirSync(seenDir).flatMap((f) => JSON.parse(fs.readFileSync(path.join(seenDir, f), 'utf8'))))
    fs.rmSync(seenDir, { recursive: true, force: true })
    for (const e of schema.endpoints) if (!e.uncovered && !seen.has(`${e.key} ok`)) issues.push(`${e.key} is declared, but no test had an answer from it`)
    notes.push(`${seen.size} kinds of real answers`)
  })())
  await Promise.all(jobs)
  return { issues, note: notes.join(', ') }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
  const root = path.resolve(value('--root') ?? process.env.MATCH_APP_ROOT ?? process.cwd())
  const config = value('--config') ?? JSON.parse(fs.readFileSync(path.join(root, 'match.config.json'), 'utf8')).contracts?.api
  const t = Date.now()
  const r = await checkApi({ root, config, fast: args.includes('--fast'), at: value('--at'), shipped: value('--shipped') })
  for (const i of r.issues) console.log(i)
  console.log(`api ${((Date.now() - t) / 1000).toFixed(1)}s  ${r.skipped ? `NOT RUN  ${r.skipped}` : r.issues.length ? `${r.issues.length} problem(s)` : `ok  ${r.note}`}`)
  process.exit(r.issues.length ? 1 : 0)
}
