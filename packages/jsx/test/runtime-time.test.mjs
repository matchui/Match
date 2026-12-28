import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'node:module';

const require = createRequire('/Users/qqs/Documents/GitHub/onlyTrails/web/package.json');
const esbuild = require('esbuild');
const runtimeDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../runtime');

async function bundleApp(source, strings = {}) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-runtime-')), 'app.mjs');
  await esbuild.build({
    stdin: { contents: source, loader: 'tsx', sourcefile: 'app.tsx' },
    bundle: true,
    format: 'esm',
    target: ['es2019'],
    jsx: 'automatic',
    jsxImportSource: 'match-jsx',
    define: { __MATCH_STRINGS__: JSON.stringify(strings) },
    outfile,
    plugins: [{
      name: 'match-jsx-alias',
      setup(build) {
        build.onResolve({ filter: /^match-jsx$/ }, () => ({ path: path.join(runtimeDir, 'index.ts') }));
        build.onResolve({ filter: /^match-jsx\/components$/ }, () => ({ path: path.join(runtimeDir, 'components.ts') }));
        build.onResolve({ filter: /^match-jsx\/jsx-runtime$/ }, () => ({ path: path.join(runtimeDir, 'jsx-runtime.ts') }));
      },
    }],
  });
  return import(`file://${outfile}`);
}

function texts(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.t === 'text' && node.v !== undefined) out.push(String(node.v));
  for (const k of ['lead', 'peek', 'body', 'foot', 'c', 'back']) {
    const v = node[k];
    if (Array.isArray(v)) for (const x of v) texts(x, out);
    else if (v && typeof v === 'object') texts(v, out);
  }
  return out;
}

test('interval advances deterministic session clock', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, useInterval } from 'match-jsx';
    import { Screen, Text } from 'match-jsx/components';
    function App() {
      const [n, setN] = useState(0);
      useInterval(1000, () => setN((x) => x + 1));
      return <Screen><Text v={'count '+n} /></Screen>;
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  s.screenJson();
  assert.equal(s.advance(3500), true);
  assert.ok(texts(JSON.parse(s.screenJson())).includes('count 3'));
  assert.equal(s.nextTimerMs(), 500);
});

test('unmount drops timers and runs effect cleanup', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, useInterval, useEffect } from 'match-jsx';
    import { Screen, Text } from 'match-jsx/components';
    let cleaned = 0;
    globalThis.__cleaned = () => cleaned;
    function Live() {
      const [, setN] = useState(0);
      useInterval(1000, () => setN((x) => x + 1));
      useEffect(() => () => { cleaned++ }, []);
      return <Text v="live" />;
    }
    function App({ facts }) {
      return <Screen>{facts.off ? <Text v="off" /> : <Live />}</Screen>;
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  s.update('{}');
  s.screenJson();
  assert.ok(s.nextTimerMs() >= 0);
  s.update('{"off":true}');
  JSON.parse(s.screenJson());
  assert.equal(mod.__cleaned ? mod.__cleaned() : globalThis.__cleaned(), 1);
  assert.equal(s.nextTimerMs(), -1);
});

test('useEvent handlers receive session events', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, useEvent } from 'match-jsx';
    import { Screen, Text } from 'match-jsx/components';
    function App() {
      const [msg, setMsg] = useState('none');
      useEvent('ping', (p) => setMsg(p.value));
      return <Screen><Text v={'got '+msg} /></Screen>;
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  s.screenJson();
  assert.equal(s.event('{"type":"ping","value":"yes"}'), true);
  assert.ok(texts(JSON.parse(s.screenJson())).includes('got yes'));
});

test('memo skips unchanged subtrees, preserves tap handlers, and updates on local state', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, memo } from 'match-jsx';
    import { Screen, Stack, Text, Button } from 'match-jsx/components';
    let childRenders = 0;
    globalThis.__childRenders = () => childRenders;
    const HeavyCard = memo(function HeavyCard({ label }) {
      childRenders++;
      const [clicks, setClicks] = useState(0);
      return (
        <Stack>
          <Text v={label + ':' + clicks} />
          <Button id="inc" label="Inc" onTap={() => setClicks((c) => c + 1)} />
        </Stack>
      );
    });
    function App({ facts }) {
      return (
        <Screen>
          <Text v={'tick ' + (facts.tick ?? 0)} />
          <HeavyCard label="A" />
        </Screen>
      );
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  s.update('{"tick":1}');
  const obj1 = s.screenObject();
  assert.equal(globalThis.__childRenders(), 1);
  assert.ok(texts(obj1).includes('A:0'));

  // Parent re-renders with new facts, HeavyCard props unchanged -> must bail out & reuse exact JS object!
  s.update('{"tick":2}');
  const obj2 = s.screenObject();
  assert.equal(globalThis.__childRenders(), 1);
  assert.strictEqual(obj1.body[1], obj2.body[1]);
  assert.ok(texts(obj2).includes('tick 2'));

  // Tap handler inside the memoized subtree must still work after bailout!
  const btn = obj2.body[1].c[1];
  assert.equal(s.tap(btn.a, ''), true);
  const obj3 = s.screenObject();
  assert.equal(globalThis.__childRenders(), 2);
  assert.ok(texts(obj3).includes('A:1'));
});

test('packed words reach both forms of the screen, and memoized nodes stay the same objects', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, memo } from 'match-jsx';
    import { Screen, Text, Col, Button } from 'match-jsx/components';
    const Card = memo(function Card() { return <Col><Text k="shop.total" /><Button label="shop.pay" onTap={() => {}} /></Col>; });
    export default createMatchBundle({ id: 't', version: '1', render: ({ facts }) => <Screen title={{ k: 'shop.total' }}><Text v={String(facts.n)} /><Card /></Screen> });
  `, { 'shop.total': { en: 'Total', th: 'รวม' }, 'shop.pay': { en: 'Pay', th: 'จ่าย' } });
  const s = mod.default.createSession();
  const card = (n) => { s.update(JSON.stringify({ n })); const o = s.screenObject(); assert.deepEqual(JSON.parse(s.screenJson()), JSON.parse(JSON.stringify(o))); return o.body[1]; };
  const first = card(1);
  assert.deepEqual([first.c[0].d, first.c[1].label.d], ['Total', 'Pay']);
  assert.strictEqual(card(2), first);
  s.setConfig('locale', '"th"');
  assert.deepEqual([card(3).c[0].d, card(3).c[1].label.d], ['รวม', 'จ่าย']);
});

test('request answers come back through @reply and run inside the screen', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, useAction, request, hostCall } from 'match-jsx';
    import { Screen, Text } from 'match-jsx/components';
    function App() {
      const [state, setState] = useState('idle');
      useAction('go', () => {
        setState('asking');
        request('thing.ask', { q: '1' }).then(
          (v) => { setState('got ' + v); hostCall('sheet.close', { key: 'done' }); },
          (e) => setState('failed ' + e.message),
        );
      });
      return <Screen><Text v={state} /></Screen>;
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  s.screenJson();
  assert.equal(s.tap('go', ''), true);
  const [cmd] = JSON.parse(s.commandsJson());
  assert.equal(cmd.c, 'thing.ask');
  assert.ok(texts(JSON.parse(s.screenJson())).includes('asking'));
  assert.equal(s.event(JSON.stringify({ e: '@reply', id: cmd._rid, ok: true, data: 'yes' })), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(texts(JSON.parse(s.screenJson())).includes('got yes'));
  assert.deepEqual(JSON.parse(s.commandsJson()), [{ c: 'sheet.close', key: 'done' }]);

  assert.equal(s.tap('go', ''), true);
  const [again] = JSON.parse(s.commandsJson());
  s.event(JSON.stringify({ e: '@reply', id: again._rid, ok: false, error: 'nope' }));
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(texts(JSON.parse(s.screenJson())).includes('failed nope'));
});

test('page.open and web.open are plain host verbs, gated on canHost', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useAction, hostCall, canHost } from 'match-jsx';
    import { Screen, Text } from 'match-jsx/components';
    function App() {
      useAction('open', () => hostCall('page.open', { part: 'detail', kind: 'trail', id: 't1' }));
      useAction('web', () => hostCall('web.open', { url: 'https://onlytrails.app/help', title: 'Help' }));
      useAction('close', () => hostCall('page.close', { key: 'saved' }));
      return <Screen><Text v={canHost('page.open') ? 'can' : 'cannot'} /></Screen>;
    }
    export default createMatchBundle({ id: 't', version: '1', render: App });
  `);
  const s = mod.default.createSession();
  assert.ok(texts(JSON.parse(s.screenJson())).includes('cannot'));
  s.setConfig('host', JSON.stringify({ v: 1, caps: ['page.close', 'page.open', 'web.open'] }));
  assert.ok(texts(JSON.parse(s.screenJson())).includes('can'));
  s.tap('open', '');
  s.tap('web', '');
  s.tap('close', '');
  assert.deepEqual(JSON.parse(s.commandsJson()), [
    { c: 'page.open', part: 'detail', kind: 'trail', id: 't1' },
    { c: 'web.open', url: 'https://onlytrails.app/help', title: 'Help' },
    { c: 'page.close', key: 'saved' },
  ]);
});

test('large text reflows a live session and preserves actions and state', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState, useLargeText } from 'match-jsx';
    import { Screen, Grid, Row, Text, Num } from 'match-jsx/components';
    function App() {
      const [count, setCount] = useState(0);
      const large = useLargeText();
      return <Screen><Grid minItemW={120} largeText={{cols:[1]}}>
        <Row id="open" onTap={()=>setCount(n=>n+1)} gap={4} largeText={{fit:'wrap',gap:8}}>
          <Text v={(large ? 'wide ' : 'regular ')+count} marquee largeText={{maxLines:0}}/>
          <Num n={[0,123,0,0]} maxLines={1} largeText={{maxLines:0}}/>
        </Row>
      </Grid></Screen>;
    }
    export default createMatchBundle({id:'t',version:'1',render:App});
  `);
  const session = mod.default.createSession();
  for (const [category,large] of [['large',false],['xxLarge',false],['xxxLarge',true],['accessibility2',true],['accessibility5',true],['large',false]]) {
    assert.ok(session.setConfig('env',JSON.stringify({dynamicType:category})));
    const grid = JSON.parse(session.screenJson()).body[0];
    const row = grid.c[0];
    assert.deepEqual(grid.cols, large ? [1] : undefined);
    assert.equal(grid.miw, large ? undefined : 120);
    assert.equal(row.c[0].mq, large ? undefined : true);
    assert.equal(row.fit,large ? 'wrap' : undefined);
    assert.equal(row.gap,large ? 8 : 4);
    assert.equal(row.c[0].ml,large ? 0 : 1);
    assert.equal(row.c[1].ml,large ? 0 : 1);
    assert.ok(session.tap(row.a,''));
    assert.ok(!session.screenJson().includes('largeText'));
  }
  assert.ok(texts(JSON.parse(session.screenJson())).includes('regular 6'));
});

test('large rows, metrics and tabs reflow and restore without losing actions', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle, useState } from 'match-jsx';
    import { Screen, Row, SplitMetrics, Tabs, Text } from 'match-jsx/components';
    function App() {
      const [count, setCount] = useState(0);
      return <Screen>
        <Row id="open" onTap={() => setCount(n => n+1)} valign="center" largeText={{fit:'column'}}>
          <Text v={'count ' + count}/><Text v="Open"/>
        </Row>
        <SplitMetrics><Text v="Distance"/><Text v="Duration"/></SplitMetrics>
        <Tabs style="segmented" largeText={{style:'pills', fit:'wrap'}} action="select"
          items={[{x:'past',label:{v:'Past'},on:true}]}/>
      </Screen>;
    }
    export default createMatchBundle({id:'t',version:'1',render:App});
  `);
  const session = mod.default.createSession();
  for (const dynamicType of ['large', 'accessibility2', 'large']) {
    session.setConfig('env', JSON.stringify({ dynamicType }));
    const [row, box, tabs] = JSON.parse(session.screenJson()).body;
    const metrics = box.c[0];
    const stacked = dynamicType === 'accessibility2';
    assert.equal(row.t, stacked ? 'stack' : 'row');
    assert.equal(row.va, stacked ? undefined : 'center');
    assert.equal(row.fit, undefined);
    assert.equal(metrics.t, row.t);
    assert.equal(tabs.fit, stacked ? 'wrap' : undefined);
    assert.equal(tabs.c[0].s, stacked ? 'chip' : 'plain');
    assert.equal(tabs.c[0].x, 'past');
    const divider = metrics.c[1];
    assert.deepEqual([divider.w, divider.h], stacked ? [undefined, 1] : [1, 24]);
    assert.ok(session.tap(row.a, ''));
  }
  assert.ok(texts(JSON.parse(session.screenJson())).includes('count 3'));
});

test('derived values and callbacks are rebuilt after restore without serializing memo payloads', async () => {
  const mod = await bundleApp(`
    import {createMatchBundle, useMemo, useCallback, useState} from 'match-jsx';
    import {Screen, Text, Button} from 'match-jsx/components';
    export default createMatchBundle({id:'memo', version:'1', render(){
      const data = useMemo(() => new Map([['payload', 'x'.repeat(1000000)]]), []);
      const size = useMemo(() => data.get('payload'), [data]);
      const [n, set] = useState(0);
      const inc = useCallback(() => set(x => x+1), []);
      return <Screen><Text v={size.length+' / '+n}/><Button id="inc" onTap={inc}/></Screen>
    }});
  `);
  const s = mod.default.createSession();
  assert.ok(s.tap('@inc'));
  const saved = s.stateJson();
  assert.ok(saved.length < 200, 'saved '+saved.length+' characters');
  for (const snapshot of [saved, JSON.stringify({v:'1',scopes:{'':[
    {i:0,v:{deps:[],value:{}}},{i:2,v:1},{i:3,v:{deps:[]}}
  ]}})]) {
    const fresh = mod.default.createSession();
    assert.ok(fresh.restore(snapshot));
    assert.ok(fresh.tap('@inc'));
    assert.deepEqual(texts(fresh.screenObject()), ['1000000 / 2']);
  }
});

test('an embedded widget render returns command ownership to the outer session', async () => {
  const mod = await bundleApp(`
    import {createMatchBundle,defineMatchWidget,emitCommand,useEffect} from 'match-jsx';
    import {Screen,Widget,Text} from 'match-jsx/components';
    const widget = defineMatchWidget({id:'nested',version:'1',render:()=> <Widget><Text>Widget</Text></Widget>});
    export default createMatchBundle({id:'host', version:'1',render(){
      useEffect(()=>{widget.renderWidget('small','{}');emitCommand('widget.saved')},[]);
      return <Screen><Text>Host</Text></Screen>
    }});
  `);
  const host = mod.default.createSession();
  host.screenJson();
  assert.deepEqual(JSON.parse(host.commandsJson()), [{c:'widget.saved'}]);
});

test('recolorVector preserves the imported art and isolates simultaneous palette variants', async () => {
  const { recolorVector } = await bundleApp("export {recolorVector} from 'match-jsx'");
  const v = {id:'test',vb:[0,0,1,1],p:[{f:'#FFEEDD',s:'#113344'},{f:0,s:'c'}],g:[{st:[[0,'#ffeedd']]}]};
  const a = recolorVector(v,{'#ffeedd':'#113344','#113344':'#ffeedd'});
  const b = recolorVector(v,{'#113344':'#FFEEDD','#FFEEDD':'#113344'});
  assert.equal(a.id,b.id);
  assert.notEqual(a.id,v.id);
  assert.equal(a.p[0].f,'#113344');
  assert.equal(a.p[0].s,'#ffeedd');
  assert.equal(a.p[1],v.p[1]);
  assert.equal(a.g[0].st[0][1],'#113344');
  assert.equal(v.g[0].st[0][1],'#ffeedd');
  assert.equal(recolorVector(v,{}),v);
  assert.throws(()=>recolorVector(v,{'#FFFFFF':'bad'}));
});

test('static artwork shares its wire table until identities change, mutable vectors stay fresh', async () => {
  const {default:app} = await bundleApp(`
    import {createMatchBundle,staticVector,useState} from 'match-jsx'
    import {Screen,Image,Button} from 'match-jsx/components'
    const vector = (color:string)=>({id:"ink",vb:[0,0,10,10],p:[{d:"M0 0L1 1",f:color}]})
    const a=staticVector(vector('#ABCDEF')),b=staticVector(vector('#223344')),c=vector('#112233')
    export default createMatchBundle({id:'art',version:'1',render(){
      const [n,set]=useState(0)
      if(n===4)c.p[0].f='#778899'
      return <Screen><Button id="advance" onTap={()=>set(n+1)}/><Image svg={n<2?a:n===2?b:c} size={10}/></Screen>
    }})`)
  const s=app.createSession()
  const next=()=>{s.tap('@advance');return s.screenObject().vecs}
  const first=s.screenObject().vecs
  assert.equal(next(),first)
  assert.ok(Object.isFrozen(first.ink.p[0]))
  const replacement=next()
  assert.notEqual(first,replacement)
  assert.equal(replacement.ink.p[0].f,'#223344')
  const mutable=next()
  const last=next()
  assert.notEqual(last,mutable)
  assert.equal(last.ink.p[0].f,'#778899')
})

test('RGB palettes apply to compiled RGBA gradient stops and respect explicit overrides', async () => {
  const { recolorVector } = await bundleApp("export {recolorVector} from 'match-jsx'");
  const v = {id:'sky',vb:[0,0,1,1],p:[{f:0}],g:[{st:[[0,'#77859FFF'],[0.5,'#77859F70'],[1,'#77859F90']]}]};
  const x = recolorVector(v,{'#77859f':'#13152f','#77859f90':'#01020304'});
  assert.equal(x.g[0].st.map(stop=>stop[1]).join(','),'#13152fff,#13152f70,#01020304');
});

test('session clock reads idle time at tap without forcing a redraw', async () => {
  const mod = await bundleApp(`
    import {createMatchBundle, useSessionClock, useState} from 'match-jsx';
    import {Screen, Text, Button} from 'match-jsx/components';
    export default createMatchBundle({id:'timer',version:'1',render(){
      const now=useSessionClock();
      const [seen,set]=useState(-1);
      return <Screen><Button id="read" onTap={()=>set(now())}/><Text v={'at '+seen}/></Screen>
    }});
  `);
  const a=mod.default.createSession(), b=mod.default.createSession();
  a.screenObject(); b.screenObject();
  assert.equal(a.advance(9000),false);
  b.advance(4500);
  a.tap('@read'); b.tap('@read');
  assert.ok(texts(a.screenObject()).includes('at 9000'));
  assert.ok(texts(b.screenObject()).includes('at 4500'));
});

test('empty conditional children reserve no text row or stack gap', async () => {
  const mod = await bundleApp(`
    import { createMatchBundle } from 'match-jsx';
    import { Screen, Stack, Text } from 'match-jsx/components';
    const notice = '';
    export default createMatchBundle({ id: 'empty', version: '1', render: () =>
      <Screen><Stack gap={17}>{notice && <Text>Notice</Text>}{0}{' '}<Text v="" /></Stack></Screen> });
  `);
  const stack = JSON.parse(mod.default.createSession().screenJson()).body[0];
  assert.deepEqual(stack.c.map(n => n.v), ['0', ' ', '']);
});

test('a DatePicker given a plain date answers with the day that was picked, east of London too', async () => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Bangkok';
  try {
    const mod = await bundleApp(`
      import { createMatchBundle, useState } from 'match-jsx';
      import { DatePicker, Screen, Text } from 'match-jsx/components';
      function App() {
        const [day, setDay] = useState('2026-06-21');
        return <Screen><DatePicker value={day} onChange={setDay} /><Text v={day} /></Screen>;
      }
      export default createMatchBundle({ id: 't', version: '1', render: () => <App /> });`);
    const session = mod.default.createSession();
    const [picker] = JSON.parse(session.screenJson()).body;
    assert.equal(picker.v, '2026-06-21T05:00:00Z');
    session.tap(picker.a, '2026-06-30T17:30:00Z'); // half past midnight on 1 July there
    assert.deepEqual(texts(JSON.parse(session.screenJson())), ['2026-07-01']);
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
