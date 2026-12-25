// One audio player for the whole app (docs/AUDIO.md). The app installs MatchAudio, which performs the `audio.*` verbs; it
// plays on when the screen that started it is closed or replaced. Gate everything on `canAudio()`.

import { canHost, hostCall, request, useEffect, useInterval, useNow, useState } from './index';

export interface AudioItem {
  /** Names it for good, whatever its address: asked for again, it goes on where it is. */
  id: string;
  /** `https://…`, or `app:<path>` for a file of the app's own. */
  url: string;
  /** Shown on the lock screen. */
  title: string;
  artist?: string;
  album?: string;
  /** An https picture for the lock screen. */
  artwork?: string;
  /** Seconds, when known before it is loaded. */
  duration?: number;
}

export interface AudioState {
  /** `idle`: nothing is loaded. `ended`: the last one of the queue was heard to its end. */
  phase: 'idle' | 'loading' | 'ready' | 'buffering' | 'ended' | 'error';
  /** Playing, or about to once it has loaded: what a play button shows. */
  playing: boolean;
  /** Seconds. */
  position: number;
  /** Seconds; 0 while unknown. */
  duration: number;
  /** 0 to 1. */
  progress: number;
  rate: number;
  item: { id: string; title: string; artist: string } | null;
  index: number;
  count: number;
  /** Seconds until the sleep timer pauses; null without one. */
  sleep: number | null;
  sleepAtEnd: boolean;
  /** The platform's words, for a log; not fit to show. */
  error: string | null;
}

interface AudioWire extends Omit<AudioState, 'progress'> { rev: number }

const IDLE: AudioState = {
  phase: 'idle', playing: false, position: 0, duration: 0, progress: 0, rate: 1, item: null, index: 0, count: 0, sleep: null, sleepAtEnd: false, error: null,
};

/** Whether this app plays audio. */
export function canAudio(): boolean {
  return canHost('audio.load');
}

/**
 * What the player is doing, kept up to date. Between two messages from the phone the position is worked out here, and the
 * component that calls this draws again every `every` ms while it plays: call it in the small component that shows the time,
 * not at the top of the screen. `every: null` draws only when something changes (a play button).
 */
export function useAudio({ every = 500 }: { every?: number | null } = {}): AudioState {
  const [held, setHeld] = useState<{ s: AudioWire; at: number } | null>(null);
  const [, redraw] = useState(0);
  const now = useNow();
  const on = canAudio();
  const rev = held ? held.s.rev : -1;
  // Waits for the next change; the phone answers at once when this is not what it has now. It also answers when nothing
  // changed for two minutes, so every answer asks again, not only one with another number.
  useEffect(() => {
    if (!on) return undefined;
    let here = true;
    request<AudioWire>('audio.watch', { after: rev }).then((s) => { if (here && s) setHeld({ s, at: -1 }); }).catch(() => {});
    return () => { here = false; };
  }, [on, held]);
  const s = held?.s;
  const moving = !!s && s.playing && s.phase === 'ready';
  useInterval(every !== null && (moving || s?.sleep != null) ? every : null, () => redraw((n) => n + 1));
  if (!held || !s) return IDLE;
  if (held.at < 0) held.at = now; // the first drawing after it came
  const passed = Math.max(0, now - held.at) / 1000;
  const at = moving ? s.position + passed * s.rate : s.position;
  const position = s.duration > 0 ? Math.min(at, s.duration) : at;
  const { rev: _, ...rest } = s;
  return {
    ...rest, position, progress: s.duration > 0 ? position / s.duration : 0,
    sleep: s.sleep === null ? null : Math.max(0, s.sleep / 1000 - passed),
  };
}

/** What the player can be told, from any screen. */
export const audio = {
  /** Plays one thing or a queue. What is already loaded goes on where it is, unless `from` (seconds) says otherwise.
   *  `paused` loads it only. Rejects when an address is neither https nor the app's own file. */
  play(items: AudioItem | AudioItem[], opts: { index?: number; from?: number; paused?: boolean } = {}): Promise<true> {
    return request('audio.load', { items: JSON.stringify(Array.isArray(items) ? items : [items]), index: opts.index, pos: opts.from, play: !opts.paused });
  },
  resume: () => hostCall('audio.play'),
  pause: () => hostCall('audio.pause'),
  toggle: () => hostCall('audio.toggle'),
  /** Ends playback and takes it off the lock screen. */
  stop: () => hostCall('audio.stop'),
  /** To a place, in seconds. */
  seek: (to: number) => hostCall('audio.seek', { to }),
  /** On or back (negative), in seconds of the recording. */
  skip: (by: number) => hostCall('audio.skip', { by }),
  next: () => hostCall('audio.next'),
  /** To the start, or to the one before when it is there already. */
  previous: () => hostCall('audio.prev'),
  /** 0.5 to 3; the pitch stays. */
  rate: (rate: number) => hostCall('audio.rate', { rate }),
  /** Pauses after so many minutes, or at the end of this item (`'end'`); 0 turns it off. */
  sleep: (minutes: number | 'end') => hostCall('audio.sleep', minutes === 'end' ? { atEnd: true } : { minutes }),
};

/** Seconds as `4:05` or `1:02:03`. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
