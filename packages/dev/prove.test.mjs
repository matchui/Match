import test from 'node:test'
import assert from 'node:assert/strict'
import { catchAlls, judge, kaniFailures, samples } from './prove.mjs'

const schema = {
  screens: [{ id: 'race', prefix: 'race' }],
  raceCommands: [{ name: 'claim', fields: ['event_id', 'note'], optional: ['note'] }],
  messages: {
    enums: [{ name: 'Gps', values: ['off', 'high'] }],
    records: [],
    unions: [{ name: 'Effect', tag: 'e', cases: [{ name: 'gps', fields: [{ wire: 'accuracy', type: 'Gps' }, { wire: 'everyS', type: 'double' }] }] }],
  },
}

test('every command and message is sampled whole, without each field, and with a word nobody knows', () => {
  const list = samples(schema)
  const reports = list.filter((s) => s.reports).map((s) => `${s.at} ${s.reports}`)
  assert.deepEqual(reports, [
    'race claim event_id', 'race from_the_future from_the_future',
    'Effect gps accuracy', 'Effect gps from_the_future', 'Effect gps everyS', 'Effect from_the_future from_the_future',
  ])
  assert.ok(list.some((s) => s.json === '[{"c":"claim","event_id":"v-event_id"}]' && !s.reports), 'an optional field may be left out')
  assert.ok(list.some((s) => s.json.includes('"accuracy":"high"')), 'each word of an enum')
})

test('a reader that reads less than was sent, or says nothing, is caught', () => {
  const list = [
    { at: 'a', json: '{}', reads: ['v-1'] }, { at: 'b', json: '{}', reads: ['v-1'] }, { at: 'c', json: '{}', reports: 'mode' }, { at: 'd', json: '{}', reads: [] },
  ]
  assert.deepEqual(judge(list, [
    { text: 'x(v-1)', problems: [] }, { text: 'x()', problems: [] }, { text: 'x()', problems: [] }, { text: null, problems: ['d has no mode'] },
  ]), ['b: v-1 is missing from what was read: x()', 'c: {} was accepted without a word about mode', 'd: d has no mode'])
  assert.equal(judge(list, []).length, 1)
})

test('a message the app sends must come out of its writer as the core declares it', () => {
  const list = samples({ screens: [], messages: { enums: [], records: [{ name: 'Clip', fields: [{ wire: 'id', type: 'string' }] }], unions: [
    { name: 'Event', tag: 'e', from: 'host', cases: [{ name: 'got', fields: [{ wire: 'clip', type: 'Clip' }, { wire: 'ids', type: '[string]', optional: true }] }] },
  ] } })
  assert.deepEqual(list.map((s) => Boolean(s.writes)), [true, true, false, false], 'whole, without the optional field; not the ones to report')
  const read = (s) => ({ text: s.json, problems: s.reports ? [s.reports] : [] })
  assert.deepEqual(judge(list, list.map((s) => ({ ...read(s), written: JSON.parse(s.json) }))), [])
  const wrong = judge(list, list.map((s) => ({ ...read(s), written: { ...JSON.parse(s.json), clip: undefined } })))
  assert.equal(wrong.length, 2)
  assert.match(wrong[0], /^Event got: .* was written as/)
  assert.equal(judge(list, list.map(read)).length, 2, 'a writer that says nothing is caught too')
})

test('a catch-all is found where it hides a case, and only there', () => {
  const swift = 'switch effect {\ncase .gps: break // default: no\ndefault: break\n}\nswitch other {\ndefault: break\n}\n'
  assert.deepEqual(catchAlls(swift, ['effect']), [{ line: 3 }])
  assert.equal(catchAlls(swift).length, 2)
  const kotlin = 'when (val cue = e.cue) {\n    Cue.A -> Unit\n    is Cue.B -> Unit\n}\nwhen (x) {\n    else -> Unit\n}\n'
  assert.deepEqual(catchAlls(kotlin, ['cue']), [])
  assert.equal(catchAlls(kotlin, ['gone'])[0].missing, 'no switch on gone here; fix contracts.exhaustive')
})

test('a proof that fails is named with its reason', () => {
  const out = 'Thread 1: Failed Checks: assertion failed: a >= b\nThread 1:  File: "core/src/x.rs", line 7, in x::p\nVerification failed for - x::p\nComplete - 1 successfully verified harnesses, 1 failures, 2 total.\n'
  assert.deepEqual(kaniFailures(out), ['not true: x::p\nassertion failed: a >= b  core/src/x.rs:7'])
  assert.deepEqual(kaniFailures('Complete - 2 successfully verified harnesses, 0 failures, 2 total.\n'), [])
})
