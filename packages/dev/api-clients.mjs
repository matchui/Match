// What the clients read and send, taken from their own code: Swift Codable structs, Kotlin
// @Serializable classes (and Retrofit calls), TypeScript types. Each becomes the same small model,
// and `compare` holds it against the declared schema.
//
//   type   { kind: string|boolean|number|integer|long|any|list|map|object|words, of, name, fields, words, open, nullable }
//   field  { type, needs, takesNull, omits }
//     needs      reading fails when the field is absent
//     takesNull  reading null works
//     omits      sending may leave it out
import path from 'node:path'
import { createRequire } from 'node:module'
import { showType } from './api-schema.mjs'

// --- Reading source text ----------------------------------------------------------

/** Comments become spaces; text in quotes stays. */
export function withoutComments(text) {
  return text.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : m.replace(/[^\n]/g, ' ')))
}

/** The index just after the bracket that closes the one at `open`. */
function closing(code, open) {
  const pair = { '{': '}', '(': ')', '[': ']', '<': '>' }[code[open]]
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (code[i] === '"') { const q = /^"(?:\\.|[^"\\\n])*"/.exec(code.slice(i, i + 2000)); if (q) { i += q[0].length - 1; continue } }
    if (code[i] === code[open]) depth++
    else if (code[i] === pair && --depth === 0) return i + 1
  }
  return code.length
}

/** Splits on `sep` outside brackets and quotes. */
function split(text, sep = ',') {
  const parts = []
  let from = 0
  for (let i = 0; i < text.length; i++) {
    if ('([{<'.includes(text[i])) i = Math.max(i, closing(text, i) - 1)
    else if (text[i] === '"') { const q = /^"(?:\\.|[^"\\\n])*"/.exec(text.slice(i)); if (q) i += q[0].length - 1 }
    else if (text[i] === sep) { parts.push(text.slice(from, i)); from = i + 1 }
  }
  parts.push(text.slice(from))
  return parts.map((p) => p.trim()).filter(Boolean)
}

/** The nearest declaration of `name` seen from inside `scope` ("A.B"). */
function lookup(decls, scope, name) {
  const at = scope ? scope.split('.') : []
  for (let n = at.length; n >= 0; n--) { const d = decls.get([...at.slice(0, n), name].join('.')); if (d) return d }
  return null
}

// --- Swift --------------------------------------------------------------------------

const SWIFT = { String: 'string', Bool: 'boolean', Double: 'number', Float: 'number', CGFloat: 'number', Int: 'long', Int64: 'long', UInt64: 'long', Int32: 'integer' }

/** Every struct and enum in these files, by its full name. */
export function parseSwift(texts) {
  const decls = new Map()
  const scan = (code, scope) => {
    const re = /\b(struct|enum|class|actor|extension)\s+(\w+)([^{}]*)\{/g
    let m, flat = code
    while ((m = re.exec(code))) {
      const open = m.index + m[0].length - 1, end = closing(code, open)
      const body = code.slice(open + 1, end - 1)
      const name = scope && m[1] !== 'extension' ? `${scope}.${m[2]}` : m[2]
      const inner = scan(body, name)
      if (m[1] === 'struct') decls.set(name, swiftStruct(name, body, inner))
      if (m[1] === 'enum' && /:\s*String\b/.test(m[3])) decls.set(name, swiftEnum(name, body, inner))
      flat = flat.slice(0, m.index) + code.slice(m.index, end).replace(/[^\n]/g, ' ') + flat.slice(end)
      re.lastIndex = end
    }
    return flat
  }
  const enumCases = (flat) => [...flat.matchAll(/\bcase\s+([^\n;{]+)/g)].flatMap((c) => split(c[1]).map((x) => /^`?(\w+)`?(?:\s*=\s*"([^"]*)")?/.exec(x)).filter(Boolean).map((x) => [x[1], x[2] ?? x[1]]))
  const swiftEnum = (name, body, flat) => ({ kind: 'words', name, words: enumCases(flat).map((c) => c[1]), open: /init\s*\(\s*from\b/.test(body) })
  const swiftStruct = (name, body, flat) => {
    const keys = /enum\s+CodingKeys\b[^{]*\{/.exec(body)
    const wire = keys && new Map(/** @type {[string, string][]} */ (enumCases(body.slice(keys.index + keys[0].length, closing(body, keys.index + keys[0].length - 1) - 1))))
    const reader = /\binit\s*\(\s*from\b[^{]*\{/.exec(body)
    const own = reader && body.slice(reader.index, closing(body, reader.index + reader[0].length - 1))
    const fields = new Map()
    // What is in braces belongs to a computed property, a function or an initializer.
    let top = flat
    for (let i = 0; i < top.length; i++) if (top[i] === '{') { const end = closing(top, i); top = top.slice(0, i + 1) + top.slice(i + 1, end - 1).replace(/[^\n]/g, ' ') + top.slice(end - 1); i = end - 1 }
    for (const line of top.split(/[\n;]/)) {
      const d = /^\s*((?:@\w+(?:\([^)]*\))?\s+|(?:private|fileprivate|public|internal)(?:\(set\))?\s+|static\s+|lazy\s+|let\s+|var\s+)+)(.*)$/.exec(line)
      if (!d || !/\b(let|var)\b/.test(d[1]) || /\b(static|lazy)\b/.test(d[1])) continue
      let waiting = []
      for (const part of split(d[2])) {
        const f = /^`?(\w+)`?\s*(?::\s*([^={]+?))?\s*(=\s*[\s\S]*?)?(\{[\s\S]*)?$/.exec(part)
        if (!f) continue
        const [, prop, typed, value, computed] = f
        if (computed) { waiting = []; continue }
        if (!typed && !value) { waiting.push(prop); continue }
        const type = typed ? swiftType(typed.trim(), name) : { kind: /^=\s*"/.test(value) ? 'string' : /^=\s*(true|false)/.test(value) ? 'boolean' : 'number' }
        for (const p of [...waiting, prop]) {
          const key = wire ? wire.get(p) : p
          if (key === undefined) continue
          let needs = !type.nullable, reads = !(/\blet\b/.test(d[1]) && value)
          // Its own reader decides, field by field.
          if (own) {
            const calls = [...own.matchAll(new RegExp(`(try\\??)\\s+\\w+\\.(decode|decodeIfPresent)\\([^\\n]*?forKey:\\s*\\.${p}\\b`, 'g'))]
            reads = calls.length > 0
            needs = calls.some((c) => c[1] === 'try' && c[2] === 'decode')
          }
          fields.set(key, { type, needs, takesNull: !needs, omits: type.nullable === true, reads })
        }
        waiting = []
      }
    }
    return { kind: 'object', name, fields }
  }
  const swiftType = (text, scope) => {
    let s = text.trim()
    const nullable = /[?!]$/.test(s)
    if (nullable) s = s.slice(0, -1)
    if (s[0] === '[') {
      const parts = split(s.slice(1, -1), ':')
      return parts.length === 2 ? { kind: 'map', of: swiftType(parts[1], scope), nullable } : { kind: 'list', of: swiftType(parts[0], scope), nullable }
    }
    return SWIFT[s] ? { kind: SWIFT[s], nullable } : { kind: 'ref', name: s, scope, nullable }
  }
  for (const t of texts) scan(withoutComments(t), '')
  return { name: 'swift', decls, type: (text) => swiftType(text, ''), find: (t) => lookup(decls, t.scope, t.name) }
}

// --- Kotlin -------------------------------------------------------------------------

const KOTLIN = { String: 'string', Boolean: 'boolean', Double: 'number', Float: 'number', Int: 'integer', Long: 'long', JsonObject: 'any', JsonElement: 'any' }

/**
 * Every data class and enum in these files. As the app's Json is set up: `coerceNulls` for
 * coerceInputValues (null, or a word it does not know, becomes the default), and explicitNulls = false
 * (a nullable property may be absent). A property at its default is not sent (encodeDefaults = false).
 */
export function parseKotlin(texts, { coerceNulls = false } = {}) {
  const decls = new Map()
  const scan = (code, scope) => {
    const re = /\b((?:data|enum|sealed|abstract|internal|private|public)\s+)*(class|object|interface)\s+(\w+)/g
    let m
    while ((m = re.exec(code))) {
      const name = scope ? `${scope}.${m[3]}` : m[3]
      let i = m.index + m[0].length
      let params = null
      while (/\s/.test(code[i] ?? '')) i++
      if (code[i] === '(') { const end = closing(code, i); params = code.slice(i + 1, end - 1); i = end }
      const rest = /^[^\n{=]*(?:\n\s*[:,][^\n{]*)*\{/.exec(code.slice(i))
      let body = ''
      if (rest) { const open = i + rest[0].length - 1, end = closing(code, open); body = code.slice(open + 1, end - 1); i = end; scan(body, name) }
      if (/\benum\b/.test(m[0])) decls.set(name, { kind: 'words', name, open: false, words: split(body.split(';')[0]).map((c) => /@SerialName\("([^"]+)"\)/.exec(c)?.[1] ?? /(\w+)\s*(?:\(|$)/.exec(c)?.[1]).filter(Boolean) })
      else if (params !== null) decls.set(name, kotlinClass(name, params))
      re.lastIndex = Math.max(re.lastIndex, i)
    }
  }
  const kotlinClass = (name, params) => {
    const fields = new Map()
    for (const p of split(params)) {
      const f = /^((?:@[\w.:]+(?:\([^)]*\))?\s*)*)(?:(?:override|private|internal|public)\s+)*va[lr]\s+`?(\w+)`?\s*:\s*([\s\S]+)$/.exec(p)
      if (!f || /@(kotlinx\.serialization\.)?Transient\b/.test(f[1])) continue
      const eq = topLevel(f[3], '='), type = kotlinType(eq < 0 ? f[3] : f[3].slice(0, eq), name), hasDefault = eq >= 0
      fields.set(/@SerialName\("([^"]+)"\)/.exec(f[1])?.[1] ?? f[2], {
        type, needs: !hasDefault && !type.nullable, takesNull: type.nullable || (hasDefault && coerceNulls),
        omits: hasDefault || type.nullable, reads: true, covers: coerceNulls && (hasDefault || type.nullable),
      })
    }
    return { kind: 'object', name, fields }
  }
  const topLevel = (s, ch) => { for (let i = 0; i < s.length; i++) { if ('(<['.includes(s[i])) i = closing(s, i) - 1; else if (s[i] === ch) return i } return -1 }
  const kotlinType = (text, scope) => {
    let s = text.trim().replace(/^@\w+\s+/, '')
    const nullable = s.endsWith('?')
    if (nullable) s = s.slice(0, -1)
    const g = /^(\w+)\s*<([\s\S]+)>$/.exec(s)
    if (g && /^(List|Set|Collection)$/.test(g[1])) return { kind: 'list', of: kotlinType(g[2], scope), nullable }
    if (g && g[1] === 'Map') return { kind: 'map', of: kotlinType(split(g[2])[1], scope), nullable }
    return KOTLIN[s] ? { kind: KOTLIN[s], nullable } : { kind: 'ref', name: s.split('.').at(-1), scope, nullable }
  }
  for (const t of texts) scan(withoutComments(t), '')
  return { name: 'kotlin', decls, type: (text) => kotlinType(text, ''), find: (t) => lookup(decls, t.scope, t.name) }
}

/** The calls of a Retrofit interface: `{ method, route: '/api/x/:id', reads, sends }`; `reads` null for a raw body. */
export function retrofitCalls(text) {
  const code = withoutComments(text), out = []
  const re = /@(?:(GET|POST|PUT|PATCH|DELETE)\("([^"]+)"\)|HTTP\(\s*method\s*=\s*"(\w+)"\s*,\s*path\s*=\s*"([^"]+)"[^)]*\))/g
  let m
  while ((m = re.exec(code))) {
    const fun = /\bfun\s+\w+\s*\(/.exec(code.slice(m.index))
    if (!fun) continue
    const open = m.index + fun.index + fun[0].length - 1, end = closing(code, open)
    const ret = /^\s*:\s*([^\n=]+)/.exec(code.slice(end))?.[1].trim() ?? 'Unit'
    const body = split(code.slice(open + 1, end - 1)).map((p) => /@Body\s+\w+\s*:\s*([^=]+)/.exec(p)?.[1].trim()).find(Boolean) ?? null
    const route = '/' + (m[2] ?? m[4]).replace(/^\//, '').replace(/\{(\w+)\}/g, ':$1')
    out.push({ method: m[1] ?? m[3], route, reads: /\b(ResponseBody|JsonObject|Unit)\b/.test(ret) ? null : ret, sends: body && !/Part\b/.test(body) ? body : null })
  }
  return out
}

// --- TypeScript -----------------------------------------------------------------------

/** The exported types of these files, through the project's own TypeScript. `expressions` are the types that will be asked for. */
export function readTypeScript(root, { dir = '.', files }, expressions) {
  const ts = createRequire(path.join(root, dir, 'package.json'))('typescript')
  const full = files.map((f) => path.resolve(root, f))
  const main = path.join(path.dirname(full[0]), '__match_api_contract.ts')
  const options = { strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] }
  const host = ts.createCompilerHost(options)
  const named = new Map()
  for (const f of full) for (const m of (host.readFile(f) ?? '').matchAll(/^export\s+(?:interface|type)\s+(\w+)/gm)) if (!named.has(m[1])) named.set(m[1], f)
  const source = [
    ...[...named].map(([n, f]) => `import type { ${n} } from ${JSON.stringify(f.replace(/\.tsx?$/, ''))}`),
    ...expressions.map((e, i) => `export type T${i} = ${e}`),
  ].join('\n')
  const { getSourceFile, fileExists, readFile } = host
  host.getSourceFile = (f, v) => (f === main ? ts.createSourceFile(f, source, v) : getSourceFile.call(host, f, v))
  host.fileExists = (f) => f === main || fileExists.call(host, f)
  host.readFile = (f) => (f === main ? source : readFile.call(host, f))
  const program = ts.createProgram([main], options, host), checker = program.getTypeChecker()
  const problems = program.getSemanticDiagnostics(program.getSourceFile(main)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
  const types = new Map()
  program.getSourceFile(main).statements.filter(ts.isTypeAliasDeclaration).forEach((s, i) => types.set(expressions[i], s.type))
  const known = new Map()
  const model = (t, name) => {
    const parts = t.isUnion() ? t.types : [t]
    const nullable = parts.some((p) => p.flags & ts.TypeFlags.Null)
    const rest = parts.filter((p) => !(p.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)))
    const is = (flag) => rest.length > 0 && rest.every((p) => p.flags & flag)
    if (!rest.length || is(ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return { kind: 'any', nullable }
    if (is(ts.TypeFlags.StringLiteral)) return { kind: 'words', name, words: rest.map((p) => p.value), open: false, nullable }
    if (is(ts.TypeFlags.StringLike)) return { kind: 'string', nullable }
    if (is(ts.TypeFlags.NumberLike)) return { kind: 'number', nullable }
    if (is(ts.TypeFlags.BooleanLike)) return { kind: 'boolean', nullable }
    if (rest.length > 1) return { kind: 'any', nullable } // a union of shapes is beyond the schema
    const o = rest[0]
    if (checker.isArrayType(o)) return { kind: 'list', of: model(checker.getTypeArguments(o)[0], name), nullable }
    if (checker.isTupleType(o)) return { kind: 'list', of: model(checker.getTypeArguments(o)[0], name), nullable }
    const index = checker.getIndexInfoOfType(o, ts.IndexKind.String)
    if (index && !o.getProperties().length) return { kind: 'map', of: model(index.type, name), nullable }
    if (!known.has(o)) {
      const d = { kind: 'object', name: (o.aliasSymbol ?? o.symbol)?.name.replace('__type', name) ?? name, fields: new Map() }
      known.set(o, d)
      for (const p of o.getProperties()) {
        const optional = !!(p.flags & ts.SymbolFlags.Optional), type = model(checker.getTypeOfSymbol(p), `${d.name}.${p.name}`)
        d.fields.set(p.name, { type, needs: !optional, takesNull: type.nullable, omits: optional, reads: true, strictNull: true })
      }
    }
    return { ...known.get(o), nullable }
  }
  return { name: 'typescript', problems, type: (e) => model(checker.getTypeFromTypeNode(types.get(e)), e), find: () => null }
}

// --- The comparison --------------------------------------------------------------------

const fits = (from, to) => from === to || to === 'any' || from === 'any' || (to === 'number' && (from === 'integer' || from === 'long')) || (to === 'long' && from === 'integer')

/**
 * Holds one client type against one schema type. `reads`: the server sends `type`, the client reads it;
 * otherwise the client sends and the server reads. Calls `report(key, text)` for each problem and
 * `onField(schemaType, field, needs, key)` for each field the client reads. One client type may read several
 * answers: `onUnknown(key, text)` is a field this answer never has, wrong only when no other has it either.
 * `seen` keeps pairs from being done twice.
 */
export function compare(schema, client, type, expression, { reads, report, onField = (..._) => {}, onUnknown = report, onWords = (..._) => {}, seen = new Set() }) {
  const visit = (t, given, at, covers) => {
    let c = given
    if (c.kind === 'ref') { c = client.find(given); if (!c) { report(at, `reads ${given.name}, which is in none of the files given`); return } }
    const wrong = () => report(at, reads ? `reads ${show(c)}, the server sends ${showType({ ...t, nullable: false })}` : `sends ${show(c)}, the server takes ${showType({ ...t, nullable: false })}`)
    if (t.kind === 'any' || c.kind === 'any') return
    if (t.kind === 'list' || t.kind === 'map') {
      if (c.kind !== t.kind) { if (t.kind === 'map' && c.kind === 'object') for (const f of c.fields.values()) visit(t.of, f.type, at); else wrong(); return }
      if (reads && t.of.nullable && !innerNull(c.of)) report(`${at}[]`, 'does not take null, the server may send it')
      visit(t.of, c.of, `${at}[]`)
      return
    }
    const d = t.kind === 'ref' ? schema.types.get(t.name) : null
    if (d?.words) {
      if (c.kind === 'string') { if (!reads) report(at, `sends any text, the server takes only: ${d.words.join(', ')}`); return }
      if (c.kind !== 'words') { wrong(); return }
      const [all, some] = reads ? [d.words, c.words] : [c.words, d.words]
      const lost = all.filter((w) => !some.includes(w)), safe = reads && (c.open || covers)
      if (reads && !safe) onWords(d.name)
      if (lost.length && !safe) report(at, reads ? `does not know the word ${lost.join(', ')} and has nothing for a word it does not know` : `sends ${lost.join(', ')}, which the server does not take`)
      return
    }
    if (!d) {
      const kind = c.kind === 'words' ? 'string' : c.kind
      if (reads && c.kind === 'words' && !c.open) { if (t.kind === 'string') report(at, `takes only ${c.words.join(', ')}, the schema says any text`); else wrong(); return }
      // What is sent is read by a server without 32-bit numbers: only a fraction can be wrong.
      if (!(reads ? fits(t.kind, kind) : fits(kind, t.kind === 'integer' ? 'long' : t.kind))) wrong()
      return
    }
    if (c.kind === 'map') { // a record read as a map: each of its fields is a value
      if (reads) for (const [k, s] of d.fields) { if (s.type.nullable && !innerNull(c.of)) report(at, `does not take null, but the server may send it (${d.name}.${k})`); visit(s.type, c.of, `${at}{}`) }
      return
    }
    if (c.kind !== 'object') { wrong(); return }
    const pair = `${reads} ${d.name} ${c.name}`
    if (seen.has(pair)) return
    seen.add(pair)
    for (const [k, f] of c.fields) {
      const key = `${c.name}.${k}`, s = d.fields.get(k)
      if (reads && !f.reads) continue
      if (!s) {
        if (!reads) report(key, `is sent, but the server does not read ${k} (${d.name})`)
        else if (f.needs) report(key, `must be there, but ${d.name} has no ${k}`)
        else onUnknown(key, `is read, but ${d.name} has no ${k}`)
        continue
      }
      if (reads) {
        onField(d.name, k, f.needs, key)
        if (f.needs && s.optional) report(key, `must be there, but the server may leave it out (${d.name}.${k})`)
        if (!f.takesNull && s.type.nullable) report(key, `does not take null, but the server may send it (${d.name}.${k})`)
      } else if (f.omits && !s.optional) report(key, `may be left out, but the server needs it (${d.name}.${k})`)
      else if (f.strictNull && f.type.nullable && !s.type.nullable) report(key, `may be null, but the server does not take null (${d.name}.${k})`)
      visit(s.type, f.type, key, f.covers)
    }
    if (!reads) for (const [k, s] of d.fields) if (!s.optional && !c.fields.has(k)) report(`${c.name}.${k}`, `is not sent, but the server needs it (${d.name}.${k})`)
  }
  const innerNull = (c) => c.nullable === true
  visit(type, client.type(expression), expression)
}

const show = (c) => (c.kind === 'list' ? `[${show(c.of)}]` : c.kind === 'map' ? `{${show(c.of)}}` : c.kind === 'ref' || c.kind === 'object' ? c.name : c.kind === 'words' ? 'words' : c.kind)
