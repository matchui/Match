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
export type VAlign = 'top' | 'center' | 'bottom' | 'baseline';
export type Surface = 'default' | 'glass' | 'glass-tint' | 'elevated' | 'inset' | 'solid' | 'soft' | 'line';
export type Justify = 'start' | 'center' | 'end' | 'between' | 'around';
export type ChartKind = 'bar' | 'ring' | 'line' | 'area';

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
export type InputKind = 'text' | 'multiline' | 'search' | 'email' | 'password' | 'number' | 'slider';
export type MenuStyle = 'fill' | 'chip' | 'link';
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
  w?: number;
  align?: Align;
  [key: string]: unknown;
}

export interface MatchDialogWire {
  id: string;
  title: MatchTextWire;
  body?: MatchTextWire;
  actions: MatchNodeWire[];
  dismiss: string;
}

export interface MatchSheetWire {
  id: string;
  title?: MatchTextWire;
  bg?: string;
  body: MatchNodeWire[];
  foot: MatchNodeWire[];
  dismiss: string;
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
}

export interface MatchCommandWire {
  c: string;
  [key: string]: string;
}

export interface MatchSessionAPI {
  setConfig(key: string, json: string): boolean;
  update(factsJson: string): boolean;
  tap(action: string, arg?: string): boolean;
  event?(json: string): boolean;
  restore?(stateJson: string): boolean;
  screenJson(part?: string): string;
  commandsJson(): string;
  stateJson(): string;
}

export interface MatchBundleExport {
  id: string;
  version: string;
  minSchema: number;
  createSession(): MatchSessionAPI;
}
