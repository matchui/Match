// "page-swap": a screen that turns itself into another page instead of pushing one.
//
// A `<Screen>` whose body, title and back button change when something is tapped looks like navigation in a still
// picture, and on a phone it blinks: no push, no swipe back, no predictive back, the scroll place lost. Pages belong
// in `<Screen pages={nav.pages({…})}>` (`usePages`), which the platform animates and pops.
//
// Two checks, both errors, so `match jsx` does not write the bundle:
//
// 1. The source (sourceSwaps): `<Screen onBack={page === 'home' ? undefined : back}>`, a back button that comes and
//    goes with a state holding a page's name. It needs no fixture, so a page opened by a network answer is found too.
// 2. The bundle (pageSwaps): every fixture case, and every tap that case offers. A tap that replaces most of the body
//    and leaves `pages` and the tab as they were is a swap when
//    - the root gains or loses its back button, or
//    - it keeps the back button under another title (page to page), or
//    - it has none, the title is another, and a tap there brings the first page back (a hand-made way back).
//    Signing in replaces the root for good, so it passes; so does a mode (select, edit) that keeps its body.
//
// Only taps are compared, never two fixtures: a host may well push one bundle twice with different facts.
// A screen that cannot move yet (its native host draws a single page) is named with its reason in match.config.json,
// `"pageSwap": { "<screen id>": "<why>" }`, and warns on every build.

import { settingsIssue } from './settings-rows.mjs';
import { viewportIssue } from './viewport.mjs';
import { floatingIssues } from './floating.mjs';
import { glassIssues } from './glass-layers.mjs';
import { statusShift } from './status-shift.mjs';

const PHONE = { w: 390, h: 844, scheme: 'light', locale: 'en', dynamicType: 'large', sizeClass: 'compact' };
/** Taps tried per case, so a long list stays quick: its rows do the same thing. */
const MOST = 80;

/** Every tap in a rendered screen, one of each kind: { a, arg, label }. */
export function tapsOf(screen) {
  const out = new Map();
  const add = (a, arg, label) => { if (typeof a === 'string' && a && !out.has(a + '\0' + arg)) out.set(a + '\0' + arg, { a, arg, label }); };
  add(screen.rf, '', 'Refresh');
  add(screen.ba, '', 'Back');
  for (const p of screen.pg ?? []) add(p.back, p.id ?? '', 'Back');
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if (typeof v.t === 'string' || typeof v.a === 'string') add(v.a, typeof v.arg === 'string' ? v.arg : '', wordsOf(v)[0] ?? '');
    for (const [k, x] of Object.entries(v)) if (k !== 'vecs' && x && typeof x === 'object') walk(x);
  };
  walk({ ...screen, vecs: undefined });
  return [...out.values()].slice(0, MOST);
}

/** What a person would read in some nodes. */
function wordsOf(v, out = []) {
  if (Array.isArray(v)) for (const x of v) wordsOf(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') { if (/^(v|s|k|al|ph|label|text|lit|x)$/.test(k) && x.length > 1) out.push(x); } else wordsOf(x, out);
  }
  return out;
}

/** Is most of what stood in `a` gone in `b`? */
function replaced(a, b) {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b));
  if (!x.size && !y.size) return false;
  let same = 0;
  for (const w of x) if (y.has(w)) same++;
  return same / Math.max(1, x.size + y.size - same) < 0.3;
}

const titleOf = (s) => JSON.stringify(s.tt ?? null);
const pageIds = (s) => (s.pg ?? []).map((p) => p.id).join('\0');

/** What one tap did: 'swap', 'maybe' (a swap if a tap there leads back) or null. Pure, on two rendered screens. */
export function swapped(before, after) {
  if (!before || !after || before.widget || after.widget) return null;
  if (pageIds(before) !== pageIds(after) || before.dialog || after.dialog || before.sheet || after.sheet) return null;
  // Switching tabs keeps a selection on both sides. Dropping the entire tab
  // shell to draw a handmade detail screen is not a tab switch.
  if (before.tab != null && after.tab != null && before.tab !== after.tab) return null;
  const from = before.pg?.at(-1) ?? before, to = after.pg?.at(-1) ?? after;
  const back = s => tapsOf({ body: s.body }).some(t => /^@?(back|goBack|navigateBack)(#\d+)?$/i.test(t.a) || /^back$/i.test(t.label));
  if (back(from) !== back(to) && replaced(from.body, to.body)) return 'swap';
  if ((before.tab ?? '') !== (after.tab ?? '')) return null;
  before = from;
  after = to;
  if (!replaced([before.lead, before.peek, before.body], [after.lead, after.peek, after.body])) return null;
  if (!before.ba !== !after.ba) return 'swap';
  if (titleOf(before) === titleOf(after)) return null;
  return before.ba ? 'swap' : 'maybe';
}

/** A session brought to a fixture case; null when the case does not replay here (jsx-dump reports that). */
function at(bundle, c) {
  const s = bundle.createSession();
  const raw = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  s.setConfig('env', JSON.stringify({ ...PHONE, ...(c.locale ? { locale: c.locale } : {}) }));
  for (const [k, v] of Object.entries(c.config ?? {})) if (k !== 'env') s.setConfig(k, raw(v));
  if (!s.update(JSON.stringify(c.facts ?? {}))) return null;
  const part = typeof c.part === 'string' ? c.part : '';
  s.screenJson(part);
  for (const t of c.taps ?? []) { s.tap(String(t[0] ?? ''), String(t[1] ?? '')); s.screenJson(part); }
  for (const e of c.events ?? []) s.event?.(JSON.stringify(e));
  return { tap: (a, arg) => s.tap(a, arg), screen: () => JSON.parse(s.screenJson(part)) };
}

// Probe only live editors on the visible surface. Switching between the native
// single-line and multiline controls loses selection and IME composition.
function editors(surface) {
  const fields = new Map();
  function visit(n) {
    if (n.t === 'input' && n.live && n.a && n.id && ['text', 'multiline'].includes(n.kind ?? 'text')) fields.set(n.id, n);
    n.c?.forEach(visit);
  }
  surface.body?.forEach(visit);
  surface.foot?.forEach(visit);
  return fields;
}

const visible = s => s.sheet ?? s.pg?.at(-1) ?? s;

/**
 * @param {{ createSession: Function }} bundle an evaluated bundle
 * @param {Array<object>} cases its fixture cases
 * @returns {{swaps: string[], shifts: string[], replacements: string[], viewports: string[], floating: string[], glass: string[], settings: string[]}}
 */
export function auditInteractions(bundle, cases) {
  const settings = new Set();
  const floating = new Set();
  const glass = new Set();
  const viewports = new Set();
  const shifts = new Map();
  const replacements = new Set();
  const found = new Map();
  for (const c of cases.length ? cases : [{ name: 'default' }]) {
    /** the screen after some taps on this case; null when it does not replay */
    const after = (...taps) => {
      try {
        const s = at(bundle, c);
        for (const t of taps) { s?.tap(t.a, t.arg); s?.screen(); }
        const screen = s?.screen() ?? null;
        const issue = viewportIssue(screen, PHONE);
        if (issue) viewports.add(issue + ` (case "${c.name ?? 'default'}")`);
        for (const f of floatingIssues(screen, PHONE)) floating.add(f);
        for (const g of glassIssues(screen)) glass.add(g);
        return screen;
      } catch { return null; }
    };
    const first = after();
    if (!first) {
      if (c.expectPages || 'expectSheet' in c) throw Error('Cannot replay page contract for ' + c.name);
      continue;
    }
    if ('expectSheet' in c && (first.sheet?.id ?? null) !== c.expectSheet) {
      found.set('sheet:' + c.name, 'case "' + c.name + '" expected sheet ' + c.expectSheet + ', got ' + (first.sheet?.id ?? 'none'));
    }
    if (Array.isArray(c.expectPages)) {
      const ids = (first.pg ?? []).map(p => p.id);
      if (JSON.stringify(ids) !== JSON.stringify(c.expectPages)) {
        found.set('pages:' + c.name, 'case "' + c.name + '" expected native pages ' + JSON.stringify(c.expectPages) + ', got ' + JSON.stringify(ids));
      }
      if (new Set(ids).size !== ids.length || first.pg?.some(p => !p.back || !p.id)) {
        found.set('back:' + c.name, 'case "' + c.name + '" needs unique page IDs and a back action for every page');
      }
    }
    const surface = visible(first);
    const issue = settingsIssue(surface);
    if (issue) settings.add(issue + ` (case "${c.name ?? 'default'}")`);
    const actions = tapsOf(surface);
    for (const [id, field] of editors(surface)) {
      const next = after({ a: field.a, arg: (field.v ?? '') + 'a'.repeat(100) });
      if (!next || visible(next).id !== surface.id) continue;
      const updated = editors(visible(next)).get(id);
      if (updated && (field.kind ?? 'text') !== (updated.kind ?? 'text')) {
        replacements.add(`Input "${id}" switches native controls while typing (case "${c.name ?? 'default'}"). Keep its kind stable to preserve focus and selection.`);
      }
    }
    // Probe the visible controls and the system back action. Screens underneath
    // a push are retained for navigation and cannot receive these taps.
    const taps = surface.back && typeof surface.back === 'string'
      ? [...actions, {a: surface.back, arg: surface.id ?? '', label: 'Back'}] : actions;
    for (const t of taps) {
      const next = after(t);
      const shift = next && actions.includes(t) && statusShift(first, next);
      if (shift && !shifts.has(shift)) shifts.set(shift, `${shift} (case "${c.name ?? 'default'}", tap "${t.label || t.a}")`);
      const kind = next && swapped(first, next);
      if (!kind) continue;
      const step = `"${nameOf(first)}" becomes "${nameOf(next)}"`;
      if (found.has(step)) continue;
      const returns = (s) => !!s && titleOf(s) === titleOf(first) && !replaced(first.body, s.body);
      if (kind === 'maybe' && !tapsOf(next).some((b) => returns(after(t, b)))) continue;
      found.set(step, `${step} in place (case "${c.name ?? 'default'}", tap "${t.label || t.a}")`);
    }
  }
  return { settings: [...settings], floating: [...floating], glass: [...glass], viewports: [...viewports], swaps: [...found.values()], shifts: [...shifts.values()], replacements: [...replacements] };
}

export function pageSwaps(bundle, cases) {
  return auditInteractions(bundle, cases).swaps;
}

const nameOf = (s) => visible(s).id || wordsOf(s.tt)[0] || s.tab || 'untitled';

/** The text of `{…}` from an opening brace on, without the braces. */
function braced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return '';
}

/**
 * `<Screen onBack>` that comes and goes with a state holding a page's name.
 * @param {string} text one source file
 * @returns {Array<{ line: number, code: string }>}
 */
export function sourceSwaps(text) {
  // a state that starts as a word is a place ("home"); one that starts as false is a mode (selecting)
  if (!/<Screen\b/.test(text)) return [];
  const places = new Set();
  for (const m of text.matchAll(/const \[\s*(\w+)\s*,[^\]]*\]\s*=\s*useState\b([^;\n]*)/g)) if (/['"`]\w/.test(m[2])) places.add(m[1]);
  const manual = [];
  // A local history array and a state-selected root is an explicit JS stack.
  // Detect this even if no fixture happens to open the destination.
  for (const m of text.matchAll(/\bset(?:Page|Route|Screen|Nav)?Stack\s*\(\s*\[\s*\.\.\.\s*\w+\s*,\s*(page|route|screen)\s*\]\s*\)/gi)) {
    if (/\bset(?:Page|Route|Screen)\s*\(/.test(text)) {
      manual.push({ line: text.slice(0, m.index).split('\n').length, code: m[0] });
    }
  }
  if (!places.size) return manual;
  const mentions = (s) => [...places].some((p) => new RegExp(`(?<![.\\w])${p}\\b`).test(s));
  // const root = page === 'home'
  for (let grew = true; grew;) {
    grew = false;
    for (const m of text.matchAll(/const (\w+)(?:\s*:\s*[^=;\n]+)?\s*=\s*([^;\n]*)/g)) {
      if (!places.has(m[1]) && /[!=]==|\.includes\(|\w\(\w+\)/.test(m[2]) && !/=>|\buse[A-Z]/.test(m[2]) && mentions(m[2])) { places.add(m[1]); grew = true; }
    }
  }
  const out = manual;
  for (const tag of text.matchAll(/<Screen\b/g)) {
    // the attributes, up to the tag's own ">"
    let i = tag.index, depth = 0;
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
      else if (text[i] === '>' && depth === 0) break;
    }
    const attrs = text.slice(tag.index, i);
    const back = attrs.match(/\bonBack=\{/);
    if (!back) continue;
    const code = braced(attrs, back.index + back[0].length - 1).trim();
    const test = code.match(/^([^?]*?)\?(?![?.])[\s\S]*\b(undefined|null)\b/)?.[1] ?? code.match(/^([\s\S]*?)&&/)?.[1];
    if (test && !test.includes('=>') && mentions(test)) out.push({ line: text.slice(0, tag.index + back.index).split('\n').length, code: `onBack={${code}}` });
  }
  return out;
}

export const HOW = `Push the page instead (docs: match/docs/NATIVE_UX.md, "Pages are pushed, never swapped"):
  const nav = usePages<{ detail: { id: string } }>();
  <Screen title={…} pages={nav.pages({ detail: (at, { id }) => <Page {...at} title={…}>…</Page> })}> … nav.push('detail', { id })
The platform then slides it in, swipes it back and keeps the scroll place.`;
