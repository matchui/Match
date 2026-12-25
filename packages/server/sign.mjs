#!/usr/bin/env node
// Signs the built bundles, and the pinned ones, so that apps can tell they are yours. docs/PUSH_SAFETY.md
//
//   match sign --new-key <file>      make a key: the private half in <file>, the public half printed for the apps
//   match sign                       sign with the key(s) in MATCH_SIGNING_KEY (PEM text, or paths separated by commas)
//   match sign --key <file> […]      sign with the key(s) in these files; several while you move to a new key
//   match sign --check               fail when a build has no signature by every key given
//   match sign --manifest <file>     put the signatures in that manifest's entries, for a patch

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadMatchConfig } from '../config/index.mjs';
import { newKey, publicText, readKey, sign, verify } from './signing.mjs';

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(`match sign: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const keyFiles = [];
let check = false, manifestFile = null;
for (let i = 0; i < args.length; i++) {
  const value = () => args[++i] ?? fail(`${args[i - 1]} needs a file`);
  if (args[i] === '--new-key') {
    const file = path.resolve(value());
    const made = newKey();
    // wx: never over a key that may already be in use
    try { fs.writeFileSync(file, made.pem, { mode: 0o600, flag: 'wx' }); } catch (e) { fail(e.message); }
    console.log(`Private key: ${file}\nKeep it out of git and off the server that serves the bundles.\n\nPublic key, for MatchTrust in the apps:\n${made.publicKey}`);
    process.exit(0);
  } else if (args[i] === '--key') keyFiles.push(value());
  else if (args[i] === '--manifest') manifestFile = path.resolve(value());
  else if (args[i] === '--check') check = true;
  else fail(`unknown option ${args[i]}`);
}

const env = process.env.MATCH_SIGNING_KEY ?? '';
let keys;
try {
  const pems = keyFiles.length ? keyFiles.map((f) => fs.readFileSync(f, 'utf8'))
    : env.includes('-----BEGIN') ? env.match(/-----BEGIN [^-]+-----[\s\S]+?-----END [^-]+-----/g) ?? []
    : env.split(',').map((f) => f.trim()).filter(Boolean).map((f) => fs.readFileSync(f, 'utf8'));
  keys = pems.map(readKey);
} catch (e) { fail(e.message); }
if (!keys.length) fail('no key: set MATCH_SIGNING_KEY or pass --key <file> (--new-key <file> makes one)');

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const cfg = loadMatchConfig();
const source = manifestFile ?? path.join(cfg.bundlesOut, 'manifest.json');
if (!fs.existsSync(source)) fail(`${source} is missing: run match jsx first`);
const manifest = read(source);

/** Every build that can be offered, with its file. */
const builds = manifest.bundles.map((b) => ({ ...b, path: path.join(path.dirname(source), b.file ?? `${b.id}.js`) }));
const pinsFile = path.join(cfg.bundlePins, 'pins.json');
if (!manifestFile && fs.existsSync(pinsFile)) {
  for (const p of read(pinsFile).pins ?? []) builds.push({ ...p, path: path.join(cfg.bundlePins, p.file) });
}

const outFile = path.join(cfg.bundlesOut, 'signatures.json');
const had = manifestFile
  ? Object.fromEntries(manifest.bundles.map((b) => [`${b.id}.${b.sha256}`, b.sigs]))
  : fs.existsSync(outFile) ? read(outFile).signatures ?? {} : {};
const signatures = {};
const unsigned = [];
for (const b of builds) {
  // What is signed is the file as it is, not what a manifest says about it.
  const actual = crypto.createHash('sha256').update(fs.readFileSync(b.path)).digest('hex');
  if (actual !== b.sha256) fail(`${b.path} is not the build its manifest names: run match jsx again`);
  const name = `${b.id}.${b.sha256}`;
  signatures[name] = keys.map((key) => {
    const old = (had[name] ?? []).find((s) => verify(publicText(key), b.id, b.sha256, s));
    if (!old) unsigned.push(b);
    return old ?? sign(key, b.id, b.sha256);
  });
}

if (check) {
  if (unsigned.length) fail(`not signed: ${[...new Set(unsigned.map((b) => `${b.id} ${b.sha256.slice(0, 12)}`))].join(', ')}`);
} else if (manifestFile) {
  for (const b of manifest.bundles) b.sigs = signatures[`${b.id}.${b.sha256}`];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
} else {
  fs.writeFileSync(outFile, JSON.stringify({ signatures }, null, 2) + '\n');
}
console.log(`${check ? 'signed' : `signed ${unsigned.length ? 'new' : 'already'}`}: ${builds.length} build(s), ${keys.length} key(s)`);
