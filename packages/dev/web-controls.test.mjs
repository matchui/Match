import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import path from 'node:path'

test('Canvas renders iOS controls with the screen tint, local overrides and system fallback', {
  skip: !process.env.MATCH_TEST_BROWSER,
}, async () => {
  const require = createRequire(import.meta.url)
  const { chromium } = require(process.env.MATCH_PLAYWRIGHT || require.resolve('playwright-core', {
    paths: [path.resolve('web'), process.cwd()],
  }))
  const browser = await chromium.launch({ executablePath: process.env.MATCH_DEV_CHROME || process.env.CHROME_PATH })
  try {
    const page = await browser.newPage()
    await page.route('http://controls.test/**', route => {
      const file = new URL(route.request().url()).pathname
      if (file === '/') return route.fulfill({ contentType: 'text/html', body: `
        <link rel="stylesheet" href="/theme.css">
        <div class="match-root" data-platform="ios" style="width:390px"><div id="app"></div></div>` })
      if (!/^\/[\w-]+\.(js|css)$/.test(file)) return route.abort()
      return route.fulfill({ path: new URL('./web' + file, import.meta.url).pathname,
        contentType: file.endsWith('.js') ? 'text/javascript' : 'text/css' })
    })
    await page.goto('http://controls.test/')
    const layouts = await page.evaluate(async () => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      const block = {t:'stack', w:20, h:20, bg:'#fff'}
      return [false,true].map(bleed => {
        renderMatchScreen({
          sheet: {id:'sample', bleed, body:[block,block], foot:[block]},
          body: [{t:'stack', h:120, c:[block]}, {t:'stack', h:120, align:'bottom-end', c:[block]}],
        }, {container, platform:'ios'})
        const sheet = container.querySelector('.m-sheet')
        const items = sheet.querySelectorAll('.m-sheet-body > *, .m-sheet-foot > *')
        const inset = items[0].getBoundingClientRect().left - sheet.getBoundingClientRect().left
        const offsets = [...container.querySelectorAll('[data-match-h="120"]')].map(stack =>
          stack.firstElementChild.getBoundingClientRect().top - stack.getBoundingClientRect().top)
        return {inset, offsets, gap:items[1].getBoundingClientRect().top - items[0].getBoundingClientRect().bottom}
      })
    })
    assert.deepEqual(layouts, [{ inset:18, offsets:[50,100], gap:16 }, { inset:0, offsets:[50,100], gap:16 }])
    const hitCounts = await page.evaluate(async () => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      const counts = []
      for (const y of [72, 10]) {
        const label = {t:'text',v:'Label',s:'body'}
        const placed = {t:'canvas',w:150,h:100,cv:'1|v0 0 150 100;@|b5 10 0 0 0 0;@|b5 '+y+' 0 0 0 0',c:[label,label]}
        const {warningsPromise} = renderMatchScreen({body:[placed]}, {container,platform:'ios'})
        counts.push((await warningsPromise).filter(w=>w.kind==='layout-overlap').length)
      }
      return counts
    })
    assert.deepEqual(hitCounts,[0,1])
    const detents = await page.evaluate(async () => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      const phone = container.parentElement
      phone.classList.add('mc-phone-screen')
      phone.style.cssText = 'position:relative;flex:none;width:390px;height:844px;min-height:844px'
      const results = []
      for (const dt of [undefined,['large'],[0.35],['medium','large']]) {
        let taps = 0
        const sheet = {id:'sample',dt,dd:dt==null,dismiss:'dismiss',body:[]}
        renderMatchScreen({sheet,body:[]},{container,platform:'ios',onTap:()=>taps++})
        phone.querySelector('.m-sheet-scrim').click()
        results.push([phone.querySelector('.m-sheet').offsetHeight,taps])
      }
      phone.querySelector('.m-sheet-scrim').remove()
      phone.classList.remove('mc-phone-screen')
      return results
    })
    assert.deepEqual(detents,[[410,0],[786,1],[297,1],[410,1]])
    const steppers = await page.evaluate(async () => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      return [1,12,24].map(v => {
        const events = []
        renderMatchScreen({ body: [{ t:'input', kind:'stepper', min:1, max:24, v:String(v), a:'copies' }] },
          { container, onTap: (id,value) => events.push([id,value]) })
        const group = container.querySelector('.m-ios-stepper')
        for (const button of group.querySelectorAll('button')) button.click()
        return [group.offsetWidth, group.offsetHeight, events]
      })
    })
    assert.deepEqual(steppers, [
      [94,32,[['copies','2']]],
      [94,32,[['copies','11'],['copies','13']]],
      [94,32,[['copies','23']]],
    ])
    const results = await page.evaluate(async () => {
      const { renderMatchScreen } = await import('/renderer.js')
      const container = document.querySelector('#app')
      const toggle = { t: 'toggle', label: { v: 'Voice' }, on: true, a: 'voice' }
      const slider = { t: 'input', kind: 'slider', min: -10, max: 10, step: 0.5, v: '-5', a: 'seek' }
      return [['dark','#CEFF50'], ['dark'], ['light']].map(([theme, tint]) => {
        const events = []
        container.parentNode.dataset.theme = theme
        renderMatchScreen({ tint, body: [toggle, { ...toggle, tnt: '#FF0000', off: true }, slider,
          { ...slider, tone: 'green' }, { ...slider, min: 1, max: 1, off: true }],
          tabs: [{ x: 'one', label: { v: 'One' } }, { x: 'two', label: { v: 'Two' } }],
        }, { container, inlineFoot: true, onTap: (...args) => events.push(args) })
        const [a, b] = container.querySelectorAll('[role="switch"]')
        const [range, toned, fixed] = container.querySelectorAll('input[type="range"]')
        const tab = container.querySelector('.m-native-tabs [aria-pressed="true"]')
        const label = getComputedStyle(container.querySelector('.m-switch-label'))
        const position = input => input.style.getPropertyValue('--m-progress')
        const before = position(range)
        range.value = '5'
        range.dispatchEvent(new Event('input'))
        range.dispatchEvent(new Event('change'))
        b.click()
        a.click()
        return {
          tints: [getComputedStyle(a).backgroundColor, getComputedStyle(range).accentColor, getComputedStyle(tab).color],
          overrides: [getComputedStyle(b).backgroundColor, getComputedStyle(toned).accentColor],
          sizes: [a.offsetWidth, a.offsetHeight, range.offsetHeight], events,
          label: [label.fontSize, label.fontWeight],
          selection: getComputedStyle(tab).backgroundColor,
          positions: [before, position(range), position(fixed)],
        }
      })
    })
    const expected = ['rgb(206, 255, 80)', 'rgb(10, 132, 255)', 'rgb(0, 122, 255)']
    for (const [index, result] of results.entries()) {
      assert.deepEqual(result.tints, Array(3).fill(expected[index]))
      assert.deepEqual(result.overrides, ['rgb(255, 0, 0)', 'rgb(51, 199, 89)'])
      assert.deepEqual(result.sizes, [63, 28, 30])
      assert.deepEqual(result.label, ['17px', '400'])
      assert.equal(result.selection === 'rgba(0, 0, 0, 0.75)', index < 2)
      assert.deepEqual(result.positions, ['25%', '75%', '0%'])
      assert.deepEqual(result.events, [['seek', '5'], ['voice', '']])
    }
  } finally { await browser.close() }
})
