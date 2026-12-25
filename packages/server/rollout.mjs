#!/usr/bin/env node
// Offers a new build to some phones first. docs/PUSH_SAFETY.md
//
//   match rollout                       what is rolling out
//   match rollout <screen> <percent>    offer the screen's current build to that share of phones; 100 ends the rollout
//
// Writes the file `bundleRollouts` in match.config.json names (default Shared/match-bundle-rollouts.json), which the
// server reads as `rolloutPath`. Set it before the build is deployed: a build not listed goes to everyone.

import fs from 'node:fs';
import path from 'node:path';
import { loadMatchConfig } from '../config/index.mjs';

const cfg = loadMatchConfig();
const read = (file, or) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : or);
const fail = (message) => { console.error(`match rollout: ${message}`); process.exit(1); };
const file = cfg.bundleRollouts;
const rollouts = read(file, {}).rollouts ?? [];
const [id, share, ...more] = process.argv.slice(2);

if (!id) {
  for (const r of rollouts) console.log(`${r.id} ${r.sha256.slice(0, 12)}: ${r.percent}%`);
  if (!rollouts.length) console.log('every build goes to everyone');
  process.exit(0);
}
const percent = Number(share);
if (share === undefined || share.trim() === '' || more.length || !Number.isInteger(percent) || percent < 0 || percent > 100) {
  fail('usage: match rollout <screen> <percent, a whole number from 0 to 100>');
}
const build = read(path.join(cfg.bundlesOut, 'manifest.json'), { bundles: [] }).bundles.find((b) => b.id === id);
if (!build) fail(`no built bundle ${id}: run match jsx first`);

// Older rollouts of the screen stay: those builds may be pinned and still on offer to a few.
const next = rollouts.filter((r) => r.sha256 !== build.sha256);
if (percent < 100) next.push({ id, sha256: build.sha256, percent });
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify({ rollouts: next }, null, 2) + '\n');
console.log(`${id} ${build.sha256.slice(0, 12)}: ${percent === 100 ? 'everyone' : `${percent}% of phones`}`);

const pins = read(path.join(cfg.bundlePins, 'pins.json'), {}).pins ?? [];
if (percent < 100 && !pins.some((p) => p.id === id && p.sha256 !== build.sha256)) {
  console.warn(`warning: no earlier build of ${id} is pinned. New installs, and apps from before rollouts, show the copy compiled into them until this reaches 100.`);
}
if (percent === 0) console.warn('0 stops new phones from getting it. To take it off phones that have it, revoke it.');
