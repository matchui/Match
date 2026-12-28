import fs from 'node:fs';
import path from 'node:path';
import { FEEL_RULES } from '../jsx/native-feel.mjs';

const RULES = ['logo-header', 'native-button', 'native-choice', 'native-toggle', 'native-tab-bar', ...FEEL_RULES].join('|');

// A directive binds to the next opening tag's literal ID in this screen.
// No bundle metadata, file-wide suppression, or effect on safety/exit checks.
export function readNativeIgnores(screensDir, id) {
  const ignored = new Set();
  if (!screensDir || !/^[\w.-]+$/.test(id) || id === '..' || id === '.') return ignored;
  const dir = path.join(screensDir, id);
  if (!fs.existsSync(dir)) return ignored;
  for (const file of fs.readdirSync(dir, {recursive: true, withFileTypes: true})) {
    if (!file.isFile() || !/\.tsx?$/.test(file.name)) continue;
    const source = fs.readFileSync(path.join(file.parentPath ?? file.path, file.name), 'utf8');
    const directive = new RegExp(String.raw`^\s*(?:\{\s*)?\/\*\s*match-ignore\s+(${RULES})\s+--\s+([^*\n]+?)\s*\*\/\s*\}?\s*<[\w.]+\s+id\s*=\s*(['"])([\w.:-]+)\3`, 'gm');
    for (const [, rule, reason, , target] of source.matchAll(directive)) {
      if (reason.trim()) ignored.add(rule + ':' + target);
    }
  }
  return ignored;
}
