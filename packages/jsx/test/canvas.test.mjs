// `<Canvas>`: what the JSX writes, and what each program draws. canvas.vectors.json is the contract the
// phones' parsers run too (packages/ios/Tests/MUCanvasTests.swift, packages/android/…/MatchCanvasTest.kt).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CANVAS_LIMITS, canvasEase, layoutCanvas, lerpCanvas, parseCanvas, pickCanvasColor } from '../../dev/web/canvas.js';
import { auditScreenUX } from '../../dev/ux-audit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, '../runtime');
const vectorsFile = path.join(here, 'canvas.vectors.json');
const vectors = JSON.parse(fs.readFileSync(vectorsFile, 'utf8'));

/** One painted step as [kind + words, path commands, numbers]: what all three languages compare. */
export function flat(it) {
  const paint = (p) => (p.c !== undefined ? [p.c, []] : [`g${p.g}`, p.p]);
  const [word, geo] = it.paint ? paint(it.paint) : ['', []];
  switch (it.k) {
    case 'fill': return [`fill ${word}${it.eo ? ' eo' : ''}`, it.d.c, [...it.d.n, it.o, ...geo]];
    case 'stroke': return [`stroke ${word} ${it.cap || '-'}${it.join || '-'}`, it.d.c, [...it.d.n, it.w, it.ml, it.o, ...it.dash, ...geo]];
    case 'clip': return [`clip${it.eo ? ' eo' : ''}`, it.d.c, it.d.n];
    case 'at': return [`at ${it.i}`, '', [it.x, it.y, it.ax, it.ay]];
    default: return ['pop', '', []];
  }
}
const run = (c) => {
  const prog = parseCanvas(c.cv);
  const from = c.from === undefined ? null : parseCanvas(c.from);
  return layoutCanvas(c.t === undefined ? prog : lerpCanvas(from, prog, c.t), c.w, c.h).map(flat);
};

/** Vectors that repeat a step instead of spelling 2000 of them out. */
const expand = (c) => (c.repeat ? c.cv + c.repeat[0].repeat(c.repeat[1]) + (c.end ?? '') : c.cv);

if (process.env.UPDATE_CANVAS_VECTORS) {
  for (const c of vectors.draw) c.out = run(c).map(([k, d, n]) => [k, d, n.map((v) => +v.toFixed(4) + 0)]);
  const list = (a) => `[\n${a.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]`;
  fs.writeFileSync(vectorsFile, `{\n${Object.entries(vectors).map(([k, v]) => `  ${JSON.stringify(k)}: ${list(v)}`).join(',\n')}\n}\n`);
}

test('vectors: accepted and refused programs', () => {
  for (const c of vectors.parse) assert.equal(parseCanvas(expand(c)) !== null, c.ok, c.name);
});

test('vectors: colours', () => {
  for (const c of vectors.color) assert.deepEqual(pickCanvasColor(c.token, c.dark), [c.color, c.alpha], c.token);
});

test('vectors: drawings', () => {
  for (const c of vectors.draw) {
    const out = run(c);
    assert.deepEqual(out.map((o) => o.slice(0, 2)), c.out.map((o) => o.slice(0, 2)), c.name);
    out.forEach(([, , n], i) => {
      assert.equal(n.length, c.out[i][2].length, c.name);
      n.forEach((v, j) => assert.ok(Math.abs(v - c.out[i][2][j]) < 1e-3, `${c.name}: step ${i} number ${j} is ${v}, want ${c.out[i][2][j]}`));
    });
  }
});

// Checked against geometry rather than against ourselves.
test('circles are round in both fits, and a stretched box keeps round corners', () => {
  const ends = (d) => { const p = []; let i = 0; for (const c of d.c) { const n = { M: 2, L: 2, C: 6, Z: 0 }[c]; if (n) p.push(d.n.slice(i + n - 2, i + n)); i += n; } return p; };
  for (const [head, r, cx, cy] of [['1|v0 0 100 100|fs', 10, 150, 25], ['1|v0 0 100 100', 5, 150, 25]]) {
    const [it] = layoutCanvas(parseCanvas(`${head};c|b50 50 10|fred`), 300, 50);
    for (const [x, y] of ends(it.d)) assert.ok(Math.abs(Math.hypot(x - cx, y - cy) - r) < 1e-9);
  }
  const [box] = layoutCanvas(parseCanvas('1|v0 0 100 100|fs;r|b0 0 100 100|q8|fred'), 300, 50);
  assert.deepEqual(ends(box.d).slice(0, 2).map((p) => p.map(Math.round)), [[0, 8], [8, 0]]);
});

test('a trim keeps that share of the length', () => {
  const len = (d) => { let l = 0; let i = 0; let p; for (const c of d.c) { const q = [d.n[i], d.n[i + 1]]; if (c === 'L') l += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; i += 2; } return l; };
  const [half] = layoutCanvas(parseCanvas('1|v0 0 100 100;c|b50 50 40|sred|t0 0.5'), 100, 100);
  assert.ok(Math.abs(len(half.d) - Math.PI * 40) < 0.2);
  assert.ok(Math.abs(half.d.n.at(-2) - 50) < 0.01 && Math.abs(half.d.n.at(-1) - 90) < 0.01, 'half way round is 6 o’clock');
});

test('a tiny dash on a long line is drawn solid, not a million times', () => {
  const [a, b] = layoutCanvas(parseCanvas('1|v0 0 100 100;p|dM0 0L10000000 0|sred|k0.0001;p|dM0 0L100 0|sred|k4 3'), 100, 100);
  assert.deepEqual(a.dash, []);
  assert.deepEqual(b.dash, [4, 3]);
});

test('the largest drawing allowed lays out in well under a second', () => {
  const step = `;p|dM0 0${'C1 2 3 4 5 6'.repeat(3)}|sred|k1 1|t0 0.9`;
  const prog = parseCanvas(`1|v0 0 100 100${step.repeat(1600)}`);
  assert.ok(prog);
  const at = performance.now();
  layoutCanvas(lerpCanvas(prog, prog, 0.5), 300, 300);
  assert.ok(performance.now() - at < 1000);
  assert.equal(parseCanvas(`1|v0 0 1 1${';c|b0 0 1'.repeat(CANVAS_LIMITS.ops + 1)}`), null);
});

test('the easing starts and ends still', () => {
  assert.deepEqual([0, 0.5, 1].map(canvasEase), [0, 0.5, 1]);
  assert.ok(canvasEase(0.1) < 0.01 && canvasEase(0.9) > 0.99);
});

let esbuild;
try { esbuild = createRequire(path.join(process.env.MATCH_ESBUILD ?? here, 'package.json'))('esbuild'); } catch { /* below */ }

async function canvasOf(jsx, extra = '') {
  const out = await esbuild.build({
    stdin: { contents: `import { createMatchBundle } from 'match-jsx';\nimport { Canvas, Screen, Text } from 'match-jsx/components';\n${extra}\nexport default createMatchBundle({ id: 't', version: '1', render: () => <Screen>${jsx}</Screen> });`, loader: 'tsx', resolveDir: here },
    bundle: true, write: false, format: 'iife', globalName: '__e', target: ['es2019'], jsx: 'automatic', jsxImportSource: 'match-jsx',
    define: { __MATCH_STRINGS__: '{}' },
    plugins: [{ name: 'match-jsx', setup(b) {
      const files = { '': 'index.ts', '/components': 'components.ts', '/jsx-runtime': 'jsx-runtime.ts' };
      b.onResolve({ filter: /^match-jsx/ }, (a) => ({ path: path.join(runtime, files[a.path.slice('match-jsx'.length)]) }));
    } }],
  });
  const bundle = new Function(`${out.outputFiles[0].text}; return __e.default;`)();
  const screen = JSON.parse(bundle.createSession().screenJson());
  return { screen, node: screen.body[0] };
}

test('the JSX: shapes, components, gradients, placed nodes', { skip: esbuild ? false : 'needs esbuild (MATCH_ESBUILD)' }, async () => {
  const { node } = await canvasOf(
    `<Canvas viewBox={[100, 50]} fit="stretch" h={120} animate a11yLabel="Two dots">
      <Dots at={[10, 20]} />
      <Canvas.Path id="line" points={[[0, 0], [1 / 3, 5]]} stroke={{ light: '#000000', dark: '#FFFFFF' }} strokeWidth={2} dash={[4, 3]} cap="round" trim={[0, 0.5]} />
      <Canvas.Group x={5} rotate={90} clip={[0, 0, 10, 10]}><Canvas.Rect w={10} h={5} radius={2} fill={{ linear: [0, 0, 0, 5], stops: [[0, 'green@0.4'], [1, 'green@0']] }} /></Canvas.Group>
      <Canvas.Path points={[[0, 0], [NaN, 5]]} />
      <Canvas.At x={100} y={0} anchor="top-end" dy={2}><Text v="410 m" style="caption" /></Canvas.At>
      {false}
    </Canvas>`,
    `const Dots = ({ at }: { at: number[] }) => <>{at.map((x) => <Canvas.Circle key={x} cx={x} cy={5} r={2} />)}</>;`);
  assert.equal(node.t, 'canvas');
  assert.equal(node.h, 120);
  assert.equal(node.al, 'Two dots');
  assert.deepEqual(node.cv.split(';'), [
    '1|v0 0 100 50|fs|m350',
    'gl|b0 0 0 5|o0 1|cgreen@0.4 green@0',
    'c|b10 5 2|fink', 'c|b20 5 2|fink',
    'p|iline|dM0 0L0.3333 5|s#000000/#FFFFFF|w2|k4 3|cr|t0 0.5',
    '(|x5 0 90 1 1 0 0|r0 0 10 10', 'r|b0 0 10 5|q2|f~0', ')',
    '@|b100 0 1 0 0 2',
  ]);
  assert.equal(node.c.length, 1);
  assert.equal(node.c[0].v, '410 m');
  assert.ok(parseCanvas(node.cv));
});

test('a path the phones can’t read is an empty drawing, and a canvas needs a label', { skip: esbuild ? false : 'needs esbuild (MATCH_ESBUILD)' }, async () => {
  const { node, screen } = await canvasOf(`<Canvas viewBox={[10, 10]}><Canvas.Path d="M0 0h5;p|dM0 0" stroke="red" /></Canvas>`);
  assert.equal(parseCanvas(node.cv), null);
  assert.ok(auditScreenUX(screen).warnings.some((w) => w.rule === 'canvas-no-label'));
  const labelled = await canvasOf(`<Canvas viewBox={[10, 10]} a11yHidden><Canvas.Circle cx={5} cy={5} r={5} /></Canvas>`);
  assert.ok(!auditScreenUX(labelled.screen).warnings.some((w) => w.rule === 'canvas-no-label'));
});

test('a path in any SVG commands is drawn, and nonsense is not', { skip: esbuild ? false : 'needs esbuild (MATCH_ESBUILD)' }, async () => {
  const drawn = async (d) => layoutCanvas(parseCanvas((await canvasOf(`<Canvas viewBox={[100, 100]} h={100}><Canvas.Path d="${d}" /></Canvas>`)).node.cv), 100, 100)[0]?.d;
  assert.deepEqual((await drawn('m10 10 h20 v20 l-20 0 z')).n, [10, 10, 30, 10, 30, 30, 10, 30]);
  const half = await drawn('M10 50 A40 40 0 0 1 90 50');
  assert.ok(half.n.slice(-2).every((v, i) => Math.abs(v - [90, 50][i]) < 0.01) && half.n.some((v, i) => i % 2 && Math.abs(v - 10) < 0.01), 'over the top');
  assert.equal(await drawn('M10 undefined L20 20'), undefined);
});
