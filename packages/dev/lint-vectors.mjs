#!/usr/bin/env node
// Checks every Match screen the cores emit (the golden vectors,
// Tests/match-ui-vectors/*.json) for defects that show up on every platform
// and that no vision model is needed to find:
//
//   dup-id        two siblings share an id (SwiftUI ForEach / Compose keys clash)
//   missing-key   a catalog key the screen names does not exist
//   platform      a key not shipped to ios AND android (shows raw on one)
//   arg-type      an Int arg into %@ (crashes iOS String(format:)) or a string into %d
//   arg-count     a template's placeholders and the args given disagree
//                 (a label key with %@ and no args renders a raw "%@")
//   col-spacer    a row holding a col AND a spacer: Android splits the width
//                 between them, so the text column gets half (MatchRenderer)
//   dup-text      a line of text repeating a sentence in the block beside it
//                 (a row's body said again in the caption under it)
//   dialog        a screen dialog without a title key or literal, without
//                 actions, with more than one cancel, a label-less action, or
//                 no dismiss action (its keys are checked like any text)
//
//   match lint-vectors [screen ...] [--write-baseline]

import { nativeControlIssues } from './native-controls.mjs'
import { readNativeIgnores } from './native-ignores.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { loadMatchConfig } from '../config/index.mjs'

const { screens, vectors: vecDir, vectorBaseline: baselinePath, i18n } = loadMatchConfig()
const strings = JSON.parse(fs.readFileSync(i18n.catalog, 'utf8')).strings
const args = process.argv.slice(2)
const writeBaseline = args.includes('--write-baseline')
if (args.some(a => a.startsWith('--') && a !== '--write-baseline')) throw new Error('Unknown lint-vectors flag')
const only = args.filter((a) => !a.startsWith('--'))

/** Placeholders by position: 'int' | 'str' | 'num'. */
function placeholders(source) {
  const out = []
  let next = 0
  for (const m of source.matchAll(/%(?:(\d+)\$)?(?:\.\d+)?(l{0,2}d|@|f|s|%)/g)) {
    if (m[2] === '%') continue
    const pos = m[1] ? Number(m[1]) - 1 : next++
    out[pos] = m[2].endsWith('d') ? 'int' : m[2] === 'f' ? 'num' : 'str'
  }
  return out
}

const findings = new Set()
const add = (screen, kind, detail) => findings.add(`${screen} ${kind} ${detail}`)

function checkKey(screen, key) {
  const e = strings[key]
  if (!e) return add(screen, 'missing-key', key), null
  const p = e.platforms || []
  if (!p.includes('ios') || !p.includes('android')) add(screen, 'platform', `${key} [${p.join(',')}]`)
  return e
}

function checkText(screen, n) {
  for (const a of n.args || []) {
    if (a.k) checkKey(screen, a.k)
    if (a.text) checkText(screen, a.text)
  }
  if (!n.k) return
  const e = checkKey(screen, n.k)
  if (!e) return
  const want = placeholders(e.source || '')
  const got = n.args || []
  if (want.length !== got.length) add(screen, 'arg-count', `${n.k} wants ${want.length} gets ${got.length}`)
  got.forEach((a, i) => {
    if (want[i] === 'str' && 'i' in a) add(screen, 'arg-type', `${n.k} arg ${i + 1} is an Int into %@`)
    if (want[i] === 'int' && !('i' in a)) add(screen, 'arg-type', `${n.k} arg ${i + 1} is not an Int into %d`)
  })
}

function walk(screen, v) {
  if (Array.isArray(v)) {
    const ids = new Map()
    for (const c of v) {
      if (c && typeof c === 'object' && typeof c.id === 'string') {
        if (ids.has(c.id)) add(screen, 'dup-id', c.id)
        ids.set(c.id, true)
      }
      walk(screen, c)
    }
    return
  }
  if (!v || typeof v !== 'object') return
  if (v.t === 'text') checkText(screen, v)
  if (v.t === 'row' && Array.isArray(v.c) && v.c.some((c) => c?.t === 'col') && v.c.some((c) => c?.t === 'spacer')) {
    add(screen, 'col-spacer', v.id || '(row)')
  }
  for (const [k, c] of Object.entries(v)) if (k !== 'args') walk(screen, c)
}

/** A line of text repeating a sentence already in the block beside it (a row's body
 *  said again in the caption under it). Lists that repeat per item are fine. */
function checkRepeats(screen, caseName, root) {
  const sigOf = (v) => {
    if (!v || v.t !== 'text' || ['button', 'badge', 'label', 'eyebrow'].includes(v.s)) return null
    const words = v.k ? strings[v.k]?.source || '' : v.v || ''
    if (words.length < 24) return null
    return v.k ? v.k + JSON.stringify(v.args || []) : 'v:' + v.v
  }
  const sigsIn = (v, out = new Set()) => {
    if (Array.isArray(v)) { v.forEach((c) => sigsIn(c, out)); return out }
    if (!v || typeof v !== 'object') return out
    const s = sigOf(v)
    if (s) out.add(s)
    for (const [k, c] of Object.entries(v)) if (k !== 'args' && k !== 'label') sigsIn(c, out)
    return out
  }
  const visit = (v) => {
    if (Array.isArray(v)) {
      v.forEach((c, i) => {
        const s = sigOf(c)
        if (s && [v[i - 1], v[i + 1]].some((n) => n && n !== c && sigsIn(n).has(s))) {
          add(screen, 'dup-text', `${caseName}: ${c.k || JSON.stringify(String(c.v).slice(0, 40))}`)
        }
        visit(c)
      })
      return
    }
    if (!v || typeof v !== 'object') return
    for (const [k, c] of Object.entries(v)) if (k !== 'args' && k !== 'label') visit(c)
  }
  visit(root)
}

/** A screen's dialog: what an alert needs on both platforms. */
function checkDialog(screen, d) {
  const at = d.id || '(dialog)'
  if (!d.title || !(d.title.k || d.title.v)) add(screen, 'dialog', `${at} has no title`)
  const actions = Array.isArray(d.actions) ? d.actions : []
  if (!actions.length) add(screen, 'dialog', `${at} has no actions`)
  if (actions.filter((b) => b.s === 'cancel').length > 1) add(screen, 'dialog', `${at} has more than one cancel`)
  for (const b of actions) if (!b.label) add(screen, 'dialog', `${at} action ${b.a} has no label`)
  if (!d.dismiss) add(screen, 'dialog', `${at} has no dismiss action`)
}

const seen = new Set()
for (const f of fs.readdirSync(vecDir).filter((f) => f.endsWith('.json')).sort()) {
  const vec = JSON.parse(fs.readFileSync(path.join(vecDir, f), 'utf8'))
  const screen = vec.screen || f.slice(0, -5)
  if (only.length && !only.includes(screen)) continue
  seen.add(screen)
  const ignored = readNativeIgnores(screens, screen)
  const warnings = new Set()
  for (const c of vec.cases || []) {
    for (const { rule, message, severity } of nativeControlIssues(c.screen, ignored)) {
      if (severity === 'warning') {
        if (!warnings.has(message)) console.warn('WARN [' + rule + '] ' + screen + ' ' + c.name + ': ' + message)
        warnings.add(message)
      } else add(screen, rule, c.name + ': ' + message)
    }
    walk(screen, c.screen)
    checkRepeats(screen, c.name, c.screen)
    if (c.screen?.dialog) checkDialog(screen, c.screen.dialog)
  }
}

for (const id of only) if (!seen.has(id)) throw new Error(`No vectors for ${id}`)
const sorted = [...findings].sort()
if (writeBaseline) {
  if (only.length) throw new Error('Regenerate the baseline with all screens')
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true })
  fs.writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + '\n')
  console.log(`match-vectors: baseline written (${sorted.length} known findings)`)
  process.exit(0)
}
const known = new Set(fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : [])
const fresh = sorted.filter((s) => !known.has(s))
const fixed = [...known].filter((s) => !findings.has(s) && (!only.length || only.includes(s.split(' ')[0])))
if (fixed.length) console.log(`match-vectors: ${fixed.length} baselined finding(s) now fixed; run --write-baseline to drop them`)
if (fresh.length) {
  console.error(`match-vectors: ${fresh.length} new finding(s):\n  ${fresh.join('\n  ')}`)
  process.exit(1)
}
console.log(`match-vectors: clean (${sorted.length} baselined)`)
