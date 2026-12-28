// Markdown drawn with Match's own text, rows and scrollers. It adds nothing to the wire, so it works in every app whose
// engine draws `text.links`; on an older one the links are shown and cannot be tapped.
//
//   <Markdown source={answer} streaming={busy} />
import { copyText, haptic, lit, openLink, useState, type VNode } from '../jsx/runtime/index';
import { Box, Button, Divider, HScroll, Icon, Image, Row, Spacer, Stack, Text, type TextSpan } from '../jsx/runtime/components';
import type { TextWeight, Tone } from '../jsx/runtime/types';
import { highlight, type Token } from './highlight';
import { parseMarkdown, type Block, type Run } from './parse';

export { highlight } from './highlight';
export { parseInline, parseMarkdown } from './parse';
export type { Align, Block, Item, ParseOptions, Run } from './parse';

type Drawn = VNode | null;

export type MarkdownProps = {
  source: string;
  /** The source is still being written: unfinished marks are drawn as if they were closed. */
  streaming?: boolean;
  /** The size of the words, in points; everything else follows it. */
  size?: number;
  /** Space between blocks, in points. */
  gap?: number;
  tone?: Tone;
  /** People can select the words. Leave it off while `streaming`: every new word drops the selection. */
  selectable?: boolean;
  /** A link was tapped. Without it, web, mail and phone addresses open and nothing else does. */
  onLink?: (url: string) => void;
  /** Show pictures from https addresses. Off, a picture is a link: loading one tells its server that it was read, and
   *  the address can carry whatever the writer put in it. Turn it on for text you trust. */
  images?: boolean;
  /** Draw a block your own way (a chart for a `chart` fence); undefined leaves it to this package. */
  render?: (block: Block) => VNode | null | undefined;
};

type Look = Required<Pick<MarkdownProps, 'size' | 'gap'>> & Pick<MarkdownProps, 'tone' | 'selectable' | 'images' | 'render'> & { onLink: (url: string) => void; prefix: string };

const openSafely = (url: string) => {
  if (/^(https?|mailto|tel):/i.test(url)) openLink(url);
};

export function Markdown(props: MarkdownProps) {
  const look: Look = { size: props.size ?? 17, gap: props.gap ?? 12, tone: props.tone, selectable: props.selectable && !props.streaming, images: props.images, render: props.render, onLink: props.onLink ?? openSafely, prefix: '' };
  return (
    <Stack gap={look.gap} fill>
      {drawBlocks(parsed(props.source, props.streaming === true), look)}
    </Stack>
  );
}

// A chat draws all its answers for every word of the last one.
const kept = new Map<string, Block[]>();
function parsed(source: string, streaming: boolean): Block[] {
  if (streaming) return parseMarkdown(source, { streaming });
  let blocks = kept.get(source);
  if (!blocks) {
    if (kept.size >= 200) kept.clear();
    kept.set(source, (blocks = parseMarkdown(source)));
  }
  return blocks;
}

/** Runs as the spans of a `<Text>`, for words of your own among the Markdown. */
export function spansOf(runs: Run[], options: { size?: number; weight?: TextWeight; onLink?: (url: string) => void } = {}): TextSpan[] {
  return runs.map((run) => {
    const link = run.link ?? run.image;
    return {
      v: run.image !== undefined ? run.v || 'Picture' : run.v,
      ...(options.size ? { size: run.code ? options.size - 2 : options.size } : {}),
      ...(run.bold || options.weight ? { fontWeight: run.bold ? ('semibold' as const) : options.weight } : {}),
      ...(run.italic ? { italic: true } : {}),
      ...(run.strike ? { strike: true } : {}),
      ...(run.code ? { font: 'mono', bg: '#8A8F9826' } : {}),
      ...(link !== undefined ? { tone: 'blue' as const, onTap: () => (options.onLink ?? openSafely)(link) } : {}),
    };
  });
}

function words(runs: Run[], look: Look, own: { size?: number; weight?: TextWeight; align?: 'center' | 'trailing'; heading?: boolean; tone?: Tone } = {}): Drawn {
  if (!runs.length) return null;
  const size = own.size ?? look.size;
  return (
    <Text
      spans={spansOf(runs, { size, weight: own.weight, onLink: look.onLink })}
      size={size}
      leading={own.heading ? 1.1 : 1.18}
      tone={own.tone ?? look.tone}
      align={own.align}
      selectable={look.selectable}
      a11yHeading={own.heading}
    />
  );
}

/** A paragraph; the pictures in it stand on their own between its words. */
function paragraph(runs: Run[], look: Look): Drawn[] {
  if (!look.images || !runs.some((run) => run.image)) return [words(runs, look)];
  const drawn: Drawn[] = [];
  let line: Run[] = [];
  const flush = () => {
    if (line.some((run) => run.v.trim())) drawn.push(words(line, look));
    line = [];
  };
  for (const run of runs) {
    if (run.image && /^https:\/\//i.test(run.image)) {
      flush();
      drawn.push(<Image url={run.image} fit="fit-width" fill radius={14} a11yLabel={run.v || undefined} />);
    } else line.push(run);
  }
  flush();
  return drawn;
}

const HEADINGS = [1.5, 1.28, 1.12, 1, 1, 1];

function drawBlocks(blocks: Block[], look: Look): Drawn[] {
  return blocks.flatMap((block, at) => {
    const own = look.render?.(block);
    if (own !== undefined) return [own];
    switch (block.kind) {
      case 'paragraph':
        return paragraph(block.runs, look);
      case 'heading':
        // A heading belongs to what follows it, so the room goes above.
        return [
          at ? <Box h={Math.round(look.gap / 4)} /> : null,
          words(block.runs, look, { size: Math.round(look.size * HEADINGS[block.level - 1]), weight: 'semibold', heading: true }),
        ];
      case 'quote':
        return [
          <Row gap={12} valign="stretch" fill>
            <Box w={3} radius={2} bg="#8A8F9866" />
            <Stack gap={Math.round(look.gap * 0.7)} flex={1}>
              {drawBlocks(block.blocks, { ...look, tone: 'dim' })}
            </Stack>
          </Row>,
        ];
      case 'list':
        return [drawList(block, look)];
      case 'table':
        return [<Table block={block} look={look} />];
      case 'code':
        return [<Code block={block} look={look} />];
      case 'rule':
        return [<Divider />];
    }
  });
}

function drawList(block: Extract<Block, { kind: 'list' }>, look: Look): Drawn {
  const last = String((block.start ?? 1) + block.items.length - 1);
  const digit = look.size * 0.62;
  const width = Math.round(block.start === undefined ? look.size * 0.7 : digit * last.length + look.size * 0.35);
  // Short items sit close together; items of several blocks need air.
  const loose = block.items.some((item) => item.blocks.filter((inner) => inner.kind !== 'list').length > 1);
  return (
    <Stack gap={loose ? look.gap : Math.round(look.gap * 0.6)} fill>
      {block.items.map((item, at) => (
        <Row gap={Math.round(look.size * 0.5)} valign="top" fill>
          {item.checked !== undefined ? (
            <Row h={Math.round(look.size * 1.3)} valign="center">
              <Icon icon={item.checked ? 'check-circle' : 'circle'} size={look.size} tone={item.checked ? 'blue' : 'dim'} a11yLabel={item.checked ? 'Done' : 'To do'} />
            </Row>
          ) : (
            <Stack w={width}>
              <Text v={block.start === undefined ? '•' : `${block.start + at}.`} size={look.size} leading={1.18} tone="dim" align="trailing" />
            </Stack>
          )}
          <Stack gap={Math.round(look.gap * 0.6)} flex={1}>
            {drawBlocks(item.blocks, look)}
          </Stack>
        </Row>
      ))}
    </Stack>
  );
}

const lengthOf = (runs: Run[]) => runs.reduce((sum, run) => sum + run.v.length, 0);

/** Up to three columns share the width; more keep widths of their own and scroll sideways. */
function Table({ block, look }: { block: Extract<Block, { kind: 'table' }>; look: Look }) {
  const size = look.size - 2;
  const longest = block.head.map((head, column) => Math.max(lengthOf(head), ...block.rows.map((row) => lengthOf(row[column]))));
  const scrolls = longest.length > 3;
  const cell = (runs: Run[], column: number, head: boolean) => {
    const text = words(runs, look, { size, weight: head ? 'semibold' : undefined, align: block.align[column] === 'leading' ? undefined : block.align[column] });
    return scrolls ? <Stack w={Math.round(Math.min(220, Math.max(56, longest[column] * size * 0.6 + 4)))}>{text}</Stack> : <Stack flex={Math.min(24, Math.max(8, longest[column]))}>{text}</Stack>;
  };
  const line = (cells: Run[][], head: boolean) => (
    <Row gap={14} padY={10} valign="top" fill={!scrolls}>
      {cells.map((runs, column) => cell(runs, column, head))}
    </Row>
  );
  const drawn = (
    <Stack gap={0} fill={!scrolls}>
      {line(block.head, true)}
      {block.rows.map((row) => [<Divider />, line(row, false)])}
    </Stack>
  );
  return scrolls ? <HScroll>{drawn}</HScroll> : drawn;
}

const CODE: Record<NonNullable<Token['kind']>, Tone> = { comment: 'dim', string: 'green', number: 'orange', keyword: 'violet' };

function Code({ block, look }: { block: Extract<Block, { kind: 'code' }>; look: Look }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    copyText(block.text);
    haptic('light');
    setCopied(true);
  };
  return (
    <Stack gap={8} fill bg="#8A8F981A" radius={16} padX={14} padY={12} clip>
      <Row valign="center" fill>
        <Text v={block.lang || 'Code'} size={13} tone="dim" />
        <Spacer />
        {block.open ? null : <Button icon={copied ? 'check' : 'copy'} label={lit(copied ? 'Copied' : 'Copy')} style="plain" tone="dim" onTap={copy} />}
      </Row>
      <HScroll>
        <Text spans={highlight(block.text || ' ', block.lang).map((token) => ({ v: token.v, font: 'mono', size: look.size - 3, ...(token.kind ? { tone: CODE[token.kind] } : {}) }))} size={look.size - 3} leading={1.25} />
      </HScroll>
    </Stack>
  );
}
