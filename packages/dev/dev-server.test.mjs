import assert from 'node:assert/strict';
import test from 'node:test';
import { liveRevision } from './dev-server.mjs';

test('live reload ignores only the generated build timestamp', () => {
  const a = '/*match-built:123*/\n';
  const b = '/*match-built:456*/\n';
  const code = 'const label = "海拔";';
  assert.equal(liveRevision(a + code), liveRevision(b + code));
  assert.notEqual(liveRevision(a + code), liveRevision(b + code + 'show(label)'));
  assert.notEqual(liveRevision(code + a), liveRevision(code + b));
});
