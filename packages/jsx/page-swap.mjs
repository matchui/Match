// "page-swap": a screen that turns itself into another page instead of pushing one.
//
// A `<Screen>` whose body, title and back button all change when something is tapped looks like navigation in a
// still picture, and on a phone it blinks: no push, no swipe back, no predictive back, the scroll place lost.
// Pages belong in `<Screen pages={<Page id onBack>…</Page>}>`, which the platform animates and pops.
//
// The check runs the bundle: every fixture case, and every tap that case offers. A tap that gives the root screen a
// back button it did not have (or takes it away), replaces most of the body, and leaves `pages` and the tab as they
// were is a page that was swapped in place: an error, and `match jsx` does not write the bundle. A tap that keeps the
// back button but replaces title and body is a warning (a quiz's next question looks the same from outside).
// Only taps are compared, never two fixtures: a host may well push one bundle twice with different facts.
//
// A screen that cannot be moved to pages yet is named in match.config.json, `"pageSwap": ["<screen id>"]`, and warns.

const PHONE = { w: 390, h: 844, scheme: 'light', locale: 'en', dynamicType: 'large', sizeClass: 'compact' };
/** Taps tried per case, so a long list stays quick: its rows do the same thing. */
const MOST = 80;

/** Every tap in a rendered screen, one of each kind: { a, arg, label }. */
export function tapsOf(screen) {
  const out = new Map();
  const add = (a, arg, label) => { if (typeof a === 'string' && a && !out.has(a + '\0' + arg)) out.set(a + '\0' + arg, { a, arg, label }); };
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

/** What one tap did: 'error', 'warning' or null. Pure, on two rendered screens. */
export function swapped(before, after) {
  if (!before || !after || before.widget || after.widget) return null;
  if (pageIds(before) !== pageIds(after) || (before.tab ?? '') !== (after.tab ?? '')) return null;
  if (!before.ba && !after.ba) return null;
  if (!replaced([before.lead, before.peek, before.body], [after.lead, after.peek, after.body])) return null;
  if (!before.ba !== !after.ba) return 'error';
  return titleOf(before) !== titleOf(after) ? 'warning' : null;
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

/**
 * @param {{ createSession: Function }} bundle an evaluated bundle
 * @param {Array<object>} cases its fixture cases
 * @returns {{ errors: string[], warnings: string[] }} one line per tap that swaps, each kind of swap once
 */
export function pageSwaps(bundle, cases) {
  const found = { error: new Map(), warning: new Map() };
  for (const c of cases.length ? cases : [{ name: 'default' }]) {
    let first;
    try { first = at(bundle, c)?.screen(); } catch { continue; }
    if (!first) continue;
    for (const t of tapsOf(first)) {
      let after;
      try {
        const s = at(bundle, c);
        s.tap(t.a, t.arg);
        after = s.screen();
      } catch { continue; }
      const kind = swapped(first, after);
      if (!kind) continue;
      const name = (s) => JSON.parse(titleOf(s)) ? wordsOf(s.tt)[0] ?? 'untitled' : 'untitled';
      const step = `"${name(first)}" becomes "${name(after)}"`;
      if (!found[kind].has(step)) found[kind].set(step, `${step} in place (case "${c.name ?? 'default'}", tap "${t.label || t.a}")`);
    }
  }
  return { errors: [...found.error.values()], warnings: [...found.warning.values()] };
}

export const HOW = 'Push it instead: keep the root <Screen> as it is and give it pages={<Page id="…" title onBack>…</Page>}, so the platform slides it in, swipes it back and keeps the scroll place (match/docs/NATIVE_UX.md, "Pages are pushed, never swapped").';
