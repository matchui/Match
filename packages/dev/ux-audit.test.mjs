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
