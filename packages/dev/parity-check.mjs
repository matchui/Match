#!/usr/bin/env node
// Automated Web vs Real Mac Catalyst SwiftUI parity gate.
// Usage: node match/packages/dev/parity-check.mjs [screen1 screen2 ...] [--width 390] [--dark]

import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { renderSwiftUI } from './ios-catalyst/runner.mjs'
import { comparePngs } from './parity-diff.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const bundlesDir = path.join(root, 'Shared/match-bundles')
const fixturesDir = path.join(root, 'Tests/match-fixtures')
const fastOutDir = path.join(root, '.match-dev/out/fast')

const args = process.argv.slice(2)
let width = 390
let dark = true
const screens = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--width' && args[i + 1]) width = Number(args[++i])
  else if (args[i] === '--light') dark = false
  else if (args[i] === '--dark') dark = true
  else if (!args[i].startsWith('-')) screens.push(args[i])
}
if (!screens.length) {
  // Every bundle the host project has built.
  if (fs.existsSync(bundlesDir)) {
    for (const f of fs.readdirSync(bundlesDir).sort()) if (f.endsWith('.js')) screens.push(f.replace(/\.js$/, ''))
  }
}

function evalScreen(screenId) {
  const bundlePath = path.join(bundlesDir, `${screenId}.js`)
  if (!fs.existsSync(bundlePath)) throw new Error(`Missing bundle: ${bundlePath}`)
  const src = fs.readFileSync(bundlePath, 'utf8')
  const ctx = vm.createContext({})
  ctx.globalThis = ctx
  vm.runInContext(src, ctx)

  let facts = {}
  const fixPath = path.join(fixturesDir, `${screenId}.json`)
  if (fs.existsSync(fixPath)) {
    const fix = JSON.parse(fs.readFileSync(fixPath, 'utf8'))
    const firstCase = Array.isArray(fix.cases) ? fix.cases[0] : Object.values(fix.cases || {})[0]
    if (firstCase?.facts) facts = firstCase.facts
  }
  const session = ctx.__matchBundle.createSession({})
  session.update(facts)
  return JSON.parse(session.screenJson())
}

// 1. Render all requested screens on Web via match dev fast
console.log(`\n[1/3] Rendering ${screens.length} screens on Web (w=${width})...`)
const webRes = spawnSync(
  'node',
  [path.join(root, 'match/bin/match.mjs'), 'dev', 'fast', ...screens, '--width', String(width), ...(dark ? ['--theme', 'dark'] : [])],
  { cwd: root, encoding: 'utf8' },
)
if (webRes.status !== 0) {
  console.error(webRes.stderr || webRes.stdout)
  process.exit(1)
}

// 2. Render all requested screens on Real Mac Catalyst SwiftUI
console.log(`[2/3] Rendering ${screens.length} screens on Real Mac Catalyst SwiftUI (w=${width})...`)
const items = screens.map((id) => ({ name: id, screen: evalScreen(id) }))
const iosRes = await renderSwiftUI(items, { width, dark })
console.log(`      Catalyst SwiftUI rendered ${iosRes.files.length} screens in ${iosRes.ms}ms${iosRes.built ? ' (rebuilt)' : ''}`)

// 3. Compare Web PNG vs Real SwiftUI PNG
console.log(`[3/3] Comparing Web vs Real SwiftUI parity:\n`)
let failures = 0
for (let i = 0; i < screens.length; i++) {
  const id = screens[i]
  const iosPng = iosRes.paths[i]
  // Match fast-render naming: <id>-default-w<width>.png (avoid stale -dark files)
  const exact = path.join(fastOutDir, `${id}-default-w${width}.png`)
  const candidates = fs.readdirSync(fastOutDir).filter((f) => f.startsWith(`${id}-`) && !f.includes('-dark-') && f.endsWith(`-w${width}.png`))
  const webPng = fs.existsSync(exact) ? exact : (candidates.length ? path.join(fastOutDir, candidates[0]) : null)
  if (!webPng || !fs.existsSync(webPng)) {
    console.log(`  SKIP  ${id.padEnd(20)} (no web PNG found)`)
    continue
  }
  const diff = comparePngs(webPng, iosPng)
  const hDeltaPct = diff.heightDiffPct
  const status = (hDeltaPct <= 6 && diff.maePct <= 9 && diff.ssim >= 0.50)
    ? 'PASS'
    : (hDeltaPct <= 12 && diff.maePct <= 14 ? 'WARN' : 'FAIL')
  if (status === 'FAIL') failures++
  console.log(
    `  ${status.padEnd(5)} ${id.padEnd(20)} web=${diff.fastSize.join('x')}  swiftui=${diff.nativeSize.join('x')}  hDelta=${hDeltaPct}%  ssim=${diff.ssim}  mae=${diff.maePct}%`,
  )
  console.log(`        web:     ${webPng}`)
  console.log(`        swiftui: ${iosPng}`)
}

console.log('')
process.exit(failures > 0 ? 1 : 0)
