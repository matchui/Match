#!/usr/bin/env node
// Exports a committed set of real SF Symbol PNGs used by a Match app into
// `Shared/match-icons/` (with `manifest.json`) so Linux/cloud sandboxes and
// offline web previews render real icons instead of missing-icon placeholders.
//
// Usage:
//   node match/bin/match.mjs export-icons [--out Shared/match-icons] [--pt 22] [--scale 3]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMatchConfig } from '../config/index.mjs';
import { handleSFSymbolRequest } from './sf-symbols/sf-symbols.mjs';

function walkTsx(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkTsx(p, out);
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

function collectIconNames(rootDir) {
  const names = new Set();
  const re = /\b(?:icon|symbol)\s*[:=]\s*['"]([a-z0-9]+(?:\.[a-z0-9]+)*)['"]/g;
  for (const f of walkTsx(rootDir)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) names.add(m[1]);
  }
  return [...names].sort();
}

async function rasterizeLocal(name, pt, weight, scale) {
  let result = null;
  const fakeRes = {
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(buf) { result = { status: this.status, headers: this.headers, body: buf }; },
  };
  const url = new URL(`http://localhost/__sf/${encodeURIComponent(name)}.png?pt=${pt}&weight=${weight}&scale=${scale}`);
  await handleSFSymbolRequest({ method: 'GET' }, fakeRes, url);
  if (!result || result.status !== 200) return null;
  return {
    png: result.body,
    w: Number(result.headers['x-sf-width'] || pt),
    h: Number(result.headers['x-sf-height'] || pt),
  };
}

async function rasterizeRemote(baseUrl, name, pt, weight, scale, token) {
  const url = `${baseUrl.replace(/\/$/, '')}/__sf/${encodeURIComponent(name)}.png?pt=${pt}&weight=${weight}&scale=${scale}`;
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  const r = await fetch(url, { headers });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return {
    png: buf,
    w: Number(r.headers.get('x-sf-width') || pt),
    h: Number(r.headers.get('x-sf-height') || pt),
  };
}

async function main() {
  const cfg = loadMatchConfig();
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const outDir = path.resolve(cfg.appRoot, opt('--out', cfg.raw.iconsCache || 'Shared/match-icons'));
  const pt = Number(opt('--pt', '22'));
  const scale = Number(opt('--scale', '3'));
  const weight = opt('--weight', 'semibold');
  const remoteUrl = opt('--render-url', process.env.MATCH_RENDER_URL || cfg.raw.renderService || '');
  const token = process.env.MATCH_RENDER_TOKEN || '';

  const scanRoot = path.dirname(cfg.screens);
  const icons = collectIconNames(scanRoot);
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = { pt, scale, weight, count: 0, icons: {} };
  let exported = 0;
  let skipped = 0;

  for (const name of icons) {
    const res = process.platform === 'darwin'
      ? await rasterizeLocal(name, pt, weight, scale)
      : remoteUrl
        ? await rasterizeRemote(remoteUrl, name, pt, weight, scale, token)
        : null;
    if (!res) {
      skipped++;
      continue;
    }
    const file = `${name}.png`;
    fs.writeFileSync(path.join(outDir, file), res.png);
    manifest.icons[name] = { file, w: res.w, h: res.h };
    exported++;
  }
  manifest.count = exported;
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`export-icons: ${exported} icon(s) exported to ${path.relative(cfg.appRoot, outDir)} (${skipped} skipped)`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
