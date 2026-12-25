import test from 'node:test';
import assert from 'node:assert/strict';
import { auditScreen, auditFooterKeyboards } from './design-audit.mjs';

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

test('keyboard checks measure the visible footer and report its fixture', async () => {
  const foot = [{ t: 'row', c: [{ t: 'input', id: 'search', kind: 'text' }] }];
  const screen = { v: 1, foot, footFloat: true, body: [{ t: 'input', id: 'body' }] };
  const cases = [
    { name: 'apps', screen },
    { name: 'covered', screen: { ...screen, sheet: { id: 'more' } } },
    { name: 'settings', screen: { ...screen, pg: [{ id: 'settings' }] } },
    { name: 'chat', screen: { ...screen, pg: [{ id: 'chat', foot, lay: 'fit' }] } },
  ];
  const message = 'keyboard-overlap: search ends at 827pt, keyboard starts at 524pt';
  const found = await auditFooterKeyboards(cases, async (items, options) => {
    assert.equal(options.keyboardAudit, true);
    assert.deepEqual(items.map(i => i.name), ['apps', 'chat']);
    assert.deepEqual(items[0].screen.body, []);
    assert.equal(items[0].screen.footFloat, true);
    assert.deepEqual(items[1].screen.pg[0].foot, foot);
    return { issues: [[message], []] };
  });
  assert.deepEqual(found, [{ name: 'apps', message }]);
});
