// A phone with a player, simulated: what performs the `audio.*` verbs of a session in a test or a fixture.
// `MatchAudio` on the phones does the same around a real player.
import { AudioMachine, playable } from './machine.mjs';

export const VERBS = ['load', 'play', 'pause', 'toggle', 'stop', 'seek', 'skip', 'next', 'prev', 'rate', 'sleep', 'watch'].map((v) => `audio.${v}`);
/** The phone's own word every so often, also when nothing changes: clocks drift. */
const SYNC_MS = 10000;
/** A question is answered after this long also when nothing changed, as the phones do. */
const WATCH_MS = 120000;

export class AudioPhone {
  machine = new AudioMachine();
  rev = 1;
  now = 0;
  /** What the platform player was told. */
  did = [];
  #waiting = [];
  #told = 0;

  apply(input) {
    const before = JSON.stringify({ ...this.machine.wire(this.now) });
    this.did.push(...this.machine.apply(input, this.now));
    if (JSON.stringify(this.machine.wire(this.now)) !== before) this.#tell();
  }

  #tell() {
    this.rev++;
    this.#told = this.now;
    for (const w of this.#waiting.splice(0)) w.answer(this.state());
  }

  state() { return { rev: this.rev, ...this.machine.wire(this.now) }; }

  /** Time goes by, half a second at a time. */
  pass(ms) {
    for (const end = this.now + ms; this.now < end;) {
      this.now = Math.min(end, this.now + 500);
      this.apply({ op: 'tick' });
      if (this.machine.playing && this.now - this.#told >= SYNC_MS) this.#tell();
      const late = this.#waiting.filter((w) => this.now - w.at >= WATCH_MS);
      this.#waiting = this.#waiting.filter((w) => !late.includes(w));
      for (const w of late) w.answer(this.state());
    }
  }

  /** One command of a session; `reply(event)` takes the answer of a request. */
  perform(c, reply) {
    const op = c.c.slice('audio.'.length);
    const answer = (ok, data) => { if (c._rid) reply({ e: '@reply', id: c._rid, ok, ...(ok ? { data } : { error: data }) }); };
    if (op === 'watch') {
      if (Number(c.after) === this.rev) this.#waiting.push({ at: this.now, answer: (s) => answer(true, s) }); else answer(true, this.state());
      return;
    }
    if (op === 'load') {
      const items = JSON.parse(c.items);
      if (!items.length || !items.every((i) => i.id && playable(i.url))) return answer(false, 'audio: https or app: addresses only');
      this.apply({ op, items, index: Number(c.index ?? 0), pos: c.pos === undefined ? undefined : Number(c.pos), play: String(c.play) === 'true' });
    } else {
      this.apply({ op, to: Number(c.to), by: Number(c.by), rate: Number(c.rate), minutes: Number(c.minutes ?? 0), atEnd: String(c.atEnd) === 'true' });
    }
    answer(true, true);
  }
}
