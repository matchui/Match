#!/usr/bin/env node
// Break the code on purpose, and see that a check notices (docs/CONTRACTS.md).
//
//   match break                 every break of `contracts.breaks` (match.config.json)
//   match break --only <text>   those whose name, file or check holds the text
//   match break --list          what is broken, and which check must notice
//
// A rule that cannot fail proves nothing, and nobody sees it: it is green. So each rule has at least
// one small wrong change it must catch, kept in a file next to it:
//
//   {
//     "copy": ["rust", "Shared"],              what the checks need (tracked files, submodules too)
//                                              (a check may have a "copy" of its own)
//     "link": ["web/node_modules"],            linked, not copied
//     "checks": { "session": { "cwd": "rust", "run": ["cargo", "test", "--test", "session_rules"], "env": {} } },
//     "breaks": [{ "name": "a resume forgets the GPS", "file": "rust/src/a.rs", "from": "text", "to": "text", "caught": "session" }]
//   }
//
// Your files are never touched: each check works in its own copy, kept in ~/.cache so that the next
// run builds only what changed. `from` must be in the file exactly once; when the code moves on, the
// break is reported as out of date rather than skipped.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { isMain, loadMatchConfig } from '../config/index.mjs'

const MINUTES = 10
/** The change was refused before any rule could run: that shows the compiler works, not the rule. */
const NOT_BUILT = /could not compile|error\[E\d+\]|: error TS\d+|SyntaxError/

/** What is wrong with the list itself. */
export function problems({ checks = {}, breaks = [] }, read) {
  const issues = []
  for (const b of breaks) {
    const at = `"${b.name}"`
    if (!checks[b.caught]) issues.push(`${at}: no check ${b.caught}`)
    if (!b.from || b.from === b.to) { issues.push(`${at}: changes nothing`); continue }
    const text = read(b.file)
    const times = text === null ? 0 : text.split(b.from).length - 1
    if (text === null) issues.push(`${at}: no file ${b.file}`)
    else if (times !== 1) issues.push(`${at}: its text is ${times ? `${times} times` : 'no longer'} in ${b.file}; update the break`)
  }
  for (const name of Object.keys(checks)) if (!breaks.some((b) => b.caught === name)) issues.push(`the check ${name} has nothing it must catch`)
  return issues
}

/**
 * What a run on broken code says about the check: null when it did its work.
 * @param {{ status: number | null, output: string, timedOut?: boolean }} result
 */
export function verdict({ status, output, timedOut }) {
  if (timedOut) return `did not end within ${MINUTES} minutes`
  if (status === 0) return 'NOT NOTICED: the check still passes'
  if (NOT_BUILT.test(output)) return `does not compile, so no rule was tried:\n${output.split('\n').filter((l) => NOT_BUILT.test(l)).slice(0, 3).join('\n')}`
  return null
}

function run({ cwd, run: [cmd, ...args], env }, dir) {
  return new Promise((resolve) => {
    // Its own group: a test runner's children must end with it.
    const p = spawn(cmd, args, { cwd: path.join(dir, cwd ?? '.'), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let output = '', timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-p.pid, 'SIGKILL') } catch {} }, MINUTES * 60_000)
    p.stdout.on('data', (d) => { output += d })
    p.stderr.on('data', (d) => { output += d })
    p.on('error', (e) => { clearTimeout(timer); resolve({ status: 0, output: '', failed: e.message }) })
    p.on('close', (status) => { clearTimeout(timer); resolve({ status, output, timedOut }) })
  })
}

/** Makes `dir` hold the files of `root` under `copy`: only those that differ are written, so builds stay warm. */
export function sync(root, dir, copy, link = []) {
  const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean)
  const files = [...git(root, ['ls-files', '-z', '--recurse-submodules', '--', ...copy]), ...git(root, ['ls-files', '-z', '-o', '--exclude-standard', '--', ...copy])]
    .filter((f) => fs.existsSync(path.join(root, f)) && !fs.lstatSync(path.join(root, f)).isDirectory())
  // New files of a submodule are not listed by the repository around it.
  for (const line of execFileSync('git', ['submodule', 'status'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)) {
    const sub = line.trim().split(' ')[1]
    if (!copy.some((c) => c === sub || c.startsWith(sub + '/') || sub.startsWith(c + '/'))) continue
    if (!fs.existsSync(path.join(root, sub, '.git'))) continue
    for (const f of git(path.join(root, sub), ['ls-files', '-z', '-o', '--exclude-standard'])) {
      if (copy.some((c) => `${sub}/${f}`.startsWith(c + '/'))) files.push(`${sub}/${f}`)
    }
  }
  const list = path.join(dir, '.match-break-files')
  const before = fs.existsSync(list) ? fs.readFileSync(list, 'utf8').split('\n').filter(Boolean) : []
  const now = new Set(files.filter((f) => !link.includes(f)))
  for (const f of before) if (!now.has(f) && !link.includes(f) && fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false })) fs.unlinkSync(path.join(dir, f))
  for (const f of now) {
    const from = path.join(root, f), to = path.join(dir, f)
    if (fs.lstatSync(from).isSymbolicLink()) {
      // unlink, never rm: only the link goes, not what it points to.
      if (fs.lstatSync(to, { throwIfNoEntry: false })) fs.unlinkSync(to)
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.symlinkSync(fs.readlinkSync(from), to)
      continue
    }
    if (fs.existsSync(to) && fs.readFileSync(to).equals(fs.readFileSync(from))) continue
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE)
    const t = new Date(); fs.utimesSync(to, t, t) // an older date would look already built
  }
  for (const l of link) {
    const to = path.join(dir, l), from = path.join(root, l)
    if (!fs.existsSync(to) && fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.symlinkSync(fs.realpathSync(from), to) }
  }
  fs.writeFileSync(list, [...now].join('\n'))
}

/** Runs the breaks, `jobs` checks at a time. Returns `[{ name, check, issue }]`, `issue` null when noticed. */
export async function breakAll({ root, cache, list, jobs = 3, onResult = (_result) => {} }) {
  const results = []
  const say = (r) => { results.push(r); onResult(r) }
  const names = Object.keys(list.checks).filter((c) => list.breaks.some((b) => b.caught === c))
  const one = async (name) => {
    const check = list.checks[name], dir = path.join(cache, name.replace(/[^\w.-]/g, '_'))
    fs.mkdirSync(dir, { recursive: true })
    // Two runs at once would break each other's copy.
    const lock = path.join(dir, '.match-break-lock')
    if (fs.existsSync(lock)) {
      let alive = true
      try { process.kill(Number(fs.readFileSync(lock, 'utf8')), 0) } catch { alive = false }
      if (alive) return say({ name: '(untouched)', check: name, issue: `another match break is using ${dir}` })
    }
    fs.writeFileSync(lock, String(process.pid))
    try {
      sync(root, dir, check.copy ?? list.copy, list.link)
      const clean = await run(check, dir)
      if (clean.failed || clean.status !== 0) return say({ name: '(untouched)', check: name, issue: `the check fails before anything is broken:\n${clean.failed ?? clean.output.trim().slice(-1500)}` })
      for (const b of list.breaks.filter((x) => x.caught === name)) {
        const file = path.join(dir, b.file), text = fs.readFileSync(file, 'utf8')
        const t = Date.now()
        fs.writeFileSync(file, text.replace(b.from, () => b.to))
        try { say({ name: b.name, check: name, issue: verdict(await run(check, dir)), ms: Date.now() - t }) } finally { fs.writeFileSync(file, text) }
      }
    } finally { fs.rmSync(lock, { force: true }) }
  }
  const queue = [...names]
  await Promise.all(Array.from({ length: Math.min(jobs, names.length) }, async () => { while (queue.length) await one(queue.shift()) }))
  return results
}

export function loadBreaks(root, file) {
  const list = JSON.parse(fs.readFileSync(path.resolve(root, file), 'utf8'))
  return { copy: [], link: [], checks: {}, breaks: [], ...list }
}

export const reader = (root) => (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8') } catch { return null } }

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const cfg = loadMatchConfig()
  const at = JSON.parse(fs.readFileSync(path.join(cfg.appRoot, 'match.config.json'), 'utf8')).contracts?.breaks
  if (!at) { console.error('match break: no contracts.breaks in match.config.json'); process.exit(2) }
  const list = loadBreaks(cfg.appRoot, at)
  const wrong = problems(list, reader(cfg.appRoot))
  if (wrong.length) { console.error(wrong.map((w) => `${at}: ${w}`).join('\n')); process.exit(1) }
  if (args.includes('--only')) {
    const text = args[args.indexOf('--only') + 1] ?? ''
    list.breaks = list.breaks.filter((b) => [b.name, b.file, b.caught].some((s) => s.includes(text)))
    if (!list.breaks.length) { console.error(`match break: nothing matches ${text}`); process.exit(2) }
  }
  if (args.includes('--list')) { for (const b of list.breaks) console.log(`${b.caught.padEnd(14)} ${b.name}  (${b.file})`); process.exit(0) }
  const results = await breakAll({
    root: cfg.appRoot, cache: path.join(os.homedir(), `.cache/${cfg.name}/break`), list,
    onResult: ({ name, check, issue, ms = 0 }) => console.log(`${check.padEnd(14)}${(ms / 1000).toFixed(1).padStart(6)}s  ${issue ? 'PROBLEM' : 'noticed'}  ${name}${issue ? `\n  ${issue.replaceAll('\n', '\n  ')}` : ''}`),
  })
  const bad = results.filter((r) => r.issue)
  console.log(bad.length ? `${bad.length} problem(s)` : `${results.length} breaks, every one noticed`)
  process.exit(bad.length ? 1 : 0)
}
