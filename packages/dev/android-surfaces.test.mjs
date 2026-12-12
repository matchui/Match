import test from 'node:test'
import assert from 'node:assert/strict'
import { androidSurfaceIssues as lint } from './android-surfaces.mjs'

test('floating bottom windows leave a system navigation gap', () => {
  const dialog = 'fun present() { dialog.window?.let { w -> w.setGravity(Gravity.BOTTOM)\n w.setLayout(-1, ViewGroup.LayoutParams.WRAP_CONTENT) } }'
  assert.equal(lint(dialog)[0].rule, 'android-sheet-insets')
  assert.equal(lint(dialog.replace('ViewGroup.LayoutParams.WRAP_CONTENT', '-2')).length, 1)
  assert.deepEqual(lint(dialog.replace('ViewGroup.LayoutParams.WRAP_CONTENT', '-1')), [])
  assert.deepEqual(lint('dialog.setSheetContent(body, color)'), [])
  assert.deepEqual(lint('row.setGravity(Gravity.BOTTOM)\nrow.setLayout(-1, -2)'), [])
})

test('default chrome reserves ambient and spot shadow room on every edge', () => {
  const chrome = '{ c.elevationDp = 6f; c.marginH = 2f; c.marginT = 2f; c.marginB = 8f }'
  assert.equal(lint(chrome).filter(x => x.rule === 'android-shadow-room').length, 3)
  assert.deepEqual(lint(chrome.replace('6f', '2f')), [])
  assert.deepEqual(lint('// ' + chrome), [])
})
