'use strict';

// Zero-dependency OTA bundle store for Match JSX screens.
// Serves `manifest.json` and `<id>.js` with SHA-256 digests and ETag / If-None-Match
// caching. No login is required so offline/signed-out screens always stay current.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SAFE_ID = /^[a-z0-9_-]+$/;

function etagOf(text) {
  const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);
  return `"mb-${hash}"`;
}

/**
 * Create an OTA bundle server helper backed by a directory containing
 * `manifest.json` and `<screenId>.js` bundles.
 *
 * @param {{ bundlesDir: string, urlPrefix?: string }} options
 */
function createBundleStore({ bundlesDir, urlPrefix = '/api/match-bundles' }) {
  let cachedManifestMtime = 0;
  let cachedManifest = null;
  const fileCache = new Map();

  function loadManifest() {
    const manifestPath = path.join(bundlesDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    const stat = fs.statSync(manifestPath);
    if (cachedManifest && stat.mtimeMs === cachedManifestMtime) {
      return cachedManifest;
    }
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    cachedManifest = parsed;
    cachedManifestMtime = stat.mtimeMs;
    fileCache.clear();
    return parsed;
  }

  function manifestForSchema(schemaParam) {
    const manifest = loadManifest();
    if (!manifest || !Array.isArray(manifest.bundles)) return null;
    const parsed = Number.parseInt(String(schemaParam ?? '1'), 10);
    const clientSchema = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;

    const compatible = manifest.bundles
      .filter((b) => Number(b.minSchema ?? 1) <= clientSchema)
      .map((b) => ({
        id: b.id,
        version: b.version,
        minSchema: Number(b.minSchema ?? 1),
        sha256: b.sha256,
        bytes: b.bytes,
        url: `${urlPrefix}/${b.id}.js`,
      }));

    const body = JSON.stringify({
      schemaVersion: manifest.schemaVersion ?? 1,
      clientSchema,
      bundles: compatible,
    });
    return { body, etag: etagOf(body) };
  }

  function bundleFile(id) {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) return null;
    const manifest = loadManifest();
    if (!manifest || !Array.isArray(manifest.bundles)) return null;
    const entry = manifest.bundles.find((b) => b.id === id);
    if (!entry) return null;

    const cached = fileCache.get(id);
    if (cached) return cached;

    const filePath = path.join(bundlesDir, `${id}.js`);
    if (!fs.existsSync(filePath)) return null;
    const code = fs.readFileSync(filePath, 'utf8');
    const sha256 = crypto.createHash('sha256').update(code).digest('hex');
    const out = {
      id,
      version: entry.version,
      minSchema: Number(entry.minSchema ?? 1),
      sha256,
      etag: `"mb-${id}-${sha256.slice(0, 16)}"`,
      code,
    };
    fileCache.set(id, out);
    return out;
  }

  return { manifestForSchema, bundleFile };
}

module.exports = { createBundleStore };
