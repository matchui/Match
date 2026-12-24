// For a server's own tests only: checks every JSON answer an Express app gives against the schema.
// Load it before the tests, so that the app's code knows nothing of it and production never pays:
//
//   // test/api-hook.mjs
//   import express from 'express'
//   import { recordApi } from '…/api-recorder.mjs'
//   recordApi({ express, files: ['…/schema.json'] })
//
//   node --import ./test/api-hook.mjs --test test/*.test.js
//
// A process that gave a wrong answer prints it and ends with an error, so its test file fails.
// MATCH_API_SEEN=<dir>: also writes down which endpoints answered, for `checkApi`.
import fs from 'node:fs'
import path from 'node:path'
import { endpointFor, loadSchema, validate } from './api-schema.mjs'

export function recordApi({ express, files, report = console.error }) {
  const schema = loadSchema(files), problems = new Map(), seen = new Set()
  const send = express.response.send
  express.response.send = function (body) {
    if (typeof body === 'string' && /\bjson\b/.test(String(this.get('Content-Type') ?? '')) && !this.locals.matchApiSeen) {
      this.locals.matchApiSeen = true
      const { method, originalUrl } = this.req, e = endpointFor(schema, method, originalUrl)
      const type = !e || e.uncovered ? null : this.statusCode < 400 ? e.response : schema.error
      if (type) {
        seen.add(`${e.key} ${this.statusCode < 400 ? 'ok' : 'error'}`)
        for (const p of validate(schema, type, JSON.parse(body))) {
          const line = `${e.key} (${this.statusCode}): ${p}`
          problems.set(line, (problems.get(line) ?? 0) + 1)
        }
      }
    }
    return send.call(this, body)
  }
  process.on('exit', () => {
    const dir = process.env.MATCH_API_SEEN
    if (dir && seen.size) fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify([...seen]))
    if (!problems.size) return
    report(`API answers that do not match the schema:\n${[...problems].map(([p, n]) => `  ${p}${n > 1 ? `  (${n} times)` : ''}`).join('\n')}`)
    process.exitCode = 1
  })
  return { schema, problems, seen }
}
