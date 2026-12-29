#!/usr/bin/env node
// Generic Match UX & Exitability Audit
// Verifies that every rendered screen, pushed page, sheet (especially full-screen covers),
// and dialog has a working exit path, adequate tap targets, and clean navigation invariants.
//
// Usage:
//   node match/bin/match.mjs ux-audit [screen ...]
//   or import { auditScreenUX } from '../match/packages/dev/ux-audit.mjs'

import { nativeControlIssues } from './native-controls.mjs';
import { readNativeIgnores } from './native-ignores.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { tapPair } from './fixture-taps.mjs';
import { auditInputKeyboards, auditLayoutOverlaps } from './design-audit.mjs';
import { STATUS_HINT } from '../jsx/status-shift.mjs';
import { viewportIssue } from '../jsx/viewport.mjs';
import { auditInteractions } from '../jsx/page-swap.mjs';
import { auditFeel } from '../jsx/native-feel.mjs';
import { loadMatchConfig } from '../config/index.mjs';

function walkNodes(nodes, visit) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    visit(n);
    if (Array.isArray(n.c)) walkNodes(n.c, visit);
    if (Array.isArray(n.children)) walkNodes(n.children, visit);
    if (Array.isArray(n.items)) walkNodes(n.items, visit);
  }
}

function collectActions(nodes) {
  const actions = [];
  walkNodes(nodes, (n) => {
    const act = n.a || n.action;
    if (act) actions.push({ action: act, arg: n.arg || '', node: n });
  });
  return actions;
}

/**
 * Pure static + structural UX audit on one rendered MatchScreen wire object.
 * Returns { errors: Array<{rule, message}>, warnings: Array<{rule, message}> }.
 */
export function auditScreenUX(screen, env, ignored) {
  const errors = [];
  const warnings = [];
  if (!screen || typeof screen !== 'object') return { errors, warnings };

  for (const { rule, message, severity } of nativeControlIssues(screen, ignored)) {
    (severity === 'error' ? errors : warnings).push({rule, message});
  }

  // 1. Pushed pages must declare an onBack handler so swipe-back / back button can pop them.
  const pages = Array.isArray(screen.pg) ? screen.pg : Array.isArray(screen.pages) ? screen.pages : [];
  for (const pg of pages) {
    const back = pg.back || pg.backAction;
    if (!back) {
      errors.push({
        rule: 'page-no-back',
        message: `Pushed page "${pg.id || '?'}" has no onBack handler — user cannot cleanly exit it.`,
      });
    }
  }

  // 2. Sheets must be exitable. Full-screen covers (`cv: true`) and `dismissDisabled` sheets
  //    cannot be swiped down, so they MUST contain at least one tappable control inside body/foot.
  const sheet = screen.sheet;
  if (sheet && typeof sheet === 'object') {
    const message = viewportIssue(screen, env);
    if (message) errors.push({ rule: 'viewport-tools', message });
    const isCover = sheet.cv === true || sheet.cover === true;
    const noSwipe = isCover || sheet.dd === true || sheet.dismissDisabled === true;
    const sheetNodes = [...(sheet.body || []), ...(sheet.foot || [])];
    const actions = collectActions(sheetNodes);
    if (!sheet.dismiss) {
      errors.push({
        rule: 'sheet-no-dismiss',
        message: `Sheet "${sheet.id || '?'}" has no onDismiss handler — dismissing it will desync state.`,
      });
    }
    if (noSwipe && actions.length === 0) {
      errors.push({
        rule: 'sheet-no-exit',
        message: `Full-screen/locked sheet "${sheet.id || '?'}" has zero tappable controls — user is trapped.`,
      });
    }
  }

  // 3. Dialogs must have at least one action and a dismiss handler.
  const dialog = screen.dialog;
  if (dialog && typeof dialog === 'object') {
    const acts = Array.isArray(dialog.actions) ? dialog.actions : [];
    if (acts.length === 0) {
      errors.push({
        rule: 'dialog-no-exit',
        message: `Dialog "${dialog.id || '?'}" has no action buttons.`,
      });
    }
    if (!dialog.dismiss) {
      warnings.push({
        rule: 'dialog-no-dismiss',
        message: `Dialog "${dialog.id || '?'}" has no onDismiss handler.`,
      });
    }
  }

  // 4. Floating tab accessory (iOS 26 UITabAccessory) height budget check:
  //    When a tabbed screen sets `footFloat` (`ff: true`), `foot` mounts inside the ~48pt
  //    system UITabAccessory capsule. Content taller than 44pt clips or overflows vertically.
  const hasTabs = Array.isArray(screen.tabs) && screen.tabs.length > 0;
  const footFloat = screen.ff === true || screen.footFloat === true;
  if (hasTabs && footFloat && Array.isArray(screen.foot) && screen.foot.length > 0) {
    const estimateNodeHeight = (n) => {
      if (!n || typeof n !== 'object') return 0;
      if (typeof n.h === 'number') return n.h;
      const py = typeof n.py === 'number' ? n.py * 2 : typeof n.p === 'number' ? n.p * 2 : 0;
      const kids = Array.isArray(n.c) ? n.c : Array.isArray(n.children) ? n.children : [];
      if (!kids.length) return py;
      if (n.t === 'row') {
        return py + Math.max(0, ...kids.map(estimateNodeHeight));
      }
      const gap = typeof n.gap === 'number' ? n.gap : 0;
      return py + kids.reduce((sum, k) => sum + estimateNodeHeight(k), 0) + Math.max(0, kids.length - 1) * gap;
    };
    for (const fNode of screen.foot) {
      const estH = estimateNodeHeight(fNode);
      if (estH > 44) {
        errors.push({
          rule: 'floating-foot-overflow',
          message: `Floating tab accessory foot estimates ${estH}pt tall (> 44pt safe height inside iOS 26 UITabAccessory capsule) — reduce child heights or padY.`,
        });
      }
    }
  }

  // 5. Tap-target size check: interactive nodes with explicit w or h < 30pt are hard to tap.
  const allTrees = [
    ...(screen.body || []),
    ...(screen.foot || []),
    ...(sheet ? [...(sheet.body || []), ...(sheet.foot || [])] : []),
    ...pages.flatMap((p) => [...(p.body || []), ...(p.foot || [])]),
  ];
  walkNodes(allTrees, (n) => {
    // A drawing says nothing to VoiceOver or TalkBack by itself.
    if (n.t === 'canvas' && !n.al && !n.ahl) {
      warnings.push({
        rule: 'canvas-no-label',
        message: `Canvas${n.id ? ` "${n.id}"` : ''} has no a11yLabel — say what the drawing shows, or set a11yHidden when the text beside it already does.`,
      });
    }
    const hasTap = !!(n.a || n.action);
    if (!hasTap) return;
    const w = typeof n.w === 'number' ? n.w : null;
    const h = typeof n.h === 'number' ? n.h : null;
    if ((w !== null && w < 30) || (h !== null && h < 30)) {
      warnings.push({
        rule: 'tap-target-small',
        message: `Interactive ${n.t || 'node'} has tight dimensions (${w ?? 'auto'}×${h ?? 'auto'}pt; recommend ≥ 36pt).`,
      });
    }
  });

  // 6. Home Screen / Lock Screen Widget constraints (when `screen.widget` is present).
  if (screen.widget && typeof screen.widget === 'object') {
    const wAudit = auditWidgetUX(screen);
    errors.push(...wAudit.errors);
    warnings.push(...wAudit.warnings);
  }

  return { errors, warnings };
}

const WIDGET_UNSUPPORTED_PRIMITIVES = new Set(['input', 'toggle', 'list', 'slot', 'canvas']);

/**
 * Audit a rendered Match widget wire object for iOS WidgetKit and Android AppWidget constraints.
 */
export function auditWidgetUX(screen) {
  const errors = [];
  const warnings = [];
  if (!screen || typeof screen !== 'object') return { errors, warnings };

  if (screen.sheet) {
    errors.push({ rule: 'widget-unsupported-chrome', message: 'Widgets cannot present sheets.' });
  }
  if (screen.dialog) {
    errors.push({ rule: 'widget-unsupported-chrome', message: 'Widgets cannot present dialogs.' });
  }
  if (Array.isArray(screen.tabs) && screen.tabs.length > 0) {
    errors.push({ rule: 'widget-unsupported-chrome', message: 'Widgets cannot use tab bars.' });
  }
  if (Array.isArray(screen.pg) && screen.pg.length > 0) {
    errors.push({ rule: 'widget-unsupported-chrome', message: 'Widgets cannot push navigation pages.' });
  }

  let hasDeepLink = !!(screen.widget && typeof screen.widget.url === 'string' && screen.widget.url.length > 0);
  walkNodes(screen.body || [], (n) => {
    if (WIDGET_UNSUPPORTED_PRIMITIVES.has(n.t)) {
      errors.push({
        rule: 'widget-unsupported-primitive',
        message: `Widget contains unsupported primitive "${n.t}" — iOS WidgetKit and Android AppWidget only support stack, row, text, button, image, chart, spacer, and divider.`,
      });
    }
    if ((typeof n.lu === 'string' && n.lu.length > 0) || (typeof n.href === 'string' && n.href.length > 0)) {
      hasDeepLink = true;
    }
  });

  if (!hasDeepLink) {
    warnings.push({
      rule: 'widget-missing-url',
      message: 'Widget defines no root `url` or child `url`/`href` — tapping the widget will have no deep-link destination.',
    });
  }

  const bytes = Buffer.byteLength(JSON.stringify(screen), 'utf8');
  if (bytes > 65536) {
    errors.push({
      rule: 'widget-payload-size',
      message: `Widget wire payload is ${bytes} bytes (> 64 KB budget for WidgetKit / Android Binder IPC).`,
    });
  } else if (bytes > 24576) {
    warnings.push({
      rule: 'widget-payload-size',
      message: `Widget wire payload is ${bytes} bytes (> 24 KB recommended budget).`,
    });
  }

  return { errors, warnings };
}

/**
 * Interactive exitability check: replays tapping exit/dismiss handlers on any
 * presented sheet, cover, dialog, or pushed page to prove it actually exits or emits a dismiss command.
 */
export function verifyInteractiveExits(bundle, facts, env) {
  const errors = [];
  const create = () => {
    const s = bundle.createSession(JSON.stringify({ env }));
    s.update(JSON.stringify(facts || {}));
    return s;
  };

  const s0 = create();
  const screen0 = JSON.parse(s0.screenJson());

  // Verify sheet exitability (especially full-screen cover sheets)
  if (screen0.sheet) {
    const sh = screen0.sheet;
    const isCover = sh.cv === true || sh.cover === true;
    const noSwipe = isCover || sh.dd === true || sh.dismissDisabled === true;
    if (noSwipe) {
      const actions = collectActions([...(sh.body || []), ...(sh.foot || [])]);
      // Fullscreen controls can be collapsed. Try newly revealed actions
      // one level deep, replaying from a fresh, rendered session each time.
      const exits = (steps) => {
        const probe = create();
        let after = JSON.parse(probe.screenJson());
        for (const act of steps) {
          probe.tap(act.action, act.arg);
          after = JSON.parse(probe.screenJson());
          const cmds = JSON.parse(probe.commandsJson() || '[]');
          if (!after.sheet || after.sheet.id !== sh.id || cmds.some(c => /dismiss|close|back|cancel|pop|exit/i.test(c.c || ''))) return true;
        }
        if (steps.length === 2) return false;
        const revealed = collectActions([...(after.sheet.body || []), ...(after.sheet.foot || [])]);
        return revealed.some(a => !actions.some(b => b.action === a.action && b.arg === a.arg) && exits([...steps, a]));
      };
      const canExit = actions.some(act => exits([act]));
      if (!canExit) {
        errors.push({
          rule: 'sheet-unexitable',
          message: `Full-screen/locked sheet "${sh.id}" could not be dismissed by any tappable control inside it.`,
        });
      }
    }
  }

  // Verify pushed page exitability
  const pages = Array.isArray(screen0.pg) ? screen0.pg : [];
  for (const pg of pages) {
    const back = pg.back || pg.backAction;
    if (!back) continue;
    const probe = create();
    probe.tap(back, pg.id || '');
    const after = JSON.parse(probe.screenJson());
    const cmds = JSON.parse(probe.commandsJson() || '[]');
    const afterPages = Array.isArray(after.pg) ? after.pg : [];
    const popped = !afterPages.some((p) => p.id === pg.id);
    const emittedBack = cmds.some((c) => /pop|back|close|dismiss/i.test(c.c || ''));
    if (!popped && !emittedBack) {
      errors.push({
        rule: 'page-unexitable',
        message: `Pushed page "${pg.id}" onBack handler neither popped the page nor emitted a pop/back command.`,
      });
    }
  }

  return errors;
}

function loadBundle(bundlePath) {
  const code = fs.readFileSync(bundlePath, 'utf8');
  const ctx = vm.createContext({ globalThis: {}, console });
  ctx.globalThis = ctx;
  vm.runInContext(code, ctx);
  return ctx.__MATCH_BUNDLE__ || ctx.__matchBundle;
}

async function runCli() {
  const layoutCases = new Map([[390, []]]);
  const cfg = loadMatchConfig();
  const filter = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const bundlesDir = cfg.bundlesOut;
  const fixturesDir = cfg.fixtures;

  const files = fs.readdirSync(bundlesDir).filter((f) => f.endsWith('.js')).sort();
  for (const id of filter) {
    if (!files.includes(id + '.js')) throw new Error('No compiled bundle for ' + id + '. Run match jsx first.');
  }
  let totalCases = 0;
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const file of files) {
    const id = file.replace(/\.js$/, '');
    if (filter.length && !filter.includes(id)) continue;
    const bundle = loadBundle(path.join(bundlesDir, file));
    const ignored = readNativeIgnores(cfg.screens, id);
    const reported = new Set();
    const fixPath = path.join(fixturesDir, `${id}.json`);
    const cases = fs.existsSync(fixPath)
      ? (JSON.parse(fs.readFileSync(fixPath, 'utf8')).cases || [])
      : [{ name: 'default', facts: {} }];

    const allowed = !!cfg.raw.pageSwap?.[id];
    const { swaps, shifts, replacements, floating, glass } = auditInteractions(bundle, cases);
    const fixedBar = !!cfg.raw.floatingChrome?.[id];
    for (const issue of floating) {
      console.log(`\n${id}\n  ${fixedBar ? 'WARN' : 'FAIL'} [floating-chrome] ${issue}`);
      if (fixedBar) totalWarnings++; else totalErrors++;
    }
    for (const issue of glass) {
      console.log(`\n${id}\n  FAIL [glass-on-glass] ${issue}`);
      totalErrors++;
    }
    for (const issue of replacements) {
      console.log(`\n${id}\n  FAIL [live-input-replaced] ${issue}`);
      totalErrors++;
    }
    for (const shift of shifts) {
      console.log(`\n${id}\n  FAIL [status-layout-shift] ${shift}. ${STATUS_HINT}`);
      totalErrors++;
    }
    for (const s of swaps) {
      console.log(`\n${id}\n  ${allowed ? 'WARN' : 'FAIL'} [page-swap] ${s}`);
      if (allowed) totalWarnings++; else totalErrors++;
    }

    for (const f of auditFeel(bundle, cases, ignored)) {
      console.log(`\n${id} · ${f.caseName}\n  WARN [${f.rule}] ${f.message}`);
      totalWarnings++;
    }

    for (const c of cases) {
      totalCases++;
      const env = { w: 390, h: 844, scheme: 'light', locale: 'en', dynamicType: 'large', sizeClass: 'compact' };
      const part = c.part ?? '';
      const errors = [], warnings = [], seen = new Set();
      function check(screen, viewport) {
        const result = auditScreenUX(screen, viewport, ignored);
        for (const [issues, output] of [[result.errors, errors], [result.warnings, warnings]]) {
          for (const issue of issues) {
            // Repeat layout errors per case, but report the first example of
            // each shared native-control pattern once per screen.
            const scope = /^(logo-header|native-button|native-toggle|native-choice|native-tab-bar)$/.test(issue.rule) ? reported : seen;
            const key = issue.rule + ':' + issue.message;
            if (!scope.has(key)) output.push(issue);
            scope.add(key);
          }
        }
      }
      const replay = (width) => {
        const viewport = { ...env, w: width };
        const s = bundle.createSession(JSON.stringify({ env: viewport }));
        s.setConfig?.('env', JSON.stringify(viewport));
        for (const [key, value] of Object.entries(c.config ?? {})) {
          if (key !== 'env') s.setConfig?.(key, typeof value === 'string' ? value : JSON.stringify(value));
        }
        s.update(JSON.stringify(c.facts || {}));
        check(JSON.parse(s.screenJson(part)), viewport);
        for (const tap of c.taps ?? []) {
          s.tap(...tapPair(tap));
          s.screenJson(part);
        }
        for (const event of c.events ?? []) s.event(JSON.stringify(event));
        if (c.clock && s.advance) s.advance(c.clock);
        const screen = JSON.parse(s.screenJson(part));
        if (!layoutCases.has(width)) layoutCases.set(width, []);
        layoutCases.get(width).push({ name: `${id} · ${c.name}`, screen });
        check(screen, viewport);
      };
      replay(env.w);
      for (const width of new Set(c.auditWidths ?? [])) {
        if (!Number.isInteger(width) || width < 1 || width > 4096) throw Error('Invalid audit width ' + width);
        if (width !== env.w) replay(width);
      }
      const replayErrors = verifyInteractiveExits(bundle, c.facts || {}, env);
      const allErrors = [...errors, ...replayErrors];

      if (allErrors.length || warnings.length) {
        console.log(`\n${id} · ${c.name}`);
        for (const e of allErrors) console.log(`  FAIL [${e.rule}] ${e.message}`);
        for (const w of warnings) console.log(`  WARN [${w.rule}] ${w.message}`);
      }
      totalErrors += allErrors.length;
      totalWarnings += warnings.length;
    }
  }

  if (process.platform === 'darwin' && process.arch === 'arm64') {
    const { renderIOS } = await import('./ios-catalyst/runner.mjs');
    const issues = await auditInputKeyboards(layoutCases.get(390), renderIOS);
    for (const [width, probes] of layoutCases) {
      issues.push(...await auditLayoutOverlaps(probes, renderIOS, width));
    }
    for (const issue of issues) {
      console.log(`\n${issue.name}\n  FAIL ${issue.message}`);
      totalErrors++;
    }
  } else console.log('Skipped native keyboard and overlap audits (requires Apple silicon and Xcode).');
  console.log(`\nux-audit: ${totalCases} case(s) checked — ${totalErrors} error(s), ${totalWarnings} warning(s)`);
  if (totalErrors > 0) process.exit(1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) await runCli();
