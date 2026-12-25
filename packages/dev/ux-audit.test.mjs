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
