import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nativeControlIssues } from './native-controls.mjs';
import { readNativeIgnores } from './native-ignores.mjs';
import { auditScreenUX } from './ux-audit.mjs';
import { auditScreen } from './design-audit.mjs';

const title = {t:'text', ahd:true, v:'Field journal'};
const logo = {t:'image', w:84, h:62, vec:'bird'};
const header = {t:'row', id:'banner', c:[{t:'stack', c:[title]},logo]};
const tile = {t:'row', a:'start', id:'start', nh:48, bg:'#eee', r:12, c:[{t:'text',v:'Start'}]};
const tabs = [{x:'journal'}, {x:'library'}];
const screen = {tabs,body:[{t:'stack', c:[header,tile]}]};
const rules = s => nativeControlIssues({tabs,...s}).map(i => i.rule);

test('masthead is a lint error, painted action a warning on root, page and sheet', () => {
  for (const s of [screen, {pg:[{...screen,id:'edit',back:'back'}]}, {sheet:{...screen,dismiss:'close'}}]) {
    const a = auditScreenUX(s);
    assert.deepEqual(a.errors.map(i=>i.rule), ['logo-header']);
    assert.deepEqual(a.warnings.map(i=>i.rule), ['native-button']);
    const findings = [];
    auditScreen(s,'test',{add:(rule,where,text,level)=>findings.push([rule,level])});
    assert.deepEqual(findings,[['logo-header','error'],['native-button','warning']]);
  }
});
test('stacked logo, named slot and a decorative mosaic are caught',()=>{
  for(const mark of [logo,{t:'slot',slot:'app-logo'},{t:'stack',ahl:true,c:[{t:'row',w:9,h:9,bg:'#555'}]}]){
    assert.deepEqual(rules({body:[mark,title,{t:'input'}]}),['logo-header']);
  }
});
test('native controls, useful media, boards, artwork after controls and widgets pass',()=>{
  const button={t:'button',a:'next',c:[tile]};
  for(const art of [{...logo,al:'Ink still to print'},{...logo,a:'choose'},{t:'image',i:'logout'}]){
    assert.deepEqual(rules({body:[{t:'row',c:[title,art]},button]}),[]);
  }
  assert.deepEqual(rules({body:[button,header,{t:'grid',c:[tile]},{t:'choice'},{t:'toggle'}]}),[]);
  assert.deepEqual(rules({...screen,widget:{}}),[]);
});
test('selector and checkmark are specific warnings, not one per option',()=>{
  const choices = {t:'row',c:['a','b'].map(x=>({...tile,x}))};
  const toggle = {t:'row',a:'enable',c:[title,{t:'text',v:'✓'}]};
  assert.deepEqual(rules({body:[choices,toggle]}),['native-choice','native-toggle']);
});
test('missing tab bar is advisory on a working root only', () => {
  const root = {body:[{t:'stack',id:'work',c:[{t:'tabs'}, {t:'button',a:'save'}]}]};
  const result = auditScreenUX(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings.map(w=>w.rule), ['native-tab-bar']);
  assert.deepEqual(rules({...root,tabs:[]}), ['native-tab-bar']);
  for (const extra of [{tabs}, {ba:'back'}, {pg:[{}]}, {sheet:{}}, {widget:{}}, {dialog:{}}, {body:[]}]) {
    assert.deepEqual(nativeControlIssues({...root,...extra}), []);
  }
  assert.deepEqual(nativeControlIssues(root, new Set(['native-tab-bar:work'])), []);
});
test('source comment is local to one rule, node and screen, and lint-vectors honors it',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'match-lint-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(file,data)=>{
    const p=path.join(dir,file);
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,typeof data==='string'?data:JSON.stringify(data));
  };
  write('match.config.json',{name:'test',screens:'apps'});
  write('Shared/i18n/catalog.json',{strings:{}});
  write('Tests/match-ui-vectors/test.json',{screen:'test',cases:[{name:'root',screen}]});
  const lint=()=>spawnSync(process.execPath,[fileURLToPath(new URL('./lint-vectors.mjs',import.meta.url))],
    {cwd:dir,env:{...process.env,MATCH_APP_ROOT:dir},encoding:'utf8'});
  const fail=lint();
  assert.equal(fail.status,1);
  assert.match(fail.stderr,/logo-header/);
  const read=id=>readNativeIgnores(path.join(dir,'apps'),id);
  write('apps/test/index.tsx','{/* match-ignore logo-header */}\n<Row id="banner"/>');
  assert.equal(read('test').size,0);
  write('apps/test/index.tsx','{/* match-ignore logo-header -- The badge identifies the selected team. */}\n<Row id="banner"/>');
  assert.equal(read('other').size,0);
  assert.equal(auditScreenUX(screen,{},read('test')).errors.length,0);
  assert.equal(auditScreenUX({body:[{...header,id:'other'},tile]}, {}, read('test')).errors.length,1);
  write('apps/test/root.tsx','{/* match-ignore native-tab-bar -- One continuous recording session. */}\n<Col id="work"/>');
  assert.ok(read('test').has('native-tab-bar:work'));
  const pass=lint();
  assert.equal(pass.status,0,pass.stderr);
  assert.match(pass.stderr,/native-button/);
});

test('a web-like first version is named rule by rule, and its native counterpart is silent', async () => {
  const { feelIssues } = await import('../jsx/native-feel.mjs');
  const word = v => ({ t: 'text', v });
  const tabs = [{ x: 'log', label: word('History') }, { x: 'me', label: word('Me') }];
  const found = (screen, opts) => feelIssues(screen, opts).map(i => i.rule).sort();
  const button = extra => ({ t: 'button', a: 'go', label: word('Save'), ...extra });
  assert.deepEqual(found({ tabs, tab: 'log', tt: word('History'), body: [{ t: 'input', label: word('Name'), ph: word('Name') }] }),
    ['label-repeats-placeholder', 'scheme-unset', 'title-repeats-tab']);
  const cart = clear => ({ scheme: 'system', body: [], sheet: { id: 'cart', body: [button({ s: 'glass-prominent' }), clear] } });
  assert.deepEqual(found(cart(button({ tone: 'red', fill: true }))), ['sheet-wide-destructive']);
  assert.deepEqual(found(cart(button({ tone: 'red', i: 'trash', label: undefined }))), []);
  const item = x => ({ t: 'button', i: 'cart', a: 'tab', x });
  assert.deepEqual(found({ scheme: 'system', body: [], foot: [{ t: 'row', c: [item('a'), item('b'), item('c')] }] }), ['handmade-tab-bar']);
  // the engine's own tones read in both modes; one value of the theme's for both is lost in light
  const late = { scheme: 'system', body: [{ t: 'stack', sf: 'elevated', c: [{ ...word('Waiting'), tone: 'amber' }] }] };
  const bright = { light: { amber: '#FFB800' }, dark: { amber: '#FFB800' } };
  for (const scheme of ['light', 'dark']) assert.deepEqual(found(late, { scheme }), []);
  assert.deepEqual(found(late, { scheme: 'light', theme: bright }), ['scheme-contrast']);
  assert.deepEqual(found(late, { scheme: 'dark', theme: bright }), []);
});
