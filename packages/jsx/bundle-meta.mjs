// What a built bundle says about itself, and the pins index.
//
// A bundle that declares `requires`, `data`, `collections` and/or `theme` carries them in its second line,
// `/*match-meta:<json>*/`, right under `/*match-built:<unix s>*/`, so a client and the
// server can read them without running the bundle. A bundle that declares neither has
// no second line and is byte-identical to what it was before the header existed.
//
// See docs/OTA_TARGETING.md.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validRange } from './version-range.mjs';

export const BUILT_PREFIX = '/*match-built:';
export const META_PREFIX = '/*match-meta:';
const REQUIRES_KEYS = ['app', 'caps', 'ui', 'data'];
const SAFE_ID = /^[a-z0-9_-]+$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The verb of an app that keeps a bundle's own collections and sends their records (docs/DATA.md). */
const OUTBOX_CAP = 'data.send';
const COLLECTION_KEYS = ['name', 'version', 'fields', 'migrations', 'send'];
const SEND_KEYS = ['to', 'body', 'take', 'retrySec', 'retryMaxSec', 'againSec', 'until', 'forSec'];

/** Problems the app's store would refuse `collections` for, found before anything ships. Whether
 *  an endpoint and its facts are allowed is only known by the app's own schema. */
function collectionErrors(id, collections) {
  if (!Array.isArray(collections)) return ['collections must be an array'];
  const errors = [];
  const seen = new Set();
  for (const c of collections) {
    const name = c?.name;
    if (typeof name !== 'string' || !name.startsWith(`${id}.`) || !/^[a-z0-9_]+$/.test(name.slice(String(id).length + 1))) {
      errors.push(`collection ${JSON.stringify(name)} must be named "${id}.<a-z0-9_>"`);
      continue;
    }
    if (seen.has(name)) errors.push(`collection ${name} is declared twice`);
    seen.add(name);
    for (const key of Object.keys(c)) if (!COLLECTION_KEYS.includes(key)) errors.push(`collection ${name} cannot set ${key}`);
    if (c.version != null && (!Number.isInteger(c.version) || c.version < 1)) errors.push(`collection ${name}: version must be a positive integer`);
    if (c.send == null) continue;
    if (!isObject(c.send) || !/^(POST|PUT|PATCH|DELETE) \/[^/*]/.test(c.send.to ?? '')) {
      errors.push(`collection ${name}: send.to must be like "POST /api/things/{field}"`);
      continue;
    }
    for (const key of Object.keys(c.send)) if (!SEND_KEYS.includes(key)) errors.push(`collection ${name}: send.${key} is not known (known: ${SEND_KEYS.join(', ')})`);
    if ((c.send.againSec == null) !== (c.send.until == null)) errors.push(`collection ${name}: send.againSec and send.until go together`);
  }
  return errors;
}

/**
 * Problems with a bundle's `requires` and `data`, as messages; empty when both are fine.
 * Absent (`undefined`/`null`) members are fine.
 * @param {{ id?: string, requires?: any, data?: any, theme?: any, collections?: any }} [meta]
 */
export function metaErrors({ id, requires, data, theme, collections } = {}) {
  const errors = collections == null ? [] : collectionErrors(id, collections);
  if (theme != null) {
    if (!isObject(theme) || !isObject(theme.light)) errors.push('theme needs a light scheme: { light: { ink: "#111111", … }, dark: { … } }');
    for (const scheme of ['light', 'dark']) {
      if (theme[scheme] == null) continue;
      for (const [name, color] of Object.entries(theme[scheme])) {
        if (typeof color !== 'string' || !/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) errors.push(`theme.${scheme}.${name} must be #RRGGBB or #RRGGBBAA`);
      }
    }
  }
  if (requires != null) {
    if (!isObject(requires)) {
      errors.push('requires must be an object');
    } else {
      for (const key of Object.keys(requires)) {
        if (!REQUIRES_KEYS.includes(key)) errors.push(`requires.${key} is not a known requirement (known: ${REQUIRES_KEYS.join(', ')})`);
      }
      if (requires.app != null) {
        if (!isObject(requires.app)) {
          errors.push('requires.app must be an object of platform -> version range');
        } else {
          for (const [platform, range] of Object.entries(requires.app)) {
            if (range === undefined) continue;
            if (typeof range !== 'string') errors.push(`requires.app.${platform} must be a version range string`);
            else if (!validRange(range)) errors.push(`requires.app.${platform}: malformed version range ${JSON.stringify(range)} (write comparators like ">=1.25 <1.27")`);
          }
        }
      }
      for (const key of ['caps', 'ui']) {
        const list = requires[key];
        if (list == null) continue;
        if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) errors.push(`requires.${key} must be an array of strings`);
      }
      if (requires.data != null) {
        if (!isObject(requires.data)) {
          errors.push('requires.data must be an object of collection -> version');
        } else {
          for (const [collection, version] of Object.entries(requires.data)) {
            if (!Number.isInteger(version) || version <= 0) errors.push(`requires.data.${collection} must be a positive integer`);
          }
        }
      }
    }
  }
  if (data != null) {
    if (!isObject(data)) {
      errors.push('data must be an object of binding -> query');
    } else {
      for (const [name, query] of Object.entries(data)) {
        if (!isObject(query) || typeof query.from !== 'string' || query.from === '') errors.push(`data.${name} needs a string "from"`);
      }
    }
  }
  return errors;
}

/**
 * `requires` with its empty members dropped and its keys in a fixed order (app, caps, ui,
 * data), or `undefined` when nothing is left. An `app` range of `undefined` is dropped too.
 */
export function normalizeRequires(requires) {
  if (!isObject(requires)) return undefined;
  const out = {};
  if (isObject(requires.app)) {
    const app = {};
    for (const [platform, range] of Object.entries(requires.app)) {
      if (typeof range === 'string') app[platform] = range;
    }
    if (Object.keys(app).length) out.app = app;
  }
  for (const key of ['caps', 'ui']) {
    if (Array.isArray(requires[key]) && requires[key].length) out[key] = [...requires[key]];
  }
  if (isObject(requires.data) && Object.keys(requires.data).length) out.data = { ...requires.data };
  return Object.keys(out).length ? out : undefined;
}

/** `{requires?, data?, collections?, theme?}` of a bundle export, without empty members; `null` when it
 *  declares none. A bundle with collections needs an app that keeps them, so `requires` says so. */
export function bundleMeta(bundle) {
  const meta = {};
  const collections = Array.isArray(bundle?.collections) && bundle.collections.length ? bundle.collections : null;
  const caps = bundle?.requires?.caps ?? [];
  const requires = normalizeRequires(
    collections && !caps.includes(OUTBOX_CAP) ? { ...bundle.requires, caps: [...caps, OUTBOX_CAP] } : bundle?.requires,
  );
  if (requires) meta.requires = requires;
  if (isObject(bundle?.data) && Object.keys(bundle.data).length) meta.data = bundle.data;
  if (collections) meta.collections = collections;
  if (isObject(bundle?.theme)) meta.theme = bundle.theme;
  return Object.keys(meta).length ? meta : null;
}

/**
 * The bundle's second line, newline included, or `''` when the bundle declares neither
 * `requires` nor `data`. Every `*\/` in the JSON is written `*\\/` so the comment cannot
 * close early; that is still the same JSON.
 */
export function metaHeader(bundle) {
  const meta = bundleMeta(bundle);
  if (!meta) return '';
  return `${META_PREFIX}${JSON.stringify(meta).split('*/').join('*\\/')}*/\n`;
}

/** The stamp in a bundle's first line; 0 when it has none. */
export function readBuilt(code) {
  if (!code.startsWith(BUILT_PREFIX)) return 0;
  const end = code.indexOf('*/');
  const n = Number(code.slice(BUILT_PREFIX.length, end < 0 ? 0 : end));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The `{requires?, data?}` a built bundle carries in its second line; `null` when it has no
 * meta line (or the line does not parse).
 */
export function readMeta(code) {
  const firstBreak = code.indexOf('\n');
  if (firstBreak < 0 || !code.startsWith(BUILT_PREFIX)) return null;
  if (!code.startsWith(META_PREFIX, firstBreak + 1)) return null;
  const lineEnd = code.indexOf('\n', firstBreak + 1);
  const line = code.slice(firstBreak + 1, lineEnd < 0 ? code.length : lineEnd);
  if (!line.endsWith('*/')) return null;
  try {
    const meta = JSON.parse(line.slice(META_PREFIX.length, -2));
    return isObject(meta) ? meta : null;
  } catch {
    return null;
  }
}

// ── Pins ────────────────────────────────────────────────────────────────────────────────

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Where a pinned build lives, relative to the pins directory. */
export function pinFile(id, built, sha256) {
  return `${id}/${built}-${sha256.slice(0, 12)}.js`;
}

export function sortPins(pins) {
  return [...pins].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.built - b.built || (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0)));
}

/** The index entry of a built bundle (`{id, version, minSchema, built, sha256, bytes, requires?}`). */
export function pinEntry(built, note) {
  return {
    id: built.id,
    version: built.version,
    minSchema: built.minSchema,
    built: built.built,
    sha256: built.sha256,
    bytes: built.bytes,
    ...(built.requires ? { requires: built.requires } : {}),
    file: pinFile(built.id, built.built, built.sha256),
    ...(note ? { note } : {}),
  };
}

/**
 * The index with `entry` in it. The same id + sha256 is one pin: it is replaced in place (a new
 * note replaces the old one; without a new note the old one stays). Returns `{pins, added}`.
 */
export function upsertPin(pins, entry) {
  const at = pins.findIndex((p) => p.id === entry.id && p.sha256 === entry.sha256);
  if (at < 0) return { pins: sortPins([...pins, entry]), added: true };
  const merged = { ...entry };
  if (!merged.note && pins[at].note) merged.note = pins[at].note;
  const next = [...pins];
  next[at] = merged;
  return { pins: sortPins(next), added: false };
}

/** The pins of `id` whose sha256 starts with `shaPrefix`. */
export function matchPins(pins, id, shaPrefix) {
  const prefix = String(shaPrefix ?? '').toLowerCase();
  if (!/^[0-9a-f]{4,64}$/.test(prefix)) return [];
  return pins.filter((p) => p.id === id && p.sha256.startsWith(prefix));
}

export function readPins(pinsDir) {
  const indexPath = path.join(pinsDir, 'pins.json');
  if (!fs.existsSync(indexPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  if (!parsed || !Array.isArray(parsed.pins)) throw new Error(`${indexPath}: expected {"pins":[…]}`);
  return parsed.pins;
}

export function writePins(pinsDir, pins) {
  fs.mkdirSync(pinsDir, { recursive: true });
  fs.writeFileSync(path.join(pinsDir, 'pins.json'), JSON.stringify({ pins: sortPins(pins) }, null, 2) + '\n', 'utf8');
}

/**
 * Keep one built bundle (`{id, version, minSchema, built, sha256, bytes, requires?, code}`):
 * write its file and upsert the index. Returns `{entry, added}`.
 */
export function addPin(pinsDir, built, note) {
  if (!SAFE_ID.test(built.id)) throw new Error(`cannot pin "${built.id}": not a bundle id`);
  if (sha256Hex(built.code) !== built.sha256) throw new Error(`cannot pin ${built.id}: the code does not hash to ${built.sha256}`);
  const entry = pinEntry(built, note);
  const { pins, added } = upsertPin(readPins(pinsDir), entry);
  const target = path.join(pinsDir, entry.file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, built.code, 'utf8');
  writePins(pinsDir, pins);
  return { entry: pins.find((p) => p.id === entry.id && p.sha256 === entry.sha256), added };
}

/**
 * Drop the one pin of `id` whose sha256 starts with `shaPrefix` (at least 4 hex digits): its file
 * and its index entry. Throws when none or several match.
 */
export function removePin(pinsDir, id, shaPrefix) {
  const pins = readPins(pinsDir);
  const hits = matchPins(pins, id, shaPrefix);
  if (hits.length === 0) throw new Error(`no pin of "${id}" has a sha256 starting with "${shaPrefix}" (give at least 4 hex digits)`);
  if (hits.length > 1) throw new Error(`"${shaPrefix}" matches ${hits.length} pins of "${id}": ${hits.map((p) => p.sha256.slice(0, 16)).join(', ')}; give more digits`);
  const [gone] = hits;
  const target = path.join(pinsDir, pinFile(gone.id, gone.built, gone.sha256));
  fs.rmSync(target, { force: true });
  const dir = path.dirname(target);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  writePins(pinsDir, pins.filter((p) => p !== gone));
  return gone;
}
