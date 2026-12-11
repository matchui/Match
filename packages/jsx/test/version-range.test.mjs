import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compareVersions, parseRange, parseVersion, satisfies, validRange } from '../version-range.mjs';

const vectors = JSON.parse(fs.readFileSync(new URL('./version-range.vectors.json', import.meta.url), 'utf8'));

test('the shared vectors table is big enough to pin the rules down', () => {
  assert.ok(vectors.length >= 40);
  assert.ok(vectors.some((v) => v.ok) && vectors.some((v) => !v.ok));
  const seen = new Set();
  for (const v of vectors) {
    assert.equal(typeof v.version, 'string');
    assert.equal(typeof v.range, 'string');
    assert.equal(typeof v.ok, 'boolean');
    const key = JSON.stringify([v.version, v.range]);
    assert.ok(!seen.has(key), `duplicate vector ${key}`);
    seen.add(key);
  }
});

test('satisfies agrees with every shared vector', () => {
  for (const v of vectors) {
    assert.equal(
      satisfies(v.version, v.range),
      v.ok,
      `satisfies(${JSON.stringify(v.version)}, ${JSON.stringify(v.range)}) should be ${v.ok}${v.note ? ` (${v.note})` : ''}`,
    );
  }
});

test('parseVersion pads to four numeric segments', () => {
  assert.deepEqual(parseVersion('1.25'), [1, 25, 0, 0]);
  assert.deepEqual(parseVersion('1.2.3.4.5'), [1, 2, 3, 4]);
  assert.deepEqual(parseVersion('1.x.3'), [1, 0, 3, 0]);
  assert.deepEqual(parseVersion(''), [0, 0, 0, 0]);
  assert.deepEqual(parseVersion(undefined), [0, 0, 0, 0]);
  assert.deepEqual(parseVersion(null), [0, 0, 0, 0]);
});

test('compareVersions orders numerically', () => {
  assert.equal(compareVersions('1.10', '1.9'), 1);
  assert.equal(compareVersions('1.9', '1.10'), -1);
  assert.equal(compareVersions('1.25', '1.25.0.0'), 0);
  assert.equal(compareVersions([1, 2, 0, 0], '1.2'), 0);
});

test('parseRange returns comparators, or null when malformed', () => {
  assert.deepEqual(parseRange(''), []);
  assert.deepEqual(parseRange('*'), []);
  assert.deepEqual(parseRange('>=1.25 <1.27'), [
    { op: '>=', version: [1, 25, 0, 0] },
    { op: '<', version: [1, 27, 0, 0] },
  ]);
  assert.deepEqual(parseRange('1.25'), [{ op: '=', version: [1, 25, 0, 0] }]);
  assert.equal(parseRange('~1.25'), null);
  assert.equal(parseRange('>='), null);
  assert.equal(parseRange(undefined), null);
  assert.equal(parseRange(125), null);
});

test('validRange and a non-string range', () => {
  assert.equal(validRange('>=1.25 <1.27'), true);
  assert.equal(validRange(''), true);
  assert.equal(validRange('>= 1.25'), false);
  assert.equal(validRange(null), false);
  assert.equal(satisfies('1.25', null), false);
  assert.equal(satisfies('1.25', undefined), false);
});
