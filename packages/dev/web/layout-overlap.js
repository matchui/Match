// Rects are in foreground paint order, with parent indexes into the same list.
// A photo is a backdrop. Text, controls and their visible affordances need space.
export function layoutOverlaps(frames) {
  const hits = []
  const active = []
  const inside = (child, parent) => {
    for (let i = frames[child].parent; i >= 0; i = frames[i].parent) if (i === parent) return true
    return false
  }
  const name = f => f.id ? '#' + f.id : f.surface || f.kind
  const protects = f => ['text', 'button', 'input', 'toggle', 'icon'].includes(f.kind)
    || f.surface?.startsWith('glass') || (f.tap && f.kind !== 'box' && f.kind !== 'image')
  for (const [i, top] of frames.entries()) {
    if (!(top.w > 1 && top.h > 1)) continue
    const control = protects(top)
    if (!control && top.kind !== 'image' && !top.surface && (!top.bg || top.bg === 'transparent')) continue
    for (const j of active) {
      const base = frames[j]
      const width = Math.min(base.x + base.w, top.x + top.w) - Math.max(base.x, top.x)
      const height = Math.min(base.y + base.h, top.y + top.h) - Math.max(base.y, top.y)
      if (width <= 1 || height <= 1 || inside(i, j)) continue
      if (base.scrollRemaining > 0 && top.scrollRemaining === 0 &&
          base.y + base.h - base.scrollRemaining <= top.y) continue
      // One report per colliding pair of branches, including composite controls.
      if (hits.some(h => (h.base === j || inside(j, h.base)) && inside(i, h.top))) continue
      hits.push({base: j, top: i, message: 'layout-overlap: ' + name(top) + ' covers ' + name(base)
        + ' by ' + Math.round(width) + '×' + Math.round(height) + 'pt'})
      break
    }
    if (control) active.push(i)
  }
  return hits
}

/** Buttons and fields that sit a little above or below the middle of their row. Only a near miss counts: a button
 * level with the last line of a tall field, or at the top of a tall row, is meant. */
export function layoutOffCentre(frames) {
  return frames.flatMap((f, i) => {
    const row = frames[f.parent]
    if (row?.kind !== 'row' || (f.kind !== 'button' && f.kind !== 'input') || f.cut || row.cut) return []
    if (!(f.h > 1) || row.h >= f.h * 2) return []
    const off = f.y + f.h / 2 - (row.y + row.h / 2)
    if (Math.abs(off) <= 1 || Math.abs(off) > 8) return []
    return [{ item: i, message: 'off-centre: ' + (f.id ? '#' + f.id : f.kind) + ' sits ' + Math.abs(off).toFixed(1) + 'pt '
      + (off > 0 ? 'below' : 'above') + ' the middle of its row' }]
  })
}
