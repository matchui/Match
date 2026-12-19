// The render service's bundle runner (needs cargo; skipped without it) and its own guards.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { evalBundle } from './bundle-eval.mjs'
import { startRenderService } from './render-service.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const skip = spawnSync('cargo', ['--version']).status === 0 ? false : 'no cargo'
const bundle = (session) => `globalThis.__matchBundle={id:"t",createSession:function(){var n=0,cfg={};return {update:function(f){return true},setConfig:function(k,v){cfg[k]=v;return k!=="no"},commandsJson:function(){return "[]"},tap:function(a){if(a!=="inc")return false;n++;return true},screenJson:function(p){return JSON.stringify({v:1,n:n,part:p,env:JSON.parse(cfg.env||"{}"),body:[]})}${session}}}}`

test('fixtures replay as written: [action, arg] taps, parts, refusals', { skip }, async () => {
  const out = await evalBundle(bundle(''), [
    { name: 'plain', facts: {} },
    { name: 'tapped twice', taps: [['inc', ''], ['inc', '']] },
    { name: 'sheet', part: 'sheet', taps: ['inc', ['nope', '', 'refused']] },
  ], { dark: true, big: true, width: 320 })
  assert.deepEqual(out.map((c) => [c.name, c.screen.n, c.screen.part]), [['plain', 0, ''], ['tapped twice', 2, ''], ['sheet', 1, 'sheet']])
  assert.equal(out[0].screen.env.scheme, 'dark')
  assert.equal(out[0].screen.env.dynamicType, 'accessibility2')
})

test('a case that does not replay is an error, not a picture of another state', { skip }, async () => {
  await assert.rejects(evalBundle(bundle(''), [{ name: 'a', taps: [['gone', '']] }]), /a: tap gone\/ was not handled/)
  await assert.rejects(evalBundle(bundle(''), [{ name: 'a', config: { no: 1 } }]), /a: config no/)
})

test('state picked from the first facts is kept, not what the engine drew while booting', { skip }, async () => {
  const code = 'globalThis.__matchBundle={id:"t",createSession:function(){var f=null,first=null;return {update:function(j){f=JSON.parse(j);return true},setConfig:function(){return true},commandsJson:function(){return "[]"},tap:function(){return false},screenJson:function(){if(first===null)first=!!(f&&f.open);return JSON.stringify({v:1,open:first,body:[]})}}}}'
  assert.equal((await evalBundle(code, [{ name: 'a', facts: { open: true } }]))[0].screen.open, true)
})

test('a bundle has no way to this process, and cannot run forever', { skip }, async () => {
  const reach = ',x:(function(){globalThis.saw=[typeof process,typeof require,typeof fetch,typeof console==="object"?typeof console.log.constructor("return typeof process")():"none"].join()})()'
  const [made] = await evalBundle(bundle(reach).replace('n:n,', 'n:n,saw:globalThis.saw,'), [{ name: 'a' }])
  assert.match(made.screen.saw, /^undefined,undefined,undefined,(undefined|none)$/)
  await assert.rejects(evalBundle('for(;;){}', [{ name: 'a' }]), /start/)
})

test('listening beyond this machine needs a token', () => {
  assert.throws(() => startRenderService({ host: '0.0.0.0', token: '', warmup: false }), /needs a token/)
})

test('the dev scripts run through a symlinked match/', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-link-'))
  fs.symlinkSync(path.resolve(here, '../..'), path.join(dir, 'match'))
  fs.mkdirSync(path.join(dir, 'screens'))
  fs.writeFileSync(path.join(dir, 'match.config.json'), JSON.stringify({ name: 'link-test', screens: 'screens' }))
  const r = spawnSync(process.execPath, ['match/packages/dev/match-dev.mjs'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /usage/)
})
