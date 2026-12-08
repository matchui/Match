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
