// What an audio player does, without a player: the queue, where it is, and what each thing that happens changes.
// Three copies of these rules exist, because playback goes on when no screen and no JavaScript is left: this one (tests,
// a simulated phone), AudioMachine.swift and MatchAudioMachine.kt. All run vectors.json, which this one writes:
//   node packages/jsx/audio/vectors.mjs [--check]
//
// `apply(input, now)` takes what the person, the app or the platform did and answers what the platform player must do.
// `now` is milliseconds and only ever compared with itself.

/** https, or a file of the app's own (`app:audio/intro.mp3`), which the app finds. */
export function playable(url) {
  if (typeof url !== 'string' || url.length > 4096) return false;
  for (const c of url) if (c < ' ' || c === '\u007f' || c === '\\') return false;
  if (url.slice(0, 8).toLowerCase() === 'https://') return url.length > 8 && url[8] !== '/' && !url.includes(' ');
  if (!url.startsWith('app:')) return false;
  return url.slice(4).split('/').every((p) => p !== '' && p !== '.' && p !== '..');
}

export const RATE = [0.5, 3];
/** Back to the start, not to the item before, when more than this much was heard. */
const RESTART_AFTER = 3;

export class AudioMachine {
  queue = [];
  index = 0;
  /** Meant to be playing: also while it loads or buffers. */
  playing = false;
  /** idle, loading, ready, buffering, ended, error */
  phase = 'idle';
  duration = 0;
  rate = 1;
  error = null;
  sleepAt = null;
  sleepAtEnd = false;
  /** Stopped by a call or another app, and to go on when that is over. */
  held = false;
  #pos = 0;
  #at = 0;

  get item() { return this.queue[this.index] ?? null; }

  position(now) {
    const p = this.playing && this.phase === 'ready' ? this.#pos + Math.max(0, now - this.#at) / 1000 * this.rate : this.#pos;
    return this.duration > 0 ? Math.min(p, this.duration) : p;
  }

  #anchor(pos, now) { this.#pos = this.duration > 0 ? Math.min(Math.max(0, pos), this.duration) : Math.max(0, pos); this.#at = now; }

  #open(index, pos, play, now) {
    this.index = index;
    // The app's word for the length is not taken when it says the place asked for is past the end.
    this.duration = this.item.duration > Math.max(0, pos) ? this.item.duration : 0;
    this.phase = 'loading';
    this.error = null;
    this.held = false;
    this.playing = play;
    this.#anchor(pos, now);
    return [{ do: 'open', url: this.item.url, id: this.item.id, at: this.#pos, play, rate: this.rate }];
  }

  #play(now) {
    if (!this.item || this.phase === 'idle') return [];
    this.held = false;
    if (this.phase === 'error') return this.#open(this.index, this.#pos, true, now);
    const out = [];
    if (this.phase === 'ended') { this.phase = 'ready'; this.#anchor(0, now); out.push({ do: 'seek', at: 0 }); }
    if (!this.playing) this.#anchor(this.#pos, now);
    this.playing = true;
    out.push({ do: 'play', rate: this.rate });
    return out;
  }

  #pause(now) {
    this.held = false;
    if (!this.playing) return [];
    this.#anchor(this.position(now), now);
    this.playing = false;
    return [{ do: 'pause' }];
  }

  #seek(to, now) {
    if (!this.item || this.phase === 'idle' || !Number.isFinite(to)) return [];
    this.#anchor(to, now);
    if (this.phase === 'ended' && this.#pos < this.duration) this.phase = 'ready';
    return this.phase === 'error' ? [] : [{ do: 'seek', at: this.#pos }];
  }

  apply(input, now) {
    switch (input.op) {
      // --- the person and the app
      case 'load': {
        const items = input.items ?? [];
        if (!items.length || !items.every((i) => i.id && playable(i.url))) return [];
        const index = Math.min(Math.max(0, input.index ?? 0), items.length - 1);
        const next = items[index], was = this.item;
        const same = was && was.id === next.id && this.phase !== 'idle' && this.phase !== 'error';
        const here = this.position(now);
        this.queue = items;
        if (same && was.url === next.url) {
          this.index = index;
          const out = input.pos == null ? [] : this.#seek(input.pos, now);
          return input.play ? [...out, ...this.#play(now)] : out;
        }
        // The same thing from another place (it was downloaded meanwhile) goes on where it is.
        if (same && input.pos == null) return this.#open(index, this.phase === 'ended' ? 0 : here, !!input.play || this.playing, now);
        return this.#open(index, input.pos ?? 0, !!input.play, now);
      }
      case 'play': return this.#play(now);
      case 'pause': return this.#pause(now);
      case 'toggle': return this.playing ? this.#pause(now) : this.#play(now);
      case 'stop': {
        if (this.phase === 'idle') return [];
        this.queue = []; this.index = 0; this.playing = false; this.phase = 'idle'; this.duration = 0; this.error = null;
        this.sleepAt = null; this.sleepAtEnd = false; this.held = false;
        this.#anchor(0, now);
        return [{ do: 'stop' }];
      }
      case 'seek': return this.#seek(input.to, now);
      case 'skip': return this.#seek(this.position(now) + input.by, now);
      case 'next':
        return this.index + 1 < this.queue.length ? this.#open(this.index + 1, 0, this.playing || this.phase === 'ended', now) : [];
      case 'prev':
        if (!this.item) return [];
        return this.index === 0 || this.position(now) > RESTART_AFTER ? this.#seek(0, now) : this.#open(this.index - 1, 0, this.playing || this.phase === 'ended', now);
      case 'rate': {
        if (!Number.isFinite(input.rate)) return [];
        this.#anchor(this.position(now), now);
        this.rate = Math.min(Math.max(input.rate, RATE[0]), RATE[1]);
        return this.playing ? [{ do: 'rate', rate: this.rate }] : [];
      }
      case 'sleep':
        this.sleepAtEnd = input.atEnd === true;
        this.sleepAt = !this.sleepAtEnd && input.minutes > 0 ? now + input.minutes * 60000 : null;
        return [];
      // --- the platform
      case 'ready':
        if (input.duration > 0 && Number.isFinite(input.duration)) this.duration = input.duration;
        if (this.phase === 'loading' || this.phase === 'buffering') { this.phase = 'ready'; this.#anchor(this.#pos, now); }
        return [];
      case 'stalled':
        if (this.phase === 'ready') { this.#anchor(this.position(now), now); this.phase = 'buffering'; }
        return [];
      case 'moving':
        if (this.phase === 'buffering') { this.phase = 'ready'; this.#anchor(input.pos ?? this.#pos, now); }
        return [];
      case 'sync':
        if (this.phase === 'ready' && Number.isFinite(input.pos)) this.#anchor(input.pos, now);
        return [];
      case 'ended':
        if (this.phase === 'idle' || this.phase === 'error') return [];
        if (!this.sleepAtEnd && this.index + 1 < this.queue.length) return this.#open(this.index + 1, 0, true, now);
        this.sleepAtEnd = false;
        this.#anchor(this.duration > 0 ? this.duration : this.position(now), now);
        this.phase = 'ended';
        this.playing = false;
        this.held = false;
        return [];
      case 'failed':
        if (this.phase === 'idle') return [];
        this.#anchor(this.position(now), now);
        this.phase = 'error';
        this.playing = false;
        this.held = false;
        this.error = input.message || 'failed';
        return [];
      case 'interrupted': {
        if (!this.playing) return [];
        const out = this.#pause(now);
        this.held = true;
        return out;
      }
      case 'uninterrupted': {
        const go = this.held && input.resume === true;
        this.held = false;
        return go ? this.#play(now) : [];
      }
      case 'unplugged': return this.#pause(now);
      case 'tick':
        if (this.sleepAt === null || now < this.sleepAt) return [];
        this.sleepAt = null;
        return this.#pause(now);
    }
    return [];
  }

  /** What a screen is told. */
  wire(now) {
    const i = this.item;
    return {
      phase: this.phase, playing: this.playing, position: this.position(now), duration: this.duration, rate: this.rate,
      item: i ? { id: i.id, title: i.title ?? '', artist: i.artist ?? '' } : null, index: this.index, count: this.queue.length,
      sleep: this.sleepAt === null ? null : Math.max(0, this.sleepAt - now), sleepAtEnd: this.sleepAtEnd, error: this.error,
    };
  }
}
