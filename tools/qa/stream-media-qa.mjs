#!/usr/bin/env node
// Targeted QA for full-width stream media on the homepage feed (Patchwork Cove).
// Builds the Hugo site in a temp copy, serves it locally, drives headless Chrome
// (SwiftShader WebGL2; no --disable-gpu). No npm dependencies.
// Usage: node tools/qa/stream-media-qa.mjs [--out <dir>] [--chrome <path>] [--hugo <bin>]

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const DEFAULT_OUT = join(tmpdir(), 'stream-media-qa');
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
const OUT = resolve(arg('out', DEFAULT_OUT));
const CHROME = arg('chrome', DEFAULT_CHROME);
const TIMEOUT_MS = Number(arg('timeout-ms', 240000));
const START_MS = Date.now();
mkdirSync(OUT, { recursive: true });

let chrome = null, siteServer = null, profile = null, ws = null, finished = false, siteTmp = null;
function cleanup() {
  if (finished) return;
  finished = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { siteServer && siteServer.close(); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  try { siteTmp && rmSync(siteTmp, { recursive: true, force: true }); } catch {}
}
function fail(message) {
  cleanup();
  console.error('QA_FAIL:', message);
  try { writeFileSync(join(OUT, 'results.json'), JSON.stringify({ ok: false, error: message, elapsedMs: Date.now() - START_MS }, null, 2)); } catch {}
  process.exit(1);
}
setTimeout(() => fail(`timeout after ${TIMEOUT_MS}ms`), TIMEOUT_MS).unref();

const SITE_MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function startSiteServer(root) {
  return new Promise((resolveP, rejectP) => {
    const srv = createServer((req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (/^\/favicon(-32x32|-16x16)?\.(ico|png)$/.test(pathname)) { res.writeHead(204); return res.end(); }
        let file = join(root, pathname);
        if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden'); }
        let isDir = false;
        try { isDir = statSync(file).isDirectory(); } catch {}
        if (isDir) file = join(file, 'index.html');
        if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
        const data = readFileSync(file);
        const ext = (file.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
        res.writeHead(200, { 'content-type': SITE_MIME[ext] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
        res.end(data);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => resolveP(srv));
  });
}
function findHugo() {
  const cands = [];
  const explicit = arg('hugo', process.env.HUGO_BIN);
  if (explicit) cands.push(explicit);
  cands.push('hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo156/expanded/Payload/hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo-0.156.0/expanded/Payload/hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/bin/hugo');
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['version'], { encoding: 'utf8' });
      if (r.status === 0 && (r.stdout || '').includes('v0.156.0')) return c;
    } catch {}
  }
  throw new Error('Hugo 0.156.0 is required; pass --hugo <bin> or set HUGO_BIN');
}
function copyRepoForBuild(dest) {
  mkdirSync(dest, { recursive: true });
  cpSync(REPO_ROOT, dest, {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(REPO_ROOT.length + 1);
      if (!rel) return true;
      const first = rel.split('/')[0];
      if (['.git', 'public', 'resources', 'node_modules', '.qa', 'screenshots', 'live-screenshots', 'preview-screenshots', '.hugo_build.lock'].includes(first)) return false;
      return true;
    },
  });
}
function launchChrome() {
  return new Promise((resolveP, rejectP) => {
    profile = mkdtempSync(join(tmpdir(), 'stream-media-qa-chrome-'));
    chrome = spawn(CHROME, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => rejectP(new Error(`Chrome did not start: ${stderr.slice(0, 500)}`)), 25000);
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) { clearTimeout(timer); resolveP(m[1]); }
    });
    chrome.on('exit', (code) => { clearTimeout(timer); rejectP(new Error(`Chrome exited early (${code}): ${stderr.slice(0, 500)}`)); });
  });
}
class CDP {
  constructor(url) {
    this.nextId = 1; this.pending = new Map(); this.handlers = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', (e) => rej(new Error(`WS error: ${e.message || e}`)));
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`)); else p.resolve(msg.result);
      } else if (msg.method) {
        const list = this.handlers.get(msg.method);
        if (list) for (const fn of list) fn(msg.params || {}, msg.sessionId);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}
async function getPageWsUrl(browserWsUrl) {
  const host = /^ws:\/\/([^/]+)\//.exec(browserWsUrl)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('No page target found');
  return page.webSocketDebuggerUrl;
}

async function main() {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  const hugo = findHugo();
  siteTmp = mkdtempSync(join(tmpdir(), 'stream-media-site-'));
  const siteSrc = join(siteTmp, 'src'), sitePub = join(siteTmp, 'public'), siteCache = join(siteTmp, 'cache');
  copyRepoForBuild(siteSrc);
  siteServer = await startSiteServer(sitePub);
  const base = `http://127.0.0.1:${siteServer.address().port}`;
  const hugoBuild = spawnSync(hugo, ['--gc', '-b', `${base}/`, '--destination', sitePub, '--cacheDir', siteCache], { cwd: siteSrc, encoding: 'utf8' });
  if (hugoBuild.status !== 0) throw new Error(`Hugo build failed: ${((hugoBuild.stderr || '') + (hugoBuild.stdout || '')).slice(0, 600)}`);

  const pageWsUrl = await getPageWsUrl(await launchChrome());
  const cdp = new CDP(pageWsUrl);
  ws = cdp;
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');

  let current = { consoleErrors: [], failed: [], badResponses: [], pageUrl: '' };
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (!sid && p.type === 'error') current.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (!sid) current.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Log.entryAdded', (p, sid) => { if (!sid && p.entry && p.entry.level === 'error') current.consoleErrors.push(p.entry.text); });
  cdp.on('Network.loadingFailed', (p) => { if (!p.canceled) current.failed.push(`${p.errorText} ${p.type || ''}`); });
  cdp.on('Network.responseReceived', (p) => { if (p.response && p.response.status >= 400) current.badResponses.push(`${p.response.status} ${p.response.url}`); });

  async function evaluate(expression, sessionId, contextId) {
    const params = { expression, returnByValue: true, awaitPromise: true };
    if (contextId) params.contextId = contextId;
    const res = await cdp.send('Runtime.evaluate', params, sessionId);
    if (res.exceptionDetails) throw new Error(`Eval exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    return res.result.value;
  }
  const results = { ok: true, startedAt: new Date().toISOString(), out: OUT, checks: [], screenshots: [], geometry: {}, notes: [] };
  function check(name, cond, detail) {
    results.checks.push({ name, ok: !!cond, detail: detail === undefined ? '' : detail });
    if (!cond) throw new Error(`CHECK FAILED: ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  }
  function note(msg) { results.notes.push(msg); console.log('  note:', msg); }
  async function setViewport(width, height, mobile = false, touch = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  }
  async function waitForDoc() {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const ok = await evaluate(`document.readyState === 'complete'`).catch(() => false);
      if (ok) break;
      await sleep(60);
    }
    await sleep(300);
  }
  async function openHome(theme) {
    current = { consoleErrors: [], failed: [], badResponses: [], pageUrl: `${base}/` };
    await cdp.send('Page.navigate', { url: `${base}/` });
    await waitForDoc();
    await evaluate(`localStorage.setItem('pref-theme', ${JSON.stringify(theme)})`);
    await cdp.send('Page.reload', {});
    await waitForDoc();
  }
  async function screenshot(name) {
    await sleep(250);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(shot.data, 'base64');
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, buf);
    results.screenshots.push({ name, file, bytes: buf.length });
    return buf.length;
  }
  async function mouseClickAt(x, y) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async function tapAt(x, y) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y), id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: Math.round(x), y: Math.round(y), id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
  }
  const waitFor = async (fn, timeout = 5000, step = 80) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return null;
  };
  const GEOMETRY_JS = `(() => {
    const item = document.querySelector('.stream-item--has-media');
    if (!item) return { missing: true };
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(2), t: +b.top.toFixed(2), r: +b.right.toFixed(2), b: +b.bottom.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2) }; };
    const card = item.getBoundingClientRect();
    const borderL = parseFloat(getComputedStyle(item).borderLeftWidth);
    const borderR = parseFloat(getComputedStyle(item).borderRightWidth);
    const head = item.querySelector('.stream-item-head');
    const copy = item.querySelector('.stream-copy');
    const media = item.querySelector('.stream-media');
    const mini = item.querySelector('.stream-media .mini-demo');
    const iframe = item.querySelector('.stream-media iframe');
    const cover = item.querySelector('.stream-cover');
    const coverImg = item.querySelector('.stream-cover img');
    const foot = item.querySelector('.stream-foot');
    const title = item.querySelector('.stream-title');
    const excerpt = item.querySelector('.stream-excerpt');
    const cs = getComputedStyle(item);
    const other = [...document.querySelectorAll('.stream-item--cover:not(.stream-item--has-media)')][0] || null;
    const otherInfo = other ? (() => {
      const ocs = getComputedStyle(other); const ob = other.getBoundingClientRect();
      const oc = other.querySelector('.stream-cover'); const of = other.querySelector('.stream-foot');
      return { areas: ocs.gridTemplateAreas, display: ocs.display, card: r(other), cover: r(oc), foot: r(of), hasMedia: !!other.querySelector('.stream-media') };
    })() : null;
    return {
      theme: document.documentElement.dataset.theme,
      vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth,
      display: cs.display, areas: cs.gridTemplateAreas,
      card: { ...r(item), borderL, borderR },
      expectedContent: { l: +(card.left + borderL + 22).toFixed(2), r: +(card.right - borderR - 22).toFixed(2), w: +(card.width - borderL - borderR - 44).toFixed(2) },
      head: r(head), copy: r(copy), title: r(title), excerpt: r(excerpt),
      media: r(media), mini: r(mini), iframe: r(iframe), cover: r(cover), coverImg: r(coverImg), foot: r(foot),
      order: [...item.children].map((c) => c.className.split(' ')[0]),
      otherCoverCard: otherInfo,
      cards: document.querySelectorAll('.stream-item').length,
      coverCards: document.querySelectorAll('.stream-item--cover').length,
      mediaCards: document.querySelectorAll('.stream-item--has-media').length,
    };
  })()`;

  async function attachGameIframe() {
    let embedTarget = null;
    for (let i = 0; i < 60 && !embedTarget; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      embedTarget = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes('/embeds/patchwork-cove.html'));
      if (!embedTarget) await sleep(150);
    }
    if (!embedTarget) throw new Error('Sandboxed game iframe target not found');
    const attached = await cdp.send('Target.attachToTarget', { targetId: embedTarget.targetId, flatten: true });
    const session = attached.sessionId;
    const errors = [], ctxs = [];
    const onCtx = (p, sid) => { if (sid === session) ctxs.push(p.context); };
    const onEx = (p, sid) => { if (sid === session) errors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); };
    const onCon = (p, sid) => { if (sid === session && p.type === 'error') errors.push(p.args.map((a) => a.value || a.description || '').join(' ')); };
    cdp.on('Runtime.executionContextCreated', onCtx);
    cdp.on('Runtime.exceptionThrown', onEx);
    cdp.on('Runtime.consoleAPICalled', onCon);
    await cdp.send('Runtime.enable', {}, session);
    await cdp.send('Page.enable', {}, session);
    const ctx = await waitFor(() => ctxs.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null')) || null, 8000, 100);
    const ctxId = ctx ? ctx.id : undefined;
    const evalIn = (expr) => evaluate(expr, session, ctxId);
    const ready = await waitFor(() => evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false), 15000, 120);
    if (!ready) throw new Error(`Game not ready in home iframe: ${errors.join(' | ')}`);
    return { session, evalIn, errors, detach: async () => { try { await cdp.send('Target.detachFromTarget', { sessionId: session }); } catch {} } };
  }
  async function iframeParentRect() {
    return evaluate(`(() => {
      const item = document.querySelector('.stream-item--has-media');
      const f = item.querySelector('.stream-media iframe');
      const r = f.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height, bottom: r.bottom, right: r.right };
    })()`);
  }
  async function scrollCardToTop() {
    await evaluate(`(() => { const el = document.querySelector('.stream-item--has-media'); const y = el.getBoundingClientRect().top + window.scrollY - 8; window.scrollTo(0, y); return window.scrollY; })()`);
    await sleep(250);
  }

  // =====================================================================
  // 1. DESKTOP 1440x900 and 1920x1080 (light + dark)
  // =====================================================================
  const desktopCases = [
    { name: 'desktop-1440', width: 1440, height: 900, themes: ['light', 'dark'], shots: ['light', 'dark'] },
    { name: 'desktop-1920', width: 1920, height: 1080, themes: ['light', 'dark'], shots: ['light'] },
  ];
  for (const vp of desktopCases) {
    for (const theme of vp.themes) {
      const label = `${vp.name}-${theme}`;
      console.log(`[desktop] ${label}`);
      await setViewport(vp.width, vp.height, false, false);
      await openHome(theme);
      const g = await evaluate(GEOMETRY_JS);
      check(`${label}: theme applied`, g.theme === theme, g.theme);
      check(`${label}: interactive cover card has has-media class and desktop grid areas`, g.display === 'grid' && /head cover/.test(g.areas) && /media media/.test(g.areas) && /foot foot/.test(g.areas), g.areas);
      check(`${label}: no horizontal overflow`, g.sw <= g.vw && g.bw <= g.vw, { sw: g.sw, bw: g.bw, vw: g.vw });
      // Media spans full inner card width beneath text+cover.
      check(`${label}: mini-demo left aligns to card inner content left`, Math.abs(g.mini.l - g.expectedContent.l) <= 0.6, { mini: g.mini.l, expected: g.expectedContent.l });
      check(`${label}: mini-demo right aligns to card inner content right`, Math.abs(g.mini.r - g.expectedContent.r) <= 0.6, { mini: g.mini.r, expected: g.expectedContent.r });
      check(`${label}: mini-demo spans full inner card width`, Math.abs(g.mini.w - g.expectedContent.w) <= 0.8, { miniW: g.mini.w, expectedW: g.expectedContent.w });
      check(`${label}: iframe is 260px tall in feed`, Math.abs(g.iframe.h - 260) <= 1, g.iframe);
      // Cover remains in right column, same width/position.
      check(`${label}: cover column remains 420px wide at right edge`, Math.abs(g.cover.w - 420) <= 0.6 && Math.abs(g.cover.r - (g.card.r - g.card.borderR)) <= 0.6, { cover: g.cover, cardRight: g.card.r });
      check(`${label}: cover image width/right unchanged (398px, inner right)`, Math.abs(g.coverImg.w - 398) <= 0.8 && Math.abs(g.coverImg.r - g.expectedContent.r) <= 0.6, g.coverImg);
      check(`${label}: media sits below text+cover area`, g.media.t >= g.copy.b - 0.5 && g.media.t >= g.cover.b - 0.5, { mediaTop: g.media.t, copyBottom: g.copy.b, coverBottom: g.cover.b });
      // Text block unchanged (left column, starts at inner content left).
      check(`${label}: title and excerpt remain in left column at inner left`, Math.abs(g.title.l - g.expectedContent.l) <= 0.6 && Math.abs(g.excerpt.l - g.expectedContent.l) <= 0.6 && g.title.r <= g.cover.l + 0.6, { title: g.title, excerpt: g.excerpt, coverLeft: g.cover.l });
      // Foot spans full inner width below media.
      check(`${label}: foot spans full inner card width beneath media`, Math.abs(g.foot.l - (g.card.l + g.card.borderL)) <= 0.6 && Math.abs(g.foot.r - (g.card.r - g.card.borderR)) <= 0.6 && g.foot.t >= g.media.b - 0.5, { foot: g.foot, card: g.card, mediaBottom: g.media.b });
      // Other cover cards keep original 3-row template and left-column foot.
      check(`${label}: other cover cards keep original grid template and foot in left column`, !!g.otherCoverCard && /head cover/.test(g.otherCoverCard.areas) && !/media/.test(g.otherCoverCard.areas) && g.otherCoverCard.foot.r < g.otherCoverCard.cover.l + 1 && g.otherCoverCard.cover.w <= 420.5, g.otherCoverCard);
      check(`${label}: no console errors on home`, current.consoleErrors.length === 0, { errors: current.consoleErrors, bad: current.badResponses, failed: current.failed });
      results.geometry[label] = g;
      await scrollCardToTop();
      if (vp.shots.includes(theme)) {
        await sleep(1800); // let the lazy sandboxed game iframe boot and paint
        const bytes = await screenshot(`home-${label}`);
        check(`${label}: screenshot substantial`, bytes > 15000, bytes);
      }
    }
  }

  // =====================================================================
  // 2. MOBILE 390x844 and 320x640 (light + dark)
  // =====================================================================
  const mobileCases = [
    { name: 'mobile-390', width: 390, height: 844, themes: ['light', 'dark'], shots: ['light', 'dark'] },
    { name: 'mobile-320', width: 320, height: 640, themes: ['light', 'dark'], shots: ['light'] },
  ];
  for (const vp of mobileCases) {
    for (const theme of vp.themes) {
      const label = `${vp.name}-${theme}`;
      console.log(`[mobile] ${label}`);
      await setViewport(vp.width, vp.height, true, true);
      await openHome(theme);
      const g = await evaluate(GEOMETRY_JS);
      check(`${label}: theme applied`, g.theme === theme, g.theme);
      check(`${label}: mobile keeps display block on cover item`, g.display === 'block', g.display);
      check(`${label}: DOM order unchanged (head, copy, media, cover, foot)`, g.order.join(',') === 'stream-item-head,stream-copy,stream-media,stream-cover,stream-foot', g.order);
      check(`${label}: no horizontal overflow`, g.sw <= g.vw && g.bw <= g.vw, { sw: g.sw, bw: g.bw, vw: g.vw });
      check(`${label}: media, cover and foot all fit inside card (no clipping)`, g.media.l >= g.card.l - 0.5 && g.media.r <= g.card.r + 0.5 && g.cover.l >= g.card.l - 0.5 && g.cover.r <= g.card.r + 0.5 && g.foot.l >= g.card.l - 0.5 && g.foot.r <= g.card.r + 0.5, { card: g.card, media: g.media, cover: g.cover, foot: g.foot });
      check(`${label}: mobile order is head -> copy -> media -> cover -> foot`, g.head.t <= g.copy.t && g.copy.b <= g.media.t + 0.5 && g.media.b <= g.cover.t + 0.5 && g.cover.b <= g.foot.t + 0.5, { head: g.head.t, copy: [g.copy.t, g.copy.b], media: [g.media.t, g.media.b], cover: [g.cover.t, g.cover.b], foot: g.foot.t });
      check(`${label}: mobile iframe height is 340px and full width`, Math.abs(g.iframe.h - 340) <= 1 && Math.abs(g.iframe.w - (g.mini.w - 2)) <= 0.8, { iframe: g.iframe, mini: g.mini });
      check(`${label}: media padding uses mobile 16px gutters`, Math.abs(g.mini.l - (g.card.l + g.card.borderL + 16)) <= 0.6 && Math.abs(g.mini.r - (g.card.r - g.card.borderR - 16)) <= 0.6, { mini: g.mini, card: g.card });
      results.geometry[label] = g;
      await scrollCardToTop();
      if (vp.shots.includes(theme)) {
        await sleep(1800); // let the lazy sandboxed game iframe boot and paint
        // Mobile cards can exceed the viewport height: capture the full card clip.
        const cardBox = await evaluate(`(() => { const el = document.querySelector('.stream-item--has-media'); const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left), y: r.top + window.scrollY, w: Math.min(innerWidth, r.width), h: r.height }; })()`);
        await sleep(250);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: cardBox.x, y: cardBox.y, width: cardBox.w, height: cardBox.h, scale: 1 } });
        const buf = Buffer.from(shot.data, 'base64');
        const file = join(OUT, `home-${label}.png`);
        writeFileSync(file, buf);
        results.screenshots.push({ name: `home-${label}`, file, bytes: buf.length });
        check(`${label}: screenshot substantial`, buf.length > 15000, buf.length);
      }
    }
  }

  // =====================================================================
  // 3. HOME FEED IFRAME INTERACTION (desktop 1440x900, mobile 390x844)
  // =====================================================================
  for (const vp of [
    { name: 'desktop-1440', width: 1440, height: 900, mobile: false, touch: false },
    { name: 'mobile-390', width: 390, height: 844, mobile: true, touch: true },
  ]) {
    const label = `feed-${vp.name}`;
    console.log(`[feed interaction] ${label}`);
    await setViewport(vp.width, vp.height, vp.mobile, vp.touch);
    await openHome('light');
    await scrollCardToTop();
    const game = await attachGameIframe();
    const evalIn = game.evalIn;
    const init = await evalIn(`(() => { const s = window.__patchworkCove.getState(); const px = window.__patchworkCove.probePixels(); return { status: s.status, gl: s.gl, px, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight }; })()`);
    check(`${label}: WebGL2 active and canvas draws inside home iframe`, init.gl === true && init.px.ok && init.px.nonBlank > 0.5 && init.px.distinctColors > 20, init.px);
    check(`${label}: iframe viewport height matches feed (${vp.mobile ? 340 : 260})`, Math.abs(init.vh - (vp.mobile ? 340 : 260)) <= 1 && init.sw <= init.vw + 1, { vw: init.vw, vh: init.vh, sw: init.sw });
    // Real Start click.
    const parentRect = await iframeParentRect();
    const startLocal = await evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; })()`);
    check(`${label}: Start button visible inside iframe`, startLocal.t >= 0 && startLocal.b <= init.vh + 1 && startLocal.l >= 0 && startLocal.r <= init.vw + 1, startLocal);
    const sx = parentRect.left + startLocal.x, sy = parentRect.top + startLocal.y;
    if (vp.touch) await tapAt(sx, sy); else await mouseClickAt(sx, sy);
    const running = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return s.status === 'running' && s.time > 0.15 ? s : null; }, 6000, 120);
    check(`${label}: real Start click starts the game inside the home iframe`, !!running && running.status === 'running', running ? { status: running.status, time: running.time } : await evalIn('window.__patchworkCove.getState()'));
    const runPx = await evalIn(`window.__patchworkCove.probePixels()`);
    check(`${label}: running canvas renders non-blank pixels`, runPx.ok && runPx.nonBlank > 0.5, runPx);
    // Outside-page scroll works (wheel on desktop, JS/touch scroll on mobile) while game iframe exists.
    await evaluate(`window.scrollTo(0, 0)`);
    await sleep(150);
    if (vp.mobile) {
      const beforeY = await evaluate(`window.scrollY`);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 20, y: 300, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 20, y: 300 - i * 25, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
        await sleep(20);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: 20, y: 100, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
      await sleep(400);
      const afterY = await evaluate(`window.scrollY`);
      check(`${label}: outside-page touch scroll moves the page`, afterY > beforeY, { beforeY, afterY });
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 300 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 10, y: 300, deltaX: 0, deltaY: 400 });
      await sleep(400);
      const afterY = await evaluate(`window.scrollY`);
      check(`${label}: outside-page wheel scroll moves the page`, afterY > 0, { afterY });
    }
    // End overlay: trigger timeout, verify Play again fully visible/unclipped, click it.
    await scrollCardToTop();
    const endInfo = await evalIn(`(() => {
      const g = window.__patchworkCove; g.restart(20270101); g.setInput({ x: 0, y: 0, boost: false }); g.step(3600);
      const card = document.querySelector('#ov-end .card'); const cr = card.getBoundingClientRect();
      const btn = document.getElementById('btn-restart').getBoundingClientRect();
      const f = { t: cr.top, b: cr.bottom, l: cr.left, r: cr.right, sh: card.scrollHeight, ch: card.clientHeight };
      return { status: g.getState().status, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
        card: { t: +cr.top.toFixed(1), b: +cr.bottom.toFixed(1), l: +cr.left.toFixed(1), r: +cr.right.toFixed(1), sh: card.scrollHeight, ch: card.clientHeight },
        btn: { t: +btn.top.toFixed(1), b: +btn.bottom.toFixed(1), l: +btn.left.toFixed(1), r: +btn.right.toFixed(1), w: +btn.width.toFixed(1), h: +btn.height.toFixed(1), text: document.getElementById('btn-restart').textContent.trim() },
        score: document.getElementById('end-score').textContent, seed: document.getElementById('end-seed').textContent };
    })()`);
    check(`${label}: End overlay shown after timeout`, endInfo.status === 'ended', endInfo.status);
    check(`${label}: Play again button fully visible/unclipped inside iframe and card`, endInfo.btn.text === 'Play again' && endInfo.btn.t >= endInfo.card.t && endInfo.btn.b <= endInfo.card.b && endInfo.btn.l >= endInfo.card.l && endInfo.btn.r <= endInfo.card.r && endInfo.btn.t >= 0 && endInfo.btn.b <= endInfo.vh + 1 && endInfo.btn.l >= 0 && endInfo.btn.r <= endInfo.vw + 1 && endInfo.card.t >= 0 && endInfo.card.b <= endInfo.vh + 1 && endInfo.card.sh <= endInfo.card.ch + 1 && endInfo.sw <= endInfo.vw + 1 && endInfo.sh <= endInfo.vh + 1, endInfo);
    await screenshot(`feed-${vp.name}-ended-play-again`);
    const frameNow = await iframeParentRect();
    const px2 = frameNow.left + endInfo.btn.l + endInfo.btn.w / 2, py2 = frameNow.top + endInfo.btn.t + endInfo.btn.h / 2;
    if (vp.touch) await tapAt(px2, py2); else await mouseClickAt(px2, py2);
    const restarted = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return s.status === 'running' && s.time > 0 && s.time < 2 ? s : null; }, 4000, 100);
    check(`${label}: real Play again click restarts the game`, !!restarted && restarted.status === 'running', restarted ? { status: restarted.status, time: restarted.time } : await evalIn('window.__patchworkCove.getState()'));
    check(`${label}: no console errors inside game iframe`, game.errors.length === 0, game.errors.join(' | '));
    results.geometry[label] = { init, startLocal, end: endInfo };
    await game.detach();
  }

  // =====================================================================
  // 4. ARTICLE PAGE EMBED QUICK CHECK
  // =====================================================================
  console.log('[article] /blogs/patchwork-cove-teddys-tide-run/');
  await setViewport(1440, 900, false, false);
  const articleUrl = `${base}/blogs/patchwork-cove-teddys-tide-run/`;
  await cdp.send('Page.navigate', { url: articleUrl });
  await waitForDoc();
  await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); if (f) f.scrollIntoView({ block: 'center' }); return !!f; })()`);
  await sleep(500);
  const art = await evaluate(`(() => {
    const f = document.querySelector('.d7-embed-figure iframe');
    if (!f) return { missing: true };
    const r = f.getBoundingClientRect();
    return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), sandbox: f.getAttribute('sandbox'), src: f.getAttribute('src'), title: f.getAttribute('title'), sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight };
  })()`);
  check('article: embed iframe exists', !art.missing, art);
  check('article: iframe height is 620 and sandbox allow-scripts', Math.abs(art.h - 620) <= 1 && art.sandbox === 'allow-scripts' && /\/embeds\/patchwork-cove\.html/.test(art.src || ''), art);
  check('article: iframe inside viewport with no horizontal overflow', art.sw <= art.vw + 1 && art.left >= 0 && art.right <= art.vw + 1 && art.top >= -1 && art.bottom <= art.vh + 1, art);
  results.geometry.article = art;

  results.ok = true;
  results.elapsedMs = Date.now() - START_MS;
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`OK: ${results.checks.length} checks passed, ${results.screenshots.length} screenshots -> ${OUT}`);
  cleanup();
}
main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
