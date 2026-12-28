// What makes a first version feel like a web page in an app's clothes, read from the rendered screen. Warnings only:
// `match jsx` prints them on every build and `match ux-audit` lists them. Why, and what to do instead:
// docs/NATIVE_UX.md, "Native feel the first time".
import { tapPair } from '../dev/fixture-taps.mjs';

export const FEEL_RULES = ['scheme-unset', 'scheme-contrast', 'title-repeats-tab', 'label-repeats-placeholder', 'sheet-wide-destructive', 'handmade-tab-bar', 'tab-unnamed'];

const kids = (n) => (Array.isArray(n?.c) ? n.c : []);
const words = (t) => String(typeof t === 'string' ? t : t?.v ?? t?.d ?? t?.k ?? '').trim();
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// The engines' own colours, for a tone the bundle's theme leaves out. Tones the system resolves (dim) are not judged.
const FIXED = { green: '#33C759', amber: '#FFB800', orange: '#FF9400', red: '#FF453B', blue: '#0A85FF', violet: '#B052DE', slate: '#8F949E' };
// In light mode the engines (`MU.ink`, `MV.ink`) write words and draw icons in these darker values of the same tones, so they read on white
// and on a soft fill of their own; a fill keeps FIXED. A tone the theme sets is used as it is, for both.
const LIGHT_INK = { green: '#17702F', amber: '#8F5200', orange: '#B03C00', red: '#C00018', blue: '#0058C4', violet: '#8A3DB3', slate: '#5F646E' };
const BASE = {
  light: { background: '#FFFFFF', raised: '#FFFFFF', ink: '#000000' },
  dark: { background: '#000000', raised: '#1C1C1E', ink: '#FFFFFF' },
};

/** [r, g, b, a] of a hex colour or a tone's name; null when it cannot be told (a gradient, a system colour). */
function rgba(raw, tones) {
  if (typeof raw !== 'string') return null;
  const hex = (raw.startsWith('#') ? raw : tones[raw === 'primary' ? 'ink' : raw] ?? '').match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (!hex) return null;
  const n = parseInt(hex[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255, hex[2] ? parseInt(hex[2], 16) / 255 : 1];
}
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
function light(c) {
  const [r, g, b] = c.map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

/** Text that disappears into what is behind it, in the mode the screen was rendered for. */
function contrast(surface, tones, inks, scheme, add) {
  const look = (n, under) => {
    if (!n || typeof n !== 'object' || n.off || n.disabled) return;
    let back = under;
    const fill = n.bg ?? (['elevated', 'raised', 'card'].includes(n.sf) ? 'raised' : undefined);
    if (fill !== undefined) { const c = rgba(fill, tones); back = c && under ? over(c, under) : c?.[3] === 1 ? c : null; }
    else if (n.sf) back = null; // glass, inset, soft: the engine's own
    const front = n.t === 'text' ? n.color ?? n.tone ?? 'ink' : n.t === 'image' && n.i ? n.tone : undefined; // a white symbol on its own coloured badge is the system's look
    const c = back && rgba(front, inks);
    if (c && (n.t === 'image' || /[\p{L}\p{N}]/u.test(words(n)))) {
      const r = ratio(over(c, back), back);
      if (r < 3) add('scheme-contrast', n, `${n.t === 'text' ? `"${words(n).slice(0, 30)}"` : `Icon "${n.i}"`} (${front}) is ${r.toFixed(2)}:1 on its background in ${scheme} mode; it needs 3:1 at the least, 4.5:1 for small text. ${front.startsWith('#') ? 'Use a tone, or pick the colour from what is behind it.' : `Give "${front}" a value for ${scheme} in the bundle\'s theme.`}`);
    }
    // layers painted over each other: what is behind the later ones cannot be told
    const layered = n.dir === 'z' && kids(n).some((x) => x.bg || x.t === 'image' && !x.i || x.t === 'slot' || x.t === 'canvas');
    for (const child of kids(n)) look(child, layered ? null : back);
  };
  const base = rgba(surface.bg ?? 'background', tones);
  const under = base && (base[3] === 1 ? base : over(base, rgba('background', tones)));
  for (const n of [...list(surface.lead), ...list(surface.head), ...list(surface.peek), ...list(surface.body)]) look(n, surface.back && typeof surface.back === 'object' ? null : under);
}

const isRoot = (s) => !!(s.tabs?.length || s.tt || s.pg?.length);

/**
 * One rendered screen, in the mode it was rendered for.
 * @returns {Array<{ rule: string, message: string }>}
 */
export function feelIssues(screen, { theme, scheme = 'light', ignored = new Set() } = {}) {
  if (!screen || screen.widget) return [];
  const out = [];
  const add = (rule, node, message) => { if (!node?.id || !ignored.has(rule + ':' + node.id)) out.push({ rule, message }); };
  const root = screen.body?.[0];
  const pushed = (screen.pg ?? []).at(-1);
  const surface = screen.sheet ?? pushed ?? screen;

  // A fragment inside a native app takes its host's appearance; a screen with a bar, tabs or pages is a host's root.
  if (!screen.scheme && isRoot(screen)) {
    add('scheme-unset', root, 'The screen names no appearance, so the iPhone app host draws it dark, also on a phone set to light. Use <Screen scheme="system"> and look at every state in light and in dark; name one only when the screen is made for it.');
  }
  const tab = (screen.tabs ?? []).find((t) => String(t.x) === String(screen.tab));
  const title = words(screen.tt);
  if (tab && title && surface === screen && title === words(tab.label)) {
    add('title-repeats-tab', root, `The title "${title}" repeats the selected tab and takes a row from the content. Leave the title out and start with the content.`);
  }

  if ((screen.tabs ?? []).some((t) => !words(t.label) && !t.al)) {
    add('tab-unnamed', root, 'A tab shows only its icon and has no name for a screen reader. Add a11yLabel to it.');
  }

  const buttons = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.t === 'button') buttons.push(n);
    if (n.t === 'input' && n.kind !== 'search' && words(n.label) && words(n.label) === words(n.ph)) {
      add('label-repeats-placeholder', n, `The field "${words(n.label)}" says its name twice. Keep one: the label, with an example or nothing in the field, or only the placeholder.`);
    }
    kids(n).forEach(walk);
  };
  [...list(surface.lead), ...list(surface.head), ...list(surface.peek), ...list(surface.body), ...list(surface.foot)].forEach(walk);

  const main = (b) => ['primary', 'glass-prominent'].includes(b.s) && b.tone !== 'red';
  if (screen.sheet && buttons.some(main)) {
    for (const b of buttons) {
      if (b.tone === 'red' && b.fill && words(b.label)) add('sheet-wide-destructive', b, `"${words(b.label)}" is as wide as the sheet's main action but rarely wanted. Make it a small icon button beside what it removes; the alert still confirms it.`);
    }
  }

  if (!screen.tabs?.length && surface === screen) {
    const bar = (n) => {
      const c = kids(n);
      const act = (x) => x.a ?? x.action;
      const icon = (x) => !!x.i || kids(x).some(icon);
      if (n?.t === 'row' && c.length >= 3 && c.length <= 5 && c.every((x) => act(x) && icon(x))
          && (c.every((x) => /tab/i.test(act(x))) || (new Set(c.map(act)).size === 1 && new Set(c.map((x) => x.arg ?? x.x)).size === c.length))) return n;
      return c.map(bar).find(Boolean);
    };
    const made = list(screen.foot).map(bar).find(Boolean);
    if (made) add('handmade-tab-bar', made, 'The foot draws its own tab bar. Use <Screen tabs>: the system bar brings its glass, badges, the fold on scroll and a name for VoiceOver. For icons only, give each tab an empty label and an a11yLabel.');
  }

  // a colour the theme gives for one mode is used in both, as the engines do
  const own = { ...theme?.[scheme === 'light' ? 'dark' : 'light'], ...theme?.[scheme] };
  const tones = { ...FIXED, ...BASE[scheme], ...own };
  contrast(surface, tones, scheme === 'light' ? { ...tones, ...LIGHT_INK, ...own } : tones, scheme, add);
  return out;
}

/** Every fixture case, in each mode a phone can show it in; each finding once, with the first case that has it. */
export function auditFeel(bundle, cases, ignored) {
  const found = new Map();
  const raw = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  for (const c of cases.length ? cases : [{ name: 'default' }]) {
    for (const scheme of ['light', 'dark']) {
      let screen;
      try {
        const s = bundle.createSession();
        s.setConfig('env', JSON.stringify({ w: 390, h: 844, scheme, locale: c.locale ?? 'en', dynamicType: 'large', sizeClass: 'compact' }));
        for (const [k, v] of Object.entries(c.config ?? {})) if (k !== 'env') s.setConfig(k, raw(v));
        if (!s.update(JSON.stringify(c.facts ?? {}))) continue;
        const part = typeof c.part === 'string' ? c.part : '';
        s.screenJson(part);
        for (const t of c.taps ?? []) { s.tap(...tapPair(t)); s.screenJson(part); }
        for (const e of c.events ?? []) s.event?.(JSON.stringify(e));
        screen = JSON.parse(s.screenJson(part));
      } catch { continue; } // a case that does not replay is the other checks' to report
      if (!screen || typeof screen !== 'object') continue;
      // a screen of one mode is never seen in the other; a fragment without one follows a host this cannot see
      if (!screen.scheme && !isRoot(screen)) continue;
      if (scheme !== (screen.scheme === 'system' ? scheme : screen.scheme === 'light' ? 'light' : 'dark')) continue;
      for (const { rule, message } of feelIssues(screen, { theme: bundle.theme, scheme, ignored })) {
        const key = rule === 'scheme-contrast' ? message.replace(/^.*?\(/, scheme) : rule + message;
        if (!found.has(key)) found.set(key, { rule, message, caseName: c.name ?? 'default' });
      }
    }
  }
  return [...found.values()];
}
