#!/usr/bin/env node
// Compiles Match JSX screens (`match-jsx/screens/<id>/index.tsx`) into
// self-contained, ES2019-compatible IIFE bundles in `Shared/match-bundles/`
// plus a manifest (`Shared/match-bundles/manifest.json`) with SHA-256 digests
// and schema version metadata for both bundled offline fallback and OTA sync.
//
// Usage:
//   node match-jsx/build.mjs           # build all screens
//   node match-jsx/build.mjs --screen <id>  # rebuild only one screen and merge manifest
//   node match-jsx/build.mjs --check   # verify committed bundles are up to date
//   node match-jsx/build.mjs --rebaseline  # record the keys the apps being released compile in
//   node match-jsx/build.mjs --pin <id> [<id>…] [--note "text"]  # keep this build for the apps a newer one will leave behind
//   node match-jsx/build.mjs --unpin <id> <sha-prefix>           # drop one kept build
//
// A screen that declares `requires` and/or `data` gets a second line, `/*match-meta:<json>*/`,
// and its manifest entry gets `requires`; the server then offers each app the newest build it
// satisfies, from this build and the pinned ones (docs/OTA_TARGETING.md).
//
// Strings travel with the bundle: a catalog key the screen uses that is not in
// Shared/i18n/match-baseline.json (the keys compiled into the oldest app that
// can load these bundles) is packed into the bundle with every translation, and
// native `tr()` falls back to it only when the installed app lacks the key.
// A key-shaped literal in a catalog namespace that is not a catalog key fails
// the build, so a typo never reaches a phone as a raw key.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadMatchConfig } from '../config/index.mjs';
import { svgPlugin } from './svg.mjs';
import { STATUS_HINT } from './status-shift.mjs';
import { HOW, auditInteractions, sourceSwaps } from './page-swap.mjs';
import { auditFeel } from './native-feel.mjs';
import { readNativeIgnores } from '../dev/native-ignores.mjs';
import { addPin, bundleMeta, metaErrors, metaHeader, readPins, removePin } from './bundle-meta.mjs';

const cfg = loadMatchConfig();
const ROOT = cfg.appRoot;
const SCREENS_DIR = cfg.screens;
const outIdx = process.argv.indexOf('--out');
const OUT_DIR = (outIdx >= 0 && process.argv[outIdx + 1]) ? path.resolve(process.argv[outIdx + 1]) : cfg.bundlesOut;
/** Built bundles kept in git so the server can go on offering them (`--pin`). */
const PINS_DIR = cfg.bundlePins;
const RUNTIME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'runtime');
const CATALOG_TYPES_PATH = cfg.codegen.catalogTypes;

const require = createRequire(import.meta.url);
function loadEsbuild() {
  for (const base of cfg.esbuildSearchDirs) {
    const candidate = path.join(base, 'node_modules', 'esbuild');
    if (fs.existsSync(candidate)) return require(candidate);
  }
  return require('esbuild');
}
const esbuild = loadEsbuild();

/**
 * When the bundles were built, in unix seconds, written into each bundle's first line
 * (`/*match-built:<s>*\/`) and the manifest. An app uses a downloaded bundle only when its
 * stamp is newer than the copy it was built with, so an older server copy never covers a newer
 * build. With git it is the commit time of HEAD, so two builds of one commit tie (and the
 * built-in copy wins). Without git (a cloud deploy of a plain tree) it is the build time: a
 * deploy builds the newest main, so nothing it contains was committed after it.
 */
function builtStamp() {
  const env = Number(process.env.MATCH_BUNDLE_BUILT);
  if (Number.isFinite(env) && env > 0) return Math.trunc(env);
  try {
    const dirty = execFileSync(
      'git',
      ['status', '--porcelain', '--', 'match-screens', 'match/packages/jsx', 'Shared/i18n', 'Shared/match-ui-schema.json'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    if (dirty) return Math.floor(Date.now() / 1000);
    const scoped = execFileSync(
      'git',
      ['log', '-1', '--format=%ct', '--', 'match-screens', 'match/packages/jsx', 'Shared/i18n', 'Shared/match-ui-schema.json'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    const t = Number(scoped || execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (Number.isFinite(t) && t > 0) return t;
  } catch {}
  return Math.floor(Date.now() / 1000);
}
const BUILT = builtStamp();

const checkOnly = process.argv.includes('--check');
const rebaseline = process.argv.includes('--rebaseline');
const typesOnly = process.argv.includes('--types');
const screenFilter = [];
/** `--pin <id> [<id>…]`: the ids up to the next flag. */
const pinIds = [];
/** `--unpin <id> <sha-prefix>`. */
let unpin = null;
let pinNote = '';
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--screen' && process.argv[i + 1]) {
    screenFilter.push(process.argv[++i]);
  } else if (arg === '--pin') {
    while (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) pinIds.push(process.argv[++i]);
    if (pinIds.length === 0) usage('--pin needs at least one screen id');
  } else if (arg === '--unpin') {
    const [id, shaPrefix] = [process.argv[i + 1], process.argv[i + 2]];
    if (!id || !shaPrefix || id.startsWith('--') || shaPrefix.startsWith('--')) usage('--unpin needs a screen id and a sha256 prefix');
    unpin = { id, shaPrefix };
    i += 2;
  } else if (arg === '--note') {
    if (process.argv[i + 1] === undefined) usage('--note needs a text');
    pinNote = process.argv[++i];
  }
}
const pinning = pinIds.length > 0;
if (pinning && (unpin || checkOnly || screenFilter.length > 0)) usage('--pin cannot be combined with --unpin, --check or --screen');
if (pinning) screenFilter.push(...pinIds);

function usage(message) {
  console.error(`match-jsx: ${message}`);
  process.exit(2);
}

const CATALOG_PATH = cfg.i18n.catalog;
const BASELINE_PATH = cfg.i18n.baseline;
const SCHEMA_PATH = cfg.schema;

/** No catalog: an app whose words are in its own sources, so no keys to check and none to pack. */
function loadCatalog() {
  if (!fs.existsSync(CATALOG_PATH)) return {};
  return JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')).strings;
}

/** Keys both apps compile in: what a bundle may use without packing. */
function nativeKeys(catalog) {
  return Object.keys(catalog)
    .filter((k) => {
      const p = catalog[k].platforms || [];
      return p.includes('ios') && p.includes('android');
    })
    .sort();
}

function loadBaseline(catalog) {
  if (!fs.existsSync(BASELINE_PATH)) {
    if (!fs.existsSync(CATALOG_PATH)) return new Set();
    throw new Error('missing Shared/i18n/match-baseline.json — run: node match-jsx/build.mjs --rebaseline');
  }
  return new Set(JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')).keys);
}

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(tsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** A screen's own sources plus the shared modules (outside `screens/`) they import. */
function screenFiles(screenId) {
  const files = sourceFiles(path.join(SCREENS_DIR, screenId));
  const seen = new Set(files);
  for (let i = 0; i < files.length; i++) {
    const text = fs.readFileSync(files[i], 'utf8');
    for (const m of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const base = path.resolve(path.dirname(files[i]), m[1]);
      if (base.startsWith(path.join(SCREENS_DIR, screenId) + path.sep)) continue;
      const hit = [base, `${base}.tsx`, `${base}.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
      if (hit && !seen.has(hit)) {
        seen.add(hit);
        files.push(hit);
      }
    }
  }
  return files;
}

const KEY_LITERAL = /['"`]([a-z][a-z0-9_]*\.[a-z0-9_]+)['"`]/g;

/** Catalog keys a screen can emit: every key-shaped literal in its sources and the runtime's. */
function usedKeys(screenId, catalog) {
  const namespaces = new Set(Object.keys(catalog).map((k) => k.slice(0, k.indexOf('.'))));
  const files = [...screenFiles(screenId), ...sourceFiles(RUNTIME_DIR)];
  const texts = files.map((f) => fs.readFileSync(f, 'utf8'));
  // A bundle's own collection (`name: 'help.alerts'`) looks like a key of the namespace `help`.
  const own = new Set(texts.flatMap((t) => [...t.matchAll(/\bname:\s*['"`]([a-z][a-z0-9_]*\.[a-z0-9_]+)['"`]/g)].map((m) => m[1]))
    .filter((k) => k.startsWith(`${screenId}.`)));
  const keys = new Set();
  const unknown = [];
  for (const [i, f] of files.entries()) {
    const text = texts[i];
    for (const m of text.matchAll(KEY_LITERAL)) {
      const k = m[1];
      if (catalog[k]) keys.add(k);
      else if (!own.has(k) && namespaces.has(k.slice(0, k.indexOf('.')))) unknown.push(`${path.relative(ROOT, f)}: ${k}`);
    }
  }
  if (unknown.length) {
    throw new Error(`match-jsx/${screenId}: not catalog keys (add them to Shared/i18n/catalog.json or fix the typo):\n  ${unknown.join('\n  ')}`);
  }
  return [...keys].sort();
}


function tsString(v) {
  return JSON.stringify(v);
}

function catalogArgsType(source) {
  const found = [];
  const re = /%(?:([0-9]+)\$)?(l{0,2})([@d])|%%/g;
  let seq = 0;
  const positional = new Map();
  const sequential = [];
  let hasPositional = false;
  for (const m of source.matchAll(re)) {
    if (m[0] === '%%') continue;
    const type = m[3] === '@' ? 'StrArg' : 'number';
    if (m[1]) {
      hasPositional = true;
      const at = Number(m[1]);
      if (!positional.has(at)) positional.set(at, []);
      positional.get(at).push(type);
    } else {
      seq += 1;
      sequential.push(type);
    }
  }
  if (hasPositional) {
    const max = Math.max(...positional.keys());
    const out = [];
    for (let i = 1; i <= max; i++) {
      const types = positional.get(i) ?? ['StrArg | number'];
      out.push([...new Set(types)].join(' | '));
    }
    return `[${out.join(', ')}]`;
  }
  return `[${sequential.join(', ')}]`;
}

function catalogTypesSource(catalog) {
  const entries = Object.keys(catalog)
    .sort()
    .map((key) => `  ${tsString(key)}: ${catalogArgsType(catalog[key].source ?? '')};`);
  return `// Generated by @matchui/jsx from ${path.relative(ROOT, CATALOG_PATH)}. Do not edit.
import type { MatchNumWire, MatchTextWire } from 'match-jsx/types';

/** A bare MatchNumWire or MatchTextWire is wrapped as { n } / { text } by the runtime. */
export type StrArg = string | { n: MatchNumWire } | { k: Key } | { text: MatchTextWire } | MatchNumWire | MatchTextWire;
export interface CatalogArgs {
${entries.join('\n')}
}
export type Key = keyof CatalogArgs;
`;
}

function writeCatalogTypes(catalog) {
  fs.mkdirSync(path.dirname(CATALOG_TYPES_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_TYPES_PATH, catalogTypesSource(catalog), 'utf8');
  console.log(`wrote ${path.relative(ROOT, CATALOG_TYPES_PATH)} (${Object.keys(catalog).length} keys)`);
}

function templatesOf(catalog, key) {
  const e = catalog[key];
  const base = e.aliasOf && catalog[e.aliasOf] ? catalog[e.aliasOf] : null;
  return { en: e.source, ...(base ? base.translations : {}), ...(e.translations || {}) };
}

/** Every locale's template for the keys the installed apps may lack. */
const OPAQUE_HEX_LITERAL = /['"`](#[0-9a-fA-F]{6})['"`]/g;

/** Fails the build if any screen hardcodes an opaque light hex color (#RRGGBB
 *  with relative luminance >= 0.42), which breaks Dark Mode. Use semantic
 *  `surface` ("inset" | "soft" | "elevated" | "glass") + `tone` instead.
 *  Dark poster gradients (luma < 0.42) and translucent scrims (#RRGGBBAA) are allowed. */
function checkThemeSafety(screenId) {
  const files = screenFiles(screenId);
  const violations = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (src.includes('@match-custom-theme')) continue;
    const lines = src.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (/^\s*\/\//.test(line)) continue;
      if (line.includes('<svg') || line.includes('svgData')) continue;
      // Only flag hardcoded opaque light backgrounds (`bg=`), not foreground text/icon colors.
      if (!/\bbg\s*[:=]/.test(line)) continue;
      for (const m of line.matchAll(OPAQUE_HEX_LITERAL)) {
        const hex = m[1];
        const r = parseInt(hex.slice(1, 3), 16) / 255;
        const g = parseInt(hex.slice(3, 5), 16) / 255;
        const b = parseInt(hex.slice(5, 7), 16) / 255;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma >= 0.42) {
          violations.push(`${path.relative(ROOT, f)}:${idx + 1}: ${hex} (luma ${luma.toFixed(2)})`);
        }
      }
    }
  }
  if (violations.length) {
    throw new Error(
      `match-jsx/${screenId}: hardcoded opaque light hex colors break Dark Mode — use semantic surface ("inset" | "soft" | "elevated" | "glass") + tone instead:\n  ${violations.join('\n  ')}`,
    );
  }
}

function stringPack(screenId, catalog, baseline) {
  const pack = {};
  for (const k of usedKeys(screenId, catalog)) {
    if (!baseline.has(k)) pack[k] = templatesOf(catalog, k);
  }
  return pack;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readSchemaVersion() {
  // A new app has no schema yet (it is written from a native core's tables, when there is one): version 1.
  if (!SCHEMA_PATH || !fs.existsSync(SCHEMA_PATH)) return 1;
  const raw = fs.readFileSync(SCHEMA_PATH, 'utf8');
  return JSON.parse(raw).version ?? 1;
}

const matchJsxResolvePlugin = {
  name: 'match-jsx-resolve',
  setup(build) {
    build.onResolve({ filter: /^match-jsx(\/.*)?$/ }, (args) => {
      const sub = args.path.slice('match-jsx'.length);
      if (!sub || sub === '/') return { path: path.join(RUNTIME_DIR, 'index.ts') };
      if (sub === '/jsx-runtime') return { path: path.join(RUNTIME_DIR, 'jsx-runtime.ts') };
      if (sub === '/jsx-dev-runtime') return { path: path.join(RUNTIME_DIR, 'jsx-runtime.ts') };
      if (sub === '/components') return { path: path.join(RUNTIME_DIR, 'components.ts') };
      if (sub === '/kit') return { path: path.join(RUNTIME_DIR, '..', 'kit', 'index.tsx') };
      if (sub === '/markdown') return { path: path.join(RUNTIME_DIR, '..', '..', 'markdown', 'index.tsx') };
      if (sub === '/format') return { path: path.join(RUNTIME_DIR, 'format.ts') };
      if (sub === '/types') return { path: path.join(RUNTIME_DIR, 'types.ts') };
      if (sub === '/experiments') return { path: path.join(RUNTIME_DIR, 'experiments.ts') };
      if (sub === '/decode') return { path: path.join(RUNTIME_DIR, 'decode.ts') };
      if (sub === '/audio') return { path: path.join(RUNTIME_DIR, 'audio.ts') };
      return null;
    });
  },
};

/** Fails the build when the screen turns itself into another page instead of pushing one (page-swap.mjs). */
function checkPages(screenId, bundle) {
  const file = cfg.fixtures ? path.join(cfg.fixtures, `${screenId}.json`) : '';
  const cases = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).cases ?? [] : [];
  const { swaps, shifts, replacements, viewports, floating, glass, settings } = auditInteractions(bundle, cases);
  const errors = [
    ...settings.map(s => `native-stepper: ${s}`),
    ...viewports.map(s => `viewport-tools: ${s}`),
    ...(cfg.raw.floatingChrome?.[screenId] ? [] : floating.map(s => `floating-chrome: ${s}`)),
    ...glass.map(s => `glass-on-glass: ${s}`),
    ...shifts.map(s => `status-layout-shift: ${s}. ${STATUS_HINT}`),
    ...replacements.map(s => `live-input-replaced: ${s}`),
  ];
  if (errors.length) throw new Error(`match-jsx/${screenId}: ${errors.join('\n  ')}`);
  if (cfg.raw.floatingChrome?.[screenId]) for (const s of floating) console.warn(`warning: match-jsx/${screenId}: floating-chrome: ${s}`);
  // Advice only: whatever goes wrong in it must not stop a build.
  let feel = [];
  try { feel = auditFeel(bundle, cases, readNativeIgnores(SCREENS_DIR, screenId)); } catch (e) { console.warn(`warning: match-jsx/${screenId}: native-feel could not run: ${e.message}`); }
  for (const f of feel) console.warn(`warning: match-jsx/${screenId}: ${f.rule}: ${f.message} (case "${f.caseName}")`);
  if (feel.length) console.warn('  Fix these before showing the screen to anyone: match/docs/NATIVE_UX.md, "Native feel the first time".');
  const found = [
    ...screenFiles(screenId).flatMap((f) => sourceSwaps(fs.readFileSync(f, 'utf8'))
      .map((s) => `${path.relative(ROOT, f)}:${s.line}: ${s.code} shows and hides the back button by page`)),
    ...swaps,
  ];
  if (!found.length) return;
  const why = cfg.raw.pageSwap?.[screenId];
  if (typeof why === 'string' && why.trim()) {
    console.warn(`warning: match-jsx/${screenId}: page-swap: ${found.length} page change${found.length === 1 ? '' : 's'} without a transition, allowed in match.config.json: ${why.trim()}`);
    return;
  }
  throw new Error(`match-jsx/${screenId}: page-swap: the screen turns into another page without a transition:\n  ${found.join('\n  ')}\n${HOW}`);
}

async function buildScreen(screenId, catalog, baseline) {
  const entry = path.join(SCREENS_DIR, screenId, 'index.tsx');
  if (!fs.existsSync(entry)) return null;
  checkThemeSafety(screenId);
  const pack = stringPack(screenId, catalog, baseline);

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__matchBundleExport',
    // ES2019 runs cleanly in iOS JavaScriptCore (iOS 18+) and Android Rhino/QuickJS.
    target: ['es2019'],
    minify: true,
    // Packed strings stay UTF-8 (an escaped Thai or CJK character costs 6 bytes).
    charset: 'utf8',
    jsx: 'automatic',
    jsxImportSource: 'match-jsx',
    plugins: [matchJsxResolvePlugin, svgPlugin()],
    define: { __MATCH_STRINGS__: JSON.stringify(pack) },
    footer: {
      js: 'globalThis.__matchBundle = (__matchBundleExport && __matchBundleExport.default) ? __matchBundleExport.default : __matchBundleExport;',
    },
  });

  const stamp = `/*match-built:${BUILT}*/\n`;
  const execute = (source) => {
    const sandbox = {};
    new Function('globalThis', source)(sandbox);
    return sandbox.__matchBundle;
  };

  // What the bundle needs from the app (`requires`) and reads from it (`data`) is only known
  // by running it: run it once for that, then write it as the second line. A bundle that
  // declares neither gets no second line, so it stays byte-identical.
  let bundle = execute(stamp + result.outputFiles[0].text);
  if (!bundle || typeof bundle.createSession !== 'function') {
    throw new Error(`match-jsx/${screenId}: bundle did not export a valid MatchBundleExport`);
  }
  const problems = metaErrors(bundle);
  if (problems.length) {
    throw new Error(`match-jsx/${screenId}: invalid requires/data in createMatchBundle:\n  ${problems.join('\n  ')}`);
  }
  const header = metaHeader(bundle);
  const code = stamp + header + result.outputFiles[0].text;

  // Smoke-execute the compiled bundle in an isolated Function scope to extract
  // its declared metadata (id, version, minSchema) and verify it creates a session.
  if (header) bundle = execute(code);
  if (bundle.id !== screenId) {
    throw new Error(`match-jsx/${screenId}: exported id "${bundle.id}" != directory "${screenId}"`);
  }
  const session = bundle.createSession();
  const sample = JSON.parse(session.screenJson(''));
  if (sample.v !== 1 || !Array.isArray(sample.body)) {
    throw new Error(`match-jsx/${screenId}: invalid sample MatchScreen output`);
  }
  checkPages(screenId, bundle);

  return {
    id: bundle.id,
    version: String(bundle.version),
    minSchema: Number(bundle.minSchema ?? 1),
    built: BUILT,
    requires: bundleMeta(bundle)?.requires,
    code,
    packedKeys: Object.keys(pack).length,
    sha256: sha256(code),
    bytes: Buffer.byteLength(code, 'utf8'),
  };
}

async function main() {
  const schemaVersion = readSchemaVersion();
  const catalog = loadCatalog();
  if (typesOnly) {
    writeCatalogTypes(catalog);
    return;
  }
  if (rebaseline) {
    const keys = nativeKeys(catalog);
    fs.writeFileSync(
      BASELINE_PATH,
      JSON.stringify(
        {
          note: 'Catalog keys compiled into the oldest app that can load Match JSX bundles. Rewrite with --rebaseline only when that oldest app changes.',
          keys,
        },
        null,
        1,
      ) + '\n',
      'utf8',
    );
    console.log(`wrote Shared/i18n/match-baseline.json (${keys.length} keys)`);
    return;
  }
  if (unpin) {
    const gone = removePin(PINS_DIR, unpin.id, unpin.shaPrefix);
    console.log(`unpinned ${gone.id} sha256:${gone.sha256.slice(0, 12)} (built ${gone.built}, v${gone.version}); removed ${path.relative(ROOT, path.join(PINS_DIR, gone.file))}`);
    return;
  }
  if (pinning) {
    const missing = pinIds.filter((id) => !fs.existsSync(path.join(SCREENS_DIR, id, 'index.tsx')));
    if (missing.length) throw new Error(`match-jsx: --pin: no such screen: ${missing.join(', ')}`);
  }
  const baseline = loadBaseline(catalog);
  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  let existingManifest = null;
  if (screenFilter.length > 0 && !checkOnly && fs.existsSync(manifestPath)) {
    try {
      existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {}
  }
  const uniqueScreens = [...new Set(screenFilter)].sort();
  const incremental =
    uniqueScreens.length > 0 &&
    !checkOnly &&
    existingManifest &&
    existingManifest.schemaVersion === schemaVersion &&
    Array.isArray(existingManifest.bundles) &&
    uniqueScreens.every((id) => fs.existsSync(path.join(SCREENS_DIR, id, 'index.tsx')));

  if (!incremental && !pinning) writeCatalogTypes(catalog);

  // A pin builds its screens only, whatever is in the output directory.
  const ids = incremental || pinning
    ? uniqueScreens
    : fs
        .readdirSync(SCREENS_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

  const bundles = [];
  for (const id of ids) {
    const built = await buildScreen(id, catalog, baseline);
    if (built) bundles.push(built);
  }

  let manifestBundles = bundles.map(({ id, version, minSchema, built, sha256: digest, bytes, requires }) => ({
    id,
    version,
    minSchema,
    built,
    sha256: digest,
    bytes,
    ...(requires ? { requires } : {}),
    file: `${id}.js`,
  }));
  if (incremental) {
    const byId = new Map(existingManifest.bundles.map((b) => [b.id, b]));
    for (const entry of manifestBundles) byId.set(entry.id, entry);
    manifestBundles = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  const manifest = {
    schemaVersion,
    bundles: manifestBundles,
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';

  if (checkOnly) {
    let stale = false;
    for (const b of bundles) {
      const p = path.join(OUT_DIR, `${b.id}.js`);
      if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== b.code) {
        console.error(`STALE: ${path.relative(ROOT, p)}`);
        stale = true;
      }
    }
    if (!fs.existsSync(manifestPath) || fs.readFileSync(manifestPath, 'utf8') !== manifestJson) {
      console.error(`STALE: ${path.relative(ROOT, manifestPath)}`);
      stale = true;
    }
    if (stale) {
      console.error('Run: node match-jsx/build.mjs');
      process.exit(1);
    }
    console.log(`Match JSX check OK (${bundles.length} bundle(s)).`);
    return;
  }

  // A pin with no manifest to merge into leaves the output directory alone: a manifest of the
  // pinned screens only would hide every other bundle.
  if (pinning && !incremental) {
    pinBundles(bundles);
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const writeIfChanged = (filePath, content) => {
    if (fs.existsSync(filePath) && fs.readFileSync(filePath, 'utf8') === content) return false;
    fs.writeFileSync(filePath, content, 'utf8');
    return true;
  };
  for (const b of bundles) {
    const bundlePath = path.join(OUT_DIR, `${b.id}.js`);
    if (writeIfChanged(bundlePath, b.code)) {
      console.log(`built ${path.relative(ROOT, bundlePath)} (${(b.bytes / 1024).toFixed(1)} KB, v${b.version}, ${b.packedKeys} packed key(s), sha256:${b.sha256.slice(0, 12)})`);
    }
  }
  if (writeIfChanged(manifestPath, manifestJson)) {
    console.log(`wrote ${path.relative(ROOT, manifestPath)}`);
  }
  if (pinning) pinBundles(bundles);
  else warnUnpinned(bundles);
}

/** Copies each built bundle into the pins directory and records it in `pins.json`. */
function pinBundles(bundles) {
  for (const b of bundles) {
    const { entry, added } = addPin(PINS_DIR, b, pinNote);
    const needs = entry.requires ? ` requires ${JSON.stringify(entry.requires)}` : ' no requires';
    console.log(`${added ? 'pinned' : 'already pinned'} ${entry.id} sha256:${entry.sha256.slice(0, 12)} (built ${entry.built}, v${entry.version},${needs}) -> ${path.relative(ROOT, path.join(PINS_DIR, entry.file))}`);
  }
  console.log(`wrote ${path.relative(ROOT, path.join(PINS_DIR, 'pins.json'))}; commit the pins directory so the server keeps offering these builds`);
}

/**
 * A build that only some app versions can take leaves the others with nothing from the server
 * unless an older build of the same screen is pinned for them.
 */
function warnUnpinned(bundles) {
  const limited = bundles.filter((b) => b.requires?.app && Object.keys(b.requires.app).length > 0);
  if (limited.length === 0) return;
  let pins = [];
  try {
    pins = readPins(PINS_DIR);
  } catch (err) {
    console.warn(`warning: ${err.message}`);
  }
  for (const b of limited) {
    // This very build, pinned, serves nobody that the build itself does not.
    if (pins.some((p) => p.id === b.id && p.sha256 !== b.sha256)) continue;
    const ranges = Object.entries(b.requires.app).map(([platform, range]) => `${platform} ${range}`).join(', ');
    console.warn(`warning: match-jsx/${b.id} requires app ${ranges} but no other build of it is pinned: the apps outside the range will fall back to the bundle compiled into them. Pin the build they can take before raising the range (--pin ${b.id}, see docs/OTA_TARGETING.md).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
