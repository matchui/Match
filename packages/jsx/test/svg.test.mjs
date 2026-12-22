import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSvg } from '../svg.mjs';

function nums(d) {
  return d.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g).map(Number);
}

test('arc and relative path compile through nested transforms to absolute cubics', () => {
  const src = `<svg viewBox="0 0 100 100"><g transform="translate(10 20)"><g transform="scale(2)"><path fill="none" stroke="#000" d="m5 5 a5 5 0 0 1 5 5 l2 0"/></g></g></svg>`;
  const { vector } = compileSvg(src, { file: 'arc.svg' });
  assert.equal(vector.p.length, 1);
  const d = vector.p[0].d;
  assert.match(d, /^M20 30C/);
  assert.ok(!/[AHQSTVahqstv]/.test(d));
  const ns = nums(d);
  // scale(2), then translate(10,20): (10,10) -> (30,40), then relative L +2 user units -> x 34.
  assert.deepEqual(ns.slice(-4), [30, 40, 34, 40]);
});

test('rect rx and circle compile to closed cubic paths with expected bounds', () => {
  const rect = compileSvg('<svg viewBox="0 0 20 20"><rect x="2" y="3" width="10" height="8" rx="2"/></svg>', { file: 'rect.svg' }).vector.p[0].d;
  assert.ok(rect.endsWith('Z'));
  const rn = nums(rect);
  assert.equal(Math.min(...rn.filter((_, i) => i % 2 === 0)), 2);
  assert.equal(Math.max(...rn.filter((_, i) => i % 2 === 0)), 12);
  assert.equal(Math.min(...rn.filter((_, i) => i % 2 === 1)), 3);
  assert.equal(Math.max(...rn.filter((_, i) => i % 2 === 1)), 11);

  const circle = compileSvg('<svg viewBox="0 0 20 20"><circle cx="8" cy="9" r="4"/></svg>', { file: 'circle.svg' }).vector.p[0].d;
  assert.ok(circle.endsWith('Z'));
  const cn = nums(circle);
  assert.equal(Math.min(...cn.filter((_, i) => i % 2 === 0)), 4);
  assert.equal(Math.max(...cn.filter((_, i) => i % 2 === 0)), 12);
  assert.equal(Math.min(...cn.filter((_, i) => i % 2 === 1)), 5);
  assert.equal(Math.max(...cn.filter((_, i) => i % 2 === 1)), 13);
});

test('unsafe or unsupported SVG content never reaches output; entities and limits throw', () => {
  const bad = `<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><foreignObject/><image href="https://x/y.png"/><use href="https://x/y.svg"/><rect width="10" height="10"/></svg>`;
  const { vector, warnings } = compileSvg(bad, { file: 'bad.svg' });
  const json = JSON.stringify(vector);
  for (const needle of ['script', 'onload', 'foreignObject', 'https://', '<image']) {
    assert.equal(json.includes(needle), false, needle);
  }
  assert.ok(warnings.some((w) => w.includes('script')));
  assert.throws(() => compileSvg('<!DOCTYPE svg><svg/>', { file: 'doctype.svg' }), /DOCTYPE/);
  assert.throws(() => compileSvg('<!ENTITY x "y"><svg/>', { file: 'entity.svg' }), /ENTITY/);
  const many = `<svg viewBox="0 0 1 1">${'<path d="M0 0L1 1"/>'.repeat(2001)}</svg>`;
  assert.throws(() => compileSvg(many, { file: 'many.svg' }), /2000 paths/);
});

test('final H and V commands need just one coordinate, including after a transform', () => {
  const doc = '<svg viewBox="0 0 50 50"><g transform="translate(2 3)">' +
    ['H8','V8','h8','v8'].map(cmd => '<path stroke="#aaa" d="M5 4'+cmd+'"/>').join('') + '</g></svg>';
  assert.deepEqual(compileSvg(doc).vector.p.map(p=>p.d), [
    'M7 7L10 7','M7 7L7 11','M7 7L15 7','M7 7L7 15',
  ]);
});
