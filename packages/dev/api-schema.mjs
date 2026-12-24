// The declared shapes of a server's JSON: reading the declaration, checking a value against it,
// and making samples of it. Plain JSON files, one or several, merged:
//
//   { "types": {
//       "Hike": { "fields": { "id": "string", "note": "string|null", "photos?": "[Photo]",
//                             "km": { "type": "number", "note": "why it is so" } } },
//       "HikeDetail": { "extends": "Hike", "fields": { "track": "[Point]" } },
//       "HikePatch": { "extends": "Hike", "partial": true, "fields": {} },   every inherited field optional
//       "Votes": { "fields": { "easy": "integer" }, "others": "integer" },   a field added later is one of these
//       "Level": { "words": ["easy", "hard"] } },
//     "error": "ErrorReply",                      what a covered endpoint answers with a status of 400 or more
//     "endpoints": {
//       "GET /api/hikes/:id": { "response": "HikeReply", "request": "...",
//                               "swift": { "reads": "HikeEnvelope", "sends": "..." }, "kotlin": {...}, "typescript": {...} },
//       "GET /api/hikes/odd": { "uncovered": "why it is not checked" } },
//     "allow":  { "swift HikeEnvelope.x": "why the difference is right" },
//     "breaks": { "Hike.note": "why apps already shipped survive this change" } }
//
// A type is string, boolean, number, integer (fits 32 bits), long, any, the name of a type,
// [T] a list or {T} a map with string keys; `|null` after it when the value may be null. A `?`
// after a field's name: the field may be absent.
import fs from 'node:fs'

export const SCALARS = new Set(['string', 'boolean', 'number', 'integer', 'long', 'any'])

export function parseType(text) {
  let s = String(text).replace(/\s+/g, '')
  const nullable = s.endsWith('|null')
  if (nullable) s = s.slice(0, -5)
  const box = /^\[(.+)\]$/.exec(s) ?? /^\{(.+)\}$/.exec(s)
  if (box) return { kind: s[0] === '[' ? 'list' : 'map', of: parseType(box[1]), nullable }
  if (!/^\w+$/.test(s)) throw new Error(`not a type: ${text}`)
  return SCALARS.has(s) ? { kind: s, nullable } : { kind: 'ref', name: s, nullable }
}

export function showType(t) {
  const s = t.kind === 'list' ? `[${showType(t.of)}]` : t.kind === 'map' ? `{${showType(t.of)}}` : t.kind === 'ref' ? t.name : t.kind
  return t.nullable ? `${s}|null` : s
}

/** Merges the raw declarations and resolves them; throws on a name that is not declared. */
export function buildSchema(...raws) {
  const raw = { types: {}, endpoints: {}, allow: {}, breaks: {} }
  for (const r of raws) {
    for (const part of ['types', 'endpoints', 'allow', 'breaks']) {
      for (const [k, v] of Object.entries(r[part] ?? {})) {
        if (k in raw[part]) throw new Error(`${part}: ${k} is declared twice`)
        raw[part][k] = v
      }
    }
    if (r.error) raw.error = r.error
  }
  const types = new Map()
  const resolve = (name, above = []) => {
    if (types.has(name)) return types.get(name)
    const t = raw.types[name]
    if (!t) throw new Error(`the type ${name} is not declared${above.length ? ` (${above.at(-1)})` : ''}`)
    if (above.includes(name)) throw new Error(`${name} extends itself`)
    if (t.words) { const w = { name, words: t.words }; types.set(name, w); return w }
    const fields = new Map()
    if (t.extends) for (const [k, f] of resolve(t.extends, [...above, name]).fields) fields.set(k, t.partial ? { ...f, optional: true } : f)
    for (const [key, v] of Object.entries(t.fields ?? {})) {
      const k = key.replace(/\?$/, '')
      fields.set(k, { type: parseType(typeof v === 'string' ? v : v.type), optional: key.endsWith('?') })
    }
    const r = { name, fields, others: t.others && parseType(t.others) }
    types.set(name, r)
    return r
  }
  const check = (t, where) => { if (t.of) check(t.of, where); else if (t.kind === 'ref') resolve(t.name, [where]) }
  for (const n of Object.keys(raw.types)) resolve(n)
  for (const t of [...types.values()]) for (const [k, f] of t.fields ?? []) check(f.type, `${t.name}.${k}`)
  const endpoints = Object.entries(raw.endpoints).map(([key, e]) => {
    const [method, route] = key.split(' ')
    const out = { ...e, key, method, route, parts: route.split('/') }
    for (const side of ['response', 'request']) if (e[side]) { out[side] = parseType(e[side]); check(out[side], key) }
    if (!e.uncovered && !e.response) throw new Error(`${key}: say what it answers (response), or why it is not checked (uncovered)`)
    return out
  })
  // The most literal route first: /hikes/mine before /hikes/:id.
  endpoints.sort((a, b) => a.parts.filter((p) => p[0] === ':').length - b.parts.filter((p) => p[0] === ':').length)
  const error = raw.error ? parseType(raw.error) : null
  if (error) check(error, 'error')
  return { types, endpoints, error, allow: raw.allow, breaks: raw.breaks }
}

export const loadSchema = (files) => buildSchema(...files.map((f) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { throw new Error(`${f}: ${e.message}`) }
}))

export function endpointFor(schema, method, url) {
  const parts = url.split('?')[0].replace(/(.)\/$/, '$1').split('/')
  return schema.endpoints.find((e) => e.method === method && e.parts.length === parts.length
    && e.parts.every((p, i) => p[0] === ':' || p === parts[i])) ?? null
}

/** What is wrong with `value` as a `type`, one line each. A field that is sent but not declared is wrong too. */
export function validate(schema, type, value, at = '') {
  const issues = []
  const say = (where, text) => issues.push(`${where || 'the answer'} ${text}`)
  const visit = (t, v, where, own) => {
    if (v === null) { if (!t.nullable && t.kind !== 'any') say(own, 'is null'); return }
    const is = Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : JSON.stringify(v)
    const wrong = () => say(own, `is ${String(is).slice(0, 60)}, not ${showType(t)}`)
    if (t.kind === 'any') return
    if (t.kind === 'list') { if (Array.isArray(v)) v.forEach((x) => visit(t.of, x, `${where}[]`, `${own}[]`)); else wrong(); return }
    if (t.kind === 'map') { if (is === 'an object') Object.values(v).forEach((x) => visit(t.of, x, `${where}{}`, `${own}{}`)); else wrong(); return }
    if (t.kind === 'string' || t.kind === 'boolean') { if (typeof v !== t.kind) wrong(); return }
    if (t.kind !== 'ref') {
      if (typeof v !== 'number' || (t.kind !== 'number' && !Number.isSafeInteger(v)) || (t.kind === 'integer' && Math.abs(v) > 2 ** 31 - 1)) wrong()
      return
    }
    const d = schema.types.get(t.name)
    if (d.words) { if (!d.words.includes(v)) say(own, `is ${String(is).slice(0, 60)}, not one of ${t.name}: ${d.words.join(', ')}`); return }
    if (is !== 'an object') { wrong(); return }
    for (const [k, f] of d.fields) {
      if (v[k] === undefined) { if (!f.optional) say(`${t.name}.${k}`, `is missing (at ${where || 'the top'})`) } else visit(f.type, v[k], where ? `${where}.${k}` : k, `${t.name}.${k}`)
    }
    for (const k of Object.keys(v)) if (!d.fields.has(k)) say(`${t.name}.${k}`, `is sent but not declared (at ${where || 'the top'})`)
  }
  visit(type, value, at, at)
  return [...new Set(issues)]
}

/**
 * Samples of `type` a reader has to accept: everything present; then, for each field of each type
 * once, the field absent when it is optional and null when it is nullable, every word, a word from
 * the future (`future`: whose), and a field from the future. `[{ at, value, valid, future }]`; `valid` when the
 * schema allows it as it is.
 */
export function samplesOf(schema, type) {
  const sites = [], seen = new Set()
  const make = (t, where, stack) => {
    if (t.kind === 'list') return cyclic(t.of, stack) ? [] : [make(t.of, [...where, 0], stack)]
    if (t.kind === 'map') return cyclic(t.of, stack) ? {} : { key: make(t.of, [...where, 'key'], stack) }
    if (t.kind !== 'ref') return { string: 'text', boolean: true, number: 12.5, integer: 7, long: 1_800_000_000_000, any: { x: 1 } }[t.kind]
    const d = schema.types.get(t.name)
    const first = !seen.has(t.name)
    seen.add(t.name)
    if (d.words) { if (first) sites.push({ where, words: d }); return d.words[0] }
    if (first) sites.push({ where, object: d })
    const o = {}
    for (const [k, f] of d.fields) {
      if (cyclic(f.type, [...stack, t.name]) && (f.optional || f.type.nullable)) { if (!f.optional) o[k] = null; continue }
      o[k] = make(f.type, [...where, k], [...stack, t.name])
    }
    return o
  }
  const cyclic = (t, stack) => t.kind === 'ref' && stack.includes(t.name)
  const full = make(type, [], [])
  /** @type {{ at: string, value: any, valid?: boolean, future?: string }[]} */
  const out = [{ at: 'everything present', value: full, valid: true }]
  const edit = (where, change) => {
    if (!where.length) return change(structuredClone(full))
    const v = structuredClone(full)
    const parent = where.slice(0, -1).reduce((o, k) => o[k], v)
    parent[where.at(-1)] = change(parent[where.at(-1)])
    return v
  }
  for (const s of sites) {
    if (s.words) {
      for (const w of s.words.words.slice(1)) out.push({ at: `${s.words.name} is "${w}"`, value: edit(s.where, () => w), valid: true })
      out.push({ at: `${s.words.name} is a word from the future`, value: edit(s.where, () => 'from_the_future'), future: s.words.name })
      continue
    }
    for (const [k, f] of s.object.fields) {
      if (f.optional) out.push({ at: `${s.object.name}.${k} is absent`, value: edit(s.where, (o) => { delete o[k]; return o }), valid: true })
      if (f.type.nullable) out.push({ at: `${s.object.name}.${k} is null`, value: edit(s.where, (o) => ({ ...o, [k]: null })), valid: true })
    }
    out.push({ at: `${s.object.name} has a field from the future`, value: edit(s.where, (o) => ({ ...o, from_the_future: s.object.others ? make(s.object.others, [], []) : { a: [1] } })) })
  }
  return out
}
