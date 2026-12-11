'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createBundleStore, parseBundleName, satisfies, parseRange, compareVersions } = require('..');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** A build of `id`: its text and the entry a manifest or the pins index holds for it. */
function build(id, built, { requires, minSchema = 1, version = '1' } = {}) {
  const meta = requires ? `/*match-meta:${JSON.stringify({ requires })}*/\n` : '';
  const code = `/*match-built:${built}*/\n${meta}globalThis.__matchBundle={id:"${id}"};\n`;
  return { id, version, minSchema, built, sha256: sha(code), bytes: Buffer.byteLength(code), ...(requires ? { requires } : {}), code };
}

const entry = ({ code, ...rest }) => rest;

/**
 * A store on a temp directory: `head` builds go to the manifest, `pins` to the pins index,
 * `revoked` (sha256 strings) to the revoked list.
 */
function fixture({ head = [], pins = [], revoked = null, schemaVersion = 3, urlPrefix } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-server-'));
  const bundlesDir = path.join(root, 'bundles');
  const pinsDir = path.join(root, 'pins');
  const revokedPath = path.join(root, 'revoked.json');
  fs.mkdirSync(bundlesDir);
  for (const b of head) fs.writeFileSync(path.join(bundlesDir, `${b.id}.js`), b.code);
  fs.writeFileSync(
    path.join(bundlesDir, 'manifest.json'),
    JSON.stringify({ schemaVersion, bundles: head.map((b) => ({ ...entry(b), file: `${b.id}.js` })) }),
  );
  if (pins.length) {
    for (const p of pins) {
      const file = `${p.id}/${p.built}-${p.sha256.slice(0, 12)}.js`;
      fs.mkdirSync(path.join(pinsDir, p.id), { recursive: true });
      fs.writeFileSync(path.join(pinsDir, file), p.code);
    }
    fs.writeFileSync(
      path.join(pinsDir, 'pins.json'),
      JSON.stringify({ pins: pins.map((p) => ({ ...entry(p), file: `${p.id}/${p.built}-${p.sha256.slice(0, 12)}.js` })) }),
    );
  }
  if (revoked) fs.writeFileSync(revokedPath, JSON.stringify({ revoked: revoked.map((s) => ({ sha256: s, note: 'test' })) }));
  const store = createBundleStore({ bundlesDir, pinsDir, revokedPath, ...(urlPrefix ? { urlPrefix } : {}) });
  return { store, root, bundlesDir, pinsDir, revokedPath };
}

const manifest = (store, client) => JSON.parse(store.manifestFor(client).body);
const offered = (store, client, id) => manifest(store, client).bundles.find((b) => b.id === id);

test('the range rules here agree with the shared vectors', () => {
  const vectors = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'jsx', 'test', 'version-range.vectors.json'), 'utf8'),
  );
  assert.ok(vectors.length >= 40);
  for (const v of vectors) {
    assert.equal(satisfies(v.version, v.range), v.ok, `satisfies(${JSON.stringify(v.version)}, ${JSON.stringify(v.range)})`);
  }
  assert.equal(parseRange('~1'), null);
  assert.equal(compareVersions('1.10', '1.9'), 1);
});

test('a store with no requires anywhere serves HEAD to everyone, in the documented shape', () => {
  const help = build('help', 100);
  const auth = build('auth', 100);
  const { store } = fixture({ head: [help, auth] });
  const m = manifest(store, { schema: '3' });
  assert.deepEqual(m, {
    schemaVersion: 3,
    clientSchema: 3,
    bundles: [
      { id: 'auth', version: '1', minSchema: 1, built: 100, sha256: auth.sha256, bytes: auth.bytes, url: `/api/match-bundles/auth.${auth.sha256}.js` },
      { id: 'help', version: '1', minSchema: 1, built: 100, sha256: help.sha256, bytes: help.bytes, url: `/api/match-bundles/help.${help.sha256}.js` },
    ],
    revoked: [],
  });
  assert.deepEqual(manifest(store, { schema: '3', platform: 'ios', app: '1.25' }), m);
  assert.deepEqual(JSON.parse(store.manifestForSchema('3').body), m, 'manifestForSchema is the same thing');
});

test('urls carry the sha in the path and never a query string', () => {
  const next = build('help', 300, { requires: { app: { ios: '>=1.26' } } });
  const old = build('help', 100);
  const { store } = fixture({ head: [next, build('auth', 300)], pins: [old], urlPrefix: '/ota' });
  for (const client of [{}, { platform: 'ios', app: '1.26' }, { platform: 'android', app: '1.0' }]) {
    for (const b of manifest(store, client).bundles) {
      assert.ok(!b.url.includes('?'), b.url);
      assert.equal(b.url, `/ota/${b.id}.${b.sha256}.js`);
      const name = parseBundleName(b.url.slice('/ota/'.length, -'.js'.length));
      assert.deepEqual(name, { id: b.id, sha: b.sha256 });
      assert.equal(sha(store.bundleFile(name.id, name.sha).code), b.sha256);
    }
  }
});

test('selection across HEAD and pins: the newest build the client satisfies', () => {
  const head = build('help', 300, { requires: { app: { ios: '>=1.26', android: '>=2.0' }, caps: ['share'] } });
  const mid = build('help', 200, { requires: { app: { ios: '>=1.25 <1.26' } } });
  const old = build('help', 100);
  const { store } = fixture({ head: [head], pins: [old, mid] });

  const pick = (platform, app) => offered(store, { schema: 1, platform, app }, 'help');
  assert.equal(pick('ios', '1.26').sha256, head.sha256);
  assert.equal(pick('ios', '1.30.2').sha256, head.sha256);
  assert.deepEqual(pick('ios', '1.26').requires, head.requires, 'requires is passed on for the client to check caps/ui/data');
  assert.equal(pick('ios', '1.25').sha256, mid.sha256);
  assert.equal(pick('ios', '1.25.9').sha256, mid.sha256);
  assert.equal(pick('ios', '1.24').sha256, old.sha256);
  assert.ok(!('requires' in pick('ios', '1.24')));
  assert.equal(pick('android', '2.0').sha256, head.sha256);
  // `mid` names no android range, so any android app may take it.
  assert.equal(pick('android', '1.0').sha256, mid.sha256);
  assert.equal(pick('IOS', '1.26').sha256, head.sha256, 'the platform is case-insensitive');
});

test('an unidentified client never gets a build that has requires', () => {
  const head = build('help', 300, { requires: { caps: ['share'] } });
  const old = build('help', 100);
  const gated = build('auth', 300, { requires: { app: { ios: '*' } } });
  const { store } = fixture({ head: [head, gated], pins: [old] });

  const unidentified = [
    {},
    { schema: '1' },
    { platform: 'ios' },
    { app: '1.26' },
    { platform: 'ios', app: '' },
    { platform: '', app: '1.26' },
    { platform: 'ios', app: '1.26-beta' },
    { platform: 'ios', app: '2026-08-08' },
    { platform: 'ios', app: 'latest' },
    { platform: 'i os', app: '1.26' },
    { platform: ['ios'], app: '1.26' },
    { platform: 'ios', app: 126 },
  ];
  for (const client of unidentified) {
    const m = manifest(store, client);
    assert.deepEqual(m.bundles.map((b) => b.id), ['help'], JSON.stringify(client));
    assert.equal(m.bundles[0].sha256, old.sha256, JSON.stringify(client));
  }
  // With no pin to fall back on, the screen is simply absent for them.
  assert.equal(offered(store, {}, 'auth'), undefined);
  assert.equal(offered(store, { platform: 'ios', app: '1.0' }, 'auth').sha256, gated.sha256);
  // Even a requires the server does not check (caps) is enough to hold a build back.
  assert.equal(offered(store, { platform: 'web', app: '1' }, 'help').sha256, head.sha256);
});

test('requires.app without this platform\'s key is fine; no requires.app is fine', () => {
  const iosOnly = build('help', 300, { requires: { app: { ios: '>=9' } } });
  const noApp = build('auth', 300, { requires: { ui: ['map'], data: { trails: 2 } } });
  const { store } = fixture({ head: [iosOnly, noApp] });
  assert.equal(offered(store, { platform: 'android', app: '0.1' }, 'help').sha256, iosOnly.sha256);
  assert.equal(offered(store, { platform: 'ios', app: '8.9' }, 'help'), undefined);
  assert.equal(offered(store, { platform: 'ios', app: '9' }, 'help').sha256, iosOnly.sha256);
  assert.equal(offered(store, { platform: 'android', app: '0.1' }, 'auth').sha256, noApp.sha256);
});

test('a malformed range in a build matches nobody on that platform', () => {
  const broken = build('help', 300, { requires: { app: { ios: '>= 1.26' } } });
  const old = build('help', 100);
  const { store } = fixture({ head: [broken], pins: [old] });
  assert.equal(offered(store, { platform: 'ios', app: '99' }, 'help').sha256, old.sha256);
  assert.equal(offered(store, { platform: 'android', app: '1' }, 'help').sha256, broken.sha256);
});

test('minSchema gates every candidate', () => {
  const head = build('help', 300, { minSchema: 4 });
  const old = build('help', 100, { minSchema: 2 });
  const { store } = fixture({ head: [head], pins: [old] });
  assert.equal(offered(store, { schema: '4' }, 'help').sha256, head.sha256);
  assert.equal(offered(store, { schema: '3' }, 'help').sha256, old.sha256);
  assert.equal(offered(store, { schema: '1' }, 'help'), undefined);
  assert.equal(manifest(store, { schema: 'junk' }).clientSchema, 1);
  assert.equal(manifest(store, {}).clientSchema, 1);
});

test('newest built wins; on a tie HEAD wins; a pin of HEAD itself is one build', () => {
  const head = build('help', 200);
  const newerPin = build('help', 250, { version: '9' });
  const tiePin = build('auth', 200, { version: 'pin' });
  const tieHead = build('auth', 200, { version: 'head' });
  const { store } = fixture({ head: [head, tieHead], pins: [newerPin, tiePin, head] });
  assert.equal(offered(store, {}, 'help').sha256, newerPin.sha256);
  assert.equal(offered(store, {}, 'auth').sha256, tieHead.sha256);
  assert.equal(store.bundleFile('help').sha256, head.sha256, 'no sha is still HEAD, not the newest');
});

test('a pinned screen that HEAD no longer builds stays on offer', () => {
  const gone = build('legacy', 100);
  const { store } = fixture({ head: [build('help', 200)], pins: [gone] });
  assert.equal(offered(store, {}, 'legacy').sha256, gone.sha256);
  assert.equal(store.bundleFile('legacy'), null, 'it has no HEAD build');
  assert.equal(store.bundleFile('legacy', gone.sha256).code, gone.code);
});

test('revoked builds are never offered, are listed, and cannot be downloaded', () => {
  const head = build('help', 300);
  const mid = build('help', 200);
  const old = build('help', 100);
  const stray = 'f'.repeat(64);
  const { store, revokedPath } = fixture({ head: [head], pins: [old, mid], revoked: [head.sha256, stray] });

  let m = manifest(store, {});
  assert.equal(m.bundles[0].sha256, mid.sha256);
  assert.deepEqual(m.revoked, [head.sha256, stray].sort());
  assert.equal(store.bundleFile('help', head.sha256), null);
  assert.equal(store.bundleFile('help'), null, 'a revoked HEAD is not served under the bare name either');
  assert.equal(store.bundleFile('help', mid.sha256).code, mid.code);

  // The list is re-read when the file changes; plain strings and junk entries are tolerated.
  fs.writeFileSync(revokedPath, JSON.stringify({ revoked: [{ sha256: mid.sha256.toUpperCase() }, head.sha256, { note: 'no sha' }, 'nope', null] }));
  fs.utimesSync(revokedPath, new Date(), new Date(Date.now() + 5000));
  m = manifest(store, {});
  assert.equal(m.bundles[0].sha256, old.sha256);
  assert.deepEqual(m.revoked, [head.sha256, mid.sha256].sort());

  fs.rmSync(revokedPath);
  m = manifest(store, {});
  assert.equal(m.bundles[0].sha256, head.sha256, 'a missing file revokes nothing');
  assert.deepEqual(m.revoked, []);
});

test('revoked is always present, even with no revoked file configured', () => {
  const help = build('help', 100);
  const { bundlesDir } = fixture({ head: [help] });
  const store = createBundleStore({ bundlesDir });
  assert.deepEqual(manifest(store, {}).revoked, []);
  assert.equal(offered(store, {}, 'help').sha256, help.sha256);
});

test('bundleFile: HEAD by id, any build by sha, null for everything else', () => {
  const head = build('help', 300, { requires: { app: { ios: '>=1.26' } } });
  const old = build('help', 100);
  const other = build('auth', 300);
  const { store } = fixture({ head: [head, other], pins: [old] });

  const h = store.bundleFile('help');
  assert.deepEqual(h, { id: 'help', version: '1', minSchema: 1, sha256: head.sha256, etag: `"mb-help-${head.sha256.slice(0, 16)}"`, code: head.code });
  assert.deepEqual(store.bundleFile('help', head.sha256), h);
  const o = store.bundleFile('help', old.sha256);
  assert.equal(o.code, old.code);
  assert.equal(o.sha256, old.sha256);
  assert.notEqual(o.etag, h.etag);

  assert.equal(store.bundleFile('help', 'a'.repeat(64)), null, 'unknown sha');
  assert.equal(store.bundleFile('help', other.sha256), null, 'another screen\'s sha');
  assert.equal(store.bundleFile('help', old.sha256.slice(0, 12)), null, 'a prefix is not a sha');
  assert.equal(store.bundleFile('help', old.sha256.toUpperCase()), null);
  assert.equal(store.bundleFile('help', ''), null);
  assert.equal(store.bundleFile('nope'), null);
  assert.equal(store.bundleFile('../help'), null);
  assert.equal(store.bundleFile(undefined), null);
});

test('parseBundleName: <id> or <id>.<64 hex>', () => {
  const s = 'ab'.repeat(32);
  assert.deepEqual(parseBundleName('help'), { id: 'help', sha: null });
  assert.deepEqual(parseBundleName('trail_detail-2'), { id: 'trail_detail-2', sha: null });
  assert.deepEqual(parseBundleName(`help.${s}`), { id: 'help', sha: s });
  for (const bad of ['', '.', `.${s}`, 'help.', 'help.abc', `help.${s.toUpperCase()}`, `help.${s}0`, `a.b.${s}`, '../app', 'Help', `help.${s}.js`, 'help?sha=' + s, null, undefined, 7]) {
    assert.equal(parseBundleName(bad), null, String(bad));
  }
});

test('a file that does not hash to its sha256 is refused, and the next build is offered', () => {
  const head = build('help', 300);
  const mid = build('help', 200);
  const old = build('help', 100);
  const { store, bundlesDir, pinsDir } = fixture({ head: [head], pins: [old, mid] });
  // Tampered after the indexes were written.
  fs.writeFileSync(path.join(bundlesDir, 'help.js'), head.code + '//x');
  fs.writeFileSync(path.join(pinsDir, 'help', `200-${mid.sha256.slice(0, 12)}.js`), 'not the pin');

  assert.equal(store.bundleFile('help'), null);
  assert.equal(store.bundleFile('help', head.sha256), null);
  assert.equal(store.bundleFile('help', mid.sha256), null);
  assert.equal(offered(store, {}, 'help').sha256, old.sha256);
  assert.equal(store.bundleFile('help', old.sha256).code, old.code);
});

test('a pin whose file is missing, or whose entry is unusable, is not on offer', () => {
  const head = build('help', 100);
  const lost = build('help', 400);
  const { store, pinsDir } = fixture({ head: [head], pins: [lost] });
  fs.rmSync(path.join(pinsDir, 'help', `400-${lost.sha256.slice(0, 12)}.js`));
  assert.equal(offered(store, {}, 'help').sha256, head.sha256);
  assert.equal(store.bundleFile('help', lost.sha256), null);

  // Entries that could point outside the pins directory are dropped, not followed.
  const evil = fixture({ head: [head] });
  fs.mkdirSync(evil.pinsDir);
  fs.writeFileSync(
    path.join(evil.pinsDir, 'pins.json'),
    JSON.stringify({ pins: [{ id: '../bundles', built: 999, sha256: head.sha256, file: '../bundles/help.js' }, { id: 'help', built: 999, sha256: 'zz' }, null, 'x'] }),
  );
  assert.deepEqual(manifest(evil.store, {}).bundles.map((b) => [b.id, b.sha256]), [['help', head.sha256]]);
});

test('the ETag is the body\'s: it differs between clients that are offered different builds', () => {
  const head = build('help', 300, { requires: { app: { ios: '>=1.26' } } });
  const old = build('help', 100);
  const { store } = fixture({ head: [head], pins: [old] });
  const tag = (client) => store.manifestFor(client).etag;
  assert.match(tag({}), /^"mb-[0-9a-f]{24}"$/);
  assert.notEqual(tag({ platform: 'ios', app: '1.26' }), tag({ platform: 'ios', app: '1.25' }));
  assert.notEqual(tag({ platform: 'ios', app: '1.26' }), tag({}));
  assert.equal(tag({ platform: 'ios', app: '1.25' }), tag({}), 'same builds offered, same body, same tag');
  assert.equal(tag({ platform: 'ios', app: '1.26' }), tag({ platform: 'ios', app: '1.27' }));
  assert.notEqual(tag({ schema: 1 }), tag({ schema: 2 }), 'clientSchema is in the body');
});

test('no built manifest: null; a rebuilt manifest is picked up', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-server-'));
  const store = createBundleStore({ bundlesDir: root });
  assert.equal(store.manifestFor({}), null);
  assert.equal(store.manifestForSchema('1'), null);
  assert.equal(store.bundleFile('help'), null);

  const a = build('help', 100);
  fs.writeFileSync(path.join(root, 'help.js'), a.code);
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ schemaVersion: 1, bundles: [entry(a)] }));
  assert.equal(offered(store, {}, 'help').sha256, a.sha256);

  const b = build('help', 200);
  fs.writeFileSync(path.join(root, 'help.js'), b.code);
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ schemaVersion: 1, bundles: [entry(b), entry(build('zzz', 1))] }));
  assert.equal(offered(store, {}, 'help').sha256, b.sha256);
  assert.equal(store.bundleFile('help').code, b.code);
  assert.equal(offered(store, {}, 'zzz'), undefined, 'listed in the manifest but its file is not there');
});
