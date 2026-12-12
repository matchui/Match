import test from 'node:test';
import assert from 'node:assert/strict';
import { auditScreen } from './design-audit.mjs';

test('leading icons align with the labeled switch when its description wraps', () => {
  const icon = { t: 'image', i: 'live-location' };
  const tile = { t: 'stack', sf: 'soft', c: [icon] };
  const toggle = { t: 'toggle', label: { t: 'text', k: 'sharing' } };
  const detail = { t: 'text', v: 'Friends can follow you on a map' };
  function check(va, leading, children) {
    const findings = [];
    const row = { t: 'row', va, c: [leading, { t: 'stack', c: children }] };
    auditScreen({ body: [row] }, 'sample', {
      catalog: { sharing: 'Live share' },
      add: (rule, where, message) => findings.push({ rule, where, message }),
    });
    return findings;
  }
  for (const va of ['center', undefined]) {
    const issues = check(va, tile, [toggle, detail]);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].rule, 'switch-icon-alignment');
    assert.equal(issues[0].where, 'sample.body[0]');
    assert.match(issues[0].message, /Live share/);
  }
  assert.equal(check('center', icon, [toggle, detail]).length, 1);
  assert.deepEqual(check('top', tile, [toggle, detail]), []);
  assert.deepEqual(check('center', tile, [toggle]), []);
  assert.deepEqual(check('center', tile, [toggle.label, detail]), []);
});
