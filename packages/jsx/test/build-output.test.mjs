import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../build.mjs', import.meta.url));

test('build and stale diagnostics name the configured or overridden output files relative to the app', t => {
  const root = fs.mkdtempSync(path.resolve('.match-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, content) => {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  };
  write('match.config.json', JSON.stringify({
    name: 'test', bundlesOut: 'build/match-bundles', esbuildSearchDirs: ['tools'],
  }));
  // Pass through an already compiled screen so the CLI test needs no esbuild installation.
  write('tools/node_modules/esbuild/index.cjs', `
    exports.build = ({ entryPoints }) => ({
      outputFiles: [{ text: require('node:fs').readFileSync(entryPoints[0], 'utf8') }]
    });
  `);
  write('tools/node_modules/esbuild/package.json', '{"main":"index.cjs"}');
  write('match-screens/screens/app001/index.tsx', `
    globalThis.__matchBundle = {
      id: 'app001', version: '1',
      createSession: () => ({ screenJson: () => '{"v":1,"body":[]}' })
    };
  `);
  const run = (...args) => spawnSync(process.execPath, [script, '--screen', 'app001', ...args], {
    cwd: root, env: { ...process.env, MATCH_APP_ROOT: root }, encoding: 'utf8',
  });

  for (const [dir, args] of [['build/match-bundles', []], ['custom', ['--out', path.join(root, 'custom')]]]) {
    const build = run(...args);
    assert.equal(build.status, 0, build.stderr);
    const bundle = path.join(dir, 'app001.js');
    const manifest = path.join(dir, 'manifest.json');
    for (const file of [bundle, manifest]) {
      assert.ok(fs.statSync(path.join(root, file)).isFile());
      write(file, 'stale');
    }
    assert.ok(build.stdout.includes(`built ${bundle} (`), build.stdout);
    assert.ok(build.stdout.includes(`wrote ${manifest}\n`), build.stdout);
    const check = run(...args, '--check');
    assert.equal(check.status, 1, check.stderr);
    assert.deepEqual(check.stderr.split('\n').filter(line => line.startsWith('STALE:')), [
      `STALE: ${bundle}`, `STALE: ${manifest}`,
    ]);
  }
});
