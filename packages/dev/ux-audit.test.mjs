import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyInteractiveExits } from './ux-audit.mjs';

function cover(canClose) {
  return { createSession() {
    let opened = false, closed = false;
    return {
      update() {},
      screenJson: () => JSON.stringify(closed ? {} : {
        sheet: { id: 'preview', cv: true, body: [{ a: opened ? 'exit' : 'tools' }] },
      }),
      commandsJson: () => '[]',
      tap(a) {
        if (a === 'tools') opened = true;
        if (opened && a === 'exit' && canClose) closed = true;
      },
    };
  } };
}

test('a collapsed toolbar must actually lead to a working exit', () => {
  assert.deepEqual(verifyInteractiveExits(cover(true)), []);
  assert.equal(verifyInteractiveExits(cover(false))[0].rule, 'sheet-unexitable');
});

test('floating-chrome finds bars that content stops at, and leaves floating ones and cards alone', async () => {
  const { floatingIssues } = await import('../jsx/floating.mjs');
  const thread = { t: 'list', dir: 'sv', id: 'thread', flex: 1, c: [] };
  const composer = { t: 'stack', dir: 'h', c: [{ t: 'input', id: 'draft' }] };
  const found = (screen) => floatingIssues({ lay: 'fit', ...screen }).length;
  assert.equal(found({ body: [thread, composer] }), 1);
  assert.equal(found({ body: [{ t: 'stack', c: [composer, thread, composer] }] }), 2);
  assert.equal(found({ body: [{ t: 'stack', py: 12, c: [thread] }] }), 1);
  assert.equal(found({ body: [thread], foot: [{ t: 'stack', bg: 'background', c: [composer] }] }), 1);
  assert.equal(found({ body: [thread], foot: [{ ...composer, sf: 'glass', r: 26 }] }), 0);
  assert.equal(found({ body: [{ t: 'stack', r: 16, c: [thread, composer] }] }), 0);
  assert.equal(found({ body: [{ t: 'stack', dir: 'h', c: [thread, composer] }] }), 0);
});

test('viewport-tools keeps controls out of fullscreen media flow and permits a separate fold region', async () => {
  const { auditScreenUX } = await import('./ux-audit.mjs');
  const viewer = { t: 'stack', gs: { p: [1, 6] }, dir: 'z', c: [
    { t: 'slot', box: [360, 400] },
    { t: 'stack', ht: false, c: [{ t: 'canvas', h: 400 }] },
  ] };
  const dock = { t: 'row', c: [{ a: 'close' }] };
  const screen = { sheet: { id: 'board', cv: true, dismiss: 'close', body: [viewer, dock] } };
  assert.equal(auditScreenUX(screen).errors[0].rule, 'viewport-tools');
  assert.deepEqual(auditScreenUX(screen, { w: 360, h: 844, fold: { x: 0, y: 410, w: 360, h: 24 } }).errors, []);
  screen.sheet.body = [{ t: 'stack', dir: 'z', c: [viewer, dock] }];
  assert.deepEqual(auditScreenUX(screen).errors, []);
});
