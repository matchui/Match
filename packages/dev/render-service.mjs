#!/usr/bin/env node
// High-efficiency simulator-free Match Render Service (macOS; Android alone on Linux too).
// Exposes Match's resident Mac Catalyst daemon (MatchUIKit, the engine apps ship; zero iOS Simulator)
// and resident SF Symbol rasterizer (~2ms/icon) over HTTP so Linux/cloud agents
// and CI pipelines get real native iOS renders and real SF Symbols without a local Mac.
//
// Usage:
//   node match/bin/match.mjs render-service [--port 4599] [--host 127.0.0.1] [--token <secret>]
//   Listening beyond this machine needs a token.
//
// Endpoints:
//   GET  /health                          Service capabilities & uptime
//   GET  /__sf/<name>.png?pt=18&weight=…  Real SF Symbol PNG (cached)
//   POST /render/ios                      Render wire JSON or bundle+cases -> native iOS PNGs + UX audit
//                                         (cases as in Tests/match-fixtures; also width, height, dark, big, locale,
//                                         strings: {catalog key: words}). Bundles run in QuickJS, in their own process.
//   POST /render/android                  The same, drawn by Match's Android Views engine in layoutlib (Java 17; the first one
//                                         fetches about 250 MB and compiles, under a minute). Works on Linux too.
//   POST /audit                           Run generic Match UX & exitability audit (wire or bundle+cases)

import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { isMain } from '../config/index.mjs';
import { ensureEvaluator, evalBundle } from './bundle-eval.mjs';
import { renderIOS, ensureCatalyst } from './ios-catalyst/runner.mjs';
import { renderAndroid } from './android-views/runner.mjs';
import { renderAndroidApksim } from './android-apksim/runner.mjs';
import { handleSFSymbolRequest, isSFSymbolPath } from './sf-symbols/sf-symbols.mjs';
import { auditScreenUX } from './ux-audit.mjs';

const startedAt = Date.now();
const MAX_ITEMS = 100;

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

const sameToken = (given, token) => {
  const a = Buffer.from(given), b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const bounded = (value, fallback, min, max, name) => {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n) || n < min || n > max) throw Object.assign(new Error(`${name} is ${min} to ${max}`), { status: 400 });
  return n;
};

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
  host = process.env.MATCH_RENDER_HOST || '127.0.0.1',
  token = process.env.MATCH_RENDER_TOKEN || '',
  warmup = true,
} = {}) {
  const isMac = process.platform === 'darwin';
  if (!token && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error(`render-service on ${host} needs a token: --token <secret> or MATCH_RENDER_TOKEN`);
  }
  if (warmup) ensureEvaluator().catch((err) => console.warn('[render-service] bundles cannot run here:', err.message));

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
      // an <img> cannot send a header: the symbols alone take the token in the address
      const qTok = isSFSymbolPath(url.pathname) ? url.searchParams.get('token') || '' : '';
      if (!sameToken(auth, `Bearer ${token}`) && !sameToken(qTok, token)) {
        json(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
    }

    if (isSFSymbolPath(url.pathname)) {
      if (await handleSFSymbolRequest(req, res, url)) return;
    }

    if (req.method === 'POST' && (url.pathname === '/render/ios' || url.pathname === '/render/android' || url.pathname === '/audit')) {
      const t0 = Date.now();
      try {
        const body = await readJsonBody(req);
        const width = bounded(body.width, 390, 160, 1400, 'width');
        const height = bounded(body.height, 844, 120, 4000, 'height');
        const dark = body.dark === true;
        const big = body.big === true;
        const locale = typeof body.locale === 'string' ? body.locale : 'en';

        let items = [];
        if (Array.isArray(body.items) && body.items.length) {
          items = body.items;
        } else if (body.screen) {
          items = [{ name: body.name || 'screen', screen: body.screen }];
        } else if (typeof body.bundleJs === 'string') {
          const cases = Array.isArray(body.cases) && body.cases.length ? body.cases : [{ name: 'default', facts: body.facts || {} }];
          if (cases.length > MAX_ITEMS) throw Object.assign(new Error(`at most ${MAX_ITEMS} cases`), { status: 400 });
          try {
            items = await evalBundle(body.bundleJs, cases, { width, height, dark, big, locale });
          } catch (err) {
            json(res, 422, { ok: false, error: String(err.message || err) });
            return;
          }
        } else {
          json(res, 400, { ok: false, error: 'Provide `items`, `screen`, or `bundleJs` + `cases`' });
          return;
        }

        if (items.length > MAX_ITEMS) throw Object.assign(new Error(`at most ${MAX_ITEMS} items`), { status: 400 });

        const audited = items.map((it) => {
          const ux = auditScreenUX(it.screen);
          return { name: it.name, uxErrors: ux.errors, uxWarnings: ux.warnings };
        });

        if (url.pathname === '/audit') {
          const errorCount = audited.reduce((n, a) => n + a.uxErrors.length, 0);
          json(res, 200, { ok: errorCount === 0, ms: Date.now() - t0, items: audited });
          return;
        }

        const android = url.pathname === '/render/android';
        if (!isMac && !android) {
          json(res, 501, { ok: false, error: 'Native iOS Catalyst rendering requires macOS host' });
          return;
        }

        const androidRender = process.env.MATCH_ANDROID_ENGINE === 'apksim' ? renderAndroidApksim : renderAndroid;
        const rendered = await (android ? androidRender : renderIOS)(items.map(({ name, screen }) => ({ name: String(name ?? 'screen'), screen })), {
          width,
          dark,
          big,
          locale,
          ...(body.rtl === true ? { rtl: true } : {}),
          ...(body.theme && typeof body.theme === 'object' ? { theme: body.theme } : {}),
          ...(body.strings && typeof body.strings === 'object' ? { strings: body.strings } : {}),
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
          issues: rendered.issues?.[idx] ?? [],
        }));

        json(res, 200, {
          ok: true,
          ms: Date.now() - t0,
          builtDaemon: rendered.built,
          items: outItems,
        });
      } catch (err) {
        json(res, err.status || 500, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    json(res, 404, { ok: false, error: 'Not found' });
  });

  server.listen(port, host, () => {
    console.log(`[match-render-service] listening on http://${host}:${port}`);
    console.log(`  POST /render/ios   — native Mac Catalyst iOS renders (zero Simulator)`);
    console.log(`  POST /render/android — native Android renders (Views engine in layoutlib)`);
    console.log(`  GET  /__sf/<n>.png — real SF Symbol PNGs`);
    console.log(`  POST /audit        — generic Match UX & exitability audit`);
    console.log(`  GET  /health       — capabilities & uptime`);
  });

  return server;
}

if (isMain(import.meta.url)) {
  startRenderService({
    port: Number(argVal('--port', process.env.MATCH_RENDER_PORT || '4599')),
    host: argVal('--host', process.env.MATCH_RENDER_HOST || '127.0.0.1'),
    token: argVal('--token', process.env.MATCH_RENDER_TOKEN || ''),
  });
}
