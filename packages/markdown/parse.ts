// Markdown as blocks of runs: the parts of CommonMark and GitHub's dialect that people and models write (headings,
// nested lists, tasks, quotes, tables, fences, links). HTML is text here, never markup. With `streaming` the source may
// stop anywhere: what is open at the end counts as closed there, so half a `**word` is bold and shows no stars.

export type Run = {
  v: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  /** Where the words lead; as written, so check it before opening it. */
  link?: string;
  /** The run is a picture: its address. `v` says what it shows. */
  image?: string;
};
export type Align = 'leading' | 'center' | 'trailing';
export type Item = { checked?: boolean; blocks: Block[] };
export type Block =
  | { kind: 'heading'; level: number; runs: Run[] }
  | { kind: 'paragraph'; runs: Run[] }
  | { kind: 'quote'; blocks: Block[] }
  /** `start` is the first number; a bulleted list has none. */
  | { kind: 'list'; start?: number; items: Item[] }
  | { kind: 'table'; align: Align[]; head: Run[][]; rows: Run[][][] }
  /** `open`: the fence is not closed yet. */
  | { kind: 'code'; lang: string; text: string; open?: boolean }
  | { kind: 'rule' };
export type ParseOptions = { streaming?: boolean };

const MAX_NESTING = 8;
type Style = Omit<Run, 'v'>;

// ---- inside a line ----

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

/** The closing mark for one that opens at `from`: the same mark, not after a space and not in code. */
function closing(text: string, mark: string, from: number): number {
  for (let at = from; at < text.length; at++) {
    const char = text[at];
    if (char === '\\') at++;
    else if (char === '`') {
      const ticks = /^`+/.exec(text.slice(at))![0];
      const end = text.indexOf(ticks, at + ticks.length);
      if (end > 0) at = end + ticks.length - 1;
    } else if (text.startsWith(mark, at)) {
      let end = at;
      while (text[end] === mark[0]) end++;
      const run = end - at;
      const word = mark[0] === '_' && WORD.test(text[end] ?? '');
      // `*a **b** c*`: a longer run belongs to other marks unless it closes both.
      if (at > from && !/\s/.test(text[at - 1]) && !word && (run === mark.length || run >= 3)) return run >= 3 && mark.length === 1 ? end - 1 : at;
      at = end - 1;
    }
  }
  return -1;
}

/** `(address "title")` after a link's words. */
function target(text: string, from: number): { url: string; end: number } | null {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    if (text[at] === '(') depth++;
    else if (text[at] === ')' && --depth === 0) {
      const inside = text.slice(from + 1, at).trim();
      return { url: inside.replace(/\s+["'(].*$/, '').replace(/^<|>$/g, ''), end: at + 1 };
    }
  }
  return null;
}

function bracket(text: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === '[') depth++;
    else if (text[at] === ']' && --depth === 0) return at;
  }
  return -1;
}

export function parseInline(text: string, options: ParseOptions = {}, style: Style = {}, depth = 0): Run[] {
  const runs: Run[] = [];
  let plain = '';
  const flush = () => {
    if (plain) runs.push({ v: plain, ...style });
    plain = '';
  };
  const { streaming } = options;
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    const rest = text.length - at;
    if (char === '\\' && PUNCTUATION.test(text[at + 1] ?? '')) {
      plain += text[at + 1];
      at += 2;
      continue;
    }
    if (char === '&') {
      const entity = /^&(\w{2,5}|#\d{2,6});/.exec(text.slice(at, at + 10));
      const code = entity && entity[1][0] === '#' ? Number(entity[1].slice(1)) : 0;
      const read = entity && (code ? (code <= 0x10ffff ? String.fromCodePoint(code) : undefined) : ENTITIES[entity[1]]);
      if (read) {
        plain += read;
        at += entity![0].length;
        continue;
      }
    }
    if (char === '`') {
      const ticks = /^`+/.exec(text.slice(at))![0];
      const end = text.indexOf(ticks, at + ticks.length);
      if (end >= 0 || (streaming && rest > ticks.length)) {
        flush();
        const inside = text.slice(at + ticks.length, end < 0 ? text.length : end);
        runs.push({ v: inside.replace(/^ (.*[^ ].*) $/, '$1'), ...style, code: true });
        at = end < 0 ? text.length : end + ticks.length;
        continue;
      }
      if (streaming) break;
      plain += ticks;
      at += ticks.length;
      continue;
    }
    if ((char === '[' || (char === '!' && text[at + 1] === '[')) && !style.link && depth < MAX_NESTING) {
      const image = char === '!';
      const open = at + (image ? 1 : 0);
      const close = bracket(text, open);
      const after = close < 0 ? null : text[close + 1] === '(' ? target(text, close + 1) : null;
      // Still being written: the words show at once, the link when its address is whole.
      const pending = streaming && !after && (close < 0 ? !text.slice(open).includes('\n') : close === text.length - 1 || text[close + 1] === '(');
      if (after || pending) {
        const words = text.slice(open + 1, close < 0 ? text.length : close);
        flush();
        if (image) {
          if (after) runs.push({ v: words, ...style, image: after.url });
        } else runs.push(...parseInline(words, options, after ? { ...style, link: after.url } : style, depth + 1));
        at = after ? after.end : text.length;
        continue;
      }
    }
    if (char === '<') {
      const auto = /^<((?:https?:\/\/|mailto:)[^<>\s]+)>/.exec(text.slice(at));
      const newline = /^<br\s*\/?>/i.exec(text.slice(at));
      if (auto || newline) {
        if (auto) {
          flush();
          runs.push({ v: auto[1].replace(/^mailto:/, ''), ...style, link: auto[1] });
        } else plain += '\n';
        at += (auto ?? newline)![0].length;
        continue;
      }
    }
    if (char === 'h' && !style.link && !WORD.test(text[at - 1] ?? '')) {
      const bare = /^https?:\/\/[^\s<>`*|]+/.exec(text.slice(at));
      if (bare) {
        // The sentence's own punctuation is not part of the address.
        let url = bare[0].replace(/[.,;:!?'"]+$/, '');
        if (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
        flush();
        runs.push({ v: url, ...style, link: url });
        at += url.length;
        continue;
      }
    }
    if ((char === '*' || char === '_' || char === '~') && depth < MAX_NESTING) {
      let length = 1;
      while (text[at + length] === char) length++;
      const next = text[at + length];
      const opens = next !== undefined && !/\s/.test(next) && !(char === '_' && WORD.test(text[at - 1] ?? ''));
      const mark = char === '~' ? (length === 2 ? '~~' : '') : char.repeat(Math.min(length, 2));
      if (opens && mark) {
        const both = char !== '~' && length >= 3;
        const seek = both ? char.repeat(3) : mark;
        let end = closing(text, seek, at + seek.length);
        const size = seek.length;
        if (end < 0 && streaming && !(char === '*' && /\d/.test(next) && /[\d ]/.test(text[at - 1] ?? ' '))) end = text.length;
        if (end >= 0) {
          flush();
          const inner: Style = char === '~' ? { ...style, strike: true } : { ...style, ...(both || size === 2 ? { bold: true } : {}), ...(both || size === 1 ? { italic: true } : {}) };
          // At the end of a stream the closing marks may be half there.
          const inside = text.slice(at + size, end);
          runs.push(...parseInline(end === text.length ? inside.replace(/[*_~]+$/, '') : inside, options, inner, depth + 1));
          at = end === text.length ? end : end + size;
          continue;
        }
      }
      // Marks at the very end of a stream are about to open or close something.
      if (streaming && next === undefined && depth === 0) break;
      plain += char.repeat(length);
      at += length;
      continue;
    }
    plain += char;
    at++;
  }
  flush();
  return runs;
}

// ---- lines into blocks ----

const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const ITEM = /^( *)([-*+•]|\d{1,9}[.)])(?:(\s+)(.*)|)$/;
const QUOTE = /^ {0,3}> ?/;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;

function cells(line: string): string[] {
  const made: string[] = [''];
  const text = line.trim().replace(/^\|/, '');
  let code = false;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '\\' && text[at + 1] === '|') made[made.length - 1] += text[++at];
    else if (text[at] === '|' && !code) made.push('');
    else {
      if (text[at] === '`') code = !code && text.indexOf('`', at + 1) > 0;
      made[made.length - 1] += text[at];
    }
  }
  if (made.length > 1 && !made[made.length - 1].trim()) made.pop();
  return made.map((cell) => cell.trim());
}

export function parseMarkdown(source: string, options: ParseOptions = {}): Block[] {
  return blocksOf(source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), options, 0);
}

function blocksOf(lines: string[], options: ParseOptions, depth: number): Block[] {
  const blocks: Block[] = [];
  let words: string[] = [];
  // Only the last words of a stream can be unfinished.
  const inline = (text: string, last: boolean) => parseInline(text, last ? options : {});
  const flush = (last = false) => {
    if (words.length) {
      // Two spaces or a backslash at the end of a line break it; other line ends are spaces.
      const text = words.map((line, at) => (at === words.length - 1 ? line.trim() : / {2}$|\\$/.test(line) ? line.trim().replace(/\\$/, '') + '\n' : line.trim() + ' ')).join('');
      const runs = inline(text, last);
      if (runs.length) blocks.push({ kind: 'paragraph', runs });
    }
    words = [];
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const lastLine = at === lines.length - 1;
    if (!line.trim()) {
      flush();
      at++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const close = new RegExp(`^ {0,3}${fence[2][0]}{${fence[2].length},}\\s*$`);
      const text: string[] = [];
      let closed = false;
      for (at++; at < lines.length && !closed; at++) {
        if (close.test(lines[at])) closed = true;
        else text.push(lines[at].slice(Math.min(fence[1].length, indentOf(lines[at]))));
      }
      // The first ticks of the closing fence are not code.
      if (!closed && options.streaming && /^ {0,3}(`{1,2}|~{1,2})$/.test(text[text.length - 1] ?? '')) text.pop();
      blocks.push({ kind: 'code', lang: fence[3], text: text.join('\n'), ...(closed ? {} : { open: true }) });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const runs = inline(heading[2] ?? '', lastLine);
      if (runs.length) blocks.push({ kind: 'heading', level: heading[1].length, runs });
      at++;
      continue;
    }
    // Words underlined with === or --- are a heading.
    const under = words.length === 1 ? /^ {0,3}(=+|-{2,})\s*$/.exec(line) : null;
    if (under && !(lastLine && options.streaming)) {
      blocks.push({ kind: 'heading', level: under[1][0] === '=' ? 1 : 2, runs: inline(words[0].trim(), false) });
      words = [];
      at++;
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ kind: 'rule' });
      at++;
      continue;
    }
    if (QUOTE.test(line) && depth < MAX_NESTING) {
      flush();
      const inside: string[] = [];
      for (; at < lines.length && lines[at].trim() && (QUOTE.test(lines[at]) || !starts(lines[at])); at++) inside.push(lines[at].replace(QUOTE, ''));
      blocks.push({ kind: 'quote', blocks: blocksOf(inside, at === lines.length ? options : {}, depth + 1) });
      continue;
    }
    const item = ITEM.exec(line);
    // A number other than 1 in the middle of a sentence is not a list ("in\n2024. That year").
    if (item && depth < MAX_NESTING && !(words.length && /^\d/.test(item[2]) && !/^1[.)]/.test(item[2]))) {
      flush();
      at = list(lines, at, blocks, options, depth);
      continue;
    }
    if (line.includes('|') && DELIMITER.test(lines[at + 1] ?? '') && cells(line).length === cells(lines[at + 1]).length) {
      flush();
      const align = cells(lines[at + 1]).map((cell): Align => (/^:.*:$/.test(cell) ? 'center' : cell.endsWith(':') ? 'trailing' : 'leading'));
      const head = cells(line).map((cell) => inline(cell, false));
      const rows: Run[][][] = [];
      for (at += 2; at < lines.length && lines[at].includes('|') && lines[at].trim(); at++) {
        const row = cells(lines[at]);
        rows.push(align.map((_, column) => inline(row[column] ?? '', at === lines.length - 1)));
      }
      blocks.push({ kind: 'table', align, head, rows });
      continue;
    }
    // A table's first line waits for the second, and a mark for what it marks.
    if (options.streaming && lastLine && !words.length && /^\s*(\|.*|[-*+]|\d{1,3}[.)]?|#{1,6}|`{1,2}|~{1,2})$/.test(line)) break;
    if (options.streaming && at === lines.length - 2 && !words.length && /^\s*\|/.test(line) && /^[\s|:-]*$/.test(lines[at + 1])) break;
    words.push(line);
    at++;
  }
  flush(true);
  return blocks;
}

/** Whether a line begins something of its own rather than going on with the paragraph before it. */
const starts = (line: string) => HEADING.test(line) || RULE.test(line) || FENCE.test(line) || ITEM.test(line) || QUOTE.test(line);

function list(lines: string[], from: number, blocks: Block[], options: ParseOptions, depth: number): number {
  const first = ITEM.exec(lines[from])!;
  const ordered = /\d/.test(first[2]);
  const base = first[1].length;
  const items: Item[] = [];
  let at = from;
  while (at < lines.length) {
    const item = ITEM.exec(lines[at]);
    if (!item || item[1].length > base + 1 || item[1].length < base || /\d/.test(item[2]) !== ordered || RULE.test(lines[at])) break;
    const inside = [item[4] ?? ''];
    const width = base + item[2].length + Math.min(4, item[3]?.length ?? 1);
    let blank = false;
    for (at++; at < lines.length; at++) {
      const line = lines[at];
      if (!line.trim()) {
        blank = true;
        inside.push('');
        continue;
      }
      const indent = indentOf(line);
      // Models indent nested items by two spaces whatever the mark's width.
      if (indent >= Math.min(width, base + 2)) inside.push(line.slice(Math.min(indent, width)));
      else if (!blank && !starts(line)) inside.push(line);
      else break;
      blank = false;
    }
    while (inside.length > 1 && !inside[inside.length - 1]) inside.pop();
    const task = /^\[([ xX])\](?:\s+|$)/.exec(inside[0]);
    if (task) inside[0] = inside[0].slice(task[0].length);
    items.push({ ...(task ? { checked: task[1] !== ' ' } : {}), blocks: blocksOf(inside, at === lines.length ? options : {}, depth + 1) });
  }
  blocks.push({ kind: 'list', ...(ordered ? { start: parseInt(first[2], 10) } : {}), items });
  return at;
}
