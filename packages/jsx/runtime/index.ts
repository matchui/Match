import { fixedGlassScheme } from './glass-theme.mjs';
import { pickedDate } from './picked-date';
// Match JSX micro-runtime: React-like hooks (useState, useReducer, useMemo, useRef) +
// declarative JSX compilation directly to Match UI v1 wire JSON.
//
// Zero external dependencies, synchronous execution. Runs identically in Node,
// browser (match-dev), iOS JavaScriptCore, and Android quickjs-ng (rust/match-js).

import { hue as computeHue, initials as computeInitials } from './format';
import { canvasProgram, canvasShape } from './canvas';
import type { CatalogArgs, Key } from 'match-jsx/catalog';
import type {
  Align,
  ChoiceItemSpec,
  ChoiceItemWire,
  GestureSpec,
  GestureState,
  MatchGestureWire,
  MatchCollection,
  MatchCommandWire,
  MatchBundleTheme,
  MatchDialogWire,
  MatchEnv,
  MatchHostInfo,
  MatchRequires,
  MatchDataQuery,
  MatchSubject,
  MatchNodeWire,
  MatchNumWire,
  MatchPageWire,
  MatchScreenWire,
  MatchSearchWire,
  MatchSendState,
  MatchSessionAPI,
  MatchSheetWire,
  MatchTabItemWire,
  MatchTextWire,
  MatchToolbarWire,
  MatchVector,
  MatchWidgetBundleExport,
  MatchWidgetMetaWire,
  TextArgWire,
  TextStyle,
  Tone,
  WidgetFamily,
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
/** One format arg on the wire: a literal (`v`), an integer (`i`), a number
 *  (`n`), a key (`k`) or a nested text (`text`). A bare number wire or a bare
 *  text is wrapped, so renderers never meet an arg they cannot read. */
function wireArg(arg: TextArgWire | MatchNumWire | MatchTextWire): unknown {
  if (typeof arg === 'string') return { v: arg };
  if (typeof arg === 'number') return { i: arg };
  if (Array.isArray(arg)) return { n: arg };
  if (arg && typeof arg === 'object' && (arg as MatchTextWire).t === 'text') return { text: arg };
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
export function joinText(parts: [MatchTextWire, ...MatchTextWire[]], style?: TextStyle, tone?: Tone): MatchTextWire;
export function joinText(parts: MatchTextWire[], style?: TextStyle, tone?: Tone): MatchTextWire | null;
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
  parent: HookScope | null;
  states: any[];
  setters: any[];
  hookIndex: number;
  tapIndex: number;
  visited: boolean;
  dirty: boolean;
  memoProps?: Record<string, any>;
  memoResult?: any;
  memoTaps?: Array<[string, (arg: string) => void | boolean]>;
  memoVectors?: Array<[string, MatchVector]>;
  memoChildren?: HookScope[];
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
  tapHandlers: Map<string, (arg: string) => void | boolean>;
  vectors: Map<string, MatchVector>;
  tapLog: Array<[string, (arg: string) => void | boolean]>;
  vectorLog: Array<[string, MatchVector]>;
  scopeLog: HookScope[];
  commands: MatchCommandWire[];
  dirty: boolean;
  now: number;
  timers: Set<TimerSlot>;
  events: Map<string, Set<EventSlot>>;
  effectQueue: EffectSlot[];
  viewport: { w: number; h: number; top: number; bottom: number };
  env: MatchEnv;
  host: MatchHostInfo;
  data: Record<string, unknown>;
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

function getScope(ctx: RenderContext, path: string, parent: HookScope | null = null): HookScope {
  let scope = ctx.scopes.get(path);
  if (!scope) {
    scope = { path, parent, states: [], setters: [], hookIndex: 0, tapIndex: 0, visited: false, dirty: true };
    ctx.scopes.set(path, scope);
  } else if (parent && !scope.parent) {
    scope.parent = parent;
  }
  return scope;
}

function markScopeDirty(ctx: RenderContext, scope: HookScope): void {
  ctx.dirty = true;
  let cur: HookScope | null = scope;
  while (cur) {
    cur.dirty = true;
    cur = cur.parent;
  }
}

function shallowEqualProps(a: Record<string, any>, b: Record<string, any>): boolean {
  if (a === b) return true;
  let countA = 0;
  for (const k in a) {
    countA++;
    if (!(k in b) || !Object.is(a[k], b[k])) return false;
  }
  let countB = 0;
  for (const _k in b) countB++;
  return countA === countB;
}

export function memo<P extends Record<string, any> = any>(
  component: ComponentFn<P>,
  areEqual?: (prev: P, next: P) => boolean,
): ComponentFn<P> {
  const wrapped: any = (props: P) => component(props);
  wrapped.__matchMemo = true;
  wrapped.__matchMemoTarget = component;
  wrapped.__matchMemoEq = areEqual ?? shallowEqualProps;
  return wrapped as ComponentFn<P>;
}

export function useCallback<T extends (...args: any[]) => any>(fn: T, deps: readonly unknown[]): T {
  return useMemo(() => fn, deps);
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

function replayMemoSubtree(ctx: RenderContext, scope: HookScope): void {
  scope.visited = true;
  if (scope.memoChildren) {
    for (let i = 0; i < scope.memoChildren.length; i++) {
      scope.memoChildren[i].visited = true;
    }
  }
  if (scope.memoTaps) {
    for (let i = 0; i < scope.memoTaps.length; i++) {
      const [id, fn] = scope.memoTaps[i];
      ctx.tapHandlers.set(id, fn);
      ctx.tapLog.push(scope.memoTaps[i]);
    }
  }
  if (scope.memoVectors) {
    for (let i = 0; i < scope.memoVectors.length; i++) {
      const [id, vec] = scope.memoVectors[i];
      ctx.vectors.set(id, vec);
      ctx.vectorLog.push(scope.memoVectors[i]);
    }
  }
  if (scope.memoChildren) {
    for (let i = 0; i < scope.memoChildren.length; i++) {
      ctx.scopeLog.push(scope.memoChildren[i]);
    }
  }
}

function invokeComponent(ctx: RenderContext, vnode: VNode): any {
  const fn = vnode.type as any;
  const scope = getScope(ctx, componentScopePath(ctx, vnode), ctx.currentScope);
  ctx.scopeLog.push(scope);
  if (fn.__matchMemo) {
    if (!scope.dirty && scope.memoProps !== undefined && fn.__matchMemoEq(scope.memoProps, vnode.props)) {
      replayMemoSubtree(ctx, scope);
      return scope.memoResult;
    }
    const prev = enterScope(ctx, scope);
    const tapStart = ctx.tapLog.length;
    const vecStart = ctx.vectorLog.length;
    const scopeStart = ctx.scopeLog.length;
    try {
      const res = (fn.__matchMemoTarget as ComponentFn)(vnode.props);
      // Resolve nested components immediately so memoResult is a wire node / stable array
      const resolved = resolveVNode(res, ctx);
      scope.memoProps = vnode.props;
      scope.memoResult = resolved;
      scope.dirty = false;
      scope.memoTaps = ctx.tapLog.length > tapStart ? ctx.tapLog.slice(tapStart) : undefined;
      scope.memoVectors = ctx.vectorLog.length > vecStart ? ctx.vectorLog.slice(vecStart) : undefined;
      scope.memoChildren = ctx.scopeLog.length > scopeStart ? ctx.scopeLog.slice(scopeStart) : undefined;
      return resolved;
    } finally {
      ctx.currentScope = prev;
    }
  }
  const prev = enterScope(ctx, scope);
  try {
    scope.dirty = false;
    return (fn as ComponentFn)(vnode.props);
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
        markScopeDirty(ctx, scope);
      }
    };
  }
  return [scope.states[idx], scope.setters[idx]];
}

/** What `usePages` hands a page: spread it on the `<Page>`. */
export interface PageAt { id: string; onBack: () => void }

export interface PagesNav<P extends Record<string, unknown>> {
  /** Opens a page over the one on top. */
  push<K extends keyof P & string>(name: K, ...arg: P[K] extends void ? [] : [arg: P[K]]): void;
  /** Leaves the page on top. */
  pop(): void;
  /** Goes back to the newest `name`, leaving what is over it; with no name, to the screen itself. */
  popTo(name?: keyof P & string): void;
  /** The name of the page on top; undefined on the screen itself. */
  top: (keyof P & string) | undefined;
  /** The open pages, bottom first, for `<Screen pages={…}>`. */
  pages(draw: { [K in keyof P & string]: (at: PageAt, arg: P[K]) => Child }): Child;
}

/**
 * The pages open over a screen. Navigation is this hook, never a `page` state that picks the screen's body: the
 * platform slides each page in, swipes it back and keeps the scroll place of the one below.
 *
 *   const nav = usePages<{ settings: void; trail: { id: string } }>();
 *   <Screen title={lit('Trails')} pages={nav.pages({
 *     settings: (at) => <Page {...at} title={lit('Settings')}>…</Page>,
 *     trail: (at, { id }) => <Page {...at} title={lit(nameOf(id))}>…</Page>,
 *   })}>
 *     <Row onTap={() => nav.push('trail', { id })}>…
 */
export function usePages<P extends Record<string, unknown>>(): PagesNav<P> {
  type Open = { name: keyof P & string; arg: unknown };
  const [open, set] = useState<Open[]>([]);
  return {
    push: (name, ...arg) => set((all) => [...all, { name, arg: arg[0] }]),
    pop: () => set((all) => all.slice(0, -1)),
    popTo: (name) => set((all) => {
      if (name === undefined) return all.length ? [] : all;
      const at = all.map((x) => x.name).lastIndexOf(name);
      return at < 0 ? all : all.slice(0, at + 1);
    }),
    top: open[open.length - 1]?.name,
    // A page's way back takes it and all over it away: a swipe may have popped several at once.
    pages: (draw) => open.map((x, i) => draw[x.name](
      { id: i === 0 ? x.name : `${x.name}.${i}`, onBack: () => set((all) => (all.length > i ? all.slice(0, i) : all)) },
      x.arg as P[typeof x.name],
    )) as Child,
  };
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
          markScopeDirty(ctx, scope);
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
  const prev = scope.states[idx] as { hook: 'memo'; deps: readonly unknown[]; value: T } | undefined;
  if (prev?.hook === 'memo' && prev.deps.length === deps.length) {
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
  // A memo may be large, cyclic or a callback. Recompute on restore, including
  // from legacy {deps,value} slots whose JSON may have lost the value.
  scope.states[idx] = { hook: 'memo', deps, value };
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
/** Handles a tap on `action`; return false to refuse it (a guarded control). */
export function useAction(action: string, handler: (arg: string) => void | boolean): void {
  const ctx = requireCtx('useAction');
  ctx.tapHandlers.set(action, handler);
  ctx.tapLog.push([action, handler]);
}

/** Queues a command for the host. Every field goes on the wire as a string:
 *  a string, number or boolean as itself, anything else as its JSON. */
export function emitCommand(cmd: string, params?: Record<string, unknown>): void {
  const ctx = requireCtx('emitCommand');
  const entry: MatchCommandWire = { c: cmd };
  if (params) {
    // `c` is the command's own name on the wire: a field named `c` would replace it.
    if ('c' in params) throw new Error(`emitCommand: "${cmd}" has a field named "c", the wire's name for the command`);
    for (const k in params) {
      const v = params[k];
      if (v !== undefined && v !== null) {
        entry[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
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

/** Asks the host for something and waits for its answer (an app-wide verb registered to answer,
 *  or any verb: those answer `true` once they ran; a verb the app lacks rejects). The callbacks given
 *  to `.then` / `.catch` run inside the screen, so they may set state and call `hostCall` (an
 *  `await` does not: use `.then`). */
export function request<T = any>(
  cmd: string,
  params?: Record<string, string | boolean | number | undefined>,
): Promise<T> {
  const ctx = requireCtx('request');
  const id = `r${++ctx.nextReqId}`;
  emitCommand(cmd, { ...params, _rid: id });
  return inScreen(new Promise<T>((resolve, reject) => {
    ctx.pendingRequests.set(id, { resolve, reject });
  }), ctx);
}

/** A promise whose callbacks (and theirs, down the chain) run with `ctx` as the screen. */
function inScreen<T>(p: Promise<T>, ctx: RenderContext): Promise<T> {
  const wrap = <A extends unknown[], R>(f: ((...a: A) => R) | null | undefined) =>
    typeof f === 'function'
      ? (...a: A): R => {
          const prev = activeCtx;
          activeCtx = ctx;
          try {
            return f(...a);
          } finally {
            activeCtx = prev;
            ctx.dirty = true;
          }
        }
      : f;
  const then = p.then.bind(p);
  (p as any).then = (ok?: any, bad?: any) => inScreen(then(wrap(ok) as any, wrap(bad) as any), ctx);
  (p as any).catch = (bad?: any) => (p as any).then(undefined, bad);
  return p;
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

/** Read elapsed session milliseconds at action time, including idle periods
 * without a redraw. Captures the current session, even in nested renders. */
export function useSessionClock(): () => number {
  const ctx = requireCtx('useSessionClock');
  return () => ctx.now;
}

/** Snapshot of session time at render. Use useSessionClock for callbacks. */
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

/** Shared threshold for layouts that need more room for type. The default iOS size is "large". */
function isLargeText(env: MatchEnv): boolean {
  return env.dynamicType === 'xxxLarge' || env.dynamicType.startsWith('accessibility');
}

/** Select an alternate composition without platform checks or hard-coded scale factors. */
export function useLargeText(): boolean {
  return isLargeText(useEnv());
}

export function useEnv(): MatchEnv {
  return requireCtx('useEnv').env;
}

export function useWidgetFamily(): WidgetFamily | undefined {
  return requireCtx('useWidgetFamily').env.widgetFamily;
}

/** What the host performs and what the screen shows (config `host`). */
export function useHost(): MatchHostInfo {
  return requireCtx('useHost').host;
}

/** Whether this app performs the app-wide verb (`gpx.share`, `link.open`, …). Gate every
 *  control that calls one on it: an older app lacks newer verbs and must not show a dead button. */
export function canHost(verb: string): boolean {
  return requireCtx('canHost').host.caps.indexOf(verb) >= 0;
}

/** Whether this app's engine draws a newer wire feature (`chart.segments`, `chart.bands`,
 *  `chart.scrub`, `gesture.live`). Gate the props on it and keep the older drawing for engines without it. */
export function canDraw(feature: string): boolean {
  return requireCtx('canDraw').host.ui.indexOf(feature) >= 0;
}

/** Asks the app to perform an app-wide verb. A verb's name always has a dot; the host performs it
 *  for any screen (no per-screen native code), with the screen's subject when no id is given. */
export function hostCall(verb: string, params?: Record<string, string | number | boolean | undefined>): void {
  if (verb.indexOf('.') < 0) throw new Error(`hostCall: "${verb}" is not a verb (a verb's name has a dot)`);
  emitCommand(verb, params);
}

function parseHostInfo(json: string): MatchHostInfo | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (raw === null) return { v: 0, caps: [], ui: [], subject: null, data: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const caps = Array.isArray(r.caps) ? r.caps.filter((c): c is string => typeof c === 'string') : [];
  const ui = Array.isArray(r.ui) ? r.ui.filter((c): c is string => typeof c === 'string') : [];
  let subject: MatchSubject | null = null;
  const s = r.subject;
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    const fields: Record<string, string> = {};
    for (const k in s as Record<string, unknown>) {
      const v = (s as Record<string, unknown>)[k];
      if (typeof v === 'string') fields[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') fields[k] = String(v);
    }
    if (fields.kind && fields.id) subject = fields as MatchSubject;
  }
  const data: Record<string, number> = {};
  if (r.data && typeof r.data === 'object' && !Array.isArray(r.data)) {
    for (const k in r.data as Record<string, unknown>) {
      const n = (r.data as Record<string, unknown>)[k];
      if (typeof n === 'number') data[k] = n;
    }
  }
  return { v: typeof r.v === 'number' ? r.v : 0, caps, ui, subject, data };
}

// --- Purchases ---------------------------------------------------------------
//
// In-app purchases and subscriptions, the same on the App Store and Google Play. An app that installs MatchStore
// (docs/PURCHASES.md) performs the `store.*` verbs; gate a paywall on `canBuy()`. Prices come from the store, in the
// person's currency: never write one into a screen.

export interface StoreProduct {
  id: string;
  kind: 'subscription' | 'one-time';
  title: string;
  description: string;
  /** As the store writes it ("$3.99", "฿139.00"). */
  price: string;
  /** The same as a number, to compare plans; with `currency` (ISO 4217). */
  amount: number;
  currency: string;
  /** How long one period lasts (ISO 8601: P1W, P1M, P1Y); null for a one-time product. */
  period: string | null;
  /** The free trial this person can still take (P7D), or null. */
  trial: string | null;
}

export interface StoreEntitlement {
  id: string;
  kind: 'subscription' | 'one-time';
  active: boolean;
  /** When access ends unless it renews, ms since 1970; null for no end, or when only the phone was asked. */
  expires: number | null;
  /** Whether a subscription renews by itself; null when not known. */
  renews: boolean | null;
  /** Who says so: the app's purchase server, or the phone's store alone. */
  verified: 'server' | 'device';
}

export interface StorePurchase {
  /** pending: waiting for a parent or a payment; it arrives later by itself. */
  status: 'purchased' | 'pending' | 'cancelled';
  entitlements: StoreEntitlement[];
}

/** Whether this app sells anything. */
export function canBuy(): boolean {
  return canHost('store.buy');
}

/** The products, in the order asked for; one the store does not know is left out. */
export function storeProducts(ids: string[]): Promise<StoreProduct[]> {
  return request('store.products', { ids: ids.join(',') });
}

/** Opens the store's own purchase sheet. A subscriber who buys another subscription changes plan; `alongside` keeps both.
 *  Rejects with the store's words when it fails; a person who closes the sheet is `cancelled`, not an error. */
export function storeBuy(id: string, opts: { alongside?: boolean } = {}): Promise<StorePurchase> {
  return request('store.buy', { id, alongside: opts.alongside });
}

/** What this person has. */
export function storeEntitlements(): Promise<StoreEntitlement[]> {
  return request('store.entitlements');
}

/** Asks the store again for everything this person bought (the Restore button Apple wants on every paywall). */
export function storeRestore(): Promise<StoreEntitlement[]> {
  return request('store.restore');
}

/** Opens the store's page where a subscription is changed or cancelled. */
export function storeManage(id?: string): void {
  hostCall('store.manage', { id });
}

// --- Match Data ---------------------------------------------------------------
//
// A bundle names the stored data it shows (`data: {saved: {from: 'trails', where: {isSaved: true}}}`).
// The app runs each query against its store before the first render and again whenever the
// collection changes, and hands the results in as config `data`; a screen reads them with
// `useData` / `useDoc`. Nothing is written per screen in Swift or Kotlin. Writes and one-off
// reads are the `data.*` verbs below, which answer like any `request()`.

/** The rows of the bundle's data binding `name` (empty until the app answered; see `dataReady`). */
export function useData<T = Record<string, any>>(name: string): T[] {
  const v = requireCtx('useData').data[name];
  return Array.isArray(v) ? (v as T[]) : [];
}

/** The record of a binding declared with an `id` (null: no such record, or not answered yet). */
export function useDoc<T = Record<string, any>>(name: string): T | null {
  const v = requireCtx('useDoc').data[name];
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : null;
}

/** Whether the app answered the binding `name`. False in an app without Match Data, or one that
 *  does not hold the collection: draw the screen's fallback then. */
export function dataReady(name: string): boolean {
  return requireCtx('dataReady').data[name] !== undefined;
}

/** Whether this app holds `collection` at `version` or newer. */
export function canData(collection: string, version = 1): boolean {
  return (requireCtx('canData').host.data[collection] ?? 0) >= version;
}

/** Runs a query now and resolves with its rows (or the record, for a query with an `id`). */
export function dataQuery<T = Record<string, any>>(q: MatchDataQuery): Promise<T[] | T | null> {
  return request('data.query', { q: JSON.stringify(q) });
}

/** Stores `doc` as record `id` of `collection`, replacing it. */
export function dataPut(collection: string, id: string, doc: Record<string, unknown>): Promise<true> {
  return request('data.put', { col: collection, id, doc: JSON.stringify(doc) });
}

/** Merges `fields` into record `id` (a null field is removed); creates the record when missing. */
export function dataPatch(collection: string, id: string, fields: Record<string, unknown>): Promise<true> {
  return request('data.patch', { col: collection, id, doc: JSON.stringify(fields) });
}

export function dataDelete(collection: string, id: string): Promise<true> {
  return request('data.delete', { col: collection, id });
}

/** How far the sending of `record` is, for a collection with a `send`; null for any other record. */
export function sendState(record: Record<string, any> | null | undefined): MatchSendState | null {
  const s = record?._send;
  return s && typeof s === 'object' && typeof s.state === 'string' ? (s as MatchSendState) : null;
}

/** Tries everything that waits now, without its delay (a "try again" button). */
export function sendNow(): void {
  hostCall('data.send');
}

/** Opens the phone's dialler on `number`; the person makes the call. Gate it on `canHost('phone.dial')`. */
export function dial(number: string): void {
  hostCall('phone.dial', { number });
}

// --- Tree Rendering ----------------------------------------------------------

/** The handler key of one control among several sharing an explicit action. */
function argKey(action: string, arg: string): string {
  return action + '\u0001' + arg;
}

function registerTap(
  ctx: RenderContext,
  handler?: (arg: string) => void | boolean,
  explicitAction?: string,
  nodeId?: string,
  arg?: string,
): string | undefined {
  if (explicitAction) {
    if (handler) {
      ctx.tapHandlers.set(explicitAction, handler);
      ctx.tapLog.push([explicitAction, handler]);
      // Controls that share an action (a list of cards, each with its own
      // onTap) are told apart by their arg: the tap reaches the one tapped,
      // not whichever registered last.
      if (arg !== undefined && arg !== '') {
        ctx.tapHandlers.set(argKey(explicitAction, arg), handler);
        ctx.tapLog.push([argKey(explicitAction, arg), handler]);
      }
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
  ctx.tapLog.push([id, handler]);
  return id;
}

const whole = (v: number): number => Math.floor(v + 0.5) || 0;

/** `gesture` for the wire: the engine's limits, and one action that carries every event. */
function gestureWire(g: GestureSpec, ctx: RenderContext, nodeId?: string): MatchGestureWire | undefined {
  if (!g.drag && !g.pinch && !g.rotate) return undefined;
  const gs: MatchGestureWire = {};
  if (g.drag) gs.d = g.drag === 'both' ? 'xy' : g.drag;
  const b = g.bounds;
  if (b) {
    const side = (n?: number) => (n === undefined ? -1 : Math.max(0, n));
    gs.b = [side(b.left), side(b.top), side(b.right), side(b.bottom)];
  }
  if (g.rubber === false) gs.nr = true;
  if (g.drag && g.snap && g.snap.length) {
    gs.sn = [];
    for (const p of g.snap) {
      if (typeof p !== 'number') gs.sn.push(p[0], p[1]);
      else if (g.drag === 'y') gs.sn.push(0, p);
      else gs.sn.push(p, 0);
    }
  }
  if (g.end === 'stay') gs.e = 'stay';
  if (g.pinch) {
    const { min = 0.5, max = 4 } = g.pinch === true ? {} : g.pinch;
    gs.p = [min, Math.max(min, max)];
  }
  if (g.rotate) gs.r = true;
  const at = g.at;
  if (at) {
    const rest: [number, number, number, number] = [at.x ?? 0, at.y ?? 0, at.scale ?? 1, at.rotation ?? 0];
    if (rest[0] || rest[1] || rest[2] !== 1 || rest[3]) gs.at = rest;
  }
  const on = (g.onBegin ? 'b' : '') + (g.onChange ? 'c' : '') + (g.onEnd ? 'e' : '');
  if (!on) return gs;
  if (g.onChange && g.every !== undefined) gs.ms = Math.max(50, whole(g.every));
  gs.on = on;
  // 'b', 'c:x,y,scale,rotation' or 'e:x,y,scale,rotation,vx,vy,snap,x,y,scale,rotation (at rest)',
  // whole numbers: scale in thousandths, rotation in tenths of a degree.
  gs.a = registerTap(ctx, (arg) => {
    if (arg === 'b') return g.onBegin?.();
    const n = arg.slice(2).split(',').map(Number);
    if (n.some((q) => !Number.isFinite(q))) return;
    const state = (i: number): GestureState => ({ x: n[i], y: n[i + 1], scale: n[i + 2] / 1000, rotation: n[i + 3] / 10 });
    if (arg[0] === 'c' && n.length >= 4) g.onChange?.(state(0));
    else if (arg[0] === 'e' && n.length >= 11) g.onEnd?.({ ...state(0), vx: n[4], vy: n[5], snap: n[6], to: state(7) });
  }, undefined, nodeId ? `${nodeId}:gs` : undefined);
  return gs;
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
  // An absent conditional string (notice && <Text .../>) must not reserve
  // a native line or an extra stack gap. Explicit Text and numeric 0 remain.
  if (children === '') return;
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


const immutableArt = new WeakSet<MatchVector>();
/** Mark shared artwork as static. The entire paint tree is frozen so a native
 * host can safely keep its decoded copy while the rest of the screen moves. */
export function staticVector(svg: MatchVector): MatchVector {
  if (!immutableArt.has(svg)) {
    const seen = new WeakSet<object>();
    function freeze(value: unknown): void {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    freeze(svg);
    immutableArt.add(svg);
  }
  return svg;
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

/** A system alert draws labels only: `<Button>{lit('Send')}</Button>` gives its one text as the label. */
function labelActions(actions: MatchNodeWire[]): MatchNodeWire[] {
  for (const a of actions as Record<string, any>[]) {
    if (a.t !== 'button' || a.label || a.c?.length !== 1 || a.c[0].t !== 'text') continue;
    const { t: _t, id: _id, ...text } = a.c[0];
    a.label = text;
    delete a.c;
  }
  return actions;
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
    actions: labelActions(actions),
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
  if (p.dismissDisabled) wire.dd = true;
  if (p.cornerRadius !== undefined) wire.cr = p.cornerRadius;
  if (typeof p.zoomId === 'string' && p.zoomId) wire.zm = p.zoomId;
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
    if (p.onRefresh) pg.rf = registerTap(ctx, p.onRefresh, undefined, `page-refresh-${pg.id}`);
    if (p.layout) pg.lay = p.layout;
    if (p.zoomId) pg.zm = p.zoomId;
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
  // One line, scrolled by the renderer when it doesn't fit; a renderer without it truncates.
  if (!span && props.marquee) {
    out.mq = true;
    out.ml = 1;
  }
  if (span) {
    if (props.bg) out.bg = props.bg;
    if (props.radius !== undefined) out.r = props.radius;
    if (props.underline) out.ul = true;
    if (props.strike) out.st = true;
  }
}

function bgStr(bg: any): string | undefined {
  return bg === undefined || bg === null ? undefined : Array.isArray(bg) ? bg.join(',') : String(bg);
}

function renderIntrinsic(
  tag: string,
  props: Record<string, any>,
  ctx: RenderContext,
  key?: string | number,
): MatchNodeWire | null {
  if (tag.startsWith('cv.')) {
    const c: MatchNodeWire[] = [];
    flattenChildren(props.children, ctx, c);
    return canvasShape(tag, props, c);
  }
  // Resolve layout overrides before encoding. Hosts still receive ordinary nodes and actions.
  if (props.largeText && isLargeText(ctx.env)) {
    const overrides = props.largeText;
    props = { ...props, ...overrides };
    // Adaptive grids and marquees otherwise take precedence over the requested columns/lines.
    if (overrides.cols && overrides.minItemW === undefined) delete props.minItemW;
    if (overrides.maxLines !== undefined && overrides.marquee === undefined) delete props.marquee;
  }
  const base: MatchNodeWire = { t: tag };
  if (props.id) base.id = props.id;
  else if (key !== undefined && key !== null) base.id = String(key);

  let ev: Record<string, string> | undefined;
  let hasFlexProp = false;

  // Single-pass over only the keys actually present on `props`
  // (avoids ~56 megamorphic property misses per plain Text/Stack/Row node).
  for (const k in props) {
    const v = props[k];
    if (v === undefined) continue;
    switch (k) {
      case 'tone': if (v) base.tone = v; break;
      case 'weight': if (!hasFlexProp && typeof v === 'number') base.flex = v; break;
      case 'flex': if (typeof v === 'number') { base.flex = v; hasFlexProp = true; } break;
      case 'opacity': base.op = v; break;
      case 'rotate': base.rt = v; break;
      case 'scale': base.sc = v; break;
      case 'clip': if (v) base.clip = true; break;
      case 'z': base.z = v; break;
      case 'layer': if (v) base.ly = v === 'behind' ? 'b' : v === 'front' ? 'f' : undefined; break;
      case 'aspect': base.ar = v; break;
      case 'maxW': base.mw = v; break;
      case 'backdropBlur': base.bb = v; break;
      case 'pad': if (Array.isArray(v) || v > 0) base.pad = v; break;
      case 'padX': base.px = v; break;
      case 'padY': base.py = v; break;
      case 'w': if (v !== 'fill') base.w = v; break;
      case 'h': base.h = v; break;
      case 'minW': base.nw = v; break;
      case 'minH': base.nh = v; break;
      case 'maxH': base.mh = v; break;
      case 'fill': base.fill = !!v; break;
      case 'offsetX': base.ox = v; break;
      case 'offsetY': base.oy = v; break;
      case 'surface': if (v) base.sf = v; break;
      case 'bg': { const s = bgStr(v); if (s) base.bg = s; break; }
      case 'radius': base.r = v; break;
      case 'border': base.bd = v; break;
      case 'borderWidth': base.bw = v; break;
      case 'dashed': if (v) base.dash = true; break;
      case 'shadow':
        if (typeof v === 'string') base.sh = v;
        else if (v && typeof v === 'object') {
          const sh: Record<string, any> = {};
          if (v.y !== undefined) sh.y = v.y;
          if (v.blur !== undefined) sh.b = v.blur;
          if (v.color) sh.c = v.color;
          base.sh = sh;
        }
        break;
      case 'blur': if (tag !== 'image' && tag !== 'img') base.bl = v; break;
      case 'hidden': if (v) base.hid = true; break;
      case 'disabled': if (v) base.off = true; break;
      case 'a11yLabel': if (v) base.al = v; break;
      case 'a11yHint': if (v) base.ah = v; break;
      case 'a11yHeading': if (v) base.ahd = true; break;
      case 'a11yHidden': if (v) base.ahl = true; break;
      case 'transition': if (v) base.tr = v; break;
      case 'anim': if (v) base.an = v; break;
      case 'matchId': if (v) base.mg = v; break;
      case 'onLongPress':
        if (v) {
          ev = ev ?? {};
          ev.lp = registerTap(ctx, () => v(), undefined, base.id ? `${base.id}:lp` : undefined)!;
        }
        break;
      case 'onDoubleTap':
        if (v) {
          ev = ev ?? {};
          ev.dt = registerTap(ctx, () => v(), undefined, base.id ? `${base.id}:dt` : undefined)!;
        }
        break;
      case 'onAppear':
        if (v) {
          ev = ev ?? {};
          ev.ap = registerTap(ctx, () => v(), undefined, base.id ? `${base.id}:ap` : undefined)!;
        }
        break;
      case 'onDisappear':
        if (v) {
          ev = ev ?? {};
          ev.dis = registerTap(ctx, () => v(), undefined, base.id ? `${base.id}:dis` : undefined)!;
        }
        break;
      case 'onDragEnd':
        if (v) {
          ev = ev ?? {};
          ev.dg = registerTap(
            ctx,
            (arg) => {
              const comma = arg.indexOf(',');
              const dx = comma >= 0 ? Number(arg.slice(0, comma)) : Number(arg);
              const dy = comma >= 0 ? Number(arg.slice(comma + 1)) : 0;
              v(dx || 0, dy || 0);
            },
            undefined,
            base.id ? `${base.id}:dg` : undefined,
          )!;
        }
        break;
      case 'gesture': {
        const gs = v && gestureWire(v, ctx, base.id);
        if (gs) base.gs = gs;
        break;
      }
      case 'contextMenu':
        if (v) {
          const cm: MatchNodeWire[] = [];
          flattenChildren(v, ctx, cm);
          if (cm.length) base.cm = cm;
        }
        break;
      case 'swipeActions':
        if (v) {
          const sw: Record<string, MatchNodeWire[]> = {};
          if (v.leading) {
            const l: MatchNodeWire[] = [];
            flattenChildren(v.leading, ctx, l);
            if (l.length) sw.l = l;
          }
          if (v.trailing) {
            const t: MatchNodeWire[] = [];
            flattenChildren(v.trailing, ctx, t);
            if (t.length) sw.t = t;
          }
          if (sw.l || sw.t) base.sw = sw;
        }
        break;
      case 'priority': base.pri = v; break;
      case 'fixedSize': base.fix = v; break;
      case 'ignoresSafeArea': if (v) base.ed = v; break;
      case 'place': if (v) base.pl = v; break;
      case 'scrollEffect': if (v) base.se = v; break;
      case 'popover':
        if (v) {
          const pop: MatchNodeWire[] = [];
          flattenChildren(v, ctx, pop);
          if (pop.length) base.pop = pop;
        }
        break;
      case 'actionSheet':
        if (v && typeof v === 'object') {
          const acts: MatchNodeWire[] = [];
          flattenChildren(v.actions, ctx, acts);
          if (acts.length) {
            const asWire: Record<string, any> = {
              id: base.id ? `${base.id}:as` : 'as',
              title: renderTextProp(v.title, 'title')!,
              actions: labelActions(acts),
              dismiss: '',
            };
            if (v.body !== undefined && v.body !== null) {
              asWire.body = renderTextProp(v.body, 'body');
            }
            base.as = asWire;
          }
        }
        break;
      case 'redacted': if (v) base.red = true; break;
      case 'sensory': if (v) base.sen = v; break;
      case 'badge': if (v !== null && v !== '') base.bdg = String(v); break;
      case 'tint': if (v) base.tnt = v; break;
      case 'hitTest': if (v === false) base.ht = false; break;
      case 'blend': if (v) base.bm = v; break;
      case 'mask': if (v) base.mk = v; break;
      case 'loop': if (v) base.lp = v; break;
      case 'zoomId': if (v) base.zm = v; break;
      case 'url': if (typeof v === 'string' && v) base.lu = v; break;
    }
  }
  if (ev) base.ev = ev;

  switch (tag) {
    // ── 1. stack (vertical / z-overlay / card / box / section / divider / dot / spacer) ──
    case 'stack': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.dir && props.dir !== 'v') base.dir = props.dir;
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.align) base.align = props.align;
      if (props.pad === 0) base.pad = 0;
      if (props.bleed) base.bleed = true;
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
      if (props.align) base.align = props.align;
      base.c = c;
      return base;
    }
    case 'card': {
      base.t = 'stack';
      if (props.align) base.align = props.align;
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (!base.sf) base.sf = 'default';
      if (props.bleed) base.bleed = true;
      if (base.r === undefined) base.r = 16;
      if (props.pad === 0) base.pad = 0;
      else if (props.pad === undefined && !props.bleed && props.padX === undefined && props.padY === undefined) base.pad = 14;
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
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      if (props.align) base.align = props.align;
      if (props.pad === 0) base.pad = 0;
      base.c = c;
      return base;
    }
    case 'spacer':
      base.t = 'stack';
      base.flex = props.weight ?? 1;
      base.fill = true;
      return base;
    case 'dot':
      base.t = 'stack';
      base.w = 8;
      base.h = 8;
      base.r = 999;
      base.sf = 'solid';
      return base;
    case 'divider':
      base.t = 'stack';
      if (props.vertical) {
        base.w = 1;
        // `fill`: as tall as a `valign="stretch"` row.
        if (!props.fill) base.h = 24;
        else delete base.fill;
        base.sf = 'line';
      } else {
        base.h = 1;
        base.sf = 'line';
        base.fill = true;
      }
      return base;
    case 'tile': {
      const iconNode: MatchNodeWire = { t: 'image', i: props.icon };
      if (props.tone) iconNode.tone = props.tone;
      base.t = 'stack';
      base.dir = 'z';
      base.align = 'center';
      base.w = 40;
      base.h = 40;
      base.r = 12;
      base.sf = 'soft';
      base.c = [iconNode];
      return base;
    }
    case 'stat': {
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
      const labelRow: MatchNodeWire[] = [];
      if (props.icon) labelRow.push({ t: 'image', i: props.icon, sz: 12, tone: 'dim' });
      labelRow.push({ t: 'text', k: props.label, s: 'label', tone: 'dim' });
      const valStyle = props.style === 'hero' ? 'hero' : 'value';
      base.t = 'stack';
      base.gap = 2;
      base.c = [
        { t: 'row', gap: 4, va: 'center', c: labelRow },
        { t: 'text', n: props.n, s: valStyle },
      ];
      if (a) base.a = a;
      if (props.arg !== undefined && props.arg !== '') base.x = props.arg;
      return base;
    }
    case 'section': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      const open = props.open !== undefined ? !!props.open : true;
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
      const headerTexts: MatchNodeWire[] = [renderTextProp(props.title, 'eyebrow')!];
      if (props.detail) headerTexts.push(renderTextProp(props.detail, 'sub')!);
      const headerChildren: MatchNodeWire[] = [{ t: 'stack', gap: 2, flex: 1, c: headerTexts }];
      if (a) headerChildren.push({ t: 'image', i: open ? 'chevron-up' : 'chevron-down', sz: 14, tone: 'dim' });
      const headerRow: MatchNodeWire = { t: 'row', gap: 8, va: 'center', c: headerChildren };
      if (a) headerRow.a = a;
      if (props.arg !== undefined && props.arg !== '') headerRow.x = props.arg;
      base.t = 'stack';
      base.sec = true;
      if (props.disclosure) base.disc = true;
      base.hd = renderTextProp(props.title, 'eyebrow');
      if (props.footer !== undefined) base.ft = renderTextProp(props.footer, 'caption');
      base.gap = 8;
      base.c = open ? [headerRow, ...c] : [headerRow];
      return base;
    }

    // ── 2. row (horizontal / wrap / stack-on-overflow / negative-gap overlap) ──
    case 'row': {
      const c: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, c);
      if (props.gap !== undefined) base.gap = props.gap;
      // A column is unconditional, unlike fit="stack" which uses intrinsic widths.
      // Lower it here so an action, id, padding and child state survive a size change.
      if (props.fit === 'column') {
        base.t = 'stack';
      } else {
        if (props.fit) base.fit = props.fit;
        if (props.valign) base.va = props.valign;
        if (props.justify) base.justify = props.justify;
      }
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
        // The engines draw each run by its own fields only, so a run without a size or weight takes the text's here.
        const inherited = {
          ...(props.size !== undefined ? { sz: props.size } : {}),
          ...(props.fontWeight !== undefined ? { wt: props.fontWeight } : {}),
        };
        base.spans = (props.spans as any[]).map((sp, at) =>
          typeof sp === 'string'
            ? { t: 'text', v: sp, s: style, ...inherited }
            : {
                t: 'text',
                ...(sp.k ? { k: sp.k } : {}),
                ...(sp.v !== undefined ? { v: String(sp.v) } : {}),
                ...(sp.n !== undefined ? { n: sp.n } : {}),
                s: sp.style ?? style,
                ...(sp.style ? {} : inherited),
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
                ...(sp.onTap ? { a: registerTap(ctx, sp.onTap, undefined, base.id ? `${base.id}/${at}` : undefined) } : {}),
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
      if (props.minScale !== undefined) base.ms = props.minScale;
      if (props.selectable) base.sel = true;
      if (props.markdown) base.md = true;
      if (props.timer !== undefined) base.tm = props.timer;
      if (props.timerStyle) base.ts = props.timerStyle;
      if (props.gradient) { const g = bgStr(props.gradient); if (g) base.gr = g; }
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
      if (props.maxLines !== undefined) base.ml = props.maxLines;
      return base;
    }

    // ── 4. button (controls, custom tappables, chips, menus, choice, tabs) ──
    case 'button': {
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
      // On a solid fill the words and icon take the fill's own ink (`on:<tone>`), not the tone itself:
      // green on green would leave an empty capsule.
      const ink = props.surface === 'solid' ? { color: 'on:' + (props.tone ?? '') } : props.tone ? { tone: props.tone } : {};
      const c: MatchNodeWire[] = [];
      if (props.icon) c.push({ t: 'image', i: props.icon, sz: 11, ...ink });
      const label = renderTextProp(props.label, 'badge')!;
      c.push(props.surface === 'solid' ? { ...label, color: 'on:' + (props.tone ?? '') } : label);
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
      if (props.style === 'segmented') {
        const segBtns: MatchNodeWire[] = items.map((it) => ({
          t: 'button',
          a,
          x: it.x,
          flex: 1,
          s: 'plain',
          r: 999,
          // Narrow side padding: four segments at phone width leave ~70 pt each, and a word such as
          // "Moderate" (15 pt semibold, the natives' button size) needs about 66.
          px: 4,
          py: 9,
          ...(it.on ? { lit: true, sf: 'elevated' } : { tone: 'dim' }),
          label: it.label,
        }));
        return {
          ...base,
          t: 'row',
          sf: 'soft',
          r: 999,
          pad: 4,
          gap: 2,
          c: segBtns,
        };
      }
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
        ...(props.fit ? { fit: props.fit } : {}),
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
      // The lines of a multiline field travel as its min and max, which it has no other use for.
      if (props.rows) [base.min, base.max] = props.rows;
      if (props.items) base.items = renderChoiceItems(props.items);
      if (props.pickStyle) base.ps = props.pickStyle;
      if (props.submitLabel) base.sl = props.submitLabel;
      if (props.contentType) base.ct = props.contentType;
      if (props.autoCorrect === false) base.ac = false;
      if (props.autoCap) base.cap = props.autoCap;
      if (props.keyboardDone) base.kd = true;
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
    case 'slideconfirm': {
      base.t = 'input';
      base.kind = 'slide';
      base.v = props.arg ?? '1';
      base.ph = renderTextProp(props.label, 'body');
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onConfirm, props.action, base.id);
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
      const picked = pickedDate(String(props.value ?? ''));
      base.v = picked.v;
      if (props.label !== undefined) base.label = renderTextProp(props.label, 'label');
      if (props.disabled) base.off = true;
      const a = registerTap(ctx, props.onChange ? (v) => props.onChange(picked.back(v)) : undefined, undefined, base.id);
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
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
        ctx.vectorLog.push([vector.id, vector]);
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
      if (props.variableValue !== undefined) base.vv = props.variableValue;
      if (props.ring) base.ring = true;
      if (props.dot) base.dot = true;
      if (props.blur !== undefined) base.blur = props.blur;
      const a = registerTap(ctx, props.onTap, props.action, base.id, props.arg);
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
      if (props.variableValue !== undefined) base.vv = props.variableValue;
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
      // An unknown vertical direction falls through to a plain column on older hosts.
      else if (props.virtualized && c.length > 16) base.dir = 'window';
      if (props.cols) base.cols = props.cols;
      if (props.minItemW !== undefined) base.miw = props.minItemW;
      if (props.gap !== undefined) base.gap = props.gap;
      if (props.style) base.s = props.style;
      if (props.sticky) base.st = true;
      if (props.hideSeparator) base.hsep = true;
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
      // Engines without these features skip the keys and draw the plain line.
      if (Array.isArray(props.segments) && props.segments.length) {
        base.seg = props.segments.map((s: { from: number; to: number; color: string; dash?: boolean }) =>
          s.dash ? { f: s.from, t: s.to, c: s.color, d: true } : { f: s.from, t: s.to, c: s.color },
        );
      }
      if (Array.isArray(props.bands) && props.bands.length) {
        base.bnd = props.bands.map((b: { from: number; to: number; color?: string; label?: string }) => {
          const o: Record<string, unknown> = { f: b.from, t: b.to };
          if (b.color) o.c = b.color;
          if (b.label) o.l = b.label;
          return o;
        });
      }
      if (props.scrub && Array.isArray(props.scrub.labels) && props.scrub.labels.length) base.scl = props.scrub.labels;
      if (props.onScrub) {
        base.ska = registerTap(ctx, (arg) => props.onScrub(Number(arg)), undefined, base.id ? `${base.id}:scrub` : undefined);
      }
      if (props.children !== undefined) {
        const c: MatchNodeWire[] = [];
        flattenChildren(props.children, ctx, c);
        if (c.length > 0) base.c = c;
      }
      return base;
    }
    case 'canvas': {
      const shapes: MatchNodeWire[] = [];
      flattenChildren(props.children, ctx, shapes);
      const { cv, c } = canvasProgram(props, shapes);
      base.cv = cv;
      if (c.length) base.c = c;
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
    case 'camera': {
      base.t = 'slot';
      base.slot = '__camera__';
      const p: Record<string, string> = {};
      if (props.facing) p.facing = String(props.facing);
      if (props.torch) p.torch = '1';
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
  /** What this bundle needs from the app (app version range, verbs, data collections). */
  requires?: MatchRequires;
  /** The stored data this screen shows, by name; read with `useData(name)` / `useDoc(name)`. */
  data?: Record<string, MatchDataQuery>;
  /** Collections this bundle brings along, kept on the phone, and sent where their `send` says (docs/DATA.md). */
  collections?: MatchCollection[];
  /** The app's colours, for what the screen leaves to the engine (words without a colour, buttons, sheets, bars). */
  theme?: MatchBundleTheme;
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

/**
 * The screen with its packed templates. Rendered objects are never written to: one that carries a packed text is
 * copied, everything else is passed on as it is. `done` returns the same copy for the same object, because the
 * iPhone decodes an object it has seen before only once (a memo'd subtree); it holds for one locale.
 */
function withPackedTemplates<T>(value: T, locale: string, done: WeakMap<object, unknown>): T {
  if (!HAS_PACK || !value || typeof value !== 'object') return value;
  const seen = done.get(value);
  if (seen !== undefined) return seen as T;
  let out: any = value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const next = withPackedTemplates(value[i], locale, done);
      if (next === value[i]) continue;
      if (out === value) out = value.slice();
      out[i] = next;
    }
  } else {
    const node = value as Record<string, unknown>;
    for (const key in node) {
      const next = withPackedTemplates(node[key], locale, done);
      if (next === node[key]) continue;
      if (out === value) out = { ...node };
      out[key] = next;
    }
    if (node.t === 'text' && typeof node.k === 'string' && node.d === undefined) {
      const d = packTemplate(node.k, locale);
      if (d !== undefined) out = { ...out, d };
    }
  }
  done.set(value, out);
  return out;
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
  const outer = activeCtx;
  activeCtx = ctx;
  try {
    for (const slot of queue) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = slot.fn() || undefined;
      slot.ran = true;
      slot.shouldRun = false;
    }
  } finally {
    activeCtx = outer;
  }
}

export function createMatchBundle<Facts = Record<string, any>, Config = Record<string, any>>(
  def: MatchScreenDefinition<Facts, Config>,
) {
  return {
    id: def.id,
    version: def.version,
    minSchema: def.minSchema ?? 1,
    ...(def.requires ? { requires: def.requires } : {}),
    ...(def.data ? { data: def.data } : {}),
    ...(def.collections ? { collections: def.collections } : {}),
    ...(def.theme ? { theme: def.theme } : {}),
    createSession(): MatchSessionAPI {
      let facts: Facts = {} as Facts;
      let lastFactsJson: string | null = null;
      let config: Config = def.defaultConfig ? def.defaultConfig() : ({} as Config);
      const rootScope: HookScope = { path: '', parent: null, states: [], setters: [], hookIndex: 0, tapIndex: 0, visited: false, dirty: true };
      const ctx: RenderContext = {
        scopes: new Map([['', rootScope]]),
        currentScope: rootScope,
        componentCounts: new Map(),
        actionCounts: new Map(),
        fnIds: new WeakMap(),
        nextFnId: 0,
        tapHandlers: new Map(),
        vectors: new Map(),
        tapLog: [],
        vectorLog: [],
        scopeLog: [],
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
          left: 0,
          right: 0,
          fold: null,
          keyboard: 0,
          scheme: 'dark',
          dynamicType: 'large',
          reduceMotion: false,
          sizeClass: 'compact',
          locale: 'en',
          rtl: false,
        },
        host: { v: 0, caps: [], ui: [], subject: null, data: {} },
        data: {},
        pendingRequests: new Map(),
        nextReqId: 0,
      };
      let lastPart = '';
      let previousArt: { sources: Map<string, MatchVector>; table: MatchScreenWire['vecs'] } | undefined;
      let cachedScreenObj: MatchScreenWire | null = null;
      let cachedScreenJson: string | null = null;
      let locale = 'en';

      function renderToScreen(part: string): MatchScreenWire {
        for (const scope of ctx.scopes.values()) scope.visited = false;
        ctx.componentCounts.clear();
        ctx.actionCounts.clear();
        ctx.tapHandlers.clear();
        ctx.vectors.clear();
        ctx.tapLog.length = 0;
        ctx.vectorLog.length = 0;
        ctx.scopeLog.length = 0;
        ctx.dirty = false;
        const outer = activeCtx;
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
          let barOver: number | undefined;
          let title: MatchTextWire | undefined;
          let titleMode: 'large' | 'inline' | undefined;
          let toolbar: MatchToolbarWire | undefined;
          let backAction: string | undefined;
          let search: MatchSearchWire | undefined;
          let refreshAction: string | undefined;
          let pages: MatchPageWire[] | undefined;
          let tabs: MatchTabItemWire[] | undefined;
          let tab: string | undefined;
          let tabAction: string | undefined;
          let widget: MatchWidgetMetaWire | undefined;

          if (out && typeof out === 'object' && out.type === '__widget__') {
            if (out.props.children) flattenChildren(out.props.children, ctx, body);
            fit = true;
            if (Array.isArray(out.props.bg)) bg = out.props.bg.join(',');
            else if (typeof out.props.bg === 'string' && out.props.bg) bg = out.props.bg;
            if (out.props.scheme) scheme = out.props.scheme;
            const fam = ctx.env.widgetFamily ?? (isWidgetFamily(part) ? part : undefined);
            widget = {
              ...(typeof out.props.url === 'string' && out.props.url ? { url: out.props.url } : {}),
              ...(typeof out.props.refreshMinutes === 'number' ? { refreshMinutes: out.props.refreshMinutes } : {}),
              ...(typeof out.props.accent === 'string' && out.props.accent ? { accent: out.props.accent } : {}),
              ...(Array.isArray(out.props.families) && out.props.families.length ? { families: out.props.families } : {}),
              ...(typeof out.props.pad === 'number' ? { pad: out.props.pad } : {}),
              ...(fam ? { family: fam } : {}),
            };
          } else if (out && typeof out === 'object' && out.type === '__screen__') {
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
            if (out.props.barOver !== undefined) barOver = out.props.barOver;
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
            if (out.props.onBack) backAction = registerTap(ctx, () => out.props.onBack(), '__back');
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
                ...(tb.a11yLabel ? { al: String(tb.a11yLabel) } : {}),
              }));
              if (out.props.tab !== undefined) tab = String(out.props.tab);
              if (out.props.onTab) tabAction = registerTap(ctx, (arg) => out.props.onTab(arg), '__tab');
            }
          } else if (out) {
            flattenChildren(out, ctx, body);
          }
          const screen: MatchScreenWire = { v: 1, lead, peek, body, foot };
          if (ctx.vectors.size) {
            let unchanged = previousArt?.sources.size === ctx.vectors.size;
            let allStatic = true;
            for (const [id, vector] of ctx.vectors) {
              if (!immutableArt.has(vector)) { allStatic = unchanged = false; break; }
              if (previousArt?.sources.get(id) !== vector) unchanged = false;
            }
            if (unchanged && previousArt) screen.vecs = previousArt.table;
            else {
              const table: NonNullable<MatchScreenWire['vecs']> = {};
              for (const [id, vector] of ctx.vectors) {
                const { id: _id, ...body } = vector;
                table[id] = allStatic ? Object.freeze(body) : body;
              }
              if (allStatic) Object.defineProperty(table, '__matchStatic', { value: true });
              previousArt = allStatic ? { sources: new Map(ctx.vectors), table: Object.freeze(table) } : undefined;
              screen.vecs = table;
            }
          } else previousArt = undefined;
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
          if (barOver !== undefined) screen.bo = barOver;
          if (title) screen.tt = title;
          if (titleMode) screen.tm = titleMode;
          if (backAction) screen.ba = backAction;
          if (toolbar) screen.tb = toolbar;
          if (search) screen.sr = search;
          if (refreshAction) screen.rf = refreshAction;
          if (pages) screen.pg = pages;
          if (tabs) screen.tabs = tabs;
          if (tab !== undefined) screen.tab = tab;
          if (tabAction) screen.ta = tabAction;
          if (widget) screen.widget = widget;
          if (!scheme && bg) {
            const inferred = fixedGlassScheme(screen);
            if (inferred) screen.scheme = inferred;
          }
          for (const [path, scope] of ctx.scopes) {
            if (!scope.visited) {
              cleanupScope(ctx, scope);
              ctx.scopes.delete(path);
            }
          }
          return screen;
        } finally {
          activeCtx = outer;
        }
      }

      function ensureRenderedObject(part: string): MatchScreenWire {
        if (ctx.dirty || cachedScreenObj === null || part !== lastPart) {
          lastPart = part;
          let screen = renderToScreen(part);
          runEffectQueue(ctx);
          for (let pass = 0; ctx.dirty && pass < 3; pass++) {
            screen = renderToScreen(part);
            runEffectQueue(ctx);
          }
          cachedScreenObj = screen;
          cachedScreenJson = null;
        }
        return cachedScreenObj;
      }

      function ensureRendered(part: string): string {
        const screen = ensureRenderedObject(part);
        if (cachedScreenJson === null) {
          cachedScreenJson = JSON.stringify(packed(screen));
        }
        return cachedScreenJson;
      }

      // Both forms of the screen carry the packed words: the iPhone reads the object, the others the text.
      let packedDone = new WeakMap<object, unknown>();
      let packedLocale = locale;
      function packed(screen: MatchScreenWire): MatchScreenWire {
        if (packedLocale !== locale) { packedLocale = locale; packedDone = new WeakMap(); }
        return withPackedTemplates(screen, locale, packedDone);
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
            cachedScreenObj = null;
            cachedScreenJson = null;
            return true;
          }
          if (key === 'host') {
            const host = parseHostInfo(json);
            if (!host) return false;
            ctx.host = host;
            ctx.dirty = true;
            cachedScreenObj = null;
            cachedScreenJson = null;
            return true;
          }
          if (key === 'data') {
            let rows: unknown;
            try {
              rows = JSON.parse(json);
            } catch {
              return false;
            }
            if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return false;
            ctx.data = rows as Record<string, unknown>;
            ctx.dirty = true;
            cachedScreenObj = null;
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
                // a host too old to send these has nothing at the sides
                left: Number(v.left) || 0,
                right: Number(v.right) || 0,
                fold: v.fold && Number(v.fold.w) >= 0 && Number(v.fold.h) >= 0
                  ? { x: Number(v.fold.x) || 0, y: Number(v.fold.y) || 0, w: Number(v.fold.w), h: Number(v.fold.h) }
                  : null,
                keyboard: Math.max(0, Number(v.keyboard) || 0),
                ...(v.scheme === 'light' || v.scheme === 'dark' ? { scheme: v.scheme } : {}),
                ...(typeof v.dynamicType === 'string' ? { dynamicType: v.dynamicType } : {}),
                ...(typeof v.reduceMotion === 'boolean' ? { reduceMotion: v.reduceMotion } : {}),
                ...(v.sizeClass === 'compact' || v.sizeClass === 'regular' ? { sizeClass: v.sizeClass } : {}),
                ...(typeof v.locale === 'string' ? { locale: v.locale } : {}),
                ...(typeof v.rtl === 'boolean' ? { rtl: v.rtl } : {}),
                ...(isWidgetFamily(v.widgetFamily) ? { widgetFamily: v.widgetFamily } : {}),
              };
              ctx.dirty = true;
              cachedScreenObj = null;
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
          cachedScreenObj = null;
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
              cachedScreenObj = null;
              cachedScreenJson = null;
              return true;
            }
            return false;
          } catch {
            return false;
          }
        },
        tap(action: string, arg = ''): boolean {
          // Ensure tap handlers are populated for the current tree (zero JSON.stringify!)
          ensureRenderedObject(lastPart);
          const outer = activeCtx;
          activeCtx = ctx;
          try {
            const handler = ctx.tapHandlers.get(argKey(action, arg)) ?? ctx.tapHandlers.get(action);
            if (handler) {
              // A handler returning false refuses the tap (a guarded control:
              // the host sees it as not handled).
              const taken = handler(arg) !== false;
              if (ctx.dirty) { cachedScreenObj = null; cachedScreenJson = null; }
              return taken;
            }
            if (def.onAction && def.onAction(action, arg, { facts, config, emit: emitCommand })) {
              ctx.dirty = true;
              cachedScreenObj = null;
              cachedScreenJson = null;
              return true;
            }
            return false;
          } finally {
            activeCtx = outer;
          }
        },
        advance(ms: number): boolean {
          const delta = Math.max(0, Number(ms) || 0);
          const target = ctx.now + delta;
          let fired = 0;
          let changed = false;
          ensureRenderedObject(lastPart);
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
            const outer = activeCtx;
            activeCtx = ctx;
            try {
              timer.fn();
            } finally {
              activeCtx = outer;
            }
            changed = true;
            if (ctx.dirty) {
              cachedScreenObj = null;
              cachedScreenJson = null;
              ensureRenderedObject(lastPart);
            }
          }
          ctx.now = target;
          if (fired >= 10000) changed = true;
          return changed;
        },
        nextTimerMs(): number {
          ensureRenderedObject(lastPart);
          let best = Infinity;
          for (const timer of ctx.timers) if (timer.armed && timer.next < best) best = timer.next;
          return best === Infinity ? -1 : Math.max(0, best - ctx.now);
        },
        screenObject(part = ''): MatchScreenWire {
          return packed(ensureRenderedObject(part));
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
          ensureRenderedObject(lastPart);
          const outer = activeCtx;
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
              cachedScreenObj = null;
              cachedScreenJson = null;
            }
            return handled;
          } finally {
            activeCtx = outer;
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
            cachedScreenObj = null;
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
          cachedScreenObj = null;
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

const WIDGET_FAMILIES: ReadonlySet<string> = new Set([
  'small',
  'medium',
  'large',
  'extra-large',
  'accessory-circular',
  'accessory-rectangular',
  'accessory-inline',
]);

function isWidgetFamily(value: unknown): value is WidgetFamily {
  return typeof value === 'string' && WIDGET_FAMILIES.has(value);
}

/** Default logical viewport dimensions (pt/dp) for each home/lock screen widget family. */
export const WIDGET_FAMILY_SIZES: Record<WidgetFamily, { w: number; h: number }> = {
  small: { w: 170, h: 170 },
  medium: { w: 364, h: 170 },
  large: { w: 364, h: 378 },
  'extra-large': { w: 716, h: 378 },
  'accessory-circular': { w: 76, h: 76 },
  'accessory-rectangular': { w: 172, h: 76 },
  'accessory-inline': { w: 220, h: 24 },
};

export interface MatchWidgetDefinition<Facts = Record<string, any>, Config = Record<string, any>> {
  id: string;
  version: string;
  minSchema?: number;
  families?: WidgetFamily[];
  requires?: MatchRequires;
  data?: Record<string, MatchDataQuery>;
  defaultConfig?: () => Config;
  parseConfig?: (key: string, json: string, prev: Config) => Config | null;
  render: (args: {
    family: WidgetFamily;
    facts: Facts;
    config: Config;
    env: MatchEnv;
    emit: (cmd: MatchCommandWire) => void;
  }) => any;
}

/**
 * Define a cross-platform Match Home Screen / Lock Screen Widget bundle.
 * Produces a standard MatchBundleExport (compatible with iOS MatchWidgetKit,
 * Android MatchWidgetProvider, MatchRuntime, and MatchCanvas) plus a synchronous
 * `renderWidget(family, factsJson, envJson)` helper for snapshot generation.
 */
export function defineMatchWidget<Facts = Record<string, any>, Config = Record<string, any>>(
  def: MatchWidgetDefinition<Facts, Config>,
): MatchWidgetBundleExport {
  const families: WidgetFamily[] = def.families && def.families.length ? def.families : ['small', 'medium', 'large'];
  const base = createMatchBundle<Facts, Config>({
    id: def.id,
    version: def.version,
    minSchema: def.minSchema ?? 1,
    requires: def.requires,
    data: def.data,
    defaultConfig: def.defaultConfig,
    parseConfig: def.parseConfig,
    render: ({ facts, config, part, emit }) => {
      const env = useEnv();
      const family: WidgetFamily = env.widgetFamily ?? (isWidgetFamily(part) ? part : families[0] ?? 'small');
      return def.render({ family, facts, config, env, emit: ({ c, ...params }) => emit(c, params) });
    },
  });

  return {
    ...base,
    kind: 'widget',
    families,
    renderWidget(family: WidgetFamily, factsJson = '{}', envJson?: string): string {
      const session = base.createSession();
      const dims = WIDGET_FAMILY_SIZES[family] ?? WIDGET_FAMILY_SIZES.small;
      let extraEnv: Record<string, unknown> = {};
      if (envJson) {
        try {
          const parsed = JSON.parse(envJson);
          if (parsed && typeof parsed === 'object') extraEnv = parsed;
        } catch { /* ignore malformed env */ }
      }
      session.setConfig('env', JSON.stringify({
        w: dims.w,
        h: dims.h,
        top: 0,
        bottom: 0,
        ...extraEnv,
        widgetFamily: family,
      }));
      if (factsJson) session.update(factsJson);
      return session.screenJson(family);
    },
  };
}

/** Replace solid SVG paints and gradient stops simultaneously. Each palette
 * gets a stable vector ID so variants can share a screen with the original. */
export function recolorVector(svg: MatchVector, colors: Record<string, string>): MatchVector {
  const palette = new Map<string, string>();
  for (const [key, value] of Object.entries(colors)) {
    if (!/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(key) || !/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value))
      throw new Error('Use #RRGGBB or #RRGGBBAA in vector palettes');
    if (key.toLowerCase() !== value.toLowerCase()) palette.set(key.toLowerCase(), value.toLowerCase());
  }
  if (!palette.size) return svg;
  // The SVG compiler emits RGBA for gradient stops, including opaque ones.
  const paint = (c: string) => {
    const key = c.toLowerCase();
    const exact = palette.get(key);
    if (exact) return exact;
    const rgb = key.length === 9 && palette.get(key.slice(0, 7));
    return rgb ? rgb.length === 7 ? rgb + key.slice(7) : rgb : c;
  };
  const id = svg.id + '_' + [...palette.keys()].sort().map(k => k.slice(1) + '-' + palette.get(k)!.slice(1)).join('_');
  const next: MatchVector = { ...svg, id, p: svg.p.map(path => {
    const f = typeof path.f === 'string' ? paint(path.f) : path.f;
    const s = typeof path.s === 'string' ? paint(path.s) : path.s;
    return f === path.f && s === path.s ? path : { ...path, f, s };
  }) };
  if (svg.g) next.g = svg.g.map(g => ({ ...g, st: g.st.map(([x,c]): [number,string] => [x,paint(c)]) }));
  return next;
}
