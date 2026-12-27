import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { decodePng } from './parity-diff.mjs'

const chart = { t: 'chart', kind: 'line', pts: [79, 171, 125, 171, 79], dom: [0, 180], h: 106, color: '#FF0000' }
const screen = (sa) => ({ v: 1, peek: [], foot: [], body: [{ ...chart, sa }] })

// UIKit's selectable line used the multi-series path, dropping dom and drawing numeric axes.
test('UIKit paints a fixed-domain line identically with and without selection', {
  skip: !process.env.MATCH_TEST_NATIVE?.split(',').includes('ios'),
}, t => {
  // The general-purpose host links the consuming app's vendored Match. Test this checkout instead.
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'match-chart-'))
  t.after(() => fs.rmSync(project, { recursive: true, force: true }))
  const resources = path.join(project, 'apps/chart/ios/Resources')
  fs.mkdirSync(resources, { recursive: true })
  fs.mkdirSync(path.join(project, 'fixtures'))
  fs.writeFileSync(path.join(project, 'fixtures/chart.json'), JSON.stringify({ cases: [
    { name: 'static', facts: screen() }, { name: 'interactive', facts: screen('seek') },
  ] }))
  fs.writeFileSync(path.join(resources, 'chart.js'), `
    globalThis.__matchBundle = { id: 'chart', createSession() {
      let wire
      return {
        update(s) { wire = s; return true }, screenJson() { return wire },
        setConfig() {}, advance() {}, event() {}, nextTimerMs() { return -1 },
        commandsJson() { return '[]' }, stateJson() { return '{}' }, restore() {},
      }
    }}
  `)
  const harness = fileURLToPath(new URL('./ios-uikit/run.mjs', import.meta.url))
  execFileSync(process.execPath, [harness, '--project', project, '--app', 'chart', '--renderer', 'uikit'])
  const [a, b] = ['static', 'interactive'].map(name =>
    decodePng(path.join(project, 'build/ios-shots/chart/uikit', name + '.png')))
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  assert.ok(a.rgba.some((r, i) => i % 4 === 0 && r - a.rgba[i + 1] > 180), 'missing red trace')
  assert.ok(Buffer.from(a.rgba).equals(Buffer.from(b.rgba)), 'selection altered chart geometry')
})

test('Canvas keeps fixed insets and selects nearest points through a screen rebuild', {
  skip: !process.env.MATCH_TEST_BROWSER,
}, async () => {
  const require = createRequire(import.meta.url)
  const { chromium } = require(process.env.MATCH_PLAYWRIGHT || require.resolve('playwright-core', {
    paths: [path.resolve('web'), process.cwd()],
  }))
  const browser = await chromium.launch({ executablePath: process.env.MATCH_DEV_CHROME || process.env.CHROME_PATH })
  try {
    const page = await browser.newPage()
    await page.route('http://chart.test/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' })
      if (!/^\/[\w-]+\.js$/.test(path)) return route.abort()
      return route.fulfill({ path: new URL('./web' + path, import.meta.url).pathname, contentType: 'text/javascript' })
    })
    await page.goto('http://chart.test/')
    const results = await page.evaluate(async screen => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      const events = []
      const draw = () => renderMatchScreen(screen, {
        container, onTap(action, value) { events.push([action, value]); draw() },
      })
      return [320, 430].map(width => {
        container.style.width = width + 'px'
        screen.body[0].ax = width === 320 ? 'none' : undefined
        draw()
        const svg = container.querySelector('.m-chart-line svg')
        const plot = svg.getBoundingClientRect()
        const inset = container.querySelector('.m-chart-line').getBoundingClientRect().right - plot.right
        const fire = (target, type, t) => target.dispatchEvent(new PointerEvent(type, {
          pointerId: 3, isPrimary: true, bubbles: true, clientX: plot.left + t * plot.width,
        }))
        fire(svg, 'pointerdown', 0)
        for (const t of [.49, .5, 1.2]) fire(window, 'pointermove', t)
        fire(window, 'pointerup', 1)
        fire(window, 'pointermove', 0)
        return { inset, width, axes: svg.querySelectorAll('line').length, d: svg.querySelector('path').getAttribute('d'), events: events.splice(0),
          guide: container.querySelector('.m-chart-guide').style.display }
      })
    }, screen('seek'))
    for (const result of results) {
      assert.equal(result.inset, 6)
      assert.equal(result.axes, result.width === 320 ? 0 : 4)
      assert.equal(result.d, 'M0.0,58.3 L75.0,14.3 L150.0,36.3 L225.0,14.3 L300.0,58.3')
      assert.deepEqual(result.events, [['seek', '0'], ['seek', '2'], ['seek', '4']])
      assert.equal(result.guide, 'none')
    }
  } finally { await browser.close() }
})
