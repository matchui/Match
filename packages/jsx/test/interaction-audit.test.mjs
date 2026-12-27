import test from 'node:test';
import assert from 'node:assert/strict';
import { auditInteractions } from '../page-swap.mjs';
import { statusShift } from '../status-shift.mjs';

const row = { t: 'row', al: 'Open app', a: 'open' };
const notice = { t: 'stack', c: [{ t: 'text', v: 'Working…' }] };
const page = (...c) => ({ rf: 'refresh', body: [{ t: 'stack', c }] });
const idle = page(row);
const busy = page(notice, row);

function audit(first, change) {
  return auditInteractions({ createSession() {
    let screen = first;
    return {
      setConfig() {}, update: () => true, screenJson: () => JSON.stringify(screen),
      tap(a, value) { screen = change(a, value); },
    };
  } }, [{ name: 'projects' }]);
}

test('refresh inserting a nested status and its removal both move existing content', () => {
  const result = audit(idle, a => a === 'refresh' ? busy : idle);
  assert.match(result.shifts[0], /adds a status before "Open app".*projects.*Refresh/);
  assert.match(statusShift(busy, idle), /removes a status/);
  for (const key of ['sheet', 'pg']) {
    const wrap = p => ({ [key]: key === 'pg' ? [{ ...p, id: 'p' }] : { ...p, id: 's' } });
    assert.match(statusShift(wrap(idle), wrap(page({ t: 'progress' }, row))), /adds/);
  }
});

test('stable slots, navigation, overlays and trailing notices do not shift content', () => {
  assert.equal(statusShift(page({ t: 'stack', h: 40 }, row), busy), undefined);
  assert.equal(statusShift(idle, page(row, notice)), undefined);
  assert.equal(statusShift(idle, { ...busy, tab: 'other' }), undefined);
  assert.equal(statusShift(idle, { ...busy, pg: [{ id: 'new' }] }), undefined);
  const overlay = p => ({ body: [{ ...p.body[0], dir: 'z' }] });
  assert.equal(statusShift(overlay(idle), overlay(busy)), undefined);
  assert.equal(statusShift(idle, page({ t: 'input', id: 'search' }, row)), undefined);
});

test('typing catches a native editor switch in a pushed footer', () => {
  const screen = (v, kind) => ({ pg: [{ id: 'chat', foot: [
    { t: 'input', a: '@message', id: 'message', live: true, v, kind },
  ] }] });
  const start = screen('', 'text');
  const result = audit(start, (_, v) => screen(v, v.length > 30 ? 'multiline' : 'text'));
  assert.match(result.replacements[0], /message.*switches native controls/);
  assert.deepEqual(audit(start, (_, v) => screen(v, 'text')).replacements, []);
});

test('viewer tools float over the surface even when opened by a gallery tap', () => {
  const image = { t: 'slot', box: [390, 640] };
  const dock = { t: 'row', c: [{ t: 'button', a: 'fit' }] };
  const viewer = (body, foot = []) => ({ sheet: { cv: true, id: 'viewer', body, foot } });
  const go = s => audit(idle, () => s).viewports;
  assert.match(go(viewer([image, dock]))[0], /viewer.*Float/);
  assert.equal(go(viewer([image], [dock])).length, 1);
  assert.equal(go(viewer([{ t: 'stack', c: [dock, image] }])).length, 1);
  assert.deepEqual(go(viewer([{ t: 'stack', dir: 'z', c: [image, dock] }])), []);
  assert.deepEqual(go(viewer([{ t: 'image', w: 48, h: 48 }, dock])), []);
});

test('a quantity on a pushed page or sheet uses a native stepper', () => {
  const button = i => ({ t:'button', i, s:'glass' });
  const label = { t:'text', v:'Copies' };
  const pair = { t:'row', c:[button('minus'), { t:'stack', c:[{ t:'text', v:'12' }] }, button('plus')] };
  const fake = page({ t:'row', c:[label, pair] });
  for (const screen of [fake, {pg:[{...fake,id:'print'}]}, {sheet:fake}]) {
    assert.match(audit(screen, () => screen).settings[0], /Stepper.*Copies/);
  }
  for (const screen of [page(pair), page({ t:'row', c:[label, { t:'input', kind:'stepper', v:'12' }] })]) {
    assert.deepEqual(audit(screen, () => screen).settings, []);
  }
});
