// Just enough colour to read code by: comments, text, numbers and the words most languages share.

export type Token = { v: string; kind?: 'comment' | 'string' | 'number' | 'keyword' };

const KEYWORDS = new Set(
  ('abstract and as async await break case catch class const continue def default defer delete do elif else end enum export extends false final finally fn for from func function guard if impl implements import in ' +
    'interface is lambda let loop match mod module mut namespace new nil none not null or package pass private protected protocol pub public raise return self static struct super switch then this throw throws trait true try ' +
    'type typeof undefined union use val var void when where while with yield None True False SELECT FROM WHERE INSERT UPDATE DELETE JOIN LEFT ORDER GROUP BY LIMIT CREATE TABLE INTO VALUES AND OR NOT NULL AS ON').split(' '),
);
const HASH = /^(py|python|rb|ruby|sh|bash|zsh|shell|yaml|yml|toml|r|perl|make|makefile|dockerfile|elixir)$/i;
const DASH = /^(sql|lua|haskell|hs|elm)$/i;
const PLAIN = /^(|text|txt|plain|plaintext|output|console|md|markdown|csv|log)$/i;

export function highlight(text: string, lang: string): Token[] {
  if (PLAIN.test(lang) || text.length > 20_000) return [{ v: text }];
  const comment = HASH.test(lang) ? '#[^\\n]*' : DASH.test(lang) ? '--[^\\n]*' : /^(html|xml|svg)$/i.test(lang) ? '<!--[\\s\\S]*?(?:-->|$)' : /^json$/i.test(lang) ? '(?!)' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
  const pattern = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?|\`(?:\\\\.|[^\`\\\\])*\`?)|(\\b\\d[\\w.]*\\b)|([A-Za-z_$][\\w$]*)`, 'g');
  const tokens: Token[] = [];
  const push = (v: string, kind?: Token['kind']) => {
    const before = tokens[tokens.length - 1];
    if (before && before.kind === kind) before.v += v;
    else if (v) tokens.push(kind ? { v, kind } : { v });
  };
  let at = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    push(text.slice(at, match.index));
    push(match[0], match[1] !== undefined ? 'comment' : match[2] !== undefined ? 'string' : match[3] !== undefined ? 'number' : KEYWORDS.has(match[0]) ? 'keyword' : undefined);
    at = match.index + match[0].length;
  }
  push(text.slice(at));
  return tokens;
}
