// The Android renderer (needs Java 17; its library is about 250 MB, so this runs where it is already there or with
// MATCH_ANDROID_TEST=1).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { renderAndroid } from './android-views/runner.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const there = fs.existsSync(path.join(process.env.MATCH_ANDROID_DIR || path.join(os.homedir(), '.cache/match-android'), 'lib'))
const skip = there || process.env.MATCH_ANDROID_TEST ? false : 'no Android library here'
const text = (k) => ({ t: 'text', k, s: 'title' })
const screen = (...body) => ({ v: 1, peek: [], body, foot: [] })
const size = (file) => { const b = fs.readFileSync(file); assert.equal(b.toString('latin1', 1, 4), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)] }

test('draws, says what is wrong, and keeps a picture by what made it', { skip, timeout: 240000 }, async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-views-'))
  const items = [
    { name: 'plain', screen: screen(text('a.hello'), { t: 'button', a: 'go', label: text('a.go'), i: 'chevron.right', s: 'primary' }) },
    { name: 'wrong', screen: screen(text('a.gone'), { t: 'image', i: 'no-such-icon', sz: 20 }) },
    { name: 'plain again', screen: screen(text('a.hello'), { t: 'button', a: 'go', label: text('a.go'), i: 'chevron.right', s: 'primary' }) },
  ]
  const opts = { dark: false, strings: { 'a.hello': 'Hello', 'a.go': 'Go', 'a.unused': 'x' }, minHeight: 300, cacheDir }
  const first = await renderAndroid(items, opts)
  assert.equal(first.drawn, 2)
  assert.deepEqual(size(first.paths[0]), [780, 600])
  assert.equal(first.paths[0], first.paths[2])
  assert.deepEqual(first.issues, [[], ['missingKeys(a.gone)', 'missingIcons(no-such-icon)'], []])
  // a word no screen shows changes nothing; a word one shows, the scheme or the width does
  assert.equal((await renderAndroid(items, { ...opts, strings: { ...opts.strings, 'a.unused': 'y' } })).drawn, 0)
  assert.equal((await renderAndroid(items, { ...opts, strings: { ...opts.strings, 'a.hello': 'Hi' } })).drawn, 1)
  const dark = await renderAndroid(items.slice(0, 1), { ...opts, dark: true, width: 320 })
  assert.deepEqual(size(dark.paths[0]), [640, 600])
  assert.notDeepEqual(fs.readFileSync(dark.paths[0]), fs.readFileSync(first.paths[0]))
})

test('a screen that cannot be read is an error, and the next one still draws', { skip, timeout: 240000 }, async () => {
  await assert.rejects(renderAndroid([{ name: 'bad', screen: 'nonsense' }]), /Android render error/)
  assert.equal((await renderAndroid([{ name: 'good', screen: screen(text('x')) }])).paths.length, 1)
})

test('a host that stays is taken over by the next process, and one that is held is left alone', { skip, timeout: 240000 }, () => {
  const run = (code) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { renderAndroid } from ${JSON.stringify(path.join(here, 'android-views/runner.mjs'))}
      const draw = () => renderAndroid([{ name: 'a', screen: ${JSON.stringify(screen(text('x')))} }])
      ${code}`], { encoding: 'utf8', env: { ...process.env, MATCH_ANDROID_STAY: '1' } })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim().split('\n')
  }
  const one = 'const r = await draw(); console.log(r.paths[0]); process.exit(0)'
  const [first] = run(one), [second] = run(one)
  assert.equal(path.dirname(first), path.dirname(second))
  assert.match(first, /stay-[0-9a-f]{16}/)
  const held = path.dirname(path.dirname(first)) + '.held'
  fs.mkdirSync(held)
  fs.writeFileSync(path.join(held, 'pid'), String(process.pid))
  try { assert.doesNotMatch(run(one)[0], /stay-/) } finally { fs.rmSync(held, { recursive: true }) }
  process.kill(Number(fs.readFileSync(path.join(path.dirname(path.dirname(first)), 'pid'), 'utf8')))
})
