'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { experimentEndpoint, readBatch, tally: tallyAt, phonesNeeded, welch, chiP } = require('../experiments.js');

const DAY = 86_400_000;
const NOW = 20_010 * DAY;
const tally = (x, points, plan, now = NOW) => tallyAt(x, points, plan, now);

const X = { id: 'checkout', variants: { today: 1, short: 1 }, metrics: { paid: 'once', spent: 'sum' } };

/** The same numbers every run. */
function random(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const unit = (i) => i.toString(16).padStart(16, '0');
const point = (i, v, m, n = 1) => ({ id: `checkout.1-${unit(i)}-${m === '@seen' ? 'seen' : m}`, x: 'checkout.1', v, u: unit(i), m, n, d: 20000 });
function phones(n, rate, rnd, split = 0.5) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = rnd() < split ? 'today' : 'short';
    out.push(point(i, v, '@seen'));
    if (rnd() < rate[v]) out.push(point(i, v, 'paid'));
  }
  return out;
}
const plan = (phones, days = 7) => ({ metric: 'paid', phones, days });

test('the tests agree with known values', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`);
  near(chiP(3.841459, 1), 0.05);
  near(chiP(5.991465, 2), 0.05);
  near(chiP(12.11566, 1), 0.0005);
  // t = 2.085963 at 20 degrees of freedom is 5%
  const w = welch({ n: 11, mean: 0, var: 11 }, { n: 11, mean: 2.085963 * Math.SQRT2, var: 11 }, 0.05);
  near(w.p, 0.05);
  near(w.low, 0);
  assert.equal(phonesNeeded(0.1, 0.12), 3839);
});

test('A/A: a difference that is not there is found one time in twenty, and never before the plan is met', () => {
  let found = 0;
  const runs = 1000;
  for (let i = 0; i < runs; i++) {
    const r = tally(X, phones(1000, { today: 0.2, short: 0.2 }, random(i)), plan(1000));
    if (r.metrics.paid.compared?.short.differs) found++;
  }
  assert.ok(found >= 25 && found <= 80, `${found} of ${runs}`);
});

test('A/B: a real difference is found as often as planned', () => {
  const need = 2 * phonesNeeded(0.2, 0.3);
  let found = 0;
  for (let i = 0; i < 300; i++) {
    const r = tally(X, phones(need, { today: 0.2, short: 0.3 }, random(i + 5000)), plan(need));
    const c = r.metrics.paid.compared?.short;
    if (c?.differs && c.low > 0) found++;
  }
  assert.ok(found >= 210 && found <= 270, `${found} of 300`);
});

test('no verdict before the plan is met, and the same one however late somebody looks', () => {
  const all = phones(3000, { today: 0.1, short: 0.5 }, random(7));
  const early = tally(X, all.slice(0, 500), plan(2000));
  assert.equal(early.state, 'running');
  assert.equal(early.metrics.paid.compared, undefined);
  const done = tally(X, all, plan(2000));
  assert.equal(done.state, 'done');
  assert.equal(done.metrics.paid.variants.today.phones + done.metrics.paid.variants.short.phones, 2000);
  assert.equal(done.metrics.spent.compared.short, null, 'nobody spent anything: nothing to compare');
});

test('a split that did not come out as dealt gives no result', () => {
  const r = tally(X, phones(4000, { today: 0.2, short: 0.3 }, random(3), 0.56), plan(4000));
  assert.equal(r.state, 'broken');
  assert.equal(r.metrics.paid.compared, undefined);
});

test('repeats, strays and phones that saw both', () => {
  const pts = [point(1, 'today', '@seen'), point(1, 'today', 'paid'), point(1, 'today', 'paid'), point(2, 'short', 'paid'),
    point(3, 'today', '@seen'), { ...point(3, 'short', '@seen'), id: 'again' }];
  const r = tally(X, [...pts, ...pts], plan(100));
  assert.deepEqual([r.phones, r.sawTwo, r.seen], [1, 1, { today: 1, short: 0 }]);
  assert.equal(r.metrics.paid.variants.today.mean, 1);
});

test('a batch is read for what was declared and nothing else', () => {
  const good = { ...point(1, 'short', 'spent', 9.5), id: `checkout.1-${unit(1)}-spent-0a1b` };
  const read = (...points) => readBatch({ v: 1, id: 'b', points }, [X], NOW);
  assert.deepEqual(read(point(1, 'short', '@seen'), point(1, 'short', 'paid')).length, 2);
  assert.deepEqual(read({ ...good, email: 'a@b.c' }), [good]);
  for (const bad of [{ x: 'other.1' }, { v: 'toString' }, { m: 'clicked' }, { n: 'x' }, { n: Infinity }, { u: 'anna' }, { id: 'a b' }, { d: 1.5 }, { d: 20_012 }, { d: 19_900 },
    { id: good.id.replace(unit(1), unit(2)) }, { id: `checkout.1-${unit(1)}-spent` }, { m: 'paid' }, { m: '@seen' }]) {
    assert.deepEqual(read({ ...good, ...bad }), [], JSON.stringify(bad));
  }
  for (const body of [null, {}, { v: 2, points: [] }, { v: 1, points: Array(101).fill(good) }]) assert.equal(readBatch(body, [X]), null);
});

test('everyone gets the same days, and there is no verdict before the last one had them', () => {
  const at = (p, d) => ({ ...p, d });
  const pts = [
    point(1, 'today', '@seen'), at(point(1, 'today', 'paid'), 20007), // the last day that counts
    point(2, 'short', '@seen'), at(point(2, 'short', 'paid'), 20008), // a day late
    point(3, 'today', '@seen'), at(point(3, 'today', 'paid'), 19999), // before it was seen
    at(point(4, 'short', '@seen'), 20003), at(point(4, 'short', 'paid'), 20003), at(point(4, 'short', 'paid'), 20030), // said again later
  ];
  const day = (d) => tally(X, pts, plan(4), d * DAY);
  assert.equal(day(20012).state, 'waiting');
  assert.equal(day(20012).metrics.paid.compared, undefined);
  const r = day(20013);
  assert.equal(r.state, 'done');
  assert.deepEqual([r.metrics.paid.variants.today.mean, r.metrics.paid.variants.short.mean], [0.5, 0.5]);
  assert.equal(tally(X, pts, plan(5), 30_000 * DAY).state, 'running');
  for (const bad of [{ metric: 'paid', phones: 4 }, { metric: 'paid', phones: 4, days: -1 }, { metric: 'toString', phones: 4, days: 1 }]) assert.throws(() => tally(X, pts, bad));
});

test('the endpoint: points to keep, a stop, and a limit per address', () => {
  let t = NOW;
  let off = [];
  const receive = experimentEndpoint({ experiments: [X], off: () => off, perHour: 3, most: 3, now: () => t });
  const body = { v: 1, id: 'b', points: [point(1, 'short', '@seen'), { ...point(2, 'short', '@seen'), x: 'gone.1' }] };
  assert.deepEqual(receive(body, '1.2.3.4'), { status: 200, answer: {}, points: [body.points[0]] });
  off = ['checkout'];
  assert.deepEqual(receive(body, '::ffff:1.2.3.4').answer, { off: ['checkout'] });
  assert.deepEqual(receive({ v: 1 }, '1.2.3.4'), { status: 410, answer: {}, points: [] });
  assert.equal(receive(body, '1.2.3.4').status, 429);
  // One IPv6 network is one sender, however it is written.
  for (const a of ['2001:db8:0:1::1', '2001:0db8::1:aaaa:0:0:1', '2001:db8:0:1:ffff::']) assert.equal(receive(body, a).status, 200, a);
  assert.equal(receive(body, '2001:db8:0:1::2').status, 429);
  assert.equal(receive(body, '2001:db8:0:2::1').status, 200);
  assert.equal(receive(body, '5.6.7.8').status, 429, 'no room for more addresses');
  t += HOUR;
  assert.equal(receive(body, '1.2.3.4').status, 200);
});
const HOUR = 3_600_000;

test('the package exports it', () => {
  assert.equal(require('@matchui/server/experiments.js').tally, tallyAt);
});
