#!/usr/bin/env node
// Match dev server: live reload for an app's Match screens plus a feedback inbox.
//
// Watches the screen sources, rebuilds the bundles, validates them, and pushes
// each change to DEBUG app builds over SSE (/events) with /manifest and
// /bundle/:id for clients that poll. Devices find it on the LAN or through a
// `<scheme>://dev-live-reload?url=…` deep link. It also receives AppDevFeedback
// reports (POST /feedback/v1/:key) while a device points its feedback server
// here, and shows them at /feedback with a Markdown hand-off for an agent.
//
// Apps call startDevServer({...}) from a small script of their own (paths,
// build command, validation); the app side is MatchDevLiveReload +
// MatchPatchStore (packages/ios/MatchUI, packages/android/.../match).

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { transcribe } from './stt.mjs';

// Local builds refresh the OTA stamp on every bundle. Using it to decide what
// to reload resets every open screen's session on an edit to just one screen.
export function liveRevision(source) {
  const code = source.replace(/^\/\*match-built:\d+\*\/\r?\n/, '');
  return crypto.createHash('sha256').update(code).digest('hex').slice(0, 16);
}

/** The app's ids in its studio.json. */
function idsOf(root) {
  const file = path.join(root, 'studio.json');
  if (!fs.existsSync(file)) return [];
  const app = JSON.parse(fs.readFileSync(file, 'utf8'));
  return [...new Set([app.ios?.bundleId, app.android?.applicationId].filter(Boolean))];
}

/**
 * @param {{
 *   root: string,                 // the app repo; relative paths resolve here
 *   bundlesDir: string,           // where the build writes <id>.js
 *   buildCmd: string[],           // e.g. ['node', 'match/packages/jsx/build.mjs']
 *   watch: string[],              // directories whose .ts/.tsx changes rebuild
 *   validate?: () => {rule: string, where: string, message: string}[],  // non-empty = not pushed
 *   feedbackDir?: string,         // default <root>/.match-dev/feedback
 *   port?: number,                // default 4590
 *   canvasPort?: number,          // Match Canvas, linked from feedback; default 4580
 *   apps?: string[],              // the ids (bundle id, application id) of the apps this server is for; default: studio.json's.
 *                                 // Any other app is refused, for live reload and for feedback. Without ids every app is taken
 *   scheme?: string | string[],   // the app's URL scheme (one for each platform when they differ), to print its deep links
 *   title?: string,               // the feedback board's title
 *   transcribe?: boolean,         // voice notes to text via stt.mjs (default true)
 * }} opts
 */
export function startDevServer(opts) {
  const root = path.resolve(opts.root);
  const BUNDLES_DIR = path.resolve(root, opts.bundlesDir);
  const FEEDBACK_DIR = path.resolve(root, opts.feedbackDir || '.match-dev/feedback');
  const { buildCmd, watch = [], validate, title = 'Match' } = opts;
  const port = opts.port ?? 4590;
  const canvasPort = opts.canvasPort ?? 4580;

  const apps = opts.apps?.length ? opts.apps : idsOf(root);
  /** Projects share a Mac and often a port: an app that reaches another project's server must not run its screens or fill its inbox. */
  const isOurs = (app) => apps.length === 0 || apps.includes(app);
  const refusedOnce = new Set();
  function refuse(res, app, what) {
    const error = `This dev server is for ${title} (${apps.join(', ')}), not ${app || 'an app that does not say its id'}.`;
    if (what === 'feedback' || !refusedOnce.has(app)) console.warn(`[match-dev-server] refused ${what}: ${error} If it is the same project, add its id to "apps".`);
    refusedOnce.add(app);
    res.writeHead(421, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ error }));
  }

  fs.mkdirSync(FEEDBACK_DIR, { recursive: true });

  function readRequestBody(req, maxBytes = 25 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { reject(new Error('payload too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  function buildAgentMarkdown(item, shotAbsPath) {
    const mc = item.matchContext || {};
      let screenStr = '';
      if (item.device?.screen && typeof item.device.screen === 'object') {
        const s = item.device.screen;
        screenStr = `${s.width}x${s.height} @${s.scale}x`;
      }
      const lines = [
      `## UI Feedback: ${mc.screenId || 'unknown'}${mc.part ? ` (part: ${mc.part})` : ''}`,
      '',
      `- **Note:** ${item.text || '(no text note)'}`,
      mc.sourceFile ? `- **Source:** \`${mc.sourceFile}\`` : null,
      mc.screenId ? `- **Match Canvas:** http://localhost:${canvasPort}/?screen=${encodeURIComponent(mc.screenId)}` : null,
      shotAbsPath ? `- **Marked Screenshot:** \`${shotAbsPath}\`` : null,
      item.voicePath ? `- **Voice Note:** \`${item.voicePath}\` (${item.voiceSeconds || '?'}s)` : null,
      item.voiceTranscript ? `- **Voice Transcript:** ${item.voiceTranscript}` : null,
      item.voiceTranscriptError ? `- **Voice Transcript:** not available (${item.voiceTranscriptError})` : null,
      item.replayPath ? `- **Replay:** \`${item.replayPath}\` (${item.replayMasked ? 'every value masked' : 'with real values the person chose to send: do not copy them anywhere'}). Run it: \`node match/bin/match.mjs replay ${item.replayPath}\`` : null,
      item.device?.model ? `- **Device:** ${item.device.model} (${item.device.os || ''}${screenStr ? ` · ${screenStr}` : ''})` : null,
      mc.liveReloadRev ? `- **Live Reload Rev:** r${mc.liveReloadRev}` : null,
      '',
      mc.factsJSON ? `### Live Facts\n\`\`\`json\n${mc.factsJSON}\n\`\`\`` : null,
    ].filter((x) => x !== null);
    return lines.join('\n') + '\n';
  }

  function listFeedbackItems() {
    if (!fs.existsSync(FEEDBACK_DIR)) return [];
    const items = [];
    for (const dir of fs.readdirSync(FEEDBACK_DIR)) {
      const rp = path.join(FEEDBACK_DIR, dir, 'report.json');
      if (!fs.existsSync(rp)) continue;
      try { items.push(JSON.parse(fs.readFileSync(rp, 'utf8'))); } catch { /* skip */ }
    }
    return items.sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  function feedbackBoardHtml() {
    return `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title} · Match Dev Feedback</title>
  <style>
    :root { color-scheme: dark; --bg:#0d100e; --card:#161b18; --line:#27302a; --ink:#f2f5f3; --dim:#8d9a92; --green:#34c77b; }
    body { margin:0; font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif; background:var(--bg); color:var(--ink); }
    header { position:sticky; top:0; z-index:10; display:flex; align-items:center; justify-content:space-between; padding:14px 20px; background:rgba(13,16,14,.88); backdrop-filter:blur(12px); border-bottom:1px solid var(--line); }
    header h1 { margin:0; font-size:15px; }
    .pill { font-size:12px; padding:4px 10px; border-radius:999px; background:#1c2b22; color:var(--green); font-weight:600; }
    main { max-width:980px; margin:20px auto; padding:0 16px 40px; display:grid; gap:16px; }
    .card { display:grid; grid-template-columns:220px 1fr; gap:16px; background:var(--card); border:1px solid var(--line); border-radius:16px; padding:14px; }
    .card.resolved { opacity:.55; }
    .shot { width:100%; border-radius:12px; border:1px solid var(--line); cursor:pointer; }
    .meta { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:8px; }
    .tag { font:600 11px/1 ui-monospace,monospace; padding:4px 8px; border-radius:6px; background:#222a25; color:#c8d4cc; }
    .note { font-size:15px; font-weight:600; margin:6px 0 10px; white-space:pre-wrap; }
    pre { margin:8px 0; padding:10px; background:#0f1311; border:1px solid var(--line); border-radius:10px; overflow:auto; max-height:140px; font-size:11px; color:#b8c7be; }
    .actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
    button, a.btn { font:600 12px/1 -apple-system,sans-serif; padding:8px 12px; border-radius:9px; border:1px solid var(--line); background:#202823; color:var(--ink); text-decoration:none; cursor:pointer; }
    button.primary { background:var(--green); color:#09140e; border-color:transparent; }
    .empty { text-align:center; padding:60px 20px; color:var(--dim); border:1px dashed var(--line); border-radius:16px; }
  </style></head><body>
  <header>
    <h1>Match Dev Feedback · Agentation Inbox</h1>
    <span class="pill" id="status">Connecting…</span>
  </header>
  <main id="list"></main>
  <script>
  const canvasBase = 'http://localhost:${canvasPort}';
  async function load() {
    const items = await (await fetch('/feedback/api/list')).json();
    const el = document.getElementById('list');
    if (!items.length) {
      el.innerHTML = '<div class="empty">Shake your iPhone (with Dev Live Reload ON) to send annotated screenshots & live Match JSX context straight here.</div>';
      return;
    }
    el.innerHTML = items.map((it) => {
      const mc = it.matchContext || {};
      const canvasUrl = mc.screenId ? canvasBase + '/?screen=' + encodeURIComponent(mc.screenId) : canvasBase;
      return '<div class="card ' + (it.resolved ? 'resolved' : '') + '">'
        + (it.hasScreenshot ? '<a href="/feedback/img/' + it.id + '" target="_blank"><img class="shot" src="/feedback/img/' + it.id + '"></a>' : '<div class="empty">No shot</div>')
        + '<div>'
        + '<div class="meta">'
        + (mc.screenId ? '<span class="tag">' + mc.screenId + (mc.part ? ':' + mc.part : '') + '</span>' : '')
        + (mc.sourceFile ? '<span class="tag">' + mc.sourceFile + '</span>' : '')
        + '<span class="tag">' + new Date(it.at).toLocaleTimeString() + '</span>'
        + '</div>'
        + '<div class="note">' + (it.text || '(no note)').replace(/</g,'&lt;') + '</div>'
        + (mc.factsJSON ? '<pre>' + mc.factsJSON.replace(/</g,'&lt;') + '</pre>' : '')
        + '<div class="actions">'
        + '<button class="primary" onclick="copyMd(\\'' + it.id + '\\')">Copy for Agent (Markdown)</button>'
        + '<a class="btn" href="' + canvasUrl + '" target="_blank">Open in Match Canvas ↗</a>'
        + '<button onclick="toggleResolve(\\'' + it.id + '\\')">' + (it.resolved ? 'Reopen' : 'Mark Resolved') + '</button>'
        + '</div></div></div>';
    }).join('');
  }
  async function copyMd(id) {
    const md = await (await fetch('/feedback/md/' + id)).text();
    await navigator.clipboard.writeText(md);
  }
  async function toggleResolve(id) {
    await fetch('/feedback/api/' + id + '/resolve', { method: 'POST' });
    load();
  }
  const es = new EventSource('/events');
  es.onopen = () => { document.getElementById('status').textContent = 'Live'; };
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'feedback' || ev.type === 'hello') load();
  };
  load();
  </script></body></html>`;
  }

  function getLanIP() {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) return net.address;
      }
    }
    return '127.0.0.1';
  }

  let rev = 1;
  let shas = {};
  let lastError = null;
  const clients = new Set();

  function scanBundles() {
    const next = {};
    if (!fs.existsSync(BUNDLES_DIR)) return next;
    for (const f of fs.readdirSync(BUNDLES_DIR)) {
      if (!f.endsWith('.js')) continue;
      const id = f.slice(0, -3);
      next[id] = liveRevision(fs.readFileSync(path.join(BUNDLES_DIR, f), 'utf8'));
    }
    return next;
  }

  function broadcast(payload) {
    const msg = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      try {
        res.write(msg);
      } catch {
        clients.delete(res);
      }
    }
  }

  let building = false;
  let pending = false;

  function rebuild(reason) {
    if (building) {
      pending = true;
      return;
    }
    building = true;
    const t0 = Date.now();
    const r = spawnSync(buildCmd[0], buildCmd.slice(1), { cwd: root, encoding: 'utf8' });
    const ms = Date.now() - t0;

    if (r.status !== 0) {
      lastError = (r.stderr || r.stdout || 'build failed').trim();
      console.error(`[live-reload] BUILD FAILED (${ms}ms) [${reason}]:\n${lastError}`);
      broadcast({ type: 'error', error: lastError });
    } else {
      const violations = validate ? validate() : [];
      if (violations.length > 0) {
        lastError = violations.map((v) => `[${v.rule}] ${v.where}: ${v.message}`).join('\n');
        console.error(`[live-reload] WIRE VALIDATION FAILED (${violations.length}) — not pushing:\n${lastError}`);
        broadcast({ type: 'error', error: lastError });
      } else {
        lastError = null;
        const next = scanBundles();
        const changed = Object.keys(next).filter((id) => next[id] !== shas[id]);
        shas = next;
        if (changed.length > 0) {
          rev++;
          console.log(`[live-reload] rev ${rev} (${ms}ms) pushed [${changed.join(', ')}] -> ${clients.size} client(s)`);
          broadcast({ type: 'update', rev, changed, screens: shas });
        } else {
          console.log(`[live-reload] rebuilt (${ms}ms), no bundle byte changes`);
        }
      }
    }

    building = false;
    if (pending) {
      pending = false;
      rebuild('queued change');
    }
  }

  function debounce(ms, fn) {
    let timer = null;
    return (...a) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...a), ms);
    };
  }

  function watchDir(relDir, filter) {
    const abs = path.resolve(root, relDir);
    if (!fs.existsSync(abs)) return;
    const trigger = debounce(80, (file) => rebuild(`${relDir}/${file}`));
    fs.watch(abs, { recursive: true }, (_, file) => {
      if (!file) return;
      const s = String(file);
      if (filter(s)) trigger(s);
    });
  }

  // Initial build + scan
  shas = scanBundles();
  rebuild('startup');

  for (const dir of watch) watchDir(dir, (f) => /\.(tsx|ts)$/.test(f));

  const lanIP = getLanIP();
  const lanUrl = `http://${lanIP}:${port}`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`);

    // A debug build names itself on every live reload request; browsers and older builds do not, and are let in.
    const asking = req.headers['x-match-app'];
    if (asking && !isOurs(asking)) { refuse(res, asking, 'live reload'); return; }

    // --- AppDevFeedback local dev receiver (Agentation-style inbox) ---
    if (req.method === 'POST' && /^\/feedback\/v1\/[^/]+$/.test(url.pathname)) {
      try {
        const raw = await readRequestBody(req);
        const body = JSON.parse(raw);
        if (!isOurs(body.device?.bundleId)) { refuse(res, body.device?.bundleId, 'feedback'); return; }
        const id = `fb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const itemDir = path.join(FEEDBACK_DIR, id);
        fs.mkdirSync(itemDir, { recursive: true });
        let shotAbsPath = null;
        if (typeof body.screenshot === 'string' && body.screenshot.length > 0) {
          shotAbsPath = path.join(itemDir, 'screenshot.jpg');
          fs.writeFileSync(shotAbsPath, Buffer.from(body.screenshot, 'base64'));
        }
        let voiceAbsPath = null;
        if (typeof body.voice === 'string' && body.voice.length > 0) {
          voiceAbsPath = path.join(itemDir, 'voice.m4a');
          fs.writeFileSync(voiceAbsPath, Buffer.from(body.voice, 'base64'));
        }
        let replayPath = null, replayMasked = true;
        if (typeof body.matchReplay === 'string' && body.matchReplay.length > 0) {
          try { // a broken replay is no reason to lose the report
            replayMasked = JSON.parse(body.matchReplay)?.masked !== false;
            replayPath = path.join(itemDir, 'replay.json');
            fs.writeFileSync(replayPath, body.matchReplay);
          } catch (e) { replayPath = null; console.warn(`[feedback] ${id}: the replay cannot be read (${e.message})`); }
        }
        const item = {
          id,
          at: body.at || Date.now(),
          text: body.text || '',
          marked: Boolean(body.marked),
          hasScreenshot: Boolean(shotAbsPath),
          hasVoice: Boolean(voiceAbsPath),
          voicePath: voiceAbsPath,
          voiceSeconds: body.voiceSeconds ?? null,
          device: body.device || {},
          matchContext: body.matchContext || null,
          replayPath,
          replayMasked,
          resolved: false,
        };
        const md = buildAgentMarkdown(item, shotAbsPath);
        fs.writeFileSync(path.join(itemDir, 'report.json'), JSON.stringify(item, null, 2));
        fs.writeFileSync(path.join(itemDir, 'annotation.md'), md);
        const mc = item.matchContext || {};
        console.log(`\n[feedback] NEW ${id} (${mc.screenId || 'native'}${mc.part ? ':' + mc.part : ''}): ${item.text || (voiceAbsPath ? '(voice note)' : '(marked screenshot)')}`);
        console.log(`           markdown: ${path.join(itemDir, 'annotation.md')}`);
        if (shotAbsPath) console.log(`           shot:     ${shotAbsPath}`);
        if (replayPath) console.log(`           replay:   ${replayPath}`);
        if (voiceAbsPath) console.log(`           voice:    ${voiceAbsPath} (${item.voiceSeconds || '?'}s)`);
        broadcast({ type: 'feedback', item });
        if (voiceAbsPath && opts.transcribe !== false) {
          // Speech to text on this Mac (stt.mjs); the report is rewritten with the transcript, or with why there is none.
          transcribe(voiceAbsPath).then(
            (r) => { item.voiceTranscript = r.text || '(no speech heard)'; },
            (e) => { item.voiceTranscriptError = e.message; },
          ).then(() => {
            fs.writeFileSync(path.join(itemDir, 'report.json'), JSON.stringify(item, null, 2));
            fs.writeFileSync(path.join(itemDir, 'annotation.md'), buildAgentMarkdown(item, shotAbsPath));
            console.log(item.voiceTranscript
              ? `[feedback] TRANSCRIPT ${id}: ${item.voiceTranscript}`
              : `[feedback] TRANSCRIPT ${id} unavailable: ${item.voiceTranscriptError}`);
            broadcast({ type: 'feedback', item });
          });
        }
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ id }));
      } catch (e) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }

    if (req.method === 'GET' && /^\/feedback\/v1\/[^/]+\/(replies|threads)$/.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(url.pathname.endsWith('/replies') ? '{"replies":[]}' : '{"threads":[]}');
      return;
    }

    if (url.pathname === '/feedback') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(feedbackBoardHtml());
      return;
    }

    if (url.pathname === '/api/runtime-error' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        console.log(`\n[runtime-error] ${body.bundle || 'unknown'}: ${body.message || ''}`);
      } catch {
        console.log(`\n[runtime-error] ${Buffer.concat(chunks).toString('utf8')}`);
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    if (url.pathname === '/feedback/api/list') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(listFeedbackItems()));
      return;
    }

    if (req.method === 'POST' && /^\/feedback\/api\/([a-zA-Z0-9_-]+)\/resolve$/.test(url.pathname)) {
      const id = url.pathname.split('/')[3];
      const rp = path.join(FEEDBACK_DIR, id, 'report.json');
      if (fs.existsSync(rp)) {
        const item = JSON.parse(fs.readFileSync(rp, 'utf8'));
        item.resolved = !item.resolved;
        fs.writeFileSync(rp, JSON.stringify(item, null, 2));
        broadcast({ type: 'feedback', item });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(item));
        return;
      }
      res.writeHead(404); res.end('not found'); return;
    }

    if (url.pathname.startsWith('/feedback/img/')) {
      const id = url.pathname.slice('/feedback/img/'.length).replace(/[^a-zA-Z0-9_-]/g, '');
      const p = path.join(FEEDBACK_DIR, id, 'screenshot.jpg');
      if (!fs.existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(p));
      return;
    }

    if (url.pathname.startsWith('/feedback/voice/')) {
      const id = url.pathname.slice('/feedback/voice/'.length).replace(/[^a-zA-Z0-9_-]/g, '');
      const p = path.join(FEEDBACK_DIR, id, 'voice.m4a');
      if (!fs.existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': 'audio/mp4', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(p));
      return;
    }

    if (url.pathname.startsWith('/feedback/md/')) {
      const id = url.pathname.slice('/feedback/md/'.length).replace(/[^a-zA-Z0-9_-]/g, '');
      const p = path.join(FEEDBACK_DIR, id, 'annotation.md');
      if (!fs.existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(p));
      return;
    }

    if (url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'access-control-allow-origin': '*',
      });
      clients.add(res);
      res.write(`data: ${JSON.stringify({ type: 'hello', rev, screens: shas, error: lastError })}\n\n`);
      const ping = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { clearInterval(ping); clients.delete(res); }
      }, 15000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (url.pathname === '/version') {
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
      });
      res.end(String(rev));
      return;
    }

    if (url.pathname === '/manifest') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
      });
      res.end(JSON.stringify({ rev, screens: shas, error: lastError }));
      return;
    }

    if (url.pathname.startsWith('/bundle/') || /^\/[a-zA-Z0-9_-]+\.js$/.test(url.pathname)) {
      const rawId = decodeURIComponent(
        url.pathname.startsWith('/bundle/') ? url.pathname.slice('/bundle/'.length) : url.pathname.slice(1),
      ).replace(/\.js$/, '');
      if (!/^[a-zA-Z0-9_-]+$/.test(rawId)) {
        res.writeHead(400);
        res.end('invalid bundle id');
        return;
      }
      const file = path.join(BUNDLES_DIR, `${rawId}.js`);
      if (!fs.existsSync(file)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'x-match-sha': shas[rawId] || '',
        'access-control-allow-origin': '*',
      });
      res.end(fs.readFileSync(file));
      return;
    }

    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, title, apps, rev, clients: clients.size, lanUrl, screens: Object.keys(shas).length }));
  });

  server.on('error', async (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    const other = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
    console.error(`[match-dev-server] port ${port} is taken${other?.title ? ` by the dev server of ${other.title}` : ''}. Give this project a port of its own (match live --port ${port + 1}) and open the link it prints on the phone.`);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`\n[match-dev-server] listening on 0.0.0.0:${port} (${Object.keys(shas).length} bundles)`);
    console.log(apps.length ? `  For the app:                ${apps.join(', ')} (others are refused)`
      : '  WARNING: any app may load these screens and send feedback here: name yours in "apps" (its bundle id and application id)');
    console.log(`  LAN URL (iPhone / Android): ${lanUrl}`);
    console.log(`  Feedback Board (Agentation): ${lanUrl}/feedback`);
    console.log(`  Match Canvas link target:   http://localhost:${canvasPort}`);
    for (const scheme of [opts.scheme ?? []].flat()) {
      console.log(`  Deep link:     ${scheme}://dev-live-reload?url=${encodeURIComponent(lanUrl)}`);
      console.log(`  Disable link:  ${scheme}://dev-live-reload?off=1`);
    }
    console.log('');
  });
  return server;
}
