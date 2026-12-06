#!/usr/bin/env node
// Rebuild every file generated from the Match core: the schema (from the Rust
// tables, via the match_schema test) and the Swift/Kotlin types (codegen/build.mjs).
//
//   node match/packages/codegen/regen.mjs          regenerate
//   node match/packages/codegen/regen.mjs --stage  regenerate and git add them

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadMatchConfig } from '../config/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const cfg = loadMatchConfig()
const root = cfg.appRoot
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })

run('cargo', ['test', '--quiet', '--manifest-path', path.relative(root, cfg.rust.workspace), '-p', cfg.rust.corePackage, '--test', 'match_schema'], { NAV_MATCH_SCHEMA_WRITE: '1' })
run(process.execPath, [path.join(here, 'build.mjs')])
if (process.argv.includes('--stage')) {
  const schemaRel = path.relative(root, cfg.schema)
  const files = [schemaRel]
  run('git', ['add', '--', ...files.filter((f) => fs.existsSync(path.join(root, f)))])
}
