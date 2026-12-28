// SVG path data to the four absolute commands every engine draws (`M L C Z`). The SVG compiler
// (../svg.mjs) uses it for files, and `<Canvas.Path d>` for paths written while the app runs.

function numsClose(a, b) { return Math.abs(a - b) < 1e-9; }

function tokenizePath(d) {
  const out = [];
  const re = /[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
  let last = 0;
  for (const m of String(d).matchAll(re)) {
    const between = d.slice(last, m.index);
    if (/[^,\s]/.test(between)) return null;
    out.push(m[0]);
    last = m.index + m[0].length;
  }
  if (/[^,\s]/.test(d.slice(last))) return null;
  return out;
}

function arcToCubics(x1, y1, rx, ry, phi, largeArc, sweep, x2, y2) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-12 || ry < 1e-12 || (numsClose(x1, x2) && numsClose(y1, y2))) {
    return [[x2, y2, x2, y2, x2, y2]];
  }
  const rad = phi * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  let x1p = cos * dx + sin * dy;
  let y1p = -sin * dx + cos * dy;
  let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const scale = Math.sqrt(lam);
    rx *= scale; ry *= scale;
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const sign = largeArc === sweep ? -1 : 1;
  const coef = sign * Math.sqrt(Math.max(0, num / Math.max(den, 1e-20)));
  const cxp = coef * rx * y1p / ry;
  const cyp = -coef * ry * x1p / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    let a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) a = -a;
    return a;
  };
  let theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  if (sweep && delta < 0) delta += Math.PI * 2;
  const segs = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const step = delta / segs;
  const out = [];
  for (let i = 0; i < segs; i++) {
    const t1 = theta1 + i * step;
    const t2 = t1 + step;
    const alpha = 4 / 3 * Math.tan((t2 - t1) / 4);
    const p = (t) => {
      const x = cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin;
      const y = cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos;
      return [x, y];
    };
    const dxy = (t) => [
      -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin,
      -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos,
    ];
    const p1 = p(t1), p4 = p(t2), d1 = dxy(t1), d2 = dxy(t2);
    out.push([
      p1[0] + alpha * d1[0], p1[1] + alpha * d1[1],
      p4[0] - alpha * d2[0], p4[1] - alpha * d2[1],
      p4[0], p4[1],
    ]);
  }
  return out;
}

/** Segments `{ c, p }` in absolute M L C Z. What cannot be read is reported to `warn` and left out. */
export function parsePathData(d, warn) {
  const tokens = tokenizePath(d);
  if (!tokens) {
    warn('malformed path data skipped');
    return [];
  }
  const segs = [];
  let i = 0, cmd = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let lastC = null, lastQ = null;
  const isCmd = (v) => /^[A-Za-z]$/.test(v);
  const num = () => {
    if (i >= tokens.length || isCmd(tokens[i])) throw new Error('number expected');
    return Number(tokens[i++]);
  };
  const need = (n) => i + n <= tokens.length && !isCmd(tokens[i]);
  try {
    while (i < tokens.length) {
      const progressAt = i;
      if (isCmd(tokens[i])) cmd = tokens[i++];
      if (!cmd) break;
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      if (C === 'Z') {
        segs.push({ c: 'Z', p: [] });
        x = sx; y = sy; lastC = null; lastQ = null;
        cmd = null;
        continue;
      }
      if (C === 'M') {
        if (!need(2)) break;
        let nx = num(), ny = num();
        if (rel) { nx += x; ny += y; }
        x = sx = nx; y = sy = ny;
        segs.push({ c: 'M', p: [x, y] });
        lastC = null; lastQ = null;
        cmd = rel ? 'l' : 'L';
        continue;
      }
      if (!need(C === 'H' || C === 'V' ? 1 : 2)) break;
      if (C === 'L') {
        while (need(2)) {
          let nx = num(), ny = num();
          if (rel) { nx += x; ny += y; }
          x = nx; y = ny;
          segs.push({ c: 'L', p: [x, y] });
          lastC = null; lastQ = null;
        }
      } else if (C === 'H') {
        while (need(1)) {
          let nx = num();
          if (rel) nx += x;
          x = nx;
          segs.push({ c: 'L', p: [x, y] });
          lastC = null; lastQ = null;
        }
      } else if (C === 'V') {
        while (need(1)) {
          let ny = num();
          if (rel) ny += y;
          y = ny;
          segs.push({ c: 'L', p: [x, y] });
          lastC = null; lastQ = null;
        }
      } else if (C === 'C') {
        while (need(6)) {
          let x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num();
          if (rel) { x1 += x; y1 += y; x2 += x; y2 += y; x3 += x; y3 += y; }
          segs.push({ c: 'C', p: [x1, y1, x2, y2, x3, y3] });
          lastC = [x2, y2]; lastQ = null; x = x3; y = y3;
        }
      } else if (C === 'S') {
        while (need(4)) {
          let x2 = num(), y2 = num(), x3 = num(), y3 = num();
          if (rel) { x2 += x; y2 += y; x3 += x; y3 += y; }
          const x1 = lastC ? 2 * x - lastC[0] : x;
          const y1 = lastC ? 2 * y - lastC[1] : y;
          segs.push({ c: 'C', p: [x1, y1, x2, y2, x3, y3] });
          lastC = [x2, y2]; lastQ = null; x = x3; y = y3;
        }
      } else if (C === 'Q') {
        while (need(4)) {
          let qx = num(), qy = num(), x3 = num(), y3 = num();
          if (rel) { qx += x; qy += y; x3 += x; y3 += y; }
          const c1 = [x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y)];
          const c2 = [x3 + 2 / 3 * (qx - x3), y3 + 2 / 3 * (qy - y3)];
          segs.push({ c: 'C', p: [c1[0], c1[1], c2[0], c2[1], x3, y3] });
          lastQ = [qx, qy]; lastC = null; x = x3; y = y3;
        }
      } else if (C === 'T') {
        while (need(2)) {
          let x3 = num(), y3 = num();
          if (rel) { x3 += x; y3 += y; }
          const qx = lastQ ? 2 * x - lastQ[0] : x;
          const qy = lastQ ? 2 * y - lastQ[1] : y;
          const c1 = [x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y)];
          const c2 = [x3 + 2 / 3 * (qx - x3), y3 + 2 / 3 * (qy - y3)];
          segs.push({ c: 'C', p: [c1[0], c1[1], c2[0], c2[1], x3, y3] });
          lastQ = [qx, qy]; lastC = null; x = x3; y = y3;
        }
      } else if (C === 'A') {
        while (need(7)) {
          const rx = num(), ry = num(), rot = num(), laf = num(), swf = num();
          let x3 = num(), y3 = num();
          if (rel) { x3 += x; y3 += y; }
          for (const c of arcToCubics(x, y, rx, ry, rot, !!laf, !!swf, x3, y3)) {
            segs.push({ c: 'C', p: c });
          }
          lastC = null; lastQ = null; x = x3; y = y3;
        }
      } else {
        warn(`unsupported path command ${cmd} skipped`);
        break;
      }
      if (i === progressAt) break;
    }
  } catch {
    warn('truncated path data after last complete command');
  }
  if (i < tokens.length) warn('incomplete path data skipped');
  return segs;
}

/** The same, or null when any of it cannot be read. */
export function readPath(d) {
  let whole = true;
  const segs = parsePathData(d, () => { whole = false; });
  return whole && segs[0]?.c === 'M' ? segs : null;
}
