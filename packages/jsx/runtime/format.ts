// Formatting helpers matching rust/nav-core (cockpit.rs, settings/mod.rs, ui.rs).

import { NUM_KIND, UNIT, type MatchNumWire, type Unit } from './types';

const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;

export const DASH_NUM: MatchNumWire = [NUM_KIND.dash, 0, 0, UNIT.none];


export function num(value: number, decimals = 0, unit: Unit = 'none'): { n: MatchNumWire } {
  return { n: [NUM_KIND.num, value, decimals, UNIT[unit]] };
}

export function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

export function distanceNum(meters: number | null | undefined, metric: boolean): MatchNumWire {
  if (!isFiniteNum(meters)) return DASH_NUM;
  const m = meters < 0 ? 0 : meters;
  if (metric) {
    return [NUM_KIND.num, round1(m / 1000), 1, UNIT.km];
  }
  return [NUM_KIND.num, round1(m / METERS_PER_MILE), 1, UNIT.mi];
}

function roundTo(x: number, step: number): number {
  return Math.round(x / step) * step;
}

export function shortDistanceNum(meters: number | null | undefined, metric: boolean): MatchNumWire {
  if (!isFiniteNum(meters)) return DASH_NUM;
  const m = meters < 0 ? 0 : meters;
  if (metric) {
    if (m < 1000) {
      const r = roundTo(m, 10);
      if (r < 1000) return [NUM_KIND.num, r, 0, UNIT.m];
    }
    return [NUM_KIND.num, round1(m / 1000), 1, UNIT.km];
  }
  const ft = m * FEET_PER_METER;
  if (ft < 1320) {
    return [NUM_KIND.num, roundTo(ft, 10), 0, UNIT.ft];
  }
  return [NUM_KIND.num, round1(m / METERS_PER_MILE), 1, UNIT.mi];
}

export function elevationNum(meters: number | null | undefined, metric: boolean): MatchNumWire {
  if (!isFiniteNum(meters)) return DASH_NUM;
  const m = meters < 0 ? 0 : meters;
  if (metric) {
    return [NUM_KIND.num, Math.round(m), 0, UNIT.m];
  }
  return [NUM_KIND.num, Math.round(m * FEET_PER_METER), 0, UNIT.ft];
}

/** Formats a byte count cleanly (`0 B`, `12 KB`, `4.2 MB`, `1.30 GB`), matching `settings::format_bytes`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const b = Math.floor(bytes);
  if (b < 1000) return `${b} B`;
  if (b < 1_000_000) return `${Math.round(b / 1000)} KB`;
  if (b < 1_000_000_000) return `${(b / 1_000_000).toFixed(1)} MB`;
  return `${(b / 1_000_000_000).toFixed(2)} GB`;
}

/** Up to two uppercase initials for an avatar, matching `ui::initials`. */
export function initials(name: string): string {
  const cleaned = name.trim().replace(/^@+/, '');
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  const a = Array.from(words[0])[0] ?? '';
  const b = Array.from(words[1])[0] ?? '';
  return (a + b).toUpperCase();
}

/** Stable colour index 0..6 for an id (FNV-1a over UTF-8 bytes), matching `ui::hue`. */
export function hue(id: string): number {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < id.length; i++) {
    let cp = id.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < id.length) {
      const lo = id.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      h = Math.imul(h ^ cp, 0x01000193) >>> 0;
    } else if (cp < 0x800) {
      h = Math.imul(h ^ (0xc0 | (cp >> 6)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    } else if (cp < 0x10000) {
      h = Math.imul(h ^ (0xe0 | (cp >> 12)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 6) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    } else {
      h = Math.imul(h ^ (0xf0 | (cp >> 18)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 12) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 6) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    }
  }
  return h % 7;
}
