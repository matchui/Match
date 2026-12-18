#!/usr/bin/env node
// Standardized Match App Bootstrap Script (macOS, Linux, CI, Cloud Sandboxes).
// Eliminates reliance on sibling folders (`../Match`, `../onlyTrails/web/node_modules`).
//
// Usage (from any Match app root containing `match.config.json`):
//   node scripts/match-setup.mjs
//   or: node match/bin/match.mjs setup

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const appRoot = process.cwd();
const cfgPath = path.join(appRoot, 'match.config.json');
if (!fs.existsSync(cfgPath)) {
  console.error('match-setup: match.config.json not found in', appRoot);
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const matchRepo = cfg.matchRepo || 'https://github.com/matchui/Match.git';
const matchRef = cfg.matchRef || 'main';
const matchPath = path.join(appRoot, 'match');

function run(cmd, args, cwd = appRoot) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// 1. Ensure `match/` exists (reuse sibling ../Match if present, otherwise clone pinned ref).
if (!fs.existsSync(path.join(matchPath, 'bin/match.mjs'))) {
  const sibling = path.resolve(appRoot, '../Match');
  if (fs.existsSync(path.join(sibling, 'bin/match.mjs'))) {
    console.log('match-setup: linking sibling ../Match -> match');
    fs.symlinkSync('../Match', matchPath);
  } else {
    console.log(`match-setup: cloning ${matchRepo} (${matchRef}) -> match/`);
    run('git', ['clone', '--depth', '1', '--branch', matchRef, matchRepo, matchPath]);
  }
} else {
  console.log('match-setup: match/ already present');
}

// 2. Ensure esbuild & typescript are installed in `.match-tools/` if not already resolvable.
const toolsDir = path.join(appRoot, '.match-tools');
const esbuildBin = path.join(toolsDir, 'node_modules/esbuild');
const searchDirs = [...(cfg.esbuildSearchDirs || []), '.match-tools', '.', 'web'];
const hasEsbuild = searchDirs.some((d) => fs.existsSync(path.resolve(appRoot, d, 'node_modules/esbuild')));

if (!hasEsbuild) {
  console.log('match-setup: installing esbuild + typescript into .match-tools/');
  fs.mkdirSync(toolsDir, { recursive: true });
  const pkgPath = path.join(toolsDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    fs.writeFileSync(pkgPath, JSON.stringify({ name: 'match-tools', private: true }, null, 2) + '\n');
  }
  run('npm', ['install', '--no-audit', '--no-fund', 'esbuild', 'typescript'], toolsDir);
} else {
  console.log('match-setup: esbuild already available');
}

// 3. Build Match bundles + run generic UX audit.
if (cfg.build) {
  const parts = cfg.build.split(/\s+/);
  run(parts[0], parts.slice(1), appRoot);
} else {
  run('node', ['match/bin/match.mjs', 'jsx'], appRoot);
}
run('node', ['match/bin/match.mjs', 'ux-audit'], appRoot);

console.log('\nmatch-setup: ready! Run `node match/bin/match.mjs ux-audit` or `node scripts/match-live-reload.mjs`.');
