# Markdown

Markdown drawn with Match's native text, rows and scrollers, including while it is still being written.

```tsx
import { Markdown } from 'match-jsx/markdown';

<Markdown source={answer} streaming={busy} selectable />
```

It reads headings, paragraphs, nested and numbered lists, tasks, quotes, tables, fenced code, rules, links, and bold,
italic, struck and code words. HTML is shown as text.

| Prop | |
|---|---|
| `source` | The Markdown. |
| `streaming` | The source may stop anywhere: open marks are drawn as closed, so half a `**word` is bold. |
| `size`, `gap`, `tone` | Size of the words (17), space between blocks (12), colour of the words. |
| `selectable` | People can select the words once `streaming` ends. |
| `onLink(url)` | A link was tapped. Without it, web, mail and phone links open and others do nothing. With it, check the address yourself. |
| `images` | Load pictures from https addresses. Off by default: loading a picture tells its server the text was read, and the address can carry data. A picture is a link instead. |
| `render(block)` | Draw a block your own way, such as a chart for a `chart` fence. Return `undefined` to leave it alone. |

`parseMarkdown` and `parseInline` give the blocks and runs without drawing them. `spansOf(runs)` turns runs into the
`spans` of a `<Text>`.

Links need an engine with `text.links`; older ones show them but cannot open them.

```sh
npm test
```
