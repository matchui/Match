import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addPin,
  bundleMeta,
  matchPins,
  metaErrors,
  metaHeader,
  normalizeRequires,
  pinFile,
  readBuilt,
  readMeta,
  readPins,
  removePin,
  sha256Hex,
  upsertPin,
} from '../bundle-meta.mjs';

const STAMP = '/*match-built:1700000000*/\n';
const BODY = '"use strict";var __matchBundleExport=(()=>{})();\n';

function built(id, stamp, extra = {}) {
  const code = `/*match-built:${stamp}*/\n${metaHeader(extra)}${BODY}//${id}\n`;
  return { id, version: '1', minSchema: 1, built: stamp, sha256: sha256Hex(code), bytes: Buffer.byteLength(code), requires: bundleMeta(extra)?.requires, code };
}

test('no requires and no data: no header at all', () => {
  assert.equal(metaHeader({ id: 'help', version: '1', minSchema: 1 }), '');
  assert.equal(metaHeader({ requires: {}, data: {} }), '');
  assert.equal(metaHeader({ requires: { app: {}, caps: [], ui: [], data: {} } }), '');
  assert.equal(bundleMeta({ requires: { app: { ios: undefined } } }), null);
  assert.equal(readMeta(STAMP + BODY), null);
});

test('header is one line, exactly /*match-meta:<json>*/ and a newline', () => {
  const bundle = { requires: { app: { ios: '>=1.25 <1.27' }, caps: ['share'], data: { trails: 2 } }, data: { list: { from: 'trails', limit: 5 } } };
  const header = metaHeader(bundle);
  assert.equal(
    header,
    '/*match-meta:{"requires":{"app":{"ios":">=1.25 <1.27"},"caps":["share"],"data":{"trails":2}},"data":{"list":{"from":"trails","limit":5}}}*/\n',
  );
  assert.deepEqual(readMeta(STAMP + header + BODY), JSON.parse(JSON.stringify(bundle)));
});

test('only the members that are present are written', () => {
  assert.equal(metaHeader({ requires: { ui: ['map'] } }), '/*match-meta:{"requires":{"ui":["map"]}}*/\n');
  assert.equal(metaHeader({ data: { me: { from: 'profile', id: 'me' } } }), '/*match-meta:{"data":{"me":{"from":"profile","id":"me"}}}*/\n');
  assert.deepEqual(normalizeRequires({ data: { a: 1 }, caps: [], app: { android: '>=2' } }), { app: { android: '>=2' }, data: { a: 1 } });
});

test('a */ in the json cannot close the comment, and reads back unchanged', () => {
  const bundle = { data: { odd: { from: 'notes', where: { text: { contains: 'a*/b*/' } } } } };
  const header = metaHeader(bundle);
  assert.equal(header.indexOf('*/'), header.length - 3, 'the only */ is the one that ends the line');
  assert.ok(header.includes('a*\\/b*\\/'));
  assert.deepEqual(readMeta(STAMP + header + BODY), bundle);
  // The whole thing is still one comment to a JS engine.
  const sandbox = {};
  new Function('globalThis', `${STAMP}${header}globalThis.ran = true;`)(sandbox);
  assert.equal(sandbox.ran, true);
});

test('readBuilt and readMeta on things that are not stamped bundles', () => {
  assert.equal(readBuilt(STAMP + BODY), 1700000000);
  assert.equal(readBuilt(BODY), 0);
  assert.equal(readMeta(BODY), null);
  assert.equal(readMeta('/*match-meta:{"requires":{}}*/\n' + BODY), null, 'meta is line 2, never line 1');
  assert.equal(readMeta(STAMP + '/*match-meta:{oops*/\n' + BODY), null);
});

test('validation: what the build refuses', () => {
  assert.deepEqual(metaErrors({}), []);
  assert.deepEqual(metaErrors({ requires: { app: { ios: '>=1.25 <1.27', android: '*' }, caps: ['a'], ui: [], data: { trails: 1 } }, data: { x: { from: 'trails' } } }), []);
  const bad = (bundle, pattern) => {
    const errors = metaErrors(bundle);
    assert.equal(errors.length, 1, JSON.stringify(errors));
    assert.match(errors[0], pattern);
  };
  bad({ requires: { app: { ios: '>= 1.25' } } }, /requires\.app\.ios: malformed version range/);
  bad({ requires: { app: { ios: '~1.25' } } }, /requires\.app\.ios/);
  bad({ requires: { app: { android: 126 } } }, /requires\.app\.android must be a version range string/);
  bad({ requires: { app: '>=1.25' } }, /requires\.app must be an object/);
  bad({ requires: { caps: 'share' } }, /requires\.caps must be an array of strings/);
  bad({ requires: { ui: ['map', 3] } }, /requires\.ui must be an array of strings/);
  bad({ requires: { data: { trails: 0 } } }, /requires\.data\.trails must be a positive integer/);
  bad({ requires: { data: { trails: 1.5 } } }, /requires\.data\.trails/);
  bad({ requires: { data: { trails: '2' } } }, /requires\.data\.trails/);
  bad({ requires: { cap: ['share'] } }, /requires\.cap is not a known requirement/);
  bad({ requires: [] }, /requires must be an object/);
  bad({ data: { x: { where: {} } } }, /data\.x needs a string "from"/);
  bad({ data: { x: { from: 7 } } }, /data\.x needs a string "from"/);
  bad({ data: ['trails'] }, /data must be an object/);
});

test('pin index: upsert keeps one entry per id + sha256, sorted by id then built', () => {
  const a1 = { id: 'help', built: 20, sha256: 'bb'.repeat(32) };
  const a0 = { id: 'help', built: 10, sha256: 'cc'.repeat(32) };
  const z = { id: 'auth', built: 30, sha256: 'aa'.repeat(32) };
  let pins = [];
  for (const e of [a1, a0, z]) pins = upsertPin(pins, e).pins;
  assert.deepEqual(pins.map((p) => `${p.id}@${p.built}`), ['auth@30', 'help@10', 'help@20']);

  const again = upsertPin(pins, { ...a0, note: 'for 1.24' });
  assert.equal(again.added, false);
  assert.equal(again.pins.length, 3);
  assert.equal(again.pins[1].note, 'for 1.24');
  assert.equal(upsertPin(again.pins, a0).pins[1].note, 'for 1.24', 'a re-pin without a note keeps the old note');

  assert.equal(matchPins(pins, 'help', 'cccc').length, 1);
  assert.equal(matchPins(pins, 'help', 'CCCC').length, 1);
  assert.equal(matchPins(pins, 'help', 'aaaa').length, 0, 'another id\'s sha');
  assert.equal(matchPins(pins, 'help', 'cc').length, 0, 'too short');
  assert.equal(matchPins(pins, 'help', '').length, 0);
});

test('addPin and removePin: files, index, no duplicates', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-pins-')), 'pins');
  assert.deepEqual(readPins(dir), [], 'a missing pins directory is no pins');

  const old = built('help', 100);
  const next = built('help', 200, { requires: { app: { ios: '>=1.26' } } });
  const other = built('auth', 150);

  const first = addPin(dir, next, 'needs the 1.26 host verbs');
  assert.equal(first.added, true);
  assert.equal(first.entry.file, `help/200-${next.sha256.slice(0, 12)}.js`);
  assert.equal(first.entry.file, pinFile('help', 200, next.sha256));
  addPin(dir, old);
  addPin(dir, other);
  assert.equal(addPin(dir, old).added, false);

  const index = JSON.parse(fs.readFileSync(path.join(dir, 'pins.json'), 'utf8'));
  assert.deepEqual(Object.keys(index), ['pins']);
  assert.deepEqual(index.pins.map((p) => p.file), [other, old, next].map((b) => pinFile(b.id, b.built, b.sha256)));
  assert.deepEqual(index.pins[2], {
    id: 'help',
    version: '1',
    minSchema: 1,
    built: 200,
    sha256: next.sha256,
    bytes: next.bytes,
    requires: { app: { ios: '>=1.26' } },
    file: pinFile('help', 200, next.sha256),
    note: 'needs the 1.26 host verbs',
  });
  assert.ok(!('requires' in index.pins[1]));
  assert.ok(!('note' in index.pins[1]));
  for (const p of index.pins) {
    const code = fs.readFileSync(path.join(dir, p.file), 'utf8');
    assert.equal(sha256Hex(code), p.sha256);
    assert.equal(Buffer.byteLength(code), p.bytes);
  }
  assert.deepEqual(readMeta(fs.readFileSync(path.join(dir, index.pins[2].file), 'utf8')), { requires: { app: { ios: '>=1.26' } } });

  assert.throws(() => addPin(dir, { ...old, sha256: 'ab'.repeat(32) }), /does not hash/);
  assert.throws(() => addPin(dir, { ...old, id: '../x' }), /not a bundle id/);
  assert.throws(() => removePin(dir, 'help', 'ffff'), /no pin of "help"/);
  assert.throws(() => removePin(dir, 'auth', old.sha256.slice(0, 8)), /no pin of "auth"/);

  const gone = removePin(dir, 'help', old.sha256.slice(0, 8));
  assert.equal(gone.sha256, old.sha256);
  assert.ok(!fs.existsSync(path.join(dir, pinFile('help', 100, old.sha256))));
  assert.equal(readPins(dir).length, 2);

  removePin(dir, 'auth', other.sha256);
  assert.ok(!fs.existsSync(path.join(dir, 'auth')), 'an emptied screen directory goes too');
  assert.deepEqual(readPins(dir).map((p) => p.id), ['help']);
});
