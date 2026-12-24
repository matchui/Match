#!/usr/bin/env node
// Match JSX screen vectors (Tests/match-ui-vectors/<id>.json).
// The bundle is the screen core; Tests/match-fixtures/<id>.json is the host input.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isMain, loadMatchConfig } from '../config/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const cfg = loadMatchConfig()
const root = cfg.appRoot
const screensDir = cfg.screens
const runtimeDir = path.resolve(here, '../jsx/runtime')
const jsxBuildScript = path.resolve(here, '../jsx/build.mjs')
const bundlesDir = cfg.bundlesOut
const fixturesDir = cfg.fixtures
const vectorsDir = cfg.vectors
const catalogPath = cfg.i18n.catalog

export function jsxScreenIds() {
  return fs.readdirSync(screensDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(screensDir, d.name, 'index.tsx')))
    .map((d) => d.name)
    .sort()
}

function sourceFiles(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...sourceFiles(p))
    else if (/\.(tsx?|mjs)$/.test(e.name)) out.push(p)
  }
  return out
}

/** Rebuild every bundle when any input is newer than a requested bundle. build.mjs is all-screens-only and fast. */
export function ensureBundles(ids = jsxScreenIds()) {
  const inputs = [...(fs.existsSync(catalogPath) ? [catalogPath] : []), ...sourceFiles(runtimeDir)]
  for (const id of ids) inputs.push(...sourceFiles(path.join(screensDir, id)))
  const newest = Math.max(...inputs.map((f) => fs.statSync(f).mtimeMs))
  const stale = ids.some((id) => {
    const bundle = path.join(bundlesDir, `${id}.js`)
    return !fs.existsSync(bundle) || fs.statSync(bundle).mtimeMs < newest
  })
  if (!stale) return false
  const r = spawnSync(process.execPath, [jsxBuildScript], { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) throw new Error((r.stderr || '') + (r.stdout || ''))
  return true
}

function jsonNumber(v) {
  if (!Number.isFinite(v)) return 'null'
  if (Object.is(v, -0)) return '-0'
  const s = JSON.stringify(v)
  const m = s.match(/^(-?)([0-9]+)(?:\.([0-9]+))?e\+?(-?[0-9]+)$/i)
  if (!m) return s
  const [, sign, whole, frac = '', expText] = m
  const exp = Number(expText)
  const digits = whole + frac
  const point = whole.length + exp
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

/** Compact JSON in nav-core's write_json byte format (notably fixed-decimal numbers, never JS exponents). */
function writeJson(v) {
  if (v === null) return 'null'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return jsonNumber(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(writeJson).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}:${writeJson(x)}`).join(',')}}`
  }
  return 'null'
}

function loadBundle(id) {
  const code = fs.readFileSync(path.join(bundlesDir, `${id}.js`), 'utf8')
  const sandbox = {}
  new Function('globalThis', code)(sandbox)
  const bundle = sandbox.__matchBundle
  if (!bundle || bundle.id !== id || typeof bundle.createSession !== 'function') {
    throw new Error(`${id}: Shared/match-bundles/${id}.js did not export its Match bundle`)
  }
  return bundle
}

/** The colours a screen's bundle declares (`createMatchBundle({ theme })`), or null. */
export const bundleTheme = (id) => loadBundle(id).theme ?? null

/** One JSX fixture to vector text. */
export function renderJsxFixture(id, fixtureText, only = [], env) {
  let rootObj
  try {
    rootObj = JSON.parse(fixtureText)
  } catch (e) {
    throw new Error(`${id}: fixture JSON: ${e.message}`)
  }
  const bundle = loadBundle(id)
  const cases = []
  for (const c of rootObj.cases || []) {
    const name = c.name
    if (typeof name !== 'string') throw new Error(`${id}: case without a name`)
    // `--case a,b` is split on commas, but a case name may hold commas itself ("hub, no fix"):
    // a case is picked when its whole name is one comma-delimited stretch of what was asked.
    if (only.length && !(',' + only.join(',') + ',').includes(',' + name + ',')) continue
    const part = typeof c.part === 'string' ? c.part : ''
    if (!('facts' in c)) throw new Error(`${id}/${name}: no facts object`)
    const factsJson = writeJson(c.facts)
    const session = bundle.createSession()
    if (c.config && typeof c.config === 'object' && !Array.isArray(c.config)) {
      for (const [key, value] of Object.entries(c.config)) {
        const raw = typeof value === 'string' ? value : writeJson(value)
        if (!session.setConfig(key, raw)) throw new Error(`${id}/${name}: set_config ${key}: refused`)
      }
    }
    if (env && !session.setConfig('env', JSON.stringify(env))) throw new Error(`${id}/${name}: env refused`)
    if (!session.update(factsJson)) throw new Error(`${id}/${name}: facts refused`)
    // A person can only tap what the current part has rendered; JSX closure actions
    // are registered during render, unlike the Rust cores' always-on action switch.
    session.screenJson(part)
    const taps = []
    const commands = []
    const fixtureTaps = Array.isArray(c.taps) ? c.taps : []
    for (let i = 0; i < fixtureTaps.length; i++) {
      const pair = fixtureTaps[i]
      if (!Array.isArray(pair)) throw new Error(`${id}/${name}: tap ${i} is not [action, arg]`)
      const action = typeof pair[0] === 'string' ? pair[0] : ''
      const arg = typeof pair[1] === 'string' ? pair[1] : ''
      taps.push([action, arg])
      const expectRefused = pair[2] === 'refused'
      const handled = session.tap(action, arg)
      if (expectRefused) {
        if (handled) throw new Error(`${id}/${name}: tap ${action}/${arg} should be refused here`)
      } else if (!handled) {
        throw new Error(`${id}/${name}: tap ${action}/${arg} was not handled`)
      }
      // The JSX session API drains its queue in commandsJson(); there is no clearCommands method.
      commands.push(...JSON.parse(session.commandsJson() || '[]'))
    }
    cases.push(
      `  {"name":${JSON.stringify(name)},"part":${JSON.stringify(part)},\n` +
      `   "facts":${factsJson},\n` +
      `   "taps":${writeJson(taps)},\n` +
      `   "commands":${writeJson(commands)},\n` +
      `   "screen":${session.screenJson(part)}}`,
    )
  }
  return `{"screen":${JSON.stringify(id)},"cases":[\n${cases.join(',\n')}\n]}\n`
}

/** @param {string} id @param {{ cases?: string[], fixture?: string, env?: Record<string, any> }} [options] */
export function renderJsxScreen(id, { cases = [], fixture, env } = {}) {
  ensureBundles([id])
  const fixturePath = fixture || path.join(fixturesDir, `${id}.json`)
  return renderJsxFixture(id, fs.readFileSync(fixturePath, 'utf8'), cases, env)
}

/** @param {string} id @param {{ cases?: string[], fixture?: string, env?: Record<string, any> }} [options] */
export function checkJsxScreen(id, { cases = [], fixture } = {}) {
  const rendered = renderJsxScreen(id, { cases, fixture })
  const golden = path.join(vectorsDir, `${id}.json`)
  const committed = fs.existsSync(golden) ? fs.readFileSync(golden, 'utf8') : ''
  const relGolden = path.relative(root, golden)
  return {
    ok: committed === rendered,
    error: `${id}: differs from ${relGolden} (bless with node match/bin/match.mjs dump --all --write)`,
  }
}

/** @param {string[]} ids @param {{ cases?: string[], fixture?: string, env?: Record<string, any> }} [options] */
export function renderJsxBatch(ids, { cases = [], env } = {}) {
  ensureBundles(ids)
  const out = {}
  for (const id of ids) {
    const fixturePath = path.join(fixturesDir, `${id}.json`)
    if (!fs.existsSync(fixturePath)) continue
    out[id] = JSON.parse(renderJsxFixture(id, fs.readFileSync(fixturePath, 'utf8'), cases, env))
  }
  return out
}

function parseCli(argv) {
  const o = { _: [], cases: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--all') o.all = true
    else if (a === '--write') o.write = true
    else if (a === '--check') o.check = true
    else if (a === '--case') o.cases.push(...(argv[++i] || '').split(',').filter(Boolean))
    else if (!a.startsWith('--')) o._.push(...a.split(',').filter(Boolean))
    else throw new Error(`unexpected argument ${a}`)
  }
  return o
}

function cli() {
  const o = parseCli(process.argv.slice(2))
  const ids = o.all ? jsxScreenIds() : [...new Set(o._)]
  if (!ids.length) {
    console.error('usage: node match/bin/match.mjs dump <ids|--all> [--case a,b] [--write|--check]')
    process.exit(2)
  }
  const unknown = ids.filter((id) => !jsxScreenIds().includes(id))
  if (unknown.length) {
    console.error(`unknown Match JSX screen id(s): ${unknown.join(', ')}`)
    process.exit(2)
  }
  ensureBundles(ids)

  if (o.write) {
    for (const id of ids) {
      const rendered = renderJsxScreen(id, { cases: o.cases })
      const out = path.join(vectorsDir, `${id}.json`)
      fs.mkdirSync(vectorsDir, { recursive: true })
      fs.writeFileSync(out, rendered)
      console.error(`wrote ${path.relative(root, out)}`)
    }
    return
  }

  if (o.check) {
    const errors = []
    for (const id of ids) {
      const r = checkJsxScreen(id, { cases: o.cases })
      if (!r.ok) errors.push(r.error)
    }
    if (errors.length) {
      for (const e of errors) console.error(e)
      process.exit(3)
    }
    return
  }

  if (ids.length === 1 && !o.all) {
    process.stdout.write(renderJsxScreen(ids[0], { cases: o.cases }))
    return
  }
  const parts = []
  for (const id of ids) {
    const fixturePath = path.join(fixturesDir, `${id}.json`)
    if (!fs.existsSync(fixturePath)) continue
    const rendered = renderJsxFixture(id, fs.readFileSync(fixturePath, 'utf8'), o.cases)
    parts.push(`${JSON.stringify(id)}:${rendered.trim()}`)
  }
  process.stdout.write(`{${parts.join(',')}}`)
}

if (isMain(import.meta.url)) {
  try {
    cli()
  } catch (e) {
    console.error(e.message || e)
    process.exit(1)
  }
}
