import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import * as math from './web/gesture-math.js'

const vectors = JSON.parse(fs.readFileSync(new URL('./gesture.vectors.json', import.meta.url), 'utf8'))

test('gesture maths agrees with every shared vector (the phones run the same file)', () => {
  assert.ok(vectors.length > 60)
  const seen = new Set()
  for (const [fn, args, want] of vectors) {
    seen.add(fn)
    const got = fn === 'settle' ? math.settle(math.readSpec(args[0]), ...args.slice(1)) : math[fn](...args)
    const at = `${fn}(${JSON.stringify(args)})`
    if (typeof want === 'number') assert.ok(Math.abs(got - want) < 1e-5, `${at} = ${got}, not ${want}`)
    else assert.deepEqual(got, want, at)
  }
  for (const fn of ['decide', 'rubber', 'unrubber', 'follow', 'unfollow', 'settle', 'due', 'spring', 'launch', 'stateArg', 'endArg']) assert.ok(seen.has(fn), fn)
})

test('a spring from any release never passes its target', () => {
  for (const v of [-5000, 0, 300, 5000]) for (const left of [-200, -3, 40, 900]) {
    const v0 = math.launch(v, left)
    for (let t = 0; t < 1.2; t += 1 / 120) assert.ok(math.spring(-left, v0, t) * -left > -1e-6, `${v} ${left} ${t}`)
  }
})

const runtime = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../jsx/runtime')
let esbuild = null
for (const from of [import.meta.url, path.join(process.cwd(), 'x.js')]) try { esbuild ??= createRequire(from)('esbuild') } catch {}

const SCREEN = `
import { createMatchBundle, lit, useState } from 'match-jsx';
import { Screen, Stack, Text } from 'match-jsx/components';
export default createMatchBundle({ id: 't', version: '1', render() {
  const [log, setLog] = useState<string[]>([]);
  const [at, setAt] = useState<any>(undefined);
  const say = (s: string) => setLog((l: string[]) => [...l, s]);
  return (
    <Screen title={lit('G')}>
      <Stack id="card" gesture={{
        drag: 'x', bounds: { left: 80, right: 0 }, snap: [-80, 0], every: 10, at,
        onBegin: () => say('begin'),
        onChange: (g) => say('change ' + g.x),
        onEnd: (g) => { say('end ' + [g.x, g.scale, g.rotation, g.vx, g.snap, g.to.x].join(' ')); setAt(g.to); },
      }}><Text v={lit('card')} /></Stack>
      <Stack id="photo" gesture={{ drag: 'both', pinch: { max: 3 }, rotate: true, rubber: false, end: 'stay', snap: [[1, 2]] }}><Text v={lit('photo')} /></Stack>
      <Stack id="none" gesture={{ onEnd: () => {} }}><Text v={lit('none')} /></Stack>
      <Text id="log" v={lit(log.join('|'))} />
    </Screen>
  );
} });`

test('the gesture prop: compact wire, one action, typed events, and the new resting place', { skip: !esbuild && 'needs esbuild' }, async () => {
  const out = await esbuild.build({
    stdin: { contents: SCREEN, loader: 'tsx', resolveDir: runtime }, bundle: true, write: false, format: 'iife', globalName: 'made',
    jsx: 'automatic', jsxImportSource: 'match-jsx',
    plugins: [{ name: 'match', setup(b) { b.onResolve({ filter: /^match-jsx/ }, (a) => ({ path: path.join(runtime, (a.path.split('/')[1] ?? 'index') + '.ts') })) } }],
  })
  const s = new Function(out.outputFiles[0].text + ';return made.default')().createSession()
  s.update('{}')
  const node = (id) => { const find = (v) => Array.isArray(v) ? v.map(find).find(Boolean) : v && typeof v === 'object' ? (v.id === id ? v : Object.values(v).map(find).find(Boolean)) : null; return find(JSON.parse(s.screenJson(''))) }
  const gs = node('card').gs
  assert.deepEqual(gs, { d: 'x', b: [80, -1, 0, -1], sn: [-80, 0, 0, 0], ms: 50, on: 'bce', a: gs.a })
  assert.deepEqual(node('photo').gs, { d: 'xy', nr: true, sn: [1, 2], e: 'stay', p: [0.5, 3], r: true })
  assert.equal(node('none').gs, undefined)
  s.tap(gs.a, 'b')
  s.tap(gs.a, 'c:-31,0,1000,0')
  s.tap(gs.a, 'e:-60,0,1500,-125,-320,0,0,-80,0,1000,0')
  s.tap(gs.a, 'e:-60,x')
  assert.match(JSON.stringify(node('log')), /begin\|change -31\|end -60 1\.5 -12\.5 -320 0 -80"/)
  assert.deepEqual(node('card').gs.at, [-80, 0, 1, 0])
  assert.equal(node('card').gs.a, gs.a)
})
