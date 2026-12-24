// A report's replay, from the phone's tape to the same failure here (needs cargo; skipped without it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readReplay, runReplay } from './replay.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skip = spawnSync('cargo', ['--version']).status === 0 ? false : 'no cargo';
/** A list whose rows open; a row without an owner fails. */
export const screen = (fixed = false) => `/*match-built:1797100000*/
globalThis.__matchBundle={id:"trips",createSession:function(){var f={trips:[]},open=null,ms=0;return {
update:function(j){f=JSON.parse(j);return true},setConfig:function(k,v){return true},commandsJson:function(){return "[]"},
tap:function(a,x){var t=(f.trips||[]).filter(function(t){return "@row-"+t.id===a})[0];if(!t)return false;open=t;return true},
advance:function(m){ms+=m;return true},event:function(j){return JSON.parse(j).e==="ping"},
screenJson:function(p){return JSON.stringify({v:1,ms:ms,body:open?[{t:"text",v:open.status==="done"?"done":${fixed ? '(open.owner?open.owner.name:"nobody")' : 'open.owner.name'}}]:f.trips.map(function(t){return {t:"row",id:"row-"+t.id}})})}}}};`;
const tape = {
  id: 'trips', part: '', weeks: 40, keep: [], cut: false, code: screen(), error: "cannot read property 'name' of null",
  steps: [
    ['config', 'locale', '"th"'],
    ['facts', JSON.stringify({ trips: [{ id: 'a1b2c3', status: 'done', owner: { name: 'Anna Lindqvist' } }, { id: 'd4e5f6', status: 'open', owner: null }] })],
    ['tap', '@row-a1b2c3', ''], ['advance', 1500], ['event', '{"e":"ping"}'], ['tap', '@row-d4e5f6', ''],
  ],
};
function masked() {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(here, '../jsx/replay/redact.js'), 'utf8'), ctx);
  return ctx.__matchBundle.createSession().screenJson(JSON.stringify(tape));
}

test('a masked replay fails where the phone failed, and runs through once the screen is fixed', { skip }, async () => {
  const text = masked();
  assert.ok(!/Anna|Lindqvist|a1b2c3|d4e5f6/.test(text));
  const replay = readReplay(JSON.stringify({ matchReplay: text }));
  const before = await runReplay(screen(), replay);
  assert.equal(before.failed, 5);
  assert.ok(before.steps.slice(0, 5).every((s) => s.ok), JSON.stringify(before.steps));
  const after = await runReplay(screen(true), replay);
  assert.equal(after.failed, -1);
  assert.deepEqual(after.screen.body, [{ t: 'text', v: 'nobody' }]);
  assert.equal(after.screen.ms, 1500);
});

test('match replay says where, and keeps a fixed one as a fixture case', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-replay-'));
  fs.writeFileSync(path.join(root, 'match.config.json'), '{"name":"t"}');
  fs.mkdirSync(path.join(root, 'Shared/match-bundles'), { recursive: true });
  const bundle = path.join(root, 'Shared/match-bundles/trips.js');
  const r = JSON.parse(masked());
  r.steps = r.steps.filter((s) => s[0] !== 'advance'); // a case has no clock before a tap
  fs.writeFileSync(path.join(root, 'r.json'), JSON.stringify(r));
  const run = (...a) => { const p = spawnSync(process.execPath, [path.join(here, 'replay.mjs'), 'r.json', ...a], { cwd: root, encoding: 'utf8' }); return { code: p.status, out: p.stdout + p.stderr }; };
  fs.writeFileSync(bundle, screen());
  const bad = run('--write', 'no_owner');
  assert.match(bad.out, /fails at step 5/);
  assert.equal(bad.code, 2);
  fs.writeFileSync(bundle, screen(true));
  const good = run('--write', 'no_owner');
  assert.equal(good.code, 0, good.out);
  const [c] = JSON.parse(fs.readFileSync(path.join(root, 'Tests/match-fixtures/trips.json'), 'utf8'));
  assert.equal(c.name, 'no_owner');
  assert.equal(c.taps.length, 2);
  assert.match(run('--write', 'no_owner').out, /already has a case/);
});

test('what is not a replay is refused', () => {
  for (const bad of ['{}', '{"v":1,"screen":"../x","steps":[]}', '{"v":2,"screen":"x","steps":[]}']) assert.throws(() => readReplay(bad), /not a replay/);
});
