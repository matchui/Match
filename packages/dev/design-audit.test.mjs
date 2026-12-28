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
    auditScreen({ body: [row], ba: 'back' }, 'sample', {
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

test('keyboard checks measure the visible page and report its fixture', async () => {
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
    assert.deepEqual(items[0].screen.body, screen.body);
    assert.equal(items[0].screen.footFloat, true);
    assert.deepEqual(items[1].screen.pg[0].foot, foot);
    return { issues: [[message], []] };
  });
  assert.deepEqual(found, [{ name: 'apps', message }]);
});

test('keyboard audit includes nested body fields and visible sheets only', async () => {
  const body = [{ t: 'stack', c: [{ t: 'input', kind: 'multiline' }] }];
  const cases = [{ name: 'form', screen: { body } },
    { name: 'sheet', screen: { sheet: { body } } },
    { name: 'pushed', screen: { pg: [{ body }] } },
    { name: 'covered', screen: { body, dialog: {} } },
    { name: 'disabled', screen: { body: [{ t: 'input', off: true }] } }];
  await auditFooterKeyboards(cases, async items => {
    assert.deepEqual(items.map(i => i.name), ['form', 'sheet', 'pushed']);
    return { issues: items.map(() => []) };
  });
});

test('typing scrolls long screens and sheets but flags unreachable fixed fields', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async () => {
  const { renderIOS } = await import('./ios-catalyst/runner.mjs');
  const body = [{ t: 'stack', c: Array.from({ length: 15 }, (_, i) =>
    ({ t: 'input', id: 'field' + i, a: '@edit' + i, kind: i === 14 ? 'multiline' : 'text', live: true, v: '' })) }];
  const base = { v: 1, peek: [], body: [], foot: [] };
  const found = await auditFooterKeyboards([
    { name: 'body', screen: { ...base, body } },
    { name: 'sheet', screen: { ...base, sheet: { id: 'editor', body, foot: [], dismiss: '@close' } } },
    { name: 'sheet with a foot', screen: { ...base, sheet: { id: 'editor', body, foot: [{ t: 'input', id: 'note', a: '@note', kind: 'text', live: true, v: '' }, { t: 'button', id: 'save', a: '@save', s: 'primary', label: { t: 'text', v: 'Save' } }], dismiss: '@close' } } },
    { name: 'obstructed', screen: { ...base, foot: body } },
  ], renderIOS);
  assert.deepEqual([...new Set(found.map(issue => issue.name))], ['obstructed']);
  for (const height of [320, 390]) {
    assert.ok(found.some(issue => issue.message.includes('keyboard-overlap: field0') &&
      issue.message.includes(height + 'pt keyboard')));
  }
});

test('search cancel is a sibling of the capsule, while clear can be inline', () => {
  const input = { t: 'stack', c: [{ t: 'input', kind: 'search' }] };
  const cancel = { t: 'button', i: 'xmark', al: 'Cancel search' };
  const capsule = (...c) => ({ t: 'row', sf: 'glass', c: [input, ...c] });
  function check(node) {
    const rules = [];
    auditScreen({ body: [node] }, 'search', { add: rule => rules.push(rule) });
    return rules.filter(rule => rule === 'search-cancel-placement');
  }
  assert.deepEqual(check(capsule(cancel)), ['search-cancel-placement']);
  assert.deepEqual(check({ t: 'row', c: [capsule(), cancel] }), []);
  assert.deepEqual(check(capsule({ ...cancel, al: 'Clear text' })), []);
});

test('a floating detail title can sit between two glass buttons without another glass layer', () => {
  const button = { t: 'button', s: 'glass', a: '@tap', w: 44, h: 44 };
  const title = { t: 'row', fill: false, sf: 'glass', c: [{ t: 'text', ahd: true, v: 'Item 048' }] };
  const header = { t: 'row', c: [button, title, button] };
  function check(node) {
    const rules = [];
    auditScreen({ body: [node] }, 'detail', { add: rule => rules.push(rule) });
    return rules.filter(rule => rule.includes('glass'));
  }
  assert.deepEqual(check(header), []);
  assert.deepEqual(check({ ...header, sf: 'glass' }), ['layered-glass-header']);
  assert.deepEqual(check(title), ['glass-untouchable']);
});

test('overlap audit catches a covered play pill but permits media and nested controls', async () => {
  const { layoutOverlaps } = await import('./web/layout-overlap.js');
  const photo = {kind: 'image', parent: -1, x: 0, y: 0, w: 420, h: 224};
  const play = {kind: 'row', surface: 'glass-dark', parent: -1, id: 'play', x: 145, y: 169, w: 131, h: 41};
  const time = {kind: 'text', parent: 1, x: 170, y: 182, w: 85, h: 16};
  const thumb = {kind: 'stack', parent: -1, bg: '#fff', id: 'thumbnail', x: 166, y: 182, w: 88, h: 88};
  const frames = [photo, play, time, thumb, {...photo, parent: 3, x: 171, y: 187, w: 78, h: 78}];
  assert.deepEqual(layoutOverlaps(frames).map(h => h.message), ['layout-overlap: #thumbnail covers #play by 88×28pt']);
  assert.deepEqual(layoutOverlaps([photo, {...play, x: 14, y: 16}, {...time, x: 36, y: 28}, ...frames.slice(3)]), []);
});

test('a fixed footer may overlap scrolling content only if the control can scroll clear', async () => {
  const { layoutOverlaps } = await import('./web/layout-overlap.js');
  const label = {kind: 'text', parent: -1, x: 0, y: 790, w: 41, h: 17, scrollRemaining: 25};
  const footer = {kind: 'button', parent: -1, x: 0, y: 782, w: 358, h: 54, scrollRemaining: 0};
  assert.equal(layoutOverlaps([label, footer]).length, 0);
  assert.equal(layoutOverlaps([{...label, scrollRemaining: 24}, footer]).length, 1);
  assert.equal(layoutOverlaps([label, {...footer, scrollRemaining: 25}]).length, 1);
  assert.equal(layoutOverlaps([label, {...footer, x: 41}]).length, 0);
});

test('native overlap audit uses the top sheet and measures actual UIKit frames', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async () => {
  const { auditLayoutOverlaps } = await import('./design-audit.mjs');
  const { renderIOS } = await import('./ios-catalyst/runner.mjs');
  const overlapping = [{t:'stack', gap:-20, c:[
    {t:'button', id:'play', a:'@play', label:{t:'text',v:'Play'}, w:130,h:44},
    {t:'stack', id:'thumbnail', w:88,h:88,bg:'#FFFFFF'},
  ]}];
  const base = {v:1, peek:[], foot:[], body:overlapping};
  const sheet = body => ({...base,sheet:{id:'item',body,foot:[],dismiss:'close'}});
  const issues = await auditLayoutOverlaps([
    {name:'blocked',screen:sheet(overlapping)},
    {name:'clear',screen:sheet([{...overlapping[0],gap:8}])},
    {name:'low',screen:sheet([{t:'row',va:'bottom',c:[{t:'button',id:'tall',a:'@tall',label:{t:'text',v:'Go'},w:80,h:46},{t:'button',id:'send',a:'@send',label:{t:'text',v:'Go'},w:80,h:40}]}])},
    {name:'level',screen:sheet([{t:'row',c:[{t:'button',id:'tall',a:'@tall',label:{t:'text',v:'Go'},w:80,h:46},{t:'button',id:'send',a:'@send',label:{t:'text',v:'Go'},w:80,h:40}]}])},
    {name:'composer',screen:sheet([{t:'row',va:'bottom',c:[{t:'input',id:'words',kind:'multiline',flex:1,v:''},{t:'button',id:'send',a:'@send',label:{t:'text',v:'Send'},w:80,h:40}]}])},
  ],renderIOS,420);
  assert.deepEqual(issues.map(x => x.name), ['blocked','low']);
  assert.match(issues[1].message, /#send sits 3.0pt below/);
  assert.match(issues[0].message, /#thumbnail covers #play .*420pt/);
});
