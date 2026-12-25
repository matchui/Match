import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { files } from '../replay/embed.mjs';

const source = fs.readFileSync(new URL('../replay/redact.js', import.meta.url), 'utf8');
function redact(tape) {
  const ctx = vm.createContext({});
  vm.runInContext(source, ctx);
  return JSON.parse(ctx.__matchBundle.createSession().screenJson(JSON.stringify({ id: 'trips', part: '', steps: [], ...tape })));
}
const code = '/*match-built:1797100000*/\nglobalThis.__matchBundle={id:"trips",r(f){f.trips.map(t=>t.status==="recording"?t.name:t.owner.email);f.count;f.atMs;f.lat;f.password;f.birthday;f.phone;f.startedAt;f.km;f.note;f.none;f.ok;const help=1,time=2,name=3}}';
const facts = (f, more = {}) => redact({ code, steps: [['facts', JSON.stringify(f)]], ...more }).steps[0][1];


const secrets = ['Anna Lindqvist', 'anna@lindqvist.se', '0812345678', 'สมชาย ใจดี', '13.756331', '100.501762', '1990-05-12', 'hunter2', 'I need help with my time in name', 'https://cdn.x.com/u/anna.jpg?sig=abc', '1103700123456', '1734567890',
  '2026-12-24 Dinner with Anna Lindqvist, call 0812345678', '2026-12-24T10:30 Anna', '48213'];
const person = {
  trips: [{ id: 'trip-9f3a', name: 'Anna Lindqvist', status: 'recording', owner: { email: 'anna@lindqvist.se' }, photo: secrets[9] }],
  phone: '0812345678', who: 'สมชาย ใจดี', lat: 13.756331, lng: 100.501762, birthday: '1990-05-12', password: 'hunter2', note: secrets[8],
  nationalId: 1103700123456, tel: 1734567890, to: 1734567890, 'anna@lindqvist.se': 1, plan: secrets[12], when: secrets[13], vegetarian: true, children: 3,
};
const steps = [
  ['config', 'data', JSON.stringify({ rows: [person] })], ['facts', JSON.stringify(person)],
  ['tap', '@row-trip-9f3a', 'trip-9f3a'], ['tap', '@note', secrets[8]], ['tap', '@password', 'correct horse'], ['tap', '@note', 'Anna Lindqvist called'], ['tap', '@note', 'help'], ['tap', '@note', secrets[12]],
  ['event', JSON.stringify({ e: 'place.found', name: 'Anna Lindqvist', lat: 13.756331 })],
  ['config', 'host', JSON.stringify({ v: 1, caps: ['share.sheet'], subject: { id: 'trip-9f3a', name: 'Anna Lindqvist' } })],
];

test('masked: nothing a person wrote or is known by is left, wherever it is', () => {
  const out = redact({ code, steps, error: "TypeError: Cannot read properties of undefined (reading 'Anna Lindqvist') bad code 48213" });
  const text = JSON.stringify(out);
  assert.equal(out.masked, true);
  for (const s of [...secrets, 'Anna', 'Lindqvist', 'lindqvist', 'horse', 'trip-9f3a', '9f3a', 'called', 'need', 'Dinner', 'help', 'recording', 'place.found']) assert.ok(!text.includes(s), `${s} in ${text}`);
  assert.match(out.error, /^TypeError: Cannot read properties of undefined \(reading '/);
  assert.deepEqual(out.steps.at(-1)[2].caps, ['share.sheet'], 'what the app can do is no secret');
});

test('masked: words, numbers and answers of every kind, also those the code knows', () => {
  const o = facts({ status: 'recording', name: 'Jo', note: '', none: null, ok: true, count: 3, km: 12.5, code: 'AB-12 cd', who: 'สมชาย', startedAt: 1797100000, date: '2026-12-24T10:30:00Z', day: '1990-05-12' });
  assert.deepEqual([o.status, o.name, o.note, o.none, o.ok, o.count, o.km, o.startedAt], ['xxxxxxxxx', 'Xx', '', null, false, 0, 0, 0]);
  const at = Object.values(o);
  assert.ok(at.includes('XX-00 xx') && at.some((v) => /^ก+$/.test(v)));
  assert.ok(at.includes('2000-01-01T00:00:00Z') && at.includes('2000-01-01'), 'a date stays one that can be read');
});

test('masked: a code typed digit by digit says nothing, not even which digits are the same', () => {
  const r = redact({ code, steps: [['facts', '{"count":[4,8,1,4],"name":["4","8"]}'], ...['4', '8', '1', '4'].map((n) => ['tap', '@digit', n]), ['tap', '@key-8', '']] });
  assert.deepEqual(r.steps[0][1], { count: [0, 0, 0, 0], name: ['0', '0'] });
  assert.deepEqual(r.steps.slice(1, 5).map((s) => s[2]), ['0', '0', '0', '0']);
  assert.ok(!/[1-9]/.test(r.steps[5][1]));
});

test('masked: the same text has the same mask, so a tapped row is still found; different ones never share one', () => {
  const names = Array.from({ length: 900 }, (_, i) => 'n' + String(i).padStart(3, '0'));
  const o = facts({ trips: names.map((name) => ({ name })) });
  assert.equal(new Set(o.trips.map((t) => t.name)).size, 900);
  const r = redact({ code, steps: [['facts', JSON.stringify({ trips: [{ name: 'trip-9f3a' }] })], ['tap', '@row-trip-9f3a', 'trip-9f3a'], ['tap', '@x', '{"id":"trip-9f3a"}']] });
  const id = r.steps[0][1].trips[0].name;
  assert.equal(r.steps[1][2], id);
  assert.ok(r.steps[1][1].endsWith(id));
  assert.ok(r.steps[2][2].includes(id));
});

test('with the values, when the person chose so: all of them, but never a password', () => {
  const out = redact({ code, steps, error: 'no trip-9f3a', state: true });
  assert.equal(out.masked, false);
  assert.deepEqual(out.steps[1][1], { ...person, password: '********' });
  assert.deepEqual(out.steps[2], ['tap', '@row-trip-9f3a', 'trip-9f3a']);
  assert.deepEqual(out.steps[4], ['tap', '@password', '********']);
  assert.equal(out.error, 'no trip-9f3a');
  assert.ok(!JSON.stringify(out).includes('hunter2'));
  const more = redact({ code, state: true, steps: [['facts', '{"apiKey":"k1","user":{"access_token":"k2","pin":4815},"mapping":"m"}'], ['tap', '@pin-4', '4'], ['tap', '@x', '{"passcode":"9"}']] });
  assert.deepEqual(more.steps, [['facts', { apiKey: '********', user: { access_token: '********', pin: 0 }, mapping: 'm' }], ['tap', '@pin-0', '********'], ['tap', '@x', '{"passcode":"********"}']]);
});

test('only a plain yes sends the values', () => {
  for (const state of [undefined, null, false, 0, 1, 'true', {}]) assert.equal(redact({ code, steps, state }).masked, true, String(state));
});

test('a request finds its answer, and a step that cannot be read is left out, not sent as it was', () => {
  const r = redact({ code, steps: [['event', '{"e":"@reply","id":"r12","ok":true,"data":"Anna"}'], ['facts', '{"name":"Anna'], ['tap', '@a', '']] });
  assert.deepEqual([r.steps[0][1].id, r.steps[0][1].ok], ['r12', true]);
  assert.equal(r.steps.length, 2);
  assert.equal(r.cut, true);
  assert.ok(!JSON.stringify(r).includes('Anna'));
});

test('the phones carry this file', () => {
  for (const [file, text] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), text, `${file}: run node packages/jsx/replay/embed.mjs`);
});
