// Match design audit: structural, hierarchy, truncation, footer-alignment, grid-balance and
// duplicate-text hazards in rendered Match screens that cause real-device UI defects.
// runDesignAudit() renders bundles with runScreens() (wire-check.mjs) and returns
// [{ rule, screen, part, caseName, where, message }].
import fs from 'node:fs';
import path from 'node:path';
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

function auditNode(node, where, ctx) {
  if (!node || typeof node !== 'object') return;
  const { catalog, add, inFoot } = ctx;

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
        if (ta && ta === tb) {
          add('duplicate-adjacent-heading', `${where}.c[${i}]`, `Duplicate adjacent text "${resolveText(a, catalog)}" repeated twice.`);
        }
      }
    }
  }

  // Recurse
  if (Array.isArray(node.c)) {
    node.c.forEach((child, i) => auditNode(child, `${where}.c[${i}]`, { ...ctx, inFoot: inFoot && node.t !== 'row' }));
  }
}

export function auditScreen(screen, label, { catalog = {}, add }) {
  if (screen.lead) auditNode(screen.lead, `${label}.lead`, { catalog, add, inFoot: false });
  (screen.peek || []).forEach((n, i) => auditNode(n, `${label}.peek[${i}]`, { catalog, add, inFoot: false }));
  (screen.body || []).forEach((n, i) => auditNode(n, `${label}.body[${i}]`, { catalog, add, inFoot: false }));
  (screen.foot || []).forEach((n, i) => auditNode(n, `${label}.foot[${i}]`, { catalog, add, inFoot: true }));
}

/** catalogPath: an i18n catalog for resolving keys to English; skip: screen ids not to audit. */
export function runDesignAudit({ bundlesDir, fixturesDir, catalogPath, parts, skip = [], maxCases = 4 }) {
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
      auditScreen(screen, label, {
        catalog,
        add: (rule, where, message) => {
          const key = `${rule}|${label}|${message}`;
          if (seen.has(key)) return;
          seen.add(key);
          findings.push({ rule, screen: id, part: part || 'default', caseName, where, message });
        },
      });
    },
  });
  return findings;
}
