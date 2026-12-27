import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('a fresh worktree finds Playwright via the configured shared JSX tools directory', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match worktree '))
  const old = process.env.MATCH_APP_ROOT
  t.after(() => {
    if (old === undefined) delete process.env.MATCH_APP_ROOT
    else process.env.MATCH_APP_ROOT = old
    fs.rmSync(dir, { recursive: true, force: true })
  })
  process.env.MATCH_APP_ROOT = dir
  fs.writeFileSync(path.join(dir, 'match.config.json'), JSON.stringify({name:'test',esbuildSearchDirs:['tools']}))
  const dep = path.join(dir, 'tools/node_modules/playwright-core')
  fs.mkdirSync(dep, {recursive:true})
  fs.writeFileSync(path.join(dep,'index.js'), 'module.exports={chromium:"shared"}')
  const {loadPlaywright} = await import('./fast-render.mjs')
  assert.equal(loadPlaywright().chromium,'shared')
})
