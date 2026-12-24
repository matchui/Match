import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { files } from '../replay/embed.mjs';

const source = fs.readFileSync(new URL('../replay/redact.js', import.meta.url), 'utf8');
function redact(tape) {
  const ctx = vm.createContext({});
  vm.runInContext(source, ctx);
  return JSON.parse(ctx.__matchBundle.createSession().screenJson(JSON.stringify({ id: 'trips', part: '', weeks: 100, keep: [], steps: [], ...tape })));
}
const code = '/*match-built:1797100000*/\nglobalThis.__matchBundle={id:"trips",r(f){f.trips.map(t=>t.status==="recording"?t.name:t.owner.email);f.count;f.atMs;f.lat;f.password;f.birthday;f.phone;f.startedAt;f.km;f.note;f.none;f.ok;const help=1,time=2,name=3}}';
const facts = (f, more = {}) => redact({ code, steps: [['facts', JSON.stringify(f)]], ...more }).steps[0][1];

test('nothing a person wrote or is known by is left, wherever it is', () => {
  const secrets = ['Anna Lindqvist', 'anna@lindqvist.se', '0812345678', 'สมชาย ใจดี', '13.756331', '100.501762', '1990-05-12', 'hunter2', 'I need help with my time in name', 'https://cdn.x.com/u/anna.jpg?sig=abc', '1103700123456', '1734567890'];
  const f = {
    trips: [{ id: 'trip-9f3a', name: 'Anna Lindqvist', status: 'recording', owner: { email: 'anna@lindqvist.se' }, photo: secrets[9] }],
    phone: '0812345678', who: 'สมชาย ใจดี', lat: 13.756331, lng: 100.501762, birthday: '1990-05-12', password: 'hunter2', note: secrets[8],
    nationalId: 1103700123456, tel: 1734567890, 'anna@lindqvist.se': 1,
  };
  const out = redact({ code, error: "TypeError: Cannot read properties of undefined (reading 'Anna Lindqvist')", steps: [
    ['config', 'data', JSON.stringify({ rows: [f] })], ['facts', JSON.stringify(f)],
    ['tap', '@row-trip-9f3a', 'trip-9f3a'], ['tap', '@note', secrets[8]], ['tap', '@password', 'correct horse'], ['tap', '@note', 'Anna Lindqvist called'],
    ['event', JSON.stringify({ e: 'place.found', name: 'Anna Lindqvist', lat: 13.756331 })],
    ['config', 'host', JSON.stringify({ v: 1, caps: ['share.sheet'], subject: { id: 'trip-9f3a', name: 'Anna Lindqvist' } })],
  ] });
  const text = JSON.stringify(out);
  for (const s of [...secrets, 'Anna', 'Lindqvist', 'lindqvist', 'horse', 'trip-9f3a', '9f3a', 'called', 'need', 'example@']) assert.ok(!text.includes(s), `${s} in ${text}`);
  assert.match(out.error, /^TypeError: Cannot read properties of undefined \(reading '/);
  assert.deepEqual(out.steps.at(-1)[2].caps, ['share.sheet'], 'what the app can do is no secret');
});

test('what the screen depends on stays: words of its code, emptiness, length, script, counts', () => {
  const o = facts({ status: 'recording', name: 'Jo', note: '', none: null, ok: true, count: 3, km: 12.5, code: 'AB-12 cd', who: 'สมชาย', smile: '🎉🎉', list: [] });
  assert.equal(o.status, 'recording');
  assert.equal(o.name, 'Xx');
  assert.equal(o.note, '');
  assert.equal(o.ok, true);
  assert.equal(o.count, 3);
  assert.match(String(o.km), /^\d\d\.\d$/);
  const at = Object.values(o);
  assert.ok(at.includes('XX-00 xx') && at.includes(null) && at.some((v) => /^ก+$/.test(v)) && at.includes('🙂🙂'));
});

test('the same value has the same mask everywhere, and different ones never share one', () => {
  const names = Array.from({ length: 900 }, (_, i) => 'n' + String(i).padStart(3, '0'));
  const o = facts({ trips: names.map((name) => ({ name })), count: 1 });
  assert.equal(new Set(o.trips.map((t) => t.name)).size, 900);
  const nums = facts({ trips: Array.from({ length: 500 }, (_, i) => ({ km: 21 + i })) });
  assert.equal(new Set(nums.trips.map((t) => t.km)).size, 500);
  const r = redact({ code, steps: [['facts', JSON.stringify({ trips: [{ name: 'trip-9f3a' }] })], ['tap', '@row-trip-9f3a', 'trip-9f3a'], ['tap', '@x', '{"id":"trip-9f3a"}']] });
  const id = r.steps[0][1].trips[0].name;
  assert.equal(r.steps[1][2], id);
  assert.ok(r.steps[1][1].endsWith(id));
  assert.ok(r.steps[2][2].includes(id));
});

test('times move together by whole weeks; a birthday does not', () => {
  const o = facts({ atMs: 1797100000000, startedAt: 1797100000 - 60, date: '2026-12-24T10:30:00Z', birthday: '1990-05-12' });
  assert.equal(1797100000000 - o.atMs, 100 * 7 * 86400_000);
  assert.equal(o.atMs / 1000 - o.startedAt, 60);
  const day = Object.values(o).find((v) => /T00:00:00Z$/.test(v));
  assert.equal(new Date(day).getUTCDay(), new Date('2026-12-24').getUTCDay());
  assert.ok(o.birthday.startsWith('1970'));
});

test('an app can keep a field by name, but never a password', () => {
  const o = facts({ km: 12.56, password: 'hunter2' }, { keep: ['km', 'password'] });
  assert.deepEqual(o, { km: 12.56, password: '********' });
});

test('a request finds its answer, and a step that cannot be read is left out, not sent as it was', () => {
  const r = redact({ code, steps: [['event', '{"e":"@reply","id":"r12","ok":true,"data":"Anna"}'], ['facts', '{"name":"Anna'], ['tap', '@a', '']] });
  assert.equal(r.steps[0][1].id, 'r12');
  assert.equal(r.steps.length, 2);
  assert.equal(r.cut, true);
});

test('the phones carry this file', () => {
  for (const [file, text] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), text, `${file}: run node packages/jsx/replay/embed.mjs`);
});
