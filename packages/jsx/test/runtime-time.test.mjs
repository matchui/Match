import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'node:module';

const require = createRequire('/Users/qqs/Documents/GitHub/onlyTrails/web/package.json');
const esbuild = require('esbuild');
const runtimeDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../runtime');

async function bundleApp(source) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-runtime-')), 'app.mjs');
  await esbuild.build({
    stdin: { contents: source, loader: 'tsx', sourcefile: 'app.tsx' },
    bundle: true,
    format: 'esm',
    target: ['es2019'],
    jsx: 'automatic',
    jsxImportSource: 'match-jsx',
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
