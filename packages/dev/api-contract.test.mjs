// The server/client schema tools: each rule must catch its own kind of mistake.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSchema, endpointFor, samplesOf, validate } from './api-schema.mjs'
import { compare, parseKotlin, parseSwift, retrofitCalls } from './api-clients.mjs'
import { breaksSince, snapshot } from './api-shipped.mjs'
import { recordApi } from './api-recorder.mjs'
import { checkApi } from './api-contract.mjs'
import { findJava, kotlinTools, run } from './toolchains.mjs'

const raw = () => ({
  allow: { 'swift Level': 'an example of a closed list' },
  types: {
    Level: { words: ['easy', 'hard'] },
    Point: { fields: { lat: 'number', lon: 'number', 'ele?': 'number|null' } },
    Hike: { fields: { id: 'string', name: 'string', note: 'string|null', level: 'Level', count: 'integer', at: 'long', track: '[Point]', 'names?': '{string}' } },
    HikeReply: { fields: { hike: 'Hike' } },
    HikeNew: { fields: { name: 'string', 'note?': 'string|null', 'level?': 'Level' } },
    Problem: { fields: { error: 'string' } },
  },
  error: 'Problem',
  endpoints: {
    'GET /api/hikes/:id': { response: 'HikeReply', swift: { reads: 'HikeEnvelope' }, kotlin: { reads: 'HikeEnvelope' } },
    'POST /api/hikes': { response: 'HikeReply', request: 'HikeNew', swift: { reads: 'HikeEnvelope', sends: 'NewHike' } },
    'GET /api/hikes/mine': { uncovered: 'an example' },
  },
})
const hike = () => ({ id: 'h', name: 'Loop', note: null, level: 'easy', count: 2, at: 1_800_000_000_000, track: [{ lat: 1, lon: 2 }] })

const swift = `
struct HikeEnvelope: Decodable { let hike: Hike }
struct Hike: Codable, Identifiable {
    let id: String // "why": { not a brace
    var name: String
    var note: String?
    var level: Level
    let count: Int, at: Int
    let track: [Point]
    var names: [String: String]?
    var title: String { name + "{" }
    static let none = 1
    enum Level: String, Codable { case easy, hard }
}
struct Point: Codable { let lat, lon: Double
    var ele: Double? }
struct NewHike: Encodable { let name: String; var note: String?; var level: Hike.Level? }
`
const kotlin = `
package app.data
@Serializable
data class HikeEnvelope(val hike: Hike)
@Serializable data class Hike(
    val id: String, // , val trap: Int
    val name: String = "",
    val note: String? = null,
    val level: String = "easy",
    val count: Int = 0,
    @SerialName("at") val atMs: Long = 0,
    val track: List<Point> = emptyList(),
    val names: Map<String, String> = emptyMap(),
) { val short get() = name.take(3) }
@Serializable data class Point(val lat: Double, val lon: Double, val ele: Double? = null)
`
function against(client, change = (r) => r, e = 'GET /api/hikes/:id', side = 'reads') {
  const s = buildSchema(change(raw()))
  const end = s.endpoints.find((x) => x.key === e), out = []
  compare(s, client, side === 'reads' ? end.response : end.request, side === 'reads' ? 'HikeEnvelope' : 'NewHike', { reads: side === 'reads', report: (k, t) => out.push(`${k} ${t}`) })
  return out
}
const field = (type, was, key, value) => (r) => { const f = r.types[type].fields; delete f[was]; if (key) f[key] = value; return r }

test('an answer is checked field by field', () => {
  const s = buildSchema(raw()), e = endpointFor(s, 'GET', '/api/hikes/7?full=1')
  const wrong = (change) => { const v = { hike: hike() }; change(v.hike); return validate(s, e.response, v).join('\n') }
  assert.equal(wrong(() => {}), '')
  assert.match(wrong((h) => { delete h.name }), /Hike\.name is missing/)
  assert.match(wrong((h) => { h.name = null }), /Hike\.name is null/)
  assert.match(wrong((h) => { h.count = 1.5 }), /Hike\.count is 1\.5, not integer/)
  assert.match(wrong((h) => { h.count = 1e12 }), /not integer/)
  assert.match(wrong((h) => { h.level = 'odd' }), /not one of Level/)
  assert.match(wrong((h) => { h.track[0].lat = '1' }), /Point\.lat is "1", not number/)
  assert.match(wrong((h) => { h.extra = 1 }), /Hike\.extra is sent but not declared/)
  assert.equal(endpointFor(s, 'GET', '/api/hikes/mine').uncovered, 'an example')
  assert.throws(() => buildSchema({ types: { A: { fields: { b: 'Nope' } } } }), /Nope is not declared/)
})

test('swift: what it needs is always sent', () => {
  const c = parseSwift([swift])
  assert.deepEqual(against(c), [])
  assert.match(against(c, field('Hike', 'name', 'name?', 'string')).join(), /Hike\.name must be there, but the server may leave it out/)
  assert.match(against(c, field('Hike', 'name', 'name', 'string|null')).join(), /Hike\.name does not take null/)
  assert.match(against(c, field('Hike', 'name')).join(), /Hike\.name must be there, but Hike has no name/)
  assert.match(against(c, field('Hike', 'note')).join(), /Hike\.note is read, but Hike has no note/)
  assert.match(against(c, field('Hike', 'count', 'count', 'number')).join(), /Hike\.count reads long, the server sends number/)
  assert.match(against(c, field('Hike', 'track', 'track', '[Point|null]')).join(), /does not take null/)
  assert.match(against(c, (r) => { r.types.Level.words.push('epic'); return r }).join(), /does not know the word epic/)
  // A record read as a map: every field is one of its values.
  const record = (type) => (r) => { r.types.Names = { fields: { en: 'string', th: type }, others: 'string' }; return field('Hike', 'names?', 'names?', 'Names')(r) }
  assert.deepEqual(against(c, record('string')), [])
  assert.match(against(c, record('integer')).join(), /Hike\.names\{\} reads string, the server sends integer/)
  // A default does not make a Swift property optional; its own reader does.
  const own = swift.replace('var name: String\n', 'var name: String = ""\n')
  assert.match(against(parseSwift([own]), field('Hike', 'name', 'name?', 'string')).join(), /must be there/)
  const reader = 'struct HikeEnvelope: Decodable { let hike: H }\nstruct H: Decodable { var name: String\n init(from d: Decoder) throws { let c = try d.container(keyedBy: K.self)\n name = try c.decodeIfPresent(String.self, forKey: .name) ?? "" } }'
  assert.deepEqual(against(parseSwift([reader]), field('Hike', 'name', 'name?', 'string|null')), [])
})

test('swift: what it sends is what the server takes', () => {
  const c = parseSwift([swift]), post = 'POST /api/hikes'
  assert.deepEqual(against(c, undefined, post, 'sends'), [])
  assert.match(against(c, field('HikeNew', 'note?', 'note', 'string'), post, 'sends').join(), /NewHike\.note may be left out, but the server needs it/)
  assert.match(against(c, field('HikeNew', 'x', 'x', 'string'), post, 'sends').join(), /NewHike\.x is not sent, but the server needs it/)
  assert.match(against(c, field('HikeNew', 'note?'), post, 'sends').join(), /NewHike\.note is sent, but the server does not read note/)
  assert.match(against(c, (r) => { r.types.Level.words = ['easy']; return r }, post, 'sends').join(), /sends hard, which the server does not take/)
})

test('kotlin: defaults cover null only when the app says so', () => {
  const c = parseKotlin([kotlin], { coerceNulls: true })
  assert.deepEqual(against(c), [])
  assert.deepEqual(against(c, field('Hike', 'name', 'name?', 'string|null')), [])
  assert.match(against(parseKotlin([kotlin]), field('Hike', 'name', 'name', 'string|null')).join(), /Hike\.name does not take null/)
  assert.match(against(c, field('Hike', 'id', 'id?', 'string')).join(), /Hike\.id must be there/)
  assert.match(against(c, field('Hike', 'count', 'count', 'long')).join(), /Hike\.count reads integer, the server sends long/)
  assert.deepEqual(retrofitCalls('@PATCH("api/hikes/{id}")\n suspend fun save(@Path("id") id: String, @Body body: HikePatch): HikeEnvelope'),
    [{ method: 'PATCH', route: '/api/hikes/:id', reads: 'HikeEnvelope', sends: 'HikePatch' }])
})

test('a change shipped apps cannot read is a break', () => {
  const readers = { fields: new Map([['Hike.name', { needs: ['ios'] }]]), strict: new Map([['Level', new Set(['ios'])]]) }
  const shipped = JSON.parse(JSON.stringify(snapshot(buildSchema(raw()), readers, { ios: '1.2' })))
  const since = (change) => breaksSince(shipped, buildSchema(change(raw()))).map((b) => b.text).join('\n')
  assert.equal(since((r) => r), '')
  assert.equal(since(field('Hike', 'x', 'x', 'string')), '')
  assert.match(since(field('Hike', 'name')), /Hike\.name is gone from the answer; ios 1\.2 cannot read the answer without it/)
  assert.match(since(field('Hike', 'name', 'name?', 'string')), /Hike\.name may now be missing/)
  assert.match(since(field('Hike', 'name', 'name', 'string|null')), /Hike\.name may now be null/)
  assert.match(since(field('Hike', 'count', 'count', 'string')), /Hike\.count was integer, is now string/)
  assert.match(since((r) => { r.types.Level.words.push('epic'); return r }), /may now be epic, which ios cannot read/)
  assert.match(since(field('HikeNew', 'x', 'x', 'string')), /HikeNew\.x is new and needed by the server/)
  assert.match(since(field('HikeNew', 'note?')), /HikeNew\.note is no longer read by the server/)
  assert.match(since((r) => { delete r.endpoints['POST /api/hikes']; return r }), /POST \/api\/hikes is gone/)
})

test('the recorder sees what an Express app answers', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'api-')), 's.json')
  fs.writeFileSync(file, JSON.stringify(raw()))
  const express = { response: { send(body) { return body } } }
  const before = process.exitCode, r = recordApi({ express, files: [file], report() {} })
  const answer = (url, status, body) => express.response.send.call({ get: () => 'application/json', locals: {}, req: { method: 'GET', originalUrl: url }, statusCode: status }, JSON.stringify(body))
  answer('/api/hikes/1', 200, { hike: hike() })
  answer('/api/other', 200, { x: 1 })
  assert.equal(r.problems.size, 0)
  answer('/api/hikes/1', 404, { oops: 1 })
  assert.match([...r.problems.keys()].join(), /GET \/api\/hikes\/:id \(404\): Problem\.error is missing/)
  r.problems.clear(); process.exitCode = before
})

test('the whole check, with the real compilers when they are here', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-'))
  const put = (f, text) => fs.writeFileSync(path.join(root, f), text)
  put('schema.json', JSON.stringify(raw())); put('Api.swift', swift)
  put('Api.kt', kotlin.replace('package app.data', 'package app.data\nimport kotlinx.serialization.*'))
  const config = { schema: ['schema.json'], shipped: 'shipped.json', swift: { files: ['Api.swift'], compile: ['Api.swift'] }, kotlin: { files: ['Api.kt'], compile: ['Api.kt'], coerceNulls: true } }
  assert.match((await checkApi({ root, config, fast: true })).issues.join(), /shipped\.json is missing/)
  assert.deepEqual((await checkApi({ root, config, shipped: 'ios 1.2, android 3' })).issues, [])
  // A closed list of words needs a reason, and a reason nobody needs has to go.
  const closed = /** @type {any} */ (raw()); closed.allow = { 'swift Nothing': 'an old reason' }
  put('schema.json', JSON.stringify(closed))
  const lines = (await checkApi({ root, config, fast: true })).issues.join('\n')
  assert.match(lines, /swift Level is read as a closed list/)
  assert.match(lines, /swift Nothing is not needed any more/)
  put('schema.json', JSON.stringify(raw()))
  const good = await checkApi({ root, config })
  assert.deepEqual(good.issues, [])
  const has = { swift: (await run('swiftc', ['--version'])).status === 0, kotlin: !!(findJava() && kotlinTools()) }
  t.diagnostic(`${good.note} (${JSON.stringify(has)})`)
  // Samples must reach the real types: a word one of them cannot read is refused by the compiled reader.
  if (has.swift) {
    const r = raw(); r.types.Level.words.push('epic'); r.allow['swift Hike.level'] = 'to let the compiled reader find it'
    r.breaks = { 'Hike.level': 'the same' }
    put('schema.json', JSON.stringify(r))
    assert.match((await checkApi({ root, config })).issues.join('\n'), /swift: HikeEnvelope .* cannot be read when Level is "epic"/)
  }
})
