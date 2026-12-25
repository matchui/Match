// Compare the visible vertical flow across one interaction. Action ids can be
// renumbered on render, so identify retained content by its labels and ids.
function anchor(n) {
  return n.id || n.al || n.v || n.k || n.label?.v || n.c?.map(anchor).find(Boolean);
}

function notice(n) {
  if (n.a || n.ev) return false;
  if (n.t === 'progress') return true;
  if (n.t === 'text') return /(?:…|\.\.\.)\s*$|^(working|loading|saving|syncing|sending|refreshing)$/i.test(n.v ?? '');
  return (n.t === 'stack' || n.t === 'row') && n.c?.some(notice) &&
    n.c.every(child => !child.a && (child.t === 'image' || child.t === 'text' || notice(child)));
}

function flow(a, b, path) {
  const short = a.length < b.length ? a : b;
  const long = short === a ? b : a;
  const delta = long.length - short.length;
  for (let i = 0; i < short.length; i++) {
    const x = short[i], y = long[i];
    if (delta && notice(y) && anchor(x) && x.t === long[i + delta].t && anchor(x) === anchor(long[i + delta])) {
      return `${path}[${i}] ${short === a ? 'adds' : 'removes'} a status before "${String(anchor(x)).slice(0, 60)}"`;
    }
    if (x.t !== y.t || x.id !== y.id) break;
    if (x.c && y.c && (x.t === 'scroll' || (x.t === 'stack' && x.dir !== 'z' && y.dir !== 'z'))) {
      const hit = flow(a[i].c, b[i].c, `${path}[${i}].c`);
      if (hit) return hit;
    }
  }
}

export function statusShift(before, after) {
  if (before.tab !== after.tab || before.dialog || after.dialog || before.widget || after.widget) return;
  if ((before.pg?.length ?? 0) !== (after.pg?.length ?? 0)) return;
  if (before.sheet?.id !== after.sheet?.id) return;
  const a = before.sheet ?? before.pg?.at(-1) ?? before;
  const b = after.sheet ?? after.pg?.at(-1) ?? after;
  if (a.id !== b.id) return;
  return flow(a.body ?? [], b.body ?? [], a.id ? a.id + '.body' : 'body');
}

export const STATUS_HINT = 'Keep progress in a stable slot or the toolbar so existing content stays in place.';
