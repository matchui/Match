import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSwaps, sourceSwaps, swapped, tapsOf } from '../page-swap.mjs';

const words = (...all) => all.map((s) => ({ t: 'text', s: { s } }));
const text = (s) => ({ s });
const list = { v: 1, lead: null, peek: [], foot: [], tt: text('Trails'), body: [...words('Bukit Timah', 'MacRitchie', 'Rail Corridor'), { t: 'button', a: 'open', label: text('Open') }] };
const detail = { ...list, tt: text('Bukit Timah'), ba: '__back', body: words('12.4 km', 'Moderate', 'Start here') };

/** a bundle that starts at `from` and moves by `moves[tap]` */
const bundle = (from, moves) => ({ createSession() {
  let now = from;
  return { setConfig: () => true, update: () => true, screenJson: () => JSON.stringify(now), tap: (a) => { if (moves[a]) now = moves[a]; return !!moves[a]; } };
} });

test('a tap that turns the root into another page is found, both ways', () => {
  assert.match(pageSwaps(bundle(list, { open: detail }), [])[0], /"Trails" becomes "Bukit Timah"/);
  assert.equal(pageSwaps(bundle(detail, { __back: list }), []).length, 1);
  assert.equal(swapped({ ...list, ba: '__back' }, detail), 'swap');
});

test('a pushed page is what it should be', () => {
  const pushed = { ...list, pg: [{ id: 'trail', tt: text('Bukit Timah'), back: 'b', body: detail.body }] };
  assert.deepEqual(pageSwaps(bundle(list, { open: pushed }), []), []);
  assert.deepEqual(tapsOf(pushed).map((x) => x.a), ['b', 'open']);
});

test('a tab, a mode and a sheet are not pages', () => {
  assert.equal(swapped({ ...list, tab: 'a' }, { ...detail, tab: 'b' }), null);
  assert.equal(swapped(list, { ...list, tt: text('1 selected'), ba: '__back' }), null);
  assert.equal(swapped(list, { ...list, sheet: { id: 's', body: detail.body } }), null);
});

test('a hand-made way back counts; signing in, which nothing undoes, does not', () => {
  const made = { ...detail, ba: undefined, body: [...detail.body, { t: 'button', a: 'home', label: text('Home') }] };
  assert.equal(pageSwaps(bundle(list, { open: made, home: list }), []).length, 1);
  assert.deepEqual(pageSwaps(bundle(list, { open: made }), []), []);
});

test('the source: a back button that comes and goes by page', () => {
  const found = (state, back) => sourceSwaps(`const [page, go] = useState${state};\n const root = page === "home" || page === "in";\n return <Screen title={x} toolbar={{ trail: a > 1 }} onBack={${back}}>`).length;
  assert.equal(found('<Page>(facts.page ?? "home")', 'page === "home" ? undefined : back'), 1);
  assert.equal(found('<Page>("home")', 'root ? undefined : back'), 1);
  assert.equal(found('<Page>("home")', 'page !== "home" && back'), 1);
  // a mode, a native host's screen, another platform
  assert.equal(found('(false)', 'page ? stop : undefined'), 0);
  assert.equal(found('<Page>("home")', "() => emit('close')"), 0);
  assert.equal(found('<Page>("home")', 'isAndroid ? leave : undefined'), 0);
});

test('a custom Back action cannot hide a swap by dropping tabs or keeping the title', () => {
  const home = { ...list, tab: 'items' };
  const fake = { ...list, body: [...detail.body, {t: 'button', a: '@back'}] };
  assert.equal(swapped(home, fake), 'swap');
  assert.equal(swapped(fake, home), 'swap');
  assert.equal(swapped(home, {...fake, tab: 'places'}), null);
  assert.equal(sourceSwaps('setStack([...stack, page]); setPage(p); return <Screen />').length, 1);
  assert.deepEqual(sourceSwaps('nav.push("detail"); return <Screen pages={pages} />'), []);
});

test('fixture contracts require actual page IDs and native back bindings', () => {
  const cases = [{name: 'detail', taps: [['open']], expectPages: ['detail']}];
  const pushed = {...list, pg: [{id: 'detail', body: detail.body, back: '@pop'}]};
  assert.deepEqual(pageSwaps(bundle(list, {open: pushed}), cases), []);
  assert.match(pageSwaps(bundle(list, {open: detail}), cases)[0], /expected native pages/);
  assert.match(pageSwaps(bundle(list, {open: {...list, pg: [{id:'detail'}]}}), cases)[0], /back action/);
});

test('a detail sheet retains the source stack and a closed sheet must be absent', () => {
  const selected = { ...list, sheet: { id: 'item-detail', body: detail.body, dismiss: 'close' } };
  const detailCase = { name: 'item', taps: [['open']], expectPages: [], expectSheet: 'item-detail' };
  const app = bundle(list, {open: selected, close: list});
  assert.deepEqual(pageSwaps(app, [detailCase, {name: 'closed', taps: [['open'], ['close']], expectSheet: null}]), []);
  assert.match(pageSwaps(bundle(list, {}), [detailCase])[0], /expected sheet item-detail/);
  assert.match(pageSwaps(app, [{...detailCase, expectSheet: null}])[0], /expected sheet null/);
});
