// An experiment from the screen to the tally: a real bundle, the real store as a process, and the server's reader. The
// phone between them does what the apps do, as in outbox.test.mjs. docs/EXPERIMENTS.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import reader from '../../server/experiments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, '../runtime');
const crate = path.resolve(here, '../../../crates/match-data');

function tools() {
  try {
    const esbuild = createRequire(path.join(process.env.MATCH_ESBUILD ?? here, 'package.json'))('esbuild');
    execFileSync('cargo', ['build', '--offline', '--quiet', '--example', 'serve'], { cwd: crate, stdio: ['ignore', 'ignore', 'pipe'] });
    const meta = JSON.parse(execFileSync('cargo', ['metadata', '--offline', '--no-deps', '--format-version', '1'], { cwd: crate, encoding: 'utf8' }));
    return { esbuild, serve: path.join(meta.target_directory, 'debug/examples/serve') };
  } catch (err) {
    return { why: `needs esbuild (MATCH_ESBUILD) and cargo: ${err.message.split('\n')[0]}` };
  }
}
const { esbuild, serve, why } = tools();
const opts = { skip: why ?? false };

let made;
async function load() {
  if (made) return made;
  const out = await esbuild.build({
    entryPoints: [path.join(here, 'fixtures/checkout.tsx')],
    bundle: true, write: false, format: 'iife', globalName: '__e', target: ['es2019'], jsx: 'automatic', jsxImportSource: 'match-jsx',
    define: { __MATCH_STRINGS__: '{}' },
    plugins: [{ name: 'match-jsx', setup(b) {
      b.onResolve({ filter: /^match-jsx/ }, (a) => ({ path: path.join(runtime, `${a.path.slice('match-jsx/'.length) || 'index'}.ts`) }));
    } }],
  });
  return (made = new Function(`${out.outputFiles[0].text}; return __e;`)());
}

class Phone {
  constructor(server, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-exp-'))) { this.dir = dir; this.server = server; this.now = 1_800_000_000_000; }

  async start(me) {
    this.proc = spawn(serve);
    this.answers = readline.createInterface({ input: this.proc.stdout })[Symbol.asyncIterator]();
    await this.store({ op: 'open', roots: { support: this.dir }, schema: reader.experimentSchema() });
    if (me) await this.store({ op: 'put', c: 'experiment_me', id: 'me', doc: me });
  }

  kill() { this.proc.kill('SIGKILL'); this.session = null; }

  async store(req) {
    this.proc.stdin.write(`${JSON.stringify(req)}\n`);
    const res = JSON.parse((await this.answers.next()).value);
    if (!res.ok) throw new Error(res.error);
    return res;
  }

  async open(facts = {}) {
    this.bundle = (await load()).default;
    this.session = this.bundle.createSession();
    this.session.setConfig('host', JSON.stringify({ v: 1, caps: ['data.put', 'data.patch', 'data.delete', 'data.send'], data: {} }));
    await this.show(facts);
  }

  async show(facts) {
    for (let i = 0; i < 12; i++) {
      const data = {};
      for (const [name, { from, ...q }] of Object.entries(this.bundle.data)) {
        const res = await this.store({ op: 'query', c: from, q });
        data[name] = q.id ? res.doc ?? null : res.rows;
      }
      this.session.setConfig('data', JSON.stringify(data));
      if (facts) this.session.update(JSON.stringify(facts));
      this.words = JSON.stringify(JSON.parse(this.session.screenJson('')).body);
      if (!(await this.carryOut())) return;
    }
    assert.fail('the screen never comes to rest');
  }

  async carryOut() {
    const all = JSON.parse(this.session.commandsJson());
    for (const c of all) {
      let reply = { ok: true, data: true };
      try {
        await this.store({ op: c.c.slice('data.'.length), c: c.col, id: c.id, ...(c.doc ? { doc: JSON.parse(c.doc) } : {}) });
      } catch (err) { reply = { ok: false, error: err.message }; }
      this.session.event(JSON.stringify({ e: '@reply', id: c._rid, ...reply }));
      await new Promise(setImmediate);
    }
    return all.length;
  }

  async tap(a) { assert.ok(this.session.tap(a)); await this.show(); }

  /** Time passes: the screen's timers, then what the store has to send. */
  async wait(ms = 5000) {
    if (this.session) { this.session.advance(ms); await this.show(); }
    this.now += ms;
    for (;;) {
      const { sends } = await this.store({ op: 'due', now: this.now, kick: true });
      if (!sends.length) break;
      for (const s of sends) {
        const { status, answer } = this.server(s);
        await this.store({ op: 'sent', c: s.c, id: s.id, gen: s.gen, now: this.now, status, answer });
        if (!status) return;
      }
    }
    if (this.session) await this.show();
  }
}

const phone = async (t, server, me) => {
  const p = new Phone(server);
  t.after(() => { p.kill(); fs.rmSync(p.dir, { recursive: true, force: true }); });
  await p.start(me);
  return p;
};
const me = { seed: 'b7f0c2d1e4a59683', consent: true };

test('seen once, results once, through a dead phone and a lost answer', opts, async (t) => {
  const { checkout, deal, unitOf } = await load();
  const got = [];
  let line = 'off';
  const p = await phone(t, (s) => {
    if (line === 'off') return { status: 0 };
    assert.equal(s.path, '/api/experiments');
    assert.equal(s.auth, false);
    got.push(s.body);
    return line === 'answer lost' ? { status: 0 } : { status: 200, answer: {} };
  }, me);
  const variant = deal(checkout, me.seed);
  await p.open();
  assert.match(p.words, new RegExp(variant));
  await p.tap('pay');
  await p.wait();
  assert.equal(got.length, 0);

  // Killed with the batch waiting. It goes out with no screen open, the answer is lost, it goes out again.
  p.kill();
  line = 'answer lost';
  await p.start();
  await p.wait();
  line = 'on';
  await p.wait(3_600_000);
  assert.ok(got.length >= 2);
  const points = got.flatMap((b) => reader.readBatch(b, [checkout]));
  const by = new Map(points.map((q) => [q.id, q]));
  assert.deepEqual([...by.values()].map((q) => q.m).sort(), ['@seen', 'paid', 'spent']);
  for (const q of by.values()) assert.deepEqual([q.v, q.u], [variant, unitOf(checkout, me.seed)]);

  // Opened again, and paid again: seen is not said twice, `once` stays one, a sum grows.
  const before = got.length;
  await p.open();
  await p.wait();
  assert.equal(got.length, before);
  await p.tap('pay');
  await p.wait();
  const all = got.flatMap((b) => reader.readBatch(b, [checkout]));
  const r = reader.tally(checkout, all, { metric: 'paid', phones: 10, days: 7 });
  assert.equal(r.phones, 1);
  assert.equal(r.metrics.paid.variants[variant].mean, 1);
  assert.equal(r.metrics.spent.variants[variant].mean, 25);

  // Nothing leaves but these.
  for (const b of got) {
    assert.deepEqual(Object.keys(b).sort(), ['id', 'points', 'v']);
    for (const q of b.points) assert.deepEqual(Object.keys(q).sort(), ['d', 'id', 'm', 'n', 'u', 'v', 'x']);
    assert.ok(!JSON.stringify(b).includes(me.seed));
  }
});

test('only what is on screen counts as seen, and results wait for it', opts, async (t) => {
  const got = [];
  const p = await phone(t, (s) => { got.push(...s.body.points); return { status: 200, answer: {} }; }, me);
  await p.open({ away: true });
  await p.wait();
  await p.show({ hidden: true });
  await p.tap('pay');
  await p.wait();
  assert.equal(got.length, 0);
  await p.show({});
  await p.wait();
  assert.deepEqual(got.map((q) => q.m), ['@seen']);
});

test('no consent, no collections, or a forced variant: something to draw and nothing kept', opts, async (t) => {
  const sent = [];
  const server = (s) => { sent.push(s); return { status: 200, answer: {} }; };
  for (const [doc, words] of [
    [null, /today/],
    [{ seed: me.seed, consent: false }, /today/],
    [{ ...me, force: { checkout: 'short' } }, /short/],
    [{ ...me, force: { checkout: 'today' } }, /today/],
    [{ ...me, off: ['checkout'] }, /today/],
  ]) {
    const p = await phone(t, server, doc);
    await p.open();
    assert.match(p.words, words);
    await p.tap('pay');
    await p.wait();
    assert.equal((await p.store({ op: 'query', c: 'experiment_points', q: {} })).rows.length, 0);
  }
  assert.equal(sent.length, 0);
  // An app without the collections, and a fixture that forces a variant.
  const s = (await load()).default.createSession();
  s.setConfig('data', '{}');
  assert.match(s.screenJson(''), /today/);
  s.setConfig('data', JSON.stringify({ experiment_me: { force: { checkout: 'short' } } }));
  s.update('{}');
  assert.match(s.screenJson(''), /short/);
});

test('the server turns an experiment off with its answer', opts, async (t) => {
  const { checkout, deal } = await load();
  let seed = 0;
  while (deal(checkout, `s${seed}`) !== 'short') seed++;
  let hits = 0;
  const p = await phone(t, () => { hits++; return { status: 200, answer: { off: ['checkout'] } }; }, { seed: `s${seed}`, consent: true });
  await p.open();
  assert.match(p.words, /short/);
  await p.wait();
  assert.equal(hits, 1);
  assert.match(p.words, /today/);
  await p.tap('pay');
  await p.wait();
  assert.equal(hits, 1);
  p.kill();
  await p.start();
  await p.open();
  assert.match(p.words, /today/, 'and it stays off');
});

test('consent taken back: what was not sent yet stays on the phone', opts, async (t) => {
  let hits = 0;
  const p = await phone(t, () => { hits++; return { status: 200, answer: {} }; }, me);
  await p.open();
  await p.store({ op: 'put', c: 'experiment_me', id: 'me', doc: { ...me, consent: false } });
  await p.show();
  await p.wait();
  assert.equal(hits, 0);
});

test('the deal: as asked for, the same every time, and no two experiments alike', opts, async () => {
  const { deal, unitOf } = await load();
  const x = (id, more) => ({ id, variants: { a: 1, b: 1 }, metrics: {}, ...more });
  const N = 40_000;
  const seeds = [...Array(N).keys()].map((i) => `install-${i}`);
  const counts = (e, over = seeds) => over.reduce((c, s) => { const v = deal(e, s); c[v] = (c[v] ?? 0) + 1; return c; }, {});
  const near = (n, want) => assert.ok(Math.abs(n - want) < 5 * Math.sqrt(want), `${n} is not near ${want}`);
  near(counts(x('one')).a, N / 2);
  const three = counts(x('three', { variants: { a: 8, b: 1, c: 1 } }));
  near(three.a, N * 0.8); near(three.b, N * 0.1); near(three.c, N * 0.1);
  near(counts(x('some', { share: 0.1 })).null, N * 0.9);
  // Neighbours by name, and by run: a phone's variant in one says nothing about the other.
  for (const other of [x('onf'), x('one', { run: 2 })]) {
    const inA = seeds.filter((s) => deal(x('one'), s) === 'a');
    near(counts(other, inA).a, inA.length / 2);
  }
  // Widening the share moves nobody who was in.
  for (const s of seeds.slice(0, 2000)) {
    const small = deal(x('w', { share: 0.2 }), s);
    if (small) assert.equal(deal(x('w', { share: 0.7 }), s), small);
  }
  assert.equal(new Set(seeds.map((s) => unitOf(x('one'), s))).size, N);
  assert.notEqual(unitOf(x('one'), 's'), unitOf(x('two'), 's'));
});
