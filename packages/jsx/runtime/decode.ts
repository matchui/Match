// Small composable decoders for untrusted Match JSX config JSON.

export type DecodeResult<T> =
  | { ok: true; value: T; skip?: boolean }
  | { ok: false };

export interface Decoder<I, O> {
  decode(input: I): DecodeResult<O>;
  map<N>(fn: (value: O) => N): Decoder<I, N>;
}

export function custom<I, O>(fn: (input: I) => DecodeResult<O>): Decoder<I, O> {
  return decoder(fn);
}

function decoder<I, O>(fn: (input: I) => DecodeResult<O>): Decoder<I, O> {
  return {
    decode: fn,
    map<N>(next: (value: O) => N): Decoder<I, N> {
      return decoder((input) => {
        const r = fn(input);
        if (!r.ok) return r;
        try {
          return { ok: true, value: next(r.value), skip: r.skip };
        } catch {
          return { ok: false };
        }
      });
    },
  };
}

function missing(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

const strBase = decoder((v) => ({ ok: true, value: typeof v === 'string' ? v : '' }));
export const str: OptionalStringDecoder = Object.assign(strBase, {
  opt: decoder((v) => ({ ok: true, value: missing(v) || typeof v !== 'string' ? undefined : v })),
  strict: decoder<unknown, string>((v) => (typeof v === 'string' ? { ok: true, value: v } : { ok: false })),
});

const numBase = decoder((v) => ({ ok: true, value: typeof v === 'number' && Number.isFinite(v) ? v : NaN }));
export const num: OptionalNumberDecoder = Object.assign(numBase, {
  opt: decoder((v) => ({ ok: true, value: typeof v === 'number' && Number.isFinite(v) ? v : undefined })),
});

export const count: Decoder<unknown, number> = decoder((v) => ({
  ok: true,
  value: typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0,
}));

export const bool: Decoder<unknown, boolean> = decoder((v) => ({ ok: true, value: Boolean(v) }));

export function oneOf<T extends string>(values: readonly T[], fallback: T): Decoder<unknown, T> {
  return decoder((v) => ({ ok: true, value: typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : fallback }));
}

export function listOf<T>(dec: Decoder<unknown, T>): Decoder<unknown, T[]> {
  return decoder((v) => {
    if (!Array.isArray(v)) return { ok: true, value: [] };
    const out: T[] = [];
    for (const item of v) {
      const r = dec.decode(item);
      if (!r.ok) return r;
      if (!r.skip) out.push(r.value);
    }
    return { ok: true, value: out };
  });
}

export function req<T>(dec: Decoder<unknown, T>): Decoder<unknown, T> {
  return decoder((v) => {
    if (missing(v)) return { ok: true, value: undefined as T, skip: true };
    const r = dec.decode(v);
    if (!r.ok) return r;
    if (r.value === '' || r.value === undefined || r.value === null) return { ok: true, value: r.value, skip: true };
    return r;
  });
}

type Shape = Record<string, Decoder<unknown, any>>;
type ShapeOut<S extends Shape> = { [K in keyof S]: S[K] extends Decoder<unknown, infer O> ? O : never };

export function rec<S extends Shape>(shape: S): Decoder<unknown, ShapeOut<S>> {
  return decoder((v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false };
    const input = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    let skip = false;
    for (const key of Object.keys(shape)) {
      const r = shape[key].decode(input[key]);
      if (!r.ok) return r;
      if (r.skip) skip = true;
      out[key] = r.value;
    }
    return { ok: true, value: out as ShapeOut<S>, skip };
  });
}

export function list<T>(dec: Decoder<unknown, T>): Decoder<unknown, T[]> {
  return decoder((v) => {
    if (v === null) return { ok: true, value: [] };
    if (!Array.isArray(v)) return { ok: false };
    const out: T[] = [];
    for (const item of v) {
      const r = dec.decode(item);
      if (!r.ok) return r;
      if (!r.skip) out.push(r.value);
    }
    return { ok: true, value: out };
  });
}

type ConfigShapes = Record<string, Decoder<unknown, any>>;
type ConfigOut<S extends ConfigShapes> = { [K in keyof S]: S[K] extends Decoder<unknown, infer O> ? O : never };

export function configs<S extends ConfigShapes>(shapes: S): (key: string, json: string, cur: ConfigOut<S>) => ConfigOut<S> | null {
  return (key, json, cur) => {
    if (!(key in shapes)) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      return null;
    }
    const r = shapes[key].decode(raw);
    if (!r.ok) return null;
    return { ...cur, [key]: r.value };
  };
}

export type Infer<D> = D extends Decoder<unknown, infer O> ? O : never;

export interface OptionalStringDecoder extends Decoder<unknown, string> {
  opt: Decoder<unknown, string | undefined>;
  strict: Decoder<unknown, string>;
}
export interface OptionalNumberDecoder extends Decoder<unknown, number> {
  opt: Decoder<unknown, number | undefined>;
}
