import assert from 'node:assert/strict'
import test from 'node:test'
import { androidLargeSp, largeTextMetrics } from './web/typography.js'
import { decodePng } from './parity-diff.mjs'

test('explicit sizes are points on iOS and nonlinear SP on Android', () => {
  assert.deepEqual([8, 12, 13, 15, 17, 19, 24, 27, 30, 100, 110].map(androidLargeSp),
    [16, 24, 25, 27, 29, 32, 36, 37, 38, 100, 110])
  assert.equal(largeTextMetrics('ios', 'title', 13).size, 13)
  assert.equal(largeTextMetrics('android', 'title', 13).size, 25)
  assert.equal(largeTextMetrics('ios', 'title').size, 30)
  assert.equal(largeTextMetrics('ios', 'value').size, 31)
  assert.equal(largeTextMetrics('android', 'title').size, 29)
})

// Run from the host app with MATCH_TEST_NATIVE=ios,android. A wire audit can't
// detect a renderer ignoring va on a wrapping row. Measure the painted glyphs.
test('native wrapping rows align captions next to an icon on each line', { skip: !process.env.MATCH_TEST_NATIVE }, async () => {
  const { render } = await import('./match-dev.mjs')
  const lanes = process.env.MATCH_TEST_NATIVE.split(',')
  const label = color => ({ t: 'text', s: 'caption', v: 'Test', color })
  const pair = (height, a, b) => [
    { t: 'row', va: 'center', w: 146, c: [{ t: 'image', i: 'map-pin', sz: 12, w: 20, h: height }, label(a)] },
    { ...label(b), w: 108 },
  ]
  const screen = { v: 1, lead: null, peek: [], foot: [], body: [{ t: 'row', fit: 'wrap', va: 'center', gap: 12,
    c: [...pair(40, '#FF0000', '#0000FF'), ...pair(56, '#FF0000', '#0000FF')] }] }
  for (const big of [false, true]) {
    const batch = await render([{ name: 'wrap-alignment', screen }], { width: 320, big }, lanes, 180000)
    for (const lane of lanes) {
      assert.ifError(batch[lane].error)
      const { width, height, rgba } = decodePng(batch[lane].files[0])
      const bands = [[], []]
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4
          const delta = rgba[i] - rgba[i + 2]
          if (Math.abs(delta) < 135) continue
          const lines = bands[delta > 0 ? 0 : 1]
          if (!lines.length || lines.at(-1).end < y - 3) lines.push({ start: y })
          lines.at(-1).end = y
        }
      }
      const context = JSON.stringify({ lane, big, bands })
      for (const lines of bands) assert.equal(lines.length, 2, context)
      bands[0].forEach(({ end }, i) => assert.ok(Math.abs(end - bands[1][i].end) <= 1, context))
    }
  }
})

// Browser test from the app checkout. Expected heights in logical pixels were
// sampled from coloured bands in the native MatchUIKit and Views snapshots.
test('fast preview preserves native AX2 line boxes and wrapping', { skip: !process.env.MATCH_TEST_BROWSER }, async () => {
  const { fastRenderBatch } = await import('./fast-render.mjs')
  const styles = 'display title sub body label caption hero value lead detail mono button eyebrow badge'.split(' ')
  const heights = {
    ios: [52, 35, 28, 32, 28, 28, 60, 37, 32, 28, 28, 33, 29, 27],
    android: [46.5, 34, 29, 31.5, 29, 28.5, 48.5, 34, 31.5, 29, 29, 31.5, 26, 23.5],
  }
  const body = ['Ag 123', 'Weekend hikers near Lake Louise 503 km'].flatMap((v, i) =>
    styles.map(s => ({ t: 'text', id: s + i, s, v })))
  const screen = { v: 1, body }
  /** @type {any[]} */
  const items = ['ios', 'android'].map(platform => ({ platform, name: platform, screen, big: true, width: 390 }))
  items.push({ ...items[0], name: 'cockpit', theme: 'cockpit' })
  items.push({ ...items[0], name: 'reset', big: false })
  const result = await fastRenderBatch(items, { screenshots: false })
  for (const { name, audit, issues } of result.results) {
    assert.deepEqual(issues, [])
    const boxes = Object.fromEntries(audit.layout.boxes.map(b => [b.id, b.h]))
    if (name === 'reset') {
      assert.ok(boxes.body0 < 20)
      continue
    }
    styles.forEach((s, i) => {
      const ios = name !== 'android'
      const line = heights[ios ? 'ios' : 'android'][i]
      assert.ok(Math.abs(boxes[s + '0'] - line) <= 0.5, name + ' ' + s)
      // SF is only present on Apple hosts. Check its word breaks there.
      if (ios && process.platform !== 'darwin') return
      const lines = s === 'display' ? 3 : s === 'hero' ? (ios ? 4 : 3) : 2
      assert.ok(Math.abs(boxes[s + '1'] - line * lines) <= 1, name + ' wrapped ' + s)
    })
  }
})
