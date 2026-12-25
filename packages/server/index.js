'use strict';

// Zero-dependency OTA bundle store for Match JSX screens.
// Serves the manifest and the bundles with SHA-256 digests and ETag / If-None-Match
// caching. No login is required so offline/signed-out screens always stay current.
//
// Several builds of one screen can be on offer at once: the build of HEAD
// (`<bundlesDir>/manifest.json` + `<id>.js`) and the pinned ones
// (`<pinsDir>/pins.json` + `<id>/<built>-<sha12>.js`). Each client gets the newest
// build it satisfies. The contract is docs/OTA_TARGETING.md.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SAFE_ID = /^[a-z0-9_-]+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const PLATFORM = /^[a-z][a-z0-9_-]{0,31}$/;
const BUCKET = /^[0-9]{1,2}$/;
const SIGNATURE = /^[A-Za-z0-9+/]{64,128}={0,2}$/;

// ── Version ranges ─────────────────────────────────────────────────────────────────────
// A CommonJS copy of packages/jsx/version-range.mjs, which is the source: change that file
// first, then this one. Both run packages/jsx/test/version-range.vectors.json.

const SEGMENT = /^[0-9]{1,9}$/;
const OPERATORS = ['>=', '<=', '>', '<', '='];

function parseVersion(version) {
  const parts = String(version ?? '').trim().split('.');
  const out = [0, 0, 0, 0];
  for (let i = 0; i < 4 && i < parts.length; i++) {
    if (SEGMENT.test(parts[i])) out[i] = Number(parts[i]);
  }
  return out;
}

function compareVersions(a, b) {
  const left = Array.isArray(a) ? a : parseVersion(a);
  const right = Array.isArray(b) ? b : parseVersion(b);
  for (let i = 0; i < 4; i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** A version spelled strictly: 1 to 4 segments of 1 to 9 digits. */
function strictVersion(text) {
  const parts = String(text).split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  if (!parts.every((p) => SEGMENT.test(p))) return null;
  return parseVersion(text);
}

function parseRange(range) {
  if (typeof range !== 'string') return null;
  const text = range.trim();
  if (text === '' || text === '*') return [];
  const out = [];
  for (const token of text.split(/\s+/)) {
    const op = OPERATORS.find((o) => token.startsWith(o)) ?? '';
    const version = strictVersion(token.slice(op.length));
    if (!version) return null;
    out.push({ op: op || '=', version });
  }
  return out;
}

function satisfies(version, range) {
  const comparators = parseRange(range);
  if (!comparators) return false;
  const v = parseVersion(version);
  return comparators.every(({ op, version: want }) => {
    const c = compareVersions(v, want);
    switch (op) {
      case '>=': return c >= 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      case '<': return c < 0;
      default: return c === 0;
    }
  });
}

// ── Clients and names ──────────────────────────────────────────────────────────────────

function etagOf(text) {
  const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);
  return `"mb-${hash}"`;
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Who is asking, or `null` for a client that did not say (every app shipped before
 * targeting) or said something unusable. A platform is a lowercase word; an app version is
 * 1 to 4 dot-separated numbers, nothing else: `1.25-beta` or a date does not identify.
 */
function identify(platform, app) {
  if (typeof platform !== 'string' || typeof app !== 'string') return null;
  const p = platform.trim().toLowerCase();
  const v = app.trim();
  if (!PLATFORM.test(p) || !strictVersion(v)) return null;
  return { platform: p, app: v };
}

/** The client's rollout bucket, 0 to 99, or `null` for an app from before rollouts. */
function bucketOf(bucket) {
  const text = String(bucket ?? '').trim();
  return BUCKET.test(text) ? Number(text) : null;
}

/**
 * Whether a bucket is in the first `percent` of phones for one build. The build's sha256 turns the
 * wheel, so it is not always the same phones that go first; raising `percent` only ever adds some.
 */
function inRollout(sha256, percent, bucket) {
  if (percent >= 100) return true;
  if (bucket === null || percent <= 0) return false;
  return (bucket + (Number.parseInt(sha256.slice(0, 8), 16) % 100)) % 100 < percent;
}

/** True when `requires` asks for nothing: absent, not an object, or without keys. */
function requiresNothing(requires) {
  return !requires || typeof requires !== 'object' || Array.isArray(requires) || Object.keys(requires).length === 0;
}

/**
 * The name in `GET <prefix>/<name>.js`: `<id>` (the HEAD build) or `<id>.<sha256>` (exactly
 * that build). `{id, sha}` with `sha` null for the first form; `null` for anything else.
 */
function parseBundleName(name) {
  if (typeof name !== 'string') return null;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return SAFE_ID.test(name) ? { id: name, sha: null } : null;
  const id = name.slice(0, dot);
  const sha = name.slice(dot + 1);
  if (!SAFE_ID.test(id) || !SHA256.test(sha)) return null;
  return { id, sha };
}

function stamp(filePath) {
  try {
    const s = fs.statSync(filePath);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '-';
  }
}

/**
 * Create an OTA bundle server helper.
 *
 * @param {object} options
 * @param {string} options.bundlesDir   the build output: `manifest.json` and `<id>.js`
 * @param {string} [options.pinsDir]    pinned builds: `pins.json` and `<id>/<built>-<sha12>.js`
 * @param {string} [options.revokedPath] `{"revoked":[{"sha256":"…","note":"…"}]}`; a missing file is none
 * @param {string} [options.rolloutPath] `{"rollouts":[{"sha256":"…","percent":5}]}`; a build not listed goes to everyone
 * @param {string} [options.signaturesPath] what `match sign` wrote; default `<bundlesDir>/signatures.json`
 * @param {string} [options.urlPrefix]
 */
function createBundleStore({
  bundlesDir,
  pinsDir = null,
  revokedPath = null,
  rolloutPath = null,
  signaturesPath = path.join(bundlesDir, 'signatures.json'),
  urlPrefix = '/api/match-bundles',
}) {
  const manifestPath = path.join(bundlesDir, 'manifest.json');
  const pinsPath = pinsDir ? path.join(pinsDir, 'pins.json') : null;
  let stateKey = null;
  let state = null;

  /** Everything on disk, re-read when one of the files it comes from changes. */
  function load() {
    const key = [manifestPath, pinsPath, revokedPath, rolloutPath, signaturesPath].map((p) => (p ? stamp(p) : '')).join('|');
    if (state && key === stateKey) return state;

    if (!fs.existsSync(manifestPath)) return null;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || !Array.isArray(manifest.bundles)) return null;

    const revoked = new Set();
    if (revokedPath && fs.existsSync(revokedPath)) {
      const parsed = JSON.parse(fs.readFileSync(revokedPath, 'utf8'));
      for (const r of Array.isArray(parsed?.revoked) ? parsed.revoked : []) {
        const sha = String((r && typeof r === 'object' ? r.sha256 : r) ?? '').trim().toLowerCase();
        if (SHA256.test(sha)) revoked.add(sha);
      }
    }

    /** sha256 -> the share of phones a build is offered to. An entry that makes no sense offers it to nobody. */
    const rollouts = new Map();
    if (rolloutPath && fs.existsSync(rolloutPath)) {
      const parsed = JSON.parse(fs.readFileSync(rolloutPath, 'utf8'));
      for (const r of Array.isArray(parsed?.rollouts) ? parsed.rollouts : []) {
        const sha = String(r?.sha256 ?? '').trim().toLowerCase();
        const ok = typeof r?.percent === 'number' && r.percent >= 0 && r.percent <= 100;
        if (SHA256.test(sha)) rollouts.set(sha, ok ? r.percent : 0);
      }
    }

    /** `<id>.<sha256>` -> its signatures, one per signing key. The phone checks them; the server only passes them on. */
    const signatures = new Map();
    if (signaturesPath && fs.existsSync(signaturesPath)) {
      const parsed = JSON.parse(fs.readFileSync(signaturesPath, 'utf8'));
      for (const [name, sigs] of Object.entries(parsed?.signatures ?? {})) {
        const good = (Array.isArray(sigs) ? sigs : []).filter((x) => typeof x === 'string' && SIGNATURE.test(x));
        if (good.length) signatures.set(name, good);
      }
    }

    /** id -> builds on offer, newest first; the HEAD build first among equals. */
    const byId = new Map();
    const add = (entry, filePath, head) => {
      const id = entry?.id;
      const sha256 = String(entry?.sha256 ?? '').toLowerCase();
      if (typeof id !== 'string' || !SAFE_ID.test(id) || !SHA256.test(sha256)) return;
      const list = byId.get(id) ?? [];
      if (list.some((c) => c.sha256 === sha256)) return;
      const built = Number(entry.built);
      list.push({
        id,
        version: String(entry.version ?? ''),
        minSchema: Number(entry.minSchema ?? 1),
        built: Number.isFinite(built) && built > 0 ? built : 0,
        sha256,
        bytes: entry.bytes,
        requires: requiresNothing(entry.requires) ? null : entry.requires,
        filePath,
        head,
      });
      byId.set(id, list);
    };
    for (const b of manifest.bundles) add(b, path.join(bundlesDir, `${b?.id}.js`), true);
    if (pinsPath && fs.existsSync(pinsPath)) {
      const parsed = JSON.parse(fs.readFileSync(pinsPath, 'utf8'));
      for (const p of Array.isArray(parsed?.pins) ? parsed.pins : []) {
        // The path is rebuilt from the entry's own fields, never taken from `file`.
        const sha = String(p?.sha256 ?? '').toLowerCase();
        add(p, path.join(pinsDir, String(p?.id), `${Number(p?.built)}-${sha.slice(0, 12)}.js`), false);
      }
    }
    for (const list of byId.values()) {
      list.sort((a, b) => b.built - a.built || Number(b.head) - Number(a.head) || (a.sha256 < b.sha256 ? -1 : 1));
    }

    state = { schemaVersion: manifest.schemaVersion ?? 1, byId, revoked, rollouts, signatures, code: new Map() };
    stateKey = key;
    return state;
  }

  /** The build's text, or `null` when its file is missing or does not hash to its sha256. */
  function codeOf(s, candidate) {
    if (s.code.has(candidate.sha256)) return s.code.get(candidate.sha256);
    let code = null;
    try {
      const text = fs.readFileSync(candidate.filePath, 'utf8');
      if (sha256Hex(text) === candidate.sha256) code = text;
    } catch {}
    s.code.set(candidate.sha256, code);
    return code;
  }

  function eligible(candidate, clientSchema, client) {
    if (candidate.minSchema > clientSchema) return false;
    if (!candidate.requires) return true;
    // An app from before targeting ignores `requires`, so it never gets a build that has one.
    if (!client) return false;
    const app = candidate.requires.app;
    if (app && typeof app === 'object' && Object.prototype.hasOwnProperty.call(app, client.platform)) {
      return satisfies(client.app, app[client.platform]);
    }
    return true;
  }

  /**
   * The manifest for one client: per screen, the newest build it can take.
   * `platform` and `app` are both absent for an app from before targeting, `bucket` for one from
   * before rollouts: that one gets a build only once it goes to everyone.
   *
   * @param {{schema?: unknown, platform?: unknown, app?: unknown, bucket?: unknown}} [client]
   * @returns {{body: string, etag: string} | null} `null` when there is no built manifest
   */
  function manifestFor({ schema, platform, app, bucket } = {}) {
    const s = load();
    if (!s) return null;
    const parsed = Number.parseInt(String(schema ?? '1'), 10);
    const clientSchema = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    const client = identify(platform, app);
    const phone = bucketOf(bucket);

    const bundles = [];
    /** Screens with a newer build this client is not in the rollout of yet: it keeps the copy it holds. */
    const waiting = [];
    for (const id of [...s.byId.keys()].sort()) {
      let later = false;
      const pick = s.byId.get(id).find((c) => {
        if (s.revoked.has(c.sha256) || !eligible(c, clientSchema, client) || codeOf(s, c) === null) return false;
        if (inRollout(c.sha256, s.rollouts.get(c.sha256) ?? 100, phone)) return true;
        later = true;
        return false;
      });
      if (later) waiting.push(id);
      if (!pick) continue;
      const sigs = s.signatures.get(`${pick.id}.${pick.sha256}`);
      bundles.push({
        id: pick.id,
        version: pick.version,
        minSchema: pick.minSchema,
        ...(pick.built ? { built: pick.built } : {}),
        sha256: pick.sha256,
        bytes: pick.bytes,
        ...(pick.requires ? { requires: pick.requires } : {}),
        ...(sigs ? { sigs } : {}),
        url: `${urlPrefix}/${pick.id}.${pick.sha256}.js`,
      });
    }

    const body = JSON.stringify({
      schemaVersion: s.schemaVersion,
      clientSchema,
      bundles,
      revoked: [...s.revoked].sort(),
      ...(waiting.length ? { waiting } : {}),
    });
    return { body, etag: etagOf(body) };
  }

  /** Back-compat: the manifest for a client that only says its schema. */
  function manifestForSchema(schemaParam) {
    return manifestFor({ schema: schemaParam });
  }

  /**
   * One build of a screen: the HEAD build without `sha`, exactly that build with it.
   * `null` for an unknown id or sha, a revoked build, or a file that no longer hashes to
   * the sha256 it is listed under.
   */
  function bundleFile(id, sha) {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) return null;
    if (sha != null && (typeof sha !== 'string' || !SHA256.test(sha))) return null;
    const s = load();
    if (!s) return null;
    const list = s.byId.get(id) ?? [];
    const candidate = sha == null ? list.find((c) => c.head) : list.find((c) => c.sha256 === sha);
    if (!candidate || s.revoked.has(candidate.sha256)) return null;
    const code = codeOf(s, candidate);
    if (code === null) return null;
    return {
      id,
      version: candidate.version,
      minSchema: candidate.minSchema,
      sha256: candidate.sha256,
      etag: `"mb-${id}-${candidate.sha256.slice(0, 16)}"`,
      code,
    };
  }

  return { manifestFor, manifestForSchema, bundleFile };
}

module.exports = {
  createBundleStore,
  parseBundleName,
  inRollout,
  // The range rules, for tests and for servers that gate other things on the app version.
  parseVersion,
  compareVersions,
  parseRange,
  satisfies,
};
