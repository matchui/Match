// Match JSX wire types aligned with Shared/match-ui-schema.json (v1).

import type { Key } from 'match-jsx/catalog';

export type Tone =
  | 'ink'
  | 'dim'
  | 'green'
  | 'amber'
  | 'red'
  | 'blue'
  | 'violet'
  | 'slate'
  | 'orange';

export type Align = 'leading' | 'center' | 'trailing';
/** `stretch`: every child is as tall as the row (cards of one height, a bar beside a quote). */
export type VAlign = 'top' | 'center' | 'bottom' | 'baseline' | 'stretch';
export type Surface = 'default' | 'glass' | 'glass-dark' | 'glass-tint' | 'elevated' | 'inset' | 'solid' | 'soft' | 'line';
export type Justify = 'start' | 'center' | 'end' | 'between' | 'around';
export type ChartKind = 'bar' | 'ring' | 'line' | 'area' | 'bars' | 'pie' | 'donut';

export type ShadowSpec = 'soft' | 'lifted' | { y?: number; blur?: number; color?: string };
export type TransitionKind = 'fade' | 'scale' | 'slide' | 'push-top' | 'push-bottom' | 'push-leading' | 'push-trailing' | 'blur';
export type AnimCurve = 'none' | 'spring' | 'bouncy' | 'smooth';
export type SymbolEffectKind = 'bounce' | 'pulse' | 'wiggle' | 'breathe';
export type SymbolRenderMode = 'monochrome' | 'hierarchical' | 'palette' | 'multicolor';
export type PickerStyle = 'menu' | 'segmented' | 'wheel' | 'inline';
export type SubmitLabel = 'done' | 'go' | 'search' | 'send' | 'next';
export type ListStyle = 'plain' | 'inset' | 'grouped';
export type SheetDetent = 'medium' | 'large' | number;
export type SafeAreaEdges = 'all' | 'top' | 'bottom';
export type ScreenLayout = 'scroll' | 'list' | 'form' | 'fit';
export type ScrollEffect = 'fade' | 'scale' | 'parallax' | 'hero';
export type SensoryKind = 'impact' | 'success' | 'warning' | 'error' | 'selection';
export type EdgeInsets4 = number | [number, number, number, number];
export type BlendModeKind = 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'plusLighter';
export type MaskKind = 'fade-bottom' | 'fade-top' | 'fade-x' | 'fade-y';
export type LoopAnimKind = 'shimmer' | 'pulse' | 'spin';
export type TextTimerStyle = 'timer' | 'relative' | 'offset';
export type InputContentType = 'otp' | 'email' | 'password' | 'name' | 'url' | 'phone';
export type InputAutoCap = 'none' | 'words' | 'sentences';

export interface ChartSeriesSpec {
  name?: string;
  points: number[];
  color?: string;
}

/** A stretch of a single line in its own colour: points `from`..`to` (indices, inclusive). The line
 *  takes the colour at full strength; an area chart fills under the stretch with it as given (so
 *  `#5AAE2ECC` fills at 80%). Later stretches win where they overlap. Engine feature `chart.segments`. */
export interface ChartSegment {
  from: number;
  to: number;
  color: string;
  /** Draw the stretch's line dashed (a gap with no readings, say). */
  dash?: boolean;
}

/** A horizontal band behind a single line: y values `from`..`to` in the data's units. A fully opaque
 *  `color` is drawn faint; `label` sits at the band's trailing edge. Engine feature `chart.bands`. */
export interface ChartBand {
  from: number;
  to: number;
  color?: string;
  label?: string;
}

/** Scrubbing a single line: a guide, a dot and a callout over the point under the finger.
 *  `labels[i]` is the callout's text for point i ("\n" breaks a line; empty: no callout).
 *  Engine feature `chart.scrub`. */
export interface ChartScrub {
  labels?: string[];
}

/** Where a live gesture has the view: `x`/`y` in pt from its laid-out place, `scale` 1 = natural size,
 *  `rotation` in degrees clockwise. */
export interface GestureState {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface GestureEnd extends GestureState {
  /** Speed at release, pt per second. */
  vx: number;
  vy: number;
  /** Which `snap` point it goes to, or -1. */
  snap: number;
  /** Where it comes to rest. With `snap` or `end: 'stay'`, keep it and pass it back as `at`. */
  to: GestureState;
}

/** A live gesture: the app moves the view with the finger by itself and tells the bundle when it
 *  begins, now and then while it runs, and when it ends. Engine feature `gesture.live`. */
export interface GestureSpec {
  /** Drag along one axis (a swipe along the other still scrolls) or both. */
  drag?: 'x' | 'y' | 'both';
  /** How far it may be dragged each way, in pt; a side left out has no limit. Left is left in RTL too. */
  bounds?: { left?: number; right?: number; top?: number; bottom?: number };
  /** Stretch past the bounds and pinch limits, and come back (default). `false` stops dead there. */
  rubber?: boolean;
  /** Points it settles on: the one nearest to where the finger was throwing it. A plain number is
   *  along the drag's axis (x for 'both'). */
  snap?: Array<number | [number, number]>;
  /** Without `snap`: spring back to `at` (default), or stay where it was let go. */
  end?: 'back' | 'stay';
  /** Two fingers scale it, between `min` (0.5) and `max` (4), around its centre. */
  pinch?: boolean | { min?: number; max?: number };
  /** Two fingers turn it, around its centre. */
  rotate?: boolean;
  /** Where it rests. When this changes the view springs there; the same value again moves nothing. */
  at?: Partial<GestureState>;
  /** The least time between two `onChange` calls, ms (default 100, at least 50). */
  every?: number;
  onBegin?: () => void;
  onChange?: (g: GestureState) => void;
  onEnd?: (g: GestureEnd) => void;
}

/** GestureSpec on the wire (`gs`). */
export interface MatchGestureWire {
  d?: 'x' | 'y' | 'xy';
  /** left, top, right, bottom; -1 = no limit. */
  b?: number[];
  nr?: boolean;
  /** x, y, x, y, … */
  sn?: number[];
  e?: 'stay';
  p?: [number, number];
  r?: boolean;
  at?: [number, number, number, number];
  ms?: number;
  /** Which events the bundle wants: b(egin), c(hange), e(nd). */
  on?: string;
  a?: string;
}

export type WidgetFamily =
  | 'small'
  | 'medium'
  | 'large'
  | 'extra-large'
  | 'accessory-circular'
  | 'accessory-rectangular'
  | 'accessory-inline';

export interface MatchWidgetMetaWire {
  /** Deep link URL opened when tapping the widget (iOS widgetURL / Android root PendingIntent). */
  url?: string;
  /** Suggested timeline refresh interval in minutes (advisory to OS scheduler). */
  refreshMinutes?: number;
  /** Optional accent hex color for lock-screen / tinted widget modes. */
  accent?: string;
  /** Families this widget supports. */
  families?: WidgetFamily[];
  /** Root inner padding inside the widget container (dp). */
  pad?: number;
  /** Widget family that produced this snapshot. */
  family?: WidgetFamily;
}

export interface MatchEnv {
  w: number;
  h: number;
  top: number;
  bottom: number;
  /** What the bars and cameras take at the sides: 0 on an upright phone, the side bar on iPhone Duo. The host keeps
   *  the content clear of them: `w - left - right` is the width it gets. */
  left: number;
  right: number;
  /** Where the crease of a partly folded iPhone Duo crosses the screen; null when flat, closed, or no foldable.
   *  Taller than wide: it divides left from right. Nothing to read or tap belongs on it. */
  fold: { x: number; y: number; w: number; h: number } | null;
  /** How much of the height the keyboard covers now, 0 while it is away: what a page can spare makes room for what is
   *  being typed. The host keeps the foot and the content above the keyboard by itself. */
  keyboard: number;
  scheme: 'light' | 'dark';
  dynamicType: string;
  reduceMotion: boolean;
  sizeClass: 'compact' | 'regular';
  locale: string;
  rtl: boolean;
  /** Present when rendering a home screen or lock screen widget. */
  widgetFamily?: WidgetFamily;
}

/** What a screen is showing, as the host names it (`{kind: "trail", id: "…"}`); every value a string. */
export interface MatchSubject {
  kind: string;
  id: string;
  [field: string]: string;
}

/** What the host told the bundle about itself (config key `host`). An app too old to send it
 *  reads as `{v: 0, caps: [], subject: null}`: no verbs, so a bundle hides what needs them. */
export interface MatchHostInfo {
  /** The host contract's version (1 = verbs + subject). */
  v: number;
  /** The app-wide verbs this app performs (`link.open`, `gpx.share`, …). */
  caps: string[];
  /** What the app's engine draws beyond the first wire (`canvas`, `chart.segments`, `chart.bands`, `chart.scrub`). */
  ui: string[];
  subject: MatchSubject | null;
  /** The data collections this app holds and their versions (`{trails: 2}`); empty without Match Data. */
  data: Record<string, number>;
}

/** What a bundle needs from the app it lands in. A bundle is offered to, and loaded by, only the
 *  apps that satisfy all of it; every other app keeps the newest build it does satisfy. */
export interface MatchRequires {
  /** App version ranges per platform, e.g. `{ios: ">=1.25 <1.27", android: ">=0.1.55"}`.
   *  A platform left out takes any version. Comparators: `>= > <= < =`, all must hold. */
  app?: { ios?: string; android?: string; [platform: string]: string | undefined };
  /** App-wide verbs the app must perform (`host.caps`). */
  caps?: string[];
  /** Engine features the app must draw (`host.ui`). */
  ui?: string[];
  /** Data collections and the lowest version of each the app must hold. */
  data?: Record<string, number>;
}

/** One comparison in a data query: a bare value means equality. */
export type MatchDataMatch =
  | string
  | number
  | boolean
  | null
  | { eq?: unknown; ne?: unknown; gt?: number | string; gte?: number | string; lt?: number | string; lte?: number | string; in?: unknown[]; contains?: string; exists?: boolean };

/** A read of one collection. Every `where` entry must hold; a field may be a dotted path. A string
 *  value of `$subject.<field>` is replaced by the screen's subject before the query runs. */
export interface MatchDataQuery {
  from: string;
  /** One record by id: the binding is that record (or null), not a list. */
  id?: string;
  where?: Record<string, MatchDataMatch>;
  /** Field to sort by, `-field` for descending; several sort in order. */
  order?: string | string[];
  limit?: number;
  offset?: number;
  /** Keep only these fields (and `id`). */
  select?: string[];
}

/** A value in a request body: `$doc.<field>` is the record's, `$fact.<name>` one the app adds when it
 *  sends (a position, the battery), anything else is itself. A missing one is left out. */
export type MatchSendValue = string | number | boolean | null | MatchSendValue[] | { [key: string]: MatchSendValue };

/** Where a collection's records go. The app makes the requests, also with no screen open, after a
 *  restart and when signal comes back; it allows only the endpoints and facts in its own schema. */
export interface MatchSend {
  /** Method and path; `{field}` is a field of the record: `POST /api/alerts/{target}`. */
  to: string;
  body?: Record<string, MatchSendValue>;
  /** Fields of the server's JSON answer kept in the record. */
  take?: string[];
  /** Seconds before a failed request is tried again (15), doubling up to `retryMaxSec` (900). */
  retrySec?: number;
  retryMaxSec?: number;
  /** After it arrived, send it again every so many seconds until the record matches `until`. */
  againSec?: number;
  until?: Record<string, MatchDataMatch>;
  /** Give up this many seconds after the first try (7 days). A change to the record starts over. */
  forSec?: number;
}

/** A collection a bundle brings along: `name` is `<bundle id>.<a-z0-9_>`, `version` only goes up. */
export interface MatchCollection {
  name: string;
  version?: number;
  /** `string number bool array object any`, `?` for optional. */
  fields?: Record<string, string>;
  migrations?: Array<{ to: number; rename?: Record<string, string>; set?: Record<string, unknown>; drop?: string[] }>;
  send?: MatchSend;
}

/** How far a record's sending is (`_send`). `sentAt` stays from the last time the server took it. */
export interface MatchSendState {
  /** `waiting` not there yet · `sent` there, still asking · `done` · `refused` the server said no, tried
   *  again slowly · `signin` nobody is signed in to send it as · `expired` given up. */
  state: 'waiting' | 'sent' | 'done' | 'refused' | 'signin' | 'expired';
  sentAt?: number;
  tries?: number;
  /** The last HTTP status; 0 when the server was not reached. */
  status?: number;
  error?: string;
}

export type TextStyle =
  | 'display'
  | 'title'
  | 'sub'
  | 'body'
  | 'label'
  | 'caption'
  | 'hero'
  | 'value'
  | 'lead'
  | 'detail'
  | 'mono'
  | 'button'
  | 'eyebrow'
  | 'badge';

export type ButtonStyle =
  | 'primary'
  | 'outline'
  | 'tool'
  | 'chip'
  | 'plain'
  | 'round'
  | 'icon'
  | 'cancel'
  | 'glass'
  | 'glass-prominent'
  | 'divider';

export type StatStyle = 'hero' | 'small';
export type RowFit = 'stack' | 'wrap';
export type AvatarSize = 'xs' | 's' | 'm' | 'l';
export type InputKind =
  | 'text'
  | 'multiline'
  | 'search'
  | 'email'
  | 'password'
  | 'number'
  | 'url'
  | 'phone'
  | 'slider'
  | 'slide'
  | 'stepper'
  | 'date'
  | 'time'
  | 'datetime'
  | 'color'
  | 'pick'
  | 'progress'
  | 'photo';
export type MenuStyle = 'fill' | 'chip' | 'link' | 'circle';
export type BoxAlign = 'top-start' | 'top-end' | 'top' | 'bottom-start' | 'bottom-end' | 'bottom' | 'center';
export type ImageFit = 'cover' | 'contain' | 'fit-width';
export type TabsStyle = 'pills' | 'segmented' | 'scroll' | 'glass';

/** `Shared/match-ui-schema.json` numKinds, as wire codes. */
export const NUM_KIND = { dash: 0, num: 1, clock: 2, time: 3, arrived: 4 } as const;
export type NumKind = keyof typeof NUM_KIND;

/** `Shared/match-ui-schema.json` units, as wire codes. */
export const UNIT = {
  none: 0,
  km: 1,
  mi: 2,
  m: 3,
  ft: 4,
  kmh: 5,
  mph: 6,
  per_km: 7,
  per_mi: 8,
  percent: 9,
} as const;
export type Unit = keyof typeof UNIT;

/** Wire representation of MatchNum: [kind code, value, decimals, unit code] —
 *  the exact shape rust/nav-core writes and both native parsers read. */
export type MatchNumWire = [number, number, number, number];

export type TextArgWire =
  | string
  | number
  | { k: string }
  | { n: MatchNumWire }
  | { text: MatchTextWire };

export type TextWeight =
  | 'ultralight'
  | 'thin'
  | 'light'
  | 'regular'
  | 'medium'
  | 'semibold'
  | 'bold'
  | 'heavy'
  | 'black';


export type MatchVecPaint = 'c' | string | number;
export type MatchVecGradient =
  | { k: 'l'; x1: number; y1: number; x2: number; y2: number; st: Array<[number, string]>; m?: number[] }
  | { k: 'r'; cx: number; cy: number; r: number; fx?: number; fy?: number; st: Array<[number, string]>; m?: number[] };
export interface MatchVecPath {
  d: string;
  f?: MatchVecPaint;
  s?: MatchVecPaint;
  sw?: number;
  lc?: 'r' | 's';
  lj?: 'r' | 'b';
  ml?: number;
  da?: number[];
  fr?: 'e';
  o?: number;
}
export interface MatchVector {
  id: string;
  vb: number[];
  p: MatchVecPath[];
  g?: MatchVecGradient[];
}

export interface MatchTextWire extends MatchNodeWire {
  t: 'text';
  k?: string;
  v?: string;
  args?: TextArgWire[];
  spans?: MatchTextWire[];
  s?: TextStyle;
  tone?: Tone;
  align?: Align;
  sz?: number;
  wt?: TextWeight;
  ff?: string;
  it?: boolean;
  tk?: number;
  ld?: number;
  cs?: 'upper' | 'lower';
  bg?: string;
  r?: number;
  ul?: boolean;
  st?: boolean;
  ms?: number;
  /** One line that scrolls when it doesn't fit. */
  mq?: boolean;
  sel?: boolean;
  md?: boolean;
  tm?: number;
  ts?: TextTimerStyle;
  gr?: string;
}

export interface ChoiceItemSpec {
  x: string;
  label: Key | MatchTextWire;
  on?: boolean;
}

export interface ChoiceItemWire {
  x: string;
  label: MatchTextWire;
  on?: boolean;
}

export interface MatchNodeWire {
  t: string;
  id?: string;
  tone?: Tone;
  a?: string;
  x?: string;
  /** Deep-link URL for widgets (iOS WidgetKit Link / Android PendingIntent ACTION_VIEW). */
  lu?: string;
  w?: number;
  align?: Align;
  [key: string]: unknown;
}

export interface MatchDialogWire {
  id: string;
  title: MatchTextWire;
  body?: MatchTextWire;
  s?: 'alert' | 'sheet';
  actions: MatchNodeWire[];
  dismiss: string;
}

export interface MatchSheetWire {
  id: string;
  title?: MatchTextWire;
  bg?: string;
  bleed?: boolean;
  dt?: SheetDetent[];
  cv?: boolean;
  dd?: boolean;
  cr?: number;
  zm?: string;
  body: MatchNodeWire[];
  foot: MatchNodeWire[];
  dismiss: string;
}

export interface MatchToolbarWire {
  l?: MatchNodeWire[];
  t?: MatchNodeWire[];
  b?: MatchNodeWire[];
}

export interface MatchSearchWire {
  v: string;
  ph?: MatchTextWire;
  a: string;
}

export interface MatchTabItemWire {
  x: string;
  label: MatchTextWire;
  i: string;
  badge?: string;
  /** The name a screen reader says, for a tab that shows only its icon. */
  al?: string;
}

export interface MatchPageWire {
  id: string;
  tt?: MatchTextWire;
  tm?: 'large' | 'inline' | 'floating';
  tb?: MatchToolbarWire;
  bg?: string;
  bleed?: boolean;
  back?: string;
  rf?: string;
  lay?: 'scroll' | 'list' | 'form' | 'fit' | 'center';
  zm?: string;
  body: MatchNodeWire[];
  foot?: MatchNodeWire[];
}

export interface MatchScreenWire {
  v: 1;
  lead: MatchNodeWire | null;
  peek: MatchNodeWire[];
  body: MatchNodeWire[];
  foot: MatchNodeWire[];
  vecs?: Record<string, Omit<MatchVector, 'id'>>;
  dialog?: MatchDialogWire;
  sheet?: MatchSheetWire;
  bg?: string;
  footFloat?: boolean;
  anim?: boolean;
  bleed?: boolean;
  scheme?: 'light' | 'dark' | 'system';
  tint?: string;
  back?: MatchNodeWire;
  fit?: boolean;
  lay?: ScreenLayout;
  head?: MatchNodeWire[];
  sy?: string;
  ss?: number;
  tt?: MatchTextWire;
  tm?: 'large' | 'inline';
  /** The screen's way back (a tap action), drawn by the host's bar beside `tt`. */
  ba?: string;
  tb?: MatchToolbarWire;
  sr?: MatchSearchWire;
  rf?: string;
  pg?: MatchPageWire[];
  tabs?: MatchTabItemWire[];
  tab?: string;
  ta?: string;
  /** dp of scroll over which the floating title bar fades in; absent or 0 keeps the bar inline. */
  bo?: number;
  /** Present when this screen payload represents a home screen / lock screen widget. */
  widget?: MatchWidgetMetaWire;
}

export interface MatchCommandWire {
  c: string;
  [key: string]: string;
}

export interface MatchSessionAPI {
  setConfig(key: string, json: string): boolean;
  update(factsJson: string): boolean;
  tap(action: string, arg?: string): boolean;
  event(json: string): boolean;
  advance(ms: number): boolean;
  nextTimerMs(): number;
  restore?(stateJson: string): boolean;
  screenObject?(part?: string): MatchScreenWire;
  screenJson(part?: string): string;
  commandsJson(): string;
  stateJson(): string;
}

/** The app's colours by the engine's tone names, each a CSS hex. Any other name becomes a tone too. */
export type MatchTones = Partial<Record<
  'background' | 'raised' | 'line' | 'ink' | 'soft' | 'dim' | 'tint' | 'sheet' | 'green' | 'red' | 'orange' | 'amber' | 'blue' | 'violet' | 'slate',
  string
>> & Record<string, string>;

/** One look for every screen and both phones: `createMatchBundle({ theme: { light: {…}, dark: {…} } })`. */
export interface MatchBundleTheme {
  light: MatchTones;
  dark?: MatchTones;
}

export interface MatchBundleExport {
  id: string;
  version: string;
  minSchema: number;
  requires?: MatchRequires;
  data?: Record<string, MatchDataQuery>;
  collections?: MatchCollection[];
  theme?: MatchBundleTheme;
  createSession(): MatchSessionAPI;
}

export interface MatchWidgetBundleExport extends MatchBundleExport {
  kind: 'widget';
  families: WidgetFamily[];
  renderWidget(family: WidgetFamily, factsJson?: string, envJson?: string): string;
}
