import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { liveRevision, startDevServer } from './dev-server.mjs';

test('live reload ignores only the generated build timestamp', () => {
  const a = '/*match-built:123*/\n';
  const b = '/*match-built:456*/\n';
  const code = 'const label = "海拔";';
  assert.equal(liveRevision(a + code), liveRevision(b + code));
  assert.notEqual(liveRevision(a + code), liveRevision(b + code + 'show(label)'));
  assert.notEqual(liveRevision(code + a), liveRevision(code + b));
});

test('an app reaches only its own project: no other app loads its screens or fills its feedback inbox', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-dev-'));
  fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify({ ios: { bundleId: 'com.a.app' }, android: { applicationId: 'com.a.droid' } }));
  fs.mkdirSync(path.join(root, 'out'));
  fs.writeFileSync(path.join(root, 'out/home.js'), 'home');
  const server = startDevServer({ root, bundlesDir: 'out', buildCmd: [process.execPath, '-e', '0'], watch: [], port: 0 });
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (bundleId) => (await fetch(`${base}/feedback/v1/fb_dev`, { method: 'POST', body: JSON.stringify({ text: 'x', device: { bundleId } }) })).status;
  const load = async (app) => (await fetch(`${base}/bundle/home`, { headers: { 'x-match-app': app } })).status;
  assert.deepEqual([await send('com.b.app'), await send(undefined), await load('com.b.app')], [421, 421, 421]);
  assert.equal(fs.readdirSync(path.join(root, '.match-dev/feedback')).length, 0);
  assert.deepEqual([await send('com.a.app'), await send('com.a.droid'), await load('com.a.app')], [201, 201, 200]);
  assert.equal(fs.readdirSync(path.join(root, '.match-dev/feedback')).length, 2);
});
