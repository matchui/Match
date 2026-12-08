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
  MatchEnv,
  MatchNodeWire,
  MatchPageWire,
  MatchScreenWire,
  MatchSearchWire,
  MatchSessionAPI,
  MatchSheetWire,
  MatchTabItemWire,
  MatchTextWire,
  MatchToolbarWire,
  MatchVector,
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

interface TimerSlot {
  hook: 'timer';
  timeout: boolean;
  ms: number | null;
  fn: () => void;
  next: number;
  armed: boolean;
  fired: boolean;
}

interface EffectSlot {
  hook: 'effect';
  fn: () => void | (() => void);
  deps?: readonly unknown[];
  cleanup?: void | (() => void);
  shouldRun: boolean;
  ran: boolean;
}

interface EventSlot {
  hook: 'event';
  name: string;
  fn: (payload: any) => void;
}

interface RenderContext {
  scopes: Map<string, HookScope>;
  currentScope: HookScope;
  componentCounts: Map<string, number>;
  actionCounts: Map<string, number>;
  fnIds: WeakMap<object, number>;
  nextFnId: number;
  tapHandlers: Map<string, (arg: string) => void>;
  vectors: Map<string, MatchVector>;
  commands: MatchCommandWire[];
  dirty: boolean;
  now: number;
  timers: Set<TimerSlot>;
  events: Map<string, Set<EventSlot>>;
  effectQueue: EffectSlot[];
  viewport: { w: number; h: number; top: number; bottom: number };
  env: MatchEnv;
  pendingRequests: Map<string, { resolve: (v: any) => void; reject: (e: any) => void }>;
  nextReqId: number;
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
  if (!(idx in scope.states)) {
    scope.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
  }
  if (!scope.setters[idx]) {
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
  if (!(idx in scope.states)) {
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

export function copyText(text: string): void {
  emitCommand('clipboard.write', { text });
}

export function haptic(style: 'light' | 'medium' | 'heavy' | 'soft' | 'rigid' | 'selection' | 'success' | 'warning' | 'error'): void {
  emitCommand('haptic', { style });
}

export function openLink(url: string): void {
  emitCommand('link.open', { url });
}

export function share(value: { text?: string; url?: string }): void {
  emitCommand('share', { text: value.text, url: value.url });
}

export function request<T = any>(
  cmd: string,
  params?: Record<string, string | boolean | number | undefined>,
): Promise<T> {
  const ctx = requireCtx('request');
  const id = `r${++ctx.nextReqId}`;
  emitCommand(cmd, { ...params, _rid: id });
  return new Promise<T>((resolve, reject) => {
    ctx.pendingRequests.set(id, { resolve, reject });
  });
}

function depsChanged(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return true;
  return false;
}

export function useEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void {
  const ctx = requireCtx('useEffect');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  let slot = scope.states[idx] as EffectSlot | undefined;
  if (!slot || slot.hook !== 'effect') {
    slot = { hook: 'effect', fn, deps, shouldRun: true, ran: false };
    scope.states[idx] = slot;
  } else {
    slot.shouldRun = deps === undefined || !slot.ran || depsChanged(slot.deps, deps);
    if (deps !== undefined && slot.deps !== undefined && !depsChanged(slot.deps, deps)) slot.shouldRun = false;
    slot.fn = fn;
    slot.deps = deps;
  }
  if (slot.shouldRun) ctx.effectQueue.push(slot);
}

function useTimerHook(ms: number | null, fn: () => void, timeout: boolean): void {
  const ctx = requireCtx(timeout ? 'useTimeout' : 'useInterval');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  let slot = scope.states[idx] as TimerSlot | undefined;
  if (!slot || slot.hook !== 'timer' || slot.timeout !== timeout) {
    slot = { hook: 'timer', timeout, ms, fn, next: Infinity, armed: false, fired: false };
    scope.states[idx] = slot;
    ctx.timers.add(slot);
  }
  const active = ms !== null && ms > 0;
  if (!Object.is(slot.ms, ms)) {
    slot.ms = ms;
    slot.armed = active;
    slot.fired = false;
    slot.next = active ? ctx.now + Number(ms) : Infinity;
  } else if (active && !slot.armed && (!timeout || !slot.fired)) {
    slot.armed = true;
    slot.next = ctx.now + Number(ms);
  } else if (!active) {
    slot.next = Infinity;
  }
  slot.fn = fn;
}

export function useInterval(ms: number | null, fn: () => void): void {
  useTimerHook(ms, fn, false);
}

export function useTimeout(ms: number | null, fn: () => void): void {
  useTimerHook(ms, fn, true);
}

export function useNow(): number {
  return requireCtx('useNow').now;
}

export function useEvent(name: string, fn: (payload: any) => void): void {
  const ctx = requireCtx('useEvent');
  const scope = ctx.currentScope;
  const idx = scope.hookIndex++;
  let slot = scope.states[idx] as EventSlot | undefined;
  if (!slot || slot.hook !== 'event') {
    slot = { hook: 'event', name, fn };
    scope.states[idx] = slot;
  } else if (slot.name !== name) {
    const old = ctx.events.get(slot.name);
    old?.delete(slot);
    slot.name = name;
  }
  slot.fn = fn;
  let set = ctx.events.get(name);
  if (!set) {
    set = new Set();
    ctx.events.set(name, set);
  }
  set.add(slot);
}

export function useViewport(): { w: number; h: number; top: number; bottom: number } {
  return requireCtx('useViewport').viewport;
}

export function useEnv(): MatchEnv {
  return requireCtx('useEnv').env;
}

// --- Tree Rendering ----------------------------------------------------------

function registerTap(
  ctx: RenderContext,
  handler?: (arg: string) => void,
  explicitAction?: string,
  nodeId?: string,
): string | undefined {
  if (explicitAction) {
    if (handler) ctx.tapHandlers.set(explicitAction, handler);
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


function validateVector(svg: any): MatchVector {
  if (!svg || typeof svg !== 'object' || typeof svg.id !== 'string' || !Array.isArray(svg.vb) || svg.vb.length !== 4 || !svg.vb.every((n: any) => Number.isFinite(n)) || !Array.isArray(svg.p)) {
    throw new Error('Image svg must be a compiled MatchVector ({ id, vb, p }) — import the .svg file rather than passing its path');
  }
  return svg as MatchVector;
}

function vectorFrame(svg: MatchVector, props: Record<string, any>): [number, number] {
  const vbw = Math.max(Number(svg.vb[2]) || 1, 1e-6);
  const vbh = Math.max(Number(svg.vb[3]) || 1, 1e-6);
  const w = props.w !== undefined ? Number(props.w) : undefined;
  const h = props.h !== undefined ? Number(props.h) : undefined;
  if (w !== undefined && h !== undefined) return [w, h];
  if (props.size !== undefined) {
    const size = Number(props.size);
    return vbw >= vbh ? [size, size * vbh / vbw] : [size * vbw / vbh, size];
  }
  if (w !== undefined) return [w, w * vbh / vbw];
  if (h !== undefined) return [h * vbw / vbh, h];
  return [vbw, vbh];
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
  if (p.style) wire.s = p.style;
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
  if (typeof p.bg === 'string' && p.bg) {
    wire.bg = p.bg;
  }
  if (p.bleed) wire.bleed = true;
  if (Array.isArray(p.detents) && p.detents.length) wire.dt = p.detents;
  if (p.cover) wire.cv = true;
  return wire;
}

function renderToolbar(tb: any, ctx: RenderContext): MatchToolbarWire | undefined {
  if (!tb || typeof tb !== 'object') return undefined;
  const out: MatchToolbarWire = {};
  if (tb.lead) {
    const l: MatchNodeWire[] = [];
    flattenChildren(tb.lead, ctx, l);
    if (l.length) out.l = l;
  }
  if (tb.trail) {
    const t: MatchNodeWire[] = [];
    flattenChildren(tb.trail, ctx, t);
    if (t.length) out.t = t;
  }
  if (tb.bottom) {
    const b: MatchNodeWire[] = [];
    flattenChildren(tb.bottom, ctx, b);
    if (b.length) out.b = b;
  }
  return out.l || out.t || out.b ? out : undefined;
}

function renderPages(val: Child, ctx: RenderContext): MatchPageWire[] {
  const out: MatchPageWire[] = [];
  const walk = (item: any) => {
    if (item === null || item === undefined || item === false || item === true) return;
    if (Array.isArray(item)) {
      for (const x of item) walk(x);
      return;
    }
    const v = resolveVNode(item, ctx);
    if (!v || typeof v !== 'object') return;
    if (v.type === Fragment) {
      walk(v.props?.children);
      return;
    }
    if (v.type !== '__page__') return;
    const p = v.props;
    const body: MatchNodeWire[] = [];
    if (p.children) flattenChildren(p.children, ctx, body);
    const pg: MatchPageWire = { id: String(p.id ?? out.length), body };
    if (p.title !== undefined) pg.tt = renderTextProp(p.title, 'title');
    if (p.titleMode) pg.tm = p.titleMode;
    const tb = renderToolbar(p.toolbar, ctx);
    if (tb) pg.tb = tb;
    if (typeof p.bg === 'string' && p.bg) pg.bg = p.bg;
    if (p.bleed) pg.bleed = true;
    if (p.onBack) pg.back = registerTap(ctx, p.onBack, undefined, `page-back-${pg.id}`);
    if (p.foot) {
      const f: MatchNodeWire[] = [];
      flattenChildren(p.foot, ctx, f);
      if (f.length) pg.foot = f;
    }
    out.push(pg);
  };
  walk(val);
  return out;
}

function applyTextWireProps(out: MatchNodeWire, props: Record<string, any>, span = false): void {
  if (props.font !== undefined) out.ff = props.font;
  if (props.italic) out.it = true;
  if (props.tracking !== undefined) out.tk = props.tracking;
  if (!span && props.leading !== undefined) out.ld = props.leading;
  if (props.casing) out.cs = props.casing === 'uppercase' ? 'upper' : props.casing === 'lowercase' ? 'lower' : props.casing;
  if (span) {
    if (props.bg) out.bg = props.bg;
    if (props.radius !== undefined) out.r = props.radius;
    if (props.underline) out.ul = true;
    if (props.strike) out.st = true;
  }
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
  if (props.weight !== undefined) base.flex = props.weight;
  if (props.flex !== undefined) base.flex = props.flex;
  if (props.opacity !== undefined) base.op = props.opacity;
  if (props.rotate !== undefined) base.rt = props.rotate;
  if (props.scale !== undefined) base.sc = props.scale;
  if (props.clip) base.clip = true;
  if (props.z !== undefined) base.z = props.z;
  if (props.layer) base.ly = props.layer === 'behind' ? 'b' : props.layer === 'front' ? 'f' : undefined;
  if (props.aspect !== undefined) base.ar = props.aspect;
  if (props.maxW !== undefined) base.mw = props.maxW;
  if (props.backdropBlur !== undefined) base.bb = props.backdropBlur;

  const bgStr = (bg: any): string | undefined =>
    bg === undefined || bg === null ? undefined : Array.isArray(bg) ? bg.join(',') : String(bg);

  // P1: Universal modifiers on every node
  if (props.pad !== undefined && props.pad > 0) base.pad = props.pad;
  if (props.padX !== undefined) base.px = props.padX;
  if (props.padY !== undefined) base.py = props.padY;
  if (props.w !== undefined && props.w !== 'fill') base.w = props.w;
  if (props.h !== undefined) base.h = props.h;
  if (props.minW !== undefined) base.nw = props.minW;
  if (props.minH !== undefined) base.nh = props.minH;
  if (props.maxH !== undefined) base.mh = props.maxH;
  if (props.fill !== undefined) base.fill = !!props.fill;
  if (props.offsetX !== undefined) base.ox = props.offsetX;
  if (props.offsetY !== undefined) base.oy = props.offsetY;
  if (props.surface) base.sf = props.surface;
  const baseBg = bgStr(props.bg);
  if (baseBg) base.bg = baseBg;
  if (props.radius !== undefined) base.r = props.radius;
  if (props.border !== undefined) base.bd = props.border;
  if (props.borderWidth !== undefined) base.bw = props.borderWidth;
  if (props.dashed) base.dash = true;
  if (props.shadow !== undefined) {
    if (typeof props.shadow === 'string') base.sh = props.shadow;
    else if (props.shadow && typeof props.shadow === 'object') {
      base.sh = {
        ...(props.shadow.y !== undefined ? { y: props.shadow.y } : {}),
        ...(props.shadow.blur !== undefined ? { b: props.shadow.blur } : {}),
        ...(props.shadow.color ? { c: props.shadow.color } : {}),
      };
    }
  }
  if (props.blur !== undefined && tag !== 'image' && tag !== 'img') base.bl = props.blur;
  if (props.hidden) base.hid = true;
  if (props.disabled) base.off = true;
  if (props.a11yLabel) base.al = props.a11yLabel;
  if (props.a11yHint) base.ah = props.a11yHint;
  if (props.a11yHeading) base.ahd = true;
  if (props.a11yHidden) base.ahl = true;

  // P2: Identity & motion
  if (props.transition) base.tr = props.transition;
  if (props.anim) base.an = props.anim;
  if (props.matchId) base.mg = props.matchId;

  // P3: General events, contextMenu, swipeActions
  if (props.onLongPress || props.onDoubleTap || props.onAppear || props.onDisappear || props.onDragEnd) {
    const on: Record<string, string> = {};
    const idPrefix = base.id ? `${base.id}:` : undefined;
    if (props.onLongPress) on.lp = registerTap(ctx, () => props.onLongPress(), undefined, idPrefix ? `${idPrefix}lp` : undefined)!;
    if (props.onDoubleTap) on.dt = registerTap(ctx, () => props.onDoubleTap(), undefined, idPrefix ? `${idPrefix}dt` : undefined)!;
    if (props.onAppear) on.ap = registerTap(ctx, () => props.onAppear(), undefined, idPrefix ? `${idPrefix}ap` : undefined)!;
    if (props.onDisappear) on.dis = registerTap(ctx, () => props.onDisappear(), undefined, idPrefix ? `${idPrefix}dis` : undefined)!;
    if (props.onDragEnd) {
      on.dg = registerTap(
        ctx,
        (arg) => {
          const [dx, dy] = arg.split(',').map(Number);
          props.onDragEnd(dx || 0, dy || 0);
        },
        undefined,
        idPrefix ? `${idPrefix}dg` : undefined,
      )!;
    }
    base.ev = on;
  }
  if (props.contextMenu) {
    const cm: MatchNodeWire[] = [];
    flattenChildren(props.contextMenu, ctx, cm);
    if (cm.length) base.cm = cm;
  }
  if (props.swipeActions) {
    const sw: Record<string, MatchNodeWire[]> = {};
    if (props.swipeActions.leading) {
      const l: MatchNodeWire[] = [];
      flattenChildren(props.swipeActions.leading, ctx, l);
      if (l.length) sw.l = l;
    }
    if (props.swipeActions.trailing) {
      const t: MatchNodeWire[] = [];
      flattenChildren(props.swipeActions.trailing, ctx, t);
      if (t.length) sw.t = t;
    }
    if (sw.l || sw.t) base.sw = sw;
  }

  // P8: Layout extras
  if (props.priority !== undefined) base.pri = props.priority;
  if (props.fixedSize !== undefined) base.fix = props.fixedSize;
  if (props.ignoresSafeArea) base.ed = props.ignoresSafeArea;
  if (props.place) base.pl = props.place;

  // Wave 2 (W3, W5, W6)
  if (props.scrollEffect) base.se = props.scrollEffect;
  if (props.popover) {
    const pop: MatchNodeWire[] = [];
    flattenChildren(props.popover, ctx, pop);
    if (pop.length) base.pop = pop;
  }
  if (props.redacted) base.red = true;
  if (props.sensory) base.sen = props.sensory;
  if (props.badge !== undefined && props.badge !== null && props.badge !== '') base.bdg = String(props.badge);
  if (props.tint) base.tnt = props.tint;

  switch (tag) {
    // ── 1. stack (vertical / z-overlay / card / box / section / divider / dot / spacer) ──
    case 'stack': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.dir && props.dir !== 'v') base.dir = props.dir;
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.align) base.align = props.align;
      if (props.pad !== undefined) base.pad = props.pad;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
      if (props.surface) base.sf = props.surface;
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.border !== undefined) base.bd = props.border;
      if (props.borderWidth !== undefined) base.bw = props.borderWidth;
      if (props.dashed) base.dash = true;
      if (props.bleed) base.bleed = true;
      if (props.fill !== undefined) base.fill = !!props.fill;
      if (props.offsetX !== undefined) base.ox = props.offsetX;
      if (props.offsetY !== undefined) base.oy = props.offsetY;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (c.length > 0) base.c = c;
      return base;
    }
    case 'col': {
      base.t = 'stack';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.pad !== undefined && props.pad > 0) base.pad = props.pad;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
      if (props.align) base.align = props.align;
      base.c = c;
      return base;
    }
    case 'card': {
      base.t = 'stack';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      base.sf = props.surface ?? 'default';
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.bleed) base.bleed = true;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      base.r = props.radius !== undefined ? props.radius : 16;
      if (props.border !== undefined) base.bd = props.border;
      if (props.pad !== undefined) base.pad = props.pad;
      else if (!props.bleed && props.padX === undefined && props.padY === undefined) base.pad = 14;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
      if (props.gap !== undefined) base.gap = props.gap;
      else if (!props.bleed) base.gap = 8;
      base.c = c;
      return base;
    }
    case 'box': {
      base.t = 'stack';
      base.dir = 'z';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (props.align) base.align = props.align;
      if (props.surface) base.sf = props.surface;
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.pad !== undefined) base.pad = props.pad;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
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
    case 'spacer':
      return { ...base, t: 'stack', flex: props.weight ?? 1, fill: true };
    case 'dot':
      return { ...base, t: 'stack', w: 8, h: 8, r: 999, sf: 'solid' };
    case 'divider':
      return props.vertical
        ? { ...base, t: 'stack', w: 1, h: 24, sf: 'line' }
        : { ...base, t: 'stack', h: 1, sf: 'line', fill: true };
    case 'tile': {
      const iconNode: MatchNodeWire = { t: 'image', i: props.icon };
      if (props.tone) iconNode.tone = props.tone;
      return {
        ...base,
        t: 'stack',
        dir: 'z',
        align: 'center',
        w: 40,
        h: 40,
        r: 12,
        sf: 'soft',
        c: [iconNode],
      };
    }
    case 'stat': {
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      const labelRow: MatchNodeWire[] = [];
      if (props.icon) labelRow.push({ t: 'image', i: props.icon, sz: 12, tone: 'dim' });
      labelRow.push({ t: 'text', k: props.label, s: 'label', tone: 'dim' });
      const valStyle = props.style === 'hero' ? 'hero' : 'value';
      const out: MatchNodeWire = {
        ...base,
        t: 'stack',
        gap: 2,
        c: [
          { t: 'row', gap: 4, va: 'center', c: labelRow },
          { t: 'text', n: props.n, s: valStyle },
        ],
      };
      if (a) out.a = a;
      if (props.arg !== undefined && props.arg !== '') out.x = props.arg;
      return out;
    }
    case 'section': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const open = props.open !== undefined ? !!props.open : true;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      const headerTexts: MatchNodeWire[] = [renderTextProp(props.title, 'eyebrow')!];
      if (props.detail) headerTexts.push(renderTextProp(props.detail, 'sub')!);
      const headerChildren: MatchNodeWire[] = [{ t: 'stack', gap: 2, flex: 1, c: headerTexts }];
      if (a) headerChildren.push({ t: 'image', i: open ? 'chevron-up' : 'chevron-down', sz: 14, tone: 'dim' });
      const headerRow: MatchNodeWire = { t: 'row', gap: 8, va: 'center', c: headerChildren };
      if (a) headerRow.a = a;
      if (props.arg !== undefined && props.arg !== '') headerRow.x = props.arg;
      return {
        ...base,
        t: 'stack',
        sec: true,
        hd: renderTextProp(props.title, 'eyebrow'),
        ...(props.footer !== undefined ? { ft: renderTextProp(props.footer, 'caption') } : {}),
        gap: 8,
        c: open ? [headerRow, ...c] : [headerRow],
      };
    }

    // ── 2. row (horizontal / wrap / stack-on-overflow / negative-gap overlap) ──
    case 'row': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.fit) base.fit = props.fit;
      if (props.valign) base.va = props.valign;
      if (props.justify) base.justify = props.justify;
      if (props.pad !== undefined && props.pad > 0) base.pad = props.pad;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
      if (props.surface) base.sf = props.surface;
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.border !== undefined) base.bd = props.border;
      if (props.borderWidth !== undefined) base.bw = props.borderWidth;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.fill !== undefined) base.fill = !!props.fill;
      if (props.offsetX !== undefined) base.ox = props.offsetX;
      if (props.offsetY !== undefined) base.oy = props.offsetY;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      base.c = c;
      return base;
    }
    case 'lead': {
      const iconBox: MatchNodeWire = {
        t: 'stack',
        dir: 'z',
        align: 'center',
        w: 40,
        h: 40,
        r: 12,
        sf: 'soft',
        c: [{ t: 'image', i: props.icon, ...(props.rot !== undefined ? { rot: props.rot } : {}), ...(props.tone ? { tone: props.tone } : {}) }],
      };
      if (props.tone) iconBox.tone = props.tone;
      const texts: MatchNodeWire[] = [renderTextProp(props.title, 'lead')!];
      if (props.detail !== undefined) texts.push(renderTextProp(props.detail, 'detail')!);
      if (props.note !== undefined) texts.push(renderTextProp(props.note, 'caption')!);
      const rowChildren: MatchNodeWire[] = [iconBox, { t: 'stack', gap: 2, flex: 1, c: texts }];
      const btns: MatchNodeWire[] = [];
      if (props.buttons) flattenChildren(props.buttons, ctx, btns);
      if (props.more && props.more > 0) {
        btns.push({
          t: 'button',
          a: 'queue',
          s: 'chip',
          ...(props.open ? { lit: true } : {}),
          label: { t: 'text', v: `+${props.more}`, s: 'badge' },
        });
      }
      if (btns.length > 0) rowChildren.push({ t: 'row', gap: 6, va: 'center', c: btns });
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      return {
        ...base,
        t: 'row',
        gap: 10,
        fit: 'stack',
        va: 'center',
        ...(a ? { a } : {}),
        c: rowChildren,
      };
    }
    case 'stars': {
      const max = props.max ?? 5;
      const val = props.value ?? 0;
      const sz = props.size ?? 16;
      const a = registerTap(ctx, props.onRate ?? props.onTap, props.action, base.id);
      const stars: MatchNodeWire[] = [];
      for (let i = 1; i <= max; i++) {
        const filled = i <= Math.round(val);
        const starImg: MatchNodeWire = { t: 'image', i: filled ? 'star' : 'star-outline', sz, tone: filled ? 'amber' : 'dim' };
        if (a) {
          stars.push({ t: 'button', a, x: String(i), s: 'plain', c: [starImg] });
        } else {
          stars.push(starImg);
        }
      }
      return { ...base, t: 'row', gap: 2, va: 'center', c: stars };
    }

    // ── 3. text (catalog key, literal, formatted num, rich inline spans) ──
    case 'text': {
      if (props.text && typeof props.text === 'object') {
        const out: MatchNodeWire = { ...props.text };
        out.s = props.style ?? (props.text as MatchTextWire).s ?? 'body';
        if (props.id) out.id = props.id;
        else if (key !== undefined && key !== null) out.id = String(key);
        if (props.tone) out.tone = props.tone;
        if (props.color) out.color = props.color;
        if (props.align) out.align = props.align;
        if (props.maxLines !== undefined) out.ml = props.maxLines;
        if (props.weight !== undefined) out.flex = props.weight;
        if (props.flex !== undefined) out.flex = props.flex;
        if (props.size !== undefined) out.sz = props.size;
        if (props.fontWeight !== undefined) out.wt = props.fontWeight;
        if (props.mono) out.mono = true;
        applyTextWireProps(out, props);
        return out;
      }
      const style: TextStyle = props.style ?? 'body';
      if (props.k) {
        base.k = props.k;
      } else if (props.v !== undefined) {
        base.v = props.v;
      } else if (props.n !== undefined) {
        base.n = props.n;
      } else if (props.spans) {
        base.spans = (props.spans as any[]).map((sp) =>
          typeof sp === 'string'
            ? { t: 'text', v: sp, s: style }
            : {
                t: 'text',
                ...(sp.k ? { k: sp.k } : {}),
                ...(sp.v !== undefined ? { v: String(sp.v) } : {}),
                ...(sp.n !== undefined ? { n: sp.n } : {}),
                s: sp.style ?? style,
                ...(sp.tone ? { tone: sp.tone } : {}),
                ...(sp.color ? { color: sp.color } : {}),
                ...(sp.size !== undefined ? { sz: sp.size } : {}),
                ...(sp.fontWeight ? { wt: sp.fontWeight } : {}),
                ...(sp.mono ? { mono: true } : {}),
                ...(sp.font !== undefined ? { ff: sp.font } : {}),
                ...(sp.italic ? { it: true } : {}),
                ...(sp.tracking !== undefined ? { tk: sp.tracking } : {}),
                ...(sp.casing ? { cs: sp.casing } : {}),
                ...(sp.bg ? { bg: sp.bg } : {}),
                ...(sp.radius !== undefined ? { r: sp.radius } : {}),
                ...(sp.underline ? { ul: true } : {}),
                ...(sp.strike ? { st: true } : {}),
              },
        );
      } else if (typeof props.children === 'string' || typeof props.children === 'number') {
        base.v = String(props.children);
      }
      const wa2 = wireArgs(props.args);
      if (wa2) base.args = wa2;
      base.s = style;
      if (props.color) base.color = props.color;
      if (props.align) base.align = props.align;
      if (props.maxLines !== undefined) base.ml = props.maxLines;
      if (props.size !== undefined) base.sz = props.size;
      if (props.fontWeight !== undefined) base.wt = props.fontWeight;
      if (props.mono) base.mono = true;
      if (props.numericTransition) base.ct = 'num';
      applyTextWireProps(base, props);
      return base;
    }
    case 'num': {
      base.t = 'text';
      base.n = props.n;
      base.s = props.style ?? 'value';
      if (props.color) base.color = props.color;
      if (props.size !== undefined) base.sz = props.size;
      if (props.fontWeight !== undefined) base.wt = props.fontWeight;
      if (props.numericTransition) base.ct = 'num';
      return base;
    }

    // ── 4. button (controls, custom tappables, chips, menus, choice, tabs) ──
    case 'button': {
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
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
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.color) base.color = props.color;
      if (props.border !== undefined) base.bd = props.border;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.w !== undefined) base.w = props.w;
      if (props.h !== undefined) base.h = props.h;
      if (props.pad !== undefined) base.pad = props.pad;
      if (props.padX !== undefined) base.px = props.padX;
      if (props.padY !== undefined) base.py = props.padY;
      if (props.compact) base.compact = true;
      if (props.menuStyle) base.ms = props.menuStyle;
      if (props.href) base.href = props.href;
      if (props.share) base.shr = props.share;
      if (props.holdMs !== undefined) base.hm = props.holdMs;
      if (props.holdColor) base.hc = props.holdColor;
      if (props.holdLabel !== undefined) base.hl = renderTextProp(props.holdLabel, 'button');
      if (props.items) {
        const items: MatchNodeWire[] = [];
        flattenChildren(props.items, ctx, items);
        base.items = items;
      }
      if (props.children !== undefined) {
        const c: MatchNodeWire[] = [];
        flattenChildren(props.children, ctx, c);
        if (c.length > 0) base.c = c;
      }
      return base;
    }
    case 'menu': {
      base.t = 'button';
      base.label = renderTextProp(props.label, 'button');
      if (props.icon) base.i = props.icon;
      if (props.compact) base.compact = true;
      base.ms = props.style ?? 'fill';
      const items: MatchNodeWire[] = [];
      if (props.items) flattenChildren(props.items, ctx, items);
      if (props.children) flattenChildren(props.children, ctx, items);
      base.items = items;
      return base;
    }
    case 'chip': {
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) {
        base.t = 'button';
        base.a = a;
        if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
        base.label = renderTextProp(props.label, 'badge');
        if (props.icon) base.i = props.icon;
        base.s = 'chip';
        if (props.lit) base.lit = true;
        if (props.surface) base.sf = props.surface;
        return base;
      }
      const c: MatchNodeWire[] = [];
      if (props.icon) c.push({ t: 'image', i: props.icon, sz: 11, ...(props.tone ? { tone: props.tone } : {}) });
      c.push(renderTextProp(props.label, 'badge')!);
      return {
        ...base,
        t: 'row',
        gap: 4,
        va: 'center',
        px: 9,
        py: 4,
        r: 999,
        sf: props.surface ?? (props.lit ? 'soft' : 'default'),
        c,
      };
    }
    case 'choice': {
      const a = registerTap(ctx, props.onSelect ?? props.onTap, props.action, base.id) ?? '';
      const items = renderChoiceItems(props.items);
      const btns: MatchNodeWire[] = items.map((it) => ({
        t: 'button',
        a,
        x: it.x,
        s: 'chip',
        fill: true,
        ...(it.on ? { lit: true } : {}),
        label: it.label,
      }));
      return {
        ...base,
        t: 'stack',
        gap: 6,
        c: [
          renderTextProp(props.label, 'label')!,
          { t: 'row', gap: 6, fit: 'stack', c: btns },
        ],
      };
    }
    case 'tabs': {
      const a = registerTap(ctx, props.onSelect ?? props.onTap, props.action, base.id) ?? '';
      const items = renderChoiceItems(props.items);
      const btns: MatchNodeWire[] = items.map((it) => ({
        t: 'button',
        a,
        x: it.x,
        s: 'chip',
        ...(it.on ? { lit: true } : {}),
        label: it.label,
      }));
      if (props.style === 'scroll') {
        return { ...base, t: 'list', dir: 'h', gap: 6, c: btns };
      }
      return {
        ...base,
        t: 'row',
        gap: 6,
        ...(props.style === 'glass' ? { sf: 'glass', r: 999, pad: 4 } : {}),
        c: btns,
      };
    }

    // ── 5. input (text / search / number / multiline / slider / picker / date / stepper / color / progress) ──
    case 'input': {
      const handler = props.onChange ?? props.onCommit ?? props.onTap;
      const a = registerTap(ctx, handler, props.action, base.id);
      if (a) base.a = a;
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.placeholder !== undefined) base.ph = renderTextProp(props.placeholder, 'body');
      base.v = props.value ?? '';
      base.kind = props.kind ?? 'text';
      if (props.off || props.disabled) base.off = true;
      if (props.live || props.onChange) base.live = true;
      if (props.focus) base.foc = true;
      if (props.min !== undefined) base.min = props.min;
      if (props.max !== undefined) base.max = props.max;
      if (props.step !== undefined) base.step = props.step;
      if (props.items) base.items = renderChoiceItems(props.items);
      if (props.pickStyle) base.ps = props.pickStyle;
      if (props.submitLabel) base.sl = props.submitLabel;
      const bg = bgStr(props.bg);
      if (bg) base.bg = bg;
      if (props.color) base.color = props.color;
      if (props.radius !== undefined) base.r = props.radius;
      if (props.size !== undefined) base.sz = props.size;
      return base;
    }
    case 'slider': {
      base.t = 'input';
      base.kind = 'slider';
      base.v = String(props.value ?? 0);
      if (props.min !== undefined) base.min = props.min;
      if (props.max !== undefined) base.max = props.max;
      if (props.step !== undefined) base.step = props.step;
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange ?? props.onTap, props.action, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'picker': {
      base.t = 'input';
      base.kind = 'pick';
      base.v = String(props.value ?? '');
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.items) base.items = renderChoiceItems(props.items);
      if (props.style) base.ps = props.style;
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange, undefined, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'datepicker': {
      base.t = 'input';
      base.kind = props.mode ?? 'date';
      base.v = String(props.value ?? '');
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange, undefined, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'stepper': {
      base.t = 'input';
      base.kind = 'stepper';
      base.v = String(props.value ?? 0);
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.min !== undefined) base.min = props.min;
      if (props.max !== undefined) base.max = props.max;
      if (props.step !== undefined) base.step = props.step;
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange ? (v) => props.onChange(Number(v)) : undefined, undefined, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'colorpicker': {
      base.t = 'input';
      base.kind = 'color';
      base.v = String(props.value ?? '#007AFF');
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange, undefined, base.id);
      if (a) base.a = a;
      return base;
    }
    case 'progress': {
      base.t = 'input';
      base.kind = 'progress';
      if (props.value !== undefined) base.v = String(props.value);
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.color) base.color = props.color;
      return base;
    }
    case 'photopicker': {
      base.t = 'input';
      base.kind = 'photo';
      if (props.value !== undefined) base.v = String(props.value);
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange, undefined, base.id);
      if (a) base.a = a;
      return base;
    }

    // ── 6. toggle (boolean switch) ──
    case 'toggle':
    case 'switch': {
      base.t = 'toggle';
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      base.on = !!props.on;
      base.label = renderTextProp(props.label, 'body');
      if (props.off) base.off = true;
      return base;
    }

    // ── 7. image (remote/data image, semantic icon/SF Symbol, initials avatar) ──
    case 'image':
    case 'img': {
      base.t = 'image';
      if (props.src || props.url) base.url = String(props.src ?? props.url);
      if (props.icon) base.i = props.icon;
      if (props.symbol) base.sf = props.symbol;
      let vector: MatchVector | undefined;
      if (props.svg !== undefined) {
        vector = validateVector(props.svg);
        ctx.vectors.set(vector.id, vector);
        base.vec = vector.id;
      }
      if (props.initials !== undefined) base.ini = props.initials;
      if (props.hue !== undefined) base.hue = props.hue;
      if (props.fit) base.fit = props.fit;
      if (props.fill || props.w === 'fill') base.fill = true;
      if (props.ratio !== undefined) base.rat = props.ratio;
      if (vector) {
        if (base.fill) {
          if (props.h !== undefined) base.h = props.h;
          if (props.size !== undefined) base.sz = props.size;
        } else {
          const [vw, vh] = vectorFrame(vector, props);
          base.w = Math.round(vw * 100) / 100;
          base.h = Math.round(vh * 100) / 100;
          if (props.size !== undefined) base.sz = props.size;
        }
      } else {
        if (props.w !== undefined && props.w !== 'fill') base.w = props.w;
        if (props.h !== undefined) base.h = props.h;
        if (props.size !== undefined) base.sz = props.size;
      }
      if (props.radius !== undefined) base.r = props.radius;
      if (props.rot !== undefined) base.rot = props.rot;
      if (props.color) base.color = props.color;
      if (Array.isArray(props.colors) && props.colors.length) base.cls = props.colors;
      if (props.mode) base.md = props.mode;
      if (props.effect) base.fx = props.effect;
      if (props.ring) base.ring = true;
      if (props.dot) base.dot = true;
      if (props.blur !== undefined) base.blur = props.blur;
      const a = registerTap(ctx, props.onTap, props.action, base.id);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      return base;
    }
    case 'icon': {
      base.t = 'image';
      base.i = props.icon;
      if (props.size !== undefined) base.sz = props.size;
      if (props.symbol) base.sf = props.symbol;
      if (props.color) base.color = props.color;
      if (Array.isArray(props.colors) && props.colors.length) base.cls = props.colors;
      if (props.mode) base.md = props.mode;
      if (props.effect) base.fx = props.effect;
      if (props.rot !== undefined) base.rot = props.rot;
      if (props.weight) base.wt = props.weight;
      return base;
    }
    case 'avatar': {
      base.t = 'image';
      const user = String(props.user ?? props.id ?? '');
      base.id = user;
      if (props.url) base.url = props.url;
      base.ini = props.initials !== undefined ? props.initials : computeInitials(String(props.name ?? ''));
      base.hue = props.hue !== undefined ? props.hue : computeHue(user);
      if (props.dot) base.dot = true;
      if (props.ring) base.ring = true;
      const szMap: Record<string, number> = { xs: 20, s: 32, m: 44, l: 56 };
      base.sz = typeof props.size === 'number' ? props.size : (szMap[props.size ?? 'm'] ?? 44);
      base.r = 999;
      return base;
    }

    // ── 8. list (vertical list, horizontal scroll, adaptive grid, nested scroll) ──
    case 'list': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.dir && props.dir !== 'v') base.dir = props.dir;
      if (props.cols) base.cols = props.cols;
      if (props.minItemW !== undefined) base.miw = props.minItemW;
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.style) base.s = props.style;
      if (props.sticky) base.st = true;
      if (props.onDelete) {
        base.da = registerTap(ctx, (arg) => props.onDelete(Number(arg)), undefined, base.id ? `${base.id}:del` : undefined);
      }
      if (props.onMove) {
        base.ma = registerTap(
          ctx,
          (arg) => {
            const [f, t] = arg.split(',').map(Number);
            props.onMove(f || 0, t || 0);
          },
          undefined,
          base.id ? `${base.id}:mov` : undefined,
        );
      }
      base.c = c;
      return base;
    }
    case 'hscroll': {
      base.t = 'list';
      base.dir = 'h';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.snap) base.snap = props.snap === 'start' ? 's' : 'c';
      if (props.peek !== undefined) base.pk = props.peek;
      if (props.itemSize === 'page') base.iw = 'p';
      if (props.index !== undefined) base.ix = props.index;
      if (props.effect === 'carousel') base.fx = 'c';
      const ia = registerTap(ctx, props.onIndex ? (arg) => props.onIndex(Number(arg)) : undefined, undefined, base.id);
      if (ia) base.ia = ia;
      base.c = c;
      return base;
    }
    case 'grid': {
      base.t = 'list';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.minItemW !== undefined) base.miw = props.minItemW;
      else base.cols = props.cols ?? [2, 1];
      if (props.gap !== undefined) base.gap = props.gap;
      base.c = c;
      return base;
    }
    case 'scroll': {
      base.t = 'list';
      base.dir = 'sv';
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.anchor) base.anc = props.anchor;
      if (props.scrollTo) base.sct = props.scrollTo;
      base.c = c;
      return base;
    }

    // ── 9. chart (bar, ring, line, area, bars, pie, donut) ──
    case 'chart': {
      base.kind = props.kind ?? 'line';
      if (props.value !== undefined) base.v = props.value;
      if (props.points) base.pts = props.points;
      if (Array.isArray(props.series) && props.series.length) base.ser = props.series;
      if (props.xLabels) base.xl = props.xLabels;
      if (props.yLabels) base.yl = props.yLabels;
      if (props.h !== undefined) base.h = props.h;
      if (props.size !== undefined) base.sz = props.size;
      if (props.strokeWidth !== undefined) base.bw = props.strokeWidth;
      if (props.color) base.color = props.color;
      if (props.bg) base.bg = bgStr(props.bg);
      if (props.grid !== undefined) base.grid = props.grid;
      if (props.dot) base.dot = true;
      if (props.domain !== undefined) base.dom = props.domain === 'padded' ? 'p' : props.domain;
      if (props.axis === 'none') base.ax = 'none';
      if (props.area) base.area = true;
      if (props.onSelect) {
        base.sa = registerTap(ctx, (arg) => props.onSelect(Number(arg)), undefined, base.id ? `${base.id}:sel` : undefined);
      }
      if (props.children !== undefined) {
        const c: MatchNodeWire[] = [];
        flattenChildren(props.children, ctx, c);
        if (c.length > 0) base.c = c;
      }
      return base;
    }
    case 'bar': {
      base.t = 'chart';
      base.kind = 'bar';
      base.v = props.value ?? 0;
      if (props.h !== undefined) base.h = props.h;
      if (props.color) base.color = props.color;
      return base;
    }
    case 'ring': {
      base.t = 'chart';
      base.kind = 'ring';
      base.v = props.value ?? 0;
      if (props.size !== undefined) base.sz = props.size;
      if (props.strokeWidth !== undefined) base.bw = props.strokeWidth;
      if (props.sweep !== undefined) base.swp = props.sweep;
      if (props.color) base.color = props.color;
      if (props.track) base.bg = props.track;
      const c: MatchNodeWire[] = [];
      if (props.children !== undefined) flattenChildren(props.children, ctx, c);
      base.c = c;
      return base;
    }
    case 'map': {
      base.t = 'slot';
      base.slot = '__map__';
      const p: Record<string, string> = {
        lat: String(props.lat ?? 37.3346),
        lng: String(props.lng ?? -122.009),
        span: String(props.span ?? 0.03),
      };
      if (props.dark) p.dark = '1';
      if (props.interactive === false) p.static = '1';
      if (props.routeColor) p.rc = props.routeColor;
      if (Array.isArray(props.pins) && props.pins.length) p.pins = JSON.stringify(props.pins);
      if (Array.isArray(props.route) && props.route.length) p.route = JSON.stringify(props.route);
      base.p = p;
      return base;
    }

    // ── 10. slot (native host widget) ──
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

function cleanupScope(ctx: RenderContext, scope: HookScope): void {
  for (const slot of scope.states) {
    if (!slot || typeof slot !== 'object') continue;
    if ((slot as TimerSlot).hook === 'timer') ctx.timers.delete(slot as TimerSlot);
    if ((slot as EventSlot).hook === 'event') ctx.events.get((slot as EventSlot).name)?.delete(slot as EventSlot);
    if ((slot as EffectSlot).hook === 'effect') {
      const cleanup = (slot as EffectSlot).cleanup;
      if (typeof cleanup === 'function') {
        try { cleanup(); } catch { /* effect cleanup errors are host-visible only */ }
      }
      (slot as EffectSlot).cleanup = undefined;
    }
  }
}

function runEffectQueue(ctx: RenderContext): void {
  const queue = ctx.effectQueue.splice(0);
  activeCtx = ctx;
  try {
    for (const slot of queue) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = slot.fn() || undefined;
      slot.ran = true;
      slot.shouldRun = false;
    }
  } finally {
    activeCtx = null;
  }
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
        vectors: new Map(),
        commands: [],
        dirty: true,
        now: 0,
        timers: new Set(),
        events: new Map(),
        effectQueue: [],
        viewport: { w: 390, h: 844, top: 59, bottom: 34 },
        env: {
          w: 390,
          h: 844,
          top: 59,
          bottom: 34,
          scheme: 'dark',
          dynamicType: 'large',
          reduceMotion: false,
          sizeClass: 'compact',
          locale: 'en',
          rtl: false,
        },
        pendingRequests: new Map(),
        nextReqId: 0,
      };
      let lastPart = '';
      let cachedScreenJson: string | null = null;
      let locale = 'en';

      function renderToScreen(part: string): MatchScreenWire {
        for (const scope of ctx.scopes.values()) scope.visited = false;
        ctx.componentCounts.clear();
        ctx.actionCounts.clear();
        ctx.tapHandlers.clear();
        ctx.vectors.clear();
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
          let animate: boolean | undefined;
          let bleed: boolean | undefined;
          let scheme: 'light' | 'dark' | 'system' | undefined;
          let tint: string | undefined;
          let back: MatchNodeWire | undefined;
          let fit: boolean | undefined;
          let layout: 'scroll' | 'list' | 'form' | 'fit' | undefined;
          const head: MatchNodeWire[] = [];
          let scrollStep: number | undefined;
          let scrollAction: string | undefined;
          let title: MatchTextWire | undefined;
          let titleMode: 'large' | 'inline' | undefined;
          let toolbar: MatchToolbarWire | undefined;
          let search: MatchSearchWire | undefined;
          let refreshAction: string | undefined;
          let pages: MatchPageWire[] | undefined;
          let tabs: MatchTabItemWire[] | undefined;
          let tab: string | undefined;
          let tabAction: string | undefined;

          if (out && typeof out === 'object' && out.type === '__screen__') {
            if (out.props.lead) {
              const l: MatchNodeWire[] = [];
              flattenChildren(out.props.lead, ctx, l);
              lead = l[0] ?? null;
            }
            if (out.props.peek) flattenChildren(out.props.peek, ctx, peek);
            if (out.props.children) flattenChildren(out.props.children, ctx, body);
            if (out.props.foot) flattenChildren(out.props.foot, ctx, foot);
            if (out.props.head) flattenChildren(out.props.head, ctx, head);
            if (out.props.scrollStep !== undefined) scrollStep = out.props.scrollStep;
            if (out.props.onScrollY) scrollAction = registerTap(ctx, (arg) => out.props.onScrollY(Number(arg)), '__scrollY');
            if (out.props.dialog) dialog = renderDialog(out.props.dialog, ctx);
            if (out.props.sheet) sheet = renderSheet(out.props.sheet, ctx);
            if (out.props.bg) bg = out.props.bg;
            if (out.props.footFloat) footFloat = true;
            if (out.props.animate) animate = true;
            if (out.props.bleed) bleed = true;
            if (out.props.scheme) scheme = out.props.scheme;
            if (out.props.tint) tint = out.props.tint;
            if (out.props.fit) fit = true;
            if (out.props.layout) layout = out.props.layout;
            if (out.props.back) {
              const b: MatchNodeWire[] = [];
              flattenChildren(out.props.back, ctx, b);
              back = b[0];
            }
            if (out.props.title !== undefined) title = renderTextProp(out.props.title, 'title');
            if (out.props.titleMode) titleMode = out.props.titleMode;
            if (out.props.toolbar) toolbar = renderToolbar(out.props.toolbar, ctx);
            if (out.props.search && typeof out.props.search === 'object') {
              const s = out.props.search;
              const a = registerTap(ctx, s.onChange, '__search') ?? '__search';
              search = {
                v: String(s.value ?? ''),
                ...(s.prompt !== undefined ? { ph: renderTextProp(s.prompt, 'body') } : {}),
                a,
              };
            }
            if (out.props.onRefresh) refreshAction = registerTap(ctx, () => out.props.onRefresh(), '__refresh');
            if (out.props.pages) {
              const pg = renderPages(out.props.pages, ctx);
              if (pg.length) pages = pg;
            }
            if (Array.isArray(out.props.tabs) && out.props.tabs.length) {
              tabs = out.props.tabs.map((tb: any) => ({
                x: String(tb.x),
                label: renderTextProp(tb.label, 'caption')!,
                i: String(tb.icon),
                ...(tb.badge !== undefined && tb.badge !== null && tb.badge !== '' ? { badge: String(tb.badge) } : {}),
              }));
              if (out.props.tab !== undefined) tab = String(out.props.tab);
              if (out.props.onTab) tabAction = registerTap(ctx, (arg) => out.props.onTab(arg), '__tab');
            }
          } else if (out) {
            flattenChildren(out, ctx, body);
          }
          const screen: MatchScreenWire = { v: 1, lead, peek, body, foot };
          if (ctx.vectors.size) {
            const vecs: Record<string, Omit<MatchVector, 'id'>> = {};
            for (const [id, vector] of ctx.vectors) {
              const { id: _id, ...body } = vector;
              vecs[id] = body;
            }
            screen.vecs = vecs;
          }
          if (dialog) screen.dialog = dialog;
          if (sheet) screen.sheet = sheet;
          if (bg) screen.bg = bg;
          if (footFloat) screen.footFloat = true;
          if (animate) screen.anim = true;
          if (bleed) screen.bleed = true;
          if (scheme) screen.scheme = scheme;
          if (tint) screen.tint = tint;
          if (back) screen.back = back;
          if (fit) screen.fit = true;
          if (layout) screen.lay = layout;
          if (head.length) screen.head = head;
          if (scrollAction) screen.sy = scrollAction;
          if (scrollStep !== undefined) screen.ss = scrollStep;
          if (title) screen.tt = title;
          if (titleMode) screen.tm = titleMode;
          if (toolbar) screen.tb = toolbar;
          if (search) screen.sr = search;
          if (refreshAction) screen.rf = refreshAction;
          if (pages) screen.pg = pages;
          if (tabs) screen.tabs = tabs;
          if (tab !== undefined) screen.tab = tab;
          if (tabAction) screen.ta = tabAction;
          for (const [path, scope] of ctx.scopes) {
            if (!scope.visited) {
              cleanupScope(ctx, scope);
              ctx.scopes.delete(path);
            }
          }
          return screen;
        } finally {
          activeCtx = null;
        }
      }

      function ensureRendered(part: string): string {
        if (ctx.dirty || cachedScreenJson === null || part !== lastPart) {
          lastPart = part;
          let screen = renderToScreen(part);
          runEffectQueue(ctx);
          for (let pass = 0; ctx.dirty && pass < 3; pass++) {
            screen = renderToScreen(part);
            runEffectQueue(ctx);
          }
          cachedScreenJson = withPackedTemplates(screen, locale);
        }
        return cachedScreenJson;
      }

      const api: Omit<MatchSessionAPI, 'event' | 'restore'> & Partial<MatchSessionAPI> = {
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
          if (key === 'viewport' || key === 'env') {
            try {
              const v = JSON.parse(json);
              if (!v || typeof v !== 'object') return false;
              const w = v.w !== undefined ? Number(v.w) || 390 : ctx.viewport.w;
              const h = v.h !== undefined ? Number(v.h) || 844 : ctx.viewport.h;
              const top = v.top !== undefined ? Number(v.top) || 0 : ctx.viewport.top;
              const bottom = v.bottom !== undefined ? Number(v.bottom) || 0 : ctx.viewport.bottom;
              ctx.viewport = { w, h, top, bottom };
              ctx.env = {
                ...ctx.env,
                w,
                h,
                top,
                bottom,
                ...(v.scheme === 'light' || v.scheme === 'dark' ? { scheme: v.scheme } : {}),
                ...(typeof v.dynamicType === 'string' ? { dynamicType: v.dynamicType } : {}),
                ...(typeof v.reduceMotion === 'boolean' ? { reduceMotion: v.reduceMotion } : {}),
                ...(v.sizeClass === 'compact' || v.sizeClass === 'regular' ? { sizeClass: v.sizeClass } : {}),
                ...(typeof v.locale === 'string' ? { locale: v.locale } : {}),
                ...(typeof v.rtl === 'boolean' ? { rtl: v.rtl } : {}),
              };
              ctx.dirty = true;
              cachedScreenJson = null;
              return true;
            } catch {
              return false;
            }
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
        advance(ms: number): boolean {
          const delta = Math.max(0, Number(ms) || 0);
          const target = ctx.now + delta;
          let fired = 0;
          let changed = false;
          ensureRendered(lastPart);
          for (;;) {
            let due: TimerSlot | undefined;
            for (const timer of ctx.timers) {
              if (timer.armed && timer.next <= target && (!due || timer.next < due.next)) due = timer;
            }
            if (!due || fired >= 10000) break;
            const timer = due;
            ctx.now = timer.next;
            if (timer.timeout) {
              timer.armed = false;
              timer.fired = true;
              timer.next = Infinity;
            } else {
              timer.next = ctx.now + Number(timer.ms || 0);
            }
            fired++;
            activeCtx = ctx;
            try {
              timer.fn();
            } finally {
              activeCtx = null;
            }
            changed = true;
            if (ctx.dirty) {
              cachedScreenJson = null;
              ensureRendered(lastPart);
            }
          }
          ctx.now = target;
          if (fired >= 10000) changed = true;
          return changed;
        },
        nextTimerMs(): number {
          ensureRendered(lastPart);
          let best = Infinity;
          for (const timer of ctx.timers) if (timer.armed && timer.next < best) best = timer.next;
          return best === Infinity ? -1 : Math.max(0, best - ctx.now);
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
          const scopes: Record<string, Array<{ i: number; v: any }>> = {};
          for (const [path, scope] of ctx.scopes) {
            const plain: Array<{ i: number; v: any }> = [];
            for (let i = 0; i < scope.states.length; i++) {
              const slot = scope.states[i];
              if (slot && typeof slot === 'object' && typeof slot.hook === 'string') continue;
              plain.push({ i, v: slot });
            }
            if (plain.length) scopes[path] = plain;
          }
          return JSON.stringify({ v: def.version, scopes });
        },
      };

      api.event = (json: string): boolean => {
        try {
          const parsed = JSON.parse(json);
          const name = parsed && typeof parsed === 'object' ? (parsed.type ?? parsed.e ?? parsed.name) : undefined;
          let handled = false;
          ensureRendered(lastPart);
          activeCtx = ctx;
          try {
            if (name === '@reply' && parsed && typeof parsed.id === 'string') {
              const pending = ctx.pendingRequests.get(parsed.id);
              if (pending) {
                ctx.pendingRequests.delete(parsed.id);
                if (parsed.ok !== false) pending.resolve(parsed.data);
                else pending.reject(new Error(String(parsed.error ?? 'Request failed')));
                handled = true;
              }
            }
            if (typeof name === 'string') {
              for (const slot of Array.from(ctx.events.get(name) ?? [])) {
                slot.fn(parsed);
                handled = true;
              }
            }
            if (def.onEvent && def.onEvent(parsed, { facts, config, emit: emitCommand, states: getScope(ctx, '').states })) handled = true;
            if (handled) {
              ctx.dirty = true;
              cachedScreenJson = null;
            }
            return handled;
          } finally {
            activeCtx = null;
          }
        } catch {
          return false;
        }
      };

      api.restore = (stateJson: string): boolean => {
        if (def.restoreState) {
          const ok = def.restoreState(stateJson, getScope(ctx, '').states);
          if (ok) {
            ctx.dirty = true;
            cachedScreenJson = null;
          }
          return ok;
        }
        try {
          const parsed = JSON.parse(stateJson);
          if (!parsed || typeof parsed !== 'object' || !parsed.scopes || parsed.v !== def.version) return false;
          for (const [path, entries] of Object.entries(parsed.scopes)) {
            if (!Array.isArray(entries)) continue;
            const scope = getScope(ctx, path);
            for (const entry of entries as any[]) {
              if (entry && typeof entry === 'object' && typeof entry.i === 'number') {
                scope.states[entry.i] = entry.v;
              }
            }
          }
          ctx.dirty = true;
          cachedScreenJson = null;
          return true;
        } catch {
          return false;
        }
      };

      return api as MatchSessionAPI;
    },
  };
}
