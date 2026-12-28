// What fails silently: a stream cut anywhere, marks that show or swallow words, and what a link may open.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInline, parseMarkdown } from '../parse.ts';

const text = (blocks) => JSON.stringify(blocks, (key, value) => (key === 'link' || key === 'image' ? undefined : value));
const SAMPLE = `# Plan for **Kyoto**

Take the *early* train, see [the timetable](https://example.com/a_(b)) and pay with \`IC card\`.

1. First
   - nested **bold** item
   - [x] booked
2. Second

> Quoted **words**
> go on

| Day | Cost |
| :-- | --: |
| Mon | ¥1,200 |

\`\`\`ts
const a = "**not bold**";
\`\`\`
Done ~~never~~ now.`;

test('a stream cut anywhere shows no loose marks and ends as the whole text', () => {
  for (let end = 1; end <= SAMPLE.length; end++) {
    const drawn = text(parseMarkdown(SAMPLE.slice(0, end), { streaming: true }));
    const outside = drawn.replace(/"text":"[^]*?"(?=[,}])/g, '').replaceAll('**not bold**', '');
    assert.ok(!/\*\*|~~|\]\(|\`/.test(outside.replace(/const a.*/, '')), `${end}: ${drawn.slice(-160)}`);
  }
  assert.deepEqual(parseMarkdown(SAMPLE, { streaming: true }), parseMarkdown(SAMPLE));
});

test('blocks keep their structure', () => {
  const [heading, paragraph, list, quote, table, code, last] = parseMarkdown(SAMPLE);
  assert.deepEqual(heading.runs, [{ v: 'Plan for ' }, { v: 'Kyoto', bold: true }]);
  assert.equal(paragraph.runs.find((run) => run.link).link, 'https://example.com/a_(b)');
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0].blocks[1].items[1].checked, true);
  assert.equal(quote.blocks[0].runs.length, 3);
  assert.deepEqual([table.align, table.rows.length], [['leading', 'trailing'], 1]);
  assert.equal(code.text, 'const a = "**not bold**";');
  assert.equal(last.runs[1].strike, true);
});

test('marks that are not marks stay in the text', () => {
  for (const plain of ['2 * 3 * 4', 'snake_case_name', '5 ** 2', 'a < b && c > d', '<b>tag</b>', '[1] and [2]', '~5 minutes']) {
    assert.deepEqual(parseInline(plain), [{ v: plain }]);
  }
  assert.deepEqual(parseInline('***both*** and **a *b* c**').map((run) => [run.v, !!run.bold, !!run.italic]), [
    ['both', true, true], [' and ', false, false], ['a ', true, false], ['b', true, true], [' c', true, false],
  ]);
});

test('hostile text takes no time', () => {
  for (const piece of ['*', '[', '`', '> ', '- ', '**a ', '![', '<', '| ', '_a']) {
    const started = Date.now();
    parseMarkdown(piece.repeat(4000), { streaming: true });
    assert.ok(Date.now() - started < 1500, `${JSON.stringify(piece)} took ${Date.now() - started} ms`);
  }
});
