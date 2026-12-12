import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRegistration } from './registration.mjs'
import { scaffoldBatch } from './scaffold.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('source registration is checked before the first build and detects stale bundles', () => {
  const schema = { screens: [] }
  const options = {schema, sources: ['trip', 'native_core', 'fixture'], native: ['native_core'], fixtures: ['fixture']}
  assert.deepEqual(checkRegistration(options), ['trip: missing from the native screen registry'])
  schema.screens.push({ id: 'trip', prefix: 'trip' })
  for (const name of ['Facts', 'Taps', 'Commands']) schema['trip' + name] = []
  assert.deepEqual(checkRegistration(options), ['trip: missing schema section tripSlots'])
  schema.tripSlots = []
  assert.deepEqual(checkRegistration(options), [])
  assert.match(checkRegistration({...options, bundles:['gone']}).join(' '), /stale bundle/)
})

test('scaffolding registers new screens in order and preserves existing contracts', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-new-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const schemaPath = path.join(root, 'schema.json')
  fs.writeFileSync(schemaPath, JSON.stringify({screens:[], version:1}))
  scaffoldBatch(root, ['walk_end', 'overview'], { schemaPath })
  const text = fs.readFileSync(schemaPath, 'utf8')
  const schema = JSON.parse(text)
  assert.deepEqual(schema.screens.map(s => s.id), ['overview', 'walk_end'])
  assert.deepEqual(checkRegistration({schema, sources:['overview', 'walk_end']}), [])
  scaffoldBatch(root, ['walk_end'], { schemaPath })
  assert.equal(fs.readFileSync(schemaPath, 'utf8'), text)
  assert.equal(fs.existsSync(path.join(root, 'rust')), false)
})
