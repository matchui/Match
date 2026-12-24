import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { breakAll, problems, sync, verdict } from './break.mjs'

/** A repository with a function and a check that tests it, or only pretends to. */
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-break-'))
  fs.writeFileSync(path.join(root, 'sum.mjs'), 'export const sum = (a, b) => a + b\n')
  fs.writeFileSync(path.join(root, 'good.mjs'), "import { sum } from './sum.mjs'\nif (sum(1, 2) !== 3) process.exit(1)\n")
  fs.writeFileSync(path.join(root, 'blind.mjs'), "import { sum } from './sum.mjs'\nsum(1, 2)\n")
  execFileSync('git', ['init', '-q'], { cwd: root })
  return root
}
const minus = (caught, to = 'a - b') => ({ name: `${caught} ${to}`, file: 'sum.mjs', from: 'a + b', to, caught })
const check = (file) => ({ run: [process.execPath, file] })

test('a check that notices passes, one that does not is named, and the files stay as they were', async () => {
  const root = repo(), cache = path.join(root, '..', path.basename(root) + '-cache')
  const list = { copy: ['.'], checks: { good: check('good.mjs'), blind: check('blind.mjs') }, breaks: [minus('good'), minus('blind'), minus('good', 'a +* b')] }
  const results = await breakAll({ root, cache, list })
  const issue = (name) => results.find((r) => r.name === name).issue
  assert.equal(issue('good a - b'), null)
  assert.match(issue('blind a - b'), /NOT NOTICED/)
  assert.match(issue('good a +* b'), /does not compile/)
  assert.match(fs.readFileSync(path.join(root, 'sum.mjs'), 'utf8'), /a \+ b/)
  assert.match(fs.readFileSync(path.join(cache, 'good/sum.mjs'), 'utf8'), /a \+ b/)
})

test('a check that fails on good code is a problem, not a success', async () => {
  const root = repo()
  fs.writeFileSync(path.join(root, 'bad.mjs'), 'process.exit(1)\n')
  const [r] = await breakAll({ root, cache: root + '-cache', list: { copy: ['.'], checks: { bad: check('bad.mjs') }, breaks: [minus('bad')] } })
  assert.match(r.issue, /before anything is broken/)
})

test('the copy follows the repository: changed, new and deleted files', () => {
  const root = repo(), dir = root + '-copy'
  sync(root, dir, ['.'])
  fs.writeFileSync(path.join(root, 'new.mjs'), '1')
  fs.rmSync(path.join(root, 'blind.mjs'))
  const kept = fs.statSync(path.join(dir, 'good.mjs')).mtimeMs
  sync(root, dir, ['.'])
  assert.ok(fs.existsSync(path.join(dir, 'new.mjs')) && !fs.existsSync(path.join(dir, 'blind.mjs')))
  assert.equal(fs.statSync(path.join(dir, 'good.mjs')).mtimeMs, kept, 'an unchanged file is not written again')
})

test('a linked folder is linked once, and never emptied', () => {
  const root = repo(), dir = root + '-copy'
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'match-break-modules-'))
  fs.writeFileSync(path.join(modules, 'kept'), '')
  fs.symlinkSync(modules, path.join(root, 'modules')) // not ignored: git lists the link as a file
  for (let i = 0; i < 2; i++) { sync(root, dir, ['.']); sync(root, dir, ['.'], ['modules']) }
  assert.ok(fs.existsSync(path.join(dir, 'modules/kept')) && fs.existsSync(path.join(modules, 'kept')))
})

test('a break that is out of date, does nothing or names no check is reported', () => {
  const read = (f) => (f === 'a' ? 'one two two' : null)
  const b = (o) => ({ name: 'x', file: 'a', from: 'one', to: '1', caught: 'c', ...o })
  const wrong = (o) => problems({ checks: { c: {} }, breaks: [b({}), b(o)] }, read)
  assert.deepEqual(wrong({ from: 'one two' }), [])
  assert.match(wrong({ from: 'three' })[0], /no longer/)
  assert.match(wrong({ from: 'two' })[0], /2 times/)
  assert.match(wrong({ to: 'one' })[0], /changes nothing/)
  assert.match(wrong({ caught: 'd' })[0], /no check d/)
  assert.match(wrong({ file: 'b' })[0], /no file b/)
  assert.match(problems({ checks: { c: {} }, breaks: [] }, read)[0], /nothing it must catch/)
  assert.equal(verdict({ status: 101, output: 'assertion failed' }), null)
})
