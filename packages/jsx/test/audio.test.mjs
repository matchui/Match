// The audio player (docs/AUDIO.md): its rules, the vectors the Swift and Kotlin copies run, and a bundle on a simulated phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { AudioMachine } from '../audio/machine.mjs';
import { AudioPhone, VERBS } from '../audio/phone.mjs';
import { text, vectorsFile } from '../audio/vectors.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, '../runtime');
const esbuild = (() => {
  try { return createRequire(path.join(process.env.MATCH_ESBUILD ?? here, 'package.json'))('esbuild'); } catch { return null; }
})();

test('vectors.json is what the rules say (node packages/jsx/audio/vectors.mjs)', () => {
  assert.equal(fs.readFileSync(vectorsFile, 'utf8'), text);
});

// The vectors only say what the machine did; these say what it should do.
const a = { id: 'a', url: 'https://x.test/a.mp3', title: 'A' };
const b = { id: 'b', url: 'https://x.test/b.mp3', title: 'B' };
const started = (items = [a], more = {}) => {
  const m = new AudioMachine();
  m.apply({ op: 'load', items, play: true, ...more }, 0);
  m.apply({ op: 'ready', duration: 100 }, 0);
  return m;
};

test('the position is worked out from the time and the speed', () => {
  const m = started();
  assert.equal(m.position(10_000), 10);
  m.apply({ op: 'rate', rate: 2 }, 10_000);
  assert.equal(m.position(15_000), 20);
  m.apply({ op: 'stalled' }, 15_000);
  assert.equal(m.position(60_000), 20, 'nothing is heard while it buffers');
  m.apply({ op: 'moving' }, 60_000);
  assert.equal(m.position(61_000), 22);
  assert.equal(m.position(1e9), 100, 'never past the end');
});

test('the queue, its end and playing again', () => {
  const m = started([a, b]);
  assert.deepEqual(m.apply({ op: 'ended' }, 100_000).map((e) => [e.do, e.id, e.play]), [['open', 'b', true]]);
  m.apply({ op: 'ready', duration: 50 }, 100_000);
  assert.deepEqual(m.apply({ op: 'ended' }, 150_000), []);
  assert.deepEqual([m.phase, m.playing, m.position(150_000)], ['ended', false, 50]);
  assert.deepEqual(m.apply({ op: 'play' }, 160_000).map((e) => e.do), ['seek', 'play']);
  assert.equal(m.position(160_000), 0);
});

test('sleep: after minutes, and at the end of this one', () => {
  const m = started([a, b]);
  m.apply({ op: 'sleep', minutes: 1 }, 0);
  assert.deepEqual(m.apply({ op: 'tick' }, 59_999), []);
  assert.deepEqual(m.apply({ op: 'tick' }, 60_000), [{ do: 'pause' }]);
  m.apply({ op: 'play' }, 61_000);
  assert.deepEqual(m.apply({ op: 'tick' }, 62_000), [], 'once');
  m.apply({ op: 'sleep', atEnd: true }, 62_000);
  m.apply({ op: 'ended' }, 99_000);
  assert.deepEqual([m.phase, m.item.id], ['ended', 'a']);
});

test('a call holds it; a person who paused meanwhile wins', () => {
  const m = started();
  assert.deepEqual(m.apply({ op: 'interrupted' }, 5000), [{ do: 'pause' }]);
  assert.deepEqual(m.apply({ op: 'uninterrupted', resume: true }, 9000), [{ do: 'play', rate: 1 }]);
  assert.equal(m.position(9000), 5);
  m.apply({ op: 'interrupted' }, 9000);
  m.apply({ op: 'pause' }, 9500);
  assert.deepEqual(m.apply({ op: 'uninterrupted', resume: true }, 9900), []);
  m.apply({ op: 'pause' }, 9900);
  m.apply({ op: 'interrupted' }, 9900);
  assert.deepEqual(m.apply({ op: 'uninterrupted', resume: true }, 9950), [], 'what was paused before stays paused');
});

test('an error keeps the place, and play tries again there', () => {
  const m = started();
  m.apply({ op: 'failed', message: 'offline' }, 20_000);
  assert.deepEqual([m.phase, m.error, m.playing, m.position(50_000)], ['error', 'offline', false, 20]);
  const [open] = m.apply({ op: 'play' }, 50_000);
  assert.deepEqual([open.do, open.at, open.play], ['open', 20, true]);
});

test('a download takes over from the stream where it is', () => {
  const m = started();
  const [open] = m.apply({ op: 'load', items: [{ ...a, url: 'app:a.mp3' }], play: false }, 7000);
  assert.deepEqual([open.url, open.at, open.play], ['app:a.mp3', 7, true]);
});

async function load() {
  const out = await esbuild.build({
    entryPoints: [path.join(here, 'fixtures/player.tsx')],
    bundle: true, write: false, format: 'iife', globalName: '__e', target: ['es2019'], jsx: 'automatic', jsxImportSource: 'match-jsx',
    define: { __MATCH_STRINGS__: '{}' },
    plugins: [{
      name: 'match-jsx',
      setup(build) {
        const files = { '': 'index.ts', '/components': 'components.ts', '/jsx-runtime': 'jsx-runtime.ts', '/audio': 'audio.ts' };
        build.onResolve({ filter: /^match-jsx/ }, (x) => ({ path: path.join(runtime, files[x.path.slice('match-jsx'.length)]) }));
      },
    }],
  });
  return new Function(`${out.outputFiles[0].text}; return __e.default;`)();
}

/** One screen on the phone: its clock, its commands and its answers. */
class ScreenOn {
  answers = 0;
  constructor(bundle, phone, caps = VERBS) {
    this.phone = phone;
    this.session = bundle.createSession();
    this.session.setConfig('host', JSON.stringify({ v: 1, caps }));
  }

  /** Draws and performs until nothing more is asked. */
  async settle() {
    for (;;) {
      await new Promise(setImmediate); // promises run before the phone draws, as in its engines
      this.screen = JSON.parse(this.session.screenJson(''));
      const commands = JSON.parse(this.session.commandsJson());
      for (const c of commands) this.phone.perform(c, (e) => { this.answers++; this.session.event(JSON.stringify(e)); });
      if (!commands.length) return;
    }
  }

  async pass(ms) {
    for (let t = 0; t < ms; t += 500) { this.phone.pass(500); this.session.advance(500); await this.settle(); }
  }

  async tap(action) { assert.ok(this.session.tap(action), action); await this.settle(); }

  text(id) {
    let found;
    const walk = (n) => { if (n && typeof n === 'object') { if (n.id === id) found = n.v; Object.values(n).forEach(walk); } };
    walk(this.screen.body);
    return typeof found === 'object' ? found.v : found;
  }
}

const opts = { skip: esbuild ? false : 'needs esbuild (MATCH_ESBUILD)' };

test('a bundle plays, follows and steers, with few words from the phone', opts, async () => {
  const phone = new AudioPhone();
  const s = new ScreenOn(await load(), phone);
  await s.settle();
  assert.equal(s.text('title'), 'Nothing playing');
  await s.tap('play');
  assert.deepEqual([s.text('title'), s.text('phase')], ['Market day', 'loading']);
  phone.apply({ op: 'ready', duration: 605 });
  await s.settle();
  assert.equal(s.text('time'), '0:30 / 10:05');
  const before = s.answers;
  await s.pass(9000);
  assert.equal(s.text('time'), '0:39 / 10:05');
  assert.equal(s.answers, before, 'nine seconds and not a word');
  await s.pass(20_000);
  assert.equal(s.text('time'), '0:59 / 10:05');
  assert.ok(s.answers - before <= 6, `${s.answers - before} answers for two watchers in 29 s`);

  await s.tap('forward');
  assert.equal(s.text('time'), '1:29 / 10:05');
  await s.tap('fast');
  await s.pass(10_000);
  assert.equal(s.text('time'), '1:44 / 10:05');
  await s.tap('play');
  await s.pass(3000);
  assert.equal(s.text('time'), '1:44 / 10:05');
  await s.tap('next');
  assert.equal(s.text('title'), 'The ferry');
  await s.tap('sleep');
  await s.pass(1000);
  assert.match(s.text('time'), /sleep 0:59$/);
  await s.tap('stop');
  assert.equal(s.text('title'), 'Nothing playing');
  assert.equal(phone.did.at(-1).do, 'stop');
});

test('it plays on when the bundle is replaced, and the next one picks it up', opts, async () => {
  const phone = new AudioPhone();
  const bundle = await load();
  const first = new ScreenOn(bundle, phone);
  await first.settle();
  await first.tap('play');
  phone.apply({ op: 'ready', duration: 600 });
  await first.settle();
  phone.pass(60_000); // the screen is gone
  const second = new ScreenOn(bundle, phone);
  await second.settle();
  assert.deepEqual([second.text('title'), second.text('time')], ['Market day', '1:30 / 10:00']);
});

test('a screen that was quiet for long still hears the next change', opts, async () => {
  const phone = new AudioPhone();
  const s = new ScreenOn(await load(), phone);
  await s.settle();
  await s.tap('play');
  phone.apply({ op: 'ready', duration: 600 });
  await s.settle();
  await s.tap('play');
  await s.pass(300_000);
  phone.apply({ op: 'next' }); // from the lock screen
  await s.settle();
  assert.equal(s.text('title'), 'The ferry');
});

test('a place past a wrong length is kept', () => {
  const m = new AudioMachine();
  const [open] = m.apply({ op: 'load', items: [{ ...a, duration: 60 }], pos: 80, play: true }, 0);
  assert.equal(open.at, 80);
});

test('an app without the player gets the fallback, and is asked nothing', opts, async () => {
  const phone = new AudioPhone();
  const s = new ScreenOn(await load(), phone, ['link.open']);
  await s.settle();
  assert.equal(s.text('old'), 'Update the app to listen');
  assert.equal(s.answers, 0);
});

test('the phone refuses what is neither https nor the app\'s own', () => {
  const phone = new AudioPhone();
  const heard = [];
  phone.perform({ c: 'audio.load', _rid: 'r1', items: JSON.stringify([{ id: 'x', url: 'file:///etc/passwd' }]), play: 'true' }, (e) => heard.push(e));
  assert.equal(heard[0].ok, false);
  assert.equal(phone.machine.phase, 'idle');
});
