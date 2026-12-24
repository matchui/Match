#!/usr/bin/env node
// Speech to text for feedback voice notes, through a Scribe Live server (the Zoom Scribe
// Live protocol; Appy serves it on the Mac at ws://127.0.0.1:8723, audio never leaves the Mac).
//
//   node match/packages/dev/stt.mjs <audio file…> [--lang en-US] [--json]
//
// Server:  MATCH_STT_URL   (default ws://127.0.0.1:8723/v2/aiservices/scribe/live)
// Token:   MATCH_STT_TOKEN, else the macOS keychain item Appy keeps
//          (service th.co.ms.appy.speech-api, account token).
// Any audio macOS can read (m4a, wav, caf, mp3) is converted with afconvert to
// 16-bit little-endian PCM, 16 kHz, mono, and streamed as ~100 ms binary frames.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_STT_URL = 'ws://127.0.0.1:8723/v2/aiservices/scribe/live';

/** The token from MATCH_STT_TOKEN or the keychain; null when there is none. */
export function sttToken() {
  if (process.env.MATCH_STT_TOKEN) return process.env.MATCH_STT_TOKEN.trim();
  if (process.platform !== 'darwin') return null;
  try {
    return execFileSync('security', ['find-generic-password', '-s', 'th.co.ms.appy.speech-api', '-a', 'token', '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** Raw PCM16 LE 16 kHz mono from any audio file macOS can read. */
export function toPcm16k(file) {
  const tmp = path.join(os.tmpdir(), `match-stt-${process.pid}-${Date.now()}.wav`);
  try {
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', file, tmp], { stdio: 'ignore' });
    const wav = fs.readFileSync(tmp);
    const at = wav.indexOf('data');
    if (at < 0) throw new Error('no data chunk');
    return wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Transcribes one file. Resolves {text, language, segments}; rejects with a reason
 * (no token, server down, a fatal server error) rather than inventing text.
 * @param {string} file @param {{ url?: string, token?: string | null, language?: string, timeoutMs?: number }} [options]
 */
export function transcribe(file, { url = process.env.MATCH_STT_URL || DEFAULT_STT_URL, token = sttToken(), language, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!token) return reject(new Error('no speech API token (set MATCH_STT_TOKEN or turn on Appy › Settings › Voice › Speech API)'));
    let pcm;
    try { pcm = toPcm16k(file); } catch (e) { return reject(new Error(`cannot read audio ${file}: ${e.message}`)); }
    const ws = new WebSocket(url, /** @type {any} Node takes headers here */ ({ protocols: ['live-asr'], headers: { Authorization: `Bearer ${token}` } }));
    const segments = [];
    let lang = null;
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* closed */ }
      if (err) reject(err);
      else resolve({ text: segments.map((s) => s.text).join(' ').trim(), language: lang, segments });
    };
    const timer = setTimeout(() => finish(new Error('speech API timed out')), timeoutMs);
    ws.onerror = () => finish(new Error(`speech API not reachable at ${url}`));
    ws.onclose = () => finish();
    ws.onmessage = async (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'session.created') {
        if (language) ws.send(JSON.stringify({ type: 'session.update', config: { language }, audio: { format: 'pcm16' } }));
        // Faster than real time is fine for a file; a short pause keeps the frames in order and the socket unclogged.
        for (let i = 0; i < pcm.length; i += 3200) {
          ws.send(pcm.subarray(i, i + 3200));
          if ((i / 3200) % 20 === 19) await new Promise((r) => setTimeout(r, 5));
        }
        ws.send(JSON.stringify({ type: 'session.close' }));
      } else if (m.type === 'transcription.completed') {
        lang = m.language || lang;
        const text = (m.outputs?.text_polishing?.text || m.transcript || '').trim();
        if (text) segments.push({ text, startMs: m.audio_start_ms, endMs: m.audio_end_ms });
      } else if (m.type === 'error' && m.error?.fatal) {
        finish(new Error(`speech API: ${m.error.code}: ${m.error.message}`));
      } else if (m.type === 'session.closed') {
        finish();
      }
    };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const li = args.indexOf('--lang');
  const language = li >= 0 ? args[li + 1] : undefined;
  const files = args.filter((a, i) => !a.startsWith('--') && !(li >= 0 && i === li + 1));
  if (!files.length) {
    console.error('usage: stt.mjs <audio file…> [--lang en-US] [--json]');
    process.exit(2);
  }
  let failed = 0;
  for (const f of files) {
    try {
      const r = await transcribe(f, { language });
      if (json) console.log(JSON.stringify({ file: f, ...r }));
      else console.log(files.length > 1 ? `${f}: ${r.text}` : r.text);
    } catch (e) {
      failed++;
      console.error(`${f}: ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
