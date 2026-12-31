#!/usr/bin/env node
// match live: the dev server (dev-server.mjs) for the app in this folder, from its match.config.json alone. An app that
// needs more (its own check before a push, other folders) calls startDevServer itself.
//
//   node match/bin/match.mjs live [--port 4590] [--scheme <link scheme>]
//
// The scheme is the one in the app's debug build: `scheme` in match.config.json, else the app's ids in studio.json.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDevServer } from './dev-server.mjs';

const root = process.cwd();
const match = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => { try { return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${file}: ${e.message}`); } };
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

const cfg = read('match.config.json');
if (!cfg?.screens || !cfg.bundlesOut) {
  console.error(`match live: ${root} has no match.config.json with "screens" and "bundlesOut": run it in the app's folder`);
  process.exit(1);
}
const app = read('studio.json');
const named = arg('scheme') ?? cfg.scheme;
const ios = named ?? app?.ios?.bundleId;
const android = named ?? app?.android?.applicationId;
if (!ios && !android) console.warn('match live: no link to print: name the debug build\'s scheme as "scheme" in match.config.json');

startDevServer({
  root,
  bundlesDir: cfg.bundlesOut,
  buildCmd: [process.execPath, path.join(match, 'bin/match.mjs'), 'jsx'],
  watch: [cfg.screens, path.join(path.dirname(cfg.screens), 'shared'), path.join(match, 'packages/jsx/runtime')],
  port: Number(arg('port') ?? 4590),
  // "apps" in match.config.json, else studio.json's ids (dev-server.mjs reads them), else the scheme when it is an id
  apps: cfg.apps ?? (app?.ios?.bundleId || app?.android?.applicationId ? undefined : [cfg.scheme].filter((s) => s?.includes('.'))),
  scheme: [...new Set([ios, android].filter(Boolean))],
  title: app?.name ?? cfg.name ?? 'Match',
});
