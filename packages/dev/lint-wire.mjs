#!/usr/bin/env node
// Generic Match wire-tree linter: runs compiled Match JSX bundles against fixture cases
// (including taps, events, clock, and stateJson -> restore roundtrips) to catch:
//   - "[object Object]", "NaN", "undefined", "Infinity" in any rendered text/label/title/badge
//   - Non-finite numeric wire props (w, h, pad, r, op, v, pts)
//   - Unregistered vector (vec) references
//   - Uncaught JS runtime exceptions
//
// Usage:
//   node lint-wire.mjs --bundles <dir> --fixtures <dir> [screenId ...]

import fs from 'node:fs';
import path from 'node:path';
import { tapPair } from './fixture-taps.mjs';
import vm from 'node:vm';
import { isMain } from '../config/index.mjs';
import { glassIssue } from './glass-theme.mjs';
import { parseCanvas } from './web/canvas.js';

const BAD_TEXT = /(\[object [A-Za-z]+\]|\bNaN\b|\bundefined\b|\bInfinity\b)/;

/** @param {{ bundlesDir: string, fixturesDir?: string, screens?: string[] }} options */
export function lintWire({ bundlesDir, fixturesDir, screens }) {
  const list = screens?.length
    ? screens
    : fs.readdirSync(bundlesDir)
        .filter((f) => f.endsWith('.js'))
        .map((f) => f.replace(/\.js$/, ''))
        .sort();

  let totalCases = 0;
  const issues = [];

  function checkText(val, loc) {
    if (typeof val !== 'string' || !val) return;
    const m = val.match(BAD_TEXT);
    if (m) issues.push(`${loc}: bad rendered text "${val.slice(0, 80)}" (matched ${m[0]})`);
  }

  let labels;
  function checkScreen(screen, fixture, label) {
    const mismatch = glassIssue(screen);
    if (mismatch) issues.push(label + ' ' + mismatch);
    labels = fixture.expectText?.length ? new Set() : undefined;
    // Hand-built MatchVector paths bypass the SVG compiler. UIKit skips the
    // entire illustration when MUVector.valid rejects one path or a budget.
    for (const [id, vector] of Object.entries(screen.vecs ?? {})) {
      const loc = `${label}.vecs[${id.slice(0, 64)}]`;
      const paths = vector.p ?? [], gradients = vector.g ?? [];
      const invalid = reason => issues.push(`${loc}: ${reason}. UIKit skips this vector.`);
      const vb = vector.vb;
      if (vb !== undefined && (!Array.isArray(vb) || vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0)) {
        invalid('expected a finite viewBox with positive dimensions');
      }
      if (paths.length > 2000) invalid(`${paths.length} paths exceed 2000`);
      if (gradients.length > 64) invalid(`${gradients.length} gradients exceed 64`);
      for (const [i, gradient] of gradients.entries()) {
        const n = gradient.st?.length ?? 0;
        if (!n || n > 32) invalid(`gradient ${i} has ${n} stops, expected 1–32`);
      }
      let bytes = 0;
      for (const [i, path] of paths.entries()) {
        if (typeof path.d !== 'string') {
          invalid(`p[${i}] is missing its path string`);
          continue;
        }
        const bad = /[^MLCZ0-9eE., +\-]/.exec(path.d);
        if (bad) issues.push(`${loc}.p[${i}]: unsupported path character ${JSON.stringify(bad[0])} at ${bad.index}. Use absolute M L C Z or compile an SVG.`);
        bytes += bad ? Buffer.byteLength(path.d) : path.d.length;
        if (path.da?.length > 64 || path.da?.some(x => !Number.isFinite(x))) invalid(`p[${i}] needs at most 64 finite dash lengths`);
        if (['o','sw'].some(k => path[k] != null && !Number.isFinite(path[k]))) invalid(`p[${i}] has non-finite opacity or stroke width`);
      }
      // Every number run after the first needs at least one separator.
      // Avoid rescanning normal icons. Match the native treatment of exponents.
      if (bytes > 400000) invalid(`${bytes} path bytes exceed 400000. Split the artwork into layers`);
      else if (bytes + paths.length >= 80002) {
        let numbers = 0;
        for (const {d} of paths) {
          if (typeof d !== 'string') continue;
          let inNumber = false;
          for (let i = 0; i < d.length; i++) {
            const c = d.charCodeAt(i);
            const numeric = c === 46 || (c >= 48 && c <= 57);
            if (numeric && !inNumber) numbers++;
            inNumber = numeric;
          }
        }
        if (numbers > 40000) invalid(`${numbers} numeric runs exceed 40000. Split the artwork into layers`);
      }
    }
    walkWire(screen, label, screen.vecs);
    if (labels) for (const text of fixture.expectText) {
      if (!labels.has(text)) issues.push(`${label}: missing text ${JSON.stringify(text)}. Found ${JSON.stringify([...labels].slice(0, 12))}`);
    }
  }

  function walkWire(obj, loc, vecs) {
    if (obj === null || obj === undefined || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) walkWire(obj[i], `${loc}[${i}]`, vecs);
      return;
    }
    // A stepper without a custom label renders its value as visible text.
    if (obj.t === 'input' && obj.kind === 'stepper' && obj.label == null) {
      labels?.add(String(Number(obj.v ?? obj.min ?? 0)));
    }
    if (obj.t === 'text') {
      if (typeof obj.v === 'string') labels?.add(obj.v);
      checkText(obj.v, `${loc}.v`);
      checkText(obj.k, `${loc}.k`);
      if (Array.isArray(obj.spans)) walkWire(obj.spans, `${loc}.spans`, vecs);
    }
    if (typeof obj.badge === 'string') checkText(obj.badge, `${loc}.badge`);
    if (typeof obj.bdg === 'string') checkText(obj.bdg, `${loc}.bdg`);

    for (const nk of ['w', 'h', 'pad', 'px', 'py', 'r', 'op', 'rt', 'sc', 'sz', 'bw', 'min', 'max', 'step']) {
      const val = obj[nk];
      if (typeof val === 'number' && !Number.isFinite(val)) {
        issues.push(`${loc}.${nk}: non-finite number (${val})`);
      }
    }
    if (obj.t === 'canvas' && !parseCanvas(obj.cv)) {
      issues.push(`${loc}.cv: this <Canvas> draws nothing on the phones. Its viewBox needs a size, every path's d must be valid SVG path data, and a drawing holds at most 2000 shapes and 40000 numbers`);
    } else if (typeof obj.t === 'string' && obj.t.startsWith('cv.')) {
      issues.push(`${loc}: a Canvas shape (${obj.t}) outside a <Canvas> draws nothing`);
    }
    if (Array.isArray(obj.pts)) {
      for (let i = 0; i < obj.pts.length; i++) {
        if (typeof obj.pts[i] === 'number' && !Number.isFinite(obj.pts[i])) {
          issues.push(`${loc}.pts[${i}]: non-finite chart point`);
        }
      }
    }
    if (typeof obj.vec === 'string' && (!vecs || !(obj.vec in vecs))) {
      issues.push(`${loc}.vec: missing vector "${obj.vec}" in screen.vecs`);
    }
    for (const k of ['lead', 'peek', 'body', 'foot', 'head', 'tt', 'back', 'dialog', 'sheet', 'tb', 'pg', 'tabs', 'c', 'items', 'actions', 'label', 'title', 'hd', 'ft', 'ph', 'cm', 'sw', 'pop', 'as', 'l', 't', 'b']) {
      if (obj[k] !== undefined && obj[k] !== null && typeof obj[k] === 'object') {
        walkWire(obj[k], `${loc}.${k}`, vecs);
      }
    }
  }

  for (const screenId of list) {
    const bundlePath = path.join(bundlesDir, `${screenId}.js`);
    if (!fs.existsSync(bundlePath)) {
      issues.push(`${screenId}: missing bundle ${bundlePath}`);
      continue;
    }
    const code = fs.readFileSync(bundlePath, 'utf8');
    const fixturePath = fixturesDir ? path.join(fixturesDir, `${screenId}.json`) : '';
    const cases = fixturePath && fs.existsSync(fixturePath)
      ? (JSON.parse(fs.readFileSync(fixturePath, 'utf8')).cases ?? [{ name: 'default', facts: {} }])
      : [{ name: 'default', facts: {} }];

    // Reuse compiled bytecode, but keep a fresh global environment per case.
    let script;
    for (const c of cases) {
      totalCases++;
      const label = `${screenId}/${c.name}`;
      try {
        const sandbox = { globalThis: {} };
        sandbox.globalThis = sandbox;
        script ??= new vm.Script(code, { filename: bundlePath });
        script.runInNewContext(sandbox);
        const bundle = sandbox.__MATCH_BUNDLE__ || sandbox.__matchBundle;
        if (!bundle || typeof bundle.createSession !== 'function') {
          issues.push(`${label}: missing __MATCH_BUNDLE__.createSession`);
          continue;
        }
        const session = bundle.createSession();
        if (c.config) {
          for (const [k, v] of Object.entries(c.config)) session.setConfig(k, JSON.stringify(v));
        }
        session.update(JSON.stringify(c.facts ?? {}));
        if (Array.isArray(c.taps)) {
          for (const [i, tap] of c.taps.entries()) {
            const [action, arg] = tapPair(tap);
            const handled = session.tap(action, arg);
            if (c.strictTaps && !handled) {
              issues.push(`${label}: tap #${i + 1} ${JSON.stringify(action)} was unhandled or refused`);
            }
          }
        }
        if (Array.isArray(c.events) && session.event) {
          for (const ev of c.events) session.event(JSON.stringify(ev));
        }
        if (typeof c.clock === 'number' && c.clock > 0 && session.advance) {
          session.advance(c.clock);
        }

        const screen = session.screenObject ? session.screenObject(c.part ?? '') : JSON.parse(session.screenJson(c.part ?? ''));
        checkScreen(screen, c, label);

        const saved = session.stateJson ? session.stateJson() : '';
        if (saved && session.restore) {
          const s2 = bundle.createSession();
          if (c.config) {
            for (const [k, v] of Object.entries(c.config)) s2.setConfig(k, JSON.stringify(v));
          }
          s2.restore(saved);
          s2.update(JSON.stringify(c.facts ?? {}));
          const screen2 = s2.screenObject ? s2.screenObject(c.part ?? '') : JSON.parse(s2.screenJson(c.part ?? ''));
          checkScreen(screen2, c, `${label}[restored]`);
        }
      } catch (err) {
        issues.push(`${label}: runtime error: ${err?.message ?? err}`);
      }
    }
  }

  return { screens: list.length, totalCases, issues };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  let bundlesDir = '';
  let fixturesDir = '';
  const screens = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--bundles') bundlesDir = path.resolve(args[++i]);
    else if (args[i] === '--fixtures') fixturesDir = path.resolve(args[++i]);
    else screens.push(args[i]);
  }
  if (!bundlesDir) {
    console.error('Usage: node lint-wire.mjs --bundles <dir> [--fixtures <dir>] [screenId ...]');
    process.exit(1);
  }
  const { screens: count, totalCases, issues } = lintWire({ bundlesDir, fixturesDir, screens });
  if (issues.length > 0) {
    for (const msg of issues) console.error(`✗ ${msg}`);
    console.error(`\nlint-wire: ${issues.length} issue(s) across ${count} screens (${totalCases} cases)`);
    process.exit(1);
  }
  console.log(`✓ lint-wire: 0 issues across ${count} screens (${totalCases} fixture cases + state restore roundtrips)`);
}
