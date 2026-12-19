import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { metaErrors, metaHeader, readMeta } from '../bundle-meta.mjs';

test('a theme travels in the header, and a bad colour is refused', () => {
  const theme = { light: { ink: '#111111' }, dark: { ink: '#FFFFFF' } };
  assert.deepEqual(readMeta('/*match-built:1700000000*/\n' + metaHeader({ theme }) + 'x\n'), { theme });
  assert.deepEqual(metaErrors({ theme }), []);
  assert.match(metaErrors({ theme: { dark: {} } })[0], /light scheme/);
  assert.match(metaErrors({ theme: { light: { ink: 'black' } } })[0], /theme.light.ink/);
});
