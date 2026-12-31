// Typed Match UI JSX primitives.
// Every intrinsic primitive is exported as its wire tag string at runtime
// (typed as a JSX component for TypeScript), so `<Col gap={8}>` compiles
// directly to a single VNode `{ type: 'col', props }` with zero wrapper calls
// or double-VNode allocations.

import { jsx, keyText, lit, useLargeText, type Child, type VNode } from './index';
import type { CanvasPaint } from './canvas';
import type { CatalogArgs, Key } from 'match-jsx/catalog';
import type {
  Align,
  AnimCurve,
  AvatarSize,
  BlendModeKind,
  BoxAlign,
  ButtonStyle,
  ChartKind,
  ChartSeriesSpec,
  ChartSegment,
  ChartBand,
  ChartScrub,
  GestureSpec,
  ChoiceItemSpec,
  EdgeInsets4,
  ImageFit,
  InputAutoCap,
  InputContentType,
  InputKind,
  Justify,
  ListStyle,
  LoopAnimKind,
  MaskKind,
  MenuStyle,
  MatchNumWire,
  MatchTextWire,
  MatchVector,
  PickerStyle,
  RowFit,
  SafeAreaEdges,
  ScreenLayout,
  ScrollEffect,
  SensoryKind,
  ShadowSpec,
  SheetDetent,
  StatStyle,
  SubmitLabel,
  Surface,
  SymbolEffectKind,
  SymbolRenderMode,
  TabsStyle,
  TextArgWire,
  TextStyle,
  TextTimerStyle,
  TextWeight,
  Tone,
  TransitionKind,
  VAlign,
  WidgetFamily,
} from './types';

type Primitive<P> = (props: P) => VNode;
type TextProp = Key | MatchTextWire;

type VisualProps = {
  // Visual & transform
  opacity?: number;
  rotate?: number;
  scale?: number;
  clip?: boolean;
  z?: number;
  layer?: 'behind' | 'front';
  aspect?: number;
  // Universal frame & spacing (P1)
  pad?: EdgeInsets4;
  padX?: number;
  padY?: number;
  w?: number;
  h?: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  fill?: boolean;
  offsetX?: number;
  offsetY?: number;
  // Universal surface & fill (P1)
  surface?: Surface;
  bg?: string | string[];
  radius?: EdgeInsets4;
  border?: string;
  borderWidth?: number;
  dashed?: boolean;
  shadow?: ShadowSpec;
  blur?: number;
  backdropBlur?: number;
  hidden?: boolean;
  disabled?: boolean;
  // Accessibility (P1)
  a11yLabel?: string;
  a11yHint?: string;
  a11yHeading?: boolean;
  a11yHidden?: boolean;
  // Identity & motion (P2)
  transition?: TransitionKind;
  anim?: AnimCurve;
  matchId?: string;
  // General events & menus (P3)
  onLongPress?: () => void;
  onDoubleTap?: () => void;
  onAppear?: () => void;
  onDisappear?: () => void;
  onDragEnd?: (dx: number, dy: number) => void;
  /** The view follows the finger (drag, pinch, rotate). Gate it on `canDraw('gesture.live')`. */
  gesture?: GestureSpec;
  contextMenu?: Child;
  swipeActions?: { leading?: Child; trailing?: Child };
  // Layout extras (P8)
  priority?: number;
  fixedSize?: boolean | 'h' | 'v';
  ignoresSafeArea?: SafeAreaEdges;
  place?: BoxAlign;
  // Wave 2: native scroll effects, popover, polish (W3, W5, W6)
  scrollEffect?: ScrollEffect;
  popover?: Child;
  actionSheet?: { title: TextProp; body?: TextProp; actions: Child };
  redacted?: boolean;
  sensory?: SensoryKind;
  badge?: string | number;
  tint?: string;
  // High-coverage SwiftUI extensions
  hitTest?: boolean;
  blend?: BlendModeKind;
  mask?: MaskKind;
  loop?: LoopAnimKind;
  zoomId?: string;
  /** Deep-link URL for widget nodes (iOS WidgetKit Link / Android PendingIntent ACTION_VIEW). */
  url?: string;
};

type TypeProps = {
  font?: 'sans' | 'serif' | 'rounded' | 'mono' | string;
  italic?: boolean;
  tracking?: number;
  leading?: number;
  casing?: 'upper' | 'lower';
};

export const Widget = '__widget__' as unknown as Primitive<{
  /** Deep-link URL opened when tapping the widget (iOS widgetURL / Android root PendingIntent). */
  url?: string;
  /** Background color or linear gradient string (or array of color stops). */
  bg?: string | string[];
  /** Optional accent color for lock-screen / tinted widget rendering. */
  accent?: string;
  /** Force light/dark appearance or follow system. */
  scheme?: 'light' | 'dark' | 'system';
  /** Suggested timeline refresh interval in minutes (default 30). */
  refreshMinutes?: number;
  /** Families this widget supports. */
  families?: WidgetFamily[];
  /** Root inner padding inside the widget container (dp). */
  pad?: number;
  children?: Child;
}>;

export const Screen = '__screen__' as unknown as Primitive<{
  lead?: Child;
  peek?: Child;
  foot?: Child;
  dialog?: Child;
  sheet?: Child;
  bg?: string;
  footFloat?: boolean;
  animate?: boolean;
  bleed?: boolean;
  scheme?: 'light' | 'dark' | 'system';
  tint?: string;
  back?: Child;
  fit?: boolean;
  layout?: ScreenLayout;
  head?: Child;
  onScrollY?: (y: number) => void;
  scrollStep?: number;
  /** The title bar floats over the body, transparent at the top and opaque after this many dp of scroll. */
  barOver?: number;
  // P4: native screen chrome
  title?: TextProp;
  titleMode?: 'large' | 'inline';
  toolbar?: { lead?: Child; trail?: Child; bottom?: Child };
  /** Only for a screen a native host opened: leaves it (`onBack={() => emit('close')}`), drawn in the host's own bar.
   *  Never for going between this screen's own pages: those are `pages`, and `match jsx` refuses it (page-swap). */
  onBack?: () => void;
  search?: { value: string; prompt?: TextProp; onChange: (value: string) => void };
  onRefresh?: () => void;
  /** From `usePages`: the `<Page>`s pushed over this screen, bottom first. The platform animates each one in and out and gives it its
   *  swipe or predictive back. Never swap a screen's own body for another page's: `match jsx` refuses it (page-swap). */
  pages?: Child;
  /** `a11yLabel`: what a screen reader says, for icon-only tabs (`label: lit('')`). */
  tabs?: ReadonlyArray<{ x: string; label: TextProp; icon: string; badge?: string | number; a11yLabel?: string }>;
  tab?: string;
  onTab?: (x: string) => void;
  children?: Child;
}>;

export const Page = '__page__' as unknown as Primitive<{
  id: string;
  title?: TextProp;
  /** On a `layout="fit"` page, `over`: the title bar and the foot float over the body, which has the whole page to the screen's
   *  edges (a video, a photo, a map). `away`: the same page with both faded out; the body has the taps, and gives them back. */
  titleMode?: 'large' | 'inline' | 'floating' | 'over' | 'away';
  toolbar?: { lead?: Child; trail?: Child; bottom?: Child };
  bg?: string;
  bleed?: boolean;
  /** Goes back. It must take this page out of `pages`: the host has already popped it when the person swiped.
   *  `usePages` gives it. */
  onBack: () => void;
  onRefresh?: () => void;
  /** As on Screen: "fit" gives the body the page's own height (a chat with its own Scroll). */
  layout?: ScreenLayout | 'center';
  zoomId?: string;
  foot?: Child;
  children?: Child;
}>;

export const Dialog = '__dialog__' as unknown as Primitive<{
  id: string;
  title: TextProp;
  body?: TextProp;
  style?: 'alert' | 'sheet';
  dismiss?: string;
  onDismiss?: () => void;
  actions?: Child;
  children?: Child;
}>;

/** Standard host-error dialog (matches Rust `Dialog::error`): shows `error`
 *  under `titleKey` with an OK button that triggers `clear_error`. */
export function ErrorDialog(props: {
  id: string;
  titleKey: Key;
  error?: string | null;
  dismiss?: string;
  onDismiss?: () => void;
}) {
  if (!props.error) return null;
  const action = props.dismiss ?? 'clear_error';
  return jsx('__dialog__', {
    id: props.id,
    title: keyText(props.titleKey, 'title'),
    body: lit(props.error, 'body'),
    dismiss: action,
    onDismiss: props.onDismiss,
    actions: [
      jsx('button', {
        action,
        onTap: props.onDismiss,
        style: 'primary',
        label: keyText('common.ok_button', 'button'),
      }),
    ],
  });
}

export const Sheet = '__sheet__' as unknown as Primitive<{
  id: string;
  title?: TextProp;
  bg?: string;
  bleed?: boolean;
  detents?: SheetDetent[];
  cover?: boolean;
  dismissDisabled?: boolean;
  cornerRadius?: number;
  zoomId?: string;
  foot?: Child;
  dismiss?: string;
  onDismiss?: () => void;
  children?: Child;
}>;

/**
 * Stack aligns its children inside its own bounds. Center alignment alone
 * can leave a panel at its content width. Use `fill` for a full-width panel,
 * e.g. `<Stack fill align="center" h={180} bg="#254345">…</Stack>`.
 * A fixed `w` takes precedence over `fill` in UIKit.
 */
export const Stack = 'stack' as unknown as Primitive<VisualProps & {
  id?: string;
  dir?: 'v' | 'z';
  gap?: number;
  align?: Align | BoxAlign;
  pad?: number;
  padX?: number;
  padY?: number;
  surface?: Surface;
  tone?: Tone;
  bg?: string | string[];
  radius?: EdgeInsets4;
  w?: number;
  h?: number;
  border?: string;
  borderWidth?: number;
  dashed?: boolean;
  bleed?: boolean;
  fill?: boolean;
  offsetX?: number;
  offsetY?: number;
  action?: string;
  arg?: string;
  weight?: number;
  flex?: number;
  onTap?: (arg: string) => void;
  maxW?: number;
  backdropBlur?: number;
  children?: Child;
}>;

export const Col = 'col' as unknown as Primitive<VisualProps & {
  id?: string;
  gap?: number;
  pad?: number;
  /** Horizontal padding in dp/pt; wins over `pad` on that axis. */
  padX?: number;
  /** Vertical padding in dp/pt; wins over `pad` on that axis. */
  padY?: number;
  align?: Align;
  weight?: number;
  maxW?: number;
  backdropBlur?: number;
  children?: Child;
}>;

export const Row = 'row' as unknown as Primitive<VisualProps & {
  /** Layout at xxxLarge and accessibility sizes, resolved by JSX before rendering. */
  largeText?: { fit?: RowFit | 'column'; gap?: number; valign?: VAlign };
  id?: string;
  /** Spacing in dp/pt; negative values overlap children (e.g. `-8` for avatar stacks). */
  gap?: number;
  fit?: RowFit;
  valign?: VAlign;
  justify?: Justify;
  pad?: number;
  /** Horizontal padding in dp/pt; wins over `pad` on that axis. */
  padX?: number;
  /** Vertical padding in dp/pt; wins over `pad` on that axis. */
  padY?: number;
  surface?: Surface;
  tone?: Tone;
  bg?: string | string[];
  radius?: EdgeInsets4;
  border?: string;
  borderWidth?: number;
  w?: number;
  h?: number;
  fill?: boolean;
  offsetX?: number;
  offsetY?: number;
  action?: string;
  arg?: string;
  weight?: number;
  flex?: number;
  onTap?: (arg: string) => void;
  maxW?: number;
  backdropBlur?: number;
  children?: Child;
}>;

export const Grid = 'grid' as unknown as Primitive<VisualProps & {
  /** Layout at xxxLarge and accessibility sizes, resolved by JSX before rendering. */
  largeText?: { cols?: number[]; gap?: number; minItemW?: number };
  id?: string;
  /** Column counts, e.g. [2] for two columns. Values are not relative widths. */
  cols?: number[];
  minItemW?: number;
  gap?: number;
  weight?: number;
  children?: Child;
}>;

export const List = 'list' as unknown as Primitive<VisualProps & {
  id?: string;
  dir?: 'v' | 'h';
  /** Recycle long vertical feeds. Durable row state belongs in the model. */
  virtualized?: boolean;
  /** Column counts, e.g. [2] for two columns. Values are not relative widths. */
  cols?: number[];
  minItemW?: number;
  gap?: number;
  style?: ListStyle;
  sticky?: boolean;
  hideSeparator?: boolean;
  onDelete?: (index: number) => void;
  onMove?: (from: number, to: number) => void;
  weight?: number;
  children?: Child;
}>;

export const HScroll = 'hscroll' as unknown as Primitive<VisualProps & {
  id?: string;
  gap?: number;
  weight?: number;
  snap?: 'start' | 'center';
  peek?: number;
  itemSize?: 'page';
  index?: number;
  onIndex?: (i: number) => void;
  effect?: 'carousel';
  children?: Child;
}>;

export const Scroll = 'scroll' as unknown as Primitive<VisualProps & {
  id?: string;
  gap?: number;
  anchor?: 'top' | 'bottom';
  scrollTo?: string;
  weight?: number;
  flex?: number;
  children?: Child;
}>;

type CardProps = VisualProps & {
  fill?: boolean;
  align?: Align;
  id?: string;
  tone?: Tone;
  /** Native surface treatment (`"glass"`, `"glass-tint"`, `"elevated"`, `"inset"`). */
  surface?: Surface;
  /** Solid hex (`"#EEF3EF"`) or multi-stop gradient (`["#74214E", "#2B0B1E"]`).
   *  Dark stops automatically flip inner Match text/icons to light ink. */
  bg?: string | string[];
  /** Zero outer padding with rounded-corner clipping (for edge-to-edge posters). */
  bleed?: boolean;
  /** Explicit width in dp/pt (e.g. for horizontal carousel cards). */
  w?: number;
  /** Explicit height in dp/pt. */
  h?: number;
  /** Corner radius in dp/pt (default 16). */
  radius?: EdgeInsets4;
  /** `"none"` to suppress default border, or `#RRGGBB` / `#RRGGBBAA`. */
  border?: string;
  /** Inner padding in dp/pt (defaults to 14, or 0 when `bleed`). */
  pad?: number;
  /** Horizontal inner padding; wins over `pad` on that axis. */
  padX?: number;
  /** Vertical inner padding; wins over `pad` on that axis. */
  padY?: number;
  /** Vertical child spacing in dp/pt (defaults to 8, or 0 when `bleed`). */
  gap?: number;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
  maxW?: number;
  backdropBlur?: number;
  children?: Child;
};
export const Card = 'card' as unknown as Primitive<CardProps>;

export const Box = 'box' as unknown as Primitive<VisualProps & {
  id?: string;
  align?: BoxAlign;
  /** Native surface treatment (`"glass"`, `"glass-tint"`, `"inset"`). */
  surface?: Surface;
  tone?: Tone;
  bg?: string | string[];
  pad?: number;
  /** Horizontal padding in dp/pt; wins over `pad` on that axis. */
  padX?: number;
  /** Vertical padding in dp/pt; wins over `pad` on that axis. */
  padY?: number;
  radius?: EdgeInsets4;
  w?: number;
  h?: number;
  border?: string;
  borderWidth?: number;
  dashed?: boolean;
  /** When false, hugs its content width instead of expanding to fill its parent. */
  fill?: boolean;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
  maxW?: number;
  backdropBlur?: number;
  children?: Child;
}>;

export const Image = 'image' as unknown as Primitive<Omit<VisualProps, 'w'> & {
  id?: string;
  src?: string;
  url?: string;
  icon?: string;
  symbol?: string;
  svg?: MatchVector;
  initials?: string;
  hue?: number;
  fit?: ImageFit;
  ratio?: number;
  fill?: boolean;
  w?: number | 'fill';
  h?: number;
  size?: number;
  radius?: EdgeInsets4;
  rot?: number;
  color?: string;
  colors?: string[];
  mode?: SymbolRenderMode;
  effect?: SymbolEffectKind;
  variableValue?: number;
  tone?: Tone;
  ring?: boolean;
  dot?: boolean;
  blur?: number;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
}>;

export const Chart = 'chart' as unknown as Primitive<VisualProps & {
  id?: string;
  kind?: ChartKind;
  value?: number;
  points?: number[];
  series?: ChartSeriesSpec[];
  xLabels?: string[];
  yLabels?: string[];
  h?: number;
  size?: number;
  strokeWidth?: number;
  tone?: Tone;
  color?: string;
  bg?: string;
  grid?: number;
  dot?: boolean;
  domain?: [number, number] | 'padded';
  axis?: 'none';
  area?: boolean;
  onSelect?: (index: number) => void;
  /** Stretches of a single line in their own colour (gate on `canDraw('chart.segments')`). */
  segments?: ChartSegment[];
  /** Horizontal bands behind a single line (gate on `canDraw('chart.bands')`). */
  bands?: ChartBand[];
  /** Scrubbing with a callout per point (gate on `canDraw('chart.scrub')`). */
  scrub?: ChartScrub;
  /** The scrubbed point's index as it changes; -1 when the finger lifts. Turns the scrub on. */
  onScrub?: (index: number) => void;
  children?: Child;
}>;

/** What every shape of a `<Canvas>` takes. Lengths and positions are in view-box units. */
export type CanvasShapeProps = {
  /** Which shape this is from one render to the next, for `animate`; without it, its place in the drawing. */
  id?: string;
  /** With neither `fill` nor `stroke`, a line is stroked and an area filled in the text colour. */
  fill?: CanvasPaint;
  stroke?: CanvasPaint;
  strokeWidth?: number;
  dash?: number[];
  cap?: 'round' | 'square';
  join?: 'round' | 'bevel';
  miter?: number;
  opacity?: number;
  /** The part of the stroke to draw, as shares of its length: `[0, 0.4]`. */
  trim?: [from: number, to: number];
  /** Draws the stroke in when the shape first appears. */
  drawIn?: boolean;
};

/** Custom graphics, drawn natively (docs/JSX.md, Canvas). Gate it on `canDraw('canvas')`: an older engine draws
 *  nothing. Its children are its own shapes, or components that return them. */
export const Canvas = /* @__PURE__ */ Object.assign(
  (props: VisualProps & {
    id?: string;
    /** The drawing's own coordinates, `[x, y, width, height]` or `[width, height]`. Without `h` the canvas takes this shape. */
    viewBox: [number, number, number, number] | [number, number];
    /** `contain` (the default) scales the whole drawing, like a picture. `stretch` fills the canvas both ways and keeps
     *  strokes, dashes, circles and corners in points: for a chart whose width isn't known. */
    fit?: 'contain' | 'stretch';
    /** Move from the last render's drawing to this one, for 350 ms or this many (2000 at most). Off under reduced motion. */
    animate?: boolean | number;
    weight?: number;
    children?: Child;
  }): VNode => jsx('canvas', props),
  {
    /** Straight lines through `points`, or `d`: absolute `M L C Z` only, as in a compiled SVG. */
    Path: 'cv.path' as unknown as Primitive<CanvasShapeProps & { d?: string; points?: ReadonlyArray<readonly [x: number, y: number]>; close?: boolean; evenOdd?: boolean }>,
    Line: 'cv.line' as unknown as Primitive<CanvasShapeProps & { x1: number; y1: number; x2: number; y2: number }>,
    /** `radius` may be `[topLeft, topRight, bottomRight, bottomLeft]`. */
    Rect: 'cv.rect' as unknown as Primitive<CanvasShapeProps & { x?: number; y?: number; w: number; h: number; radius?: number | [number, number, number, number] }>,
    Circle: 'cv.circle' as unknown as Primitive<CanvasShapeProps & { cx: number; cy: number; r: number }>,
    /** Degrees, clockwise from 12 o'clock. `wedge` closes it through the centre (a pie slice). */
    Arc: 'cv.arc' as unknown as Primitive<CanvasShapeProps & { cx: number; cy: number; r: number; start?: number; sweep: number; wedge?: boolean }>,
    /** Moves, turns (degrees) and scales its shapes round `origin`, fades them, or clips them to a box or a path. */
    Group: 'cv.group' as unknown as Primitive<{
      id?: string; x?: number; y?: number; rotate?: number; scale?: number | [number, number]; origin?: [number, number]; opacity?: number;
      clip?: [x: number, y: number, w: number, h: number] | string; clipRadius?: number; evenOdd?: boolean; children?: Child;
    }>,
    /** Any Match node (a Text, an Icon) at a point, above the drawing: `anchor` is the part of it that sits there,
     *  `dx`/`dy` move it in points. It is not turned, faded or clipped by a Group. */
    At: 'cv.at' as unknown as Primitive<{ id?: string; x: number; y: number; anchor?: BoxAlign | 'start' | 'end'; dx?: number; dy?: number; children?: Child }>,
  },
);

export const Section = 'section' as unknown as Primitive<VisualProps & {
  id?: string;
  title: TextProp;
  detail?: TextProp;
  footer?: TextProp;
  open?: boolean;
  disclosure?: boolean;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
  children?: Child;
}>;

export interface TextSpan extends TypeProps {
  k?: Key;
  v?: string | number;
  n?: MatchNumWire;
  style?: TextStyle;
  tone?: Tone;
  color?: string;
  size?: number;
  fontWeight?: TextWeight;
  mono?: boolean;
  bg?: string;
  radius?: EdgeInsets4;
  underline?: boolean;
  strike?: boolean;
  /** Makes these words a link inside the text (gate on `canDraw('text.links')`; an older engine draws them untappable). */
  onTap?: () => void;
}

export const Text = 'text' as unknown as <K extends Key>(props: VisualProps & TypeProps & {
  /** Layout at xxxLarge and accessibility sizes, resolved by JSX before rendering. */
  largeText?: { maxLines?: number; align?: Align; marquee?: boolean };
  id?: string;
  k?: K;
  v?: string;
  n?: MatchNumWire;
  spans?: (string | TextSpan)[];
  text?: MatchTextWire;
  args?: CatalogArgs[K];
  style?: TextStyle;
  tone?: Tone;
  color?: string;
  align?: Align;
  maxW?: number;
  maxLines?: number;
  size?: number;
  fontWeight?: TextWeight;
  mono?: boolean;
  numericTransition?: boolean;
  minScale?: number;
  /** One line; when it doesn't fit it rests, scrolls to its end, rests, and starts again. */
  marquee?: boolean;
  selectable?: boolean;
  markdown?: boolean;
  timer?: number;
  timerStyle?: TextTimerStyle;
  gradient?: string | string[];
  weight?: number;
  flex?: number;
  children?: string | number;
}) => VNode;

export const Num = 'num' as unknown as Primitive<VisualProps & {
  /** Layout at xxxLarge and accessibility sizes, resolved by JSX before rendering. */
  largeText?: { maxLines?: number };
  id?: string;
  n: MatchNumWire;
  style?: TextStyle;
  tone?: Tone;
  color?: string;
  size?: number;
  fontWeight?: TextWeight;
  numericTransition?: boolean;
  maxLines?: number;
  weight?: number;
}>;

export const Icon = 'icon' as unknown as Primitive<VisualProps & {
  id?: string;
  icon: string;
  size?: number;
  symbol?: string;
  tone?: Tone;
  color?: string;
  colors?: string[];
  mode?: SymbolRenderMode;
  effect?: SymbolEffectKind;
  variableValue?: number;
  rot?: number;
  weight?: TextWeight;
}>;

export const Tile = 'tile' as unknown as Primitive<{
  id?: string;
  icon: string;
  tone?: Tone;
}>;

export const Avatar = 'avatar' as unknown as Primitive<{
  user: string;
  name?: string;
  url?: string;
  initials?: string;
  hue?: number;
  dot?: boolean;
  ring?: boolean;
  size?: AvatarSize;
}>;

export const Stat = 'stat' as unknown as Primitive<{
  id?: string;
  label: Key;
  icon?: string;
  n: MatchNumWire;
  style?: StatStyle;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
}>;

export const Button = 'button' as unknown as Primitive<VisualProps & {
  id?: string;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
  label?: TextProp;
  icon?: string;
  /** Optional icon rendered on the trailing edge (e.g. `"chevron-right"`, `"external-link"`). */
  trailingIcon?: string;
  style?: ButtonStyle;
  surface?: Surface;
  tone?: Tone;
  bg?: string | string[];
  color?: string;
  border?: string;
  radius?: EdgeInsets4;
  w?: number;
  h?: number;
  pad?: number;
  padX?: number;
  padY?: number;
  lit?: boolean;
  off?: boolean;
  busy?: boolean;
  fill?: boolean;
  compact?: boolean;
  menuStyle?: MenuStyle;
  items?: Child;
  href?: string;
  share?: { text?: string; url?: string };
  holdMs?: number;
  holdColor?: string;
  holdLabel?: TextProp;
  weight?: number;
  flex?: number;
  maxW?: number;
  children?: Child;
}>;

export const Toggle = 'toggle' as unknown as Primitive<VisualProps & {
  id?: string;
  on: boolean;
  label: TextProp;
  off?: boolean;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
}>;

export const Switch = Toggle;

export const Choice = 'choice' as unknown as Primitive<VisualProps & {
  id?: string;
  label: TextProp;
  items: ChoiceItemSpec[];
  action?: string;
  onSelect?: (x: string) => void;
}>;

export const Tabs = 'tabs' as unknown as Primitive<VisualProps & {
  largeText?: { style: 'pills'; fit: RowFit };
  id?: string;
  items: ChoiceItemSpec[];
  style?: TabsStyle;
  action?: string;
  onSelect?: (x: string) => void;
}>;

export const Input = 'input' as unknown as Primitive<VisualProps & {
  tone?: Tone;
  id?: string;
  label?: TextProp;
  placeholder?: TextProp;
  value: string;
  kind?: InputKind;
  off?: boolean;
  live?: boolean;
  focus?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /** `kind="multiline"`: the fewest and the most lines the field is tall; past the most it scrolls. `[1, 6]` is a
   *  chat's composer. Three to eight without it. */
  rows?: readonly [fewest: number, most: number];
  items?: ChoiceItemSpec[];
  pickStyle?: PickerStyle;
  submitLabel?: SubmitLabel;
  contentType?: InputContentType;
  autoCorrect?: boolean;
  autoCap?: InputAutoCap;
  keyboardDone?: boolean;
  color?: string;
  size?: number;
  action?: string;
  onCommit?: (value: string) => void;
  onChange?: (value: string) => void;
}>;

export const Picker = 'picker' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  value: string;
  items: ChoiceItemSpec[];
  style?: PickerStyle;
  disabled?: boolean;
  onChange?: (value: string) => void;
}>;

export const DatePicker = 'datepicker' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  /** A moment (`2026-06-21T05:00:00Z`), or the person's own calendar and clock (`2026-06-21`, `18:30`,
   *  `2026-06-21T18:30`). `onChange` answers in the same form. */
  value: string;
  mode?: 'date' | 'time' | 'datetime';
  disabled?: boolean;
  onChange?: (iso: string) => void;
}>;

export const Stepper = 'stepper' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange?: (value: number) => void;
}>;

export const ColorPicker = 'colorpicker' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  value: string;
  disabled?: boolean;
  onChange?: (hex: string) => void;
}>;

export const Progress = 'progress' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  value?: number;
  tone?: Tone;
  color?: string;
}>;

export const PhotoPicker = 'photopicker' as unknown as Primitive<VisualProps & {
  id?: string;
  label?: TextProp;
  value?: string;
  disabled?: boolean;
  onChange?: (uri: string) => void;
}>;

export const Menu = 'menu' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  icon?: string;
  tone?: Tone;
  /** Trigger look: `fill` (default green capsule/chip), `chip` (a neutral unlit chip), `link` (bare green text), `circle` (a 50pt round glass icon button). */
  style?: MenuStyle;
  compact?: boolean;
  items?: Child;
  children?: Child;
}>;

export const Lead = 'lead' as unknown as Primitive<{
  id: string;
  tone: Tone;
  icon: string;
  rot?: number;
  title: TextProp;
  detail?: TextProp;
  note?: TextProp;
  buttons?: Child;
  more?: number;
  open?: boolean;
  action?: string;
  onTap?: (arg: string) => void;
}>;

export const Chip = 'chip' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  icon?: string;
  lit?: boolean;
  /** Visual surface: `"soft"` (tinted), `"solid"` (high-contrast fill), or `"glass"` (Liquid Glass). */
  surface?: Surface;
  tone?: Tone;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
}>;

export const Slot = 'slot' as unknown as Primitive<{
  id?: string;
  name: string;
  label?: TextProp;
  state?: string;
  arg?: string;
  n?: number | MatchNumWire;
  /** Fixed host size in dp/pt (`[w,h]`); zero leaves that axis free. */
  box?: [number, number];
  p?: Record<string, string>;
  weight?: number;
}>;

export const Bar = 'bar' as unknown as Primitive<VisualProps & {
  id?: string;
  value: number;
  h?: number;
  color?: string;
  tone?: Tone;
  weight?: number;
}>;

export const Stars = 'stars' as unknown as Primitive<{
  id?: string;
  value: number;
  max?: number;
  size?: number;
  tone?: Tone;
  action?: string;
  onRate?: (stars: string) => void;
}>;

export const Ring = 'ring' as unknown as Primitive<VisualProps & {
  id?: string;
  value: number;
  size?: number;
  strokeWidth?: number;
  sweep?: number;
  color?: string;
  track?: string;
  tone?: Tone;
  children?: Child;
}>;

export interface MapPinSpec {
  lat: number;
  lng: number;
  label?: string;
  icon?: string;
  color?: string;
}

export const Map = 'map' as unknown as Primitive<VisualProps & {
  id?: string;
  lat: number;
  lng: number;
  span?: number;
  dark?: boolean;
  pins?: MapPinSpec[];
  route?: Array<[number, number]>;
  routeColor?: string;
  interactive?: boolean;
}>;

/** The live camera. iPhone: only in an app that adds the MatchCamera target (docs/ADOPTION.md); a black box otherwise. */
export const Camera = 'camera' as unknown as Primitive<VisualProps & {
  id?: string;
  facing?: 'back' | 'front';
  torch?: boolean;
}>;

export const Slider = 'slider' as unknown as Primitive<{
  id?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  tone?: Tone;
  action?: string;
  onChange?: (val: string) => void;
}>;

/** A capsule the person drags a knob across to confirm (stop a recording): the action fires with "1"
 *  once the knob reaches the end; let go early and it springs back. */
export const SlideConfirm = 'slideconfirm' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  tone?: Tone;
  disabled?: boolean;
  action?: string;
  /** What the action receives on confirm (default "1"). */
  arg?: string;
  onConfirm?: () => void;
}>;

export const Dot = 'dot' as unknown as Primitive<{
  id?: string;
  tone: Tone;
}>;

export const Spacer = 'spacer' as unknown as Primitive<Record<string, never>>;

export const Divider = 'divider' as unknown as Primitive<{
  /** Draw a vertical hairline inside a `Row` instead of a horizontal hairline. */
  vertical?: boolean;
  /** With `vertical`: as tall as its `<Row valign="stretch">` instead of 24 pt. */
  fill?: boolean;
}>;

// --- High-level Expressive & Liquid Glass Kit --------------------------------

/** Native Liquid Glass card (iOS 26 `.glassEffect`, iOS 18 `.ultraThinMaterial`, Android rimmed surface). */
export function GlassCard(props: Omit<CardProps, 'surface'>) {
  return jsx('card', {
    ...props,
    surface: props.tone ? 'glass-tint' : 'glass',
    radius: props.radius ?? 20,
  });
}

/** Native Liquid Glass pill button (interactive) or glass badge (static). */
export function GlassPill(props: {
  id?: string;
  label?: TextProp;
  icon?: string;
  trailingIcon?: string;
  tone?: Tone;
  prominent?: boolean;
  fill?: boolean;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
}) {
  if (props.action || props.onTap) {
    return jsx('button', {
      id: props.id,
      action: props.action,
      arg: props.arg,
      onTap: props.onTap,
      label: props.label,
      icon: props.icon,
      trailingIcon: props.trailingIcon,
      style: props.prominent ? 'glass-prominent' : 'glass',
      tone: props.tone,
      fill: props.fill ?? false,
    });
  }
  return jsx('chip', {
    id: props.id,
    label: props.label ?? lit('', 'badge'),
    icon: props.icon,
    surface: 'glass',
    tone: props.tone,
  });
}

/** Overlapping ringed avatar stack (e.g. event attendees or group members). */
export function AvatarStack(props: {
  people: ReadonlyArray<{ user: string; name?: string; url?: string; initials?: string; hue?: number }>;
  size?: AvatarSize;
  max?: number;
}) {
  const shown = props.people.slice(0, props.max ?? 3);
  if (shown.length === 0) return null;
  const size = props.size ?? 'xs';
  return jsx('row', {
    gap: size === 'xs' ? -7 : -10,
    valign: 'center',
    children: shown.map((p) =>
      jsx('avatar', {
        user: p.user,
        name: p.name,
        url: p.url,
        initials: p.initials,
        hue: p.hue,
        size,
        ring: true,
      }),
    ),
  });
}

/** Inset split metrics container with vertical hairline dividers (Wise-style). */
export function SplitMetrics(props: {
  id?: string;
  radius?: EdgeInsets4;
  pad?: number;
  children?: Child;
}) {
  const items = Array.isArray(props.children) ? props.children.filter(Boolean) : [props.children].filter(Boolean);
  const vertical = useLargeText();
  const interleaved: Child[] = [];
  for (let i = 0; i < items.length; i++) {
    if (i > 0) interleaved.push(jsx('divider', { vertical: !vertical }));
    interleaved.push(items[i]);
  }
  return jsx('box', {
    id: props.id,
    surface: 'inset',
    radius: props.radius ?? 16,
    pad: props.pad ?? 12,
    fill: true,
    children: jsx(vertical ? 'col' : 'row', { gap: 12, valign: 'center', children: interleaved }),
  });
}

/**
 * The top of a popup card: icon tile, title and context centred, and the close button in the
 * top-right corner, where every popup closes. `close.danger` makes it red: closing loses
 * something, and its action should open a confirming `<Dialog>` (docs/NATIVE_UX.md).
 */
export function PopupHeader(props: {
  id?: string;
  icon: string;
  tone?: Tone;
  title: TextProp;
  body?: TextProp;
  close?: { action: string; label: TextProp; danger?: boolean; off?: boolean };
}) {
  const text = (t: TextProp, extra: Record<string, unknown>) =>
    typeof t === 'string' ? jsx('text', { v: t, ...extra }) : jsx('text', { text: t, ...extra });
  return jsx('stack', {
    id: props.id,
    dir: 'z',
    align: 'top-end',
    fill: true,
    children: [
      jsx('col', {
        gap: 8,
        align: 'center',
        fill: true,
        padX: 8,
        padY: 4,
        children: [
          jsx('tile', { icon: props.icon, tone: props.tone }),
          text(props.title, { style: 'title', size: 22, align: 'center' }),
          props.body ? text(props.body, { style: 'body', tone: 'dim', align: 'center' }) : null,
        ],
      }),
      props.close
        ? jsx('button', {
            action: props.close.action,
            style: 'icon',
            icon: 'x',
            surface: 'glass',
            tone: props.close.danger ? 'red' : undefined,
            radius: 999,
            w: 44,
            h: 44,
            off: props.close.off,
            label: props.close.label,
          })
        : null,
    ],
  });
}

/** Semantic pill badge (`soft`, `solid`, or `glass`). */
export function Badge(props: {
  id?: string;
  label: TextProp;
  icon?: string;
  tone?: Tone;
  surface?: 'soft' | 'solid' | 'glass';
}) {
  const sf = props.surface ?? 'soft';
  return jsx('chip', {
    id: props.id,
    label: props.label,
    icon: props.icon,
    lit: sf !== 'glass',
    surface: sf,
    tone: props.tone,
  });
}

/** Indeterminate activity spinner (replaces native `loading` / `status_spinner` slots). */
export function Spinner(props: { id?: string; tone?: Tone; label?: TextProp } = {}) {
  return jsx('input', { id: props.id, kind: 'progress', tone: props.tone, label: props.label });
}

const B64_LOOKUP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeRouteSketch(sketch: string): Array<[number, number]> {
  const s = sketch.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const bytes: number[] = [];
  let acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const v = B64_LOOKUP.indexOf(s[i]);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out.push([bytes[i] / 255, 1 - bytes[i + 1] / 255]);
  }
  return out;
}

/** Normalized 2D polyline / route sketch rendered via the engine's native vector layer. */
export function RouteSketch(props: {
  id?: string;
  points?: Array<[number, number]>;
  /** Server base64url 0..255 byte-pair route sketch (decoded automatically when `points` is absent). */
  sketch?: string;
  secondary?: Array<[number, number]>;
  /** Treat input pairs as `[lat, lon]` geographic coordinates (cos-lat aspect projection). */
  geo?: boolean;
  /** Stretch X and Y axes independently (for 2D charts like elevation/speed over distance/time). */
  stretch?: boolean;
  /** Fill available horizontal width in the parent container. */
  fill?: boolean;
  /** Draw a soft wide halo stroke under the main line. */
  halo?: boolean;
  /** Draw a ringed start dot at the beginning of `points`. */
  startDot?: boolean;
  w?: number;
  h?: number;
  pad?: number;
  stroke?: string;
  secondaryStroke?: string;
  secondaryOpacity?: number;
  strokeWidth?: number;
  radius?: number;
  bg?: string;
  border?: string;
  borderWidth?: number;
}) {
  const w = props.w ?? 56;
  const h = props.h ?? 56;
  const pad = props.pad ?? 6;
  const rawMain = props.points && props.points.length >= 2
    ? props.points
    : (props.sketch ? decodeRouteSketch(props.sketch) : []);
  const isGeo = Boolean(props.geo && props.points && props.points.length >= 2);
  const rawAll = props.secondary ? rawMain.concat(props.secondary) : rawMain;
  let cosLat = 1;
  if (isGeo && rawAll.length > 0) {
    let minLat = Infinity, maxLat = -Infinity;
    for (const [lat] of rawAll) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    cosLat = Math.max(0.15, Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180)));
  }
  const toXY = (pts: Array<[number, number]>): Array<[number, number]> =>
    isGeo ? pts.map(([lat, lon]) => [lon * cosLat, lat]) : pts;
  const main = toXY(rawMain);
  const sec = props.secondary ? toXY(props.secondary) : undefined;
  const all = sec ? main.concat(sec) : main;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of all) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const sx = (w - 2 * pad) / spanX;
  const sy = (h - 2 * pad) / spanY;
  const scaleX = props.stretch ? sx : Math.min(sx, sy);
  const scaleY = props.stretch ? sy : Math.min(sx, sy);
  const ox = (w - spanX * scaleX) / 2;
  const oy = (h - spanY * scaleY) / 2;
  const pt = (x: number, y: number): [number, number] => [ox + (x - minX) * scaleX, oy + (maxY - y) * scaleY];
  const toPath = (pts: Array<[number, number]>) =>
    pts.map(([x, y], i) => {
      const [px, py] = pt(x, y);
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
    }).join(' ');
  const paths: Array<{ d: string; s: string; sw: number; lc: 'r'; lj: 'r'; o?: number }> = [];
  const sw = props.strokeWidth ?? 2.5;
  const stroke = props.stroke ?? '#5AAE2E';
  if (sec && sec.length >= 2) {
    const entry: { d: string; s: string; sw: number; lc: 'r'; lj: 'r'; o?: number } = {
      d: toPath(sec),
      s: props.secondaryStroke ?? '#8E9994',
      sw: sw * 0.9,
      lc: 'r',
      lj: 'r',
    };
    if (props.secondaryOpacity !== undefined) entry.o = props.secondaryOpacity;
    paths.push(entry);
  }
  if (main.length >= 2) {
    const mainD = toPath(main);
    if (props.halo) {
      paths.push({ d: mainD, s: stroke, sw: sw * 2.4, lc: 'r', lj: 'r', o: 0.22 });
    }
    paths.push({ d: mainD, s: stroke, sw, lc: 'r', lj: 'r' });
    if (props.startDot) {
      const [sx, sy] = pt(main[0][0], main[0][1]);
      const d = `M${sx.toFixed(1)} ${sy.toFixed(1)} L${(sx + 0.05).toFixed(2)} ${sy.toFixed(1)}`;
      paths.push({ d, s: '#FFFFFF', sw: 7, lc: 'r', lj: 'r' });
      paths.push({ d, s: stroke, sw: 4.5, lc: 'r', lj: 'r' });
    }
  }
  let hash = 2166136261;
  for (const p of paths) for (let i = 0; i < p.d.length; i++) hash = Math.imul(hash ^ p.d.charCodeAt(i), 16777619);
  const vecId = `sketch_${(hash >>> 0).toString(36)}`;
  return jsx('image', {
    id: props.id,
    svg: { id: vecId, vb: [0, 0, w, h], p: paths },
    w: props.fill ? undefined : w,
    h,
    fill: props.fill,
    radius: props.radius ?? 12,
    bg: props.bg,
    border: props.border,
    borderWidth: props.borderWidth,
  });
}

/** Horizontal scrolling photo rail (replaces native `photo_rail` / `marking_photos` slots). */
export function PhotoRail(props: {
  id?: string;
  items: Array<{ id: string; url: string }>;
  tileW?: number;
  tileH?: number;
  gap?: number;
  radius?: number;
  action?: string;
  onSelect?: (id: string) => void;
}) {
  const tw = props.tileW ?? 220;
  const th = props.tileH ?? 132;
  const r = props.radius ?? 14;
  return jsx('row', {
    id: props.id,
    scroll: true,
    gap: props.gap ?? 10,
    children: props.items.map((item) =>
      jsx('image', {
        id: item.id,
        src: item.url,
        w: tw,
        h: th,
        radius: r,
        fit: 'cover',
        action: props.action,
        arg: props.action ? item.id : undefined,
        onTap: props.onSelect ? () => props.onSelect!(item.id) : undefined,
      })
    ),
  });
}
