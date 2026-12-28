// Match design audit: structural, hierarchy, truncation, footer-alignment, grid-balance and
// duplicate-text hazards in rendered Match screens that cause real-device UI defects.
// runDesignAudit() renders bundles with runScreens() (wire-check.mjs) and returns
// [{ rule, screen, part, caseName, where, message }].
import { nativeControlIssues } from './native-controls.mjs';
import { readNativeIgnores } from './native-ignores.mjs';
import { loadMatchConfig } from '../config/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { settingsIssue } from '../jsx/settings-rows.mjs';
import { layoutOffCentre, layoutOverlaps } from './web/layout-overlap.js';
import { runScreens } from './wire-check.mjs';

function loadCatalogEn(p) {
  if (!fs.existsSync(p)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const out = {};
    const entries = raw.entries || raw.strings || raw;
    for (const [k, v] of Object.entries(entries)) {
      if (typeof v === 'string') out[k] = v;
      else if (v && typeof v === 'object') out[k] = v.source || v.en || v.default || v.text || '';
    }
    return out;
  } catch {
    return {};
  }
}

function resolveText(node, catalog) {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.v === 'string') return node.v;
  if (typeof node.k === 'string') return catalog[node.k] || node.k;
  return '';
}

function isSpacer(n) {
  return n && n.t === 'stack' && !n.c?.length && !n.sf && !n.bg && n.w == null && n.h == null;
}

function isDivider(n) {
  return n && n.t === 'stack' && n.sf === 'line';
}

function hasTextStyle(node, style) {
  if (!node || typeof node !== 'object') return false;
  if (node.t === 'text' && node.s === style) return true;
  if (Array.isArray(node.c)) return node.c.some((ch) => hasTextStyle(ch, style));
  return false;
}

function isBoxedIcon(n) {
  return (
    n &&
    n.t === 'stack' &&
    (n.sf || n.bg) &&
    Array.isArray(n.c) &&
    n.c.length === 1 &&
    n.c[0]?.t === 'image' &&
    Boolean(n.c[0]?.i)
  );
}

function isBareIcon(n) {
  return n && n.t === 'image' && Boolean(n.i);
}

// Something a person can act on: an action, a long-press menu, swipe actions, events, a link,
// or a control that edits a value.
const CONTROLS = new Set(['toggle', 'input', 'slider', 'picker', 'segmented', 'stepper', 'date', 'search', 'textarea']);
function hasTappable(n) {
  if (!n || typeof n !== 'object') return false;
  if (n.a || n.cm || n.sw || n.ev || n.href || CONTROLS.has(n.t)) return true;
  return Array.isArray(n.c) && n.c.some(hasTappable);
}

function containsControl(node, match) {
  return match(node) || (Array.isArray(node.c) && node.c.some(child => containsControl(child, match)));
}

function nestedSearchCancel(node) {
  return node.sf?.startsWith('glass') && node.c?.some(child =>
    containsControl(child, n => n.t === 'input' && n.kind === 'search')) &&
    node.c.some(child => containsControl(child, n =>
      n.t === 'button' && (/^cancel( search)?$/i.test(n.al || '') ||
        /^(cancelSearch|searchCancel)$/i.test(n.id || ''))));
}

function glassHeader(node) {
  if (node.t !== 'row' || node.c?.length !== 3) return false;
  const [leading, , trailing] = node.c;
  return [leading, trailing].every(n => n.t === 'button' &&
    (n.s === 'glass' || n.s === 'glass-prominent' || n.sf?.startsWith('glass')));
}

function auditNode(node, where, ctx) {
  if (!node || typeof node !== 'object') return;
  const { catalog, add, inFoot } = ctx;

  // 0. Glass is for what can be touched (docs/NATIVE_UX.md): a glass surface with nothing to
  //    act on inside it is a status or a read-out; use a plain, inset or elevated surface.
  const glass = typeof node.sf === 'string' && node.sf.startsWith('glass');
  if (glass && glassHeader(node)) {
    add('layered-glass-header', where, 'Use a transparent header row with separate glass buttons and a centered title pill.');
  }
  const titlePill = ctx.headerCenter && node.fill === false && node.c?.length === 1 &&
    node.c[0].t === 'text' && node.c[0].ahd === true;
  if (glass && !hasTappable(node) && !titlePill) {
    add('glass-untouchable', where, `${node.id ? `"${node.id}" ` : ''}is on ${node.sf} but holds nothing to tap; glass marks what can be touched. Use surface="inset" (or plain).`);
  }

  if (nestedSearchCancel(node)) {
    add('search-cancel-placement', where, 'Move Cancel search into a separate trailing button outside the glass search field.');
  }

  // 1. Footer plain buttons without fill:true look left-aligned and detached.
  if (inFoot && node.t === 'button' && node.s === 'plain' && node.fill !== true) {
    add('footer-plain-unfilled', where, `Footer plain button "${resolveText(node.label, catalog)}" is missing fill={true} (renders left-aligned instead of centered).`);
  }

  // 2. Row with fit="wrap" containing a Spacer breaks native FlowLayout.
  if (node.t === 'row' && node.fit === 'wrap' && Array.isArray(node.c)) {
    if (node.c.some(isSpacer)) {
      add('wrap-row-spacer', where, 'Row with fit="wrap" contains a <Spacer /> — native FlowLayout wraps at Spacer.');
    }
  }

  // A switch aligns its label with its thumb. A sibling icon centered on
  // the entire column drifts below both as the description wraps.
  if (node.t === 'row' && (node.va ?? 'center') === 'center' && Array.isArray(node.c)) {
    const [icon, column] = node.c.filter(c => !isSpacer(c) && !isDivider(c));
    if ((isBoxedIcon(icon) || isBareIcon(icon)) && column?.t === 'stack' && column.dir !== 'z') {
      const [toggle, detail] = column.c ?? [];
      if (toggle?.t === 'toggle' && toggle.label && detail?.t === 'text') {
        const title = resolveText(toggle.label, catalog) || toggle.id || toggle.a || 'Switch';
        add('switch-icon-alignment', where, `"${title}" centers the icon across the switch and its description. Align the icon with the switch using valign="top" or move the description below the row.`);
      }
    }
  }

  // 3. 3+ equal-width column Row containing 34pt hero text wraps awkwardly on 390pt screens.
  if (node.t === 'row' && Array.isArray(node.c)) {
    const contentKids = node.c.filter((c) => !isDivider(c) && !isSpacer(c));
    const flexKids = contentKids.filter((c) => (c.flex ?? 0) > 0);
    if (flexKids.length >= 3 && flexKids.some((c) => hasTextStyle(c, 'hero'))) {
      add('hero-in-3col-row', where, `3+-column Row contains 34pt style="hero" text (${flexKids.length} flex cols) — use size={22} or style="value" with maxLines={1}.`);
    }

    // 4. Long chip/button labels in a horizontal non-wrapping Row with 2+ buttons truncate on mobile.
    if (node.fit !== 'wrap' && node.fit !== 'stack') {
      const btns = contentKids.filter((c) => c.t === 'button' && c.s !== 'icon' && c.s !== 'plain');
      if (btns.length >= 2) {
        const totalChars = btns.reduce((acc, b) => acc + resolveText(b.label, catalog).length, 0);
        const maxSingle = Math.max(...btns.map((b) => resolveText(b.label, catalog).length));
        if (totalChars > 34 || maxSingle > 20) {
          const labels = btns.map((b) => `"${resolveText(b.label, catalog)}"`).join(', ');
          add('row-buttons-likely-truncate', where, `Horizontal Row without fit="stack"/"wrap" has long sibling buttons (${labels}) — likely to truncate on 390pt width.`);
        }
      }
    }

    // 5. Sibling Card hero tiles in same Row with inconsistent icon treatment (boxed vs bare icon).
    const cards = contentKids.filter((c) => c.t === 'stack' && (c.sf || c.bg) && Array.isArray(c.c) && c.c.length >= 2);
    if (cards.length >= 2) {
      const hasBoxed = cards.some((c) => isBoxedIcon(c.c[0]));
      const hasBare = cards.some((c) => isBareIcon(c.c[0]));
      if (hasBoxed && hasBare) {
        add('inconsistent-sibling-card-icons', where, 'Sibling cards in the same Row mix a boxed icon and a bare icon.');
      }
    }
  }

  // 6. Grid checks: 3-col grid with icon+label buttons truncates; 3-col grid with 5 items leaves awkward orphan slot.
  if (node.t === 'list' && Array.isArray(node.cols) && node.cols[0] >= 3 && Array.isArray(node.c)) {
    const iconLabelBtns = node.c.filter((c) => c.t === 'button' && c.i && c.label && c.s !== 'icon');
    if (iconLabelBtns.length >= 2) {
      add('grid-3col-icon-buttons', where, `${node.cols[0]}-column Grid has icon+label buttons — use cols={[2]} to prevent label truncation.`);
    }
    if (node.cols[0] === 3 && node.c.length === 5) {
      add('grid-3col-5-orphan', where, '3-column Grid has 5 items, leaving an awkward empty 6th slot — split into balanced rows (e.g. 3 + 2 SplitMetrics).');
    }
  }

  // 7. Duplicate adjacent text (same resolved string in consecutive children, e.g. "WHO CAN SEE IT?" + "Who can see it?").
  if (node.t === 'stack' && Array.isArray(node.c) && node.c.length >= 2) {
    for (let i = 0; i < node.c.length - 1; i++) {
      const a = node.c[i];
      const b = node.c[i + 1];
      if (a?.t === 'text' && b?.t === 'text') {
        // A pattern ("%1$@ · %2$@") is only the same text when what fills it is too.
        const ta = (resolveText(a, catalog) + JSON.stringify(a.args ?? [])).trim().toLowerCase();
        const tb = (resolveText(b, catalog) + JSON.stringify(b.args ?? [])).trim().toLowerCase();
        if (resolveText(a, catalog).trim() && ta === tb) {
          add('duplicate-adjacent-heading', `${where}.c[${i}]`, `Duplicate adjacent text "${resolveText(a, catalog)}" repeated twice.`);
        }
      }
    }
  }

  // 8. Text/background contrast: `surface="soft"` + `lit` puts dark-on-accent text onto a dark
  //    translucent tinted background (unreadable in dark mode); also check explicit hex color/bg pairs.
  const surface = node.sf ?? node.surface;
  const bg = node.bg ?? (surface ? undefined : ctx.bg);
  // Older Android renderers paint untinted glyphs black. Custom button children
  // do not inherit their sibling label's color or the button's foreground.
  if (ctx.customButton && isBareIcon(node) && !node.color && !node.tone) {
    add('untinted-action-icon', where, 'Custom button icon needs explicit ink or on:<tone> to stay visible in both themes.');
  }
  // The Android background stroke is behind children. A slot filling the
  // whole frame can obscure every edge of a selection ring.
  if (node.bd && node.bd !== 'none' && !node.pad && !node.px && !node.py &&
      node.c?.some(c => c.t === 'slot' && c.box?.[0] === 0 && c.box[1] === node.h)) {
    add('covered-border', where, 'Draw the outline above the full-size slot or inset its content.');
  }
  if (surface === 'soft' && node.lit === true) {
    add('low-contrast-surface', where, 'surface="soft" combined with lit={true} is unreadable in dark mode (uses onAccent foreground on soft tinted background). Remove lit or use a filled surface.');
  }
  if (typeof node.color === 'string' && typeof bg === 'string') {
    const parseHex = (h) => {
      const m = h.trim().match(/^#([0-9a-fA-F]{6})$/);
      if (!m) return null;
      const n = parseInt(m[1], 16);
      const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const l1 = parseHex(node.color);
    const l2 = parseHex(bg);
    if (l1 !== null && l2 !== null) {
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (ratio < 3.0) {
        add('low-contrast-surface', where, `Foreground ${node.color} on background ${bg} has contrast ratio ${ratio.toFixed(2)}:1 (< 3.0:1).`);
      }
    }
  }
  const hexAlpha = (h) => {
    if (typeof h !== 'string') return null;
    const m = h.trim().match(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})$/);
    return m ? parseInt(m[1], 16) / 255 : null;
  };
  const bgAlpha = hexAlpha(node.bg);
  const isTranslucent = ctx.inTranslucent || surface === 'glass' || (bgAlpha !== null && bgAlpha > 0 && bgAlpha < 0.65);
  if (ctx.inTranslucent && node.t === 'text') {
    const fgAlpha = hexAlpha(node.color);
    if (fgAlpha !== null && fgAlpha < 0.72) {
      add(
        'low-contrast-surface',
        where,
        `Low-opacity text (${node.color}, ${(fgAlpha * 100).toFixed(0)}% alpha) on a translucent/glass background washes out over live camera/map content. Use >= 75% alpha.`
      );
    }
  }

  // 9. Interactive layout shift: a compact pill (`row` with pill radius >= 16) that contains a
  //    button (or interactive child taller than caption/icon height) without an explicit fixed `h`
  //    will jump vertically when that child toggles in/out. Give the pill a fixed `h` (e.g. 28).
  if (
    node.t === 'row' &&
    typeof node.radius === 'number' &&
    node.radius >= 16 &&
    node.h == null &&
    Array.isArray(node.c) &&
    node.c.some((c) => c && c.t === 'button') &&
    node.c.some((c) => c && c.t === 'text' && (c.style === 'caption' || c.style === 'badge'))
  ) {
    add(
      'interactive-layout-shift',
      where,
      'Compact pill Row mixes caption/badge text with a Button without an explicit fixed `h`. Pin `h` on the pill (and keep the inner icon compact) so toggling interactive controls causes zero vertical layout shift.'
    );
  }

  // 10. No UI emoji: icons must be vector <Icon> SVGs, never Unicode emoji / dingbats / arrow emoji.
  if (node.t === 'text' && typeof node.v === 'string') {
    const emojiMatch = node.v.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2194}-\u{2199}\u{FE0F}]/u);
    if (emojiMatch) {
      add(
        'no-ui-emoji',
        where,
        `Text literal contains Unicode emoji/symbol "${emojiMatch[0]}" in "${node.v.slice(0, 40)}". Use a vector <Icon> instead.`
      );
    }
  }

  // 11. Accidental Z-stack (<Box> instead of <Col>): an unsized dir="z" stack with 3+ unplaced
  //     flow children (and no image/slot/route_sketch backdrop) will stack every child directly on
  //     top of each other at (0,0). Use <Col> for vertical flow.
  if (
    node.t === 'stack' &&
    node.dir === 'z' &&
    node.w == null &&
    node.h == null &&
    Array.isArray(node.c) &&
    node.c.length >= 3
  ) {
    const hasPlace = node.c.some((x) => x && (x.p || x.place));
    let backdrop = node.c[0];
    while (backdrop?.t === 'stack' && backdrop.c?.length === 1) backdrop = backdrop.c[0];
    const hasBackdrop = ['image', 'slot', 'route_sketch'].includes(backdrop?.t);
    if (!hasPlace && !hasBackdrop) {
      add(
        'accidental-zstack',
        where,
        `<Box> (z-stack) has ${node.c.length} unplaced flow children with no backdrop — they will overlap at (0,0). Use <Col> instead.`
      );
    }
  }

  // Recurse
  if (Array.isArray(node.c)) {
    node.c.forEach((child, i) => auditNode(child, `${where}.c[${i}]`, { ...ctx, bg, headerCenter: i === 1 && glassHeader(node), customButton: ctx.customButton || node.t === 'button', inFoot: inFoot && node.t !== 'row', inTranslucent: isTranslucent }));
  }
}

export function auditScreen(screen, label, { catalog = {}, add, warn = add, ignored }) {
  for (const {rule, message, severity} of nativeControlIssues(screen, ignored)) {
    (severity === 'warning' ? warn : add)(rule, label, message, severity);
  }
  const issue = settingsIssue(screen.sheet ?? screen.pg?.at(-1) ?? screen);
  if (issue) add('native-stepper', label, issue);
  if (screen.lead) auditNode(screen.lead, `${label}.lead`, { catalog, add, inFoot: false });
  (screen.peek || []).forEach((n, i) => auditNode(n, `${label}.peek[${i}]`, { catalog, add, inFoot: false }));
  (screen.body || []).forEach((n, i) => auditNode(n, `${label}.body[${i}]`, { catalog, add, inFoot: false }));
  (screen.foot || []).forEach((n, i) => auditNode(n, `${label}.foot[${i}]`, { catalog, add, inFoot: true }));
}

/** catalogPath: an i18n catalog for resolving keys to English; skip: screen ids not to audit. */
export function runDesignAudit({ bundlesDir, fixturesDir, catalogPath, parts, skip = [], maxCases = Infinity, screensDir }) {
  screensDir ??= loadMatchConfig({startDir: bundlesDir, required: false})?.screens;
  const ignores = new Map();
  const catalog = catalogPath ? loadCatalogEn(catalogPath) : {};
  const findings = [];
  const seen = new Set();
  const ids = fs.existsSync(bundlesDir)
    ? fs.readdirSync(bundlesDir).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, '')).filter((id) => !skip.includes(id))
    : [];
  runScreens({
    bundlesDir,
    fixturesDir,
    parts,
    ids,
    maxCases,
    issue: () => {}, // load and session failures are wire-check's to report
    onScreen: ({ id, caseName, part, screen }) => {
      if (!screen || typeof screen !== 'object') return;
      const label = `${id}[${part || 'default'}]`;
      if (!ignores.has(id)) ignores.set(id, readNativeIgnores(screensDir, id));
      auditScreen(screen, label, {
        ignored: ignores.get(id),
        catalog,
        add: (rule, where, message, severity) => {
          const key = `${rule}|${label}|${message}`;
          if (seen.has(key)) return;
          seen.add(key);
          findings.push({ rule, screen: id, part: part || 'default', caseName, where, message, ...(severity && {severity}) });
        },
      });
    },
  });
  return findings;
}

/** Keep the entire visible layout for focus, scrolling and keyboard checks. */
export async function auditInputKeyboards(cases, render) {
  function editable(n) {
    return (n.t === 'input' && !n.off && !n.disabled && ['text', 'multiline', 'search', 'email', 'password', 'url', 'number', 'phone'].includes(n.kind ?? 'text'))
      || n.c?.some(editable);
  }
  const probes = [];
  for (const { name, screen } of cases) {
    if (screen.dialog) continue;
    const page = screen.sheet ?? screen.pg?.at(-1) ?? screen;
    const nodes = [page.lead, ...['head', 'peek', 'body', 'foot'].flatMap(k => page[k] ?? [])];
    if (nodes.some(n => n && editable(n))) probes.push({ name, screen });
  }
  if (!probes.length) return [];
  const { issues } = await render(probes, { keyboardAudit: true });
  return issues.flatMap((messages, i) => messages.filter(m => m.startsWith('keyboard-'))
    .map(message => ({ name: probes[i].name, message })));
}

export { auditInputKeyboards as auditFooterKeyboards };


// Use the actual layout of the top page or sheet, including native text sizes.
export async function auditLayoutOverlaps(cases, render, width = 390) {
  const probes = cases.filter(c => !c.screen.dialog);
  if (!probes.length) return [];
  const {issues} = await render(probes, {width, overlapAudit: true});
  return probes.flatMap(({name}, i) => {
    const frames = issues[i]?.find(m => m.startsWith('layout-frames:'));
    if (!frames) return [{name, message: 'layout-audit: missing native geometry'}];
    const boxes = JSON.parse(frames.slice('layout-frames:'.length));
    return [...layoutOverlaps(boxes), ...layoutOffCentre(boxes)]
      .map(({message}) => ({name, message: message + ' at ' + width + 'pt width'}));
  });
}
