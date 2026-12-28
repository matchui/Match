// "floating-chrome": what stays while content scrolls floats over it. A composer, a toolbar or a header stacked above or
// below a <Scroll> cuts the content off at a hard line; in `title`/`toolbar`, `head` and `foot` the content passes under.
// Why, and what to do instead: docs/NATIVE_UX.md, "Header and composer float". A screen that must keep a fixed bar is
// named with its reason in match.config.json, `"floatingChrome": { "<screen id>": "<why>" }`, and warns instead.

const PHONE = { w: 390, h: 844 };
const kids = (n) => (Array.isArray(n?.c) ? n.c : []);
const vertical = (n) => n.t !== 'row' && n.t !== 'list' && (!n.dir || n.dir === 'v');
const control = (n) => n.t === 'input' || !!(n.a || n.action) || kids(n).some(control);
const solid = (bg) => typeof bg === 'string' && !/^(transparent|clear)$/.test(bg) && !(/^#[0-9a-f]{8}$/i.test(bg) && !/ff$/i.test(bg));
const padded = (n) => [n.pad, n.py].flat().some((v) => v > 0);

/**
 * One rendered screen: the sheet or page on top of it, or the screen itself.
 * @returns {string[]}
 */
export function floatingIssues(screen, env = PHONE) {
  if (!screen || screen.widget || env?.fold) return [];
  const surface = screen.sheet ?? screen.pg?.at(-1) ?? screen;
  const where = surface === screen ? 'The screen' : `"${surface.id ?? 'untitled'}"`;
  const out = [];
  const visit = (n, path) => {
    if (n.t === 'list' && n.dir === 'sv') {
      // Only the scroll that fills the screen: a short one inside a card, or beside others, is content.
      if (!(n.flex > 0) || path.some((p) => p.r || p.t === 'list')) return;
      const chain = [...path, n];
      for (let i = 0; i < path.length; i++) {
        if (!vertical(path[i])) continue;
        const at = kids(path[i]).indexOf(chain[i + 1]);
        const above = kids(path[i]).slice(0, at).some(control), below = kids(path[i]).slice(at + 1).some(control);
        if (above) out.push(`${where} stacks controls above the scrolling content${n.id ? ` "${n.id}"` : ''}. Put them in \`title\`/\`toolbar\` or \`head\`, so the content passes under them.`);
        if (below) out.push(`${where} stacks controls below the scrolling content${n.id ? ` "${n.id}"` : ''}. Put them in \`foot\`, so the content passes under them.`);
        if (surface.lay === 'fit' && padded(path[i])) out.push(`${where} pads around the scrolling content${n.id ? ` "${n.id}"` : ''}, so it stops short of the bars. Put the padding inside the <Scroll>.`);
      }
      return;
    }
    for (const c of kids(n)) visit(c, [...path, n]);
  };
  for (const n of [].concat(surface.body ?? [])) visit(n, [{ c: surface.body }]);
  for (let n of [].concat(surface.foot ?? [])) {
    // A full-width strip of colour behind the foot is a bar the content stops at, even when it scrolls under it.
    for (; n; n = kids(n).length === 1 ? kids(n)[0] : null) {
      if (['input', 'button', 'text'].includes(n.t) || n.r || n.sf) break;
      if (solid(n.bg)) { out.push(`${where} draws a solid strip behind its foot. Leave the foot clear and give the control itself \`surface="glass"\` and a radius.`); break; }
    }
  }
  return [...new Set(out)];
}
