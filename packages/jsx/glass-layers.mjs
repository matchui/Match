// "glass-on-glass": one layer of glass per control. The bar already puts its items on glass and groups the ones at an end
// in one capsule, so a glass pill among them is a capsule in a capsule, and a title there reads as one more button.
// The same goes for glass inside a glass card or capsule. Why, and what to do instead: docs/NATIVE_UX.md, "Glass".
// `glass-prominent` is a tinted fill, the main action on its glass, and passes.

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const isGlass = (n) => /^glass/.test(n.sf ?? '') || (n.t === 'button' && n.s === 'glass');
/** Its own words, or the longest inside it: a name rather than the initials on its icon. */
const words = (n) => String(n.al ?? n.v ?? n.d ?? n.label?.v ?? n.label?.d ?? '').trim() || list(n.c).map(words).sort((a, b) => b.length - a.length)[0] || '';
const name = (n) => (words(n) || n.id ? `"${words(n) || n.id}"` : 'An item');

/**
 * One rendered screen, with its pages and its sheet.
 * @returns {string[]}
 */
export function glassIssues(screen) {
  if (!screen || screen.widget) return [];
  const out = new Set();
  const visit = (n, on) => {
    if (!n || typeof n !== 'object') return;
    const glass = isGlass(n);
    if (glass && on) out.add(on === 'bar'
      ? `${name(n)} draws glass inside the toolbar, which is glass already. Put a name in \`title\`, or without a surface in \`toolbar.lead\`; make an action a plain <Button>.`
      : `${name(n)} draws glass on glass. Keep the outer layer and make the inner one plain (\`style="plain"\`, or no \`surface\`).`);
    for (const c of list(n.c)) visit(c, glass ? 'glass' : on);
  };
  for (const s of [screen, ...list(screen.pg), ...list(screen.sheet)]) {
    for (const n of [s.tb?.l, s.tb?.t, s.tb?.b].flatMap(list)) {
      // A plain button becomes the system's own item, whatever its style.
      if (n.t === 'button' && !list(n.c).length && !n.sf) continue;
      visit(n, 'bar');
    }
    for (const n of [s.lead, s.head, s.peek, s.body, s.foot].flatMap(list)) visit(n, '');
  }
  return [...out];
}
