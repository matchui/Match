// `<Canvas>`: writes its shapes as the one text program every renderer parses. The grammar, the limits and
// what a program draws are in `packages/dev/web/canvas.js`; the phones' twins follow it.
import { readPath } from './svg-path.mjs';
import type { MatchNodeWire } from './types';

/** A colour (`#RRGGBB`, `#RRGGBBAA`, `rgba(…)`), a theme tone (`accent`, `ink`, `green`…), either with an alpha
 *  after `@` (`accent@0.4`), or one for each scheme. */
export type CanvasColor = string | { light: string; dark: string };
/** A colour, or a gradient whose line or circle is in view-box units. */
export type CanvasPaint =
  | CanvasColor
  | { linear: [x1: number, y1: number, x2: number, y2: number]; stops: Array<[offset: number, color: CanvasColor]> }
  | { radial: [cx: number, cy: number, r: number]; stops: Array<[offset: number, color: CanvasColor]> };

/** The shape nodes a Canvas collects from its children; they never reach the wire. */
export function canvasShape(tag: string, props: Record<string, any>, children: MatchNodeWire[]): MatchNodeWire {
  return { t: tag, id: props.id, p: props, c: children };
}

// A path written by hand may hold anything. It must not end the step: what doesn't parse is an empty
// drawing, which `match lint-wire` names.
const raw = (d: string) => d.replace(/[;|]/g, '?');
const word = (s: unknown) => String(s).replace(/[;|/\s]/g, '');

export function canvasProgram(props: Record<string, any>, shapes: MatchNodeWire[]): { cv: string; c: MatchNodeWire[] } {
  const vb: number[] = props.viewBox?.length === 2 ? [0, 0, ...props.viewBox] : (props.viewBox ?? []);
  // Enough digits for the drawing's own scale: a view box 1 high needs more than one 300 high.
  const small = Math.min(Math.abs(vb[2]), Math.abs(vb[3])) || 1;
  const unit = 10 ** Math.max(3, Math.min(6, 5 - Math.floor(Math.log10(small))));
  // A number that isn't one makes the step it belongs to unusable: null skips it, the rest is drawn.
  const nums = (list: unknown[]): string | null => {
    let out = '';
    for (const v of list) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      out += (out ? ' ' : '') + Math.round(v * unit) / unit;
    }
    return out;
  };
  /** Path data as it is when it is already absolute M L C Z, else the same path written that way. */
  const data = (d: string): string => {
    const segs = /[^MLCZ0-9eE., +-]/.test(d) ? readPath(d) : null;
    return segs ? segs.map((s) => s.c + (nums(s.p) ?? '')).join('') : raw(d);
  };
  const colour = (c: CanvasColor): string => (typeof c === 'string' ? word(c) : `${word(c.light)}/${word(c.dark)}`);
  const grads: string[] = [];
  const paint = (p: any): string | null => {
    if (typeof p === 'string' || p.light !== undefined) return colour(p);
    const geo = nums(p.linear ?? p.radial ?? [NaN]);
    const off = nums((p.stops ?? []).map((s: any) => s[0]));
    if (geo === null || !off) return null;
    const step = `${p.linear ? 'gl' : 'gr'}|b${geo}|o${off}|c${p.stops.map((s: any) => colour(s[1])).join(' ')}`;
    const at = grads.indexOf(step);
    return `~${at < 0 ? grads.push(step) - 1 : at}`;
  };
  const steps: string[] = [];
  const placed: MatchNodeWire[] = [];
  let draws = false;

  const pathOf = (p: Record<string, any>): string | null => {
    if (p.points) {
      if (p.points.length < 2) return null;
      let d = '';
      for (const pt of p.points) {
        const xy = nums([pt[0], pt[1]]);
        if (xy === null) return null;
        d += (d ? 'L' : 'M') + xy;
      }
      return p.close ? `${d}Z` : d;
    }
    return typeof p.d === 'string' && p.d ? data(p.d) : null;
  };

  const write = (nodes: MatchNodeWire[]): void => {
    for (const node of nodes as any[]) {
      const p = node.p ?? {};
      const kind = String(node.t);
      const id = node.id !== undefined ? `|i${word(node.id)}` : '';
      let ok = true;
      /** A field from numbers; one bad number drops the step. */
      const field = (letter: string, list: unknown[]): string => {
        const v = nums(list);
        if (v === null) ok = false;
        return `|${letter}${v}`;
      };
      const radius = (r: unknown): string => (r ? field('q', Array.isArray(r) ? r : [r]) : '');

      if (kind === 'cv.at') {
        const [ax, ay] = ANCHORS[p.anchor as string] ?? ANCHORS.center;
        const step = `@${id}${field('b', [p.x, p.y, ax, ay, p.dx ?? 0, p.dy ?? 0])}`;
        const kids = node.c ?? [];
        if (!ok || !kids.length) continue;
        steps.push(step);
        placed.push(kids.length === 1 ? kids[0] : { t: 'stack', c: kids });
        continue;
      }
      if (kind === 'cv.group') {
        let s = `(${id}`;
        if (p.x || p.y || p.rotate || p.scale !== undefined) {
          const sc = Array.isArray(p.scale) ? p.scale : [p.scale ?? 1, p.scale ?? 1];
          s += field('x', [p.x ?? 0, p.y ?? 0, p.rotate ?? 0, sc[0], sc[1], p.origin?.[0] ?? 0, p.origin?.[1] ?? 0]);
        }
        if (p.opacity !== undefined) s += field('o', [p.opacity]);
        if (typeof p.clip === 'string') s += `|d${data(p.clip)}${p.evenOdd ? '|e' : ''}`;
        else if (Array.isArray(p.clip)) s += field('r', p.clip) + radius(p.clipRadius);
        if (!ok) continue;
        steps.push(s);
        write(node.c ?? []);
        steps.push(')');
        continue;
      }

      let s = '';
      let line = false;
      if (kind === 'cv.path') {
        const d = pathOf(p);
        if (d === null) continue;
        s = `p${id}|d${d}`;
        line = true;
      } else if (kind === 'cv.line') {
        const [a, b] = [nums([p.x1, p.y1]), nums([p.x2, p.y2])];
        if (a === null || b === null) continue;
        s = `p${id}|dM${a}L${b}`;
        line = true;
      } else if (kind === 'cv.rect') s = `r${id}${field('b', [p.x ?? 0, p.y ?? 0, p.w, p.h])}${radius(p.radius)}`;
      else if (kind === 'cv.circle') s = `c${id}${field('b', [p.cx, p.cy, p.r])}`;
      else if (kind === 'cv.arc') {
        s = `a${id}${field('b', [p.cx, p.cy, p.r, p.start ?? 0, p.sweep])}${p.wedge ? '|z' : ''}`;
        line = !p.wedge;
      } else continue; // Not a shape: only <Canvas.At> places other nodes.

      // With no paint at all a line is stroked and an area filled, in the text colour.
      const fill = p.fill ?? (p.stroke === undefined && !line ? 'ink' : undefined);
      const stroke = p.stroke ?? (p.fill === undefined && line ? 'ink' : undefined);
      if (fill !== undefined && fill !== null) { const f = paint(fill); if (f) s += `|f${f}`; }
      if (p.evenOdd) s += '|e';
      if (stroke !== undefined && stroke !== null) {
        const f = paint(stroke);
        if (f) s += `|s${f}`;
        if (p.strokeWidth !== undefined) s += field('w', [p.strokeWidth]);
        if (p.dash?.length) s += field('k', p.dash);
        if (p.cap === 'round' || p.cap === 'square') s += `|c${p.cap[0]}`;
        if (p.join === 'round' || p.join === 'bevel') s += `|j${p.join[0]}`;
        if (p.miter !== undefined) s += field('m', [p.miter]);
        if (p.trim) s += field('t', [p.trim[0], p.trim[1]]);
        if (p.drawIn) { s += '|u'; draws = true; }
      }
      if (p.opacity !== undefined) s += field('o', [p.opacity]);
      if (ok) steps.push(s);
    }
  };
  write(shapes);

  const animate = props.animate === true ? 350 : (props.animate ?? (draws ? 700 : 0));
  const head = `1|v${nums(vb)}${props.fit === 'stretch' ? '|fs' : ''}${animate ? `|m${nums([animate])}` : ''}`;
  return { cv: [head, ...grads, ...steps].join(';'), c: placed };
}

const ANCHORS: Record<string, [number, number]> = {
  center: [0.5, 0.5], top: [0.5, 0], bottom: [0.5, 1], start: [0, 0.5], end: [1, 0.5],
  'top-start': [0, 0], 'top-end': [1, 0], 'bottom-start': [0, 1], 'bottom-end': [1, 1],
};
