#!/usr/bin/env node
// Focused QA for production-only, consent-gated GA4 on teddymacn-hugo.
// Usage: node tools/qa/analytics-consent-qa.mjs [--hugo <bin>] [--out <dir>] [--previews <dir>] [--timeout-ms <n>] [--keep-temp]
// Builds a production site (--environment production, https://teddyma.cn/), a development site
// (--environment development, https://teddyma.cn/) and a production/localhost site, then drives
// headless Chrome with all GA network requests intercepted and stubbed (no real GA traffic).
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, cpSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DEFAULT = resolve(SCRIPT_DIR, '../..');
function arg(name, fallback) {
  const eq = process.argv.find(a => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);
if (flag('help')) {
  console.log('Usage: node tools/qa/analytics-consent-qa.mjs [--hugo <bin>] [--out <dir>] [--previews <dir>] [--timeout-ms <n>] [--keep-temp]');
  process.exit(0);
}
const REPO = resolve(arg('repo', REPO_DEFAULT));
const OUT = resolve(arg('out', join(tmpdir(), 'teddymacn-analytics-qa')));
const PREVIEWS = resolve(arg('previews', join(OUT, 'previews')));
const TIMEOUT_MS = Number(arg('timeout-ms', 180000));
const KEEP_TEMP = flag('keep-temp');
const START_MS = Date.now();
const GA4_ID = 'G-SLCK6YMRMX';
const GTAG_URL = `https://www.googletagmanager.com/gtm.js?id=${GA4_ID}`;
const CONSENT_KEY = 'teddyma-analytics-consent';
mkdirSync(OUT, { recursive: true });
mkdirSync(PREVIEWS, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'teddymacn-analytics-qa-'));
const SRC = join(TMP, 'src');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let chrome = null;
let ws = null;
let profile = null;
let servers = [];
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  for (const srv of servers) { try { srv.close(); } catch {} }
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  if (!KEEP_TEMP) { try { rmSync(TMP, { recursive: true, force: true }); } catch {} }
}
function finish(code) {
  cleanup();
  process.exit(code);
}
function writeFailure(error) {
  try { writeFileSync(join(OUT, 'results.json'), JSON.stringify({ ok: false, error: String(error), elapsedMs: Date.now() - START_MS }, null, 2)); } catch {}
}
function fatal(err) {
  console.error('FATAL', err && err.stack ? err.stack : err);
  writeFailure(err);
  finish(3);
}
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
process.on('SIGINT', () => { writeFailure('SIGINT'); finish(130); });
process.on('SIGTERM', () => { writeFailure('SIGTERM'); finish(143); });
const timeoutTimer = setTimeout(() => {
  const msg = `analytics QA timeout after ${TIMEOUT_MS}ms`;
  console.error('QA_TIMEOUT', msg);
  writeFailure(msg);
  finish(124);
}, TIMEOUT_MS);
timeoutTimer.unref && timeoutTimer.unref();

try {
  const pids = execFileSync('pgrep', ['-f', 'teddymacn-qa-chrome-'], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean);
  for (const pid of pids) { try { process.kill(Number(pid), 'SIGKILL'); } catch {} }
} catch {}

function findHugo() {
  const candidates = [];
  if (arg('hugo', process.env.HUGO_BIN)) candidates.push(arg('hugo', process.env.HUGO_BIN));
  candidates.push('hugo');
  for (const c of candidates) {
    try {
      const v = execFileSync(c, ['version'], { encoding: 'utf8' }).trim();
      if (v.includes('v0.156.0')) return c;
    } catch {}
  }
  throw new Error('Hugo 0.156.0 is required (matches .github/workflows/gh-pages.yaml). Set HUGO_BIN=/path/to/hugo-0.156.0 or pass --hugo <bin>.');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
function startStaticServer(root) {
  return new Promise((resolveP, rejectP) => {
    const srv = http.createServer((req, res) => {
      try {
        let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        let file = join(root, pathname);
        if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
        let isDir = false;
        try { isDir = statSync(file).isDirectory(); } catch {}
        if (isDir && !pathname.endsWith('/')) { res.writeHead(301, { location: pathname + '/' }); return res.end(); }
        if (isDir) file = join(file, 'index.html');
        if (!existsSync(file)) { res.writeHead(404); return res.end('not found'); }
        const data = readFileSync(file);
        res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
        res.end(data);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => { servers.push(srv); resolveP(srv); });
  });
}
function copyRepo(dest) {
  mkdirSync(dest, { recursive: true });
  cpSync(REPO, dest, {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(REPO.length + 1);
      if (!rel) return true;
      const first = rel.split('/')[0];
      if (['.git', 'public', 'resources', 'node_modules', '.qa', 'screenshots', 'live-screenshots', 'preview-screenshots', '.hugo_build.lock'].includes(first)) return false;
      return true;
    },
  });
}
function runHugo(hugo, args, cwd) {
  const r = spawnSync(hugo, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`hugo build failed (${args.join(' ')}): ${r.stderr || r.stdout}`);
}

const errors = [];
const checks = {};
function check(condition, message) {
  if (!condition) errors.push(message);
  return !!condition;
}

console.error(`[analytics-qa] repo=${REPO} out=${OUT} previews=${PREVIEWS}`);
const hugo = findHugo();
copyRepo(SRC);
const PROD_PUBLIC = join(TMP, 'prod-public');
const DEV_PUBLIC = join(TMP, 'dev-public');
const PRODLOCAL_PUBLIC = join(TMP, 'prodlocal-public');
runHugo(hugo, ['--gc', '--environment', 'production', '-b', 'https://teddyma.cn/', '--destination', PROD_PUBLIC, '--cacheDir', join(TMP, 'cache-prod')], SRC);
runHugo(hugo, ['--gc', '--environment', 'development', '-b', 'https://teddyma.cn/', '--destination', DEV_PUBLIC, '--cacheDir', join(TMP, 'cache-dev')], SRC);
runHugo(hugo, ['--gc', '--environment', 'production', '-b', 'http://localhost:1313/', '--destination', PRODLOCAL_PUBLIC, '--cacheDir', join(TMP, 'cache-prodlocal')], SRC);

const prodSrv = await startStaticServer(PROD_PUBLIC);
const devSrv = await startStaticServer(DEV_PUBLIC);
const prodLocalSrv = await startStaticServer(PRODLOCAL_PUBLIC);
const PROD = `http://127.0.0.1:${prodSrv.address().port}`;
const DEV = `http://127.0.0.1:${devSrv.address().port}`;
const PRODLOCAL = `http://127.0.0.1:${prodLocalSrv.address().port}`;

function readBuilt(root, relPath) {
  const p = join(root, relPath, 'index.html');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

// ---------- 1. Static build gating and markup checks ----------
checks.static = {};
const prodPages = [
  ['home', '/'],
  ['article', '/blogs/beyond-agent-design-patterns/'],
  ['archives', '/archives/'],
  ['search', '/search/'],
];
for (const [label, path] of prodPages) {
  const html = readBuilt(PROD_PUBLIC, path);
  const rec = {
    idCount: countOccurrences(html, GA4_ID),
    hasConsentLayer: html.includes('data-consent-layer'),
    hasBannerDialog: /role="?dialog"?/.test(html) && html.includes('data-consent-banner'),
    hasFooterSettings: html.includes('data-consent-open') && html.includes('Privacy settings'),
    staticGtagScripts: (html.match(/<script[^>]+googletagmanager\.com[^>]*>/g) || []).length,
    staticGtmScripts: (html.match(/<script[^>]+gtag\/js[^>]*>/g) || []).length,
    hasGtmEndpoint: html.includes('https://www.googletagmanager.com/gtm.js?id='),
    hasGtagConfigCall: /gtag\(['"]config['"]/.test(html),
  };
  checks.static[`prod_${label}`] = rec;
  check(rec.idCount === 1, `prod ${label}: expected exact GA4 ID once in HTML, got ${rec.idCount}`);
  check(rec.hasConsentLayer && rec.hasBannerDialog, `prod ${label}: consent dialog markup missing`);
  check(rec.hasFooterSettings, `prod ${label}: footer Privacy settings control missing`);
  check(rec.staticGtagScripts === 0 && rec.staticGtmScripts === 0, `prod ${label}: static gtag script tag found before consent`);
  check(rec.hasGtmEndpoint, `prod ${label}: gtm.js endpoint missing from shared loader`);
  check(!rec.hasGtagConfigCall, `prod ${label}: deprecated gtag('config') call found`);
}
for (const [label, root] of [['development', DEV_PUBLIC], ['production_localhost', PRODLOCAL_PUBLIC]]) {
  const html = readBuilt(root, '/');
  const rec = {
    idCount: countOccurrences(html, GA4_ID),
    hasConsentLayer: html.includes('data-consent-layer'),
    hasFooterSettings: html.includes('data-consent-open'),
    gtmMentions: countOccurrences(html, 'googletagmanager.com'),
  };
  checks.static[label] = rec;
  check(rec.idCount === 0 && rec.gtmMentions === 0, `${label} build: GA4 ID/URL emitted in preview build`);
  check(!rec.hasConsentLayer && !rec.hasFooterSettings, `${label} build: consent UI emitted in preview build`);
}

// ---------- 2. Browser tests with intercepted GA network ----------
profile = mkdtempSync(join(tmpdir(), 'teddymacn-qa-chrome-'));
chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
async function getTarget() {
  let port = null;
  for (let i = 0; i < 100; i++) {
    try {
      const f = join(profile, 'DevToolsActivePort');
      if (existsSync(f)) { const lines = readFileSync(f, 'utf8').trim().split(/\r?\n/); if (lines[0]) { port = Number(lines[0]); break; } }
    } catch {}
    await sleep(100);
  }
  if (!port) throw new Error('Chrome did not expose DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p) return p; } catch {}
    await sleep(150);
  }
  throw new Error('Chrome did not start');
}

const gaRequests = [];
const gaResponses = [];
const gaPaused = [];
const gaFailures = [];
const requestUrlById = new Map();
function isGaUrl(url) {
  return /googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|googlesyndication\.com|googleadservices\.com/i.test(url);
}
function resetGaNetwork() {
  gaRequests.length = 0;
  gaResponses.length = 0;
  gaPaused.length = 0;
  gaFailures.length = 0;
}
async function waitFor(predicate, timeout = 8000, interval = 100) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return true;
    await sleep(interval);
  }
  return predicate();
}
function collectRequests() {
  return gaRequests.filter(r => /\/g\/collect/i.test(r.url) || (/google-analytics\.com/i.test(r.url) && /collect/i.test(r.url)));
}
function gtmResponses() {
  return gaResponses.filter(r => r.url === GTAG_URL || r.url.startsWith(GTAG_URL + '&'));
}
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.waiters = []; this.handlers = new Map();
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method) {
        if (this.handlers.has(m.method)) {
          for (const fn of this.handlers.get(m.method)) Promise.resolve(fn(m.params)).catch(() => {});
        }
        if (this.waiters.length) {
          const remaining = [];
          for (const w of this.waiters) {
            if (w.method === m.method) w.resolve(m.params); else remaining.push(w);
          }
          this.waiters = remaining;
        }
      }
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) this.waiters.splice(i, 1); reject(new Error('timeout waiting ' + method)); }, timeout);
    });
  }
}

const target = await getTarget();
ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
const cdp = new CDP(ws);
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');
await cdp.send('Network.enable');
await cdp.send('Fetch.enable', {
  patterns: [
    { urlPattern: '*://*.googletagmanager.com/*', requestStage: 'Request' },
    { urlPattern: '*://*.google-analytics.com/*', requestStage: 'Request' },
    { urlPattern: '*://*.analytics.google.com/*', requestStage: 'Request' },
    { urlPattern: '*://*.doubleclick.net/*', requestStage: 'Request' },
    { urlPattern: '*://*.googlesyndication.com/*', requestStage: 'Request' },
    { urlPattern: '*://*.googleadservices.com/*', requestStage: 'Request' },
  ],
});
// Observe real network requests: Fetch pauses GA requests and continues them to the real endpoint,
// while Network events capture the real response status and actual GA collect request.
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request.url;
  requestUrlById.set(params.requestId, url);
  if (isGaUrl(url)) gaRequests.push({ url, method: params.request.method, requestId: params.requestId, at: Date.now() });
});
cdp.on('Network.responseReceived', (params) => {
  const url = params.response.url;
  if (isGaUrl(url)) gaResponses.push({ url, status: params.response.status, mimeType: params.response.mimeType, requestId: params.requestId });
});
cdp.on('Network.loadingFailed', (params) => {
  const url = requestUrlById.get(params.requestId) || '';
  if (isGaUrl(url)) gaFailures.push({ url, errorText: params.errorText, blockedReason: params.blockedReason || null });
});
cdp.on('Fetch.requestPaused', async (params) => {
  const url = params.request.url;
  gaPaused.push({ url, at: Date.now() });
  try { await cdp.send('Fetch.continueRequest', { requestId: params.requestId }); } catch (e) { gaFailures.push({ url, errorText: String(e) }); }
});

async function evaluate(expression) {
  const res = await Promise.race([
    cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('evaluate timeout: ' + expression.slice(0, 100))), 15000)),
  ]);
  if (res.exceptionDetails) throw new Error('JS exception: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  return res.result.value;
}
async function setViewport(width, height, mobile = false, dpr = 1) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
}
async function navigate(url) {
  const loaded = cdp.waitEvent('Page.loadEventFired', 20000).catch(() => {});
  await cdp.send('Page.navigate', { url });
  await loaded;
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate('document.readyState') === 'complete') break; } catch {}
    await sleep(30);
  }
  await evaluate('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 80)))');
  await sleep(120);
}
async function reload() {
  const loaded = cdp.waitEvent('Page.loadEventFired', 20000).catch(() => {});
  await cdp.send('Page.reload', { ignoreCache: true });
  await loaded;
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate('document.readyState') === 'complete') break; } catch {}
    await sleep(30);
  }
  await evaluate('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 80)))');
  await sleep(150);
}
async function pressKey(key, code, vk, modifiers = 0) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(60);
}
async function clearConsent() {
  await evaluate(`localStorage.removeItem(${JSON.stringify(CONSENT_KEY)})`);
}
async function setTheme(theme) {
  await evaluate(`localStorage.setItem('pref-theme', ${JSON.stringify(theme)})`);
}
async function screenshot(path) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path, Buffer.from(shot.data, 'base64'));
  return path;
}
function contrastRatio(rgb1, rgb2) {
  const lum = (rgb) => {
    const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return 0;
    const vals = [m[1], m[2], m[3]].map(v => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
  };
  const a = lum(rgb1), b = lum(rgb2);
  return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
}
const stateExpr = `(() => {
  const layer = document.querySelector('[data-consent-layer]');
  const banner = document.querySelector('[data-consent-banner]');
  const accept = document.querySelector('[data-consent-accept]');
  const reject = document.querySelector('[data-consent-reject]');
  const open = document.querySelector('[data-consent-open]');
  const script = document.querySelector('script[src*="googletagmanager.com"]');
  const style = (el) => el ? getComputedStyle(el) : null;
  const a = style(accept), r = style(reject), b = style(banner);
  const dl = Array.from(window.dataLayer || []).map(x => Array.from(x).map(v => (v instanceof Date ? String(v) : v)));
  const config = dl.find(x => x[0] === 'config') || null;
  return {
    visible: !!(layer && !layer.hidden && banner && getComputedStyle(layer).display !== 'none' && banner.getBoundingClientRect().height > 0),
    bannerRole: banner ? banner.getAttribute('role') : null,
    ariaLabelledby: banner ? banner.getAttribute('aria-labelledby') : null,
    ariaDescribedby: banner ? banner.getAttribute('aria-describedby') : null,
    title: document.getElementById('analytics-consent-title') ? document.getElementById('analytics-consent-title').textContent.trim() : null,
    status: document.querySelector('[data-consent-status]') ? document.querySelector('[data-consent-status]').textContent.trim() : null,
    focusInsideBanner: !!(banner && document.activeElement && banner.contains(document.activeElement)),
    activeTag: document.activeElement ? document.activeElement.tagName : null,
    activeIsOpen: !!(open && document.activeElement === open),
    accept: accept ? { text: accept.textContent.trim(), bg: a.backgroundColor, color: a.color, border: a.borderColor, fontSize: a.fontSize, fontWeight: a.fontWeight, w: Math.round(accept.getBoundingClientRect().width), h: Math.round(accept.getBoundingClientRect().height) } : null,
    reject: reject ? { text: reject.textContent.trim(), bg: r.backgroundColor, color: r.color, border: r.borderColor, fontSize: r.fontSize, fontWeight: r.fontWeight, w: Math.round(reject.getBoundingClientRect().width), h: Math.round(reject.getBoundingClientRect().height) } : null,
    bannerStyle: banner ? { bg: b.backgroundColor, color: b.color, border: b.borderColor } : null,
    descColor: document.querySelector('.consent-desc') ? getComputedStyle(document.querySelector('.consent-desc')).color : null,
    stored: (() => { try { return localStorage.getItem(${JSON.stringify(CONSENT_KEY)}); } catch (e) { return null; } })(),
    scriptCount: document.querySelectorAll('script[src*="googletagmanager.com"]').length,
    scriptSrc: script ? script.src : null,
    gaDisable: window['ga-disable-${GA4_ID}'],
    dataLayerLength: (window.dataLayer || []).length,
    dataLayerCommands: dl.map(x => x[0]),
    configCall: config ? { id: config[1], options: config[2] || null } : null,
    eventCommands: dl.filter(x => x[0] === 'event').length,
    idCount: (document.documentElement.innerHTML.match(/${GA4_ID}/g) || []).length,
    footerButton: open ? { tag: open.tagName, text: open.textContent.trim(), ariaHaspopup: open.getAttribute('aria-haspopup'), ariaControls: open.getAttribute('aria-controls') } : null,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    theme: document.documentElement.dataset.theme,
  };
})()`;

async function waitGaOptIn() {
  const gtmOk = await waitFor(() => gtmResponses().some(r => r.status === 200), 8000);
  const collectOk = await waitFor(() => collectRequests().length > 0, 8000);
  await sleep(150);
  return { gtmOk, collectOk };
}
function networkSnapshot() {
  return {
    requests: gaRequests.map(r => ({ url: r.url, method: r.method })),
    responses: gaResponses.map(r => ({ url: r.url, status: r.status, mimeType: r.mimeType })),
    paused: gaPaused.map(r => r.url),
    failures: gaFailures.slice(),
  };
}
function checkGaLoaded(message) {
  const gtmOk = gtmResponses().some(r => r.status === 200);
  const collects = collectRequests();
  check(gtmOk, `${message}: real gtm.js endpoint did not load with HTTP 200 (${JSON.stringify(networkSnapshot())})`);
  check(collects.length > 0, `${message}: no actual GA collect request observed (${JSON.stringify(networkSnapshot())})`);
  check(collects.some(r => r.url.includes(`tid=${GA4_ID}`)), `${message}: GA collect request did not include tid=${GA4_ID} (${JSON.stringify(collects.map(r => r.url))})`);
  check(collects.some(r => r.url.includes('en=page_view')), `${message}: GA collect request did not include en=page_view (${JSON.stringify(collects.map(r => r.url))})`);
  check(!gaRequests.some(r => /\/gtag\/js/i.test(r.url)), `${message}: deprecated gtag/js endpoint requested`);
}

// 2a. Production home fresh visit, keyboard, opt-in, reload, withdrawal.
await setViewport(1440, 900, false, 1);
await navigate(PROD + '/');
await clearConsent();
resetGaNetwork();
await reload();
let s = await evaluate(stateExpr);
checks.freshHome = s;
check(s.visible, 'fresh home: consent banner not visible');
check(s.bannerRole === 'dialog' && s.ariaLabelledby && s.ariaDescribedby, 'fresh home: dialog semantics/aria labels missing');
check(s.focusInsideBanner, 'fresh home: focus not moved into consent dialog');
check(s.accept && s.reject, 'fresh home: accept/reject buttons missing');
check(s.accept && s.reject && s.accept.bg === s.reject.bg && s.accept.color === s.reject.color && s.accept.border === s.reject.border && s.accept.fontSize === s.reject.fontSize && s.accept.fontWeight === s.reject.fontWeight && Math.abs(s.accept.w - s.reject.w) <= 2 && Math.abs(s.accept.h - s.reject.h) <= 2, 'fresh home: accept/reject not equally prominent');
check(s.scriptCount === 0 && s.dataLayerLength === 0, 'fresh home: GA loaded before consent');
check(gaRequests.length === 0 && gaPaused.length === 0, 'fresh home: GA network request before consent: ' + JSON.stringify(networkSnapshot()));
check(s.stored === null, 'fresh home: consent stored before choice');
check(s.idCount === 1, `fresh home: expected GA4 ID once in DOM, got ${s.idCount}`);
check(s.footerButton && s.footerButton.tag === 'BUTTON' && s.footerButton.text === 'Privacy settings' && s.footerButton.ariaHaspopup === 'dialog', 'fresh home: footer Privacy settings button missing/inaccessible');
check(!s.overflow, 'fresh home: horizontal overflow with consent banner');
// Keyboard: Tab cycles close -> accept -> reject; Escape hides and restores focus to footer button.
let activeAfterTab = [];
for (let i = 0; i < 3; i++) {
  await pressKey('Tab', 'Tab', 9);
  activeAfterTab.push(await evaluate(`(() => { const a = document.activeElement; return a ? (a.getAttribute('data-consent-close') !== null ? 'close' : a.hasAttribute('data-consent-accept') ? 'accept' : a.hasAttribute('data-consent-reject') ? 'reject' : a.tagName) : null; })()`));
}
checks.keyboardTabOrder = activeAfterTab;
await pressKey('Escape', 'Escape', 27);
let escState = await evaluate(stateExpr);
check(!escState.visible && escState.activeIsOpen && escState.stored === null, 'fresh home: Escape should hide banner without storing choice and restore footer focus');
await evaluate(`document.querySelector('[data-consent-open]').click()`);
await sleep(100);
s = await evaluate(stateExpr);
check(s.visible && s.focusInsideBanner, 'fresh home: footer Privacy settings did not reopen dialog');
// Accept: real gtm.js endpoint must load and send an actual GA collect request.
resetGaNetwork();
await evaluate(`document.querySelector('[data-consent-accept]').click()`);
const acceptNet = await waitGaOptIn();
s = await evaluate(stateExpr);
checks.afterAccept = s;
checks.afterAcceptNetwork = { ...networkSnapshot(), gtmOk: acceptNet.gtmOk, collectOk: acceptNet.collectOk };
check(s.stored === 'granted', 'accept: choice not persisted as granted');
check(!s.visible, 'accept: banner still visible');
check(s.scriptCount === 1 && s.scriptSrc === GTAG_URL, `accept: expected one gtm script ${GTAG_URL}, got ${s.scriptCount} ${s.scriptSrc}`);
check(s.dataLayerCommands.includes('js'), 'accept: gtag js command missing from dataLayer');
check(s.gaDisable !== true, 'accept: ga-disable flag set while accepted');
check(s.eventCommands === 0, 'accept: custom event commands must not be sent');
checkGaLoaded('accept');
// Reload preserves choice and loads GA once.
resetGaNetwork();
await reload();
const reloadNet = await waitGaOptIn();
s = await evaluate(stateExpr);
checks.afterAcceptReload = s;
checks.afterAcceptReloadNetwork = { ...networkSnapshot(), gtmOk: reloadNet.gtmOk, collectOk: reloadNet.collectOk };
check(s.stored === 'granted' && !s.visible, 'reload after accept: choice not preserved');
check(s.scriptCount === 1, 'reload after accept: GA script count not one');
checkGaLoaded('reload after accept');
// Reopen via footer, withdraw via Reject.
await evaluate(`document.querySelector('[data-consent-open]').click()`);
await sleep(100);
s = await evaluate(stateExpr);
check(s.visible && /accepted/i.test(s.status || ''), 'reopen settings: accepted status not shown');
const beforeWithdrawRequests = gaRequests.length;
const beforeWithdrawResponses = gaResponses.length;
await evaluate(`document.querySelector('[data-consent-reject]').click()`);
await sleep(800);
s = await evaluate(stateExpr);
checks.afterWithdraw = s;
check(s.stored === 'denied' && !s.visible, 'withdraw: choice not persisted as denied');
check(s.scriptCount === 0, 'withdraw: gtm script still present');
check(s.gaDisable === true, 'withdraw: ga-disable flag not set');
check(gaRequests.length === beforeWithdrawRequests && gaResponses.length === beforeWithdrawResponses, 'withdraw: new GA request after withdrawing on current page: ' + JSON.stringify(networkSnapshot()));
// Reload after withdrawal: no GA load/request.
resetGaNetwork();
await reload();
await sleep(500);
s = await evaluate(stateExpr);
checks.afterWithdrawReload = s;
checks.afterWithdrawReloadNetwork = networkSnapshot();
check(s.stored === 'denied' && !s.visible, 'reload after withdraw: banner should stay hidden');
check(s.scriptCount === 0 && s.dataLayerLength === 0, 'reload after withdraw: GA loaded');
check(gaRequests.length === 0 && gaPaused.length === 0, 'reload after withdraw: GA network request emitted: ' + JSON.stringify(networkSnapshot()));
// Reopen rejected settings, Escape closes and restores focus, then Accept re-enables GA.
await evaluate(`document.querySelector('[data-consent-open]').click()`);
await sleep(100);
s = await evaluate(stateExpr);
check(s.visible && /rejected/i.test(s.status || ''), 'reopen rejected settings: rejected status not shown');
await pressKey('Escape', 'Escape', 27);
s = await evaluate(stateExpr);
check(!s.visible && s.activeIsOpen, 'reopen rejected settings: Escape did not close/restore focus');
resetGaNetwork();
await evaluate(`document.querySelector('[data-consent-open]').click()`);
await sleep(80);
await evaluate(`document.querySelector('[data-consent-accept]').click()`);
await waitGaOptIn();
s = await evaluate(stateExpr);
checks.reAcceptNetwork = networkSnapshot();
check(s.stored === 'granted' && s.scriptCount === 1, 're-accept after withdrawal failed');
checkGaLoaded('re-accept after withdrawal');

// 2b. Fresh rejection path.
await clearConsent();
resetGaNetwork();
await reload();
s = await evaluate(stateExpr);
check(s.visible, 'fresh reject: banner not visible');
await evaluate(`document.querySelector('[data-consent-reject]').click()`);
await sleep(500);
s = await evaluate(stateExpr);
checks.freshReject = s;
check(s.stored === 'denied' && !s.visible, 'fresh reject: choice not stored');
check(s.scriptCount === 0 && s.dataLayerLength === 0, 'fresh reject: GA loaded');
check(gaRequests.length === 0 && gaPaused.length === 0, 'fresh reject: GA requests emitted: ' + JSON.stringify(networkSnapshot()));
resetGaNetwork();
await reload();
await sleep(400);
s = await evaluate(stateExpr);
check(s.stored === 'denied' && !s.visible && s.scriptCount === 0 && s.dataLayerLength === 0, 'fresh reject reload: state not preserved');
check(gaRequests.length === 0 && gaPaused.length === 0, 'fresh reject reload: GA requests emitted');

// 2c. Layout coverage: homepage, article, archives, search.
checks.layouts = {};
for (const [label, path] of prodPages) {
  await setViewport(1440, 900, false, 1);
  await navigate(PROD + path);
  await clearConsent();
  resetGaNetwork();
  await reload();
  s = await evaluate(stateExpr);
  checks.layouts[label] = { visible: s.visible, idCount: s.idCount, scriptCount: s.scriptCount, requests: gaRequests.length, footerButton: s.footerButton };
  check(s.visible && s.idCount === 1 && s.scriptCount === 0 && gaRequests.length === 0 && gaPaused.length === 0 && s.footerButton, `layout ${label}: consent gating/markup failed`);
}
// Accept on an article verifies real collect/page_view on an article layout.
await navigate(PROD + '/blogs/beyond-agent-design-patterns/');
await clearConsent();
resetGaNetwork();
await reload();
await evaluate(`document.querySelector('[data-consent-accept]').click()`);
await waitGaOptIn();
s = await evaluate(stateExpr);
checks.articleAccept = s;
checks.articleAcceptNetwork = networkSnapshot();
check(s.stored === 'granted' && s.scriptCount === 1, 'article accept: script state failed');
checkGaLoaded('article accept');

// 2d. Preview builds: development env and production/localhost emit zero consent/GA and requests.
for (const [label, base] of [['development', DEV], ['production_localhost', PRODLOCAL]]) {
  await navigate(base + '/');
  await clearConsent();
  resetGaNetwork();
  await reload();
  await sleep(300);
  s = await evaluate(stateExpr);
  const html = await evaluate('document.documentElement.innerHTML');
  checks[`preview_${label}`] = { visible: s.visible, scriptCount: s.scriptCount, requests: gaRequests.length, paused: gaPaused.length, hasId: html.includes(GA4_ID), hasFooterButton: !!s.footerButton };
  check(!s.visible && s.scriptCount === 0 && gaRequests.length === 0 && gaPaused.length === 0 && !html.includes(GA4_ID) && !s.footerButton, `preview ${label}: consent/GA emitted`);
}

// 2e. Preview screenshots (desktop/mobile, light/dark) and contrast checks.
checks.previews = {};
for (const [name, width, height, mobile, theme] of [
  ['consent-desktop-light.png', 1440, 900, false, 'light'],
  ['consent-desktop-dark.png', 1440, 900, false, 'dark'],
  ['consent-mobile-light.png', 390, 844, true, 'light'],
  ['consent-mobile-dark.png', 390, 844, true, 'dark'],
]) {
  await setViewport(width, height, mobile, 1);
  await navigate(PROD + '/robots.txt');
  await clearConsent();
  await setTheme(theme);
  resetGaNetwork();
  await navigate(PROD + '/');
  await evaluate(`window.scrollTo(0, 0)`);
  await sleep(250);
  s = await evaluate(stateExpr);
  check(s.visible && s.theme === theme && !s.overflow, `preview ${name}: banner/theme/overflow check failed`);
  check(gaRequests.length === 0 && gaPaused.length === 0, `preview ${name}: GA request emitted before consent`);
  const ratioText = contrastRatio(s.bannerStyle.color, s.bannerStyle.bg);
  const ratioMuted = contrastRatio(s.descColor, s.bannerStyle.bg);
  const ratioBtn = contrastRatio(s.accept.color, s.accept.bg);
  check(ratioText >= 4.5 && ratioMuted >= 4.5 && ratioBtn >= 4.5, `preview ${name}: insufficient contrast ${ratioText}/${ratioMuted}/${ratioBtn}`);
  const path = await screenshot(join(PREVIEWS, name));
  checks.previews[name] = { file: path, viewport: `${width}x${height}`, theme, contrast: { text: ratioText, muted: ratioMuted, button: ratioBtn }, acceptEqualsReject: s.accept.bg === s.reject.bg && s.accept.color === s.reject.color };
}

// Restore light theme / clear consent for cleanliness.
await setViewport(1440, 900, false, 1);
await navigate(PROD + '/robots.txt');
await clearConsent();
await setTheme('light');

checks.gaRequestsDuringRun = gaRequests.map(r => r.url);
checks.network = networkSnapshot();
const results = {
  ok: errors.length === 0,
  elapsedMs: Date.now() - START_MS,
  hugo: execFileSync(hugo, ['version'], { encoding: 'utf8' }).trim(),
  checks,
  errors,
};
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ ok: results.ok, elapsedMs: results.elapsedMs, errors, previews: checks.previews, static: checks.static, layouts: checks.layouts }, null, 2));
console.error(`[analytics-qa] ${errors.length ? 'FAILED' : 'OK'} in ${Date.now() - START_MS}ms`);
clearTimeout(timeoutTimer);
finish(errors.length ? 2 : 0);
