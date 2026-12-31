#!/usr/bin/env node
// Tiered visual QA for teddymacn-hugo (Hugo 0.156.0, matching GitHub Pages).
// Usage: node tools/qa/visual-qa.mjs --tier smoke|full [--out <dir>] [--repo <path>] [--timeout-ms <n>] [--hugo <bin>] [--keep-temp]
// Smoke: 4 screenshots + core overflow/alignment/theme/a11y checks (target <30s, hard cap 120s).
// Full: 32 screenshots + 102 responsive measurements + behavior/parity/accessibility gate (hard cap 300s).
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
  console.log('Usage: node tools/qa/visual-qa.mjs --tier smoke|full [--out <dir>] [--repo <path>] [--timeout-ms <n>] [--hugo <bin>] [--keep-temp]');
  process.exit(0);
}
const TIER = arg('tier', 'smoke');
if (!['smoke', 'full'].includes(TIER)) { console.error('--tier must be smoke or full'); process.exit(2); }
const REPO = resolve(arg('repo', REPO_DEFAULT));
const OUT = resolve(arg('out', join(tmpdir(), 'teddymacn-qa', TIER)));
const TIMEOUT_MS = Number(arg('timeout-ms', TIER === 'smoke' ? 120000 : 300000));
const KEEP_TEMP = flag('keep-temp');
const START_MS = Date.now();
const SHOTS = join(OUT, 'screenshots');
mkdirSync(SHOTS, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), `teddymacn-qa-${TIER}-`));
const PROD_SRC = join(TMP, 'prod-src');
const FIX_SRC = join(TMP, 'fixture-src');
const PROD_PUBLIC = join(TMP, 'prod-public');
const FIX_PUBLIC = join(TMP, 'fixture-public');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let chrome = null;
let ws = null;
let srvProd = null;
let srvFix = null;
let profile = null;
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { srvProd && srvProd.close(); } catch {}
  try { srvFix && srvFix.close(); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  if (!KEEP_TEMP) { try { rmSync(TMP, { recursive: true, force: true }); } catch {} }
}
function finish(code) {
  cleanup();
  process.exit(code);
}
function writeFailure(error) {
  try {
    writeFileSync(join(OUT, 'results.json'), JSON.stringify({ tier: TIER, ok: false, error: String(error), elapsedMs: Date.now() - START_MS }, null, 2));
  } catch {}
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
  const msg = `QA timeout after ${TIMEOUT_MS}ms (tier ${TIER})`;
  console.error('QA_TIMEOUT', msg);
  writeFailure(msg);
  finish(124);
}, TIMEOUT_MS);
timeoutTimer.unref && timeoutTimer.unref();

// Kill only stale headless Chrome processes started by this tooling (never user browsers).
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

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webm': 'video/webm', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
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
        const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (m) {
            const start = m[1] ? Number(m[1]) : 0;
            const end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
            if (start <= end && start < data.length) {
              res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${data.length}`, 'content-length': end - start + 1, 'cache-control': 'no-store' });
              return res.end(data.subarray(start, end + 1));
            }
          }
        }
        res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': data.length, 'cache-control': 'no-store' });
        res.end(data);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => resolveP(srv));
  });
}
function overlayDir(src, dest) {
  for (const e of readdirSync(src)) cpSync(join(src, e), join(dest, e), { recursive: true, force: true });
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
function runHugo(hugo, cwd, baseURL, destination, cacheDir) {
  const r = spawnSync(hugo, ['--gc', '-b', baseURL, '--destination', destination, '--cacheDir', cacheDir], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`hugo build failed (${cwd}): ${r.stderr || r.stdout}`);
}

function prodContentInfo(repo) {
  const dir = join(repo, 'content/blogs');
  const archived = [], activeEntries = [], activeSlugs = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue;
    const md = entry.endsWith('.md') ? join(dir, entry) : join(dir, entry, 'index.md');
    if (!existsSync(md)) continue;
    const text = readFileSync(md, 'utf8');
    const fm = (text.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [, ''])[1];
    const slug = entry.replace(/\.md$/, '');
    if (/^\s*archived:\s*true\s*$/mi.test(fm)) archived.push(slug);
    else if (/^draft:\s*true\s*$/mi.test(fm)) continue; // top-level drafts are not built in production
    else { activeEntries.push(entry); activeSlugs.push(slug); }
  }
  return { archived, activeEntries, activeSlugs };
}
const PROD_INFO = prodContentInfo(REPO);

console.error(`[qa] tier=${TIER} repo=${REPO} out=${OUT} timeout=${TIMEOUT_MS}ms`);
const hugo = findHugo();
copyRepo(PROD_SRC);
cpSync(PROD_SRC, FIX_SRC, { recursive: true });
// The fixture build is a fixed-content overlay: archived production posts + 4 fixture posts only.
// Remove active production posts so fixture expectations stay stable as the blog gains posts.
for (const entry of PROD_INFO.activeEntries) rmSync(join(FIX_SRC, 'content/blogs', entry), { recursive: true, force: true });
overlayDir(join(REPO, 'tools/qa/fixtures/content/blogs'), join(FIX_SRC, 'content/blogs'));
mkdirSync(join(FIX_SRC, 'static/embeds'), { recursive: true });
overlayDir(join(REPO, 'tools/qa/fixtures/static/embeds'), join(FIX_SRC, 'static/embeds'));
srvProd = await startStaticServer(PROD_PUBLIC);
srvFix = await startStaticServer(FIX_PUBLIC);
const PROD = `http://127.0.0.1:${srvProd.address().port}`;
const FIX = `http://127.0.0.1:${srvFix.address().port}`;
runHugo(hugo, PROD_SRC, 'https://teddyma.cn/', PROD_PUBLIC, join(TMP, 'hugo-cache-prod'));
runHugo(hugo, FIX_SRC, `${FIX}/`, FIX_PUBLIC, join(TMP, 'hugo-cache-fixture'));
const BUILD_MS = Date.now() - START_MS;

profile = mkdtempSync(join(tmpdir(), 'teddymacn-qa-chrome-'));
chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; this.waiters = [];
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method) {
        this.events.push(m);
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
  send(method, params = {}, sessionId) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; this.ws.send(JSON.stringify(msg)); }); }
  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error('timeout waiting ' + method)); } }, timeout);
    });
  }
}

const target = await getTarget();
ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
const cdp = new CDP(ws);
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');
await cdp.send('DOM.enable');

async function evaluate(expression, contextId, sessionId) {
  const params = { expression, returnByValue: true, awaitPromise: true };
  if (contextId) params.contextId = contextId;
  const res = await Promise.race([
    cdp.send('Runtime.evaluate', params, sessionId),
    new Promise((_, rej) => setTimeout(() => rej(new Error('evaluate timeout: ' + expression.slice(0, 120).replace(/\s+/g, ' '))), 15000)),
  ]);
  if (res.exceptionDetails) throw new Error('JS exception: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  return res.result.value;
}
async function setViewport(width, height, mobile = false, dpr = 1) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
}
async function navigate(url) {
  cdp.events = [];
  const loaded = cdp.waitEvent('Page.loadEventFired', 20000).catch(() => {});
  await cdp.send('Page.navigate', { url });
  await loaded;
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate('document.readyState') === 'complete') break; } catch {}
    await sleep(40);
  }
  await evaluate('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 120)))');
}
async function reload() {
  const loaded = cdp.waitEvent('Page.loadEventFired', 20000).catch(() => {});
  await cdp.send('Page.reload', { ignoreCache: true });
  await loaded;
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate('document.readyState') === 'complete') break; } catch {}
    await sleep(40);
  }
  await evaluate('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 120)))');
}
async function mouseClick(x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(80);
}
async function clickSelector(selector) {
  const r = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`);
  if (!r) throw new Error('selector not found: ' + selector);
  await sleep(100);
  const r2 = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`);
  await mouseClick(r2.x, r2.y);
}
async function pressKey(key, code, vk, text) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  const down = { type: 'keyDown', ...base };
  if (text) down.text = text;
  await cdp.send('Input.dispatchKeyEvent', down);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(80);
}
async function setTheme(theme) {
  try {
    await evaluate(`localStorage.setItem('pref-theme', ${JSON.stringify(theme)})`);
  } catch (e) {
    throw new Error('setTheme requires an http(s) document origin first: ' + e.message);
  }
  await reload();
}
async function open(url, theme = 'light') {
  await navigate(url);
  await setTheme(theme);
}
async function scrollThrough() {
  const h = await evaluate(`document.documentElement.scrollHeight`);
  const vh = await evaluate(`window.innerHeight`);
  const step = Math.max(300, Math.floor(vh * 0.75));
  for (let y = 0, i = 0; y <= h && i < 14; y += step, i++) {
    await evaluate(`window.scrollTo(0, ${y})`);
    await sleep(70);
  }
  await evaluate(`window.scrollTo(0, 0)`);
  await sleep(180);
  await evaluate(`(async () => {
    const imgs = [...document.images];
    await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => {
      img.addEventListener('load', r, { once: true });
      img.addEventListener('error', r, { once: true });
      setTimeout(r, 1800);
    })));
  })()`);
  await sleep(200);
  const hasIframe = await evaluate(`!!document.querySelector('iframe')`);
  if (hasIframe) await sleep(900);
}
async function screenshot(name, width, height, mobile, dpr) {
  await setViewport(width, height, mobile, dpr);
  await sleep(150);
  await scrollThrough();
  const hasIframe = await evaluate(`(() => { const f = document.querySelector('iframe'); if (!f) return false; f.scrollIntoView({ block: 'center' }); return true; })()`);
  if (hasIframe) await sleep(1100);
  await evaluate(`(() => { const t = document.getElementById('top-link'); if (t) t.style.display = 'none'; })()`);
  const m = await evaluate(`({ vw: window.innerWidth, sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
  let shot;
  try {
    shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: m.vw, height: m.sh, scale: 1 } });
  } catch (e) {
    await sleep(400);
    shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: m.vw, height: m.sh, scale: 1 } });
  }
  const path = join(SHOTS, name + '.png');
  writeFileSync(path, Buffer.from(shot.data, 'base64'));
  return { file: path, ...m };
}

const results = { screenshots: [], measurements: [], behavior: {}, parity: {}, accessibility: {} };
const errors = [];
const timings = { buildMs: BUILD_MS };

if (TIER === 'smoke') {
  const t0 = Date.now();
  const geom = () => evaluate(`(() => {
    const de = document.documentElement;
    const edges = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { left: +(r.left + parseFloat(cs.paddingLeft)).toFixed(2), right: +(r.right - parseFloat(cs.paddingRight)).toFixed(2) };
    };
    const delta = (a, b) => (a && b) ? { left: +(a.left - b.left).toFixed(2), right: +(a.right - b.right).toFixed(2) } : null;
    const main = edges(document.querySelector('main.main'));
    const nav = edges(document.querySelector('.header .nav'));
    const brand = edges(document.querySelector('.header-brand'));
    const footer = edges(document.querySelector('.footer-inner'));
    const navLinks = [...document.querySelectorAll('#menu a')].map(a => { const r = a.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0, l: +r.left.toFixed(1), r: +r.right.toFixed(1) }; });
    const headerBrand = document.querySelector('.header-brand');
    const avatar = document.querySelector('.header-avatar');
    const social = [...document.querySelectorAll('.header-social a')];
    return {
      vw: window.innerWidth, cw: de.clientWidth, sw: de.scrollWidth, overflow: de.scrollWidth > de.clientWidth,
      deltaNav: delta(nav, main), deltaBrandLeft: (brand && main) ? +(brand.left - main.left).toFixed(2) : null, deltaFooter: delta(footer, main),
      headerBrandText: headerBrand ? headerBrand.textContent.replace(/\\s+/g, ' ').trim() : null,
      headerAvatar: avatar ? { alt: avatar.alt, complete: avatar.complete, naturalWidth: avatar.naturalWidth } : null,
      headerSocialVisible: social.length === 2 && social.every(a => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0; }),
      mastheadCount: document.querySelectorAll('.masthead').length,
      navFits: navLinks.every(l => l.visible && l.l >= -0.5 && l.r <= window.innerWidth + 0.5),
      streamItems: document.querySelectorAll('[data-stream-item]').length,
      archivedInStream: [...document.querySelectorAll('[data-stream-item] a[href*="/blogs/"]')].map(a => a.getAttribute('href')).filter(h => ['behind-rabbitmq-exchange-types','elasticsearch-lessons-learned','gitbook-learn-cassandra','how-to-change-rabbitmq-queue-parameters-in-production','machine-learning-in-action-study-notes','migrate-classic-aspnet-apps-to-containers','rabbitmq-exchange-design-tradeoffs','tpl-dataflow-the-fluent-style','understanding-rabbitmq-exchange-and-queue'].some(s => h.includes(s))),
      a11y: { h1: document.querySelectorAll('h1').length, header: !!document.querySelector('header.header nav[aria-label]'), main: !!document.querySelector('main.main'), footer: !!document.querySelector('footer.site-footer'), imgsWithoutAlt: [...document.images].filter(i => !i.hasAttribute('alt') || !i.alt.trim()).length, iframesWithoutTitle: [...document.querySelectorAll('iframe')].filter(f => !f.title).length, liveRegion: (() => { const s = document.querySelector('#stream-status'); return s ? s.getAttribute('aria-live') : null; })() },
    };
  })()`);

  async function smokeView(name, url, width, height, mobile) {
    await setViewport(width, height, mobile, 1);
    await open(url, 'light');
    const s = await screenshot(name, width, height, mobile, 1);
    results.screenshots.push({ name, ...s });
    const m = await geom();
    results.measurements.push({ label: name, width, ...m });
    if (m.overflow) errors.push(`${name}: horizontal overflow sw=${m.sw} cw=${m.cw}`);
    for (const k of ['deltaNav', 'deltaFooter']) {
      const d = m[k];
      if (d && (Math.abs(d.left) > 0.6 || Math.abs(d.right) > 0.6)) errors.push(`${name}: ${k} misaligned ${JSON.stringify(d)}`);
    }
    if (m.deltaBrandLeft !== null && Math.abs(m.deltaBrandLeft) > 0.6) errors.push(`${name}: header brand misaligned ${m.deltaBrandLeft}`);
    if (!m.navFits) errors.push(`${name}: nav links out of viewport`);
    return m;
  }

  // 1) Production home: desktop + mobile light, theme toggle/persistence, dynamic stream/a11y checks.
  const homeDesktop = await smokeView('smoke-prod-home-desktop-1440-light', PROD + '/', 1440, 900, false);
  if (homeDesktop.a11y.h1 !== 1) errors.push('smoke prod home: h1 count ' + homeDesktop.a11y.h1);
  if (!homeDesktop.a11y.header || !homeDesktop.a11y.main || !homeDesktop.a11y.footer) errors.push('smoke prod home: missing landmark');
  if (homeDesktop.a11y.imgsWithoutAlt || homeDesktop.a11y.iframesWithoutTitle) errors.push('smoke prod home: missing alt/title');
  if (homeDesktop.a11y.liveRegion !== 'polite') errors.push('smoke prod home: missing polite live region');
  if (!homeDesktop.headerBrandText || !homeDesktop.headerBrandText.includes('Teddy in the Loop') || !homeDesktop.headerBrandText.includes('Human ideas. Built with AI.')) errors.push('smoke prod home: header branding missing');
  if (!homeDesktop.headerAvatar || !homeDesktop.headerAvatar.alt || !homeDesktop.headerAvatar.complete || homeDesktop.headerAvatar.naturalWidth === 0) errors.push('smoke prod home: header avatar missing/broken');
  if (!homeDesktop.headerSocialVisible) errors.push('smoke prod home: header social links missing');
  if (homeDesktop.mastheadCount !== 0) errors.push('smoke prod home: duplicated masthead still rendered');
  if (homeDesktop.archivedInStream.length) errors.push('smoke prod home: archived post in stream ' + JSON.stringify(homeDesktop.archivedInStream));
  const prodEmpty = await evaluate(`(() => { const e = document.querySelector('[data-empty-all]'); const chips = [...document.querySelectorAll('[data-format-bar] button.chip')]; return { emptyVisible: !!e && e.offsetParent !== null, emptyText: e ? e.textContent.trim() : '', chipsAreButtons: chips.every(c => c.tagName === 'BUTTON' && c.type === 'button'), before: chips.map(c => c.getAttribute('aria-pressed')) }; })()`);
  if (!prodEmpty.chipsAreButtons || !prodEmpty.before.length) errors.push('smoke prod home: chips missing/not buttons');
  if (homeDesktop.streamItems === 0 && (!prodEmpty.emptyVisible || !prodEmpty.emptyText.includes('No active posts yet. Visit the Archives for earlier writing.'))) errors.push('smoke prod home: empty state missing');
  await clickSelector('#theme-toggle');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await sleep(80);
  const darkState = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme') })`);
  if (darkState.theme !== 'dark' || darkState.pref !== 'dark') errors.push('smoke prod home: theme toggle light->dark failed ' + JSON.stringify(darkState));
  await reload();
  const persisted = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme') })`);
  if (persisted.theme !== 'dark' || persisted.pref !== 'dark') errors.push('smoke prod home: dark did not persist');
  await clickSelector('#theme-toggle');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await sleep(80);
  const lightBack = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme') })`);
  if (lightBack.theme !== 'light' || lightBack.pref !== 'light') errors.push('smoke prod home: dark->light failed ' + JSON.stringify(lightBack));

  await smokeView('smoke-prod-home-mobile-390-light', PROD + '/', 390, 844, true);

  // 2) Fixture text article: desktop + mobile light, prose/bleed/code/raw-HTML/a11y checks.
  for (const [suffix, width, height, mobile] of [['desktop-1440', 1440, 900, false], ['mobile-390', 390, 844, true]]) {
    const url = FIX + '/blogs/fixture-text-post/';
    const m = await smokeView(`smoke-fixture-article-text-${suffix}-light`, url, width, height, mobile);
    const a = await evaluate(`(() => {
      const q = (s) => document.querySelector(s);
      const pre = q('.code-block pre');
      return {
        title: q('.article-title') ? q('.article-title').textContent.trim() : null,
        toplineStreamHref: q('.article-topline a') ? q('.article-topline a').getAttribute('href') : null,
        articleEnd: q('.article-end') ? [...q('.article-end').querySelectorAll('a')].map(x => x.getAttribute('href')) : [],
        disqusThread: !!q('#disqus_thread'),
        rawProbe: !!q('.raw-html-probe') || document.documentElement.innerHTML.includes('class="raw-html-probe"'),
        proseMaxWidth: q('.article-body > p') ? getComputedStyle(q('.article-body > p')).maxWidth : null,
        firstPWidth: q('.article-body > p') ? +q('.article-body > p').getBoundingClientRect().width.toFixed(1) : null,
        bodyWidth: q('.article-body') ? +q('.article-body').getBoundingClientRect().width.toFixed(1) : null,
        bleedCount: document.querySelectorAll('.article-body > .bleed').length,
        codeScroll: pre ? { cw: pre.clientWidth, sw: pre.scrollWidth, overflowX: getComputedStyle(pre).overflowX, scrollable: pre.scrollWidth > pre.clientWidth } : null,
        imgsWithoutAlt: [...document.images].filter(i => !i.hasAttribute('alt') || !i.alt.trim()).length,
      };
    })()`);
    results.behavior[`smokeArticle_${suffix}`] = a;
    if (!a.title) errors.push(`smoke article ${suffix}: missing title`);
    if (a.toplineStreamHref !== '/') errors.push(`smoke article ${suffix}: topline stream link wrong`);
    if (!a.articleEnd.includes('/') || !a.articleEnd.includes('/archives/')) errors.push(`smoke article ${suffix}: end links wrong ${JSON.stringify(a.articleEnd)}`);
    if (!a.disqusThread) errors.push(`smoke article ${suffix}: missing disqus thread`);
    if (a.rawProbe) errors.push(`smoke article ${suffix}: raw HTML probe rendered`);
    if (a.bodyWidth && Math.abs(a.firstPWidth - a.bodyWidth) > 1) errors.push(`smoke article ${suffix}: prose width ${a.firstPWidth} does not fill article content width ${a.bodyWidth}`);
    if (a.bleedCount !== 1) errors.push(`smoke article ${suffix}: bleed count ${a.bleedCount} expected 1`);
    if (!a.codeScroll || !a.codeScroll.scrollable || a.codeScroll.overflowX !== 'auto') errors.push(`smoke article ${suffix}: code block does not scroll internally ${JSON.stringify(a.codeScroll)}`);
    if (a.imgsWithoutAlt) errors.push(`smoke article ${suffix}: images without alt`);
    if (m.mastheadCount !== 0) errors.push(`smoke article ${suffix}: duplicated masthead still rendered`);
    if (m.overflow) errors.push(`smoke article ${suffix}: overflow`);
  }

  // 3) Fixture feed basic behavior: chronological order + chip filter + a11y.
  await setViewport(1440, 900, false, 1);
  await open(FIX + '/', 'light');
  const feed = await evaluate(`(() => ({
    order: [...document.querySelectorAll('[data-stream-item]')].map(i => i.dataset.format).join(','),
    h1: document.querySelectorAll('h1').length,
    imgsWithoutAlt: [...document.images].filter(i => !i.hasAttribute('alt') || !i.alt.trim()).length,
    iframesWithoutTitle: [...document.querySelectorAll('iframe')].filter(f => !f.title).length,
    live: (() => { const s = document.querySelector('#stream-status'); return s ? s.getAttribute('aria-live') : null; })(),
  }))()`);
  if (feed.order !== 'video,text,image,interactive') errors.push('smoke feed: wrong order ' + feed.order);
  if (feed.h1 !== 1) errors.push('smoke feed: h1 count ' + feed.h1);
  if (feed.imgsWithoutAlt || feed.iframesWithoutTitle) errors.push('smoke feed: missing alt/title');
  if (feed.live !== 'polite') errors.push('smoke feed: live region not polite');
  await clickSelector('[data-format-bar] button[data-format="image"]');
  const filtered = await evaluate(`(() => ({ visible: [...document.querySelectorAll('[data-stream-item]')].filter(i => !i.hidden && getComputedStyle(i).display !== 'none').map(i => i.dataset.format), pressed: [...document.querySelectorAll('[data-format-bar] button.chip')].filter(c => c.getAttribute('aria-pressed') === 'true').map(c => c.dataset.format) }))()`);
  if (filtered.visible.join(',') !== 'image' || filtered.pressed.join(',') !== 'image') errors.push('smoke feed: image filter failed ' + JSON.stringify(filtered));
  await clickSelector('[data-format-bar] button[data-format="all"]');
  timings.smokeMs = Date.now() - t0;
  results.errors = errors;
  results.coverage = { tier: 'smoke', screenshots: results.screenshots.length, measurements: results.measurements.length, checks: 19, screenshotsPlanned: 4, fullSuiteCovered: false };
  results.summary = {
    tier: 'smoke', ok: errors.length === 0, screenshots: results.screenshots.length, measurements: results.measurements.length,
    overflowCount: results.measurements.filter(m => m.overflow).length,
    errors, elapsedMs: Date.now() - START_MS, buildMs: BUILD_MS,
  };
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(OUT, 'timing.json'), JSON.stringify({ ...timings, totalMs: Date.now() - START_MS }, null, 2));
  console.log(JSON.stringify(results.summary, null, 2));
  console.error(`[qa] smoke ${errors.length ? 'FAILED' : 'OK'} in ${Date.now() - START_MS}ms`);
  finish(errors.length ? 2 : 0);
}

// ---------- 1. Screenshots: production empty home (light/dark, desktop/mobile) ----------
async function capturePair(prefix, url, width, height, mobile, dpr) {
  await setViewport(width, height, mobile, dpr);
  await open(url, 'light');
  const light = await screenshot(`${prefix}-${width === 1440 ? 'desktop-1440' : 'mobile-390'}-light`, width, height, mobile, dpr);
  results.screenshots.push({ name: `${prefix}-${width === 1440 ? 'desktop-1440' : 'mobile-390'}-light`, ...light });
  // toggle to dark via real click, verifying persistence and toggle behavior
  const before = await evaluate(`document.documentElement.dataset.theme`);
  await clickSelector('#theme-toggle');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await sleep(80);
  const after = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme'), bg: getComputedStyle(document.body).backgroundColor })`);
  if (before !== 'light' || after.theme !== 'dark' || after.pref !== 'dark') errors.push(`${prefix}: theme toggle light->dark failed ${JSON.stringify({before, after})}`);
  await scrollThrough();
  const dark = await screenshot(`${prefix}-${width === 1440 ? 'desktop-1440' : 'mobile-390'}-dark`, width, height, mobile, dpr);
  results.screenshots.push({ name: `${prefix}-${width === 1440 ? 'desktop-1440' : 'mobile-390'}-dark`, ...dark });
  // verify reload persists dark
  await reload();
  const persisted = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme'), bg: getComputedStyle(document.body).backgroundColor })`);
  if (persisted.theme !== 'dark' || persisted.pref !== 'dark') errors.push(`${prefix}: dark theme did not persist after reload ${JSON.stringify(persisted)}`);
  // toggle back to light and confirm persistence
  await clickSelector('#theme-toggle');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await sleep(80);
  const back = await evaluate(`({ theme: document.documentElement.dataset.theme, pref: localStorage.getItem('pref-theme') })`);
  if (back.theme !== 'light' || back.pref !== 'light') errors.push(`${prefix}: theme toggle dark->light failed ${JSON.stringify(back)}`);
  await reload();
  const persistedLight = await evaluate(`document.documentElement.dataset.theme`);
  if (persistedLight !== 'light') errors.push(`${prefix}: light theme did not persist after reload (${persistedLight})`);
}

console.log('Capturing screenshots...');
await capturePair('prod-home-empty', PROD + '/', 1440, 900, false, 1);
await capturePair('prod-home-empty', PROD + '/', 390, 844, true, 1);
await capturePair('fixture-feed', FIX + '/', 1440, 900, false, 1);
await capturePair('fixture-feed', FIX + '/', 390, 844, true, 1);
const articlePages = [
  ['text', FIX + '/blogs/fixture-text-post/'],
  ['image', FIX + '/blogs/fixture-image-post/'],
  ['video', FIX + '/blogs/fixture-video-post/'],
  ['interactive', FIX + '/blogs/fixture-interactive-post/'],
];
for (const [label, url] of articlePages) {
  await capturePair(`fixture-article-${label}`, url, 1440, 900, false, 1);
  await capturePair(`fixture-article-${label}`, url, 390, 844, true, 1);
}
// other pages (production) desktop + mobile, light
for (const [label, path] of [['blogs', '/blogs/'], ['archives', '/archives/'], ['tags', '/tags/'], ['search', '/search/']]) {
  for (const [vwName, width, height, mobile, dpr] of [['desktop-1440', 1440, 900, false, 1], ['mobile-390', 390, 844, true, 1]]) {
    await setViewport(width, height, mobile, dpr);
    await open(PROD + path, 'light');
    const s = await screenshot(`prod-${label}-${vwName}-light`, width, height, mobile, dpr);
    results.screenshots.push({ name: `prod-${label}-${vwName}-light`, ...s });
  }
}
console.log(`Captured ${results.screenshots.length} screenshots.`);

// ---------- 2. Responsive measurements ----------
const widths = [390, 768, 769, 1024, 1440, 1920];
const measurePages = [
  ['prod-home', PROD + '/'],
  ['prod-blogs', PROD + '/blogs/'],
  ['prod-archives', PROD + '/archives/'],
  ['prod-tags', PROD + '/tags/'],
  ['prod-search', PROD + '/search/'],
  ['prod-404', PROD + '/404.html'],
  ['prod-post-migrate', PROD + '/blogs/migrate-classic-aspnet-apps-to-containers/'],
  ['prod-post-elasticsearch', PROD + '/blogs/elasticsearch-lessons-learned/'],
  ['fixture-feed', FIX + '/'],
  ['fixture-blogs', FIX + '/blogs/'],
  ['fixture-archives', FIX + '/archives/'],
  ['fixture-tags', FIX + '/tags/'],
  ['fixture-search', FIX + '/search/'],
  ['fixture-article-text', FIX + '/blogs/fixture-text-post/'],
  ['fixture-article-image', FIX + '/blogs/fixture-image-post/'],
  ['fixture-article-video', FIX + '/blogs/fixture-video-post/'],
  ['fixture-article-interactive', FIX + '/blogs/fixture-interactive-post/'],
];
console.log('Measuring responsive geometry...');
for (const [label, url] of measurePages) {
  await setViewport(1440, 900, false, 1);
  await open(url, 'light');
  for (const width of widths) {
    await setViewport(width, 900, false, 1);
    await navigate(url);
    const m = await evaluate(`(() => {
      const de = document.documentElement;
      const contentEdges = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { left: +(r.left + parseFloat(cs.paddingLeft)).toFixed(2), right: +(r.right - parseFloat(cs.paddingRight)).toFixed(2), outerLeft: +r.left.toFixed(2), outerRight: +r.right.toFixed(2) };
      };
      const main = contentEdges(document.querySelector('main.main'));
      const nav = contentEdges(document.querySelector('.header .nav'));
      const brand = contentEdges(document.querySelector('.header-brand'));
      const footer = contentEdges(document.querySelector('.footer-inner'));
      const bleed = contentEdges(document.querySelector('.article-body > .bleed'));
      const streamItem = contentEdges(document.querySelector('.stream-item'));
      const delta = (a, b) => (a && b) ? { left: +(a.left - b.left).toFixed(2), right: +(a.right - b.right).toFixed(2) } : null;
      const pres = [...document.querySelectorAll('pre')].map(p => ({ cw: p.clientWidth, sw: p.scrollWidth, scrollable: p.scrollWidth > p.clientWidth + 1, overflowX: getComputedStyle(p).overflowX }));
      const navLinks = [...document.querySelectorAll('#menu a')].map(a => { const r = a.getBoundingClientRect(); return { text: a.textContent.trim(), w: +r.width.toFixed(1), l: +r.left.toFixed(1), r: +r.right.toFixed(1), visible: r.width > 0 && r.height > 0 }; });
      return {
        vw: window.innerWidth, cw: de.clientWidth, sw: de.scrollWidth, overflow: de.scrollWidth > de.clientWidth,
        main, nav, deltaNav: delta(nav, main), deltaBrandLeft: (brand && main) ? +(brand.left - main.left).toFixed(2) : null, deltaFooter: delta(footer, main), deltaBleed: delta(bleed, main), deltaStream: delta(streamItem, main),
        pres, navLinks,
        navFits: navLinks.every(l => l.visible && l.l >= -0.5 && l.r <= window.innerWidth + 0.5),
        hasCode: pres.length > 0,
      };
    })()`);
    results.measurements.push({ label, width, ...m });
    if (m.overflow) errors.push(`${label}@${width}: horizontal overflow sw=${m.sw} cw=${m.cw}`);
    for (const k of ['deltaNav', 'deltaFooter']) {
      const d = m[k];
      if (d && (Math.abs(d.left) > 0.6 || Math.abs(d.right) > 0.6)) errors.push(`${label}@${width}: ${k} misaligned ${JSON.stringify(d)}`);
    }
    if (m.deltaBrandLeft !== null && Math.abs(m.deltaBrandLeft) > 0.6) errors.push(`${label}@${width}: header brand misaligned ${m.deltaBrandLeft}`);
    for (const k of ['deltaBleed', 'deltaStream']) {
      const d = m[k];
      if (d && (Math.abs(d.left) > 0.6 || Math.abs(d.right) > 0.6)) errors.push(`${label}@${width}: ${k} misaligned ${JSON.stringify(d)}`);
    }
    if (!m.navFits) errors.push(`${label}@${width}: nav links out of viewport`);
    if (label === 'fixture-article-text' && !m.pres.some(p => p.scrollable && p.overflowX === 'auto')) errors.push(`${label}@${width}: code block does not scroll internally (${JSON.stringify(m.pres)})`);
  }
}
console.log('Measurements done.');

// ---------- 3. Behavior tests ----------
console.log('Behavior tests...');
console.log(' 3a prod home');
// 3a. Production empty homepage: empty state + chips usable
await setViewport(1440, 900, false, 1);
await open(PROD + '/', 'light');
results.behavior.prodHome = await evaluate(`(() => {
  const text = document.body.textContent.replace(/\\s+/g, ' ');
  const chips = [...document.querySelectorAll('[data-format-bar] button.chip')];
  const empty = document.querySelector('[data-empty-all]');
  const before = { emptyVisible: !!empty && empty.offsetParent !== null, emptyText: empty ? empty.textContent.trim() : '', chips: chips.map(c => c.textContent.trim().replace(/\\s*\\(\\d+\\)$/, '')), pressed: chips.map(c => c.getAttribute('aria-pressed')), items: document.querySelectorAll('[data-stream-item]').length, status: document.getElementById ? '' : document.querySelector('#stream-status').textContent };
  chips.find(c => c.dataset.format === 'video').click();
  const after = { pressed: chips.map(c => c.getAttribute('aria-pressed')), status: document.querySelector('#stream-status').textContent, emptyVisible: !!empty && empty.offsetParent !== null, filterEmptyHidden: document.querySelector('#stream-filter-empty').hidden };
  chips.find(c => c.dataset.format === 'all').click();
  const back = { pressed: chips.map(c => c.getAttribute('aria-pressed')), status: document.querySelector('#stream-status').textContent };
  const footer = document.querySelector('.site-footer').textContent.replace(/\\s+/g, ' ');
  const nav = [...document.querySelectorAll('#menu a')].map(a => a.textContent.trim());
  const avatarEl = document.querySelector('.header-avatar');
  const avatar = avatarEl ? { src: avatarEl.getAttribute('src'), currentSrc: avatarEl.currentSrc, alt: avatarEl.alt, complete: avatarEl.complete, naturalWidth: avatarEl.naturalWidth, naturalHeight: avatarEl.naturalHeight } : null;
  const socialLinks = [...document.querySelectorAll('.header-social a')].map(a => { const r = a.getBoundingClientRect(); const cs = getComputedStyle(a); return { text: a.textContent.replace(/\\s+/g, ' ').trim(), href: a.href, target: a.getAttribute('target'), rel: a.getAttribute('rel'), ariaLabel: a.getAttribute('aria-label'), visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }; });
  return { before, after, back, footer, nav, title: document.title, h1: document.querySelector('h1') ? document.querySelector('h1').textContent.trim() : '', headerBrand: document.querySelector('.header-brand') ? document.querySelector('.header-brand').textContent.replace(/\\s+/g, ' ').trim() : null, mastheadCount: document.querySelectorAll('.masthead').length, avatarAlt: avatarEl ? avatarEl.alt : null, avatar, socialLinks, chipsAreButtons: chips.every(c => c.tagName === 'BUTTON' && c.type === 'button') };
})()`);
if (PROD_INFO.activeSlugs.length === 0) {
  if (!results.behavior.prodHome.before.emptyVisible) errors.push('prod home: empty state not visible');
  if (!results.behavior.prodHome.before.emptyText.includes('No active posts yet. Visit the Archives for earlier writing.')) errors.push('prod home: empty state text mismatch: ' + results.behavior.prodHome.before.emptyText);
} else {
  if (results.behavior.prodHome.before.items !== PROD_INFO.activeSlugs.length) errors.push(`prod home: active stream items ${results.behavior.prodHome.before.items} expected ${PROD_INFO.activeSlugs.length}`);
  if (results.behavior.prodHome.before.emptyVisible) errors.push('prod home: empty state visible despite active posts');
}
if (!results.behavior.prodHome.chipsAreButtons) errors.push('prod home: chips not buttons');
if (!results.behavior.prodHome.headerBrand || !results.behavior.prodHome.headerBrand.includes('Teddy in the Loop') || !results.behavior.prodHome.headerBrand.includes('Human ideas. Built with AI.')) errors.push('prod home: header branding missing');
if (results.behavior.prodHome.mastheadCount !== 0) errors.push('prod home: duplicated masthead still rendered');
if (!results.behavior.prodHome.avatar || !results.behavior.prodHome.avatar.alt || !results.behavior.prodHome.avatar.complete || results.behavior.prodHome.avatar.naturalWidth === 0) errors.push('prod home: header avatar missing/broken');
if (results.behavior.prodHome.after.pressed.join(',') !== 'false,false,false,true,false') errors.push('prod home: chip aria-pressed did not update: ' + results.behavior.prodHome.after.pressed.join(','));
if (PROD_INFO.activeSlugs.length === 0 && results.behavior.prodHome.after.filterEmptyHidden !== true) errors.push('prod home: filter-empty should stay hidden when no posts exist');

console.log(' 3b feed');
// 3b. Fixture feed: order, chips mouse + keyboard, live region
await setViewport(1440, 900, false, 1);
await open(FIX + '/', 'light');
results.behavior.feedInitial = await evaluate(`(() => {
  const items = [...document.querySelectorAll('[data-stream-item]')];
  const fmt = (el) => el ? el.getAttribute('data-format') : null;
  return {
    order: items.map(i => ({ format: fmt(i), date: i.querySelector('time').getAttribute('datetime'), title: i.querySelector('.stream-title a').textContent.trim(), hidden: i.hidden })),
    counts: [...document.querySelectorAll('[data-format-bar] button.chip')].map(c => ({ format: c.dataset.format, text: c.textContent.trim(), pressed: c.getAttribute('aria-pressed') })),
    status: document.querySelector('#stream-status').textContent,
    previews: {
      video: !!document.querySelector('[data-format="video"] video[controls]'),
      image: !!document.querySelector('[data-format="image"] img'),
      interactive: !!document.querySelector('[data-format="interactive"] iframe[sandbox]'),
      textMedia: !!document.querySelector('[data-format="text"] .stream-media'),
    },
    videoAutoplayAttr: document.querySelector('[data-format="video"] video').hasAttribute('autoplay'),
    socialLinks: [...document.querySelectorAll('.header-social a')].map(a => { const r = a.getBoundingClientRect(); const cs = getComputedStyle(a); return { text: a.textContent.replace(/\\s+/g, ' ').trim(), href: a.href, target: a.getAttribute('target'), rel: a.getAttribute('rel'), ariaLabel: a.getAttribute('aria-label'), visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }; }),
  };
})()`);
const feedOrder = results.behavior.feedInitial.order.map(i => i.format).join(',');
if (feedOrder !== 'video,text,image,interactive') errors.push('fixture feed: wrong chronological order ' + feedOrder);
if (!results.behavior.feedInitial.previews.video || !results.behavior.feedInitial.previews.image || !results.behavior.feedInitial.previews.interactive) errors.push('fixture feed: missing media previews ' + JSON.stringify(results.behavior.feedInitial.previews));
function checkSocialLinks(links, where) {
  if (!Array.isArray(links) || links.length !== 2) { errors.push(`${where}: expected 2 social links, got ${JSON.stringify(links)}`); return; }
  const gh = links.find(l => l.href === 'https://github.com/teddymacn');
  const x = links.find(l => l.href === 'https://twitter.com/teddyma_cn' || l.href === 'https://x.com/teddyma_cn');
  if (!gh) errors.push(`${where}: GitHub link missing/wrong href ${JSON.stringify(links)}`);
  if (!x) errors.push(`${where}: X link missing/wrong href ${JSON.stringify(links)}`);
  for (const l of links) {
    if (!l.visible) errors.push(`${where}: social link not visible ${JSON.stringify(l)}`);
    if (l.target !== '_blank') errors.push(`${where}: social link target != _blank ${JSON.stringify(l)}`);
    const rel = (l.rel || '').split(/\s+/);
    if (!rel.includes('noopener') || !rel.includes('noreferrer')) errors.push(`${where}: social link rel missing noopener/noreferrer ${JSON.stringify(l)}`);
    if (!l.ariaLabel || !l.ariaLabel.trim()) errors.push(`${where}: social link missing aria-label ${JSON.stringify(l)}`);
  }
  if (gh && (!gh.ariaLabel || !/github/i.test(gh.ariaLabel))) errors.push(`${where}: GitHub aria-label unclear ${JSON.stringify(gh)}`);
  if (x && (!x.ariaLabel || !/(x|twitter)/i.test(x.ariaLabel))) errors.push(`${where}: X aria-label unclear ${JSON.stringify(x)}`);
}
checkSocialLinks(results.behavior.prodHome.socialLinks, 'prod home');
checkSocialLinks(results.behavior.feedInitial.socialLinks, 'fixture feed');

const filterState = () => evaluate(`(() => {
  const items = [...document.querySelectorAll('[data-stream-item]')];
  const chips = [...document.querySelectorAll('[data-format-bar] button.chip')];
  return {
    visible: items.filter(i => !i.hidden && getComputedStyle(i).display !== 'none').map(i => i.dataset.format),
    pressed: chips.map(c => ({ f: c.dataset.format, p: c.getAttribute('aria-pressed') })),
    status: document.querySelector('#stream-status').textContent,
    filterEmptyHidden: document.querySelector('#stream-filter-empty').hidden,
  };
})()`);
results.behavior.filters = {};
for (const f of ['image', 'video', 'interactive', 'text', 'all']) {
  await clickSelector(`[data-format-bar] button[data-format="${f}"]`);
  const st = await filterState();
  results.behavior.filters[f] = st;
  const expectedVisible = f === 'all' ? 'video,text,image,interactive' : f;
  if (st.visible.join(',') !== expectedVisible) errors.push(`filter ${f}: visible=${st.visible.join(',')} expected ${expectedVisible}`);
  if (st.pressed.filter(c => c.p === 'true').map(c => c.f).join(',') !== f) errors.push(`filter ${f}: aria-pressed wrong ${JSON.stringify(st.pressed)}`);
}

console.log(' 3b keyboard');
// Keyboard: Tab to chips, Enter/Space activate, focus-visible visible
await navigate(FIX + '/');
await evaluate(`document.body.focus(); window.scrollTo(0, 0);`);
const tabTrail = [];
let reachedImage = false;
for (let i = 0; i < 40; i++) {
  await pressKey('Tab', 'Tab', 9);
  const active = await evaluate(`(() => { const a = document.activeElement; return { tag: a.tagName, text: (a.textContent || '').trim().replace(/\\s*\\(\\d+\\)$/, ''), format: a.dataset ? a.dataset.format || null : null, focusVisible: a.matches(':focus-visible'), outline: getComputedStyle(a).outlineStyle + ' ' + getComputedStyle(a).outlineWidth, id: a.id || null }; })()`);
  tabTrail.push(active);
  if (active.format === 'image') { reachedImage = true; break; }
}
results.behavior.keyboard = { tabTrail: tabTrail.map(t => t.format || t.id || t.text).slice(-8), reachedImage };
if (!reachedImage) errors.push('keyboard: could not Tab to image chip');
const focusInfo = await evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { format: a.dataset.format, focusVisible: a.matches(':focus-visible'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, outlineColor: cs.outlineColor }; })()`);
await pressKey('Enter', 'Enter', 13, '\r');
const kbAfterEnter = await filterState();
await pressKey('Tab', 'Tab', 9);
const nextFocus = await evaluate(`(() => { const a = document.activeElement; return { format: a.dataset ? a.dataset.format || null : null, tag: a.tagName, text: (a.textContent || '').trim() }; })()`);
await pressKey(' ', 'Space', 32, ' ');
const kbAfterSpace = await filterState();
results.behavior.keyboard.focusInfo = focusInfo;
results.behavior.keyboard.afterEnter = kbAfterEnter;
results.behavior.keyboard.nextFocus = nextFocus;
results.behavior.keyboard.afterSpace = kbAfterSpace;
if (kbAfterEnter.visible.join(',') !== 'image') errors.push('keyboard Enter: image filter failed ' + JSON.stringify(kbAfterEnter));
if (nextFocus.format !== 'video') errors.push('keyboard Tab: expected video chip next, got ' + JSON.stringify(nextFocus));
if (kbAfterSpace.visible.join(',') !== 'video') errors.push('keyboard Space: video filter failed ' + JSON.stringify(kbAfterSpace));
if (!focusInfo.focusVisible || focusInfo.outlineStyle === 'none') errors.push('keyboard: no visible focus ring on chip ' + JSON.stringify(focusInfo));

console.log(' 3c video');
// 3c. Video controls/playback on feed + article
async function testVideo(url, selector) {
  await setViewport(1440, 900, false, 1);
  await open(url, 'light');
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
  await sleep(700);
  const before = await evaluate(`(async () => {
    const v = document.querySelector(${JSON.stringify(selector)});
    await new Promise(r => setTimeout(r, 700));
    return { paused: v.paused, currentTime: v.currentTime, readyState: v.readyState, duration: v.duration, controls: v.controls, preload: v.getAttribute('preload'), playsinline: v.hasAttribute('playsinline'), autoplay: v.hasAttribute('autoplay'), muted: v.muted, src: v.currentSrc || (v.querySelector('source') ? v.querySelector('source').src : ''), poster: v.getAttribute('poster') };
  })()`);
  const played = await evaluate(`(async () => {
    const v = document.querySelector(${JSON.stringify(selector)});
    v.muted = true;
    let playResult = 'pending';
    v.play().then(() => { playResult = 'resolved'; }).catch(e => { playResult = 'rejected:' + e.name + ':' + e.message; });
    await new Promise(r => setTimeout(r, 900));
    const mid = { paused: v.paused, currentTime: v.currentTime, readyState: v.readyState, playResult };
    v.pause();
    await new Promise(r => setTimeout(r, 150));
    const after = { paused: v.paused, currentTime: v.currentTime };
    return { mid, after };
  })()`);
  // native interaction via real mouse click on the video surface (toggles play/pause through native controls)
  await evaluate(`(() => { const v = document.querySelector(${JSON.stringify(selector)}); v.pause(); v.currentTime = 0; v.scrollIntoView({block:'center'}); })()`);
  await sleep(350);
  const rect = await evaluate(`(() => { const v = document.querySelector(${JSON.stringify(selector)}); const r = v.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  await mouseClick(rect.x + rect.w / 2, rect.y + rect.h / 2);
  await sleep(700);
  const afterFirstClick = await evaluate(`(() => { const v = document.querySelector(${JSON.stringify(selector)}); return { paused: v.paused, currentTime: v.currentTime }; })()`);
  await mouseClick(rect.x + rect.w / 2, rect.y + rect.h / 2);
  await sleep(350);
  const afterSecondClick = await evaluate(`(() => { const v = document.querySelector(${JSON.stringify(selector)}); return { paused: v.paused, currentTime: v.currentTime }; })()`);
  await evaluate(`(() => { const v = document.querySelector(${JSON.stringify(selector)}); if (!v.paused) v.pause(); })()`);
  return { before, played, nativeClick: { first: afterFirstClick, second: afterSecondClick } };
}
results.behavior.video = {};
console.log(' 3c video feed');
results.behavior.video.feed = await testVideo(FIX + '/', '.stream-video video');
console.log(' 3c video article');
results.behavior.video.article = await testVideo(FIX + '/blogs/fixture-video-post/', '.d7-video-figure video');
for (const [k, v] of Object.entries(results.behavior.video)) {
  if (!v.before.controls) errors.push(`video ${k}: no controls attribute`);
  if (v.before.autoplay) errors.push(`video ${k}: has autoplay attribute`);
  if (v.before.preload !== 'metadata') errors.push(`video ${k}: preload=${v.before.preload}`);
  if (!v.before.playsinline) errors.push(`video ${k}: missing playsinline`);
  if (!v.before.paused || v.before.currentTime > 0.05) errors.push(`video ${k}: autoplayed on load ${JSON.stringify(v.before)}`);
  if (!(v.before.duration > 0.5) || v.before.readyState < 1) errors.push(`video ${k}: not loaded ${JSON.stringify(v.before)}`);
  if (v.played.mid.paused || !(v.played.mid.currentTime > 0.05)) errors.push(`video ${k}: play() did not advance ${JSON.stringify(v.played)}`);
  if (!v.played.after.paused) errors.push(`video ${k}: pause() did not pause`);
  if (v.nativeClick.first.paused || !(v.nativeClick.first.currentTime > 0.05)) errors.push(`video ${k}: native click did not start playback ${JSON.stringify(v.nativeClick)}`);
  if (!v.nativeClick.second.paused) errors.push(`video ${k}: second native click did not pause ${JSON.stringify(v.nativeClick)}`);
}

console.log(' 3d embed');
// 3d. Interactive iframe sandbox + real click/input interaction inside iframe
async function getEmbedSession(urlPart, beforeIds) {
  // Sandboxed iframes may run as out-of-process iframe targets; attach to the current page's iframe target directly.
  for (let i = 0; i < 60; i++) {
    try {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const candidates = targetInfos.filter(x => x.type === 'iframe' && x.url && x.url.includes(urlPart));
      const t = candidates.find(x => !beforeIds.has(x.targetId)) || candidates[0];
      if (t) {
        const attached = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        await cdp.send('Runtime.enable', {}, attached.sessionId);
        return { targetId: t.targetId, url: t.url, sessionId: attached.sessionId };
      }
    } catch (e) {}
    await sleep(150);
  }
  // fallback: same-process frame via Page.getFrameTree
  const tree = await cdp.send('Page.getFrameTree');
  const frames = [];
  const walk = (n) => { frames.push(n.frame); (n.childFrames || []).forEach(walk); };
  walk(tree.frameTree);
  const frame = frames.find(f => f.url && f.url.includes(urlPart) && f.parentId);
  if (!frame) return null;
  const world = await cdp.send('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'd7-test' });
  return { frameId: frame.id, url: frame.url, contextId: world.executionContextId };
}
async function testEmbed(url, iframeSelector, label) {
  await setViewport(1440, 900, false, 1);
  const beforeTargets = await cdp.send('Target.getTargets').catch(() => ({ targetInfos: [] }));
  const beforeIds = new Set(beforeTargets.targetInfos.filter(x => x.type === 'iframe').map(x => x.targetId));
  await open(url, 'light');
  const meta = await evaluate(`(() => {
    const f = document.querySelector(${JSON.stringify(iframeSelector)});
    const fig = f.closest('figure');
    const fallback = fig ? fig.querySelector('a[href*="queue-simulator"]') : null;
    const frame = f.closest('.demo-frame, .mini-demo');
    const openLink = frame ? frame.querySelector('.demo-open, .mini-open') : fallback;
    return {
      sandbox: f.getAttribute('sandbox'), title: f.getAttribute('title'), loading: f.getAttribute('loading'), referrerpolicy: f.getAttribute('referrerpolicy'),
      src: f.getAttribute('src'), fallbackHref: openLink ? openLink.getAttribute('href') : null, fallbackText: openLink ? openLink.textContent.trim() : null,
      fallbackTarget: openLink ? openLink.getAttribute('target') : null, fallbackRel: openLink ? openLink.getAttribute('rel') : null,
      frameDisplay: getComputedStyle(frame).display, iframeRect: (() => { const r = f.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; })(),
      parentCanAccessIframeDoc: (() => { try { return !!f.contentDocument; } catch (e) { return false; } })(),
      parentAccessError: (() => { try { f.contentDocument; return null; } catch (e) { return e.name; } })(),
    };
  })()`);
  // scroll iframe into view and wait for frame load
  await evaluate(`document.querySelector(${JSON.stringify(iframeSelector)}).scrollIntoView({block:'center'})`);
    let info = null;
  for (let i = 0; i < 60; i++) {
    info = await getEmbedSession('queue-simulator', beforeIds);
    if (info) break;
    await sleep(150);
  }
  if (!info) throw new Error(`${label}: iframe frame not found`);
  await sleep(1000);
  const evalIn = (expr) => info.sessionId ? evaluate(expr, null, info.sessionId) : evaluate(expr, info.contextId);
  const initial = await evalIn(`(() => ({ q: document.querySelector('[data-testid="queue-count"]').textContent, w: document.querySelector('[data-testid="worker-count"]').textContent, p: document.querySelector('[data-testid="processed-count"]').textContent, state: document.querySelector('[data-testid="state"]').textContent }))()`);
  // get real click coordinates for Enqueue inside the iframe
  async function iframeButtonCenter(sel) {
    const local = await evalIn(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const frameRect = await evaluate(`(() => { const f = document.querySelector(${JSON.stringify(iframeSelector)}); const r = f.getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
    return { x: frameRect.left + local.x, y: frameRect.top + local.y };
  }
  const enq = await iframeButtonCenter('#enqueue');
  await mouseClick(enq.x, enq.y);
  await mouseClick(enq.x, enq.y);
  const afterEnqueue = await evalIn(`(() => ({ q: document.querySelector('[data-testid="queue-count"]').textContent, state: document.querySelector('[data-testid="state"]').textContent, items: document.querySelectorAll('#queue .item').length }))()`);
  // input: set workers to 3 via real typing (focus input, select all, type)
  const wc = await iframeButtonCenter('#workers');
  await mouseClick(wc.x, wc.y);
  await evalIn(`(() => { const el = document.querySelector('#workers'); el.focus(); el.select(); })()`);
  await cdp.send('Input.insertText', { text: '3' });
  await sleep(120);
  const afterInput = await evalIn(`(() => ({ w: document.querySelector('[data-testid="worker-count"]').textContent, value: document.querySelector('#workers').value }))()`);
  const drain = await iframeButtonCenter('#drain');
  await mouseClick(drain.x, drain.y);
  const afterDrain = await evalIn(`(() => ({ q: document.querySelector('[data-testid="queue-count"]').textContent, p: document.querySelector('[data-testid="processed-count"]').textContent, state: document.querySelector('[data-testid="state"]').textContent }))()`);
  try { await cdp.send('Target.detachFromTarget', { sessionId: info.sessionId }); } catch (e) {}
  return { meta, frameUrl: info.url, initial, afterEnqueue, afterInput, afterDrain };
}
results.behavior.embed = {};
console.log(' 3d embed article');
results.behavior.embed.article = await testEmbed(FIX + '/blogs/fixture-interactive-post/', '.d7-embed-figure iframe', 'article embed');
console.log(' 3d embed feed');
results.behavior.embed.feed = await testEmbed(FIX + '/', '.stream-media iframe', 'feed embed');
for (const [k, v] of Object.entries(results.behavior.embed)) {
  const m = v.meta;
  if (m.sandbox !== 'allow-scripts') errors.push(`embed ${k}: sandbox is ${m.sandbox}`);
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(m.sandbox || '')) errors.push(`embed ${k}: sandbox too broad ${m.sandbox}`);
  if (!m.title) errors.push(`embed ${k}: missing iframe title`);
  if (m.loading !== 'lazy') errors.push(`embed ${k}: iframe not lazy: ${m.loading}`);
  if (!m.fallbackHref || !m.fallbackHref.includes('queue-simulator')) errors.push(`embed ${k}: missing fallback link`);
  if (m.parentCanAccessIframeDoc) errors.push(`embed ${k}: parent can access iframe document despite sandbox`);
  if (v.initial.q !== '0') errors.push(`embed ${k}: initial queue ${v.initial.q}`);
  if (v.afterEnqueue.q !== '2' || v.afterEnqueue.items !== 2) errors.push(`embed ${k}: enqueue click failed ${JSON.stringify(v.afterEnqueue)}`);
  if (v.afterInput.w !== '3') errors.push(`embed ${k}: workers input failed ${JSON.stringify(v.afterInput)}`);
  if (v.afterDrain.q !== '0' || v.afterDrain.p !== '2') errors.push(`embed ${k}: drain click failed ${JSON.stringify(v.afterDrain)}`);
}

console.log(' 3e raw html');
// 3e. Raw HTML safety on fixture text post + config
await setViewport(1440, 900, false, 1);
await navigate(FIX + '/blogs/fixture-text-post/');
results.behavior.rawHtml = await evaluate(`(() => ({
  probeElement: !!document.querySelector('.raw-html-probe'),
  bodyTextHasRawMarker: document.body.textContent.includes('RAW HTML SHOULD NOT RENDER'),
  bodyHtmlHasRawDiv: document.body.innerHTML.includes('class="raw-html-probe"'),
  codeBlocks: document.querySelectorAll('.d7-code-wrap .code-block').length,
  proseParagraphs: document.querySelectorAll('.article-body p').length,
  h2s: [...document.querySelectorAll('.article-body h2')].map(h => h.textContent.replace('#', '').trim()),
  blockquote: !!document.querySelector('.article-body blockquote'),
  listItems: document.querySelectorAll('.article-body ul li').length,
  inlineCode: document.querySelectorAll('.article-body p code').length,
  link: !!document.querySelector('.article-body a[href="/"]'),
  codeScroll: (() => { const pre = document.querySelector('.code-block pre'); return { cw: pre.clientWidth, sw: pre.scrollWidth, overflowX: getComputedStyle(pre).overflowX, scrollable: pre.scrollWidth > pre.clientWidth }; })(),
}))()`);
if (results.behavior.rawHtml.probeElement || results.behavior.rawHtml.bodyHtmlHasRawDiv || results.behavior.rawHtml.bodyTextHasRawMarker) errors.push('raw HTML probe rendered or present: ' + JSON.stringify(results.behavior.rawHtml));

console.log(' 3f articles');
// 3f. Article structure checks (all four fixture articles + archived post)
results.behavior.articles = {};
for (const [label, url] of [...articlePages, ['archived-prod', PROD + '/blogs/behind-rabbitmq-exchange-types/'], ['archived-fixture', FIX + '/blogs/migrate-classic-aspnet-apps-to-containers/']]) {
  await navigate(url);
  results.behavior.articles[label] = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const text = document.body.textContent.replace(/\\s+/g, ' ');
    const bleed = [...document.querySelectorAll('.article-body > .bleed')].map(b => { const r = b.getBoundingClientRect(); return { w: +r.width.toFixed(1), tag: b.tagName, cls: b.className }; });
    const body = q('.article-body');
    const firstP = q('.article-body > p');
    return {
      title: q('.article-title') ? q('.article-title').textContent.trim() : null,
      deck: q('.article-deck') ? q('.article-deck').textContent.trim() : null,
      meta: q('.article-meta') ? q('.article-meta').textContent.replace(/\\s+/g, ' ').trim() : null,
      topline: q('.article-topline') ? q('.article-topline').textContent.replace(/\\s+/g, ' ').trim() : null,
      toplineStreamHref: q('.article-topline a') ? q('.article-topline a').getAttribute('href') : null,
      articleEnd: q('.article-end') ? [...q('.article-end').querySelectorAll('a')].map(a => ({ text: a.textContent.trim(), href: a.getAttribute('href') })) : null,
      headerBrand: q('.header-brand') ? q('.header-brand').textContent.replace(/\\s+/g, ' ').trim() : null,
      mastheadCount: document.querySelectorAll('.masthead').length,
      coverHero: !!q('.d7-cover'),
      avatar: q('.header-avatar') ? { src: q('.header-avatar').getAttribute('src'), currentSrc: q('.header-avatar').currentSrc, alt: q('.header-avatar').alt, complete: q('.header-avatar').complete, naturalWidth: q('.header-avatar').naturalWidth, naturalHeight: q('.header-avatar').naturalHeight } : null,
      format: q('.d7-article') ? q('.d7-article').dataset.format : null,
      bleed,
      proseMaxWidth: firstP ? getComputedStyle(firstP).maxWidth : null,
      bodyWidth: body ? +body.getBoundingClientRect().width.toFixed(1) : null,
      firstPWidth: firstP ? +firstP.getBoundingClientRect().width.toFixed(1) : null,
      paginav: q('.paginav') ? { ariaLabel: q('.paginav').getAttribute('aria-label'), links: [...q('.paginav').querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), text: a.textContent.replace(/\\s+/g, ' ').trim(), cls: a.className })) } : null,
      disqusThread: !!q('#disqus_thread'),
      disqusScript: text.includes('Disqus') || document.documentElement.innerHTML.includes('disqus'),
      footerText: q('.site-footer') ? q('.site-footer').textContent.replace(/\\s+/g, ' ').trim() : null,
      commentsVisible: q('#disqus_thread') ? q('#disqus_thread').offsetParent !== null || q('#disqus_thread').getBoundingClientRect().height > 0 : false,
    };
  })()`);
}
for (const [label, a] of Object.entries(results.behavior.articles)) {
  if (!a.title) errors.push(`article ${label}: missing title`);
  if (!a.topline || !a.topline.includes('Stream')) errors.push(`article ${label}: topline missing Stream link`);
  if (a.toplineStreamHref !== '/') errors.push(`article ${label}: topline stream href=${a.toplineStreamHref}`);
  if (!a.articleEnd || !a.articleEnd.some(x => x.href === '/') || !a.articleEnd.some(x => x.href === '/archives/')) errors.push(`article ${label}: article end links wrong ${JSON.stringify(a.articleEnd)}`);
  if (!a.disqusThread) errors.push(`article ${label}: missing disqus thread`);
  if (!a.headerBrand || !a.headerBrand.includes('Teddy in the Loop') || !a.headerBrand.includes('Human ideas. Built with AI.')) errors.push(`article ${label}: header branding missing`);
  if (!a.avatar || !a.avatar.alt || !a.avatar.complete || a.avatar.naturalWidth === 0) errors.push(`article ${label}: header avatar missing/broken`);
  if (a.mastheadCount !== 0) errors.push(`article ${label}: duplicated masthead still rendered`);
  if (a.coverHero) errors.push(`article ${label}: single-post cover hero still rendered`);
  if (!a.footerText.includes('沪ICP备19038610号') || !a.footerText.includes('CC-BY-ND-NC 4.0') || !a.footerText.includes('Hugo') || !a.footerText.includes('PaperMod')) errors.push(`article ${label}: footer missing required items`);
}
const wantBleed = { text: 1, image: 2, video: 1, interactive: 1 };
for (const [label, n] of Object.entries(wantBleed)) {
  const a = results.behavior.articles[label];
  if (a.bleed.length !== n) errors.push(`article ${label}: bleed count ${a.bleed.length} expected ${n}`);
  if (a.bodyWidth && Math.abs(a.firstPWidth - a.bodyWidth) > 1) errors.push(`article ${label}: prose width ${a.firstPWidth} does not fill article content width ${a.bodyWidth}`);
}
const imgArticle = results.behavior.articles.image;
if (Math.abs(imgArticle.bleed[0].w - imgArticle.firstPWidth) > 1) errors.push('image article: bleed figure not aligned with article content width');
// Article prev/next neighbors must be active-only.
const activeFixtureSlugs = ['fixture-video-post', 'fixture-text-post', 'fixture-image-post', 'fixture-interactive-post'];
const archivedSlugs = ['behind-rabbitmq-exchange-types', 'elasticsearch-lessons-learned', 'gitbook-learn-cassandra', 'how-to-change-rabbitmq-queue-parameters-in-production', 'machine-learning-in-action-study-notes', 'migrate-classic-aspnet-apps-to-containers', 'rabbitmq-exchange-design-tradeoffs', 'tpl-dataflow-the-fluent-style', 'understanding-rabbitmq-exchange-and-queue'];
const expectedActiveNeighbors = {
  video: ['fixture-text-post'],
  text: ['fixture-video-post', 'fixture-image-post'],
  image: ['fixture-text-post', 'fixture-interactive-post'],
  interactive: ['fixture-image-post'],
};
results.behavior.articleNeighbors = {};
for (const [label, slugs] of Object.entries(expectedActiveNeighbors)) {
  const p = results.behavior.articles[label].paginav;
  const got = p ? p.links.map(l => (l.href || '').split('/').filter(Boolean).pop()).sort() : [];
  const want = [...slugs].sort();
  results.behavior.articleNeighbors[label] = { paginav: !!p, got, want };
  if (!p) errors.push(`article neighbor ${label}: missing paginav on active article`);
  if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`article neighbor ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  if (p) {
    for (const l of p.links) {
      const slug = (l.href || '').split('/').filter(Boolean).pop();
      if (archivedSlugs.includes(slug)) errors.push(`article neighbor ${label}: links to archived ${l.href}`);
      if (!activeFixtureSlugs.includes(slug)) errors.push(`article neighbor ${label}: links to non-active/unknown ${l.href}`);
      if (l.href && !l.href.startsWith(FIX)) errors.push(`article neighbor ${label}: unexpected host ${l.href}`);
    }
  }
}
for (const label of ['archived-prod', 'archived-fixture']) {
  const a = results.behavior.articles[label];
  results.behavior.articleNeighbors[label] = { paginav: !!a.paginav };
  if (a.paginav) errors.push(`article neighbor ${label}: archived article must not render paginav, got ${JSON.stringify(a.paginav)}`);
}

console.log(' 3g mobile nav');
// 3g. Mobile menu/nav works: at 390 click Blogs nav
await setViewport(390, 844, true, 1);
await open(FIX + '/', 'light');
const mobileNav = await evaluate(`(() => {
  const links = [...document.querySelectorAll('#menu a')].map(a => { const r = a.getBoundingClientRect(); return { text: a.textContent.trim(), w: +r.width.toFixed(1), h: +r.height.toFixed(1), l: +r.left.toFixed(1), r: +r.right.toFixed(1), visible: r.width > 0 && r.height > 0 }; });
  const menu = document.querySelector('#menu').getBoundingClientRect();
  const brand = document.querySelector('.header-brand').getBoundingClientRect();
  const toggle = document.querySelector('#theme-toggle').getBoundingClientRect();
  return { links, menu: { l: +menu.left.toFixed(1), r: +menu.right.toFixed(1), t: +menu.top.toFixed(1) }, brand: { l: +brand.left.toFixed(1), r: +brand.right.toFixed(1), t: +brand.top.toFixed(1) }, toggle: { l: +toggle.left.toFixed(1), r: +toggle.right.toFixed(1), t: +toggle.top.toFixed(1) }, innerWidth: window.innerWidth };
})()`);
await clickSelector('#menu a[title="Blogs"]');
await sleep(300);
const afterNav = await evaluate(`({ url: location.pathname, title: document.title })`);
results.behavior.mobileNav = { mobileNav, afterNav };
if (!mobileNav.links.every(l => l.visible && l.l >= -0.5 && l.r <= mobileNav.innerWidth + 0.5)) errors.push('mobile nav: links not fully visible ' + JSON.stringify(mobileNav.links));
if (afterNav.url !== '/blogs/') errors.push('mobile nav: clicking Blogs did not navigate, got ' + JSON.stringify(afterNav));

console.log(' 3h lists');
// 3h. Fixture blogs/tags/search/archives behavior
await setViewport(1440, 900, false, 1);
await navigate(FIX + '/blogs/');
results.behavior.fixtureLists = {};
results.behavior.fixtureLists.blogs = await evaluate(`({ entries: [...document.querySelectorAll('.post-entry .entry-header h2')].map(h => h.textContent.trim()), empty: !!document.querySelector('.empty-state') })`);
await navigate(FIX + '/tags/');
results.behavior.fixtureLists.tags = await evaluate(`({ terms: [...document.querySelectorAll('.terms-tags a')].map(a => a.textContent.replace(/\\s+/g, ' ').trim()), empty: !!document.querySelector('.empty-state') })`);
await navigate(FIX + '/search/');
results.behavior.fixtureLists.search = await evaluate(`(async () => { const res = await fetch('/index.json'); const data = await res.json(); return { indexCount: data.length, titles: data.map(d => d.title), input: !!document.querySelector('#searchInput') }; })()`);
await navigate(FIX + '/archives/');
results.behavior.fixtureLists.archives = await evaluate(`({ entries: [...document.querySelectorAll('.archive-entry')].map(e => e.querySelector('.archive-entry-title').textContent.replace('Archived', '').trim()), count: document.querySelectorAll('.archive-entry').length })`);
if (results.behavior.fixtureLists.blogs.entries.length !== 4) errors.push('fixture blogs list count ' + results.behavior.fixtureLists.blogs.entries.length);
if (results.behavior.fixtureLists.search.indexCount !== 4) errors.push('fixture search index count ' + results.behavior.fixtureLists.search.indexCount);
if (results.behavior.fixtureLists.archives.count !== PROD_INFO.archived.length + 4) errors.push('fixture archives count ' + results.behavior.fixtureLists.archives.count);

console.log(' 3i parity');
// 3i. Production parity checks in-browser (archives lists all published posts = archived + active; blogs/tags/search reflect active posts; posts reachable; no sample content)
await navigate(PROD + '/archives/');
results.parity.prodArchives = await evaluate(`({ count: document.querySelectorAll('.archive-entry').length, titles: [...document.querySelectorAll('.archive-entry-title')].map(e => e.textContent.replace('Archived', '').trim()), links: [...document.querySelectorAll('.archive-entry .entry-link')].map(a => a.getAttribute('href')) })`);
await navigate(PROD + '/blogs/');
results.parity.prodBlogs = await evaluate(`({ empty: !!document.querySelector('.empty-state'), text: document.querySelector('.empty-state') ? document.querySelector('.empty-state').textContent.trim() : '', entries: document.querySelectorAll('.post-entry').length })`);
await navigate(PROD + '/tags/');
results.parity.prodTags = await evaluate(`({ empty: !!document.querySelector('.empty-state'), text: document.querySelector('.empty-state') ? document.querySelector('.empty-state').textContent.trim() : '', terms: document.querySelectorAll('.terms-tags a').length })`);
await navigate(PROD + '/search/');
results.parity.prodSearch = await evaluate(`(async () => { const res = await fetch('/index.json'); const data = await res.json(); return { indexCount: data.length, input: !!document.querySelector('#searchInput') }; })()`);
results.parity.prodPosts = [];
const archivedCheckSlugs = PROD_INFO.archived.length ? [...PROD_INFO.archived].sort() : ['behind-rabbitmq-exchange-types', 'elasticsearch-lessons-learned', 'gitbook-learn-cassandra', 'how-to-change-rabbitmq-queue-parameters-in-production', 'machine-learning-in-action-study-notes', 'migrate-classic-aspnet-apps-to-containers', 'rabbitmq-exchange-design-tradeoffs', 'tpl-dataflow-the-fluent-style', 'understanding-rabbitmq-exchange-and-queue'];
for (const slug of archivedCheckSlugs) {
  const res = await fetch(PROD + '/blogs/' + slug + '/');
  const html = await res.text();
  results.parity.prodPosts.push({ slug, status: res.status, hasDisqus: html.includes('teddymacn.disqus.com'), hasTitle: html.includes('<title>'), hasD7: html.includes('d7-article'), hasPaginav: /class=["']?paginav/.test(html) });
}
if (PROD_INFO.activeSlugs.length) {
  results.parity.prodActivePosts = [];
  for (const slug of PROD_INFO.activeSlugs) {
    const res = await fetch(PROD + '/blogs/' + slug + '/');
    const html = await res.text();
    results.parity.prodActivePosts.push({ slug, status: res.status, hasDisqus: html.includes('teddymacn.disqus.com'), hasTitle: html.includes('<title>'), hasD7: html.includes('d7-article') });
  }
  if (results.parity.prodActivePosts.some(p => p.status !== 200 || !p.hasDisqus || !p.hasD7)) errors.push('prod active post parity failed ' + JSON.stringify(results.parity.prodActivePosts));
}
results.parity.prodSampleScan = await evaluate(`(async () => { const html = document.documentElement.innerHTML; return { hasMockupOnly: /mockup only/i.test(html), hasFixture: /fixture/i.test(html), hasSamplePost: /sample (video|image|interactive|multimedia)/i.test(html) }; })()`);

const activeCount = PROD_INFO.activeSlugs.length;
const expectedProdArchives = PROD_INFO.archived.length + activeCount;
if (results.parity.prodArchives.count !== expectedProdArchives) errors.push(`prod archives count ${results.parity.prodArchives.count} expected ${expectedProdArchives}`);
if (activeCount === 0) {
  if (!results.parity.prodBlogs.empty || results.parity.prodBlogs.entries !== 0) errors.push('prod blogs not empty');
  if (!results.parity.prodTags.empty || results.parity.prodTags.terms !== 0) errors.push('prod tags not empty');
} else {
  if (results.parity.prodBlogs.empty || results.parity.prodBlogs.entries !== activeCount) errors.push(`prod blogs entries ${results.parity.prodBlogs.entries} expected ${activeCount}`);
  if (results.parity.prodTags.empty || results.parity.prodTags.terms < 1) errors.push('prod tags empty despite active posts');
}
if (results.parity.prodSearch.indexCount !== activeCount) errors.push(`prod search index count ${results.parity.prodSearch.indexCount} expected ${activeCount}`);
if (results.parity.prodPosts.some(p => p.status !== 200 || !p.hasDisqus || !p.hasD7)) errors.push('prod post parity failed ' + JSON.stringify(results.parity.prodPosts));
if (results.parity.prodPosts.some(p => p.hasPaginav)) errors.push('prod archived posts must not have paginav ' + JSON.stringify(results.parity.prodPosts));
if (results.parity.prodSampleScan.hasMockupOnly || results.parity.prodSampleScan.hasFixture || results.parity.prodSampleScan.hasSamplePost) errors.push('prod sample scan failed ' + JSON.stringify(results.parity.prodSampleScan));

console.log(' 3j a11y');
// 3j. Accessibility basics: landmarks, single h1, image alts, iframe titles, labels
await navigate(FIX + '/');
results.accessibility.feed = await evaluate(`(() => ({
  h1Count: document.querySelectorAll('h1').length,
  header: !!document.querySelector('header.header nav[aria-label]'),
  main: !!document.querySelector('main.main'),
  footer: !!document.querySelector('footer.site-footer'),
  chips: [...document.querySelectorAll('[data-format-bar] button')].map(b => ({ text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), type: b.type })),
  liveRegion: (() => { const s = document.querySelector('#stream-status'); return s ? { role: s.getAttribute('role'), live: s.getAttribute('aria-live') } : null; })(),
  imagesWithoutAlt: [...document.images].filter(i => !i.hasAttribute('alt') || !i.alt.trim()).map(i => i.src),
  iframesWithoutTitle: [...document.querySelectorAll('iframe')].filter(f => !f.title).map(f => f.src),
  focusables: [...document.querySelectorAll('a[href], button, input, iframe')].length,
}))()`);
await navigate(FIX + '/blogs/fixture-image-post/');
await scrollThrough();
results.accessibility.imageArticle = await evaluate(`(() => ({
  images: [...document.images].map(i => ({ alt: i.alt, loading: i.loading, width: i.width, height: i.height, complete: i.complete, naturalWidth: i.naturalWidth })),
  figures: [...document.querySelectorAll('.article-body figure')].map(f => ({ cls: f.className, hasCaption: !!f.querySelector('figcaption') })),
  captions: [...document.querySelectorAll('.article-body figcaption')].map(c => c.textContent.trim()),
}))()`);
if (results.accessibility.feed.h1Count !== 1) errors.push('feed: h1 count ' + results.accessibility.feed.h1Count);
if (results.accessibility.feed.imagesWithoutAlt.length) errors.push('feed: images without alt');
if (results.accessibility.feed.iframesWithoutTitle.length) errors.push('feed: iframes without title');
if (!results.accessibility.feed.liveRegion || results.accessibility.feed.liveRegion.live !== 'polite') errors.push('feed: missing live region');
if (results.accessibility.imageArticle.images.some(i => !i.alt || i.naturalWidth === 0)) errors.push('image article: broken or missing-alt image ' + JSON.stringify(results.accessibility.imageArticle.images));
if (results.accessibility.imageArticle.figures.some(f => f.cls.includes('d7-media') && !f.hasCaption)) errors.push('image article: figure missing caption');

console.log(' 3k dark palette');
// 3k. Dark mode computed palette checks + screenshots of fixture feed/article dark already captured; verify contrast basics
await open(FIX + '/', 'dark');
results.behavior.darkPalette = await evaluate(`(() => {
  const cs = getComputedStyle(document.body);
  const card = getComputedStyle(document.querySelector('.stream-item'));
  const muted = getComputedStyle(document.querySelector('.stream-excerpt'));
  const chip = getComputedStyle(document.querySelector('.chip--active'));
  return { theme: document.documentElement.dataset.theme, bg: cs.backgroundColor, color: cs.color, cardBg: card.backgroundColor, cardBorder: card.borderColor, muted: muted.color, chipBg: chip.backgroundColor, chipColor: chip.color };
})()`);
await setTheme('light');

results.errors = errors;
results.coverage = { tier: 'full', screenshots: results.screenshots.length, measurements: results.measurements.length, behaviorGroups: Object.keys(results.behavior).length, parity: true, accessibility: true, darkPalette: true, fullSuiteCovered: true };
results.timing = { buildMs: BUILD_MS, totalMs: Date.now() - START_MS };
results.summary = {
  tier: 'full',
  ok: errors.length === 0,
  screenshots: results.screenshots.length,
  measurements: results.measurements.length,
  overflowCount: results.measurements.filter(m => m.overflow).length,
  maxNavDelta: Math.max(...results.measurements.map(m => m.deltaNav ? Math.max(Math.abs(m.deltaNav.left), Math.abs(m.deltaNav.right)) : 0)),
  maxBrandLeftDelta: Math.max(0, ...results.measurements.filter(m => m.deltaBrandLeft !== null && m.deltaBrandLeft !== undefined).map(m => Math.abs(m.deltaBrandLeft))),
  maxFooterDelta: Math.max(...results.measurements.filter(m => m.deltaFooter).map(m => Math.max(Math.abs(m.deltaFooter.left), Math.abs(m.deltaFooter.right)))),
  maxBleedDelta: Math.max(0, ...results.measurements.filter(m => m.deltaBleed).map(m => Math.max(Math.abs(m.deltaBleed.left), Math.abs(m.deltaBleed.right)))),
  maxStreamDelta: Math.max(0, ...results.measurements.filter(m => m.deltaStream).map(m => Math.max(Math.abs(m.deltaStream.left), Math.abs(m.deltaStream.right)))),
  errors,
  elapsedMs: Date.now() - START_MS,
};
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
writeFileSync(join(OUT, 'timing.json'), JSON.stringify({ ...timings, totalMs: Date.now() - START_MS }, null, 2));
console.log(JSON.stringify(results.summary, null, 2));
console.error(`[qa] full ${errors.length ? 'FAILED' : 'OK'} in ${Date.now() - START_MS}ms`);
clearTimeout(timeoutTimer);
finish(errors.length ? 2 : 0);
