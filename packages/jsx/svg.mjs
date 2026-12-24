// Zero-dependency SVG-to-Match-vector compiler. Input is untrusted authoring
// material, so this uses a small XML tokenizer rather than entity expansion or
// HTML/XML platform parsers.

import fs from 'node:fs';
import crypto from 'node:crypto';

const MAX_SOURCE = 256 * 1024;
const MAX_PATHS = 2000;
const MAX_POINTS = 40000;
const MAX_DEPTH = 32;
const MAX_GRADIENTS = 64;
const MAX_STOPS = 32;
const KAPPA = 0.5522847498307936;

const NAMED_COLORS = {
"aliceblue":'#f0f8ff',
"antiquewhite":'#faebd7',
"aqua":'#00ffff',
"aquamarine":'#7fffd4',
"azure":'#f0ffff',
"beige":'#f5f5dc',
"bisque":'#ffe4c4',
"black":'#000000',
"blanchedalmond":'#ffebcd',
"blue":'#0000ff',
"blueviolet":'#8a2be2',
"brown":'#a52a2a',
"burlywood":'#deb887',
"cadetblue":'#5f9ea0',
"chartreuse":'#7fff00',
"chocolate":'#d2691e',
"coral":'#ff7f50',
"cornflowerblue":'#6495ed',
"cornsilk":'#fff8dc',
"crimson":'#dc143c',
"cyan":'#00ffff',
"darkblue":'#00008b',
"darkcyan":'#008b8b',
"darkgoldenrod":'#b8860b',
"darkgray":'#a9a9a9',
"darkgreen":'#006400',
"darkgrey":'#a9a9a9',
"darkkhaki":'#bdb76b',
"darkmagenta":'#8b008b',
"darkolivegreen":'#556b2f',
"darkorange":'#ff8c00',
"darkorchid":'#9932cc',
"darkred":'#8b0000',
"darksalmon":'#e9967a',
"darkseagreen":'#8fbc8f',
"darkslateblue":'#483d8b',
"darkslategray":'#2f4f4f',
"darkslategrey":'#2f4f4f',
"darkturquoise":'#00ced1',
"darkviolet":'#9400d3',
"deeppink":'#ff1493',
"deepskyblue":'#00bfff',
"dimgray":'#696969',
"dimgrey":'#696969',
"dodgerblue":'#1e90ff',
"firebrick":'#b22222',
"floralwhite":'#fffaf0',
"forestgreen":'#228b22',
"fuchsia":'#ff00ff',
"gainsboro":'#dcdcdc',
"ghostwhite":'#f8f8ff',
"gold":'#ffd700',
"goldenrod":'#daa520',
"gray":'#808080',
"green":'#008000',
"greenyellow":'#adff2f',
"grey":'#808080',
"honeydew":'#f0fff0',
"hotpink":'#ff69b4',
"indianred":'#cd5c5c',
"indigo":'#4b0082',
"ivory":'#fffff0',
"khaki":'#f0e68c',
"lavender":'#e6e6fa',
"lavenderblush":'#fff0f5',
"lawngreen":'#7cfc00',
"lemonchiffon":'#fffacd',
"lightblue":'#add8e6',
"lightcoral":'#f08080',
"lightcyan":'#e0ffff',
"lightgoldenrodyellow":'#fafad2',
"lightgray":'#d3d3d3',
"lightgreen":'#90ee90',
"lightgrey":'#d3d3d3',
"lightpink":'#ffb6c1',
"lightsalmon":'#ffa07a',
"lightseagreen":'#20b2aa',
"lightskyblue":'#87cefa',
"lightslategray":'#778899',
"lightslategrey":'#778899',
"lightsteelblue":'#b0c4de',
"lightyellow":'#ffffe0',
"lime":'#00ff00',
"limegreen":'#32cd32',
"linen":'#faf0e6',
"magenta":'#ff00ff',
"maroon":'#800000',
"mediumaquamarine":'#66cdaa',
"mediumblue":'#0000cd',
"mediumorchid":'#ba55d3',
"mediumpurple":'#9370db',
"mediumseagreen":'#3cb371',
"mediumslateblue":'#7b68ee',
"mediumspringgreen":'#00fa9a',
"mediumturquoise":'#48d1cc',
"mediumvioletred":'#c71585',
"midnightblue":'#191970',
"mintcream":'#f5fffa',
"mistyrose":'#ffe4e1',
"moccasin":'#ffe4b5',
"navajowhite":'#ffdead',
"navy":'#000080',
"oldlace":'#fdf5e6',
"olive":'#808000',
"olivedrab":'#6b8e23',
"orange":'#ffa500',
"orangered":'#ff4500',
"orchid":'#da70d6',
"palegoldenrod":'#eee8aa',
"palegreen":'#98fb98',
"paleturquoise":'#afeeee',
"palevioletred":'#db7093',
"papayawhip":'#ffefd5',
"peachpuff":'#ffdab9',
"peru":'#cd853f',
"pink":'#ffc0cb',
"plum":'#dda0dd',
"powderblue":'#b0e0e6',
"purple":'#800080',
"rebeccapurple":'#663399',
"red":'#ff0000',
"rosybrown":'#bc8f8f',
"royalblue":'#4169e1',
"saddlebrown":'#8b4513',
"salmon":'#fa8072',
"sandybrown":'#f4a460',
"seagreen":'#2e8b57',
"seashell":'#fff5ee',
"sienna":'#a0522d',
"silver":'#c0c0c0',
"skyblue":'#87ceeb',
"slateblue":'#6a5acd',
"slategray":'#708090',
"slategrey":'#708090',
"snow":'#fffafa',
"springgreen":'#00ff7f',
"steelblue":'#4682b4',
"tan":'#d2b48c',
"teal":'#008080',
"thistle":'#d8bfd8',
"tomato":'#ff6347',
"turquoise":'#40e0d0',
"violet":'#ee82ee',
"wheat":'#f5deb3',
"white":'#ffffff',
"whitesmoke":'#f5f5f5',
"yellow":'#ffff00',
"yellowgreen":'#9acd32'
};

function localName(name) {
  return String(name || '').split(':').pop();
}

function decodeEntities(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, body) => {
    if (body === 'amp') return '&';
    if (body === 'lt') return '<';
    if (body === 'gt') return '>';
    if (body === 'quot') return '"';
    if (body === 'apos') return "'";
    const n = body[0] === '#' ? Number.parseInt(body.slice(body[1] === 'x' ? 2 : 1), body[1] === 'x' ? 16 : 10) : NaN;
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  });
}

function parseXml(text, file) {
  const root = { name: '#root', attrs: {}, children: [], depth: 0 };
  const stack = [root];
  let pos = 0;
  while (pos < text.length) {
    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      pos = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', pos)) {
      const end = text.indexOf(']]>', pos + 9);
      pos = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith('<?', pos)) {
      const end = text.indexOf('?>', pos + 2);
      pos = end < 0 ? text.length : end + 2;
      continue;
    }
    if (text.startsWith('<!', pos)) {
      const end = text.indexOf('>', pos + 2);
      pos = end < 0 ? text.length : end + 1;
      continue;
    }
    if (text[pos] !== '<') {
      pos = text.indexOf('<', pos);
      if (pos < 0) break;
      continue;
    }
    if (text.startsWith('</', pos)) {
      const end = text.indexOf('>', pos + 2);
      if (end < 0) break;
      const name = localName(text.slice(pos + 2, end).trim());
      while (stack.length > 1) {
        const top = stack.pop();
        if (top.name === name) break;
      }
      pos = end + 1;
      continue;
    }

    let i = pos + 1;
    while (i < text.length && !/[\s/>]/.test(text[i])) i++;
    const name = localName(text.slice(pos + 1, i));
    const attrs = {};
    let selfClosing = false;
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (i >= text.length) break;
      if (text[i] === '>') { i++; break; }
      if (text[i] === '/' && text[i + 1] === '>') { selfClosing = true; i += 2; break; }
      let keyEnd = i;
      while (keyEnd < text.length && !/[\s=/>]/.test(text[keyEnd])) keyEnd++;
      const key = text.slice(i, keyEnd);
      i = keyEnd;
      while (i < text.length && /\s/.test(text[i])) i++;
      let value = '';
      if (text[i] === '=') {
        i++;
        while (i < text.length && /\s/.test(text[i])) i++;
        const quote = text[i];
        if (quote === '"' || quote === "'") {
          const end = text.indexOf(quote, i + 1);
          value = text.slice(i + 1, end < 0 ? text.length : end);
          i = end < 0 ? text.length : end + 1;
        } else {
          const start = i;
          while (i < text.length && !/[\s>]/.test(text[i])) i++;
          value = text.slice(start, i);
        }
      }
      if (key) attrs[key] = decodeEntities(value);
    }

    const parent = stack[stack.length - 1];
    const el = { name, attrs, children: [], depth: parent.depth + 1 };
    if (el.depth > MAX_DEPTH) throw new Error(`${file}: SVG nesting depth exceeds ${MAX_DEPTH}`);
    parent.children.push(el);
    if (!selfClosing) stack.push(el);
    pos = i;
  }
  return root;
}

function walk(el, fn) {
  fn(el);
  for (const ch of el.children || []) walk(ch, fn);
}

function matIdentity() { return [1, 0, 0, 1, 0, 0]; }
function matMultiply(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}
function matPoint(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
function matScale(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  return Math.sqrt(Math.max(Math.abs(det), 1e-12));
}
function matIsIdentity(m) {
  return m.every((v, i) => Math.abs(v - matIdentity()[i]) < 1e-9);
}

function parseNumberList(raw) {
  return String(raw || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
}

function parseTransform(raw, warn) {
  if (!raw) return matIdentity();
  let out = matIdentity();
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let consumed = '';
  for (const m of String(raw).matchAll(re)) {
    consumed += m[0];
    const v = parseNumberList(m[2]);
    let t = matIdentity();
    if (m[1] === 'matrix' && v.length === 6) t = v;
    else if (m[1] === 'translate' && v.length >= 1) t = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
    else if (m[1] === 'scale' && v.length >= 1) t = [v[0] || 0, 0, 0, v.length > 1 ? v[1] : v[0], 0, 0];
    else if (m[1] === 'rotate' && v.length >= 1) {
      const r = (v[0] || 0) * Math.PI / 180;
      const c = Math.cos(r), s = Math.sin(r);
      t = [c, s, -s, c, 0, 0];
      if (v.length >= 3) t = matMultiply(matMultiply([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (m[1] === 'skewX' && v.length >= 1) t = [1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0];
    else if (m[1] === 'skewY' && v.length >= 1) t = [1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
    else warn(`unsupported or malformed transform "${m[0]}" ignored`);
    out = matMultiply(out, t);
  }
  if (!consumed) warn(`unsupported transform "${raw}" ignored`);
  return out;
}

function fmt(n) {
  if (!Number.isFinite(n)) return '0';
  const v = Math.round(n * 100) / 100;
  return Object.is(v, -0) ? '0' : String(v);
}

function numsClose(a, b) { return Math.abs(a - b) < 1e-9; }

function serializeSegments(segments) {
  let out = '';
  for (const s of segments) {
    out += s.c;
    for (const n of s.p) out += `${out && !/[A-Z]$/.test(out) ? ' ' : ''}${fmt(n)}`;
    out = out.replace(/([A-Z]) /g, '$1');
  }
  // The simple join above is intentionally conservative. Collapse commas are
  // unnecessary because the accepted wire grammar permits whitespace.
  return out;
}

function transformSegments(segments, m) {
  return segments.map((s) => {
    if (s.c === 'Z') return { c: 'Z', p: [] };
    const p = [];
    for (let i = 0; i < s.p.length; i += 2) {
      const q = matPoint(m, s.p[i], s.p[i + 1]);
      p.push(q[0], q[1]);
    }
    return { c: s.c, p };
  });
}

function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function segmentBounds(segments) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let cur = null, start = null;
  const add = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const s of segments) {
    if (s.c === 'M') {
      cur = [s.p[0], s.p[1]]; start = cur;
      add(cur[0], cur[1]);
    } else if (s.c === 'L' && cur) {
      cur = [s.p[0], s.p[1]]; add(cur[0], cur[1]);
    } else if (s.c === 'C' && cur) {
      const p0 = cur, p1 = [s.p[0], s.p[1]], p2 = [s.p[2], s.p[3]], p3 = [s.p[4], s.p[5]];
      add(p3[0], p3[1]);
      for (const dim of [0, 1]) {
        const a = -p0[dim] + 3 * p1[dim] - 3 * p2[dim] + p3[dim];
        const b = 2 * (p0[dim] - 2 * p1[dim] + p2[dim]);
        const c = -p0[dim] + p1[dim];
        if (Math.abs(a) < 1e-12) {
          if (Math.abs(b) > 1e-12) {
            const t = -c / b;
            if (t > 0 && t < 1) add(cubicAt(p0[0], p1[0], p2[0], p3[0], t), cubicAt(p0[1], p1[1], p2[1], p3[1], t));
          }
        } else {
          const disc = b * b - 4 * a * c;
          if (disc >= 0) {
            for (const sign of [-1, 1]) {
              const t = (-b + sign * Math.sqrt(disc)) / (2 * a);
              if (t > 0 && t < 1) {
                add(cubicAt(p0[0], p1[0], p2[0], p3[0], t), cubicAt(p0[1], p1[1], p2[1], p3[1], t));
              }
            }
          }
        }
      }
      cur = p3;
    } else if (s.c === 'Z' && start) {
      cur = start;
    }
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
}

function countPoints(segments) {
  return segments.reduce((n, s) => n + s.p.length / 2, 0);
}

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

function parsePathData(d, warn) {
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
  return segs;
}

// --- paint, styles, gradients ------------------------------------------------

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function hex2(v) { return Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0'); }

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  s = clamp01(s); l = clamp01(l);
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [conv(h + 1 / 3) * 255, conv(h) * 255, conv(h - 1 / 3) * 255];
}

function parseAlpha(v) {
  if (v === undefined || v === null || v === '') return 1;
  const s = String(v).trim();
  if (s.endsWith('%')) return clamp01(Number(s.slice(0, -1)) / 100);
  const n = Number(s);
  return Number.isFinite(n) ? clamp01(n) : 1;
}

function component(v) {
  const s = String(v).trim();
  if (s.endsWith('%')) return clamp01(Number(s.slice(0, -1)) / 100) * 255;
  return Math.max(0, Math.min(255, Number(s) || 0));
}

/** Returns [r,g,b,a] with channels 0..255/0..1, 'current', or null for none/unknown. */
function parseColor(raw) {
  if (raw === undefined || raw === null) return null;
  let s = String(raw).trim().toLowerCase();
  if (!s || s === 'none') return null;
  if (s === 'currentcolor') return 'current';
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (/^[0-9a-f]{3,4}$/.test(h)) {
      const r = parseInt(h[0] + h[0], 16), g = parseInt(h[1] + h[1], 16), b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(h)) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    }
    return null;
  }
  const fn = s.match(/^(rgba?|hsla?)\((.*)\)$/);
  if (fn) {
    const body = fn[2].trim();
    let parts;
    let alpha = 1;
    if (body.includes('/')) {
      const [main, a] = body.split('/');
      alpha = parseAlpha(a);
      parts = main.trim().split(/\s+/);
    } else {
      parts = body.split(/\s*,\s*|\s+/).filter(Boolean);
      if (parts.length > 3) alpha = parseAlpha(parts.pop());
    }
    if ((fn[1] === 'rgb' || fn[1] === 'rgba') && parts.length >= 3) {
      return [component(parts[0]), component(parts[1]), component(parts[2]), alpha];
    }
    if ((fn[1] === 'hsl' || fn[1] === 'hsla') && parts.length >= 3) {
      const hue = Number(String(parts[0]).replace(/deg$/, '')) || 0;
      const sat = parseAlpha(parts[1]);
      const lig = parseAlpha(parts[2]);
      const [r, g, b] = hslToRgb(hue, sat, lig);
      return [r, g, b, alpha];
    }
    return null;
  }
  const named = NAMED_COLORS[s];
  if (named) return [parseInt(named.slice(1, 3), 16), parseInt(named.slice(3, 5), 16), parseInt(named.slice(5, 7), 16), 1];
  return null;
}

function colorHex(rgba, alphaMul = 1) {
  const a = clamp01((rgba?.[3] ?? 1) * alphaMul);
  const base = `#${hex2(rgba[0])}${hex2(rgba[1])}${hex2(rgba[2])}`.toUpperCase();
  return a >= 0.9995 ? base : `${base}${hex2(a * 255)}`.toUpperCase();
}

function gradientColorHex(rgba, alphaMul = 1) {
  const a = clamp01((rgba?.[3] ?? 1) * alphaMul);
  return `#${hex2(rgba[0])}${hex2(rgba[1])}${hex2(rgba[2])}${hex2(a * 255)}`.toUpperCase();
}

const STYLE_PROPS = [
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'fill-rule', 'opacity', 'fill-opacity', 'stroke-opacity', 'color', 'transform',
];

function parseStyleAttr(raw) {
  const out = {};
  for (const decl of String(raw || '').split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function initialStyle() {
  return {
    fill: '#000000', stroke: 'none', 'stroke-width': '1', 'stroke-linecap': 'butt',
    'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'stroke-dasharray': 'none',
    'fill-rule': 'nonzero', opacity: '1', 'fill-opacity': '1', 'stroke-opacity': '1',
    color: '', colorSet: false, transform: '',
  };
}

function computedStyle(el, parent) {
  const st = { ...parent, transform: '', opacity: '1' };
  for (const p of STYLE_PROPS) {
    if (el.attrs[p] !== undefined) st[p] = el.attrs[p];
  }
  const inline = parseStyleAttr(el.attrs.style);
  for (const p of STYLE_PROPS) {
    if (inline[p] !== undefined) st[p] = inline[p];
  }
  st.colorSet = parent.colorSet || el.attrs.color !== undefined || inline.color !== undefined;
  return st;
}

function lengthValue(raw, percentBase = 1) {
  if (raw === undefined || raw === null || raw === '') return { value: 0, percent: false };
  const s = String(raw).trim();
  if (s.endsWith('%')) return { value: (Number(s.slice(0, -1)) || 0) / 100 * percentBase, percent: true };
  const n = Number.parseFloat(s);
  return { value: Number.isFinite(n) ? n : 0, percent: false };
}

function makeRectPath(attrs) {
  const x = Number(attrs.x) || 0, y = Number(attrs.y) || 0;
  const w = Number(attrs.width) || 0, h = Number(attrs.height) || 0;
  if (w <= 0 || h <= 0) return [];
  let rx = attrs.rx !== undefined ? Number(attrs.rx) || 0 : undefined;
  let ry = attrs.ry !== undefined ? Number(attrs.ry) || 0 : undefined;
  if (rx === undefined && ry === undefined) rx = ry = 0;
  if (rx === undefined) rx = ry;
  if (ry === undefined) ry = rx;
  rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
  if (!rx || !ry) return [
    { c: 'M', p: [x, y] }, { c: 'L', p: [x + w, y] }, { c: 'L', p: [x + w, y + h] },
    { c: 'L', p: [x, y + h] }, { c: 'Z', p: [] },
  ];
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [
    { c: 'M', p: [x + rx, y] },
    { c: 'L', p: [x + w - rx, y] },
    { c: 'C', p: [x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry] },
    { c: 'L', p: [x + w, y + h - ry] },
    { c: 'C', p: [x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h] },
    { c: 'L', p: [x + rx, y + h] },
    { c: 'C', p: [x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry] },
    { c: 'L', p: [x, y + ry] },
    { c: 'C', p: [x, y + ry - ky, x + rx - kx, y, x + rx, y] },
    { c: 'Z', p: [] },
  ];
}

function makeEllipsePath(cx, cy, rx, ry) {
  if (rx <= 0 || ry <= 0) return [];
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [
    { c: 'M', p: [cx + rx, cy] },
    { c: 'C', p: [cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry] },
    { c: 'C', p: [cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy] },
    { c: 'C', p: [cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry] },
    { c: 'C', p: [cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy] },
    { c: 'Z', p: [] },
  ];
}

function pointsList(raw) {
  const v = parseNumberList(String(raw || '').replace(/,/g, ' '));
  const out = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]);
  return out;
}

function shapeSegments(el, warn) {
  const a = el.attrs;
  if (el.name === 'path') return a.d ? parsePathData(a.d, warn) : [];
  if (el.name === 'rect') return makeRectPath(a);
  if (el.name === 'circle') return makeEllipsePath(Number(a.cx) || 0, Number(a.cy) || 0, Number(a.r) || 0, Number(a.r) || 0);
  if (el.name === 'ellipse') return makeEllipsePath(Number(a.cx) || 0, Number(a.cy) || 0, Number(a.rx) || 0, Number(a.ry) || 0);
  if (el.name === 'line') {
    return [{ c: 'M', p: [Number(a.x1) || 0, Number(a.y1) || 0] }, { c: 'L', p: [Number(a.x2) || 0, Number(a.y2) || 0] }];
  }
  if (el.name === 'polyline' || el.name === 'polygon') {
    const pts = pointsList(a.points);
    if (!pts.length) return [];
    const out = [{ c: 'M', p: pts[0] }];
    for (const p of pts.slice(1)) out.push({ c: 'L', p });
    if (el.name === 'polygon') out.push({ c: 'Z', p: [] });
    return out;
  }
  return [];
}

function gradientHref(el) {
  return el.attrs.href ?? el.attrs['xlink:href'];
}

function resolveGradient(raw, byId, warn, file, depth = 0) {
  if (!raw || depth > 8) return null;
  const href = gradientHref(raw);
  let base = null;
  if (href) {
    if (!href.startsWith('#')) warn(`${file}: external gradient href dropped`);
    else {
      base = resolveGradient(byId.get(href.slice(1)), byId, warn, file, depth + 1);
    }
  }
  const attrs = { ...(base?.attrs || {}), ...raw.attrs };
  const stops = raw.children.some((c) => c.name === 'stop') ? raw.children : (base?.stops || []);
  return { attrs, stops, kind: raw.name === 'radialGradient' ? 'r' : 'l' };
}

function parseStopColor(stop) {
  const inline = parseStyleAttr(stop.attrs.style);
  const raw = stop.attrs['stop-color'] ?? inline['stop-color'] ?? '#000000';
  const opacity = parseAlpha(stop.attrs['stop-opacity'] ?? inline['stop-opacity'] ?? '1');
  const c = parseColor(raw);
  if (!c || c === 'current') return [0, 0, 0, opacity];
  c[3] *= opacity;
  return c;
}

function isIdentityish(m) {
  return matIsIdentity(m);
}

const DROP_ELEMENTS = new Set([
  'script', 'style', 'foreignObject', 'image', 'text', 'tspan', 'filter', 'mask', 'pattern', 'marker',
  'clipPath', 'animate', 'animateTransform', 'animateMotion', 'set', 'video', 'audio', 'iframe', 'canvas',
]);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

function compileSvgDocument(text, file) {
  if (Buffer.byteLength(text, 'utf8') > MAX_SOURCE) throw new Error(`${file}: SVG source exceeds 256 KB`);
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) throw new Error(`${file}: DOCTYPE/ENTITY are not allowed in SVG input`);

  const warnings = [];
  const warnOnce = new Set();
  const warn = (msg) => {
    const full = msg.startsWith(file) ? msg : `${file}: ${msg}`;
    if (!warnOnce.has(full)) {
      warnOnce.add(full);
      warnings.push(full);
    }
  };

  const doc = parseXml(text, file);
  let svg = /** @type {any} */ (null);
  walk(doc, (el) => {
    if (!svg && el.name === 'svg') svg = el;
    for (const key of Object.keys(el.attrs || {})) {
      if (/^on/i.test(key)) warn(`${file}: event handler attribute ${key} dropped`);
      if ((key === 'href' || key === 'xlink:href') && el.attrs[key] && !String(el.attrs[key]).startsWith('#')) {
        warn(`${file}: external href dropped`);
      }
      if ((key === 'clip-path' || key === 'mask' || key === 'filter') && el.attrs[key]) warn(`${file}: ${key} dropped`);
    }
    if (DROP_ELEMENTS.has(el.name)) warn(`${file}: <${el.name}> dropped`);
  });
  if (!svg) throw new Error(`${file}: no <svg> root found`);

  const byId = new Map();
  const rawGradients = new Map();
  walk(svg, (el) => {
    const id = el.attrs.id;
    if (id) byId.set(id, el);
    if ((el.name === 'linearGradient' || el.name === 'radialGradient') && id) rawGradients.set(id, el);
  });

  const vbAttr = String(svg.attrs.viewBox || '').trim().split(/[\s,]+/).map(Number);
  let vb = vbAttr.length === 4 && vbAttr.every(Number.isFinite) && vbAttr[2] > 0 && vbAttr[3] > 0 ? vbAttr : null;
  if (!vb) {
    const w = Number.parseFloat(svg.attrs.width || '0');
    const h = Number.parseFloat(svg.attrs.height || '0');
    if (w > 0 && h > 0) vb = [0, 0, w, h];
  }

  const paths = [];
  const gradients = [];
  const gradientIndexes = new Map();
  let coordinatePoints = 0;

  function addGradient(id, bbox, ctm, alphaMul) {
    if (!rawGradients.has(id)) {
      warn(`${file}: url(#${id}) does not reference a local gradient`);
      return null;
    }
    const raw = resolveGradient(rawGradients.get(id), rawGradients, warn, file);
    if (!raw) return null;
    const a = raw.attrs;
    const units = a.gradientUnits || 'objectBoundingBox';
    if ((a.spreadMethod || 'pad') !== 'pad') warn(`${file}: spreadMethod ${a.spreadMethod} treated as pad`);
    const gt = parseTransform(a.gradientTransform || '', warn);
    const m = matMultiply(ctm, gt);
    const out = { k: raw.kind };
    const len = (name, def, base) => lengthValue(a[name] ?? def, base);
    if (raw.kind === 'l') {
      if (units === 'userSpaceOnUse') {
        out.x1 = len('x1', '0', vb ? vb[2] : 1).value;
        out.y1 = len('y1', '0', vb ? vb[3] : 1).value;
        out.x2 = len('x2', '100%', vb ? vb[2] : 1).value;
        out.y2 = len('y2', '0', vb ? vb[3] : 1).value;
      } else {
        const b = bbox || { x: 0, y: 0, w: 1, h: 1 };
        out.x1 = b.x + len('x1', '0', 1).value * b.w;
        out.y1 = b.y + len('y1', '0', 1).value * b.h;
        out.x2 = b.x + len('x2', '1', 1).value * b.w;
        out.y2 = b.y + len('y2', '0', 1).value * b.h;
      }
    } else {
      if (units === 'userSpaceOnUse') {
        out.cx = len('cx', '50%', vb ? vb[2] : 1).value;
        out.cy = len('cy', '50%', vb ? vb[3] : 1).value;
        out.r = len('r', '50%', vb ? Math.hypot(vb[2], vb[3]) / Math.SQRT2 : 1).value;
      } else {
        const b = bbox || { x: 0, y: 0, w: 1, h: 1 };
        const cxUnit = len('cx', '0.5', 1).value;
        const cyUnit = len('cy', '0.5', 1).value;
        out.cx = b.x + cxUnit * b.w;
        out.cy = b.y + cyUnit * b.h;
        out.r = len('r', '0.5', 1).value * Math.hypot(b.w, b.h) / Math.SQRT2;
      }
      if (a.fx !== undefined || a.fy !== undefined) {
        if (units === 'userSpaceOnUse') {
          out.fx = len('fx', String(out.cx), vb ? vb[2] : 1).value;
          out.fy = len('fy', String(out.cy), vb ? vb[3] : 1).value;
        } else {
          const b = bbox || { x: 0, y: 0, w: 1, h: 1 };
          const cxUnit = len('cx', '0.5', 1).value;
          const cyUnit = len('cy', '0.5', 1).value;
          if (a.fx !== undefined) out.fx = b.x + len('fx', String(cxUnit), 1).value * b.w;
          if (a.fy !== undefined) out.fy = b.y + len('fy', String(cyUnit), 1).value * b.h;
        }
      }
    }
    const stops = raw.stops.filter((c) => c.name === 'stop').map((stop) => {
      const inline = parseStyleAttr(stop.attrs.style);
      const offRaw = stop.attrs.offset ?? inline.offset ?? '0';
      const off = clamp01(lengthValue(offRaw, 1).value);
      return [Math.round(off * 10000) / 10000, gradientColorHex(parseStopColor(stop), alphaMul)];
    });
    if (!stops.length) stops.push([0, gradientColorHex([0, 0, 0, alphaMul])], [1, gradientColorHex([0, 0, 0, alphaMul])]);
    if (stops.length > MAX_STOPS) throw new Error(`${file}: gradient has more than ${MAX_STOPS} stops`);
    out.st = stops;
    if (!isIdentityish(m)) out.m = m.map((v) => Math.round(v * 10000) / 10000);

    const key = JSON.stringify(out);
    if (gradientIndexes.has(key)) return gradientIndexes.get(key);
    if (gradients.length >= MAX_GRADIENTS) throw new Error(`${file}: more than ${MAX_GRADIENTS} gradients`);
    gradients.push(out);
    gradientIndexes.set(key, gradients.length - 1);
    return gradients.length - 1;
  }

  function paint(rawValue, st, bbox, ctm, alphaMul, extraOpacity) {
    const raw = String(rawValue ?? '').trim();
    if (!raw || raw === 'none') return undefined;
    const url = raw.match(/^url\(\s*(['"]?)(.*?)\1\s*\)(.*)$/);
    if (url) {
      const target = url[2];
      if (!target.startsWith('#')) {
        warn(`${file}: non-local url() paint reference dropped`);
        return undefined;
      }
      const idx = addGradient(target.slice(1), bbox, ctm, alphaMul * extraOpacity);
      return idx === null ? undefined : idx;
    }
    const c = parseColor(raw);
    if (!c) return undefined;
    if (c === 'current') {
      if (st.colorSet && st.color && st.color !== 'currentColor') {
        const concrete = parseColor(st.color);
        if (concrete && concrete !== 'current') return colorHex(concrete, alphaMul * extraOpacity);
      }
      return 'c';
    }
    return colorHex(c, alphaMul * extraOpacity);
  }

  function numeric(raw, fallback) {
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  function emitShape(el, rawSegments, ctm, st, inheritedOpacity) {
    if (!rawSegments.length) return;
    const finalSegments = transformSegments(rawSegments, ctm);
    coordinatePoints += countPoints(finalSegments);
    if (coordinatePoints > MAX_POINTS) throw new Error(`${file}: more than ${MAX_POINTS} coordinate points`);
    if (paths.length >= MAX_PATHS) throw new Error(`${file}: more than ${MAX_PATHS} paths`);
    const localBBox = segmentBounds(rawSegments) || { x: 0, y: 0, w: 1, h: 1 };
    const opacity = inheritedOpacity * parseAlpha(st.opacity);
    const fillOp = parseAlpha(st['fill-opacity']);
    const strokeOp = parseAlpha(st['stroke-opacity']);
    const f = paint(st.fill ?? '#000000', st, localBBox, ctm, opacity, fillOp);
    const s = paint(st.stroke ?? 'none', st, localBBox, ctm, opacity, strokeOp);
    if (f === undefined && s === undefined) return;
    const p = { d: serializeSegments(finalSegments) };
    if (f !== undefined) p.f = f;
    if (s !== undefined) {
      p.s = s;
      const scale = matScale(ctm);
      const sw = numeric(st['stroke-width'], 1) * scale;
      if (sw > 0 && Math.abs(sw - 1) > 1e-9) p.sw = Math.round(sw * 100) / 100;
      const cap = st['stroke-linecap'];
      if (cap === 'round') p.lc = 'r';
      else if (cap === 'square') p.lc = 's';
      const join = st['stroke-linejoin'];
      if (join === 'round') p.lj = 'r';
      else if (join === 'bevel') p.lj = 'b';
      const ml = numeric(st['stroke-miterlimit'], 4);
      if (Math.abs(ml - 4) > 1e-9) p.ml = Math.round(ml * 100) / 100;
      const dash = String(st['stroke-dasharray'] || 'none').trim();
      if (dash !== 'none') {
        const da = parseNumberList(dash.replace(/,/g, ' ')).filter((v) => Number.isFinite(v) && v >= 0).map((v) => Math.round(v * scale * 100) / 100);
        if (da.length) p.da = da;
      }
    }
    if ((st['fill-rule'] || '').toLowerCase() === 'evenodd') p.fr = 'e';
    let residual = 1;
    if (f === 'c' && s === undefined) residual = opacity * fillOp;
    else if (s === 'c' && f === undefined) residual = opacity * strokeOp;
    else if (f === 'c' || s === 'c') residual = opacity;
    if (residual < 0.9995) p.o = Math.round(residual * 1000) / 1000;
    paths.push(p);
  }

  function renderElement(el, parentCtm, parentStyle, inheritedOpacity, useDepth = 0, seen = new Set(), referenced = false) {
    if (DROP_ELEMENTS.has(el.name)) return;
    if (el.name === 'defs' || el.name === 'linearGradient' || el.name === 'radialGradient') return;
    if (el.name === 'symbol' && !referenced) return;

    if (el.name === 'use') {
      const href = el.attrs.href ?? el.attrs['xlink:href'];
      if (!href || !href.startsWith('#')) return;
      if (useDepth >= 4) {
        warn(`${file}: <use> depth exceeds 4`);
        return;
      }
      const target = byId.get(href.slice(1));
      if (!target || DROP_ELEMENTS.has(target.name)) {
        warn(`${file}: <use> target ${href} missing or unsupported`);
        return;
      }
      if (seen.has(target)) {
        warn(`${file}: recursive <use> dropped`);
        return;
      }
      const st = computedStyle(el, parentStyle);
      const local = parseTransform(st.transform || el.attrs.transform || '', warn);
      const xy = [1, 0, 0, 1, Number(el.attrs.x) || 0, Number(el.attrs.y) || 0];
      const ctm = matMultiply(matMultiply(parentCtm, local), xy);
      const op = inheritedOpacity * parseAlpha(st.opacity);
      const branch = new Set(seen);
      branch.add(target);
      renderElement(target, ctm, st, op, useDepth + 1, branch, true);
      return;
    }

    if (el.name === 'svg' || el.name === 'g' || el.name === 'symbol') {
      const st = computedStyle(el, parentStyle);
      const local = parseTransform(st.transform || el.attrs.transform || '', warn);
      const ctm = matMultiply(parentCtm, local);
      const op = inheritedOpacity * parseAlpha(st.opacity);
      for (const ch of el.children) renderElement(ch, ctm, st, op, useDepth, seen);
      return;
    }

    if (SHAPES.has(el.name)) {
      const st = computedStyle(el, parentStyle);
      const local = parseTransform(st.transform || el.attrs.transform || '', warn);
      const ctm = matMultiply(parentCtm, local);
      emitShape(el, shapeSegments(el, (m) => warn(m)), ctm, st, inheritedOpacity);
      return;
    }
    if (el.name !== '#root') warn(`${file}: unsupported <${el.name}> dropped`);
  }

  const rootStyle = computedStyle(svg, initialStyle());
  const rootTransform = parseTransform(rootStyle.transform || svg.attrs.transform || '', (m) => warn(m));
  const rootOpacity = parseAlpha(rootStyle.opacity);
  for (const ch of svg.children) renderElement(ch, rootTransform, rootStyle, rootOpacity, 0);

  if (!vb) {
    const all = [];
    // Path data is already normalized enough that control-point bounds are a
    // safe fallback for malformed/missing viewBox metadata.
    vb = [0, 0, 300, 150];
    warn(`${file}: missing usable viewBox; using 0 0 300 150`);
  }

  const vector = { id: '', vb: vb.map((v) => Math.round(v * 100) / 100), p: paths };
  if (gradients.length) vector.g = gradients;
  const canonical = { vb: vector.vb, p: vector.p };
  if (vector.g) canonical.g = vector.g;
  vector.id = crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 10);
  return { vector, warnings };
}

export function compileSvg(text, { file = '<inline svg>' } = {}) {
  return compileSvgDocument(String(text), file);
}

export function svgPlugin() {
  return {
    name: 'match-svg',
    setup(build) {
      build.onLoad({ filter: /\.svg$/ }, async (args) => {
        const text = await fs.promises.readFile(args.path, 'utf8');
        const { vector, warnings } = compileSvg(text, { file: args.path });
        for (const w of warnings) console.warn(`svg warning: ${w}`);
        return {
          contents: `export default ${JSON.stringify(vector)};`,
          loader: 'js',
        };
      });
    },
  };
}
