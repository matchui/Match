// A feature that did not exist when the app was built, against the real store: the bundle
// (fixtures/sos.tsx), the Rust store as a process, and between them a phone and a server that know
// nothing of it. The phone here does what MUOutbox.swift and MatchOutbox.kt do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleMeta, metaErrors, metaHeader, readMeta } from '../bundle-meta.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, '../runtime');
const crate = path.resolve(here, '../../../crates/match-data');

/** esbuild and cargo come from the machine; MATCH_ESBUILD names a folder whose node_modules has esbuild. */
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

async function loadSos() {
  const out = await esbuild.build({
    entryPoints: [path.join(here, 'fixtures/sos.tsx')],
    bundle: true, write: false, format: 'iife', globalName: '__e', target: ['es2019'], jsx: 'automatic', jsxImportSource: 'match-jsx',
    define: { __MATCH_STRINGS__: '{}' },
    plugins: [{
      name: 'match-jsx',
      setup(b) {
        const files = { '': 'index.ts', '/components': 'components.ts', '/jsx-runtime': 'jsx-runtime.ts' };
        b.onResolve({ filter: /^match-jsx/ }, (a) => ({ path: path.join(runtime, files[a.path.slice('match-jsx'.length)]) }));
      },
    }],
  });
  const bundle = new Function(`${out.outputFiles[0].text}; return __e.default;`)();
  // As it travels: what the app acts on is the header, read without running the bundle.
  const meta = readMeta(`/*match-built:1700000000*/\n${metaHeader(bundle)}x\n`);
  return { bundle, meta };
}

/** What the app was built with, long before the SOS: one collection of its own state, one endpoint. */
const SCHEMA = {
  endpoints: [{ to: 'POST /api/sos/{entry}', facts: ['fix', 'battery'] }],
  collections: [{ name: 'now', kind: 'native' }],
};

class Phone {
  static dir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'match-outbox-')); }

  constructor(dir, server) {
    this.dir = dir;
    this.server = server;
    this.now = 1_800_000_000_000;
    this.dialled = [];
  }

  async start() {
    this.proc = spawn(serve);
    this.answers = readline.createInterface({ input: this.proc.stdout })[Symbol.asyncIterator]();
    await this.store({ op: 'open', roots: { support: this.dir }, schema: SCHEMA });
    await this.store({ op: 'context', account: 'runner', facts: { fix: { lat: 18.8, lon: 98.9 }, battery: 54 } });
    await this.pump(true);
  }

  kill() { this.proc.kill('SIGKILL'); this.session = null; }

  async store(req) {
    this.proc.stdin.write(`${JSON.stringify(req)}\n`);
    const res = JSON.parse((await this.answers.next()).value);
    if (!res.ok) throw new Error(res.error);
    return res;
  }

  async open({ bundle, meta }) {
    await this.store({ op: 'declare', bundle: bundle.id, stamp: 1, collections: meta.collections });
    this.meta = meta;
    this.session = bundle.createSession();
    this.session.setConfig('host', JSON.stringify({ v: 1, caps: ['data.put', 'data.patch', 'data.send', 'phone.dial'], data: { now: 1, 'sos.alerts': 1 } }));
    await this.show();
  }

  async show() {
    const data = {};
    for (const [name, { from, ...q }] of Object.entries(this.meta.data)) {
      const rows = [{ id: 'now', entry: 'entry-7', phone: '0812345678' }];
      try {
        const res = await this.store(from === 'now' ? { op: 'eval', rows, q } : { op: 'query', c: from, q });
        data[name] = q.id ? res.doc : res.rows;
      } catch { /* left out, as the apps do: the bundle sees it as not ready */ }
    }
    this.session.setConfig('data', JSON.stringify(data));
    this.screen = JSON.parse(this.session.screenJson(''));
  }

  get words() { return JSON.stringify(this.screen.body); }

  async tap(action) {
    assert.ok(this.session.tap(action), `${action} is on the screen`);
    for (const c of JSON.parse(this.session.commandsJson())) {
      if (c.c === 'phone.dial') { this.dialled.push(c.number); continue; }
      const op = { 'data.put': 'put', 'data.patch': 'patch' }[c.c];
      let reply = { ok: true, data: true };
      try {
        await this.store({ op, c: c.col, id: c.id, doc: JSON.parse(c.doc) });
      } catch (err) {
        reply = { ok: false, error: err.message };
      }
      this.session.event(JSON.stringify({ e: '@reply', id: c._rid, ...reply }));
      await new Promise(setImmediate);
    }
    await this.pump();
  }

  async pump(kick = false) {
    for (;;) {
      const { sends, next } = await this.store({ op: 'due', now: this.now, kick });
      this.next = next;
      if (!sends.length) break;
      for (const s of sends) {
        const { status, answer } = this.server(s);
        await this.store({ op: 'sent', c: s.c, id: s.id, gen: s.gen, now: this.now, status, answer });
      }
    }
    if (this.session) await this.show();
  }

  async wait(ms) { this.now += ms; await this.pump(); }
}

const opts = { skip: why ?? false };

test('a bundle brings an SOS the app never heard of', opts, async () => {
  const sos = await loadSos();
  assert.deepEqual(metaErrors(sos.bundle), []);
  assert.ok(sos.meta.requires.caps.includes('data.send'), 'an app without the outbox is never given this bundle');

  let online = false;
  const alerts = new Map();
  let hits = 0;
  const server = (s) => {
    if (!online) return { status: 0 };
    hits += 1;
    const seen = alerts.get(s.body.id) ?? {};
    alerts.set(s.body.id, { ...seen, ...s.body, path: s.path });
    const { seenAtMs = null, closedAtMs = null } = seen;
    return { status: 200, answer: { seenAtMs, closedAtMs } };
  };
  const phone = new Phone(Phone.dir(), server);
  try {
    await phone.start();
    await phone.open(sos);

    // Asked by a system alert first; cancelling keeps nothing.
    await phone.tap('ask');
    assert.equal(phone.screen.dialog.id, 'sos');
    assert.deepEqual(phone.screen.dialog.actions.map((b) => b.label.v), ['Send SOS', 'Cancel'], 'an alert draws labels, not children');
    await phone.tap('no');
    assert.equal(phone.screen.dialog, undefined);
    assert.match(phone.words, /"SOS"/);

    // No signal: kept, and it says the truth.
    await phone.tap('ask');
    await phone.tap('yes');
    assert.match(phone.words, /Waiting for signal/);
    assert.equal(phone.next, phone.now + 15_000);
    await phone.wait(15_000);
    assert.match(phone.words, /Waiting for signal/);

    // The phone dies. It starts again with signal, no screen open and no bundle run.
    phone.kill();
    online = true;
    await phone.start();
    assert.equal(alerts.size, 1);
    const [[id, got]] = alerts;
    assert.equal(got.path, '/api/sos/entry-7');
    assert.deepEqual([got.fix, got.battery, got.cancelled], [{ lat: 18.8, lon: 98.9 }, 54, false]);

    await phone.open(sos);
    assert.match(phone.words, /Race Control has it/);

    // Someone sees it: the next question brings the answer, with a fresh position.
    alerts.get(id).seenAtMs = 5;
    await phone.store({ op: 'context', account: 'runner', facts: { fix: { lat: 18.9, lon: 98.9 } } });
    await phone.wait(30_000);
    assert.match(phone.words, /Race Control saw it/);
    assert.equal(alerts.get(id).fix.lat, 18.9);

    await phone.tap('call');
    assert.deepEqual(phone.dialled, ['0812345678']);

    // Called off, then closed by the other side: nothing is asked after that.
    await phone.tap('fine');
    assert.equal(alerts.get(id).cancelled, true);
    assert.match(phone.words, /They know you are fine/);
    alerts.get(id).closedAtMs = 9;
    await phone.wait(30_000);
    assert.equal(phone.next, null);
    const before = hits;
    await phone.wait(3_600_000);
    assert.equal(hits, before);
    assert.match(phone.words, /"SOS"/);
    assert.equal(alerts.size, 1, 'one alert, however often it was sent');
  } finally {
    phone.kill();
    fs.rmSync(phone.dir, { recursive: true, force: true });
  }
});

test('an SOS the phone could not save says so', opts, async () => {
  const sos = await loadSos();
  const phone = new Phone(Phone.dir(), () => ({ status: 200, answer: {} }));
  try {
    await phone.start();
    await phone.open(sos);
    fs.writeFileSync(path.join(phone.dir, 'bundle-data', 'sos.alerts'), 'a file where the folder goes');
    await phone.tap('ask');
    await phone.tap('yes');
    assert.match(phone.words, /could not save it/);
  } finally {
    phone.kill();
    fs.rmSync(phone.dir, { recursive: true, force: true });
  }
});

test('collections in the header, and what the build refuses', () => {
  const collections = [{ name: 'help.alerts', send: { to: 'POST /api/x' } }];
  assert.deepEqual(bundleMeta({ id: 'help', collections }), { requires: { caps: ['data.send'] }, collections });
  assert.deepEqual(bundleMeta({ id: 'help', collections, requires: { caps: ['data.send'] } }).requires, { caps: ['data.send'] });
  assert.equal(bundleMeta({ id: 'help', collections: [] }), null);
  const refused = (c, re) => assert.match(metaErrors({ id: 'help', collections: c }).join('\n'), re);
  refused({}, /array/);
  refused([{ name: 'notes' }], /must be named/);
  refused([{ name: 'help.a' }, { name: 'help.a' }], /twice/);
  refused([{ name: 'help.a', dir: 'x' }], /cannot set dir/);
  refused([{ name: 'help.a', version: 0 }], /version/);
  refused([{ name: 'help.a', send: { to: 'POST https://x.example/y' } }], /send\.to/);
  refused([{ name: 'help.a', send: { to: 'POST /y', every: 1 } }], /send\.every/);
  refused([{ name: 'help.a', send: { to: 'POST /y', againSec: 30 } }], /go together/);
});
