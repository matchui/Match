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
import vm from 'node:vm';
import { isMain } from '../config/index.mjs';

const BAD_TEXT = /(\[object [A-Za-z]+\]|\bNaN\b|\bundefined\b|\bInfinity\b)/;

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

  function walkWire(obj, loc, vecs) {
    if (obj === null || obj === undefined || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) walkWire(obj[i], `${loc}[${i}]`, vecs);
      return;
    }
    if (obj.t === 'text') {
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
    for (const k of ['lead', 'peek', 'body', 'foot', 'head', 'back', 'dialog', 'sheet', 'tb', 'pg', 'tabs', 'c', 'items', 'actions', 'label', 'title', 'hd', 'ft', 'ph', 'cm', 'sw', 'pop', 'as', 'l', 't', 'b']) {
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

    for (const c of cases) {
      totalCases++;
      const label = `${screenId}/${c.name}`;
      try {
        const sandbox = { globalThis: {} };
        sandbox.globalThis = sandbox;
        vm.runInNewContext(code, sandbox);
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
          for (const tap of c.taps) {
            if (typeof tap === 'string') session.tap(tap, '');
            else if (Array.isArray(tap)) session.tap(String(tap[0] ?? ''), String(tap[1] ?? ''));
            else if (tap && typeof tap === 'object') session.tap(tap.action ?? tap.a ?? '', tap.arg ?? tap.x ?? '');
          }
        }
        if (Array.isArray(c.events) && session.event) {
          for (const ev of c.events) session.event(JSON.stringify(ev));
        }
        if (typeof c.clock === 'number' && c.clock > 0 && session.advance) {
          session.advance(c.clock);
        }

        const screen = session.screenObject ? session.screenObject(c.part ?? '') : JSON.parse(session.screenJson(c.part ?? ''));
        walkWire(screen, label, screen.vecs);

        const saved = session.stateJson ? session.stateJson() : '';
        if (saved && session.restore) {
          const s2 = bundle.createSession();
          if (c.config) {
            for (const [k, v] of Object.entries(c.config)) s2.setConfig(k, JSON.stringify(v));
          }
          s2.restore(saved);
          s2.update(JSON.stringify(c.facts ?? {}));
          const screen2 = s2.screenObject ? s2.screenObject(c.part ?? '') : JSON.parse(s2.screenJson(c.part ?? ''));
          walkWire(screen2, `${label}[restored]`, screen2.vecs);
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
