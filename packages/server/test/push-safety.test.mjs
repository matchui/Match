import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { publicText, readKey, verify } from '../signing.mjs';
import server from '../index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, '../../../bin/match.mjs');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** An app with built screens, and a way to run `match` in it. */
function app() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-push-'));
  fs.writeFileSync(path.join(root, 'match.config.json'), '{"name":"t"}');
  const dir = path.join(root, 'Shared/match-bundles');
  const pins = path.join(root, 'Shared/match-bundle-pins');
  fs.mkdirSync(dir, { recursive: true });
  const build = (id, built) => {
    const code = `/*match-built:${built}*/\nglobalThis.__matchBundle={id:"${id}"};\n`;
    return { id, version: '1', minSchema: 1, built, sha256: sha(code), bytes: code.length, code };
  };
  const strip = ({ code, ...rest }) => rest;
  return {
    root, dir, build,
    ship(...builds) {
      for (const b of builds) fs.writeFileSync(path.join(dir, `${b.id}.js`), b.code);
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, bundles: builds.map((b) => ({ ...strip(b), file: `${b.id}.js` })) }));
    },
    pin(b) {
      const file = `${b.id}/${b.built}-${b.sha256.slice(0, 12)}.js`;
      fs.mkdirSync(path.join(pins, b.id), { recursive: true });
      fs.writeFileSync(path.join(pins, file), b.code);
      fs.writeFileSync(path.join(pins, 'pins.json'), JSON.stringify({ pins: [{ ...strip(b), file }] }));
    },
    match(args, env = {}) {
      const r = spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, MATCH_APP_ROOT: root, MATCH_SIGNING_KEY: '', ...env } });
      return { code: r.status, out: r.stdout + r.stderr };
    },
    manifest(client) {
      const store = server.createBundleStore({ bundlesDir: dir, pinsDir: pins, rolloutPath: path.join(root, 'Shared/match-bundle-rollouts.json') });
      return JSON.parse(store.manifestFor({ schema: 1, platform: 'ios', app: '1.0', ...client }).body);
    },
  };
}
const buckets = [...Array(100).keys()];

test('signatures agree with the vectors the phones run', () => {
  const { cases } = JSON.parse(fs.readFileSync(path.join(here, 'signing.vectors.json'), 'utf8'));
  for (const c of cases) {
    assert.equal(c.sigs.some((s) => c.keys.some((k) => verify(k, c.id, c.sha256, s))), c.ok, c.name);
  }
});

test('match sign: every build on offer carries a signature the public key verifies', () => {
  const a = app();
  const [old, now] = [a.build('help', 1), a.build('help', 2)];
  a.ship(now);
  a.pin(old);
  assert.equal(a.match(['sign']).code, 1); // no key
  assert.equal(a.match(['sign', '--new-key', 'one.pem']).code, 0);
  assert.equal(fs.statSync(path.join(a.root, 'one.pem')).mode & 0o777, 0o600);
  assert.equal(a.match(['sign', '--new-key', 'one.pem']).code, 1, 'never over a key in use');
  const pem = fs.readFileSync(path.join(a.root, 'one.pem'), 'utf8');
  const pub = publicText(readKey(pem));

  assert.equal(a.match(['sign', '--check', '--key', 'one.pem']).code, 1);
  assert.equal(a.match(['sign'], { MATCH_SIGNING_KEY: pem }).code, 0);
  assert.equal(a.match(['sign', '--check', '--key', 'one.pem']).code, 0);
  const file = path.join(a.dir, 'signatures.json');
  const first = fs.readFileSync(file, 'utf8');
  a.match(['sign', '--key', 'one.pem']);
  assert.equal(fs.readFileSync(file, 'utf8'), first, 'signing again changes nothing');
  assert.equal(Object.keys(JSON.parse(first).signatures).length, 2);
  const [b] = a.manifest().bundles;
  assert.ok(verify(pub, 'help', now.sha256, b.sigs[0]));

  // moving to a new key: both
  a.match(['sign', '--new-key', 'two.pem']);
  a.match(['sign', '--key', 'one.pem', '--key', 'two.pem']);
  assert.equal(a.manifest().bundles[0].sigs.length, 2);

  // a file that is not what the manifest says is not signed
  fs.appendFileSync(path.join(a.dir, 'help.js'), 'evil()');
  assert.equal(a.match(['sign', '--key', 'one.pem']).code, 1);
});

test('match sign --manifest signs the entries of a patch', () => {
  const a = app();
  const b = a.build('help', 3);
  a.ship(b);
  a.match(['sign', '--new-key', 'one.pem']);
  const file = path.join(a.dir, 'manifest.json');
  assert.equal(a.match(['sign', '--key', 'one.pem', '--manifest', file]).code, 0);
  const pub = publicText(readKey(fs.readFileSync(path.join(a.root, 'one.pem'), 'utf8')));
  assert.ok(verify(pub, 'help', b.sha256, JSON.parse(fs.readFileSync(file, 'utf8')).bundles[0].sigs[0]));
});

test('a rollout reaches its share of phones, only grows, and leaves the others what they hold', () => {
  const a = app();
  const [old, now, other] = [a.build('help', 1), a.build('help', 2), a.build('home', 2)];
  a.ship(now, other);
  assert.match(a.match(['rollout', 'help', '5']).out, /no earlier build of help is pinned/);
  const has = () => buckets.filter((bucket) => a.manifest({ bucket }).bundles.some((b) => b.id === 'help' && b.built === 2));
  const five = has();
  assert.equal(five.length, 5);
  const out = buckets.find((b) => !five.includes(b));
  assert.deepEqual(a.manifest({ bucket: out }).waiting, ['help']);
  assert.deepEqual(a.manifest({ bucket: out }).bundles.map((b) => b.id), ['home']);
  assert.equal(a.manifest({ bucket: five[0] }).waiting, undefined);

  a.pin(old); // the others are offered the pinned build
  assert.equal(a.manifest({ bucket: out }).bundles.find((b) => b.id === 'help').built, 1);
  assert.equal(a.manifest({}).bundles.find((b) => b.id === 'help').built, 1, 'an app from before rollouts');
  for (const bad of ['100', '-1', 'x', '5.5', '']) assert.ok(!a.manifest({ bucket: bad }).bundles.some((b) => b.built === 2 && b.id === 'help'), bad);

  a.match(['rollout', 'help', '50']);
  const fifty = has();
  assert.equal(fifty.length, 50);
  assert.ok(five.every((b) => fifty.includes(b)));
  a.match(['rollout', 'help', '0']);
  assert.equal(has().length, 0);
  a.match(['rollout', 'help', '100']);
  assert.equal(has().length, 100);
  assert.equal(a.match(['rollout']).out, 'every build goes to everyone\n');
  for (const bad of [['help', '101'], ['help', ''], ['help'], ['nope', '5']]) assert.equal(a.match(['rollout', ...bad]).code, 1);
});

test('it is not always the same phones that go first', () => {
  const first = ['a', 'b', 'c', 'd'].map((t) => buckets.filter((b) => server.inRollout(sha(t), 5, b)).join());
  assert.ok(new Set(first).size > 1);
});
