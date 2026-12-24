import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSwaps, swapped, tapsOf } from '../page-swap.mjs';

const words = (...all) => all.map((s) => ({ t: 'text', s: { s } }));
const text = (s) => ({ s });
const list = { v: 1, lead: null, peek: [], foot: [], tt: text('Trails'), body: [...words('Bukit Timah', 'MacRitchie', 'Rail Corridor'), { t: 'button', a: 'open', label: text('Open') }] };
const detail = { ...list, tt: text('Bukit Timah'), ba: '__back', body: words('12.4 km', 'Moderate', 'Start here') };

/** a bundle that shows `from` until `tap`, then `to` */
const bundle = (from, to, tap = 'open') => ({ createSession() {
  let now = from;
  return { setConfig: () => true, update: () => true, screenJson: () => JSON.stringify(now), tap: (a) => { if (a === tap) now = to; return a === tap; } };
} });

test('a tap that turns the root into another page is an error, both ways', () => {
  assert.match(pageSwaps(bundle(list, detail), []).errors[0], /"Trails" becomes "Bukit Timah"/);
  assert.equal(pageSwaps(bundle(detail, list, '__back'), []).errors.length, 1);
});

test('a pushed page is what it should be', () => {
  const pushed = { ...list, pg: [{ id: 'trail', tt: text('Bukit Timah'), back: 'b', body: detail.body }] };
  assert.deepEqual(pageSwaps(bundle(list, pushed), []), { errors: [], warnings: [] });
  assert.deepEqual(tapsOf(pushed).map((x) => x.a), ['b', 'open']);
});

test('a tab, a bar button for a mode, and a sheet are not pages', () => {
  assert.equal(swapped({ ...list, tab: 'a' }, { ...detail, tab: 'b' }), null);
  assert.equal(swapped(list, { ...list, tt: text('1 selected'), ba: '__back' }), null);
  assert.equal(swapped(list, { ...list, sheet: { id: 's', body: detail.body } }), null);
});

test('from one page straight to another in place is a warning', () => {
  assert.equal(swapped({ ...list, ba: '__back' }, detail), 'warning');
});
