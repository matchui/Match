// Match's own tools are type-checked too: a misspelt option in a checker makes it check nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** Match has no dependencies of its own: TypeScript and Node's types come from the app around it. */
const modules = [root, path.dirname(root), path.join(path.dirname(root), 'web')].map((d) => path.join(d, 'node_modules'))
  .find((d) => fs.existsSync(path.join(d, 'typescript/bin/tsc')) && fs.existsSync(path.join(d, '@types/node')))

test('the tools compile', { skip: modules ? false : 'no TypeScript with @types/node next to Match' }, () => {
  const r = spawnSync(process.execPath, [path.join(modules, 'typescript/bin/tsc'), '-p', root, '--pretty', 'false', '--typeRoots', path.join(modules, '@types')], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
