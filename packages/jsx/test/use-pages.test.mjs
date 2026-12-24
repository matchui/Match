import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const runtime = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../runtime');
let esbuild = null;
for (const from of [import.meta.url, path.join(process.cwd(), 'x.js')]) try { esbuild ??= createRequire(from)('esbuild'); } catch {}

const SCREEN = `
import { createMatchBundle, lit, usePages } from 'match-jsx';
import { Button, Page, Screen, Text } from 'match-jsx/components';
export default createMatchBundle({ id: 't', version: '1', render() {
  const nav = usePages<{ settings: void; trail: { id: string } }>();
  return (
    <Screen title={lit('Trails')} pages={nav.pages({
      settings: (at) => <Page {...at} title={lit('Settings')}><Button id="home" label={lit('Home')} onTap={() => nav.popTo()} /></Page>,
      trail: (at, { id }) => <Page {...at} title={lit(id)}><Button id="next" label={lit('Next')} onTap={() => nav.push('trail', { id: id + '+' })} /></Page>,
    })}>
      <Button id="open" label={lit('Open')} onTap={() => nav.push('trail', { id: 'a' })} />
      <Text v={nav.top ?? 'none'} />
    </Screen>
  );
} });`;

test('usePages: opens, stacks the same page twice, and goes back to where the page was opened', { skip: !esbuild && 'needs esbuild' }, async () => {
  const out = await esbuild.build({
    stdin: { contents: SCREEN, loader: 'tsx', resolveDir: runtime }, bundle: true, write: false, format: 'iife', globalName: 'made',
    jsx: 'automatic', jsxImportSource: 'match-jsx',
    plugins: [{ name: 'match', setup(b) { b.onResolve({ filter: /^match-jsx/ }, (a) => ({ path: path.join(runtime, (a.path.split('/')[1] ?? 'index') + '.ts') })); } }],
  });
  const bundle = new Function(out.outputFiles[0].text + ';return made.default')();
  const s = bundle.createSession();
  s.update('{}');
  const pages = () => (JSON.parse(s.screenJson('')).pg ?? []);
  const tap = (id) => { const find = (v) => Array.isArray(v) ? v.map(find).find(Boolean) : v && typeof v === 'object' ? (v.id === id && v.a) || Object.values(v).map(find).find(Boolean) : null; const a = find(JSON.parse(s.screenJson(''))); assert.ok(a, id); s.tap(a, ''); };
  assert.deepEqual(pages(), []);
  tap('open');
  assert.deepEqual(pages().map((p) => p.id), ['trail']);
  s.tap(pages()[0].body[0].a, '');
  assert.deepEqual(pages().map((p) => p.id), ['trail', 'trail.1']);
  // a swipe that popped both: the lower page's own way back takes the upper with it
  s.tap(pages()[0].back, 'trail');
  assert.deepEqual(pages(), []);
});
