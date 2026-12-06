// Match JSX micro-runtime: React-like hooks (useState, useReducer, useMemo, useRef) +
// declarative JSX compilation directly to Match UI v1 wire JSON.
//
// Zero external dependencies, synchronous execution. Runs identically in Node,
// browser (match-dev), iOS JavaScriptCore, and Android quickjs-ng (rust/match-js).

import { hue as computeHue, initials as computeInitials } from './format';
import type { CatalogArgs, Key } from 'match-jsx/catalog';
import type {
  Align,
  ChoiceItemSpec,
  ChoiceItemWire,
  MatchCommandWire,
  MatchDialogWire,
  MatchNodeWire,
  MatchScreenWire,
  MatchSessionAPI,
  MatchSheetWire,
  MatchTextWire,
  TextArgWire,
  TextStyle,
  Tone,
} from './types';

export type Child =
  | VNode
  | MatchNodeWire
  | string
  | number
  | boolean
  | null
  | undefined
  | Child[];

export interface VNode {
  type: string | ComponentFn;
  props: Record<string, any>;
  key?: string | number;
  scopePath?: string;
}

export type ComponentFn<P = any> = (props: P) => VNode | MatchNodeWire | null;

export const Fragment = '__fragment__';

export function jsx(
  type: string | ComponentFn,
  props: Record<string, any> | null,
  key?: string | number,
): any {
  const p = props ?? {};
  // Fast path: when rendering inside an active session, lower intrinsic tags
  // straight to MatchNodeWire objects — zero intermediate VNode allocation.
  if (
    activeCtx !== null &&
    typeof type === 'string' &&
    type.charCodeAt(0) !== 95 /* '_' for __fragment__, __screen__, __dialog__, __sheet__ */
  ) {
    return renderIntrinsic(type, p, activeCtx, key);
  }
  return { type, props: p, key, scopePath: activeCtx ? activeCtx.currentScope.path : '' };
}

export const jsxs = jsx;
export const jsxDEV = jsx;

// --- Text & Num helpers ------------------------------------------------------

/** Schema wire shape of one format argument: `{"v"}`, `{"i"}`, `{"k"}`,
 *  `{"n"}` or `{"text"}` — what rust/nav-core writes and the native parsers
 *  read. Authoring shorthand (a bare string or number) is normalized here. */
function wireArg(arg: TextArgWire): unknown {
  if (typeof arg === 'string') return { v: arg };
  if (typeof arg === 'number') return { i: arg };
  return arg;
}

function wireArgs(args: readonly TextArgWire[] | undefined): unknown[] | undefined {
  if (!args || args.length === 0) return undefined;
  const out = new Array(args.length);
  for (let i = 0; i < args.length; i++) out[i] = wireArg(args[i]);
  return out;
}

export function txt(
  keyOrLit: string | MatchTextWire,
  style: TextStyle = 'body',
  opts?: { tone?: Tone; align?: Align; args?: readonly TextArgWire[]; literal?: boolean },
): MatchTextWire {
  if (typeof keyOrLit !== 'string') {
    if (!opts?.tone && !opts?.align) return keyOrLit;
    const out: MatchTextWire = { ...keyOrLit };
    if (opts.tone) out.tone = opts.tone;
    if (opts.align) out.align = opts.align;
    return out;
  }
  const out: MatchTextWire = opts?.literal
    ? { t: 'text', v: keyOrLit, s: style }
    : { t: 'text', k: keyOrLit, s: style };
  const wa = wireArgs(opts?.args);
  if (wa) out.args = wa as TextArgWire[];
  if (opts?.tone) out.tone = opts.tone;
  if (opts?.align) out.align = opts.align;
  return out;
}

export function lit(
  value: string,
  style: TextStyle = 'body',
  opts?: { tone?: Tone; align?: Align },
): MatchTextWire {
  return txt(value, style, { ...opts, literal: true });
}

export function keyText<K extends Key>(
  key: K,
  style: TextStyle = 'body',
  args?: CatalogArgs[K],
  opts?: { tone?: Tone; align?: Align },
): MatchTextWire {
  return txt(key, style, { ...opts, args: args as readonly TextArgWire[] | undefined, literal: false });
}

export function t<K extends Key>(key: K, ...args: CatalogArgs[K]): MatchTextWire {
  const out: MatchTextWire = { t: 'text', k: key, s: undefined };
  const wa = wireArgs(args as readonly TextArgWire[]);
  if (wa) out.args = wa as TextArgWire[];
  return out;
}

/** Joins multiple MatchTextWire items into one single flowing text paragraph
 *  using `radio.meta_pair` (`%1$s · %2$s`) so bullets never orphan across wraps. */
export function joinText(
  parts: MatchTextWire[],
  style: TextStyle = 'caption',
  tone?: Tone,
): MatchTextWire | null {
  if (parts.length === 0) return null;
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) {
    acc = keyText('radio.meta_pair', style, [{ text: acc }, { text: parts[i] }], tone ? { tone } : undefined);
  }
  return acc;
}

// --- Hook & Session Runtime --------------------------------------------------

interface HookScope {
  path: string;
  states: any[];
  setters: any[];
  hookIndex: number;
  tapIndex: number;
  visited: boolean;
}

interface RenderContext {
  scopes: Map<string, HookScope>;
  currentScope: HookScope;
  componentCounts: Map<string, number>;
  actionCounts: Map<string, number>;
  fnIds: WeakMap<object, number>;
  nextFnId: number;
  tapHandlers: Map<string, (arg: string) => void>;
  commands: MatchCommandWire[];
  dirty: boolean;
}

let activeCtx: RenderContext | null = null;

function requireCtx(hookName: string): RenderContext {
  if (!activeCtx) {
    throw new Error(`${hookName} must be called during a Match JSX render`);
  }
  return activeCtx;
}

function getScope(ctx: RenderContext, path: string): HookScope {
  let scope = ctx.scopes.get(path);
  if (!scope) {
    scope = { path, states: [], setters: [], hookIndex: 0, tapIndex: 0, visited: false };
    ctx.scopes.set(path, scope);
  }
  return scope;
}

function enterScope(ctx: RenderContext, scope: HookScope): HookScope {
  const prev = ctx.currentScope;
  scope.hookIndex = 0;
  scope.tapIndex = 0;
  scope.visited = true;
  ctx.currentScope = scope;
  return prev;
}

function fnId(ctx: RenderContext, fn: ComponentFn): number {
  let id = ctx.fnIds.get(fn as object);
  if (id === undefined) {
    id = ctx.nextFnId++;
    ctx.fnIds.set(fn as object, id);
  }
  return id;
}

function componentScopePath(ctx: RenderContext, vnode: VNode): string {
  const parent = vnode.scopePath ?? '';
  const id = fnId(ctx, vnode.type as ComponentFn);
  let occurrence: string;
  if (vnode.key !== undefined && vnode.key !== null) {
    occurrence = String(vnode.key);
  } else {
    const countKey = `${parent}|${id}`;
    const n = ctx.componentCounts.get(countKey) ?? 0;
    ctx.componentCounts.set(countKey, n + 1);
    occurrence = String(n);
  }
  return `${parent}/${id}:${occurrence}`;
}

function invokeComponent(ctx: RenderContext, vnode: VNode): any {
  const scope = getScope(ctx, componentScopePath(ctx, vnode));
  const prev = enterScope(ctx, scope);
  try {
    return (vnode.type as ComponentFn)(vnode.props);
  } finally {
    ctx.currentScope = prev;
  }
}

function withScope<T>(ctx: RenderContext, path: string | undefined, fn: () => T): T {
  if (path === undefined || path === ctx.currentScope.path) return fn();
  const prev = ctx.currentScope;
  ctx.currentScope = getScope(ctx, path);
  try {
    return fn();
  } finally {
    ctx.currentScope = prev;
  }
}

export function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
  const ctx = requireCtx('useState');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  if (idx >= scope.states.length) {
    scope.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
    scope.setters[idx] = (next: T | ((prev: T) => T)) => {
      const prev = scope.states[idx];
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      if (!Object.is(prev, resolved)) {
        scope.states[idx] = resolved;
        ctx.dirty = true;
      }
    };
  }
  return [scope.states[idx], scope.setters[idx]];
}

export function useReducer<S, A>(
  reducer: (state: S, action: A) => S,
  initial: S | (() => S),
): [S, (action: A) => void] {
  const ctx = requireCtx('useReducer');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  if (idx >= scope.states.length) {
    scope.states[idx] = typeof initial === 'function' ? (initial as () => S)() : initial;
  }
  // Store latest reducer reference on the setter slot so closures never go stale.
  let slot = scope.setters[idx] as { reducer: (s: S, a: A) => S; dispatch: (a: A) => void } | undefined;
  if (!slot) {
    slot = {
      reducer,
      dispatch: (action: A) => {
        const prev = scope.states[idx];
        const next = slot!.reducer(prev, action);
        if (!Object.is(prev, next)) {
          scope.states[idx] = next;
          ctx.dirty = true;
        }
      },
    };
    scope.setters[idx] = slot;
  } else {
    slot.reducer = reducer;
  }
  return [scope.states[idx], slot.dispatch];
}

export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
  const ctx = requireCtx('useMemo');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  const prev = scope.states[idx] as { deps: readonly unknown[]; value: T } | undefined;
  if (prev && prev.deps.length === deps.length) {
    let same = true;
    for (let i = 0; i < deps.length; i++) {
      if (!Object.is(prev.deps[i], deps[i])) {
        same = false;
        break;
      }
    }
    if (same) return prev.value;
  }
  const value = factory();
  scope.states[idx] = { deps, value };
  return value;
}

export function useRef<T>(initial: T): { current: T } {
  const ctx = requireCtx('useRef');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  if (idx >= scope.states.length) {
    scope.states[idx] = { current: initial };
  }
  return scope.states[idx];
}

/** Registers a named Match action handler (e.g. "help_open", "settings_open_page")
 *  that can be invoked by the host even when no matching button is mounted. */
export function useAction(action: string, handler: (arg: string) => void): void {
  const ctx = requireCtx('useAction');
  ctx.tapHandlers.set(action, handler);
}

export function emitCommand(cmd: string, params?: Record<string, string | boolean | number | undefined>): void {
  const ctx = requireCtx('emitCommand');
  const entry: MatchCommandWire = { c: cmd };
  if (params) {
    for (const k in params) {
      const v = params[k];
      if (v !== undefined && v !== null) {
        entry[k] = String(v);
      }
    }
  }
  ctx.commands.push(entry);
}

// --- Tree Rendering ----------------------------------------------------------

function registerTap(
  ctx: RenderContext,
  handler?: (arg: string) => void,
  explicitAction?: string,
  nodeId?: string,
): string | undefined {
  if (explicitAction) {
    if (handler && !ctx.tapHandlers.has(explicitAction)) {
      ctx.tapHandlers.set(explicitAction, handler);
    }
    return explicitAction;
  }
  if (!handler) return undefined;
  const scope = ctx.currentScope;
  const base = nodeId ? `@${nodeId}` : `@${scope.path}#${scope.tapIndex++}`;
  const n = (ctx.actionCounts.get(base) ?? 0) + 1;
  ctx.actionCounts.set(base, n);
  const id = n === 1 ? base : `${base}#${n}`;
  ctx.tapHandlers.set(id, handler);
  return id;
}

function resolveVNode(node: any, ctx: RenderContext): any {
  let cur = node;
  while (cur && typeof cur === 'object' && typeof cur.type === 'function') {
    cur = invokeComponent(ctx, cur as VNode);
  }
  return cur;
}

function flattenChildren(children: Child, ctx: RenderContext, out: MatchNodeWire[]): void {
  if (children === null || children === undefined || typeof children === 'boolean') return;
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) flattenChildren(children[i], ctx, out);
    return;
  }
  if (typeof children === 'string' || typeof children === 'number') {
    out.push({ t: 'text', v: String(children), s: 'body' });
    return;
  }
  if ('t' in children && typeof children.t === 'string') {
    out.push(children as MatchNodeWire);
    return;
  }
  const vnode = children as VNode;
  if (vnode.type === Fragment) {
    flattenChildren(vnode.props.children, ctx, out);
    return;
  }
  if (typeof vnode.type === 'function') {
    const rendered = invokeComponent(ctx, vnode);
    if (rendered) flattenChildren(rendered, ctx, out);
    return;
  }
  const node = withScope(ctx, vnode.scopePath, () => renderIntrinsic(vnode.type as string, vnode.props, ctx, vnode.key));
  if (node) out.push(node);
}

function renderTextProp(val: string | MatchTextWire | undefined, defaultStyle: TextStyle): MatchTextWire | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string') return { t: 'text', k: val, s: defaultStyle };
  if (val.s) return val;
  return { ...val, s: defaultStyle };
}

function renderChoiceItems(items: ChoiceItemSpec[] | undefined): ChoiceItemWire[] {
  if (!items || items.length === 0) return [];
  const out: ChoiceItemWire[] = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const wire: ChoiceItemWire = {
      x: it.x,
      label: renderTextProp(it.label, 'button')!,
    };
    if (it.on) wire.on = true;
    out[i] = wire;
  }
  return out;
}

function renderDialog(val: Child, ctx: RenderContext): MatchDialogWire | undefined {
  const v = resolveVNode(val, ctx);
  if (!v || typeof v !== 'object') return undefined;
  if (v.type !== '__dialog__') return undefined;
  const p = v.props;
  const actions: MatchNodeWire[] = [];
  if (p.actions) flattenChildren(p.actions, ctx, actions);
  if (p.children) flattenChildren(p.children, ctx, actions);
  const dismiss = registerTap(ctx, p.onDismiss, p.dismiss) ?? '';
  const wire: MatchDialogWire = {
    id: p.id,
    title: renderTextProp(p.title, 'title')!,
    actions,
    dismiss,
  };
  if (p.body !== undefined && p.body !== null) {
    wire.body = renderTextProp(p.body, 'body');
  }
  return wire;
}

function renderSheet(val: Child, ctx: RenderContext): MatchSheetWire | undefined {
  const v = resolveVNode(val, ctx);
  if (!v || typeof v !== 'object') return undefined;
  if (v.type !== '__sheet__') return undefined;
  const p = v.props;
  const body: MatchNodeWire[] = [];
  const foot: MatchNodeWire[] = [];
  if (p.children) flattenChildren(p.children, ctx, body);
  if (p.foot) flattenChildren(p.foot, ctx, foot);
  const dismiss = registerTap(ctx, p.onDismiss, p.dismiss) ?? '';
  const wire: MatchSheetWire = {
    id: p.id,
    body,
    foot,
    dismiss,
  };
  if (p.title !== undefined && p.title !== null) {
    wire.title = renderTextProp(p.title, 'title');
  }
  return wire;
}

function renderIntrinsic(
  tag: string,
  props: Record<string, any>,
  ctx: RenderContext,
  key?: string | number,
): MatchNodeWire | null {
  const base: MatchNodeWire = { t: tag };
  if (props.id) base.id = props.id;
  else if (key !== undefined && key !== null) base.id = String(key);
  if (props.tone) base.tone = props.tone;
  if (props.weight !== undefined) base.w = props.weight;

  switch (tag) {
    case 'col': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.pad !== undefined && props.pad > 0) base.pad = props.pad;
      if (props.align) base.align = props.align;
      base.c = c;
      return base;
    }
    case 'row': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.fit) base.fit = props.fit;
      if (props.valign) base.va = props.valign;
      if (props.pad !== undefined && props.pad > 0) base.pad = props.pad;
      base.c = c;
      return base;
    }
    case 'grid': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      base.cols = props.cols ?? [2, 1];
      if (props.gap !== undefined) base.gap = props.gap;
      base.c = c;
      return base;
    }
    case 'card': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (props.surface) base.sf = props.surface;
      if (props.bg) {
        base.bg = Array.isArray(props.bg) ? props.bg.join(',') : String(props.bg);
      }
      if (props.bleed) base.bleed = true;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.border !== undefined) base.bd = props.border;
      if (props.pad !== undefined) base.pad = props.pad;
      if (props.gap !== undefined) base.gap = props.gap;
      base.c = c;
      return base;
    }
    case 'box': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (props.align) base.al = props.align;
      if (props.surface) base.sf = props.surface;
      if (props.bg) {
        base.bg = Array.isArray(props.bg) ? props.bg.join(',') : String(props.bg);
      }
      if (props.pad !== undefined) base.pad = props.pad;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.border !== undefined) base.bd = props.border;
      if (props.borderWidth !== undefined) base.bw = props.borderWidth;
      if (props.dashed) base.dash = true;
      if (props.fill !== undefined) base.fill = !!props.fill;
      base.c = c;
      return base;
    }
    case 'img': {
      base.url = String(props.src ?? props.url ?? '');
      if (props.fit) base.fit = props.fit;
      if (props.ratio !== undefined) base.rat = props.ratio;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.radius !== undefined) base.r = props.radius;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      return base;
    }
    case 'list':
    case 'hscroll': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      base.c = c;
      return base;
    }
    case 'section': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      base.title = renderTextProp(props.title, 'eyebrow');
      if (props.detail) base.detail = renderTextProp(props.detail, 'sub');
      base.open = props.open !== undefined ? !!props.open : true;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      base.c = c;
      return base;
    }
    case 'text': {
      if (props.text && typeof props.text === 'object') {
        const out: MatchNodeWire = { ...props.text };
        out.s = props.style ?? (props.text as MatchTextWire).s ?? 'body';
        if (props.id) out.id = props.id;
        else if (key !== undefined && key !== null) out.id = String(key);
        if (props.tone) out.tone = props.tone;
        if (props.align) out.align = props.align;
        if (props.maxLines !== undefined) out.ml = props.maxLines;
        if (props.weight !== undefined) out.w = props.weight;
        if (props.size !== undefined) out.sz = props.size;
        if (props.fontWeight !== undefined) out.wt = props.fontWeight;
        return out;
      }
      const style: TextStyle = props.style ?? 'body';
      if (props.k) {
        base.k = props.k;
      } else if (props.v !== undefined) {
        base.v = props.v;
      } else if (typeof props.children === 'string' || typeof props.children === 'number') {
        base.v = String(props.children);
      }
      const wa2 = wireArgs(props.args);
      if (wa2) base.args = wa2;
      base.s = style;
      if (props.align) base.align = props.align;
      if (props.maxLines !== undefined) base.ml = props.maxLines;
      if (props.size !== undefined) base.sz = props.size;
      if (props.fontWeight !== undefined) base.wt = props.fontWeight;
      return base;
    }
    case 'num': {
      base.n = props.n;
      base.s = props.style ?? 'value';
      return base;
    }
    case 'icon': {
      base.i = props.icon;
      if (props.size !== undefined) base.sz = props.size;
      if (props.symbol) base.sf = props.symbol;
      return base;
    }
    case 'tile': {
      base.i = props.icon;
      return base;
    }
    case 'stat': {
      base.k = props.label;
      if (props.icon) base.i = props.icon;
      base.n = props.n;
      base.s = props.style ?? 'small';
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      return base;
    }
    case 'button': {
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      base.a = a ?? '';
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'button');
      if (props.icon) base.i = props.icon;
      if (props.trailingIcon) base.ti = props.trailingIcon;
      base.s = props.style ?? 'primary';
      if (props.lit) base.lit = true;
      if (props.off) base.off = true;
      if (props.busy) base.busy = true;
      if (props.fill !== undefined) base.fill = !!props.fill;
      if (props.surface) base.sf = props.surface;
      return base;
    }
    case 'switch': {
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      base.a = a ?? '';
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      base.on = !!props.on;
      base.label = renderTextProp(props.label, 'body');
      if (props.off) base.off = true;
      return base;
    }
    case 'choice': {
      const a = registerTap(ctx, props.onSelect ?? props.onTap, props.action, base.id);
      base.a = a ?? '';
      base.label = renderTextProp(props.label, 'label');
      base.items = renderChoiceItems(props.items);
      return base;
    }
    case 'tabs': {
      const a = registerTap(ctx, props.onSelect ?? props.onTap, props.action, base.id);
      base.a = a ?? '';
      base.items = renderChoiceItems(props.items);
      if (props.style) base.st = props.style;
      return base;
    }
    case 'input': {
      const a = registerTap(ctx, props.onCommit ?? props.onTap, props.action, base.id);
      base.a = a ?? '';
      base.label = renderTextProp(props.label, 'label');
      if (props.placeholder !== undefined) base.ph = renderTextProp(props.placeholder, 'body');
      base.v = props.value ?? '';
      base.kind = props.kind ?? 'text';
      if (props.off) base.off = true;
      return base;
    }
    case 'avatar': {
      const user = String(props.user ?? props.id ?? '');
      base.id = user;
      if (props.url) base.url = props.url;
      base.ini = props.initials !== undefined ? props.initials : computeInitials(String(props.name ?? ''));
      base.hue = props.hue !== undefined ? props.hue : computeHue(user);
      if (props.dot) base.dot = true;
      if (props.ring) base.ring = true;
      base.s = props.size ?? 'm';
      return base;
    }
    case 'menu': {
      base.label = renderTextProp(props.label, 'button');
      if (props.icon) base.i = props.icon;
      if (props.compact) base.compact = true;
      const items: MatchNodeWire[] = [];
      if (props.items) flattenChildren(props.items, ctx, items);
      if (props.children) flattenChildren(props.children, ctx, items);
      base.items = items;
      return base;
    }
    case 'lead': {
      base.i = props.icon;
      if (props.rot !== undefined) base.rot = props.rot;
      base.title = renderTextProp(props.title, 'lead');
      if (props.detail !== undefined) base.detail = renderTextProp(props.detail, 'detail');
      if (props.note !== undefined) base.note = renderTextProp(props.note, 'caption');
      if (props.buttons) {
        const btns: MatchNodeWire[] = [];
        flattenChildren(props.buttons, ctx, btns);
        if (btns.length > 0) base.btns = btns;
      }
      if (props.more && props.more > 0) {
        base.more = props.more;
        if (props.open) base.open = true;
      }
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'chip': {
      base.label = renderTextProp(props.label, 'badge');
      if (props.icon) base.i = props.icon;
      if (props.lit) base.lit = true;
      if (props.surface) base.sf = props.surface;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      return base;
    }
    case 'slot': {
      base.slot = props.name;
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'body');
      if (props.state !== undefined) base.state = props.state;
      if (props.arg !== undefined) base.x = props.arg;
      if (props.n !== undefined) base.n = props.n;
      if (props.box !== undefined) base.box = props.box;
      if (props.p !== undefined) base.p = props.p;
      return base;
    }
    case 'spacer':
    case 'dot':
      return base;
    case 'divider':
      if (props.vertical) base.v = true;
      return base;
    case 'bar':
      base.v = props.value ?? 0;
      if (props.h !== undefined) base.h = props.h;
      return base;
    case 'stars': {
      base.v = props.value ?? 0;
      if (props.max !== undefined) base.max = props.max;
      if (props.size !== undefined) base.sz = props.size;
      const a = registerTap(ctx, props.onRate ?? props.onTap, props.action, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'ring': {
      base.v = props.value ?? 0;
      if (props.size !== undefined) base.sz = props.size;
      if (props.strokeWidth !== undefined) base.bw = props.strokeWidth;
      if (props.track) base.bg = props.track;
      const c: MatchNodeWire[] = [];
      if (props.children !== undefined) flattenChildren(props.children, ctx, c);
      base.c = c;
      return base;
    }
    case 'slider': {
      base.v = props.value ?? 0;
      if (props.min !== undefined) base.min = props.min;
      if (props.max !== undefined) base.max = props.max;
      if (props.step !== undefined) base.step = props.step;
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange ?? props.onTap, props.action, base.id);
      if (a) base.a = a;
      return base;
    }
    default:
      throw new Error(`Unknown Match JSX intrinsic node: ${tag}`);
  }
}

// --- Session Factory ---------------------------------------------------------

export interface MatchScreenDefinition<Facts = Record<string, any>, Config = Record<string, any>> {
  id: string;
  version: string;
  minSchema?: number;
  parseConfig?: (key: string, json: string, prev: Config) => Config | null;
  defaultConfig?: () => Config;
  /** Optional imperative handler for named host actions before/instead of JSX tap handlers. */
  onAction?: (
    action: string,
    arg: string,
    ctx: {
      facts: Facts;
      config: Config;
      emit: typeof emitCommand;
      setPage?: (p: string) => void;
    },
  ) => boolean;
  /** Optional handler for host-pushed domain events (`MatchSession::event`). */
  onEvent?: (
    event: any,
    ctx: {
      facts: Facts;
      config: Config;
      emit: typeof emitCommand;
      states: any[];
    },
  ) => boolean;
  /** Optional persistence hooks for screens that restore state across process restarts. */
  serializeState?: (states: any[]) => string;
  restoreState?: (json: string, states: any[]) => boolean;
  render: ComponentFn<{
    facts: Facts;
    config: Config;
    part: string;
    emit: typeof emitCommand;
  }>;
}

export interface ScreenResult {
  lead?: Child;
  peek?: Child;
  body?: Child;
  foot?: Child;
  dialog?: Child;
  sheet?: Child;
}

// --- Strings that travel with the bundle -----------------------------------
//
// Native `tr()` resolves every text key from the strings compiled into the app.
// A key newer than the oldest app that can load this bundle is not compiled into
// it, so build.mjs packs those keys (every locale) into the bundle as
// `__MATCH_STRINGS__`, and each text using one carries its template for the
// hiker's language as `d`. Native lookup stays first; `d` only fills a key the
// installed app does not have.

declare const __MATCH_STRINGS__: Record<string, Record<string, string>> | undefined;

const STRING_PACK: Record<string, Record<string, string>> =
  typeof __MATCH_STRINGS__ === 'object' && __MATCH_STRINGS__ !== null ? __MATCH_STRINGS__ : {};
const HAS_PACK = Object.keys(STRING_PACK).length > 0;

/** App language code (iOS lproj or Android catalog code) as the catalog names it. */
export function catalogLocale(code: string): string {
  const c = code.toLowerCase();
  if (c === 'zh' || c.startsWith('zh-hans') || c === 'zh-cn' || c === 'zh-sg') return 'zh';
  if (c.startsWith('zh-')) return 'zh-Hant';
  if (c.startsWith('pt')) return 'pt-BR';
  if (c === 'nb' || c === 'no' || c.startsWith('nb-') || c.startsWith('no-')) return 'nb';
  return c.split(/[-_]/)[0];
}

function packTemplate(key: string, locale: string): string | undefined {
  const entry = STRING_PACK[key];
  if (!entry) return undefined;
  return entry[locale] ?? entry.en;
}

function withPackedTemplates(screen: MatchScreenWire, locale: string): string {
  if (!HAS_PACK) return JSON.stringify(screen);
  return JSON.stringify(screen, (_k, v) => {
    if (v && typeof v === 'object' && v.t === 'text' && typeof v.k === 'string' && v.d === undefined) {
      const d = packTemplate(v.k, locale);
      if (d !== undefined) return { ...v, d };
    }
    return v;
  });
}

export function createMatchBundle<Facts = Record<string, any>, Config = Record<string, any>>(
  def: MatchScreenDefinition<Facts, Config>,
) {
  return {
    id: def.id,
    version: def.version,
    minSchema: def.minSchema ?? 1,
    createSession(): MatchSessionAPI {
      let facts: Facts = {} as Facts;
      let lastFactsJson: string | null = null;
      let config: Config = def.defaultConfig ? def.defaultConfig() : ({} as Config);
      const rootScope: HookScope = { path: '', states: [], setters: [], hookIndex: 0, tapIndex: 0, visited: false };
      const ctx: RenderContext = {
        scopes: new Map([['', rootScope]]),
        currentScope: rootScope,
        componentCounts: new Map(),
        actionCounts: new Map(),
        fnIds: new WeakMap(),
        nextFnId: 0,
        tapHandlers: new Map(),
        commands: [],
        dirty: true,
      };
      let lastPart = '';
      let cachedScreenJson: string | null = null;
      let locale = 'en';

      function renderToScreen(part: string): MatchScreenWire {
        for (const scope of ctx.scopes.values()) scope.visited = false;
        ctx.componentCounts.clear();
        ctx.actionCounts.clear();
        ctx.tapHandlers.clear();
        ctx.dirty = false;
        activeCtx = ctx;
        try {
          const root = getScope(ctx, '');
          const prev = enterScope(ctx, root);
          let direct: any;
          try {
            direct = def.render({ facts, config, part, emit: emitCommand });
          } finally {
            ctx.currentScope = prev;
          }
          const out = resolveVNode(direct, ctx);
          const body: MatchNodeWire[] = [];
          const peek: MatchNodeWire[] = [];
          const foot: MatchNodeWire[] = [];
          let lead: MatchNodeWire | null = null;
          let dialog: MatchDialogWire | undefined;
          let sheet: MatchSheetWire | undefined;

          let bg: string | undefined;
          let footFloat: boolean | undefined;

          if (out && typeof out === 'object' && out.type === '__screen__') {
            if (out.props.lead) {
              const l: MatchNodeWire[] = [];
              flattenChildren(out.props.lead, ctx, l);
              lead = l[0] ?? null;
            }
            if (out.props.peek) flattenChildren(out.props.peek, ctx, peek);
            if (out.props.children) flattenChildren(out.props.children, ctx, body);
            if (out.props.foot) flattenChildren(out.props.foot, ctx, foot);
            if (out.props.dialog) dialog = renderDialog(out.props.dialog, ctx);
            if (out.props.sheet) sheet = renderSheet(out.props.sheet, ctx);
            if (out.props.bg) bg = out.props.bg;
            if (out.props.footFloat) footFloat = true;
          } else if (out) {
            flattenChildren(out, ctx, body);
          }
          const screen: MatchScreenWire = { v: 1, lead, peek, body, foot };
          if (dialog) screen.dialog = dialog;
          if (sheet) screen.sheet = sheet;
          if (bg) screen.bg = bg;
          if (footFloat) screen.footFloat = true;
          for (const [path, scope] of ctx.scopes) {
            if (!scope.visited) ctx.scopes.delete(path);
          }
          return screen;
        } finally {
          activeCtx = null;
        }
      }

      function ensureRendered(part: string): string {
        if (ctx.dirty || cachedScreenJson === null || part !== lastPart) {
          lastPart = part;
          cachedScreenJson = withPackedTemplates(renderToScreen(part), locale);
        }
        return cachedScreenJson;
      }

      const api: MatchSessionAPI = {
        setConfig(key: string, json: string): boolean {
          // Every bundle takes the app language; hosts send it right after creating the session.
          if (key === 'locale') {
            let code: unknown;
            try {
              code = JSON.parse(json);
            } catch {
              return false;
            }
            if (typeof code !== 'string' || !code) return false;
            locale = catalogLocale(code);
            ctx.dirty = true;
            cachedScreenJson = null;
            return true;
          }
          if (!def.parseConfig) return false;
          const next = def.parseConfig(key, json, config);
          if (next === null) return false;
          config = next;
          ctx.dirty = true;
          cachedScreenJson = null;
          return true;
        },
        update(factsJson: string): boolean {
          const raw = factsJson || '{}';
          if (raw === lastFactsJson) return true;
          try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              facts = parsed as Facts;
              lastFactsJson = raw;
              ctx.dirty = true;
              cachedScreenJson = null;
              return true;
            }
            return false;
          } catch {
            return false;
          }
        },
        tap(action: string, arg = ''): boolean {
          // Ensure tap handlers are populated for the current tree
          ensureRendered(lastPart);
          activeCtx = ctx;
          try {
            const handler = ctx.tapHandlers.get(action);
            if (handler) {
              handler(arg);
              if (ctx.dirty) cachedScreenJson = null;
              return true;
            }
            if (def.onAction && def.onAction(action, arg, { facts, config, emit: emitCommand })) {
              ctx.dirty = true;
              cachedScreenJson = null;
              return true;
            }
            return false;
          } finally {
            activeCtx = null;
          }
        },
        screenJson(part = ''): string {
          return ensureRendered(part);
        },
        commandsJson(): string {
          if (ctx.commands.length === 0) return '[]';
          const out = JSON.stringify(ctx.commands);
          ctx.commands.length = 0;
          return out;
        },
        stateJson(): string {
          if (def.serializeState) return def.serializeState(getScope(ctx, '').states);
          const scopes: Record<string, any[]> = {};
          for (const [path, scope] of ctx.scopes) scopes[path] = scope.states;
          return JSON.stringify({ scopes });
        },
      };

      if (def.onEvent) {
        api.event = (json: string): boolean => {
          try {
            const parsed = JSON.parse(json);
            activeCtx = ctx;
            try {
              const ok = def.onEvent!(parsed, { facts, config, emit: emitCommand, states: getScope(ctx, '').states });
              if (ok) {
                ctx.dirty = true;
                cachedScreenJson = null;
              }
              return ok;
            } finally {
              activeCtx = null;
            }
          } catch {
            return false;
          }
        };
      }

      if (def.restoreState) {
        api.restore = (stateJson: string): boolean => {
          const ok = def.restoreState!(stateJson, getScope(ctx, '').states);
          if (ok) {
            ctx.dirty = true;
            cachedScreenJson = null;
          }
          return ok;
        };
      }

      return api;
    },
  };
}
