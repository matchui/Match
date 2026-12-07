// Typed Match UI JSX primitives.
// Every intrinsic primitive is exported as its wire tag string at runtime
// (typed as a JSX component for TypeScript), so `<Col gap={8}>` compiles
// directly to a single VNode `{ type: 'col', props }` with zero wrapper calls
// or double-VNode allocations.

import { jsx, keyText, lit, type Child, type VNode } from './index';
import type { CatalogArgs, Key } from 'match-jsx/catalog';
import type {
  Align,
  AvatarSize,
  BoxAlign,
  ButtonStyle,
  ChartKind,
  ChoiceItemSpec,
  ImageFit,
  InputKind,
  Justify,
  MenuStyle,
  MatchNumWire,
  MatchTextWire,
  MatchVector,
  RowFit,
  StatStyle,
  Surface,
  TabsStyle,
  TextArgWire,
  TextStyle,
  TextWeight,
  Tone,
  VAlign,
} from './types';

type Primitive<P> = (props: P) => VNode;
type TextProp = Key | MatchTextWire;

export const Screen = '__screen__' as unknown as Primitive<{
  lead?: Child;
  peek?: Child;
  foot?: Child;
  dialog?: Child;
  sheet?: Child;
  bg?: string;
  footFloat?: boolean;
  animate?: boolean;
  children?: Child;
}>;

export const Dialog = '__dialog__' as unknown as Primitive<{
  id: string;
  title: TextProp;
  body?: TextProp;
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
  foot?: Child;
  dismiss?: string;
  onDismiss?: () => void;
  children?: Child;
}>;

export const Stack = 'stack' as unknown as Primitive<{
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
  radius?: number;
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
  children?: Child;
}>;

export const Col = 'col' as unknown as Primitive<{
  id?: string;
  gap?: number;
  pad?: number;
  /** Horizontal padding in dp/pt; wins over `pad` on that axis. */
  padX?: number;
  /** Vertical padding in dp/pt; wins over `pad` on that axis. */
  padY?: number;
  align?: Align;
  weight?: number;
  children?: Child;
}>;

export const Row = 'row' as unknown as Primitive<{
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
  radius?: number;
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
  children?: Child;
}>;

export const Grid = 'grid' as unknown as Primitive<{
  id?: string;
  cols?: number[];
  gap?: number;
  weight?: number;
  children?: Child;
}>;

export const List = 'list' as unknown as Primitive<{
  id?: string;
  dir?: 'v' | 'h';
  cols?: number[];
  gap?: number;
  weight?: number;
  children?: Child;
}>;

export const HScroll = 'hscroll' as unknown as Primitive<{
  id?: string;
  gap?: number;
  weight?: number;
  children?: Child;
}>;

export const Card = 'card' as unknown as Primitive<{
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
  radius?: number;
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
  children?: Child;
}>;

export const Box = 'box' as unknown as Primitive<{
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
  radius?: number;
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
  children?: Child;
}>;

export const Image = 'image' as unknown as Primitive<{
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
  w?: number;
  h?: number;
  size?: number;
  radius?: number;
  rot?: number;
  color?: string;
  tone?: Tone;
  ring?: boolean;
  dot?: boolean;
  blur?: number;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
}>;

export const Chart = 'chart' as unknown as Primitive<{
  id?: string;
  kind?: ChartKind;
  value?: number;
  points?: number[];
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
  children?: Child;
}>;

export const Section = 'section' as unknown as Primitive<{
  id?: string;
  title: TextProp;
  detail?: TextProp;
  open?: boolean;
  action?: string;
  arg?: string;
  weight?: number;
  onTap?: (arg: string) => void;
  children?: Child;
}>;

export interface TextSpan {
  k?: Key;
  v?: string | number;
  n?: MatchNumWire;
  style?: TextStyle;
  tone?: Tone;
  color?: string;
  size?: number;
  fontWeight?: TextWeight;
  mono?: boolean;
}

export const Text = 'text' as unknown as <K extends Key>(props: {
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
  maxLines?: number;
  size?: number;
  fontWeight?: TextWeight;
  mono?: boolean;
  weight?: number;
  flex?: number;
  children?: string | number;
}) => VNode;

export const Num = 'num' as unknown as Primitive<{
  id?: string;
  n: MatchNumWire;
  style?: TextStyle;
  tone?: Tone;
  color?: string;
  size?: number;
  fontWeight?: TextWeight;
  weight?: number;
}>;

export const Icon = 'icon' as unknown as Primitive<{
  id?: string;
  icon: string;
  size?: number;
  symbol?: string;
  tone?: Tone;
  color?: string;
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

export const Button = 'button' as unknown as Primitive<{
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
  radius?: number;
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
  weight?: number;
  flex?: number;
  children?: Child;
}>;

export const Toggle = 'toggle' as unknown as Primitive<{
  id?: string;
  on: boolean;
  label: TextProp;
  off?: boolean;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
}>;

export const Switch = Toggle;

export const Choice = 'choice' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  items: ChoiceItemSpec[];
  action?: string;
  onSelect?: (x: string) => void;
}>;

export const Tabs = 'tabs' as unknown as Primitive<{
  id?: string;
  items: ChoiceItemSpec[];
  style?: TabsStyle;
  action?: string;
  onSelect?: (x: string) => void;
}>;

export const Input = 'input' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  placeholder?: TextProp;
  value: string;
  kind?: InputKind;
  off?: boolean;
  action?: string;
  onCommit?: (value: string) => void;
}>;

export const Menu = 'menu' as unknown as Primitive<{
  id?: string;
  label: TextProp;
  icon?: string;
  tone?: Tone;
  /** Trigger look: `fill` (default green capsule/chip), `chip` (a neutral unlit chip), `link` (bare green text). */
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

export const Bar = 'bar' as unknown as Primitive<{
  id?: string;
  value: number;
  h?: number;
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

export const Ring = 'ring' as unknown as Primitive<{
  id?: string;
  value: number;
  size?: number;
  strokeWidth?: number;
  track?: string;
  tone?: Tone;
  children?: Child;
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

export const Dot = 'dot' as unknown as Primitive<{
  id?: string;
  tone: Tone;
}>;

export const Spacer = 'spacer' as unknown as Primitive<Record<string, never>>;

export const Divider = 'divider' as unknown as Primitive<{
  /** Draw a vertical hairline inside a `Row` instead of a horizontal hairline. */
  vertical?: boolean;
}>;

// --- High-level Expressive & Liquid Glass Kit --------------------------------

/** Native Liquid Glass card (iOS 26 `.glassEffect`, iOS 18 `.ultraThinMaterial`, Android rimmed surface). */
export function GlassCard(props: {
  id?: string;
  tone?: Tone;
  radius?: number;
  pad?: number;
  gap?: number;
  w?: number;
  h?: number;
  action?: string;
  arg?: string;
  onTap?: (arg: string) => void;
  children?: Child;
}) {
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
  radius?: number;
  pad?: number;
  children?: Child;
}) {
  const items = Array.isArray(props.children) ? props.children.filter(Boolean) : [props.children].filter(Boolean);
  const interleaved: Child[] = [];
  for (let i = 0; i < items.length; i++) {
    if (i > 0) interleaved.push(jsx('divider', { vertical: true }));
    interleaved.push(items[i]);
  }
  return jsx('box', {
    id: props.id,
    surface: 'inset',
    radius: props.radius ?? 16,
    pad: props.pad ?? 12,
    fill: true,
    children: jsx('row', { gap: 12, valign: 'center', children: interleaved }),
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
