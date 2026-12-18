#!/usr/bin/env node
// High-efficiency simulator-free Match Render Service (macOS).
// Exposes Match's resident Mac Catalyst daemon (~50ms/screen, zero iOS Simulator)
// and resident SF Symbol rasterizer (~2ms/icon) over HTTP so Linux/cloud agents
// and CI pipelines get real native iOS renders and real SF Symbols without a local Mac.
//
// Usage:
//   node match/bin/match.mjs render-service [--port 4599] [--host 0.0.0.0] [--token <secret>]
//
// Endpoints:
//   GET  /health                          Service capabilities & uptime
//   GET  /__sf/<name>.png?pt=18&weight=…  Real SF Symbol PNG (cached)
//   POST /render/ios                      Render wire JSON or bundle+cases -> native iOS PNGs + UX audit
//   POST /audit                           Run generic Match UX & exitability audit (wire or bundle+cases)

import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSwiftUI, ensureCatalyst } from './ios-catalyst/runner.mjs';
import { handleSFSymbolRequest, isSFSymbolPath } from './sf-symbols/sf-symbols.mjs';
import { auditScreenUX } from './ux-audit.mjs';

const startedAt = Date.now();

function argVal(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(new Error('Invalid JSON body: ' + e.message));
      }
    });
    req.on('error', reject);
  });
}

function evalBundleCases(bundleJs, cases, envBase) {
  const ctx = vm.createContext({ globalThis: {}, console });
  ctx.globalThis = ctx;
  vm.runInContext(bundleJs, ctx);
  const bundle = ctx.__MATCH_BUNDLE__ || ctx.__matchBundle;
  if (!bundle || typeof bundle.createSession !== 'function') {
    throw new Error('Bundle did not export __MATCH_BUNDLE__.createSession');
  }
  return cases.map((c, idx) => {
    const name = String(c.name || `case_${idx}`);
    const env = {
      w: envBase.width ?? 390,
      h: envBase.height ?? 844,
      scheme: envBase.dark ? 'dark' : 'light',
      locale: c.locale || envBase.locale || 'en',
      dynamicType: c.big ? 'accessibility2' : 'large',
      sizeClass: 'compact',
    };
    const s = bundle.createSession(JSON.stringify({ env }));
    s.update(JSON.stringify(c.facts || {}));
    if (Array.isArray(c.taps)) {
      for (const tap of c.taps) {
        if (typeof tap === 'string') s.tap(tap, '');
        else if (tap && tap.action) s.tap(tap.action, tap.arg || '');
      }
    }
    const screen = JSON.parse(s.screenJson());
    return { name, screen };
  });
}

function json(res, status, obj) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization',
  });
  res.end(JSON.stringify(obj));
}

export function startRenderService({
  port = Number(process.env.MATCH_RENDER_PORT || 4599),
  host = process.env.MATCH_RENDER_HOST || '0.0.0.0',
  token = process.env.MATCH_RENDER_TOKEN || '',
  warmup = true,
} = {}) {
  const isMac = process.platform === 'darwin';

  if (isMac && warmup) {
    ensureCatalyst().then(
      (info) => console.log(`[render-service] Mac Catalyst daemon ready (${info.built ? `built in ${info.ms}ms` : 'cached'})`),
      (err) => console.warn('[render-service] Mac Catalyst warmup warning:', err.message),
    );
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type, authorization',
      });
      res.end();
      return;
    }

    if (url.pathname === '/health') {
      json(res, 200, {
        ok: true,
        platform: process.platform,
        iosCatalyst: isMac,
        sfSymbols: isMac,
        uptimeMs: Date.now() - startedAt,
      });
      return;
    }

    if (token) {
      const auth = req.headers.authorization || '';
      const qTok = url.searchParams.get('token') || '';
      if (auth !== `Bearer ${token}` && qTok !== token) {
        json(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
    }

    if (isSFSymbolPath(url.pathname)) {
      if (await handleSFSymbolRequest(req, res, url)) return;
    }

    if (req.method === 'POST' && (url.pathname === '/render/ios' || url.pathname === '/audit')) {
      const t0 = Date.now();
      try {
        const body = await readJsonBody(req);
        const width = Number(body.width || 390);
        const height = Number(body.height || 844);
        const dark = body.dark === true;

        let items = [];
        if (Array.isArray(body.items) && body.items.length) {
          items = body.items;
        } else if (body.screen) {
          items = [{ name: body.name || 'screen', screen: body.screen }];
        } else if (typeof body.bundleJs === 'string') {
          const cases = Array.isArray(body.cases) && body.cases.length ? body.cases : [{ name: 'default', facts: body.facts || {} }];
          items = evalBundleCases(body.bundleJs, cases, { width, height, dark, locale: body.locale });
        } else {
          json(res, 400, { ok: false, error: 'Provide `items`, `screen`, or `bundleJs` + `cases`' });
          return;
        }

        const audited = items.map((it) => {
          const ux = auditScreenUX(it.screen);
          return { name: it.name, uxErrors: ux.errors, uxWarnings: ux.warnings };
        });

        if (url.pathname === '/audit') {
          const errorCount = audited.reduce((n, a) => n + a.uxErrors.length, 0);
          json(res, 200, { ok: errorCount === 0, ms: Date.now() - t0, items: audited });
          return;
        }

        if (!isMac) {
          json(res, 501, { ok: false, error: 'Native iOS Catalyst rendering requires macOS host' });
          return;
        }

        const rendered = await renderSwiftUI(items, {
          width,
          dark,
          minHeight: body.minHeight || height,
        });

        if (url.searchParams.get('format') === 'png' && rendered.paths.length === 1) {
          const png = fs.readFileSync(rendered.paths[0]);
          res.writeHead(200, {
            'content-type': 'image/png',
            'x-render-ms': String(Date.now() - t0),
            'access-control-allow-origin': '*',
          });
          res.end(png);
          return;
        }

        const outItems = items.map((it, idx) => ({
          name: it.name,
          pngBase64: fs.readFileSync(rendered.paths[idx]).toString('base64'),
          uxErrors: audited[idx].uxErrors,
          uxWarnings: audited[idx].uxWarnings,
        }));

        json(res, 200, {
          ok: true,
          ms: Date.now() - t0,
          builtDaemon: rendered.built,
          items: outItems,
        });
      } catch (err) {
        json(res, 500, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    json(res, 404, { ok: false, error: 'Not found' });
  });

  server.listen(port, host, () => {
    console.log(`[match-render-service] listening on http://${host}:${port}`);
    console.log(`  POST /render/ios   — native Mac Catalyst iOS renders (zero Simulator)`);
    console.log(`  GET  /__sf/<n>.png — real SF Symbol PNGs`);
    console.log(`  POST /audit        — generic Match UX & exitability audit`);
    console.log(`  GET  /health       — capabilities & uptime`);
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  startRenderService({
    port: Number(argVal('--port', process.env.MATCH_RENDER_PORT || '4599')),
    host: argVal('--host', process.env.MATCH_RENDER_HOST || '0.0.0.0'),
    token: argVal('--token', process.env.MATCH_RENDER_TOKEN || ''),
  });
}
