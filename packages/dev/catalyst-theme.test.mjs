import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileSvg } from '../jsx/svg.mjs'
import { themeOf } from './ios-catalyst/theme.mjs'

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), 'web')

test('the look the native renderer gets is the web renderer\'s: colours, type, icons and the app\'s own drawings', () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'match-look-'))
  const set = path.join(app, 'App/Assets.xcassets/PhotoIcon.imageset')
  fs.mkdirSync(set, { recursive: true })
  fs.writeFileSync(path.join(set, 'photo.svg'), '<svg viewBox="0 0 24 24"><path d="M2 2L22 2L22 22Z"/></svg>')
  const look = themeOf(web, { iconGlyphs: [{ name: 'bolt', sf: 'bolt.fill' }, { name: 'image', sf: 'asset:PhotoIcon' }, { name: 'gone', sf: 'asset:Gone' }] }, app, compileSvg)
  assert.match(look.light.bg, /^#[0-9A-Fa-f]{6}$/)
  assert.notEqual(look.light.bg, look.dark.bg)
  for (const style of ['title', 'body', 'caption', 'button', 'eyebrow']) assert.ok(look.text[style].size > 8, style)
  assert.equal(look.text.eyebrow.caps, true)
  assert.equal(look.icons.bolt, 'bolt.fill')
  assert.deepEqual(Object.keys(look.art), ['PhotoIcon'])
})
