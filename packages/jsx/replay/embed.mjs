#!/usr/bin/env node
// Copies redact.js into the two phones' sources: node packages/jsx/replay/embed.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const at = (p) => path.resolve(here, '../..', p);
// The comments stay behind: nobody reads them on a phone.
const code = fs.readFileSync(path.join(here, 'redact.js'), 'utf8').split('\n')
  .filter((l) => !/^\s*(\/\/|\/\*\*|\*)/.test(l)).join('\n');
if (code.includes('$') || code.includes('"""')) throw new Error('redact.js: no dollar sign and no triple quote, which Kotlin and Swift would read');
const says = '// Made from packages/jsx/replay/redact.js by embed.mjs. Change that file, not this one.';
export const files = {
  [at('ios/MatchUIKit/MURedactor.swift')]: `${says}\n\nenum MURedactor {\n    static let code = #"""\n${code}"""#\n}\n`,
  [at('android/src/main/kotlin/match/MatchRedactor.kt')]: `package match\n\n${says}\n\ninternal const val MATCH_REDACTOR = """${code}"""\n`,
};
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, text] of Object.entries(files)) {
    if (process.argv.includes('--check')) {
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`STALE: ${file}`); process.exitCode = 1; }
    } else fs.writeFileSync(file, text);
  }
}
