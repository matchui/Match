// Runs a compiled Match JSX bundle on fixture cases and answers each case's wire screen, for bundles that are not ours
// to trust (the render service). The code runs in crates/match-js (QuickJS, the engine Android ships) in a process of
// its own: never in this one. node:vm is not a boundary: any host object leads back to this process.
//
// A case is what Tests/match-fixtures/<id>.json holds, replayed as jsx-dump.mjs replays it: config, facts, a first
// render (closure actions register while rendering), then each tap, which must be handled (or refused when its third
// element is "refused"). A case that does not replay is an error, never a picture of the wrong state.
// QuickJS has no Intl: toLocaleString() does not group digits ("1240"), as on Android; an iPhone shows "1,240".

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const crate = path.resolve(here, '../../crates/match-js')
const TIMEOUT_MS = 10_000
const MAX_OUTPUT = 64 << 20

/** Another process's cargo takes the file away for a moment while it puts a new one there. */
async function there(bin) {
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(bin)) return true
    await new Promise((r) => setTimeout(r, 20))
  }
  return false
}

/** Which build of the evaluator this is; '' while it is being replaced. */
const stamp = (bin) => { const s = fs.statSync(bin, { throwIfNoEntry: false }); return s ? `${s.ino} ${s.mtimeMs}` : '' }

let building = null
/** Builds crates/match-js's match-eval once per process (cargo skips what is current); answers its path. */
export function ensureEvaluator() {
  building ??= new Promise((resolve, reject) => {
    const child = spawn('cargo', ['build', '--release', '--quiet', '--bin', 'match-eval', '--manifest-path', path.join(crate, 'Cargo.toml')], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000) })
    child.on('error', (/** @type {NodeJS.ErrnoException} */ e) => reject(new Error(e.code === 'ENOENT' ? 'running bundles needs Rust (cargo) to build crates/match-js; send `items` or `screen` (wire JSON) instead' : String(e))))
    child.on('exit', async (code) => {
      const bin = path.join(process.env.CARGO_TARGET_DIR ? path.resolve(process.env.CARGO_TARGET_DIR) : path.join(crate, 'target'), 'release/match-eval')
      if (code === 0 && await there(bin)) resolve(bin)
      else reject(new Error('crates/match-js did not build:\n' + err))
    })
  })
  building.catch(() => { building = null })
  return building
}

/** Runs operations (match-eval.rs) in one process; an answer each, in order: `{ok, text}`. */
export async function execute(ops) {
  const bin = await ensureEvaluator()
  const chunks = []
  for (const [op, a = '', b = ''] of ops) {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b))
    chunks.push(Buffer.from(`${op} ${x.length} ${y.length}\n`), x, y)
  }
  const input = Buffer.concat(chunks)
  const before = stamp(bin)
  const out = await run(bin, input).catch(async (e) => {
    // Replaced while it started: that says nothing about the bundle. Once more, with the new one.
    if (!await there(bin) || stamp(bin) === before) throw e
    return run(bin, input)
  })
  const answers = []
  for (let at = 0; at < out.length;) {
    const nl = out.indexOf(10, at)
    const [ok, len] = out.toString('utf8', at, nl).split(' ')
    answers.push({ ok: ok === '1', text: out.toString('utf8', nl + 1, nl + 1 + Number(len)) })
    at = nl + 1 + Number(len)
  }
  return answers
}

/** @returns {Promise<Buffer>} */
function run(bin, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'], env: {}, cwd: '/' })
    const got = []
    let size = 0
    const stop = (why) => { child.kill('SIGKILL'); reject(new Error(why)) }
    const timer = setTimeout(() => stop(`the bundle did not finish in ${TIMEOUT_MS / 1000} s`), TIMEOUT_MS)
    child.stdout.on('data', (d) => { size += d.length; if (size > MAX_OUTPUT) stop('the bundle made too much output'); else got.push(d) })
    child.stdin.on('error', () => {})
    child.on('error', reject)
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(got)) : reject(new Error('the bundle stopped the JavaScript engine')) })
    child.stdin.end(input)
  })
}

/** A fixture tap: [action, arg?, 'refused'?], as fixtures write it; a bare action; or {action, arg}. */
function readTap(tap, where) {
  const [action, arg, expect] = Array.isArray(tap) ? tap : typeof tap === 'string' ? [tap] : [tap?.action, tap?.arg]
  if (typeof action !== 'string' || !action) throw new Error(`${where}: a tap is [action, arg]`)
  return { action, arg: typeof arg === 'string' ? arg : '', refused: expect === 'refused' }
}

/**
 * Runs inside the engine, after the bundle. JsCore checks the id a bundle says (here any bundle will do, so it is given
 * one) and draws once as it boots, before config and facts; a screen whose first render picks its state from the facts
 * (a list that starts open) would keep the empty one. So that boot render gets a session of its own.
 */
const adapt = `function(b){
  if(!b)return;
  b.id="__eval";
  var make=b.createSession;
  b.createSession=function(){
    var s=make.call(b),booted=false,o={};
    ["update","tap","screenJson","commandsJson","setConfig","clearCommands","event","restore","stateJson"].forEach(function(k){
      if(typeof s[k]==="function")o[k]=function(){return s[k].apply(s,arguments)};
    });
    var draw=o.screenJson;
    o.screenJson=function(p){var out=draw(p);if(!booted){booted=true;s=make.call(b)}return out};
    return o;
  };
}`

/**
 * @param {string} code the compiled bundle
 * @param {Array<object>} cases fixture cases: {name, part?, facts?, config?, taps?, events?, locale?, big?}
 * @param {{ width?: number, height?: number, dark?: boolean, locale?: string, big?: boolean }} env
 * @returns {Promise<Array<{name: string, screen: object, commands: object[]}>>}
 */
export async function evalBundle(code, cases, env = {}) {
  const source = `${code}\n;(${adapt})(globalThis.__matchBundle);`
  const ops = []
  const checks = []
  const op = (what, then) => { ops.push(what); checks.push(then) }
  const out = cases.map((c, i) => {
    const name = String(c.name ?? `case_${i}`)
    if (c.clock) throw new Error(`${name}: fixture clocks are not supported here`)
    const must = (doing) => (r) => { if (!r.ok) throw new Error(`${name}: ${doing}: ${r.text}`) }
    const part = typeof c.part === 'string' ? c.part : ''
    const made = { name, screen: null, commands: [] }
    const drain = () => op(['commands'], (r) => { if (r.ok) made.commands.push(...JSON.parse(r.text || '[]')) })
    op(['boot', '__eval', source], must('start'))
    const width = env.width ?? 390
    op(['config', 'env', JSON.stringify({
      w: width, h: env.height ?? 844, scheme: env.dark ? 'dark' : 'light', locale: c.locale || env.locale || 'en',
      dynamicType: (c.big ?? env.big) ? 'accessibility2' : 'large', sizeClass: width < 600 ? 'compact' : 'regular',
    })], must('env'))
    for (const [key, value] of Object.entries(c.config ?? {})) op(['config', key, typeof value === 'string' ? value : JSON.stringify(value)], must(`config ${key}`))
    op(['update', JSON.stringify(c.facts ?? {})], must('facts'))
    op(['screen', part], must('first render'))
    for (const raw of c.taps ?? []) {
      const tap = readTap(raw, name)
      op(['tap', tap.action, tap.arg], (r) => {
        if (tap.refused ? r.ok : !r.ok) throw new Error(`${name}: tap ${tap.action}/${tap.arg} ${tap.refused ? 'should be refused here' : `was ${r.text}`}`)
      })
      drain()
    }
    for (const event of c.events ?? []) { op(['event', JSON.stringify(event)], must('event')); drain() }
    op(['screen', part], (r) => {
      must('render')(r)
      const screen = JSON.parse(r.text)
      if (!screen || typeof screen !== 'object') throw new Error(`${name}: the bundle drew no screen`)
      made.screen = screen
    })
    return made
  })
  const answers = await execute(ops)
  if (answers.length !== ops.length) throw new Error('the JavaScript engine stopped early')
  answers.forEach((r, i) => checks[i](r))
  return out
}
