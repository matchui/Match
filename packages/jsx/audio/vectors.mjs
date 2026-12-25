#!/usr/bin/env node
// Writes vectors.json from machine.mjs: what the Swift and the Kotlin player must do, step by step.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AudioMachine, playable } from './machine.mjs';

const a = { id: 'a', url: 'https://x.test/a.mp3', title: 'A', artist: 'X', duration: 60 };
const b = { id: 'b', url: 'https://x.test/b.mp3', title: 'B' };
const file = { ...a, url: 'app:downloads/a.mp3' };
const load = (items, more = {}) => ({ op: 'load', items, play: true, ...more });
const ready = { op: 'ready', duration: 100 };
// [milliseconds, what happens]
const STORIES = {
  'plays, and the position follows the clock once it is ready': [[0, load([a])], [500, ready], [1500, { op: 'tick' }], [2500, { op: 'pause' }], [9000, { op: 'tick' }], [10000, { op: 'play' }], [11000, { op: 'tick' }]],
  'resumes at a place, paused': [[0, load([a], { play: false, pos: 30 })], [100, ready], [5000, { op: 'tick' }], [6000, { op: 'toggle' }], [7000, { op: 'toggle' }]],
  'a length that is wrong does not move the place': [[0, load([a], { pos: 80 })], [100, ready], [1100, { op: 'tick' }], [2000, load([{ ...file, duration: 5 }])], [2100, ready]],
  'the position never passes the end': [[0, load([a], { pos: 95 })], [0, ready], [60000, { op: 'tick' }]],
  'seek and skip stay inside': [[0, load([a])], [0, ready], [1000, { op: 'skip', by: -15 }], [2000, { op: 'seek', to: 90 }], [3000, { op: 'skip', by: 30 }], [4000, { op: 'seek', to: 10 }]],
  'a new speed counts from now on': [[0, load([a])], [0, ready], [10000, { op: 'rate', rate: 2 }], [15000, { op: 'tick' }], [15000, { op: 'pause' }], [15000, { op: 'rate', rate: 9 }], [16000, { op: 'play' }]],
  'the queue goes on by itself, and ends': [[0, load([a, b])], [0, ready], [100000, { op: 'ended' }], [100200, { op: 'ready', duration: 50 }], [150200, { op: 'ended' }], [160000, { op: 'play' }], [161000, { op: 'tick' }]],
  'next and previous': [[0, load([a, b])], [0, ready], [1000, { op: 'next' }], [1500, { op: 'next' }], [2000, ready], [4000, { op: 'prev' }], [4000, ready], [9000, { op: 'prev' }], [9000, { op: 'pause' }], [9500, { op: 'next' }]],
  'the sleep timer pauses once': [[0, load([a])], [0, ready], [0, { op: 'sleep', minutes: 1 }], [59000, { op: 'tick' }], [60000, { op: 'tick' }], [61000, { op: 'play' }], [62000, { op: 'tick' }], [62000, { op: 'sleep', minutes: 5 }], [63000, { op: 'sleep', minutes: 0 }]],
  'sleep at the end keeps the next one from starting': [[0, load([a, b])], [0, ready], [0, { op: 'sleep', atEnd: true }], [100000, { op: 'ended' }], [101000, { op: 'next' }]],
  'a call holds it, and it goes on after': [[0, load([a])], [0, ready], [5000, { op: 'interrupted' }], [9000, { op: 'uninterrupted', resume: true }], [10000, { op: 'tick' }]],
  'after a call that may not resume, or a pause during it, it stays quiet': [[0, load([a])], [0, ready], [5000, { op: 'interrupted' }], [6000, { op: 'uninterrupted', resume: false }], [7000, { op: 'play' }], [8000, { op: 'interrupted' }], [8500, { op: 'pause' }], [9000, { op: 'uninterrupted', resume: true }]],
  'headphones pulled out': [[0, load([a])], [0, ready], [5000, { op: 'unplugged' }], [6000, { op: 'uninterrupted', resume: true }]],
  'buffering stops the clock': [[0, load([a])], [0, ready], [5000, { op: 'stalled' }], [8000, { op: 'tick' }], [9000, { op: 'moving', pos: 4.8 }], [10000, { op: 'sync', pos: 6 }], [11000, { op: 'tick' }]],
  'an error keeps the place, and play tries again there': [[0, load([a])], [0, ready], [20000, { op: 'failed', message: 'offline' }], [30000, { op: 'ready', duration: 100 }], [31000, { op: 'play' }], [32000, ready]],
  'the same thing asked for again only goes on': [[0, load([a])], [0, ready], [5000, { op: 'pause' }], [6000, load([a, b])], [7000, load([a, b], { pos: 50 })], [8000, load([a, b], { index: 1 })]],
  'downloaded meanwhile: the file takes over where the stream was': [[0, load([a])], [0, ready], [5000, load([file], { play: false })], [5100, ready], [6100, { op: 'tick' }]],
  'stop forgets everything but the speed': [[0, load([a])], [0, ready], [0, { op: 'rate', rate: 1.5 }], [0, { op: 'sleep', minutes: 9 }], [1000, { op: 'stop' }], [1500, { op: 'play' }], [1500, { op: 'ended' }], [2000, load([b])]],
  'what is not allowed changes nothing': [[0, load([{ id: 'x', url: 'http://x.test/a.mp3' }])], [0, load([])], [0, load([a])], [0, load([a, { id: 'y', url: 'file:///etc/passwd' }])], [0, { op: 'nonsense' }]],
};
const URLS = ['https://x.test/a.mp3', 'HTTPS://x.test/a.mp3?t=1', 'https://', 'https:///a', 'https://x.test/a b', 'http://x.test/a.mp3', 'file:///etc/passwd', 'app:a.mp3', 'app:My files/a.mp3', 'app:', 'app:/etc/passwd', 'app:../a.mp3', 'app:a/../../b', 'app:a//b', 'app:a\\b', 'app:a\nb', 'content://x/1', 'javascript:1', ''];

const round = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : Array.isArray(x) ? x.map(round) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, round(v)])) : x);
export const text = JSON.stringify({
  urls: URLS.map((url) => ({ url, ok: playable(url) })),
  stories: Object.entries(STORIES).map(([name, steps]) => {
    const m = new AudioMachine();
    return { name, steps: steps.map(([now, input]) => ({ now, input, does: round(m.apply(input, now)), then: round(m.wire(now)) })) };
  }),
}, null, 1) + '\n';
export const vectorsFile = fileURLToPath(new URL('./vectors.json', import.meta.url));
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--check')) fs.writeFileSync(vectorsFile, text);
  else if (fs.readFileSync(vectorsFile, 'utf8') !== text) { console.error('vectors.json is out of date'); process.exitCode = 1; }
}
