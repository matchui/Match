import test from 'node:test';
import assert from 'node:assert/strict';
import { glassIssue } from './glass-theme.mjs';
test('light and dark fixed fills require matching tabs and glass', () => {
  for (const [bg, scheme] of [
    ['#0d0d10', 'dark'],
    ['#fff', 'light'],
    ['#fefefe,#eeddec', 'light'],
  ]) {
    for (const ui of [
      { tabs: [{}] },
      { body: [{ c: [{ sf: 'glass' }] }] },
      { body: [{ t: 'button', s: 'glass' }] },
    ]) {
      assert.match(glassIssue({ bg, ...ui }), /glass-theme/);
      assert.match(
        glassIssue({ bg, scheme: scheme === 'dark' ? 'light' : 'dark', ...ui }),
        /glass-theme/,
      );
      assert.equal(glassIssue({ bg, scheme, ...ui }), undefined);
    }
  }
  assert.equal(glassIssue({ bg: '#fff,#000', tabs: [{}] }), undefined);
});
