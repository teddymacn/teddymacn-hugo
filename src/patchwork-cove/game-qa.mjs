#!/usr/bin/env node
// Standalone CDP browser QA for Patchwork Cove: Teddy's Tide Run.
// Uses local Chrome with SwiftShader WebGL2 (do NOT pass --disable-gpu: WebGL disappears).
// No npm dependencies. The built-article section (7) needs Hugo 0.156.0 (--hugo <bin> or HUGO_BIN; auto-detected).
// Usage: node src/patchwork-cove/game-qa.mjs [--out <dir>] [--chrome <path>] [--hugo <bin>] [--timeout-ms <n>]

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const EMBED_FILE = join(REPO_ROOT, 'static/embeds/patchwork-cove.html');
const DEFAULT_OUT = join(tmpdir(), 'patchwork-cove-qa');
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REQUIRED_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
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
const TIMEOUT_MS = Number(arg('timeout-ms', 200000));
const START_MS = Date.now();
mkdirSync(OUT, { recursive: true });

let chrome = null, server = null, siteServer = null, profile = null, ws = null, finished = false, siteTmp = null;
function cleanup() {
  if (finished) return;
  finished = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server && server.close(); } catch {}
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

function startServer() {
  return new Promise((resolveP, rejectP) => {
    const srv = createServer((req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (pathname === '/host.html') {
          const host = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Sandbox host</title><style>html,body{margin:0;height:100%;background:#111}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe id="embed" src="/patchwork-cove.html?seed=20270101" title="Patchwork Cove embed" sandbox="allow-scripts"></iframe></body></html>';
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(host);
        }
        if (pathname !== '/patchwork-cove.html') { res.writeHead(404); return res.end('not found'); }
        const data = readFileSync(EMBED_FILE);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': data.length, 'cache-control': 'no-store' });
        res.end(data);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => resolveP(srv));
  });
}

const SITE_MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.map': 'application/json' };
function startSiteServer(root) {
  return new Promise((resolveP, rejectP) => {
    const srv = createServer((req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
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
  throw new Error('Hugo 0.156.0 is required for the built-article QA section; pass --hugo <bin> or set HUGO_BIN');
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
    profile = mkdtempSync(join(tmpdir(), 'pc-qa-chrome-'));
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
  if (!existsSync(EMBED_FILE)) throw new Error('Missing static/embeds/patchwork-cove.html; run node src/patchwork-cove/build.mjs');
  server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const pageWsUrl = await getPageWsUrl(await launchChrome());
  const cdp = new CDP(pageWsUrl);
  ws = cdp;
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');

  let current = { consoleErrors: [], requests: [], failed: [], pageUrl: '' };
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') current.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Runtime.exceptionThrown', (p) => { current.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Log.entryAdded', (p) => { if (p.entry && p.entry.level === 'error') current.consoleErrors.push(p.entry.text); });
  cdp.on('Network.requestWillBeSent', (p) => { current.requests.push(p.request.url); });
  cdp.on('Network.loadingFailed', (p) => { if (!p.canceled) current.failed.push(`${p.errorText} ${p.type || ''}`); });

  async function evaluate(expression, sessionId, contextId) {
    const params = { expression, returnByValue: true, awaitPromise: true };
    if (contextId) params.contextId = contextId;
    const res = await cdp.send('Runtime.evaluate', params, sessionId);
    if (res.exceptionDetails) throw new Error(`Eval exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    return res.result.value;
  }
  const results = { ok: true, startedAt: new Date().toISOString(), out: OUT, checks: [], screenshots: [], notes: [] };
  function check(name, cond, detail) {
    results.checks.push({ name, ok: !!cond, detail: detail === undefined ? '' : detail });
    if (!cond) throw new Error(`CHECK FAILED: ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  }
  function note(msg) { results.notes.push(msg); console.log('  note:', msg); }
  // Touch-target measurements for every interactive control (visible ones only).
  const MEASURE_JS = `(() => {
    const ids = ['btn-start', 'btn-pause', 'btn-resume', 'btn-restart-pause', 'btn-restart', 'btn-boost', 'joystick'];
    const out = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      out[id] = { w: +r.width.toFixed(1), h: +r.height.toFixed(1), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), l: +r.left.toFixed(1), r: +r.right.toFixed(1), visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 1 && r.height > 1 };
    }
    return out;
  })()`;
  function checkTargets(label, metrics, ids, minW) {
    for (const id of ids) {
      const m = metrics[id];
      const wideBtn = minW && !['btn-pause', 'btn-boost', 'joystick'].includes(id);
      check(`${label}: #${id} touch target >= 44px${wideBtn ? ` and >= ${minW}px wide` : ''}`, !!m && m.visible && m.h >= 44 && m.w >= 44 && (!wideBtn || m.w >= minW), m);
    }
  }
  async function setViewport(width, height, mobile = false, dpr = 1, touch = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  }
  async function openPage(query) {
    const url = `${base}/patchwork-cove.html${query || ''}`;
    current = { consoleErrors: [], requests: [], failed: [], pageUrl: url };
    await cdp.send('Page.navigate', { url });
    const deadline = Date.now() + 12000;
    let ready = false;
    while (Date.now() < deadline) {
      ready = await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false);
      if (ready) break;
      await sleep(50);
    }
    if (!ready) throw new Error(`Game not ready at ${url} :: console=${current.consoleErrors.join(' | ')} failed=${current.failed.join(' | ')}`);
    await sleep(150);
    return url;
  }
  async function assertClean(label) {
    const errors = [...current.consoleErrors];
    const failed = [...current.failed];
    const extra = current.requests.filter((u) => u !== current.pageUrl && !u.startsWith('data:'));
    check(`${label}: no console errors`, errors.length === 0, errors.join(' | '));
    check(`${label}: no failed requests`, failed.length === 0, failed.join(' | '));
    check(`${label}: no external network requests`, extra.length === 0, extra.join(' | '));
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
  async function clickSelector(sel) {
    const r = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })()`);
    if (!r || r.w < 2 || r.h < 2) throw new Error(`selector not clickable: ${sel}`);
    await sleep(120);
    const r2 = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await mouseClickAt(r2.x, r2.y);
    await sleep(80);
  }
  const KEYDEF = {
    KeyW: { key: 'w', vk: 87 }, KeyA: { key: 'a', vk: 65 }, KeyS: { key: 's', vk: 83 }, KeyD: { key: 'd', vk: 68 },
    ArrowLeft: { key: 'ArrowLeft', vk: 37 }, ArrowRight: { key: 'ArrowRight', vk: 39 }, ArrowUp: { key: 'ArrowUp', vk: 38 }, ArrowDown: { key: 'ArrowDown', vk: 40 },
    Space: { key: ' ', vk: 32 }, Escape: { key: 'Escape', vk: 27 }, KeyP: { key: 'p', vk: 80 },
  };
  async function keyEvent(type, code) {
    const d = KEYDEF[code];
    await cdp.send('Input.dispatchKeyEvent', { type, code, key: d.key, windowsVirtualKeyCode: d.vk, nativeVirtualKeyCode: d.vk });
  }
  const getState = () => evaluate('window.__patchworkCove.getState()');
  const getSummary = () => evaluate('window.__patchworkCove.getSummary()');
  const waitFor = async (fn, timeout = 4000, step = 60) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return null;
  };
  // Touch helpers that track active touch points (CDP requires >= 1 point even for touchEnd).
  const activeTouches = new Map();
  const fmtTouch = (p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id, radiusX: 8, radiusY: 8, force: 1 });
  async function touchStart(id, x, y) {
    activeTouches.set(id, { x, y, id });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...activeTouches.values()].map(fmtTouch) });
  }
  async function touchMove(id, x, y) {
    activeTouches.set(id, { x, y, id });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...activeTouches.values()].map(fmtTouch) });
  }
  async function touchEnd(id) {
    const p = activeTouches.get(id);
    activeTouches.delete(id);
    if (!p) return;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [fmtTouch(p)] });
  }
  async function touchCancel() {
    activeTouches.clear();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  }
  async function tapAt(x, y) { await touchStart(1, x, y); await touchEnd(1); }
  async function centerOf(sel) {
    return evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })()`);
  }
  async function layoutInfo(label) {
    const info = await evaluate(`(() => {
      const de = document.documentElement, vw = innerWidth, vh = innerHeight;
      const vis = (sel) => { const el = document.querySelector(sel); if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 1 && r.height > 1; };
      const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
      return {
        vw, vh, sw: de.scrollWidth, sh: de.scrollHeight, bodySw: document.body.scrollWidth,
        touchClass: document.getElementById('game').classList.contains('touch'),
        status: document.getElementById('game').dataset.status,
        startVisible: vis('#ov-start'), pauseVisible: vis('#ov-pause'), endVisible: vis('#ov-end'), glVisible: vis('#ov-gl'), lostVisible: vis('#ov-lost'),
        startBtn: rect('#btn-start'), joystick: rect('#joystick'), boostBtn: rect('#btn-boost'),
        joystickVisible: vis('#joystick'), boostBtnVisible: vis('#btn-boost'), pauseBtn: rect('#btn-pause'),
        hint: document.getElementById('hud-hint').textContent,
        hudScore: document.getElementById('hud-score').textContent, hudCargo: document.getElementById('hud-cargo').textContent, hudTime: document.getElementById('hud-time').textContent,
        canvasCss: (() => { const c = document.getElementById('gl'); return { touchAction: getComputedStyle(c).touchAction, w: c.clientWidth, h: c.clientHeight }; })(),
        joyTouchAction: getComputedStyle(document.getElementById('joystick')).touchAction,
        boostTouchAction: getComputedStyle(document.getElementById('btn-boost')).touchAction,
        startBtnVisible: (() => { const el = document.getElementById('btn-start'); if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== 'none' && r.width > 10 && r.top >= 0 && r.bottom <= vh + 1 && r.left >= 0 && r.right <= vw + 1; })(),
        fontSizes: { hint: parseFloat(getComputedStyle(document.getElementById('hud-hint')).fontSize), score: parseFloat(getComputedStyle(document.getElementById('hud-score')).fontSize), timer: parseFloat(getComputedStyle(document.getElementById('hud-time')).fontSize) },
      };
    })()`);
    check(`${label}: no horizontal overflow`, info.sw <= info.vw + 1 && info.bodySw <= info.vw + 1, { sw: info.sw, bodySw: info.bodySw, vw: info.vw });
    return info;
  }

  // =====================================================================
  // 1. DESKTOP 1440x900
  // =====================================================================
  console.log('[1] desktop 1440x900');
  await setViewport(1440, 900, false, 1, false);
  await openPage('?seed=20270101');
  const desktopMeta = await evaluate(`(() => {
    const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const hook = window.__patchworkCove;
    return {
      csp: csp ? csp.getAttribute('content') : null,
      hookFns: ['start', 'pause', 'resume', 'restart', 'getState', 'setInput', 'step', 'getSummary'].map((k) => typeof hook[k]),
      title: document.title,
      startSeedText: document.getElementById('start-seed').textContent,
    };
  })()`);
  check('desktop: CSP meta matches required policy', desktopMeta.csp === REQUIRED_CSP, desktopMeta.csp);
  check('desktop: test hook API complete', desktopMeta.hookFns.every((t) => t === 'function'), desktopMeta.hookFns);
  let st = await getState();
  check('desktop: initial state ready, not running', st.status === 'ready' && st.time === 0 && st.loop === false, { status: st.status, time: st.time, loop: st.loop });
  check('desktop: WebGL2 context active', st.gl === true);
  const px0 = await evaluate('window.__patchworkCove.probePixels()');
  check('desktop: WebGL canvas draws non-blank pixels', px0.ok && px0.nonBlank > 0.5 && px0.distinctColors > 20, px0);
  check('desktop: triangle count under 15k', px0.tris > 2000 && px0.tris < 15000, px0.tris);
  results.pixels = { start: px0 };
  let li = await layoutInfo('desktop/start');
  check('desktop: start overlay visible with Start button in viewport', li.startVisible && li.startBtnVisible && li.status === 'ready', li.startBtn);
  let controlsM = await evaluate(MEASURE_JS);
  checkTargets('desktop/start', controlsM, ['btn-start'], 140);
  const startShotBytes = await screenshot('desktop-01-start');
  check('desktop: start screenshot is substantial', startShotBytes > 15000, startShotBytes);

  // Real click on Start.
  await clickSelector('#btn-start');
  st = await getState();
  check('desktop: Start button starts run', st.status === 'running' && st.loop === true, { status: st.status, loop: st.loop });
  st = await waitFor(async () => { const s = await getState(); return s.time > 0.35 ? s : null; }, 3500, 80);
  check('desktop: real-time loop advances sim time', !!st && st.time > 0.35 && st.remaining < 59.7, st ? { time: st.time, remaining: st.remaining } : null);
  await screenshot('desktop-02-running.png'.replace('.png', ''));
  const pxRun = await evaluate('window.__patchworkCove.probePixels()');
  check('desktop: running frame non-blank', pxRun.ok && pxRun.nonBlank > 0.5, pxRun);
  results.pixels.running = pxRun;

  // Real keyboard: throttle + steer + boost.
  const beforeMove = await getState();
  await keyEvent('keyDown', 'KeyW');
  await sleep(1100);
  const afterW = await getState();
  check('desktop: holding W drives the boat forward', Math.hypot(afterW.boat.x - beforeMove.boat.x, afterW.boat.z - beforeMove.boat.z) > 2.0 && afterW.boat.speed > 2.5, { moved: +Math.hypot(afterW.boat.x - beforeMove.boat.x, afterW.boat.z - beforeMove.boat.z).toFixed(2), speed: +afterW.boat.speed.toFixed(2), input: afterW.input });
  await keyEvent('keyDown', 'ArrowRight');
  await sleep(450);
  const afterTurn = await getState();
  await keyEvent('keyUp', 'ArrowRight');
  check('desktop: ArrowRight steers (heading changes)', Math.abs(afterTurn.boat.heading - afterW.boat.heading) > 0.15, { dh: +(afterTurn.boat.heading - afterW.boat.heading).toFixed(3), input: afterTurn.input });
  await keyEvent('keyDown', 'Space');
  await sleep(700);
  const afterBoost = await getState();
  check('desktop: Space boosts (active + meter drains + faster)', afterBoost.boost.active === true && afterBoost.boost.meter < 95 && afterBoost.boat.speed > 8.7, { active: afterBoost.boost.active, meter: +afterBoost.boost.meter.toFixed(1), speed: +afterBoost.boat.speed.toFixed(2) });
  await keyEvent('keyUp', 'Space');
  await keyEvent('keyUp', 'KeyW');
  await sleep(140);
  const afterRelease = await getState();
  check('desktop: key release clears input', afterRelease.input.x === 0 && afterRelease.input.y === 0 && afterRelease.input.boost === false, afterRelease.input);
  await keyEvent('keyDown', 'ArrowLeft');
  await sleep(350);
  const leftState = await getState();
  await keyEvent('keyUp', 'ArrowLeft');
  check('desktop: ArrowLeft steers the other way', leftState.boat.heading > afterRelease.boat.heading + 0.08, { dh: +(leftState.boat.heading - afterRelease.boat.heading).toFixed(3) });

  // Pause button + Esc/P + resume.
  await clickSelector('#btn-pause');
  st = await getState();
  check('desktop: Pause button pauses', st.status === 'paused' && st.loop === false, { status: st.status, loop: st.loop });
  const tPaused = st.time;
  await sleep(350);
  st = await getState();
  check('desktop: time is frozen while paused', Math.abs(st.time - tPaused) < 1e-9, { tPaused, t: st.time });
  li = await layoutInfo('desktop/paused');
  check('desktop: pause overlay visible', li.pauseVisible === true);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('desktop/paused', controlsM, ['btn-pause', 'btn-resume', 'btn-restart-pause'], 140);
  await screenshot('desktop-03-paused');
  await keyEvent('keyDown', 'Escape'); await keyEvent('keyUp', 'Escape');
  st = await getState();
  check('desktop: Escape resumes', st.status === 'running' && st.loop === true, { status: st.status });
  await sleep(220);
  await keyEvent('keyDown', 'KeyP'); await keyEvent('keyUp', 'KeyP');
  st = await getState();
  check('desktop: P pauses', st.status === 'paused', st.status);
  await clickSelector('#btn-resume');
  st = await getState();
  check('desktop: Resume button resumes', st.status === 'running' && st.loop === true, st.status);

  // Real keyboard autopilot: steer to a crate, collect it, bank it at the ring.
  console.log('  driving with real key events...');
  await evaluate('window.__patchworkCove.restart(20270101)');
  await sleep(120);
  const held = {};
  async function setKey(code, on) {
    if (!!held[code] === on) return;
    held[code] = on;
    await keyEvent(on ? 'keyDown' : 'keyUp', code);
  }
  const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
  let banked = 0, picked = 0, driveEnd = Date.now() + 26000, carryingShot = false;
  while (Date.now() < driveEnd) {
    const s = await getState();
    if (s.status !== 'running') break;
    if (s.banked >= 10) { banked = s.banked; break; }
    if (!carryingShot && s.carried.count >= 1) {
      carryingShot = true;
      for (const k of Object.keys(held)) await setKey(k, false);
      await screenshot('desktop-03a-carrying');
    }
    const b = s.boat;
    let tx, tz;
    if (s.carried.count > 0) { tx = 10.7; tz = -4.1; }
    else {
      let best = null, bd = 1e9;
      for (const c of s.crates) { if (c.collected || c.air) continue; const d = Math.hypot(c.x - b.x, c.z - b.z); if (d < bd) { bd = d; best = c; } }
      if (!best) break;
      tx = best.x; tz = best.z;
    }
    const diff = wrapA(Math.atan2(tx - b.x, tz - b.z) - b.heading);
    await setKey('KeyW', true);
    await setKey('KeyA', diff > 0.14);
    await setKey('KeyD', diff < -0.14);
    await setKey('Space', Math.abs(diff) < 0.3 && s.boost.meter > 30);
    picked = Math.max(picked, s.cratesCollected);
    await sleep(55);
  }
  for (const k of Object.keys(held)) await setKey(k, false);
  const driveState = await getState();
  banked = driveState.banked;
  check('desktop: real keyboard run collects cargo', driveState.cratesCollected >= 1, { collected: driveState.cratesCollected });
  check('desktop: real keyboard run banks cargo at the ring', banked >= 10, { banked, time: +driveState.time.toFixed(2) });
  results.keyboardDrive = { banked, collected: driveState.cratesCollected, time: +driveState.time.toFixed(2) };
  await screenshot('desktop-03b-banked');

  // Orca telegraph + expanding wave screenshots (manual stepping, idle boat).
  const teleState = await evaluate(`(() => {
    const g = window.__patchworkCove; g.restart(20270101);
    g.setInput({ x: 0, y: 0, boost: false });
    let s = g.getState();
    while (s.status === 'running' && s.orcaEvents.length === 0) s = g.step(30, { render: false });
    s = g.step(24, { render: false });
    g.step(0);
    return g.getState();
  })()`);
  const teleEv = teleState.orcaEvents[teleState.orcaEvents.length - 1];
  check('desktop: orca telegraph visible before surfacing', teleEv && teleEv.phase === 'telegraph' && teleState.time < teleEv.surfaceAt, teleEv ? { phase: teleEv.phase, t: +teleState.time.toFixed(2), surfaceAt: +teleEv.surfaceAt.toFixed(2) } : null);
  await screenshot('desktop-03c-orca-telegraph');
  const waveState = await evaluate(`(() => {
    const g = window.__patchworkCove; let s = g.getState();
    const ev = s.orcaEvents[s.orcaEvents.length - 1];
    while (s.status === 'running' && s.time < ev.surfaceAt + 1.15) s = g.step(6, { render: false });
    g.step(0);
    return g.getState();
  })()`);
  check('desktop: orca wave is expanding after surfacing', waveState.waveEvents.length >= 1 && waveState.waveEvents[0].radius > 5, waveState.waveEvents);
  await screenshot('desktop-03d-orca-wave');

  // Visibility pause: open a second tab and bring it to front.
  let visMethod = 'real-second-tab';
  const tgt = await cdp.send('Target.createTarget', { url: 'about:blank' });
  await sleep(450);
  let visState = await getState();
  if (visState.status !== 'paused') {
    visMethod = 'synthetic-visibilitychange';
    await evaluate(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await sleep(120);
    visState = await getState();
    await evaluate(`(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); })()`);
  } else {
    await cdp.send('Target.activateTarget', { targetId: tgt.targetId }).catch(() => {});
  }
  try { await cdp.send('Target.closeTarget', { targetId: tgt.targetId }); } catch {}
  check('desktop: visibilitychange auto-pauses the run', visState.status === 'paused' && visState.loop === false, { method: visMethod, status: visState.status });
  note(`visibility pause verified via ${visMethod}`);
  // Bring the page back to the front and resume.
  await sleep(350);
  const pauseNow = await getState();
  if (pauseNow.status === 'paused') { await clickSelector('#btn-resume'); }
  st = await getState();
  check('desktop: can resume after visibility pause', st.status === 'running' && st.loop === true, { status: st.status, loop: st.loop });

  // Real WebGL context loss + restore.
  console.log('  context loss/restore...');
  await evaluate(`(() => { const gl = document.getElementById('gl').getContext('webgl2'); window.__loseExt = gl.getExtension('WEBGL_lose_context'); window.__loseExt.loseContext(); })()`);
  await sleep(450);
  const lostState = await getState();
  const lostUi = await evaluate(`(() => { const el = document.getElementById('ov-lost'); const r = el.getBoundingClientRect(); return { hidden: el.hidden, display: getComputedStyle(el).display, visible: !el.hidden && getComputedStyle(el).display !== 'none' && r.width > 0, text: el.textContent.trim().slice(0, 60) }; })()`);
  check('desktop: context loss pauses and shows restoring UI', lostState.status === 'paused' && lostState.gl === false && lostUi.visible, { status: lostState.status, gl: lostState.gl, lostUi });
  await evaluate(`window.__loseExt.restoreContext()`);
  const restored = await waitFor(async () => { const s = await getState(); return s.gl === true && s.status === 'running' ? s : null; }, 5000, 150);
  check('desktop: context restore re-initialises GL and resumes', !!restored, restored ? { gl: restored.gl, status: restored.status } : await getState());
  await sleep(250);
  const pxRestored = await evaluate('window.__patchworkCove.probePixels()');
  check('desktop: canvas draws non-blank pixels after context restore', pxRestored.ok && pxRestored.nonBlank > 0.5, pxRestored);
  results.pixels.restored = pxRestored;

  // Manual deterministic stepping + end overlay + restart.
  const detA = await evaluate(`(() => {
    const g = window.__patchworkCove; g.restart(20270101);
    g.setInput({ x: 0.25, y: 1, boost: false }); g.step(240);
    g.setInput({ x: -0.4, y: 1, boost: true }); g.step(240);
    g.setInput({ x: 0, y: 0, boost: false }); g.step(120);
    return { sum: g.getSummary(), state: g.getState() };
  })()`);
  const detB = await evaluate(`(() => {
    const g = window.__patchworkCove; g.restart(20270101);
    g.setInput({ x: 0.25, y: 1, boost: false }); g.step(240);
    g.setInput({ x: -0.4, y: 1, boost: true }); g.step(240);
    g.setInput({ x: 0, y: 0, boost: false }); g.step(120);
    return { sum: g.getSummary(), state: g.getState() };
  })()`);
  check('desktop: manual step mode is deterministic for same seed+inputs', JSON.stringify(detA.sum) === JSON.stringify(detB.sum) && detA.state.time === detB.state.time && detA.state.boat.x === detB.state.boat.x, { a: detA.sum, b: detB.sum });
  check('desktop: manual step advances exactly n/60 seconds', Math.abs(detA.state.time - 600 / 60) < 1e-6, detA.state.time);
  check('desktop: manual mode stops the rAF loop', detA.state.manual === true && detA.state.loop === false, { manual: detA.state.manual, loop: detA.state.loop });
  const seedB = await evaluate(`(() => { const g = window.__patchworkCove; g.restart(424242); g.setInput({x:0,y:0,boost:false}); const s = g.getState(); return s.crates.map(c => [c.x, c.z]); })()`);
  const seedA = await evaluate(`(() => { const g = window.__patchworkCove; g.restart(20270101); const s = g.getState(); return s.crates.map(c => [c.x, c.z]); })()`);
  check('desktop: different seed changes crate spawns', JSON.stringify(seedA) !== JSON.stringify(seedB));

  // Scripted real-input run with the ramp through the hook (manual), then timeout end.
  const rampRun = await evaluate(`(() => {
    const g = window.__patchworkCove; g.restart(20270101);
    const W = { ramp: { x: -7.5, z: -1.5, dx: 0.94 / Math.hypot(0.94, 0.34), dz: 0.34 / Math.hypot(0.94, 0.34), halfLen: 2.6 } };
    const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
    function input(s) {
      const b = s.boat, r = W.ramp, jump = s.crates[10], carrying = s.carried.count;
      let tx, tz, wantBoost = false, thr = 1;
      if (!jump.collected && carrying === 0) {
        const rx = b.x - r.x, rz = b.z - r.z;
        const along = rx * r.dx + rz * r.dz, side = -rx * r.dz + rz * r.dx;
        const stX = r.x - r.dx * (r.halfLen + 6.0), stZ = r.z - r.dz * (r.halfLen + 6.0);
        const exX = r.x + r.dx * (r.halfLen + 5.0), exZ = r.z + r.dz * (r.halfLen + 5.0);
        const herr = Math.abs(wrap(Math.atan2(r.dx, r.dz) - b.heading));
        const aligned = Math.abs(side) < 1.4 && along > -r.halfLen - 6.0 && along < r.halfLen && herr < 0.45;
        if (aligned) { tx = exX; tz = exZ; wantBoost = true; }
        else { tx = stX; tz = stZ; if (Math.hypot(tx - b.x, tz - b.z) < 7) thr = 0.3; }
      } else if (carrying > 0 && (carrying >= 3 || !jump.collected)) { tx = 10.7; tz = -4.1; }
      else {
        let best = null, bd = 1e9;
        for (const c of s.crates) { if (c.collected || c.air) continue; const d = Math.hypot(c.x - b.x, c.z - b.z); if (d < bd) { bd = d; best = c; } }
        if (!best) { tx = 10.7; tz = -4.1; } else { tx = best.x; tz = best.z; }
      }
      const e = wrap(Math.atan2(tx - b.x, tz - b.z) - b.heading);
      return { x: Math.max(-1, Math.min(1, -e * 2.6)), y: thr, boost: wantBoost ? Math.abs(e) < 0.35 && s.boost.meter > 12 && !b.air : s.boost.meter > 40 && Math.abs(e) < 0.3 && !b.air && thr === 1 };
    }
    let s = g.getState(), steps = 0;
    while (s.status === 'running' && steps < 4000) { g.setInput(input(s)); s = g.step(3, { render: false }); steps += 3; }
    g.step(0);
    return { summary: g.getSummary(), state: g.getState() };
  })()`);
  check('desktop: scripted ramp run launches, collects jump bonus and ends at 60 s', rampRun.summary.status === 'ended' && rampRun.summary.rampJumps >= 1 && rampRun.summary.jumpBonusCollected === true && rampRun.summary.remaining === 0, rampRun.summary);
  check('desktop: scripted ramp run scores at least 125', rampRun.summary.finalScore >= 125, rampRun.summary.finalScore);
  results.rampRun = rampRun.summary;
  const endUi = await evaluate(`(() => {
    const q = (s) => document.getElementById(s);
    const card = document.querySelector('#ov-end .card');
    const btn = q('btn-restart').getBoundingClientRect();
    return {
      visible: !q('ov-end').hidden && getComputedStyle(q('ov-end')).display !== 'none',
      score: q('end-score').textContent, lost: q('end-lost').textContent, lostCount: q('end-lost-count').textContent,
      crates: q('end-crates').textContent, jumps: q('end-jumps').textContent, orcas: q('end-orcas').textContent,
      btnInView: btn.top >= 0 && btn.bottom <= innerHeight + 1 && btn.width > 10,
      status: q('game').dataset.status,
    };
  })()`);
  check('desktop: end overlay shows final score, lost cargo and stats', endUi.visible && endUi.status === 'ended' && endUi.score === String(rampRun.summary.finalScore) && /crate/.test(endUi.lostCount) && /\/ 11/.test(endUi.crates), endUi);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('desktop/end', controlsM, ['btn-restart', 'btn-pause'], 140);
  await screenshot('desktop-04-end');

  // Unbanked cargo lost at timeout via manual run, and final score excludes it.
  const lostRun = await evaluate(`(() => {
    const g = window.__patchworkCove; g.restart(20270101);
    // Drive to the nearest water crate using real inputs, then stop and wait out the clock.
    const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
    let s = g.getState(), steps = 0;
    while (steps < 1200 && s.carried.count === 0) {
      const b = s.boat; let best = null, bd = 1e9;
      for (const c of s.crates) { if (c.collected || c.air) continue; const d = Math.hypot(c.x - b.x, c.z - b.z); if (d < bd) { bd = d; best = c; } }
      const e = wrap(Math.atan2(best.x - b.x, best.z - b.z) - b.heading);
      g.setInput({ x: Math.max(-1, Math.min(1, -e * 2.6)), y: 1, boost: false }); g.step(3); steps += 3; s = g.getState();
    }
    const carried = s.carried.count;
    g.setInput({ x: 0, y: 0, boost: false }); g.step(3600 - steps);
    const sum = g.getSummary();
    return { carried, sum };
  })()`);
  check('desktop: timeout loses unbanked cargo and keeps final score at banked total', lostRun.carried >= 1 && lostRun.sum.status === 'ended' && lostRun.sum.lostCount === lostRun.carried && lostRun.sum.finalScore === lostRun.sum.banked, lostRun);

  // Play again button resets deterministically and resumes real-time loop.
  await clickSelector('#btn-restart');
  st = await getState();
  check('desktop: Play again resets run and restarts loop', st.status === 'running' && st.time < 0.6 && st.banked === 0 && st.cratesCollected === 0 && st.loop === true, { status: st.status, time: st.time, banked: st.banked, loop: st.loop });
  st = await waitFor(async () => { const s = await getState(); return s.time > 0.15 ? s : null; }, 3000, 80);
  check('desktop: restarted run is live', !!st && st.time > 0.15, st ? st.time : (await getState()).time);
  await clickSelector('#btn-pause');
  check('desktop: pause after restart', (await getState()).status === 'paused');
  await assertClean('desktop');

  // WebGL-unavailable fallback (deterministic debug query).
  await openPage('?nowebgl=1');
  const noglUi = await evaluate(`(() => {
    const el = document.getElementById('ov-gl'); const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { hidden: el.hidden, visible: !el.hidden && cs.display !== 'none' && r.width > 10, text: el.textContent.replace(/\\s+/g, ' ').trim(), gl: window.__patchworkCove.getState().gl, hook: typeof window.__patchworkCove.step };
  })()`);
  check('desktop: graceful "WebGL not available" fallback', noglUi.visible && /WebGL not available/.test(noglUi.text) && noglUi.gl === false && noglUi.hook === 'function', noglUi);
  await screenshot('desktop-05-nogl');
  await assertClean('desktop/nogl');

  // =====================================================================
  // 2. EMBED STREAM-CARD SIZE 1440x260
  // =====================================================================
  console.log('[2] embed stream-card 1440x260');
  await setViewport(1440, 260, false, 1, false);
  await openPage('?seed=20270101');
  li = await layoutInfo('embed-260/start');
  check('embed-260: start button visible without scrolling', li.startVisible && li.startBtnVisible, li.startBtn);
  const compact = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const info = (s) => { const el = q(s); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { display: cs.display, t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), l: +r.left.toFixed(1), r: +r.right.toFixed(1), h: +r.height.toFixed(1), text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() }; };
    const card = q('#ov-start .card');
    return {
      vh: innerHeight, vw: innerWidth,
      card: info('#ov-start .card'), cardScroll: card ? { sh: card.scrollHeight, ch: card.clientHeight } : null,
      title: info('#ov-start h1'), hint: info('#ov-start .short-hint'), btn: info('#btn-start'),
      sub: info('#ov-start .sub'), controls: info('#ov-start .controls'),
    };
  })()`);
  check('embed-260: compact start overlay fits 260px without clipping', compact.vh === 260 && compact.card.t >= 0 && compact.card.b <= compact.vh + 1 && compact.cardScroll.sh <= compact.cardScroll.ch + 1, { card: compact.card, cardScroll: compact.cardScroll });
  check('embed-260: compact overlay keeps title, one-line controls hint and Start button', compact.title.display !== 'none' && compact.title.h > 12 && compact.hint.display !== 'none' && compact.hint.h >= 11 && compact.hint.text.length > 12 && compact.btn.display !== 'none' && compact.btn.h > 20, { title: compact.title, hint: compact.hint, btn: compact.btn });
  check('embed-260: compact hint sits between title and Start button, inside the viewport', compact.hint.t >= compact.title.b - 1 && compact.hint.b <= compact.btn.t + 1 && compact.hint.t >= 0 && compact.hint.b <= compact.vh + 1, { title: compact.title, hint: compact.hint, btn: compact.btn });
  check('embed-260: description and controls grid are hidden in the compact overlay', compact.sub.display === 'none' && compact.controls.display === 'none', { sub: compact.sub.display, controls: compact.controls.display });
  check('embed-260: desktop hint text is the one-line control summary', compact.hint.text === 'WASD / arrows steer · Space boosts · Esc pauses', compact.hint.text);
  check('embed-260: Start button touch target >= 44px high and >= 140px wide', compact.btn.h >= 44 && (compact.btn.r - compact.btn.l) >= 140, compact.btn);
  check('embed-260: compact card still fits 260px with the larger Start button', compact.card.t >= 0 && compact.card.b <= compact.vh + 1 && compact.cardScroll.sh <= compact.cardScroll.ch + 1, { card: compact.card, cardScroll: compact.cardScroll });
  await screenshot('embed-260-01-start');
  await clickSelector('#btn-start');
  await sleep(350);
  st = await getState();
  check('embed-260: game starts inside a 260px-tall embed', st.status === 'running' && st.time > 0.1, { status: st.status, time: st.time });
  await screenshot('embed-260-02-running');
  await assertClean('embed-260');

  // =====================================================================
  // 2b. COMPACT END OVERLAY: Play again fits and is clickable at
  //     1440x260, 600x260, 390x340 and 320x340
  // =====================================================================
  console.log('[2b] compact End overlay: 1440x260, 600x260, 390x340, 320x340');
  const endCases = [
    { name: 'end-1440x260', w: 1440, h: 260, mobile: false, dpr: 1, touch: false },
    { name: 'end-600x260', w: 600, h: 260, mobile: false, dpr: 1, touch: false },
    { name: 'end-390x340', w: 390, h: 340, mobile: true, dpr: 2, touch: true },
    { name: 'end-320x340', w: 320, h: 340, mobile: true, dpr: 2, touch: true },
  ];
  for (const ec of endCases) {
    await setViewport(ec.w, ec.h, ec.mobile, ec.dpr, ec.touch);
    await openPage('?seed=20270101');
    const endedStatus = await evaluate(`(() => { const g = window.__patchworkCove; g.restart(20270101); g.setInput({ x: 0, y: 0, boost: false }); g.step(3600); return g.getState().status; })()`);
    check(`${ec.name}: timeout ends the run and shows the End overlay`, endedStatus === 'ended', endedStatus);
    const endGeo = await evaluate(`(() => {
      const card = document.querySelector('#ov-end .card'); const cr = card.getBoundingClientRect();
      const btnEl = document.getElementById('btn-restart'); const br = btnEl.getBoundingClientRect(); const bcs = getComputedStyle(btnEl);
      const ov = document.getElementById('ov-end');
      const stats = document.querySelector('#ov-end .stats').getBoundingClientRect();
      return {
        vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
        overlayVisible: !ov.hidden && getComputedStyle(ov).display !== 'none',
        card: { t: +cr.top.toFixed(1), b: +cr.bottom.toFixed(1), l: +cr.left.toFixed(1), r: +cr.right.toFixed(1), sh: card.scrollHeight, ch: card.clientHeight },
        btn: { t: +br.top.toFixed(1), b: +br.bottom.toFixed(1), l: +br.left.toFixed(1), r: +br.right.toFixed(1), w: +br.width.toFixed(1), h: +br.height.toFixed(1), display: bcs.display, text: btnEl.textContent.trim() },
        stats: { t: +stats.top.toFixed(1), b: +stats.bottom.toFixed(1) },
        lostNote: getComputedStyle(document.getElementById('end-lost')).display,
        seed: getComputedStyle(document.getElementById('end-seed')).display,
        score: document.getElementById('end-score').textContent,
        cardText: card.innerText.replace(/\s+/g, ' ').trim(),
      };
    })()`);
    check(`${ec.name}: End overlay visible with the Play again button`, endGeo.overlayVisible && endGeo.btn.display !== 'none' && endGeo.btn.text === 'Play again', { visible: endGeo.overlayVisible, btn: endGeo.btn });
    check(`${ec.name}: End card fits fully inside ${ec.h}px with no internal scroll or overflow`, endGeo.card.t >= 0 && endGeo.card.b <= endGeo.vh + 1 && endGeo.card.l >= 0 && endGeo.card.r <= endGeo.vw + 1 && endGeo.card.sh <= endGeo.card.ch + 1 && endGeo.sw <= endGeo.vw + 1 && endGeo.sh <= endGeo.vh + 1, { card: endGeo.card, vw: endGeo.vw, vh: endGeo.vh, sw: endGeo.sw, sh: endGeo.sh });
    check(`${ec.name}: Play again fully inside card bounds and viewport`, endGeo.btn.t >= endGeo.card.t && endGeo.btn.b <= endGeo.card.b && endGeo.btn.l >= endGeo.card.l && endGeo.btn.r <= endGeo.card.r && endGeo.btn.t >= 0 && endGeo.btn.b <= endGeo.vh + 1 && endGeo.btn.l >= 0 && endGeo.btn.r <= endGeo.vw + 1, { btn: endGeo.btn, card: endGeo.card });
    check(`${ec.name}: Play again touch target >= 44px high and >= 140px wide`, endGeo.btn.h >= 44 && endGeo.btn.w >= 140, endGeo.btn);
    check(`${ec.name}: final score, stats and seed remain visible above Play again`, /\d/.test(endGeo.score) && endGeo.stats.b <= endGeo.btn.t + 1 && endGeo.stats.b > endGeo.stats.t && endGeo.seed !== 'none', { score: endGeo.score, stats: endGeo.stats, seed: endGeo.seed, cardText: endGeo.cardText });
    await screenshot(`compact-${ec.name}`);
    // Real click/tap on Play again at its on-screen centre must restart the run.
    const pcx = endGeo.btn.l + endGeo.btn.w / 2, pcy = endGeo.btn.t + endGeo.btn.h / 2;
    if (ec.touch) await tapAt(pcx, pcy); else await mouseClickAt(pcx, pcy);
    const restarted = await waitFor(async () => { const s = await getState(); return s.status === 'running' && s.banked === 0 && s.cratesCollected === 0 ? s : null; }, 3000, 80);
    check(`${ec.name}: clicking Play again at its on-screen centre restarts the run`, !!restarted, restarted ? { status: restarted.status, time: restarted.time } : await getState());
    await assertClean(ec.name);
  }

  // =====================================================================
  // 3. MOBILE PORTRAIT 390x844 (touch)
  // =====================================================================
  console.log('[3] mobile portrait 390x844 (touch)');
  await setViewport(390, 844, true, 2, true);
  await openPage('?seed=20270101');
  li = await layoutInfo('mobile/start');
  check('mobile: touch mode detected', li.touchClass === true);
  check('mobile: start button visible in viewport', li.startVisible && li.startBtnVisible, li.startBtn);
  check('mobile: touch controls hidden before start', li.joystickVisible === false && li.boostBtnVisible === false);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile/start', controlsM, ['btn-start'], 140);
  await screenshot('mobile-01-start');
  const startC = await centerOf('#btn-start');
  await tapAt(startC.x, startC.y);
  await sleep(350);
  st = await getState();
  check('mobile: tapping Start starts the run', st.status === 'running' && st.loop === true, { status: st.status, loop: st.loop });
  li = await layoutInfo('mobile/running');
  check('mobile: joystick + BOOST visible while running', li.joystickVisible && li.boostBtnVisible, { j: li.joystick, b: li.boostBtn });
  check('mobile: controls inside viewport', li.joystick.l >= 0 && li.joystick.b <= li.vh + 1 && li.boostBtn.r <= li.vw + 1 && li.boostBtn.b <= li.vh + 1, { j: li.joystick, b: li.boostBtn, vw: li.vw, vh: li.vh });
  check('mobile: touch-action none on game surface and controls', li.canvasCss.touchAction === 'none' && li.joyTouchAction === 'none' && li.boostTouchAction === 'none', { canvas: li.canvasCss.touchAction, joy: li.joyTouchAction, boost: li.boostTouchAction });
  check('mobile: HUD text readable at 390px', li.fontSizes.hint >= 11 && li.fontSizes.score >= 16 && li.fontSizes.timer >= 16, li.fontSizes);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile/running', controlsM, ['btn-pause', 'btn-boost', 'joystick']);
  await screenshot('mobile-02-running');

  // Joystick drag (real touch events).
  const joyC = await centerOf('#joystick');
  const boostC = await centerOf('#btn-boost');
  await touchStart(1, joyC.x, joyC.y);
  await touchMove(1, joyC.x + 4, joyC.y - 30);
  let mst = await waitFor(async () => { const s = await getState(); return s.input.y > 0.5 && s.boat.speed > 1.5 && Math.hypot(s.boat.x, s.boat.z - 9.5) > 1.0 ? s : null; }, 4000, 100);
  mst = mst || await getState();
  check('mobile: joystick up drives forward', mst.input.y > 0.5 && mst.boat.speed > 1.5 && Math.hypot(mst.boat.x, mst.boat.z - 9.5) > 1.0, { input: mst.input, speed: +mst.boat.speed.toFixed(2) });
  await touchMove(1, joyC.x + 28, joyC.y - 18);
  await sleep(300);
  mst = await getState();
  check('mobile: joystick right steers right', mst.input.x > 0.3 && mst.input.y > 0.2, mst.input);
  // Add a second touch on BOOST while the joystick stays held.
  await touchStart(2, boostC.x, boostC.y);
  mst = await waitFor(async () => { const s = await getState(); return s.boost.active === true && s.boost.meter < 96 ? s : null; }, 3000, 80);
  mst = mst || await getState();
  check('mobile: BOOST button engages boost while steering', mst.boost.active === true && mst.input.boost === true && mst.boost.meter < 96, { active: mst.boost.active, meter: +mst.boost.meter.toFixed(1), input: mst.input });
  await touchEnd(2);
  await waitFor(async () => { const s = await getState(); return s.boost.active === false ? s : null; }, 2000, 60);
  mst = await getState();
  check('mobile: releasing BOOST stops boost', mst.boost.active === false && mst.input.boost === false && mst.input.y > 0.2, { boost: mst.boost.active, input: mst.input });
  // touchCancel resets the joystick.
  await touchCancel();
  await sleep(180);
  mst = await getState();
  check('mobile: touch cancel releases joystick input', mst.input.x === 0 && mst.input.y === 0 && mst.input.boost === false, mst.input);
  const knobAfterCancel = await evaluate(`document.getElementById('joy-knob').style.transform`);
  check('mobile: joystick knob recentres after cancel', /translate\(0px, 0px\)/.test(knobAfterCancel), knobAfterCancel);

  // Mobile pause via tap, resume via tap.
  const pauseC = await centerOf('#btn-pause');
  await tapAt(pauseC.x, pauseC.y);
  await sleep(150);
  st = await getState();
  check('mobile: pause button tap pauses', st.status === 'paused', st.status);
  const mPausedT = st.time;
  await sleep(250);
  st = await getState();
  check('mobile: paused time frozen', Math.abs(st.time - mPausedT) < 1e-9);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile/paused', controlsM, ['btn-resume', 'btn-restart-pause'], 140);
  await screenshot('mobile-03-paused');
  const resumeC = await centerOf('#btn-resume');
  await tapAt(resumeC.x, resumeC.y);
  st = await waitFor(async () => { const s = await getState(); return s.status === 'running' && s.time > mPausedT + 0.03 ? s : null; }, 3000, 80);
  st = st || await getState();
  check('mobile: resume tap resumes', st.status === 'running' && st.time > mPausedT, { status: st.status, t: st.time });

  // Mobile end overlay via manual timeout.
  await evaluate(`(() => { const g = window.__patchworkCove; g.restart(20270101); g.setInput({x:0,y:0,boost:false}); g.step(3600); })()`);
  li = await layoutInfo('mobile/end');
  check('mobile: end overlay visible after timeout', li.endVisible === true && li.status === 'ended', { end: li.endVisible, status: li.status });
  const mEnd = await evaluate(`(() => { const el = document.getElementById('btn-restart'); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, score: document.getElementById('end-score').textContent, lost: document.getElementById('end-lost').textContent }; })()`);
  await sleep(150);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile/end', controlsM, ['btn-restart'], 140);
  await screenshot('mobile-04-end');
  await tapAt(mEnd.x, mEnd.y);
  st = await waitFor(async () => { const s = await getState(); return s.status === 'running' && s.time > 0 ? s : null; }, 2500, 80);
  st = st || await getState();
  check('mobile: Play again tap restarts the run', st.status === 'running' && st.time < 1.2 && st.banked === 0, { status: st.status, time: st.time });
  await assertClean('mobile');

  // 320px narrow portrait readability + controls.
  console.log('[4] narrow portrait 320x640');
  await setViewport(320, 640, true, 2, true);
  await openPage('?seed=20270101');
  li = await layoutInfo('mobile-320/start');
  check('mobile-320: start button visible and HUD readable', li.startBtnVisible && li.fontSizes.hint >= 10.5 && li.fontSizes.score >= 15, { btn: li.startBtn, fonts: li.fontSizes });
  check('mobile-320: HUD keeps pause on the first row', li.pauseBtn && li.pauseBtn.t < 50 && li.pauseBtn.r <= li.vw + 1, li.pauseBtn);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile-320/start', controlsM, ['btn-start'], 140);
  await screenshot('mobile-320-01-start');
  const s320 = await centerOf('#btn-start');
  await tapAt(s320.x, s320.y);
  await sleep(300);
  li = await layoutInfo('mobile-320/running');
  check('mobile-320: joystick and boost fit at 320px', li.joystickVisible && li.boostBtnVisible && li.joystick.l >= 0 && li.boostBtn.r <= li.vw + 1 && li.boostBtn.l > li.joystick.r - 1, { j: li.joystick, b: li.boostBtn });
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('mobile-320/running', controlsM, ['btn-pause', 'btn-boost', 'joystick']);
  await assertClean('mobile-320');

  // =====================================================================
  // 5. MOBILE LANDSCAPE 844x390 (touch)
  // =====================================================================
  console.log('[5] mobile landscape 844x390 (touch)');
  await setViewport(844, 390, true, 2, true);
  await openPage('?seed=20270101');
  li = await layoutInfo('landscape/start');
  check('landscape: start button visible without scrolling', li.startBtnVisible && li.startVisible, li.startBtn);
  check('landscape: touch mode active', li.touchClass === true);
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('landscape/start', controlsM, ['btn-start'], 140);
  check('landscape: compact start card fits 390px height', li.startBtn && li.startBtn.t >= 0 && li.startBtn.b <= li.vh + 1, li.startBtn);
  await screenshot('mobile-landscape-01-start');
  const lStart = await centerOf('#btn-start');
  await tapAt(lStart.x, lStart.y);
  await sleep(350);
  li = await layoutInfo('landscape/running');
  check('landscape: joystick + BOOST visible and in viewport', li.joystickVisible && li.boostBtnVisible && li.joystick.b <= li.vh + 1 && li.boostBtn.b <= li.vh + 1 && li.boostBtn.r <= li.vw + 1, { j: li.joystick, b: li.boostBtn });
  controlsM = await evaluate(MEASURE_JS);
  checkTargets('landscape/running', controlsM, ['btn-pause', 'btn-boost', 'joystick']);
  const lJoy = await centerOf('#joystick');
  await touchStart(1, lJoy.x, lJoy.y);
  await touchMove(1, lJoy.x, lJoy.y - 26);
  st = await waitFor(async () => { const s = await getState(); return s.input.y > 0.5 && s.boat.speed > 1.2 ? s : null; }, 4000, 100);
  st = st || await getState();
  check('landscape: joystick drives the boat', st.input.y > 0.5 && st.boat.speed > 1.2, { input: st.input, speed: +st.boat.speed.toFixed(2) });
  await touchEnd(1);
  await sleep(150);
  st = await getState();
  check('landscape: joystick release clears input', st.input.x === 0 && st.input.y === 0, st.input);
  await screenshot('mobile-landscape-02-running');
  const lPause = await centerOf('#btn-pause');
  await tapAt(lPause.x, lPause.y);
  await sleep(150);
  check('landscape: pause tap works', (await getState()).status === 'paused');
  await assertClean('landscape');

  // =====================================================================
  // 5b. MOBILE HOME-FEED CARD 390x340 + 320x340 (touch, compact overlay)
  // =====================================================================
  console.log('[5b] mobile home-feed card 390x340 / 320x340 (touch)');
  for (const feed of [{ name: 'feed-390x340', w: 390, h: 340, shot: true }, { name: 'feed-320x340', w: 320, h: 340, shot: false }]) {
    await setViewport(feed.w, feed.h, true, 2, true);
    await openPage('?seed=20270101');
    li = await layoutInfo(`${feed.name}/start`);
    check(`${feed.name}: compact start overlay fits without clipping`, li.startVisible && li.startBtnVisible && li.startBtn.t >= 0 && li.startBtn.b <= li.vh + 1, li.startBtn);
    controlsM = await evaluate(MEASURE_JS);
    checkTargets(`${feed.name}/start`, controlsM, ['btn-start'], 140);
    const feedCard = await evaluate(`(() => { const c = document.querySelector('#ov-start .card'); const r = c.getBoundingClientRect(); const h = document.querySelector('#ov-start .short-hint'); const hs = getComputedStyle(h); return { vh: innerHeight, t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), sh: c.scrollHeight, ch: c.clientHeight, hint: hs.display !== 'none' && h.getBoundingClientRect().height >= 10, controls: getComputedStyle(document.querySelector('#ov-start .controls')).display }; })()`);
    check(`${feed.name}: compact card fits ${feed.h}px with title, hint and Start (no internal scroll)`, feedCard.t >= 0 && feedCard.b <= feedCard.vh + 1 && feedCard.sh <= feedCard.ch + 1 && feedCard.hint === true && feedCard.controls === 'none', feedCard);
    if (feed.shot) await screenshot('feed-mobile-390x340-start');
    const fc = await centerOf('#btn-start');
    await tapAt(fc.x, fc.y);
    await sleep(300);
    st = await getState();
    check(`${feed.name}: Start tap begins the run in the ${feed.h}px feed card`, st.status === 'running', st.status);
    controlsM = await evaluate(MEASURE_JS);
    checkTargets(`${feed.name}/running`, controlsM, ['btn-pause', 'btn-boost', 'joystick']);
    check(`${feed.name}: touch controls inside the ${feed.w}x${feed.h} viewport`, controlsM.joystick.l >= 0 && controlsM.joystick.b <= feed.h + 1 && controlsM['btn-boost'].r <= feed.w + 1 && controlsM['btn-boost'].b <= feed.h + 1, { joy: controlsM.joystick, boost: controlsM['btn-boost'] });
    if (feed.shot) await screenshot('feed-mobile-390x340-running');
    await assertClean(feed.name);
  }

  // =====================================================================
  // 6. SANDBOXED EMBED IFRAME (sandbox="allow-scripts", opaque origin)
  // =====================================================================
  console.log('[6] sandboxed iframe embed (allow-scripts, opaque origin)');
  await setViewport(1440, 900, false, 1, false);
  current = { consoleErrors: [], requests: [], failed: [], pageUrl: `${base}/host.html` };
  await cdp.send('Page.navigate', { url: `${base}/host.html` });
  await sleep(700);
  let embedTarget = null;
  for (let i = 0; i < 40 && !embedTarget; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    embedTarget = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes('patchwork-cove.html'));
    if (!embedTarget) await sleep(150);
  }
  check('sandbox: sandboxed iframe target exists', !!embedTarget, embedTarget ? embedTarget.url : 'missing');
  const attached = await cdp.send('Target.attachToTarget', { targetId: embedTarget.targetId, flatten: true });
  const iframeSession = attached.sessionId;
  const iframeErrors = [], iframeRequests = [];
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === iframeSession) iframeErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid === iframeSession && p.type === 'error') iframeErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, sid) => { if (sid === iframeSession) iframeRequests.push(p.request.url); });
  // Sandboxed iframes run in an opaque origin ("://" / "null") in their own target session.
  const iframeContexts = [];
  cdp.on('Runtime.executionContextCreated', (p, sid) => { if (sid === iframeSession) iframeContexts.push(p.context); });
  await cdp.send('Runtime.enable', {}, iframeSession);
  await cdp.send('Page.enable', {}, iframeSession);
  await cdp.send('Network.enable', {}, iframeSession);
  const sandboxCtx = await waitFor(() => iframeContexts.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null')) || null, 8000, 100);
  const iframeCtxId = sandboxCtx ? sandboxCtx.id : undefined;
  const evalIn = (expr) => evaluate(expr, iframeSession, iframeCtxId);
  const sandboxReady = await waitFor(() => evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false), 12000, 120);
  if (!sandboxReady) {
    const dbg = await evalIn(`({ href: location.href, ready: document.readyState, hasHook: !!window.__patchworkCove, readyFlag: document.documentElement.dataset.gameReady })`).catch((e) => ({ err: String(e) }));
    note('sandbox debug: ' + JSON.stringify({ dbg, ctxs: iframeContexts.map((c) => ({ id: c.id, origin: c.origin })), iframeErrors }));
  }
  check('sandbox: game boots inside sandboxed iframe', sandboxReady === true, sandboxReady === true ? '' : JSON.stringify({ iframeErrors, ctx: iframeCtxId }));
  const sandboxMeta = await evalIn(`(() => { const s = window.__patchworkCove.getState(); let storage = 'ok'; try { void localStorage.length; } catch (e) { storage = e.name; } let cookie = 'ok'; try { void document.cookie; } catch (e) { cookie = e.name; } return { status: s.status, gl: s.gl, storage, cookie, csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), px: window.__patchworkCove.probePixels(), title: document.title }; })()`);
  check('sandbox: WebGL2 works and draws in opaque origin', sandboxMeta.gl === true && sandboxMeta.px.ok && sandboxMeta.px.nonBlank > 0.5 && sandboxMeta.px.distinctColors > 20, { gl: sandboxMeta.gl, px: sandboxMeta.px });
  check('sandbox: opaque origin has no storage access (as expected)', sandboxMeta.storage === 'SecurityError', sandboxMeta.storage);
  check('sandbox: CSP meta intact inside iframe', sandboxMeta.csp === REQUIRED_CSP);
  // Real click on Start inside the sandboxed iframe (coordinates offset by the iframe position).
  const iframeRect = await evaluate(`(() => { const r = document.getElementById('embed').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
  const startLocal = await evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClickAt(iframeRect.left + startLocal.x, iframeRect.top + startLocal.y);
  const sandboxRun = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return s.status === 'running' && s.time > 0.15 ? s : null; }, 5000, 120);
  check('sandbox: Start button works inside the sandboxed iframe', !!sandboxRun && sandboxRun.status === 'running', sandboxRun ? { status: sandboxRun.status, time: sandboxRun.time } : null);
  // Real keyboard input inside the sandboxed iframe.
  const beforeKey = await evalIn('window.__patchworkCove.getState()');
  await keyEvent('keyDown', 'KeyW');
  const moved = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return Math.hypot(s.boat.x - beforeKey.boat.x, s.boat.z - beforeKey.boat.z) > 1.0 ? s : null; }, 5000, 120);
  await keyEvent('keyUp', 'KeyW');
  check('sandbox: real keyboard input drives the boat inside the iframe', !!moved, moved ? { moved: +Math.hypot(moved.boat.x - beforeKey.boat.x, moved.boat.z - beforeKey.boat.z).toFixed(2) } : null);
  await screenshot('sandbox-iframe-running');
  const sandboxRequests = [...new Set([...current.requests, ...iframeRequests])].filter((u) => !u.startsWith('data:'));
  const sandboxExtra = sandboxRequests.filter((u) => u !== `${base}/host.html` && !u.startsWith(`${base}/patchwork-cove.html`));
  const sandboxConsole = [...current.consoleErrors, ...iframeErrors];
  check('sandbox: no console errors on host or inside the iframe', sandboxConsole.length === 0, sandboxConsole.join(' | '));
  check('sandbox: only the local host page and embed are requested', sandboxExtra.length === 0 && sandboxRequests.some((u) => u.includes('patchwork-cove.html')), { requests: sandboxRequests, extra: sandboxExtra });
  try { await cdp.send('Target.detachFromTarget', { sessionId: iframeSession }); } catch {}

  // =====================================================================
  // 7. BUILT ARTICLE PAGE: real Hugo site, embedded game started in iframe
  //    (desktop 1440x900 + mobile 390x844, light + dark)
  // =====================================================================
  console.log('[7] built article page: embedded game (1440x900 + 390x844, light + dark)');
  const hugo = findHugo();
  siteTmp = mkdtempSync(join(tmpdir(), 'pc-article-site-'));
  const siteSrc = join(siteTmp, 'src'), sitePub = join(siteTmp, 'public'), siteCache = join(siteTmp, 'cache');
  copyRepoForBuild(siteSrc);
  siteServer = await startSiteServer(sitePub);
  const siteBase = `http://127.0.0.1:${siteServer.address().port}`;
  const hugoBuild = spawnSync(hugo, ['--gc', '-b', `${siteBase}/`, '--destination', sitePub, '--cacheDir', siteCache], { cwd: siteSrc, encoding: 'utf8' });
  check('article: Hugo 0.156.0 builds the production site', hugoBuild.status === 0, ((hugoBuild.stderr || '') + (hugoBuild.stdout || '')).slice(0, 400));
  check('article: built post page exists', existsSync(join(sitePub, 'blogs/patchwork-cove-teddys-tide-run/index.html')));
  const articlePath = '/blogs/patchwork-cove-teddys-tide-run/';
  const articleUrl = `${siteBase}${articlePath}`;
  let articleSession = null, articleErrors = [], articleReqs = [], articleCtxs = [];
  cdp.on('Runtime.executionContextCreated', (p, sid) => { if (sid && sid === articleSession) articleCtxs.push(p.context); });
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid && sid === articleSession) articleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid && sid === articleSession && p.type === 'error') articleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, sid) => { if (sid && sid === articleSession) articleReqs.push(p.request.url); });
  async function waitForDoc() {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const ok = await evaluate(`document.readyState === 'complete'`).catch(() => false);
      if (ok) break;
      await sleep(60);
    }
    await sleep(300);
  }
  // Note: headless CDP scales out-of-process (sandboxed) iframe viewports by
  // launch-DSF / override-DSF; with the default launch DSF 1 the OOPIF layout viewport is
  // correct at override DSF 1, so the embedded-article screenshots use DPR 1 (top-level
  // mobile sections above still run at DPR 2). Verified: launch --force-device-scale-factor=2
  // plus override DSF 2 yields the same 356x620 layout viewport inside the 390px iframe.
  note('built-article mobile screenshots use deviceScaleFactor 1 to avoid the headless CDP OOPIF viewport scaling quirk');
  const articleViewports = [
    { name: 'desktop-1440', width: 1440, height: 900, mobile: false, dpr: 1, touch: false },
    { name: 'mobile-390', width: 390, height: 844, mobile: true, dpr: 1, touch: true },
  ];
  for (const vp of articleViewports) {
    for (const theme of ['light', 'dark']) {
      const label = `${vp.name}-${theme}`;
      await setViewport(vp.width, vp.height, vp.mobile, vp.dpr, vp.touch);
      current = { consoleErrors: [], requests: [], failed: [], pageUrl: articleUrl };
      await cdp.send('Page.navigate', { url: articleUrl });
      await waitForDoc();
      await evaluate(`localStorage.setItem('pref-theme', ${JSON.stringify(theme)})`);
      await cdp.send('Page.reload', {});
      await waitForDoc();
      // Scroll the embed into view so the lazy iframe loads and the figure is centred.
      await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); if (f) f.scrollIntoView({ block: 'center' }); return !!f; })()`);
      await sleep(500);
      const parentInfo = await evaluate(`(() => {
        const f = document.querySelector('.d7-embed-figure iframe');
        if (!f) return { missing: true };
        const r = f.getBoundingClientRect(); const fig = f.closest('figure');
        return {
          theme: document.documentElement.dataset.theme,
          iframe: { w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1) },
          sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight,
          sandbox: f.getAttribute('sandbox'), src: f.getAttribute('src'), title: f.getAttribute('title'),
          caption: fig && fig.querySelector('figcaption') ? fig.querySelector('figcaption').textContent.trim() : '',
          openHref: fig && fig.querySelector('.demo-open') ? fig.querySelector('.demo-open').getAttribute('href') : '',
        };
      })()`);
      check(`article/${label}: page loaded with the embed figure`, !parentInfo.missing, parentInfo);
      check(`article/${label}: theme applied (${theme})`, parentInfo.theme === theme, parentInfo.theme);
      check(`article/${label}: 620px iframe fully inside the viewport, not clipped`, Math.abs(parentInfo.iframe.h - 620) <= 1 && parentInfo.iframe.top >= -1 && parentInfo.iframe.bottom <= parentInfo.vh + 1 && parentInfo.iframe.left >= 0 && parentInfo.iframe.right <= parentInfo.vw + 1, parentInfo.iframe);
      check(`article/${label}: page has no horizontal overflow`, parentInfo.sw <= parentInfo.vw + 1, { sw: parentInfo.sw, vw: parentInfo.vw });
      check(`article/${label}: sandboxed embed, caption and fallback link intact`, parentInfo.sandbox === 'allow-scripts' && /\/embeds\/patchwork-cove\.html/.test(parentInfo.src || '') && /playable 3D harbour game/.test(parentInfo.title || '') && parentInfo.caption.length > 10 && /embeds\/patchwork-cove\.html/.test(parentInfo.openHref || ''), { sandbox: parentInfo.sandbox, src: parentInfo.src, caption: parentInfo.caption, openHref: parentInfo.openHref });
      // Attach to the sandboxed embed target.
      let embedT = null;
      for (let i = 0; i < 60 && !embedT; i++) {
        const { targetInfos } = await cdp.send('Target.getTargets');
        embedT = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes('/embeds/patchwork-cove.html'));
        if (!embedT) await sleep(150);
      }
      check(`article/${label}: sandboxed game iframe target present`, !!embedT, embedT ? embedT.url : 'missing');
      const att = await cdp.send('Target.attachToTarget', { targetId: embedT.targetId, flatten: true });
      articleSession = att.sessionId;
      articleErrors = []; articleReqs = []; articleCtxs = [];
      await cdp.send('Runtime.enable', {}, articleSession);
      await cdp.send('Page.enable', {}, articleSession);
      await cdp.send('Network.enable', {}, articleSession);
      const actx = await waitFor(() => articleCtxs.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null')) || null, 8000, 100);
      const evalIn = (expr) => evaluate(expr, articleSession, actx ? actx.id : undefined);
      const innerReady = await waitFor(() => evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false), 15000, 120);
      check(`article/${label}: game boots inside the article iframe`, innerReady === true, { ctx: actx ? actx.id : null, errors: articleErrors });
      const inner0 = await evalIn(`(() => {
        const card = document.querySelector('#ov-start .card'); const cr = card.getBoundingClientRect();
        const btn = document.getElementById('btn-start').getBoundingClientRect();
        return {
          vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
          card: { t: +cr.top.toFixed(1), b: +cr.bottom.toFixed(1), l: +cr.left.toFixed(1), r: +cr.right.toFixed(1), sh: card.scrollHeight, ch: card.clientHeight },
          btn: { t: +btn.top.toFixed(1), b: +btn.bottom.toFixed(1), l: +btn.left.toFixed(1), r: +btn.right.toFixed(1), w: +btn.width.toFixed(1), h: +btn.height.toFixed(1) },
          hintText: document.getElementById('hud-hint').textContent,
          shortHint: (() => { const el = document.querySelector('#ov-start .short-hint'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { display: cs.display, text: el.textContent.replace(/\s+/g, ' ').trim(), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1) }; })(),
          controlsDisplay: getComputedStyle(document.querySelector('#ov-start .controls')).display,
        };
      })()`);
      check(`article/${label}: iframe viewport is 620px high with no clipping or internal scroll`, Math.abs(inner0.vh - 620) <= 1 && inner0.sw <= inner0.vw + 1 && inner0.sh <= inner0.vh + 1, { vw: inner0.vw, vh: inner0.vh, sw: inner0.sw, sh: inner0.sh });
      check(`article/${label}: start card and Start button fit inside the 620px iframe`, inner0.card.t >= -1 && inner0.card.b <= inner0.vh + 1 && inner0.card.l >= -1 && inner0.card.r <= inner0.vw + 1 && inner0.card.sh <= inner0.card.ch + 1 && inner0.btn.t >= 0 && inner0.btn.b <= inner0.vh + 1, { card: inner0.card, btn: inner0.btn });
      check(`article/${label}: one-line HUD instructions visible inside iframe`, inner0.hintText.length > 10, inner0.hintText);
      check(`article/${label}: Start button touch target >= 44px high and >= 140px wide inside the 620px iframe`, inner0.btn.h >= 44 && inner0.btn.w >= 140, inner0.btn);
      // Click/tap Start inside the iframe at real coordinates.
      const startLocal = await evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const gx = parentInfo.iframe.left + startLocal.x, gy = parentInfo.iframe.top + startLocal.y;
      if (vp.touch) await tapAt(gx, gy); else await mouseClickAt(gx, gy);
      const running = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return s.status === 'running' && s.time > 0.15 ? s : null; }, 8000, 120);
      check(`article/${label}: Start inside the sandboxed article iframe begins the run`, !!running, running ? { status: running.status, time: running.time } : await evalIn('window.__patchworkCove.getState()'));
      const innerRun = await evalIn(`(() => {
        const s = window.__patchworkCove.getState(); const px = window.__patchworkCove.probePixels();
        const q = (id) => document.getElementById(id);
        const vis = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 1 && r.height > 1; };
        const card = document.querySelector('#ov-start .card'); const cr = card.getBoundingClientRect();
        return { status: s.status, time: s.time, px, sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight, sh: document.documentElement.scrollHeight,
          touch: document.getElementById('game').classList.contains('touch'), joystick: vis(q('joystick')), boost: vis(q('btn-boost')),
          startHidden: document.getElementById('ov-start').hidden, startCardVisible: !document.getElementById('ov-start').hidden && getComputedStyle(document.getElementById('ov-start')).display !== 'none' };
      })()`);
      check(`article/${label}: game renders non-blank 3D pixels inside the article iframe`, innerRun.px.ok && innerRun.px.nonBlank > 0.5 && innerRun.px.distinctColors > 20, innerRun.px);
      check(`article/${label}: start overlay hidden while running, no overflow inside iframe`, innerRun.startHidden === true && innerRun.sw <= innerRun.vw + 1 && innerRun.sh <= innerRun.vh + 1, { startHidden: innerRun.startHidden, sw: innerRun.sw, vw: innerRun.vw, sh: innerRun.sh, vh: innerRun.vh });
      if (vp.touch) check(`article/${label}: touch joystick + BOOST visible inside the iframe`, innerRun.touch && innerRun.joystick && innerRun.boost, { touch: innerRun.touch, joystick: innerRun.joystick, boost: innerRun.boost });
      const innerControls = await evalIn(MEASURE_JS);
      checkTargets(`article/${label}`, innerControls, vp.touch ? ['btn-pause', 'btn-boost', 'joystick'] : ['btn-pause']);
      // Re-centre the embed and capture the article screenshot.
      await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); f.scrollIntoView({ block: 'center' }); return true; })()`);
      await sleep(350);
      await screenshot(`article-${label}`);
      // End overlay inside the 620px article iframe: Play again fits and is clickable.
      const articleEnd = await evalIn(`(() => {
        const g = window.__patchworkCove; g.restart(20270101); g.setInput({ x: 0, y: 0, boost: false }); g.step(3600);
        const card = document.querySelector('#ov-end .card'); const cr = card.getBoundingClientRect();
        const btn = document.getElementById('btn-restart').getBoundingClientRect();
        return { status: g.getState().status, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, card: { t: +cr.top.toFixed(1), b: +cr.bottom.toFixed(1), l: +cr.left.toFixed(1), r: +cr.right.toFixed(1), sh: card.scrollHeight, ch: card.clientHeight }, btn: { t: +btn.top.toFixed(1), b: +btn.bottom.toFixed(1), l: +btn.left.toFixed(1), r: +btn.right.toFixed(1), w: +btn.width.toFixed(1), h: +btn.height.toFixed(1) } };
      })()`);
      check(`article/${label}: End overlay Play again fits inside the 620px iframe without scrolling`, articleEnd.status === 'ended' && articleEnd.card.t >= 0 && articleEnd.card.b <= articleEnd.vh + 1 && articleEnd.card.l >= 0 && articleEnd.card.r <= articleEnd.vw + 1 && articleEnd.card.sh <= articleEnd.card.ch + 1 && articleEnd.btn.t >= articleEnd.card.t && articleEnd.btn.b <= articleEnd.card.b && articleEnd.btn.t >= 0 && articleEnd.btn.b <= articleEnd.vh + 1 && articleEnd.btn.h >= 44 && articleEnd.btn.w >= 140, articleEnd);
      const frameNow = await evaluate(`(() => { const r = document.querySelector('.d7-embed-figure iframe').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
      const playX = frameNow.left + articleEnd.btn.l + articleEnd.btn.w / 2, playY = frameNow.top + articleEnd.btn.t + articleEnd.btn.h / 2;
      if (vp.touch) await tapAt(playX, playY); else await mouseClickAt(playX, playY);
      const articleRestart = await waitFor(async () => { const s = await evalIn('window.__patchworkCove.getState()'); return s.status === 'running' && s.banked === 0 ? s : null; }, 4000, 100);
      check(`article/${label}: Play again clickable inside the article iframe`, !!articleRestart, articleRestart ? { status: articleRestart.status, time: articleRestart.time } : null);
      const parentAfter = await evaluate(`({ sw: document.documentElement.scrollWidth, vw: innerWidth, theme: document.documentElement.dataset.theme })`);
      check(`article/${label}: page has no horizontal overflow after starting the game`, parentAfter.sw <= parentAfter.vw + 1 && parentAfter.theme === theme, parentAfter);
      const allReqs = [...current.requests, ...articleReqs];
      const embedReq = allReqs.some((u) => u === `${siteBase}/embeds/patchwork-cove.html`);
      const foreignLocal = allReqs.filter((u) => u.startsWith('http://127.0.0.1') && !u.startsWith(siteBase));
      const badEmbed = articleReqs.filter((u) => !u.startsWith('data:') && !u.includes('/embeds/patchwork-cove.html'));
      check(`article/${label}: game embed loaded from local site with no foreign local requests`, embedReq && foreignLocal.length === 0 && badEmbed.length === 0, { embedReq, foreignLocal, badEmbed, reqCount: allReqs.length });
      check(`article/${label}: no console errors inside the game iframe`, articleErrors.length === 0, articleErrors.join(' | '));
      try { await cdp.send('Target.detachFromTarget', { sessionId: articleSession }); } catch {}
      articleSession = null;
      await sleep(200);
    }
  }
  try { siteServer.close(); } catch {}
  siteServer = null;

  results.elapsedMs = Date.now() - START_MS;
  results.summary = {
    checks: results.checks.length,
    passed: results.checks.filter((c) => c.ok).length,
    screenshots: results.screenshots.length,
    pixels: results.pixels,
    rampRun: results.rampRun,
    keyboardDrive: results.keyboardDrive,
    notes: results.notes,
  };
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`QA_OK ${results.summary.passed}/${results.summary.checks} checks, ${results.summary.screenshots} screenshots in ${results.elapsedMs}ms`);
  console.log(`Artifacts: ${OUT}`);
  cleanup();
  process.exit(0);
}

main().catch((err) => { fail(err && err.stack ? err.stack : String(err)); });
