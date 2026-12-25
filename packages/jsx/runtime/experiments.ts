// Experiments: which variant this phone sees, that it was seen, and what came of it. docs/EXPERIMENTS.md
//
// Nothing native is new here. The app keeps three collections (`experimentSchema` in packages/server/experiments.js)
// and answers one endpoint; this file reads and writes those collections with the data verbs every bundle has, and the
// store sends them (docs/HOT_FEATURES.md).

import {
  canHost, dataDelete, dataPatch, dataPut, dataReady, useData, useDoc, useEffect, useRef, useTimeout,
} from './index';

/** `once`: it happened or it did not. `sum`: a number, added up per phone. */
export type MetricKind = 'once' | 'sum';

/** Plain data: the server reads the same definition to tally it. */
export interface Experiment<V extends string = string, M extends string = string> {
  /** a-z, 0-9 and _ */
  id: string;
  /** Raise it to start over: everyone is dealt anew, and the results are kept apart. */
  run?: number;
  /** The first is what the app does today: whoever is not in the experiment sees it. */
  variants: Record<V, number>;
  /** The part of phones that takes part, 0 to 1. */
  share?: number;
  metrics: Record<M, MetricKind>;
}

export function experiment<V extends string, M extends string>(def: Experiment<V, M>): Experiment<V, M> { return def; }

/** Spread into a bundle's `data`. */
export const experimentData = {
  experiment_me: { from: 'experiment_me', id: 'me' },
  experiment_points: { from: 'experiment_points' },
  experiment_batches: { from: 'experiment_batches', select: ['off', '_send'] },
};

/** What the app says, in its own code: one random `seed` per install, and that the person agreed. */
interface Me { seed?: string; consent?: boolean; off?: string[]; force?: Record<string, string> }
interface Point { id: string; x: string; v: string; u: string; m: string; n: number; d: number; batch?: string }

const BATCH_AFTER_MS = 5000;
const BATCH_MOST = 100;
const DAY_MS = 86_400_000;
const SEEN = '@seen';

function fnv32a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}
/** 0 up to 1. Hashed twice, as GrowthBook does: once leaves neighbouring experiments dealt alike. */
const part = (text: string): number => fnv32a(`${fnv32a(text)}`) / 0x100000000;
const hex = (n: number): string => n.toString(16).padStart(8, '0');

export const runKey = (x: Experiment<any, any>): string => `${x.id}.${x.run ?? 1}`;

/** The variant dealt to an install, or null when it does not take part. The same answer every time, with no record of it. */
export function deal<V extends string>(x: Experiment<V, any>, seed: string): V | null {
  const key = runKey(x);
  if (part(`${key}|share|${seed}`) >= (x.share ?? 1)) return null;
  const names = Object.keys(x.variants) as V[];
  const total = names.reduce((sum, v) => sum + x.variants[v], 0);
  let left = part(`${key}|variant|${seed}`) * total;
  for (const v of names) { left -= x.variants[v]; if (left < 0) return v; }
  return names[names.length - 1];
}

/** The phone's name in one run of one experiment. Another experiment has another: the two cannot be put together. */
export function unitOf(x: Experiment<any, any>, seed: string): string {
  const key = runKey(x);
  return hex(fnv32a(`${key}|unit|${seed}`)) + hex(fnv32a(`${seed}|unit|${key}`));
}

export interface InExperiment<V extends string, M extends string> {
  variant: V;
  /** Records a result. Nothing is recorded for a phone that has not seen its variant, or is not in the experiment. */
  track: (metric: M, value?: number) => void;
}

/**
 * The variant to draw. Call it in the component that draws the difference: drawing that component is what counts as
 * having seen it. `shown: false` holds that back, for a part that is drawn before it is on screen: further down a page, in
 * a tab behind. Counting too early makes a difference look smaller, never one that is not there.
 */
export function useExperiment<V extends string, M extends string>(
  x: Experiment<V, M>, { shown = true }: { shown?: boolean } = {},
): InExperiment<V, M> {
  const me = useDoc<Me>('experiment_me');
  const points = useData<Point>('experiment_points');
  const batches = useData<{ id: string; off?: string[]; _send?: { state?: string } }>('experiment_batches');
  const ready = dataReady('experiment_me') && dataReady('experiment_points') && dataReady('experiment_batches');
  const first = Object.keys(x.variants)[0] as V;
  const key = runKey(x);

  const forced = me?.force?.[x.id] as V | undefined;
  const off = (me?.off ?? []).includes(x.id) || batches.some((b) => (b.off ?? []).includes(x.id));
  const dealt = ready && !off && me?.consent === true && me.seed && canHost('data.put') ? deal(x, me.seed) : null;
  const on = dealt !== null && forced === undefined;
  const variant = forced !== undefined && forced in x.variants ? forced : dealt ?? first;

  const unit = on ? unitOf(x, me!.seed!) : '';
  const seenId = `${key}-${unit}-seen`;
  const wrote = useRef(false);
  const seen = on && (wrote.current || points.some((p) => p.id === seenId));
  const point = (id: string, m: string, n: number) => dataPut('experiment_points', id, {
    x: key, v: dealt, u: unit, m, n, d: Math.floor(Date.now() / DAY_MS),
  });

  useEffect(() => {
    if (!on || !shown || seen) return;
    wrote.current = true;
    point(seenId, SEEN, 1).catch(() => { wrote.current = false; });
  }, [on, shown, seen]);

  // Kept one by one, sent together. A batch is named after what is in it, so one that is made twice is one.
  const loose = points.filter((p) => !p.batch);
  useTimeout(ready && me?.consent === true && loose.length > 0 ? BATCH_AFTER_MS : null, () => {
    for (const b of batches) if (b._send?.state === 'done' && !b.off?.length) dataDelete('experiment_batches', b.id).catch(() => {});
    for (let i = 0; i < loose.length; i += BATCH_MOST) {
      const some = loose.slice(i, i + BATCH_MOST);
      const names = some.map((p) => p.id).join();
      const id = hex(fnv32a(names)) + hex(fnv32a(`${names}|`));
      dataPut('experiment_batches', id, { points: some.map(({ id: p, x: e, v, u, m, n, d }) => ({ id: p, x: e, v, u, m, n, d })) })
        .then(() => {
          // That it was seen is kept, so that it is said once; a result is not needed any more.
          for (const p of some) (p.m === SEEN ? dataPatch('experiment_points', p.id, { batch: id }) : dataDelete('experiment_points', p.id)).catch(() => {});
        })
        .catch(() => {});
    }
  });

  return {
    variant,
    track(metric, value = 1) {
      if (!on || !seen || !Number.isFinite(value) || !(metric in x.metrics)) return;
      const once = x.metrics[metric] === 'once';
      const id = `${key}-${unit}-${metric}${once ? '' : `-${hex(Math.floor(Math.random() * 0x100000000))}${hex(Math.floor(Math.random() * 0x100000000))}`}`;
      point(id, metric, once ? 1 : value).catch(() => {});
    },
  };
}
