#!/usr/bin/env node
// Generic Match live-reload HTTP server for physical iOS/Android devices.
// Watches a source directory, invokes a rebuild command on save, and serves
// /version + /<name>.js over 0.0.0.0:<port>.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

export function startLiveReload({ name, watchDir, bundlePath, buildCmd, cwd, port = 4195 }) {
  let currentJs = '';
  let currentVersion = '';

  function loadBundle() {
    if (!fs.existsSync(bundlePath)) return;
    const js = fs.readFileSync(bundlePath, 'utf8');
    currentJs = js;
    currentVersion = crypto.createHash('sha256').update(js).digest('hex').slice(0, 12);
  }

  function rebuild(reason = 'change') {
    const t0 = Date.now();
    const r = spawnSync(buildCmd[0], buildCmd.slice(1), { cwd, encoding: 'utf8' });
    if (r.status !== 0) {
      console.error(`[live-reload] build failed (${reason}):\n${r.stderr || r.stdout}`);
      return;
    }
    loadBundle();
    console.log(`[live-reload] rebuilt ${name}.js (${currentVersion}) in ${Date.now() - t0}ms`);
  }

  rebuild('startup');

  let debounce = null;
  fs.watch(watchDir, { recursive: true }, (_ev, filename) => {
    if (!filename) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => rebuild(String(filename)), 80);
  });

  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    if (url === '/version') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(currentVersion);
      return;
    }
    if (url === `/${name}.js` || url === '/bundle.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(currentJs);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  function lanIp() {
    for (const ifaces of Object.values(os.networkInterfaces())) {
      for (const i of ifaces || []) {
        if (i.family === 'IPv4' && !i.internal) return i.address;
      }
    }
    return '127.0.0.1';
  }

  server.listen(port, '0.0.0.0', () => {
    console.log(`[live-reload] watching ${watchDir} -> http://${lanIp()}:${port}/${name}.js (version ${currentVersion})`);
  });
  return server;
}
