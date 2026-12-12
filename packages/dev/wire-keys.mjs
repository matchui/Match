#!/usr/bin/env node
// Wire-key coverage: every key the JSX runtime puts on a node must be decoded by all three native
// decoders (Swift Codable in MatchWire.swift, the iOS JSC walk in MatchRuntime.swift, Kotlin's
// MatchWireDecoder.kt), and the decoded property must be used by each native renderer. A key one
// side skips is a feature that silently does nothing there: a long-press menu, swipe actions.
//
// The check is textual. Gaps that already exist go in the app's baseline, which may only shrink.
//
//   node packages/dev/wire-keys.mjs [--match <match dir>]   prints every gap
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (f) => fs.readFileSync(f, 'utf8');
const readDir = (dir, ext, skip = []) => fs.existsSync(dir)
  ? fs.readdirSync(dir).filter((f) => f.endsWith(ext) && !skip.includes(f)).map((f) => read(path.join(dir, f))).join('\n')
  : '';

/** Keys the runtime sets on a node: `base.k = …`. */
export function emittedKeys(runtimeSrc) {
  return [...new Set([...runtimeSrc.matchAll(/\bbase\.([a-zA-Z]+)\s*=/g)].map((m) => m[1]))].sort();
}

/** Swift Codable: key -> property, from every String CodingKey enum, plus the synthesized keys of
 *  Codable structs (a stored property decodes under its own name). */
export function swiftCodableKeys(src) {
  const map = new Map();
  for (const blk of src.matchAll(/enum \w+\s*:\s*String,\s*CodingKey\s*\{([\s\S]*?)\}/g)) {
    for (const cs of blk[1].matchAll(/case\s+([^\n]+)/g)) {
      for (const part of cs[1].split(',')) {
        const m = part.trim().match(/^(\w+)(?:\s*=\s*"([^"]+)")?/);
        if (m && !map.has(m[2] ?? m[1])) map.set(m[2] ?? m[1], m[1]);
      }
    }
  }
  for (const m of src.matchAll(/\b(?:let|var)\s+(\w+)\s*:/g)) if (!map.has(m[1])) map.set(m[1], m[1]);
  return map;
}

/** iOS JSC walk: `case k("key")`. */
export function jscKeys(src) {
  return new Set([...src.matchAll(/k\("([^"]+)"\)/g)].map((m) => m[1]));
}

/** Kotlin decoder: key -> the variable its `"key" -> { v = … }` branch sets. */
export function kotlinKeys(src) {
  const map = new Map();
  for (const line of src.split('\n')) {
    const arrow = line.indexOf('->');
    if (arrow < 0) continue;
    const head = line.slice(0, arrow);
    if (!/^\s*"[a-zA-Z]+"(\s*,\s*"[a-zA-Z]+")*\s*$/.test(head)) continue;
    const v = line.slice(arrow + 2).match(/^\s*\{?\s*(\w+)/)?.[1];
    for (const k of head.matchAll(/"([a-zA-Z]+)"/g)) if (!map.has(k[1])) map.set(k[1], v ?? k[1]);
  }
  return map;
}

/**
 * Gaps as { key, gap, prop }. gap: swift-decode | jsc-decode | kotlin-decode | ios-draw | android-draw.
 * opts.match: the Match checkout (default: this package's repo).
 */
export function findWireKeyGaps({ match = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..') } = {}) {
  const p = (...s) => path.join(match, 'packages', ...s);
  const emitted = emittedKeys(read(p('jsx/runtime/index.ts')));
  const swift = swiftCodableKeys(read(p('ios/MatchUI/MatchWire.swift')));
  const jsc = jscKeys(read(p('ios/MatchUI/MatchRuntime.swift')));
  const kotlinSrc = read(p('android/src/main/kotlin/match/MatchWireDecoder.kt'));
  const kotlin = kotlinKeys(kotlinSrc);
  const iosDraw = readDir(p('ios/MatchUIKit'), '.swift');
  const androidDraw = readDir(p('android/src/main/kotlin/match/views'), '.kt')
    + readDir(p('android/src/main/kotlin/match'), '.kt', ['MatchWireDecoder.kt', 'MatchWire.kt']);
  const usedIn = (src, prop) => prop && new RegExp(`\\.${prop}\\b`).test(src);
  const out = [];
  for (const key of emitted) {
    const sp = swift.get(key);
    const kp = kotlin.get(key);
    if (!sp) out.push({ key, gap: 'swift-decode' });
    if (!jsc.has(key)) out.push({ key, gap: 'jsc-decode' });
    if (!kotlin.has(key) && !new RegExp(`"${key}"`).test(kotlinSrc)) out.push({ key, gap: 'kotlin-decode' });
    if (sp && !usedIn(iosDraw, sp)) out.push({ key, gap: 'ios-draw', prop: sp });
    if ((sp || kp) && !usedIn(androidDraw, sp) && !usedIn(androidDraw, kp)) out.push({ key, gap: 'android-draw', prop: sp ?? kp });
  }
  return out;
}

const MESSAGES = {
  'swift-decode': 'is not decoded by Swift Codable (MatchWire.swift): the node drops it on the Codable path',
  'jsc-decode': 'is not read by the iOS JSC walk (MatchRuntime.swift): the node drops it on the direct path',
  'kotlin-decode': 'is not decoded by Android (MatchWireDecoder.kt)',
  'ios-draw': 'is decoded but the iOS renderer (MatchUIKit) never uses it',
  'android-draw': 'is decoded but the Android views engine never uses it',
};

/** New gaps (not in the baseline: "key gap" lines) and stale baseline lines, as { rule, where, message }. */
export function checkWireKeys({ match, baseline }) {
  const gaps = findWireKeyGaps({ match });
  const known = new Set(baseline && fs.existsSync(baseline) ? JSON.parse(read(baseline)).gaps ?? [] : []);
  const seen = new Set(gaps.map((g) => `${g.key} ${g.gap}`));
  const out = gaps.filter((g) => !known.has(`${g.key} ${g.gap}`)).map((g) => ({
    rule: 'match-wire-keys',
    where: 'match/packages/jsx/runtime/index.ts',
    message: `Wire key "${g.key}"${g.prop ? ` (${g.prop})` : ''} ${MESSAGES[g.gap]}.`,
  }));
  for (const k of known) if (!seen.has(k)) out.push({ rule: 'match-wire-keys', where: baseline, message: `"${k}" is fixed: remove it from the baseline.` });
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--match');
  for (const g of findWireKeyGaps(i > 0 ? { match: process.argv[i + 1] } : {})) console.log(`${g.key} ${g.gap}${g.prop ? ` (${g.prop})` : ''}`);
}
