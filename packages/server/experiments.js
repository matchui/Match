'use strict';

// The other end of an experiment: what the app's schema needs, what a phone's batch must look like, and a tally that
// says no more than the numbers do. Zero dependencies, and no storage: the caller keeps the points. docs/EXPERIMENTS.md

const SEEN = '@seen';
const ID = /^[A-Za-z0-9@._-]{1,120}$/;
const MOST_POINTS = 100;
/** Microsoft's bar for a split that did not come out as dealt. */
const SRM_P = 0.0005;

/** The collections and the endpoint an app adds to its schema. `to` is the app's own: Match runs no server for this. */
function experimentSchema({ to = 'POST /api/experiments', auth = false } = {}) {
  return {
    endpoints: [{ to, auth }],
    collections: [
      { name: 'experiment_me', kind: 'docs', access: 'read', fields: { seed: 'string', consent: 'bool', off: 'array?', force: 'object?' } },
      { name: 'experiment_points', kind: 'docs', access: 'write', fields: { x: 'string', v: 'string', u: 'string', m: 'string', n: 'number', d: 'number', batch: 'string?' } },
      { name: 'experiment_batches', kind: 'docs', access: 'write', fields: { points: 'array', off: 'array?' },
        send: { to, body: { v: 1, id: '$doc.id', points: '$doc.points' }, take: ['off'], retrySec: 60, retryMaxSec: 21600, forSec: 30 * 86400 } },
    ],
  };
}

const keyOf = (x) => `${x.id}.${x.run ?? 1}`;

/** The points of a batch that belong to a known experiment, with nothing in them that was not declared. */
function readBatch(body, experiments) {
  if (body?.v !== 1 || !Array.isArray(body.points) || body.points.length > MOST_POINTS) return null;
  const known = new Map(experiments.map((x) => [keyOf(x), x]));
  return body.points.flatMap((p) => {
    const x = known.get(p?.x);
    const ok = x && Object.hasOwn(x.variants, p.v) && (p.m === SEEN || Object.hasOwn(x.metrics, p.m))
      && typeof p.id === 'string' && ID.test(p.id) && typeof p.u === 'string' && /^[0-9a-f]{16}$/.test(p.u)
      && Number.isFinite(p.n) && Number.isInteger(p.d);
    return ok ? [{ id: p.id, x: p.x, v: p.v, u: p.u, m: p.m, n: p.n, d: p.d }] : [];
  });
}

// ── The tests ──────────────────────────────────────────────────────────────────────────

function logGamma(z) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = z;
  const t = z + 5.5 - (z + 0.5) * Math.log(z + 5.5);
  let sum = 1.000000000190015;
  for (const k of c) sum += k / ++y;
  return -t + Math.log(2.5066282746310005 * sum / z);
}

/** The regularised incomplete beta function, by its continued fraction. */
function beta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - beta(1 - x, b, a);
  const tiny = 1e-300;
  let c = 1;
  let d = 1 / Math.max(Math.abs(1 - (a + b) * x / (a + 1)), tiny);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    for (const k of [m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)), -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 / (1 + k * d || tiny);
      c = 1 + k / c || tiny;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-12) break;
  }
  return Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) * h / a;
}

/** Two-sided p of Student's t. */
const tP = (t, df) => beta(df / (df + t * t), df / 2, 0.5);

/** The t that leaves `p` outside, both sides together. */
function tAt(p, df) {
  let lo = 0, hi = 1000;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (tP(mid, df) > p) lo = mid; else hi = mid; }
  return hi;
}

/** Upper tail of chi-squared, by the incomplete gamma function's series. */
function chiP(x, df) {
  if (x <= 0) return 1;
  const a = df / 2, h = x / 2;
  if (h > 700) return 0;
  let term = 1 / a, sum = term;
  for (let n = 1; n < 5000 && term > sum * 1e-15; n++) { term *= h / (a + n); sum += term; }
  return Math.max(0, 1 - sum * Math.exp(-h + a * Math.log(h) - logGamma(a)));
}

/** Welch's t-test: neither equal spread nor equal numbers are taken for granted. */
function welch(a, b, alpha) {
  if (a.n < 2 || b.n < 2) return null;
  const va = a.var / a.n, vb = b.var / b.n, se = Math.sqrt(va + vb), diff = b.mean - a.mean;
  if (se === 0) return null;
  const df = (va + vb) ** 2 / (va ** 2 / (a.n - 1) + vb ** 2 / (b.n - 1));
  const reach = tAt(alpha, df) * se;
  return { diff, low: diff - reach, high: diff + reach, p: tP(diff / se, df) };
}

/** Phones per variant to see a rate go from `from` to `to` four times in five, at 5%. Decide it before the start. */
function phonesNeeded(from, to) {
  return Math.ceil((1.959964 + 0.841621) ** 2 * (from * (1 - from) + to * (1 - to)) / (to - from) ** 2);
}

/**
 * What the points say about one run. `plan` is made before the start: `metric` decides, and only once `phones` have
 * been seen, all variants together. Until then there are counts and no verdict: looking every day and stopping on a
 * good one finds winners that are not there. Only the first `phones` count, so that looking later changes nothing.
 *
 * @param {Array<object>} points in the order they arrived, repeats and all
 * @param {{ metric: string, phones: number }} plan
 */
function tally(x, points, plan) {
  if (!x.metrics[plan?.metric] || !(plan.phones > 0)) throw new Error('a plan names one of the metrics and a number of phones');
  const names = Object.keys(x.variants);
  const mine = new Map(points.filter((p) => p.x === keyOf(x)).map((p) => [p.id, p])); // one per id
  const units = new Map();
  const torn = new Set();
  for (const p of mine.values()) {
    if (p.m !== SEEN) continue;
    const had = units.get(p.u);
    if (had && had.v !== p.v) torn.add(p.u);
    if (!had) units.set(p.u, { v: p.v, sums: {} });
  }
  // A phone that saw two variants says nothing about either.
  for (const u of torn) units.delete(u);
  const counted = new Map([...units].slice(0, plan.phones));
  for (const p of mine.values()) {
    const unit = counted.get(p.u);
    if (!unit || p.m === SEEN || p.v !== unit.v) continue;
    unit.sums[p.m] = x.metrics[p.m] === 'once' ? 1 : (unit.sums[p.m] ?? 0) + p.n;
  }

  const groups = Object.fromEntries(names.map((v) => [v, [...counted.values()].filter((u) => u.v === v)]));
  // The split is judged on everyone, not on the first ones: a fault in it shows sooner.
  const seen = Object.fromEntries(names.map((v) => [v, [...units.values()].filter((u) => u.v === v).length]));
  const total = Object.values(x.variants).reduce((a, b) => a + b, 0);
  const dealt = names.filter((v) => x.variants[v] > 0);
  const chi = units.size ? dealt.reduce((sum, v) => { const e = units.size * x.variants[v] / total; return sum + (seen[v] - e) ** 2 / e; }, 0) : 0;
  const splitP = dealt.length > 1 ? chiP(chi, dealt.length - 1) : 1;
  const splitOk = splitP >= SRM_P;

  const enough = units.size >= plan.phones;
  const state = !splitOk ? 'broken' : enough ? 'done' : 'running';
  const others = names.slice(1);
  const alpha = 0.05 / others.length; // several variants are several chances to be wrong
  const about = (v, metric) => {
    const values = groups[v].map((u) => u.sums[metric] ?? 0);
    const n = values.length, mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
    return { n, mean, var: n > 1 ? values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0 };
  };
  const metrics = Object.fromEntries(Object.keys(x.metrics).map((metric) => {
    const each = Object.fromEntries(names.map((v) => [v, about(v, metric)]));
    return [metric, {
      decides: metric === plan.metric,
      variants: Object.fromEntries(names.map((v) => [v, { phones: each[v].n, mean: each[v].mean }])),
      ...(state === 'done' ? {
        against: names[0],
        compared: Object.fromEntries(others.map((v) => {
          const r = welch(each[names[0]], each[v], alpha);
          return [v, r && { ...r, differs: metric === plan.metric ? r.p < alpha : null }];
        })),
      } : {}),
    }];
  }));
  return { run: keyOf(x), state, phones: units.size, planned: plan.phones, seen, split: { p: splitP, ok: splitOk }, sawTwo: torn.size, metrics };
}

module.exports = { experimentSchema, readBatch, tally, phonesNeeded, welch, chiP };
