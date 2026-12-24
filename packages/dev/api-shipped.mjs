// The schema as the apps in the stores know it. The server is deployed at once, an app lives for
// months: a change those apps cannot read fails here, unless `breaks` in the schema argues for it.
import { parseType, showType } from './api-schema.mjs'

/** What is kept: every covered endpoint, every type they reach, and which app reads which field. */
export function snapshot(schema, readers, apps) {
  const types = {}, keep = (t) => {
    if (t.of) return keep(t.of)
    if (t.kind !== 'ref' || types[t.name]) return
    const d = schema.types.get(t.name)
    if (d.words) { types[t.name] = { words: d.words, ...(readers.strict.get(t.name) && { strict: [...readers.strict.get(t.name)].sort() }) }; return }
    const out = types[t.name] = { fields: {} }
    for (const [k, f] of d.fields) {
      const by = readers.fields.get(`${t.name}.${k}`)
      out.fields[k + (f.optional ? '?' : '')] = by ? { type: showType(f.type), ...by } : showType(f.type)
      keep(f.type)
    }
  }
  const endpoints = {}
  for (const e of schema.endpoints.filter((x) => !x.uncovered).sort((a, b) => a.key.localeCompare(b.key))) {
    endpoints[e.key] = {}
    for (const side of ['response', 'request']) if (e[side]) { endpoints[e.key][side] = showType(e[side]); keep(e[side]) }
  }
  return { apps, endpoints, types: Object.fromEntries(Object.entries(types).sort(([a], [b]) => a.localeCompare(b))) }
}

/** Each change since `shipped` that an app in the stores may not survive: `{ key, text }`. */
export function breaksSince(shipped, schema) {
  const found = new Map(), seen = new Set()
  const add = (key, text) => { if (!found.has(key)) found.set(key, `${key} ${text}`) }
  const who = (v) => {
    if (typeof v === 'string') return ' (no shipped app is known to read it)'
    const { needs = [], reads = [] } = v
    const name = (p) => (shipped.apps?.[p] ? `${p} ${shipped.apps[p]}` : p)
    return `${needs.length ? `; ${needs.map(name).join(', ')} cannot read the answer without it` : ''}${reads.length ? `; ${reads.map(name).join(', ')} reads it` : ''}`
  }
  const visit = (was, now, at, sent, note) => {
    const [from, to] = [was, now].map((t) => showType({ ...t, nullable: false }))
    const changed = () => add(at, `was ${from}, is now ${to}${note}`)
    if (sent && !was.nullable && now.nullable) add(at, `may now be null${note}`)
    if (!sent && was.nullable && !now.nullable) add(at, 'no longer takes null, which shipped apps may send')
    if (now.kind === 'any' && (!sent || was.kind === 'any')) return
    if (was.of) { if (now.kind === was.kind) visit(was.of, now.of, `${at}[]`, sent, note); else changed(); return }
    const a = was.kind === 'ref' ? shipped.types[was.name] : null, b = now.kind === 'ref' ? schema.types.get(now.name) : null
    if (a?.words || b?.words) {
      if (a?.words && b?.words) {
        const gone = a.words.filter((w) => !b.words.includes(w)), extra = b.words.filter((w) => !a.words.includes(w))
        if (!sent && gone.length) add(at, `no longer takes ${gone.join(', ')}, which shipped apps may send`)
        if (sent && extra.length && a.strict) add(at, `may now be ${extra.join(', ')}, which ${a.strict.join(', ')} cannot read`)
      } else if (a?.words ? !(now.kind === 'string' && (!sent || !a.strict)) : !(was.kind === 'string' && sent)) changed()
      return
    }
    if (!a || !b) {
      const wider = (x, y) => x === y || (y === 'number' && (x === 'integer' || x === 'long')) || (y === 'long' && x === 'integer')
      if (a || b || !(sent ? wider(now.kind, was.kind) : wider(was.kind, now.kind))) changed()
      return
    }
    const pair = `${sent} ${was.name} ${now.name}`
    if (seen.has(pair)) return
    seen.add(pair)
    const before = new Map(Object.entries(a.fields).map(([k, v]) => [k.replace(/\?$/, ''), { v, optional: k.endsWith('?'), type: parseType(v.type ?? v) }]))
    for (const [k, f] of before) {
      const key = `${was.name}.${k}`, g = b.fields.get(k), readers = who(f.v)
      if (!g) { add(key, sent ? `is gone from the answer${readers}` : 'is no longer read by the server, and shipped apps may send it'); continue }
      if (sent && !f.optional && g.optional) add(key, `may now be missing from the answer${readers}`)
      if (!sent && f.optional && !g.optional) add(key, 'is now needed by the server, and shipped apps may leave it out')
      visit(f.type, g.type, key, sent, sent ? readers : '')
    }
    if (!sent) for (const [k, g] of b.fields) if (!before.has(k) && !g.optional) add(`${now.name}.${k}`, 'is new and needed by the server, and shipped apps do not send it')
  }
  for (const [key, e] of Object.entries(shipped.endpoints)) {
    const now = schema.endpoints.find((x) => x.key === key && !x.uncovered)
    if (!now) { add(key, 'is gone, and shipped apps call it'); continue }
    if (e.response) visit(parseType(e.response), now.response, key, true, '')
    if (e.request && now.request) visit(parseType(e.request), now.request, key, false, '')
  }
  return [...found].map(([key, text]) => ({ key, text }))
}
