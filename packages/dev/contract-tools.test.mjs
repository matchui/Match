import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scaffoldBatch } from './scaffold.mjs';

const cli = fileURLToPath(new URL('../../bin/match.mjs', import.meta.url));

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => fs.writeFileSync(path.join(root, file), JSON.stringify(value));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, MATCH_APP_ROOT: root },
  });
  write('match.config.json', {
    schema: 'schema.json', vectors: 'trees', vectorBaseline: 'baseline.json',
    i18n: { catalog: 'strings.json' },
    codegen: { factsTypes: 'types/facts.d.ts', extraFacts: [{ id: 'custom', prefix: 'custom' }] },
  });
  return { root, write, run };
}

test('facts uses app paths, extra screens and nested records, and check never writes', t => {
  const { root, write, run } = project(t);
  const schema = { screens: [], customFacts: [{ key: 'rows', type: 'list', fields: [{ key: 'value', type: 'num' }] }] };
  write('schema.json', schema);
  const target = path.join(root, 'types/facts.d.ts');
  assert.notEqual(run('facts', '--check').status, 0);
  assert.ok(!fs.existsSync(target));
  assert.equal(run('facts').status, 0);
  const before = fs.readFileSync(target, 'utf8');
  assert.match(before, /"custom".*"rows".*Array<.*"value", number/);
  assert.equal(run('facts', '--check').status, 0);
  schema.customFacts.push(/** @type {any} */ ({ key: 'label', type: 'text' }));
  write('schema.json', schema);
  assert.match(run('facts', '--check').stderr, /Stale JSX facts/);
  schema.customFacts.push(/** @type {any} */ ({ key: 'label', type: 'flag' }));
  write('schema.json', schema);
  assert.match(run('facts').stderr, /duplicate key/);
  assert.equal(fs.readFileSync(target, 'utf8'), before);
});

test('scaffolding a custom screen consumes its generated contract', t => {
  const { root, write } = project(t);
  write('schema.json', { screens: [] });
  scaffoldBatch(root, [{ id: 'detail', facts: [{ key: 'count', type: 'count' }] }], {
    schemaPath: path.join(root, 'schema.json'), factsTypes: path.join(root, 'types/facts.d.ts'),
  });
  const source = fs.readFileSync(path.join(root, 'match-screens/screens/detail/index.tsx'), 'utf8');
  assert.match(source, /from '\.\.\/\.\.\/\.\.\/types\/facts'/);
  assert.match(source, /ScreenFacts<'detail'>/);
  assert.doesNotMatch(source, /facts.ready/);
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'Tests/match-fixtures/detail.json'), 'utf8'));
  assert.deepEqual(fixture.cases, [{ name: 'ready', facts: {} }]);
  assert.match(fs.readFileSync(path.join(root, 'types/facts.d.ts'), 'utf8'), /"count", number/);
});

test('lint-vectors checks catalog keys and ids and protects the full baseline', t => {
  const { root, write, run } = project(t);
  fs.mkdirSync(path.join(root, 'trees'));
  write('strings.json', { strings: {} });
  write('trees/bad.json', { screen: 'bad', cases: [{ screen: { body: [
    { id: 'dup', t: 'text', k: 'missing' }, { id: 'dup', t: 'stack' },
  ] } }] });
  const errors = run('lint-vectors').stderr;
  assert.match(errors, /bad missing-key missing/);
  assert.match(errors, /bad dup-id dup/);
  assert.equal(run('lint-vectors', '--write-baseline').status, 0);
  assert.equal(run('lint-vectors', 'bad').status, 0);
  assert.notEqual(run('lint-vectors', 'bad', '--write-baseline').status, 0);
  assert.notEqual(run('lint-vectors', 'unknown').status, 0);
});
