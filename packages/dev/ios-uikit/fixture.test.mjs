import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { harnessCase } from './fixture.mjs'

test('UIKit replays Canvas actions, events and timers even without strictTaps', () => {
  const fixture = harnessCase({
    name: 'replay', taps: ['summary', ['set', 2], {a: 'rep', x: 5}],
    events: [{ type: 'seek' }], clock: 140, expectText: ['Rep 6'], expectSheet: null,
  }, 'uikit')
  assert.deepEqual(fixture.taps, [['summary', ''], ['set', '2'], ['rep', '5']])
  assert.deepEqual(fixture.events, ['{"type":"seek"}'])
  assert.equal(fixture.clock, 140)
  assert.deepEqual(fixture.expect, ['Rep 6'])
  assert.equal(fixture.expectNoSheet, true)
})

test('explicit native routes replace Canvas actions and SwiftUI remains facts-only', () => {
  const c = {name:'guide', taps:['open'], nativeTaps:[['native', 'id']], expectSheet:'guide'}
  assert.deepEqual(harnessCase(c, 'uikit').taps, [['native', 'id']])
  assert.deepEqual(harnessCase(c, 'swiftui').taps, [])
  assert.equal(harnessCase(c, 'uikit').expectNoSheet, false)
  assert.equal(harnessCase({name:'live'}, 'uikit').clock, undefined)
  assert.throws(() => harnessCase({name:'bad', taps:[{}]}, 'uikit'), /bad: empty fixture tap #1/)
})

// MATCH_TEST_CATALYST=1 node --test packages/dev/ios-uikit/fixture.test.mjs
test('native reports reject a dropped tap, wrong page and unexpected cover', {
  skip: process.env.MATCH_TEST_CATALYST !== '1',
}, t => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'match-nav-test-'))
  t.after(() => fs.rmSync(project, { recursive: true, force: true }))
  const app = 'navtest'
  const resources = path.join(project, 'apps', app, 'ios', 'Resources')
  fs.mkdirSync(resources, { recursive: true })
  fs.mkdirSync(path.join(project, 'fixtures'))
  fs.writeFileSync(path.join(resources, app + '.js'), `
    globalThis.__matchBundle = {createSession() {
      const screen = {v:1,peek:[],body:[],foot:[]}
      return {
        update(){return true}, setConfig(){return false}, advance(){}, nextTimerMs(){return -1},
        stateJson(){return ''}, commandsJson(){return '[]'}, screenJson(){return JSON.stringify(screen)},
        tap(action) {
          if (action === 'open') screen.pg = [{id:'guide', back:'back', body:[]}]
          else if (action === 'back') screen.pg = []
          else if (action === 'cover') screen.sheet = {id:'camera',body:[],foot:[],cv:true,dd:true,dismiss:'close'}
          else return false
          return true
        },
      }
    }}
  `)
  fs.writeFileSync(path.join(project, 'fixtures', app + '.json'), JSON.stringify({cases:[
    {name:'good', taps:['open'], expectPages:['guide'], expectSheet:null},
    {name:'missing', taps:['bogus']},
    {name:'wrong', taps:['open'], expectPages:['summary']},
    {name:'covered', taps:['cover'], expectSheet:null},
  ]}))
  const run = spawnSync(process.execPath, [
    fileURLToPath(new URL('./run.mjs', import.meta.url)), '--app', app, '--project', project, '--renderer', 'uikit',
  ], {encoding:'utf8'})
  assert.equal(run.status, 1, run.stderr)
  const report = JSON.parse(fs.readFileSync(path.join(project, 'build', 'ios-shots', app, 'uikit', 'report.json')))
  assert.deepEqual(report[0].layoutErrors, [], run.stderr)
  assert.deepEqual(report[0].pages, ['guide'])
  assert.equal(report[0].tapCount, 1)
  assert.equal(report[1].tapCount, 0)
  assert.match(run.stderr, /FAIL missing: Unhandled fixture tap #1: bogus/)
  assert.match(run.stderr, /FAIL wrong: Expected pages .*summary.*rendered .*guide/)
  assert.match(run.stderr, /FAIL covered: Expected sheet <none>, rendered camera/)
})
