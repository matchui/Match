#!/usr/bin/env node
// Native-UX lint (docs/NATIVE_UX.md): patterns in Match JSX screens and in the iOS hosts that make an
// app feel less native. Findings are { rule, file, line, message }.
//
//   node packages/dev/native-ux.mjs --root <app> [--screens dir] [--swift dir,dir] [--hosts A,B]
//                                   [--glass modifier,…] [--baseline file] [--update]
//
// Rules: inline-confirm, fake-chrome, fake-glass (JSX); host-glass-wrapper, custom-popup-shell,
// destructive-role, host-card-wrapper (Swift). Known debt goes in a baseline of "rule file" lines that may only shrink.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function walk(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'Generated' && e.name !== 'node_modules') walk(p, ext, out); }
    else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

/**
 * Every finding, baseline not applied.
 * opts: root; screens (JSX dir); swift (dirs of host code); hosts (names of the views that host a
 * Match screen); glass (names of the app's glass modifiers); popupShell { name, allow: [file suffix] }
 * (the app's one popup shell; null skips the rule).
 */
/** Every finding, baseline not applied: { rule, file, line, message }. */
export function findNativeUX({ root, screens = 'match-screens/screens', swift = [], hosts = ['MatchHostView', 'MUFragment'], pageHosts = ['MatchPageController'], popupShell = null, glass = ['glassEffect'] }) {
  const pageHostRe = new RegExp('\\b(' + pageHosts.join('|') + ')\\s*<');
  const hostRe = new RegExp('\\b(' + hosts.join('|') + ')\\(');
  const glassRe = new RegExp('\\.(' + glass.join('|') + ')\\(|\\.background\\(\\s*\\.(ultraThin|thin|regular|thick)Material');
  const out = [];
  const add = (rule, abs, line, message) => out.push({ rule, file: path.relative(root, abs).replaceAll(path.sep, '/'), line, message });

  // JSX screens
  for (const f of walk(path.join(root, screens), ['.tsx'])) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((l, i) => {
      // 1. A confirmation step kept in screen state is an inline confirm card. Declare <Dialog>:
      //    the host shows the system alert. (State that only opens a <Dialog> must not be named confirm*.)
      const m = l.match(/const \[(confirm\w*),/i);
      const inline = m && lines.some((x, k) => new RegExp('(^|[^!\\w])' + m[1] + '\\s*(\\?|&&)\\s*\\(?\\s*$').test(x)
        && !/<Dialog|^\s*\/\//.test(lines.slice(k + 1, k + 3).join(' ').trim().slice(0, 12) + (lines[k + 1] || '') + (/^\s*\/\//.test(lines[k + 1] || '') ? lines[k + 2] : '')));
      if (inline) {
        add('inline-confirm', f, i + 1, `\`${m[1]}\` drives an inline confirmation; confirm with <Dialog> (a native alert) instead.`);
      }
      // 2. Chrome the OS owns is never drawn in JSX.
      if (/<(Row|Stack|Col|Box)[^>]*\bid="(tab_?bar|nav_?bar|toolbar|status_?bar)"/i.test(l)) {
        add('fake-chrome', f, i + 1, 'Tab bars, navigation bars and toolbars belong to the native shell (Screen title/toolbar/tabs), not to a JSX row.');
      }
      // 2b. A back arrow beside a title is a hand-made navigation bar (two backs and two titles
      //     under the host's bar). A page is pushed (usePages) and the platform's bar draws both.
      const btnEnd = /<Button\b/.test(l) ? lines.findIndex((x, k) => k >= i && k < i + 12 && /\/>|<\/Button>/.test(x)) : -1;
      const btn = btnEnd >= 0 ? lines.slice(i, btnEnd + 1).join(' ') : '';
      if (/\bicon="(arrow-left|chevron-left|chevron-back|arrow-back)"/.test(btn)
        && lines.slice(btnEnd + 1, btnEnd + 4).some((x) => /<Text\b[^>]*\bstyle="(title|headline|large)"/.test(x))) {
        add('fake-chrome', f, i + 1, 'A back button beside a title is a hand-made navigation bar; open the page with usePages (<Page title>) and the platform draws its bar. Only a screen that a native host opened has <Screen onBack>.');
      }
      // 3. Glass is asked for by name, not imitated with a translucent fill.
      if (/bg="(#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})|rgba\()/.test(l) && /backdropBlur=/.test(l)) {
        add('fake-glass', f, i + 1, 'A translucent fill with backdropBlur imitates glass; use surface="glass" (or "glass-tint").');
      }
    });
  }

  // iOS hosts
  for (const f of swift.flatMap((d) => walk(path.join(root, d), ['.swift']))) {
    const rel = path.relative(root, f).replaceAll(path.sep, '/');
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      // 4b. A host that gives its Match screen the navigation bar (chrome: .navigationBar) lets the
      //     screen's <Screen title> name it; a title of its own there is a second title.
      if (i === 0) {
        const chromeAt = lines.map((x, k) => (/chrome:\s*\.navigationBar/.test(x) ? k : -1)).filter((k) => k >= 0);
        // The same view: a title within 60 lines of where its screen is given the bar.
        const own = lines.findIndex((x, k) => /\.navigationTitle\(/.test(x) && !/^\s*\/\//.test(x) && chromeAt.some((c) => Math.abs(c - k) <= 60));
        if (own >= 0) {
          add('double-title', f, own + 1, 'This host gives its Match screen the navigation bar (chrome: .navigationBar); the screen\'s <Screen title> names it, so drop this navigationTitle.');
        }
      }
      // 4c. A UIKit controller holding a Match page: the screen draws its own card (Card,
      //     GlassCard), so a shadow or rounded corners the controller adds are a second frame
      //     around it, offset by its padding. Each such line is reported.
      if (i === 0 && pageHosts.length && lines.some((x) => pageHostRe.test(x))) {
        // The views around the page: the one its view is added to, and that one's parent.
        const text = lines.join('\n');
        const pages = [...text.matchAll(new RegExp('(?:let|var)\\s+(\\w+)\\s*(?::\\s*|=\\s*)(?:' + pageHosts.join('|') + ')\\s*<', 'g'))].map((m) => m[1]);
        const holders = new Set();
        for (const p of pages) for (const m of text.matchAll(new RegExp('(?:self\\.)?(\\w+)\\.addSubview\\(\\s*(?:self\\.)?' + p + '\\.view\\s*\\)', 'g'))) holders.add(m[1]);
        for (const h of [...holders]) for (const m of text.matchAll(new RegExp('(?:self\\.)?(\\w+)\\.addSubview\\(\\s*(?:self\\.)?' + h + '\\s*\\)', 'g'))) holders.add(m[1]);
        const frameRe = holders.size ? new RegExp('(?:^|[^\\w.])(?:self\\.)?(' + [...holders].join('|') + ')\\.layer\\.(shadowOpacity|shadowRadius|shadowPath|cornerRadius)\\s*=') : null;
        lines.forEach((x, k) => {
          if (/^\s*\/\//.test(x)) return;
          if (frameRe?.test(x) && !/=\s*0(\.0)?\s*$/.test(x)) {
            add('host-card-wrapper', f, k + 1, 'This controller hosts a Match page that draws its own card; a shadow or corner radius here frames it twice. Let the screen\'s Card/GlassCard draw the card.');
          }
        });
      }
      // 4a. The navigation bar puts every toolbar item on its own glass: glass inside one (or a
      //     view that draws its own glass, such as a glass back button) is a button in a button.
      if (/\bToolbarItem(Group)?\s*\(/.test(l)) {
        let depth = 0, started = false;
        for (let j = i; j < lines.length && j < i + 30; j++) {
          const s = lines[j].replace(/"(?:[^"\\]|\\.)*"/g, '');
          if (j > i && (glassRe.test(s) || /\b(MatchBackButton|GlassIconButton|OTGlassButton)\b/.test(s))) {
            add('toolbar-glass', f, j + 1, 'A toolbar item already sits on the bar\'s glass; a glass view inside it draws a second button. Use a plain Image/Label.');
            break;
          }
          for (const ch of s) { if (ch === '{' || ch === '(') { depth++; started = true; } else if (ch === '}' || ch === ')') depth--; }
          if (started && depth <= 0) break;
        }
      }
      // 4. A Match screen draws its own surfaces: no glass or material wrapped around its host.
      if (hostRe.test(l) && !/^\s*\/\//.test(l) && !/\b(struct|class|init|func)\b/.test(l)) {
        let depth = 0, j = i, started = false;
        for (; j < lines.length && j < i + 80; j++) {
          for (const ch of lines[j].replace(/"(?:[^"\\]|\\.)*"/g, '')) {
            if (ch === '(' || ch === '{') { depth++; started = true; }
            else if (ch === ')' || ch === '}') depth--;
          }
          if (started && depth <= 0) break;
        }
        for (let k = j + 1; k < lines.length && /^\s*(\.|\/\/)/.test(lines[k]); k++) {
          if (glassRe.test(lines[k])) {
            add('host-glass-wrapper', f, k + 1, 'Glass or material around a Match host doubles the surface the screen draws itself; put surface="glass" in the JSX.');
          }
        }
      }
      // 5. One popup shell.
      if (popupShell && /\.presentationBackground\(\.clear\)/.test(l) && !popupShell.allow.some((a) => rel.endsWith(a))) {
        add('custom-popup-shell', f, i + 1, `A hand-built transparent cover is a second popup style; present content in ${popupShell.name}.`);
      }
      // 6. A destructive button inside an alert or dialog carries the destructive role.
      if (/Button\(\s*\w*\(?"[\w.]*\b(delete|discard|remove)\w*"\)?\s*\)\s*\{/i.test(l)) {
        add('destructive-role', f, i + 1, 'A delete/discard/remove button needs role: .destructive so the system styles and places it.');
      }
    }
  }
  return out;
}

/** New findings (not in the baseline) plus stale baseline lines, as { rule, file, message }. */
export function checkNativeUX(opts) {
  const { baseline, docs = 'docs/NATIVE_UX.md' } = opts;
  const known = new Set(baseline && fs.existsSync(baseline) ? JSON.parse(fs.readFileSync(baseline, 'utf8')) : []);
  const all = findNativeUX(opts);
  const seen = new Set(all.map((f) => `${f.rule} ${f.file}`));
  const out = all.filter((f) => !known.has(`${f.rule} ${f.file}`))
    .map((f) => ({ rule: `native-ux:${f.rule}`, file: `${f.file}:${f.line}`, message: `${f.message} See ${docs}.` }));
  for (const k of known) if (!seen.has(k)) out.push({ rule: 'native-ux:stale-baseline', file: path.relative(opts.root, baseline), message: `"${k}" is fixed: remove it from the baseline (--update).` });
  return out;
}

export function updateNativeUXBaseline(opts) {
  const keys = [...new Set(findNativeUX(opts).map((f) => `${f.rule} ${f.file}`))].sort();
  fs.writeFileSync(opts.baseline, JSON.stringify(keys, null, 2) + '\n');
  return keys.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  const list = (n) => arg(n)?.split(',').filter(Boolean);
  const opts = { root: path.resolve(arg('root') || '.'), baseline: arg('baseline') && path.resolve(arg('baseline')) };
  for (const k of ['swift', 'hosts', 'glass']) if (list(k)) opts[k] = list(k);
  if (arg('screens')) opts.screens = arg('screens');
  if (process.argv.includes('--update') && opts.baseline) {
    console.log(`native-ux: baseline has ${updateNativeUXBaseline(opts)} known item(s)`);
  } else {
    const v = checkNativeUX(opts);
    for (const x of v) console.log(`[${x.rule}] ${x.file}: ${x.message}`);
    console.log(v.length ? `native-ux: ${v.length} violation(s)` : 'native-ux: ok');
    process.exit(v.length ? 1 : 0);
  }
}
